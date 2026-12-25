import crypto from 'crypto';
import { ConflictError, NotFoundError } from '../../common/errors';
import { renderCanonicalDocumentToDocx } from './reports.docx';
import { renderCanonicalDocumentToPdf } from './reports.pdf';
import { buildDeterministicReport } from './reports.pipeline';
import { getQStashDispatcher } from './reports.qstash';
import { getArtifactStorage, StoredArtifact, validateRenderedArtifactBuffer } from './reports.storage';
import { SynthesisOptions, synthesizeReportWithAI } from './reports.synthesis';
import { ReportJobOutboxRow, reportsJobsRepository } from './reports.jobs.repository';
import { reportsRepository } from './reports.repository';
import { assertCanGenerateReport } from './reports.security';

export class ReportsJobsService {
  async tryDispatchOutboxRow(outbox: ReportJobOutboxRow): Promise<boolean> {
    try {
      const dispatcher = getQStashDispatcher();
      const { messageId } = await dispatcher.publishJob({
        destinationPath: outbox.destination_path,
        payload: outbox.payload,
        deduplicationId: `${outbox.job_id}-${outbox.dispatch_attempts}`,
      });
      await reportsJobsRepository.markOutboxDispatched(outbox.outbox_id, messageId);
      return true;
    } catch (err: any) {
      await reportsJobsRepository.markOutboxPublishFailed(
        outbox.outbox_id,
        err?.message || 'QStash dispatch failed'
      );
      return false;
    }
  }

  async enqueueGeneration(
    callerUserId: string,
    reportId: string,
    idempotencyKey: string,
    requestBody: Record<string, any> = {}
  ) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }

    await assertCanGenerateReport(callerUserId, report);

    const requestHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          reportId,
          snapshotVersion: report.current_snapshot_version,
          body: requestBody,
        })
      )
      .digest('hex');

    const { job, outbox, replayed } = await reportsJobsRepository.enqueueReportJobWithOutbox({
      reportId,
      actorId: callerUserId,
      idempotencyKey,
      requestHash,
    });

    let dispatched = outbox?.status === 'dispatched';
    if (!replayed && outbox && outbox.status === 'pending') {
      dispatched = await this.tryDispatchOutboxRow(outbox);
    }

    return {
      job_id: job.job_id,
      report_id: job.report_id,
      snapshot_version: job.snapshot_version,
      idempotency_key: job.idempotency_key,
      status: job.status,
      attempts: job.attempts,
      max_attempts: job.max_attempts,
      replayed,
      dispatched,
    };
  }

  async processWorkerJob(params: { jobId?: string; workerId?: string; synthesisOptions?: SynthesisOptions }) {
    const workerId = params.workerId || `worker-${crypto.randomUUID()}`;
    const claimed = await reportsJobsRepository.claimNextJob({
      jobId: params.jobId,
      workerId,
    });

    if (!claimed) {
      return { processed: false, skipped: true, reason: 'already_claimed_or_terminal' };
    }

    try {
      const running = await reportsJobsRepository.transitionJobToRunning(claimed.job_id, workerId);
      if (!running) {
        return { processed: false, skipped: true, reason: 'lease_lost_before_running' };
      }

      // Load saved snapshot + evidence (never substitute live DB tables)
      const [report, snapshot, allEvidence] = await Promise.all([
        reportsRepository.getReportById(claimed.report_id),
        reportsRepository.getLatestSnapshot(claimed.report_id, claimed.snapshot_version),
        reportsRepository.getReportEvidence(claimed.report_id, claimed.snapshot_version),
      ]);

      if (!report || !snapshot) {
        throw new NotFoundError('Report snapshot not found for generation job');
      }
      // Legacy personal-log evidence on old reports never enters (re)generation.
      const evidence = allEvidence.filter((e) => e.source_type !== 'daily_log');
      if (report.current_snapshot_version !== claimed.snapshot_version) {
        throw new ConflictError('Snapshot version mismatch; newer report version exists');
      }

      const { canonicalDocument: deterministicDocument, metricsJson, deterministicMetrics, charts } =
        await buildDeterministicReport({
          report,
          snapshot,
          evidence,
        });

      // Phase 2B.2 checkpoint: renew 90s lease before AI synthesis
      const preAiLease = await reportsJobsRepository.renewJobLease(claimed.job_id, workerId);
      if (!preAiLease) {
        return { processed: false, skipped: true, reason: 'lease_lost_before_ai_synthesis' };
      }

      const canonicalDocument = await synthesizeReportWithAI({
        report,
        snapshot,
        evidence,
        metrics: deterministicMetrics,
        deterministicDocument,
        options: params.synthesisOptions,
      });

      // Phase 2C checkpoint: renew 90s lease before rendering DOCX/PDF artifacts
      const preRenderLease = await reportsJobsRepository.renewJobLease(claimed.job_id, workerId);
      if (!preRenderLease) {
        return { processed: false, skipped: true, reason: 'lease_lost_at_renewal' };
      }

      const [pdfBuffer, docxBuffer] = await Promise.all([
        renderCanonicalDocumentToPdf(canonicalDocument, charts),
        renderCanonicalDocumentToDocx(canonicalDocument, charts),
      ]);
      validateRenderedArtifactBuffer('pdf', pdfBuffer);
      validateRenderedArtifactBuffer('docx', docxBuffer);

      const storage = getArtifactStorage();
      const uploadedKeys: string[] = [];
      let pdfArtifact: StoredArtifact;
      let docxArtifact: StoredArtifact;

      try {
        pdfArtifact = await storage.uploadArtifact({
          pathname: `reports/${report.report_id}/v${claimed.snapshot_version}/report.pdf`,
          buffer: pdfBuffer,
          format: 'pdf',
        });
        uploadedKeys.push(pdfArtifact.storageKey);

        docxArtifact = await storage.uploadArtifact({
          pathname: `reports/${report.report_id}/v${claimed.snapshot_version}/report.docx`,
          buffer: docxBuffer,
          format: 'docx',
        });
        uploadedKeys.push(docxArtifact.storageKey);
      } catch (uploadErr) {
        await storage.deleteArtifacts(uploadedKeys).catch(() => {});
        throw uploadErr;
      }

      // Phase 2C checkpoint: renew 90s lease before final fenced completion
      const renewed = await reportsJobsRepository.renewJobLease(claimed.job_id, workerId);
      if (!renewed) {
        await storage.deleteArtifacts(uploadedKeys).catch(() => {});
        return { processed: false, skipped: true, reason: 'lease_lost_at_renewal' };
      }

      let completed;
      try {
        completed = await reportsJobsRepository.completeJobFenced(claimed.job_id, workerId, {
          snapshotVersion: claimed.snapshot_version,
          canonicalDocument,
          metricsJson,
          chartCount: charts.length,
          artifacts: { pdf: pdfArtifact, docx: docxArtifact },
        });
      } catch (persistErr) {
        await storage.deleteArtifacts(uploadedKeys).catch(() => {});
        throw persistErr;
      }

      return {
        processed: true,
        skipped: false,
        job_id: completed.job_id,
        report_id: completed.report_id,
        snapshot_version: completed.snapshot_version,
        chart_count: charts.length,
        pdf_sha256: pdfArtifact.sha256,
        docx_sha256: docxArtifact.sha256,
        worker_id: workerId,
        status: completed.status,
      };
    } catch (err: any) {
      await reportsJobsRepository.failJobFenced(
        claimed.job_id,
        workerId,
        err?.message || 'Worker execution failed'
      ).catch(() => {});
      throw err;
    }
  }

  async runRecoverySweeper() {
    const leaseRecovery = await reportsJobsRepository.recoverExpiredLeases(20);
    const pendingOutbox = await reportsJobsRepository.claimPendingOutboxBatch(20);
    const orphanedBlobsCleaned = await reportsJobsRepository.cleanupOrphanedArtifactBlobs(15, 100);

    let dispatchedOutbox = 0;
    let failedOutbox = 0;
    for (const row of pendingOutbox) {
      const ok = await this.tryDispatchOutboxRow(row);
      if (ok) dispatchedOutbox++;
      else failedOutbox++;
    }

    return {
      requeuedLeases: leaseRecovery.requeued,
      deadLetteredLeases: leaseRecovery.deadLettered,
      outboxClaimed: pendingOutbox.length,
      dispatchedOutbox,
      failedOutbox,
      orphanedBlobsCleaned,
    };
  }
}

export const reportsJobsService = new ReportsJobsService();
