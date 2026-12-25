import { PoolClient } from 'pg';
import { CanonicalWorkspaceMetrics } from '../../common/metrics';
import { ConflictError, NotFoundError } from '../../common/errors';
import { query, withTransaction } from '../../db/client';
import { StoredArtifact } from './reports.storage';
import { CanonicalReportDocument, ReportGenerationJobRow, ReportRow } from './reports.types';

export interface ReportJobOutboxRow {
  outbox_id: string;
  job_id: string;
  report_id: string;
  idempotency_key: string;
  destination_path: string;
  payload: Record<string, any>;
  status: 'pending' | 'dispatched' | 'failed';
  dispatch_attempts: number;
  next_attempt_at: string;
  qstash_message_id: string | null;
  last_error: string | null;
  dispatched_at: string | null;
  created_at: string;
}

export class ReportsJobsRepository {
  async enqueueReportJobWithOutbox(params: {
    reportId: string;
    actorId: string;
    idempotencyKey: string;
    requestHash: string;
  }): Promise<{ job: ReportGenerationJobRow; outbox: ReportJobOutboxRow | null; replayed: boolean }> {
    return withTransaction(async (client: PoolClient) => {
      // 1. Check idempotency key first
      const existingJobRes = await client.query<ReportGenerationJobRow>(
        `SELECT * FROM report_generation_jobs WHERE report_id = $1 AND idempotency_key = $2`,
        [params.reportId, params.idempotencyKey]
      );
      if (existingJobRes.rows.length > 0) {
        const existingJob = existingJobRes.rows[0];
        const outboxRes = await client.query<ReportJobOutboxRow>(
          'SELECT * FROM report_job_outbox WHERE job_id = $1',
          [existingJob.job_id]
        );
        const existingOutbox = outboxRes.rows[0] ?? null;
        if (
          existingOutbox?.payload?.requestHash &&
          existingOutbox.payload.requestHash !== params.requestHash
        ) {
          throw new ConflictError('Idempotency-Key cannot be reused with a different request payload');
        }
        if (existingJob.status === 'failed' || existingJob.status === 'dead_letter') {
          throw new ConflictError(
            'Idempotency-Key was used for a previously failed job; supply a new Idempotency-Key to retry'
          );
        }
        return { job: existingJob, outbox: existingOutbox, replayed: true };
      }

      // 2. Lock the report row and verify state
      const reportRes = await client.query<ReportRow>(
        'SELECT * FROM reports WHERE report_id = $1 FOR UPDATE',
        [params.reportId]
      );
      if (reportRes.rows.length === 0) {
        throw new NotFoundError('Report not found');
      }
      const report = reportRes.rows[0];

      if (!['draft', 'changes_requested', 'failed'].includes(report.status)) {
        throw new ConflictError(`Report cannot be generated while in '${report.status}' state`);
      }

      // Preserve snapshot immutability: previously reviewed snapshots cannot be regenerated in place
      const reviewedRes = await client.query<{ review_id: string }>(
        `SELECT review_id FROM report_reviews
         WHERE report_id = $1 AND snapshot_version = $2
         LIMIT 1`,
        [params.reportId, report.current_snapshot_version]
      );
      if (reviewedRes.rows.length > 0) {
        throw new ConflictError(
          'Reviewed snapshot is immutable; create a new revision before regenerating'
        );
      }

      // 3. Guard against concurrent active jobs with a different idempotency key
      const activeJobRes = await client.query<{ job_id: string }>(
        `SELECT job_id FROM report_generation_jobs
         WHERE report_id = $1 AND status IN ('queued', 'claimed', 'running')
         LIMIT 1`,
        [params.reportId]
      );
      if (activeJobRes.rows.length > 0) {
        throw new ConflictError('A generation job is already active for this report');
      }

      // 4. Insert job + update report + insert transactional outbox + audit log atomically
      const jobRes = await client.query<ReportGenerationJobRow>(
        `INSERT INTO report_generation_jobs (
           report_id, snapshot_version, idempotency_key, status, max_attempts
         )
         VALUES ($1, $2, $3, 'queued', 3)
         RETURNING *`,
        [params.reportId, report.current_snapshot_version, params.idempotencyKey]
      );
      const job = jobRes.rows[0];

      await client.query(
        `UPDATE reports SET status = 'queued', updated_at = NOW() WHERE report_id = $1`,
        [params.reportId]
      );

      const payload = {
        jobId: job.job_id,
        reportId: params.reportId,
        snapshotVersion: report.current_snapshot_version,
        requestHash: params.requestHash,
      };
      const outboxRes = await client.query<ReportJobOutboxRow>(
        `INSERT INTO report_job_outbox (
           job_id, report_id, idempotency_key, destination_path, payload, status
         )
         VALUES ($1, $2, $3, '/api/internal/jobs/report-worker', $4, 'pending')
         RETURNING *`,
        [job.job_id, params.reportId, params.idempotencyKey, JSON.stringify(payload)]
      );

      await client.query(
        `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
         VALUES ($1, $2, 'generation_queued', $3)`,
        [params.reportId, params.actorId, JSON.stringify({ jobId: job.job_id, idempotencyKey: params.idempotencyKey })]
      );

      return { job, outbox: outboxRes.rows[0], replayed: false };
    });
  }

  async markOutboxDispatched(outboxId: string, messageId: string): Promise<void> {
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE report_job_outbox
         SET status = 'dispatched',
             qstash_message_id = $2,
             dispatched_at = NOW(),
             last_error = NULL
         WHERE outbox_id = $1`,
        [outboxId, messageId]
      );
    });
  }

  async markOutboxPublishFailed(outboxId: string, errorMessage: string): Promise<void> {
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE report_job_outbox
         SET dispatch_attempts = dispatch_attempts + 1,
             status = CASE WHEN dispatch_attempts + 1 >= 10 THEN 'failed' ELSE 'pending' END,
             next_attempt_at = NOW() + (LEAST(dispatch_attempts + 1, 10) * INTERVAL '30 seconds'),
             last_error = $2
         WHERE outbox_id = $1`,
        [outboxId, errorMessage.slice(0, 1000)]
      );
    });
  }

  /**
   * Overlap-safe outbox batch claim: uses FOR UPDATE SKIP LOCKED and bumps next_attempt_at
   * by 30s so concurrent recovery invocations cannot dispatch the same row simultaneously.
   */
  async claimPendingOutboxBatch(limit = 20): Promise<ReportJobOutboxRow[]> {
    return withTransaction(async (client) => {
      const res = await client.query<ReportJobOutboxRow>(
        `WITH picked AS (
           SELECT o.outbox_id
           FROM report_job_outbox o
           JOIN report_generation_jobs j ON j.job_id = o.job_id
           WHERE o.status = 'pending'
             AND o.next_attempt_at <= NOW()
             AND j.status = 'queued'
           ORDER BY o.created_at ASC
           LIMIT $1
           FOR UPDATE OF o SKIP LOCKED
         )
         UPDATE report_job_outbox o
         SET next_attempt_at = NOW() + INTERVAL '30 seconds'
         FROM picked
         WHERE o.outbox_id = picked.outbox_id
         RETURNING o.*`,
        [limit]
      );
      return res.rows;
    });
  }

  async claimNextJob(params: { jobId?: string; workerId: string }): Promise<ReportGenerationJobRow | null> {
    return withTransaction(async (client) => {
      const selectSql = params.jobId
        ? `SELECT * FROM report_generation_jobs
           WHERE job_id = $1 AND status = 'queued' AND next_run_at <= NOW()
           FOR UPDATE SKIP LOCKED`
        : `SELECT * FROM report_generation_jobs
           WHERE status = 'queued' AND next_run_at <= NOW()
           ORDER BY created_at ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED`;
      const selectArgs = params.jobId ? [params.jobId] : [];
      const found = await client.query<ReportGenerationJobRow>(selectSql, selectArgs);
      if (found.rows.length === 0) {
        return null;
      }

      const job = found.rows[0];
      const claimedRes = await client.query<ReportGenerationJobRow>(
        `UPDATE report_generation_jobs
         SET status = 'claimed',
             worker_id = $2,
             lease_expires_at = NOW() + INTERVAL '90 seconds',
             attempts = attempts + 1,
             started_at = COALESCE(started_at, NOW())
         WHERE job_id = $1
         RETURNING *`,
        [job.job_id, params.workerId]
      );

      await client.query(
        `UPDATE reports SET status = 'generating', updated_at = NOW() WHERE report_id = $1`,
        [job.report_id]
      );

      return claimedRes.rows[0];
    });
  }

  async transitionJobToRunning(jobId: string, workerId: string): Promise<ReportGenerationJobRow | null> {
    return withTransaction(async (client) => {
      const res = await client.query<ReportGenerationJobRow>(
        `UPDATE report_generation_jobs
         SET status = 'running',
             lease_expires_at = NOW() + INTERVAL '90 seconds'
         WHERE job_id = $1
           AND worker_id = $2
           AND status = 'claimed'
           AND lease_expires_at > NOW()
         RETURNING *`,
        [jobId, workerId]
      );
      return res.rows[0] ?? null;
    });
  }

  async renewJobLease(jobId: string, workerId: string): Promise<ReportGenerationJobRow | null> {
    return withTransaction(async (client) => {
      const res = await client.query<ReportGenerationJobRow>(
        `UPDATE report_generation_jobs
         SET lease_expires_at = NOW() + INTERVAL '90 seconds'
         WHERE job_id = $1
           AND worker_id = $2
           AND status IN ('claimed', 'running')
           AND lease_expires_at > NOW()
         RETURNING *`,
        [jobId, workerId]
      );
      return res.rows[0] ?? null;
    });
  }

  async completeJobFenced(
    jobId: string,
    workerId: string,
    updatedSnapshot?: {
      snapshotVersion: number;
      canonicalDocument: CanonicalReportDocument;
      metricsJson: CanonicalWorkspaceMetrics;
      chartCount: number;
      artifacts?: { pdf: StoredArtifact; docx: StoredArtifact };
    }
  ): Promise<ReportGenerationJobRow> {
    return withTransaction(async (client) => {
      const res = await client.query<ReportGenerationJobRow>(
        `UPDATE report_generation_jobs
         SET status = 'completed',
             finished_at = NOW(),
             lease_expires_at = NULL
         WHERE job_id = $1
           AND worker_id = $2
           AND status IN ('claimed', 'running')
           AND lease_expires_at > NOW()
         RETURNING *`,
        [jobId, workerId]
      );

      if (res.rows.length === 0) {
        throw new ConflictError('Worker lease expired or ownership lost; completion fenced');
      }

      const job = res.rows[0];
      const hasRequiresReview = Boolean(
        updatedSnapshot?.canonicalDocument?.sections?.some((s) => s.verificationStatus === 'requires_review')
      );
      const targetReportStatus = hasRequiresReview ? 'changes_requested' : 'ready';
      const artifacts = updatedSnapshot?.artifacts;

      const versionGuard = await client.query(
        `UPDATE reports
         SET status = $3,
             docx_storage_key = COALESCE($4, docx_storage_key),
             pdf_storage_key = COALESCE($5, pdf_storage_key),
             docx_sha256 = COALESCE($6, docx_sha256),
             pdf_sha256 = COALESCE($7, pdf_sha256),
             updated_at = NOW()
         WHERE report_id = $1 AND current_snapshot_version = $2
         RETURNING report_id`,
        [
          job.report_id,
          job.snapshot_version,
          targetReportStatus,
          artifacts?.docx.storageKey ?? null,
          artifacts?.pdf.storageKey ?? null,
          artifacts?.docx.sha256 ?? null,
          artifacts?.pdf.sha256 ?? null,
        ]
      );

      if (versionGuard.rows.length === 0) {
        throw new ConflictError('Report snapshot version changed; stale job completion aborted');
      }

      if (updatedSnapshot) {
        await client.query(
          `UPDATE report_snapshots
           SET canonical_document = $3,
               metrics_json = $4
           WHERE report_id = $1 AND snapshot_version = $2`,
          [
            job.report_id,
            updatedSnapshot.snapshotVersion,
            JSON.stringify(updatedSnapshot.canonicalDocument),
            JSON.stringify(updatedSnapshot.metricsJson),
          ]
        );

        if (artifacts) {
          for (const art of [artifacts.pdf, artifacts.docx]) {
            await client.query(
              `INSERT INTO report_artifacts (
                 report_id, snapshot_version, format, storage_key, sha256, size_bytes, mime_type, status
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, 'ready')
               ON CONFLICT (report_id, snapshot_version, format)
               DO UPDATE SET
                 storage_key = EXCLUDED.storage_key,
                 sha256 = EXCLUDED.sha256,
                 size_bytes = EXCLUDED.size_bytes,
                 mime_type = EXCLUDED.mime_type,
                 status = 'ready',
                 created_at = NOW()`,
              [
                job.report_id,
                updatedSnapshot.snapshotVersion,
                art.format,
                art.storageKey,
                art.sha256,
                art.sizeBytes,
                art.mimeType,
              ]
            );
          }
        }
      }

      const requiresReviewSections = (updatedSnapshot?.canonicalDocument?.sections || [])
        .filter((s) => s.verificationStatus === 'requires_review')
        .map((s) => s.sectionKey);

      await client.query(
        `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
         VALUES ($1, NULL, $2, $3)`,
        [
          job.report_id,
          hasRequiresReview ? 'generation_requires_review' : 'generation_completed',
          JSON.stringify({
            jobId: job.job_id,
            workerId,
            snapshotVersion: job.snapshot_version,
            chartCount: updatedSnapshot?.chartCount ?? 0,
            reportStatus: targetReportStatus,
            aiSynthesisStatus: updatedSnapshot?.canonicalDocument?.metadata?.aiSynthesis?.status ?? null,
            requiresReviewSections,
          }),
        ]
      );

      return job;
    });
  }

  async failJobFenced(jobId: string, workerId: string, errorMessage: string): Promise<ReportGenerationJobRow> {
    return withTransaction(async (client) => {
      const found = await client.query<ReportGenerationJobRow>(
        `SELECT * FROM report_generation_jobs
         WHERE job_id = $1
           AND worker_id = $2
           AND status IN ('claimed', 'running')
           AND lease_expires_at > NOW()
         FOR UPDATE`,
        [jobId, workerId]
      );

      if (found.rows.length === 0) {
        throw new ConflictError('Worker lease expired or ownership lost; failure update fenced');
      }

      const job = found.rows[0];
      const safeError = errorMessage.slice(0, 1000);

      if (job.attempts < job.max_attempts) {
        const backoffSeconds = job.attempts * 30;
        const retryRes = await client.query<ReportGenerationJobRow>(
          `UPDATE report_generation_jobs
           SET status = 'queued',
               worker_id = NULL,
               lease_expires_at = NULL,
               next_run_at = NOW() + ($2 || ' seconds')::interval,
               error_message = $3
           WHERE job_id = $1
           RETURNING *`,
          [job.job_id, String(backoffSeconds), safeError]
        );
        await client.query(
          `UPDATE reports SET status = 'queued', updated_at = NOW() WHERE report_id = $1`,
          [job.report_id]
        );
        await client.query(
          `UPDATE report_job_outbox
           SET status = 'pending',
               next_attempt_at = NOW() + ($2 || ' seconds')::interval,
               last_error = $3
           WHERE job_id = $1`,
          [job.job_id, String(backoffSeconds), safeError]
        );
        return retryRes.rows[0];
      }

      const deadRes = await client.query<ReportGenerationJobRow>(
        `UPDATE report_generation_jobs
         SET status = 'dead_letter',
             finished_at = NOW(),
             lease_expires_at = NULL,
             error_message = $2
         WHERE job_id = $1
         RETURNING *`,
        [job.job_id, safeError]
      );
      await client.query(
        `UPDATE reports SET status = 'failed', updated_at = NOW() WHERE report_id = $1`,
        [job.report_id]
      );
      await client.query(
        `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
         VALUES ($1, NULL, 'generation_failed', $2)`,
        [job.report_id, JSON.stringify({ jobId: job.job_id, workerId, error: safeError })]
      );
      return deadRes.rows[0];
    });
  }

  async recoverExpiredLeases(limit = 20): Promise<{ requeued: number; deadLettered: number }> {
    return withTransaction(async (client) => {
      const expired = await client.query<ReportGenerationJobRow>(
        `SELECT * FROM report_generation_jobs
         WHERE status IN ('claimed', 'running')
           AND lease_expires_at <= NOW()
         ORDER BY lease_expires_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [limit]
      );

      let requeued = 0;
      let deadLettered = 0;

      for (const job of expired.rows) {
        if (job.attempts < job.max_attempts) {
          await client.query(
            `UPDATE report_generation_jobs
             SET status = 'queued',
                 worker_id = NULL,
                 lease_expires_at = NULL,
                 next_run_at = NOW(),
                 error_message = 'Recovered after worker lease expiry'
             WHERE job_id = $1`,
            [job.job_id]
          );
          await client.query(
            `UPDATE reports SET status = 'queued', updated_at = NOW() WHERE report_id = $1`,
            [job.report_id]
          );
          await client.query(
            `UPDATE report_job_outbox
             SET status = 'pending',
                 next_attempt_at = NOW(),
                 last_error = 'Recovered after worker lease expiry'
             WHERE job_id = $1`,
            [job.job_id]
          );
          requeued++;
        } else {
          await client.query(
            `UPDATE report_generation_jobs
             SET status = 'dead_letter',
                 finished_at = NOW(),
                 lease_expires_at = NULL,
                 error_message = 'Job lease expired after max attempts'
             WHERE job_id = $1`,
            [job.job_id]
          );
          await client.query(
            `UPDATE reports SET status = 'failed', updated_at = NOW() WHERE report_id = $1`,
            [job.report_id]
          );
          await client.query(
            `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
             VALUES ($1, NULL, 'generation_failed', $2)`,
            [job.report_id, JSON.stringify({ jobId: job.job_id, reason: 'lease_expired_max_attempts' })]
          );
          deadLettered++;
        }
      }

      return { requeued, deadLettered };
    });
  }

  async cleanupOrphanedArtifactBlobs(olderThanMinutes = 15, limit = 100): Promise<number> {
    const res = await query<{ storage_key: string }>(
      `WITH orphans AS (
         SELECT b.storage_key
         FROM report_artifact_blobs b
         WHERE b.created_at < NOW() - ($1::int * INTERVAL '1 minute')
           AND NOT EXISTS (
             SELECT 1 FROM report_artifacts a WHERE a.storage_key = b.storage_key
           )
         ORDER BY b.created_at ASC
         LIMIT $2
       )
       DELETE FROM report_artifact_blobs b
       USING orphans o
       WHERE b.storage_key = o.storage_key
       RETURNING b.storage_key`,
      [olderThanMinutes, limit]
    );
    return res.length;
  }
}

export const reportsJobsRepository = new ReportsJobsRepository();
