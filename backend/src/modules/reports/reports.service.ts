import crypto from 'crypto';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, ServiceUnavailableError } from '../../common/errors';
import { computeCanonicalWorkspaceMetrics } from '../../common/metrics';
import { toCalendarDateString } from './reports.pipeline';
import { reportsJobsService } from './reports.jobs.service';
import { reportsRepository } from './reports.repository';
import {
  assertCanCreateReport,
  assertCanEditReport,
  assertCanReviewReport,
  assertCanReviseReport,
  assertCanSubmitReport,
  assertCanViewReport,
  assertReportContentReadable,
  flagPrivateLogRestriction,
  isReportVersionAffected,
  PRIVATE_LOG_VERSION_BLOCKED_MESSAGE,
  assertSnapshotVerifiedForApproval,
  sanitizeTextForAI,
} from './reports.security';
import { ArtifactFormat, computeSha256, getArtifactStorage, MAX_ARTIFACT_SIZE_BYTES, SHA256_HEX_REGEX } from './reports.storage';
import { CanonicalReportDocument, ReportReviewDecision, ReportRow, ReportScopeType } from './reports.types';

function sanitizeReportForApi(report: ReportRow) {
  const {
    submit_idempotency_key: _sik,
    submit_request_hash: _srh,
    revise_idempotency_key: _rik,
    revise_request_hash: _rrh,
    revise_from_snapshot_version: _rfsv,
    ...rest
  } = report;
  return {
    ...rest,
    // Never expose raw private storage keys or internal idempotency metadata to API callers
    docx_storage_key: null,
    pdf_storage_key: null,
    has_docx: Boolean(report.docx_storage_key),
    has_pdf: Boolean(report.pdf_storage_key),
  };
}

export class ReportsService {
  private computeMissingFields(params: {
    tasksCount: number;
    goalsCount: number;
    userInputs?: Record<string, any>;
  }): string[] {
    const missing: string[] = [];
    const inputs = params.userInputs || {};
    if (!inputs.abstractNote || String(inputs.abstractNote).trim().length < 20) {
      missing.push('abstractNote');
    }
    if (!inputs.methodologyNote || String(inputs.methodologyNote).trim().length < 20) {
      missing.push('methodologyNote');
    }
    if (!inputs.architectureNote || String(inputs.architectureNote).trim().length < 20) {
      missing.push('architectureNote');
    }
    if (!Array.isArray(inputs.userAttachments) || inputs.userAttachments.length === 0) {
      missing.push('visualEvidence');
    }
    if (params.tasksCount === 0 && params.goalsCount === 0) {
      missing.push('executionEvidence');
    }
    return missing;
  }

  async createReport(
    callerUserId: string,
    body: {
      scopeType: ReportScopeType;
      teamId: string;
      subjectUserId?: string;
      templateVersionId?: string;
      format: 'ieee' | 'custom_template';
      title: string;
      periodStart: string;
      periodEnd: string;
      includePrivateLogs: boolean;
    }
  ) {
    const { team } = await assertCanCreateReport({
      callerUserId,
      scopeType: body.scopeType,
      teamId: body.teamId,
      subjectUserId: body.subjectUserId,
      includePrivateLogs: body.includePrivateLogs,
    });

    const snapshot = await reportsRepository.snapshotWorkspaceData({
      scopeType: body.scopeType,
      teamId: body.teamId,
      subjectUserId: body.subjectUserId,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      includePrivateLogs: body.includePrivateLogs,
    });

    const metricsJson = computeCanonicalWorkspaceMetrics({
      tasks: snapshot.tasks,
      goals: snapshot.goals,
      blockers: snapshot.blockers,
    });

    const evidenceItems = [
      ...snapshot.tasks.map((t: any) => ({
        evidenceOrigin: 'system_record' as const,
        sourceType: 'task',
        sourceId: String(t.task_id),
        snapshotPayload: {
          task_id: t.task_id,
          team_id: t.team_id,
          owner: t.owner ?? null,
          contributor_ids: Array.isArray(t.contributor_ids) ? t.contributor_ids : [],
          title: sanitizeTextForAI(t.title),
          status: t.status,
          priority: t.priority,
          due_date: toCalendarDateString(t.due_date) ?? null,
          created_at: t.created_at ?? null,
          completed_at: t.completed_at,
        },
        verified: true,
      })),
      ...snapshot.goals.map((g: any) => ({
        evidenceOrigin: 'system_record' as const,
        sourceType: 'goal',
        sourceId: String(g.goal_id),
        snapshotPayload: {
          goal_id: g.goal_id,
          team_id: g.team_id,
          owner_id: g.owner_id ?? null,
          title: sanitizeTextForAI(g.title),
          status: g.status,
          progress: g.progress,
          target_date: toCalendarDateString(g.target_date) ?? null,
        },
        verified: true,
      })),
      ...snapshot.blockers.map((b: any) => ({
        evidenceOrigin: 'system_record' as const,
        sourceType: 'blocker',
        sourceId: String(b.blocker_id),
        snapshotPayload: {
          blocker_id: b.blocker_id,
          team_id: b.team_id,
          title: sanitizeTextForAI(b.title),
          status: b.status,
          urgency: b.urgency,
          created_at: b.created_at ?? null,
          resolved_at: b.resolved_at ?? null,
        },
        verified: true,
      })),
      ...snapshot.submissions.map((s: any) => ({
        evidenceOrigin: 'system_record' as const,
        sourceType: 'daily_work',
        sourceId: String(s.submission_id),
        snapshotPayload: {
          submission_id: s.submission_id,
          team_id: s.team_id,
          user_id: s.user_id,
          submission_date: toCalendarDateString(s.submission_date) || s.submission_date,
          summary: sanitizeTextForAI(s.confirmed_summary || ''),
        },
        verified: true,
      })),
      ...(body.scopeType === 'individual' && body.includePrivateLogs
        ? snapshot.privateLogs.map((l: any) => ({
            evidenceOrigin: 'system_record' as const,
            sourceType: 'daily_log',
            sourceId: String(l.log_id),
            snapshotPayload: {
              log_id: l.log_id,
              log_date: toCalendarDateString(l.log_date) || l.log_date,
              summary: sanitizeTextForAI(l.entry_summary || l.entry_text || ''),
            },
            verified: true,
          }))
        : []),
    ];

    const missingFields = this.computeMissingFields({
      tasksCount: snapshot.tasks.length,
      goalsCount: snapshot.goals.length,
    });

    const canonicalDocument: CanonicalReportDocument = {
      schemaVersion: '1.0',
      metadata: {
        reportId: '',
        title: body.title,
        scopeType: body.scopeType,
        teamId: body.teamId,
        teamName: team.team_name,
        subjectUserId: body.subjectUserId ?? null,
        periodStart: body.periodStart,
        periodEnd: body.periodEnd,
        authors: snapshot.authors.map((a) => ({
          userId: a.user_id,
          fullName: a.full_name,
          role: a.role,
        })),
        snapshotVersion: 1,
        generatedAt: new Date().toISOString(),
      },
      sections: [
        {
          sectionKey: 'executive_metrics',
          title: 'Execution Metrics Summary',
          order: 1,
          isAiGenerated: false,
          blocks: [
            {
              type: 'table',
              headers: ['Metric', 'Value'],
              rows: [
                ['Tasks Completed / Total', `${metricsJson.tasksCompleted} / ${metricsJson.tasksTotal}`],
                ['Task Completion Rate', `${metricsJson.tasksCompletionPct}%`],
                ['Goals Average Progress', `${metricsJson.goalsAvgProgress}%`],
                ['Open Blockers (Critical)', `${metricsJson.openBlockersCount} (${metricsJson.criticalBlockersCount})`],
              ],
            },
          ],
          claims: [],
        },
        ...(body.scopeType === 'individual' && body.includePrivateLogs && snapshot.privateLogs.length > 0
          ? [
              {
                sectionKey: 'private_daily_logs',
                title: 'Personal Daily Logs (Private Opt-In)',
                order: 2,
                isAiGenerated: false,
                blocks: [
                  {
                    type: 'list' as const,
                    ordered: false,
                    items: snapshot.privateLogs.map(
                      (l: any) => `${toCalendarDateString(l.log_date) || ''}: ${sanitizeTextForAI(l.entry_summary || l.entry_text || '')}`
                    ),
                  },
                ],
                claims: [],
              },
            ]
          : []),
      ],
      references: [],
    };

    const report = await reportsRepository.createReportWithSnapshot({
      scopeType: body.scopeType,
      teamId: body.teamId,
      subjectUserId: body.subjectUserId,
      templateVersionId: body.templateVersionId,
      format: body.format,
      title: body.title,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      createdBy: callerUserId,
      includePrivateLogs: body.includePrivateLogs,
      missingFields,
      canonicalDocument,
      metricsJson,
      evidenceItems,
    });

    return {
      ...sanitizeReportForApi(report),
      evidence_count: evidenceItems.length,
    };
  }

  async listReports(
    callerUserId: string,
    queryParams: { scope?: ReportScopeType; teamId?: string; status?: string; limit: number; offset: number }
  ) {
    const rows = await reportsRepository.listReportsForUser({
      userId: callerUserId,
      scope: queryParams.scope,
      teamId: queryParams.teamId,
      status: queryParams.status,
      limit: queryParams.limit,
      offset: queryParams.offset,
    });
    return flagPrivateLogRestriction(callerUserId, rows.map(sanitizeReportForApi));
  }

  async getReportById(callerUserId: string, reportId: string) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }
    await assertCanViewReport(callerUserId, report);
    await assertReportContentReadable(callerUserId, report);

    const [snapshot, evidence, latestJob] = await Promise.all([
      reportsRepository.getLatestSnapshot(reportId, report.current_snapshot_version),
      reportsRepository.getReportEvidence(reportId, report.current_snapshot_version),
      reportsRepository.getLatestJob(reportId),
    ]);

    return {
      report: sanitizeReportForApi(report),
      snapshot,
      evidence,
      latestJob,
    };
  }

  async updateReportInputs(
    callerUserId: string,
    reportId: string,
    body: {
      title?: string;
      abstractNote?: string;
      methodologyNote?: string;
      architectureNote?: string;
      demoUrl?: string;
      repoUrl?: string;
      references?: string[];
      userAttachments?: Array<{ label: string; url: string; sourceType: 'screenshot' | 'diagram' | 'external_link' }>;
    }
  ) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }
    await assertCanEditReport(callerUserId, report);

    const mergedInputs = {
      ...(report.user_inputs || {}),
      ...body,
    };
    const evidence = await reportsRepository.getReportEvidence(reportId, report.current_snapshot_version);
    const tasksCount = evidence.filter((e) => e.source_type === 'task').length;
    const goalsCount = evidence.filter((e) => e.source_type === 'goal').length;

    const missingFields = this.computeMissingFields({
      tasksCount,
      goalsCount,
      userInputs: mergedInputs,
    });

    const updated = await reportsRepository.updateReportInputs({
      reportId,
      actorId: callerUserId,
      snapshotVersion: report.current_snapshot_version,
      title: body.title,
      userInputs: mergedInputs,
      missingFields,
      userAttachments: body.userAttachments,
    });
    return sanitizeReportForApi(updated);
  }

  async getReportStatus(callerUserId: string, reportId: string) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }
    await assertCanViewReport(callerUserId, report);
    let latestJob = await reportsRepository.getLatestJob(reportId);

    // Opportunistic overlap-safe recovery when a polled job's lease has expired
    if (
      latestJob &&
      (latestJob.status === 'claimed' || latestJob.status === 'running') &&
      latestJob.lease_expires_at &&
      new Date(latestJob.lease_expires_at).getTime() <= Date.now()
    ) {
      await reportsJobsService.runRecoverySweeper().catch(() => {});
      latestJob = await reportsRepository.getLatestJob(reportId);
    }

    return {
      report_id: report.report_id,
      report_status: report.status,
      snapshot_version: report.current_snapshot_version,
      job_id: latestJob?.job_id || null,
      job_status: latestJob?.status || null,
      attempts: latestJob?.attempts ?? 0,
      max_attempts: latestJob?.max_attempts ?? null,
      lease_expires_at: latestJob?.lease_expires_at || null,
      started_at: latestJob?.started_at || null,
      finished_at: latestJob?.finished_at || null,
      error_message: latestJob?.error_message || null,
      docx_sha256: report.docx_sha256,
      pdf_sha256: report.pdf_sha256,
    };
  }

  async downloadReportArtifact(callerUserId: string, reportId: string, format: ArtifactFormat) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }

    await assertCanViewReport(callerUserId, report);
    await assertReportContentReadable(callerUserId, report);

    if (!['ready', 'submitted', 'approved'].includes(report.status)) {
      throw new ConflictError(`Report artifacts cannot be downloaded while report is in '${report.status}' state`);
    }
    if (report.status === 'approved' && report.approved_snapshot_version !== report.current_snapshot_version) {
      throw new ConflictError('Approved snapshot version mismatch');
    }

    const snapshot = await reportsRepository.getLatestSnapshot(reportId, report.current_snapshot_version);
    if (!snapshot) {
      throw new NotFoundError('Report snapshot not found');
    }

    // Block distribution of reports requiring human review or containing unverified claims
    assertSnapshotVerifiedForApproval(snapshot.canonical_document);

    const artifact = await reportsRepository.getReportArtifact(
      reportId,
      report.current_snapshot_version,
      format
    );
    const expectedKey = format === 'pdf' ? report.pdf_storage_key : report.docx_storage_key;
    const expectedSha = format === 'pdf' ? report.pdf_sha256 : report.docx_sha256;

    if (!artifact || !expectedKey || !expectedSha) {
      throw new NotFoundError(`Requested ${format.toUpperCase()} artifact not found`);
    }
    if (
      artifact.report_id !== report.report_id ||
      artifact.snapshot_version !== report.current_snapshot_version ||
      artifact.storage_key !== expectedKey ||
      artifact.sha256 !== expectedSha
    ) {
      throw new ConflictError('Report artifact association mismatch');
    }

    if (
      !Number.isInteger(artifact.size_bytes) ||
      artifact.size_bytes <= 0 ||
      artifact.size_bytes > MAX_ARTIFACT_SIZE_BYTES ||
      !SHA256_HEX_REGEX.test(artifact.sha256)
    ) {
      throw new ServiceUnavailableError('Artifact metadata is malformed or exceeds size limits');
    }

    let buffer: Buffer;
    try {
      buffer = await getArtifactStorage().downloadArtifact({
        storageKey: artifact.storage_key,
        expectedSha256: artifact.sha256,
      });
    } catch (err: any) {
      if (err instanceof NotFoundError || err instanceof ServiceUnavailableError) {
        throw err;
      }
      throw new ServiceUnavailableError('Artifact storage unavailable');
    }

    // Re-verify SHA-256 and byte length before streaming
    const actualSha = computeSha256(buffer);
    if (actualSha !== artifact.sha256 || buffer.length !== artifact.size_bytes) {
      throw new ServiceUnavailableError('Artifact integrity verification failed');
    }

    return {
      buffer,
      mimeType: artifact.mime_type,
      filename: `report-${report.report_id}-v${report.current_snapshot_version}.${format}`,
      sha256: artifact.sha256,
      sizeBytes: buffer.length,
      snapshotVersion: report.current_snapshot_version,
    };
  }

  async recordArtifactDownloadedAudit(params: {
    reportId: string;
    actorId: string;
    format: ArtifactFormat;
    snapshotVersion: number;
    sha256: string;
    sizeBytes: number;
  }): Promise<void> {
    await reportsRepository.recordArtifactDownloadedAudit(params);
  }

  private hashWorkflowPayload(payload: Record<string, any>): string {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  async submitReport(
    callerUserId: string,
    reportId: string,
    body: { note?: string; reviewerId?: string },
    idempotencyKey?: string
  ) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }
    await assertCanSubmitReport(callerUserId, report);
    // Reviewers could never read an affected version, so it cannot be put into review as is.
    if (await isReportVersionAffected(reportId)) {
      throw new ConflictError(PRIVATE_LOG_VERSION_BLOCKED_MESSAGE);
    }

    if (body.reviewerId) {
      if (body.reviewerId === report.created_by || body.reviewerId === report.subject_user_id) {
        throw new BadRequestError('Report creator or subject cannot be assigned as reviewer');
      }
      await assertCanReviewReport(body.reviewerId, report);
    }

    const requestHash = idempotencyKey
      ? this.hashWorkflowPayload({
          action: 'submit',
          reportId,
          snapshotVersion: report.current_snapshot_version,
          note: body.note ?? null,
          reviewerId: body.reviewerId ?? null,
        })
      : undefined;

    const { report: submitted, replayed } = await reportsRepository.submitReport({
      reportId,
      actorId: callerUserId,
      idempotencyKey,
      requestHash,
      reviewerId: body.reviewerId,
      note: body.note,
    });

    return {
      report: sanitizeReportForApi(submitted),
      replayed,
    };
  }

  async listReviewQueue(
    callerUserId: string,
    queryParams: {
      status: 'submitted' | 'changes_requested' | 'approved' | 'rejected' | 'all';
      scope?: ReportScopeType;
      teamId?: string;
      limit: number;
      offset: number;
    }
  ) {
    const rows = await reportsRepository.listReviewQueueForUser({
      userId: callerUserId,
      status: queryParams.status,
      scope: queryParams.scope,
      teamId: queryParams.teamId,
      limit: queryParams.limit,
      offset: queryParams.offset,
    });
    return flagPrivateLogRestriction(callerUserId, rows.map(sanitizeReportForApi));
  }

  async listReviewsForReport(callerUserId: string, reportId: string) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }
    await assertCanViewReport(callerUserId, report);
    const reviews = await reportsRepository.listReviewsForReport(reportId);
    return {
      reportId: report.report_id,
      status: report.status,
      currentSnapshotVersion: report.current_snapshot_version,
      approvedSnapshotVersion: report.approved_snapshot_version ?? null,
      reviews,
    };
  }

  async reviewReport(
    callerUserId: string,
    reportId: string,
    idempotencyKey: string,
    body: { decision: ReportReviewDecision; comments?: string }
  ) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }
    await assertCanReviewReport(callerUserId, report);
    // A reviewer cannot read an affected version, so they must not approve it; asking for changes / rejecting is
    // allowed so a submitted old report can be sent back and the author can create a clean version.
    if (body.decision === 'approved' && (await isReportVersionAffected(reportId))) {
      throw new ForbiddenError(PRIVATE_LOG_VERSION_BLOCKED_MESSAGE);
    }
    if (report.assigned_reviewer_id && report.assigned_reviewer_id !== callerUserId) {
      throw new ForbiddenError('This report is assigned to a specific reviewer');
    }

    const requestHash = this.hashWorkflowPayload({
      action: 'review',
      reportId,
      decision: body.decision,
      comments: body.comments ?? null,
    });

    const { report: updated, review, replayed } = await reportsRepository.reviewReport({
      reportId,
      reviewerId: callerUserId,
      decision: body.decision,
      comments: body.comments,
      idempotencyKey,
      requestHash,
    });

    return {
      report: sanitizeReportForApi(updated),
      review,
      replayed,
    };
  }

  async reviseReport(
    callerUserId: string,
    reportId: string,
    body: { reSnapshotWorkspace?: boolean },
    idempotencyKey?: string
  ) {
    const report = await reportsRepository.getReportById(reportId);
    if (!report) {
      throw new NotFoundError('Report not found');
    }
    await assertCanReviseReport(callerUserId, report);

    // An affected version cannot be cloned (its generated text may embed log content): rebuild from workspace data.
    const reSnapshotWorkspace = Boolean(body.reSnapshotWorkspace) || (await isReportVersionAffected(reportId));
    const requestHash = idempotencyKey
      ? this.hashWorkflowPayload({
          action: 'revise',
          reportId,
          reSnapshotWorkspace,
        })
      : undefined;

    let newSnapshot:
      | {
          canonicalDocument: CanonicalReportDocument;
          metricsJson: ReturnType<typeof computeCanonicalWorkspaceMetrics>;
          includePrivateLogs: boolean;
          evidenceItems: Array<{
            evidenceOrigin: 'system_record' | 'user_uploaded' | 'external_verified';
            sourceType: string;
            sourceId: string;
            snapshotPayload: Record<string, any>;
            verified: boolean;
          }>;
        }
      | undefined;

    if (reSnapshotWorkspace) {
      const [prevSnap, prevEvidence] = await Promise.all([
        reportsRepository.getLatestSnapshot(reportId, report.current_snapshot_version),
        reportsRepository.getReportEvidence(reportId, report.current_snapshot_version),
      ]);
      // Private-log opt-in is disabled: new snapshot versions never include personal logs.
      const includePrivateLogs = false;

      const seenUploaded = new Set<string>();
      const preservedUserUploaded = prevEvidence
        .filter((e) => e.evidence_origin === 'user_uploaded')
        .filter((e) => {
          const dedupeKey = `${e.source_type}::${e.source_id}`;
          if (seenUploaded.has(dedupeKey)) return false;
          seenUploaded.add(dedupeKey);
          return true;
        })
        .map((e) => ({
          evidenceOrigin: 'user_uploaded' as const,
          sourceType: e.source_type,
          sourceId: e.source_id,
          snapshotPayload: e.snapshot_payload,
          verified: false,
        }));

      const snapshot = await reportsRepository.snapshotWorkspaceData({
        scopeType: report.scope_type,
        teamId: report.team_id,
        subjectUserId: report.subject_user_id ?? undefined,
        periodStart: report.period_start,
        periodEnd: report.period_end,
        includePrivateLogs,
      });

      const metricsJson = computeCanonicalWorkspaceMetrics({
        tasks: snapshot.tasks,
        goals: snapshot.goals,
        blockers: snapshot.blockers,
      });

      const evidenceItems = [
        ...snapshot.tasks.map((t: any) => ({
          evidenceOrigin: 'system_record' as const,
          sourceType: 'task',
          sourceId: String(t.task_id),
          snapshotPayload: {
            task_id: t.task_id,
            team_id: t.team_id,
            owner: t.owner ?? null,
            contributor_ids: Array.isArray(t.contributor_ids) ? t.contributor_ids : [],
            title: sanitizeTextForAI(t.title),
            status: t.status,
            priority: t.priority,
            due_date: toCalendarDateString(t.due_date) ?? null,
            created_at: t.created_at ?? null,
            completed_at: t.completed_at,
          },
          verified: true,
        })),
        ...snapshot.goals.map((g: any) => ({
          evidenceOrigin: 'system_record' as const,
          sourceType: 'goal',
          sourceId: String(g.goal_id),
          snapshotPayload: {
            goal_id: g.goal_id,
            team_id: g.team_id,
            owner_id: g.owner_id ?? null,
            title: sanitizeTextForAI(g.title),
            status: g.status,
            progress: g.progress,
            target_date: toCalendarDateString(g.target_date) ?? null,
          },
          verified: true,
        })),
        ...snapshot.blockers.map((b: any) => ({
          evidenceOrigin: 'system_record' as const,
          sourceType: 'blocker',
          sourceId: String(b.blocker_id),
          snapshotPayload: {
            blocker_id: b.blocker_id,
            team_id: b.team_id,
            title: sanitizeTextForAI(b.title),
            status: b.status,
            urgency: b.urgency,
            created_at: b.created_at ?? null,
            resolved_at: b.resolved_at ?? null,
          },
          verified: true,
        })),
        ...snapshot.submissions.map((s: any) => ({
          evidenceOrigin: 'system_record' as const,
          sourceType: 'daily_work',
          sourceId: String(s.submission_id),
          snapshotPayload: {
            submission_id: s.submission_id,
            team_id: s.team_id,
            user_id: s.user_id,
            submission_date: toCalendarDateString(s.submission_date) || s.submission_date,
            summary: sanitizeTextForAI(s.confirmed_summary || ''),
          },
          verified: true,
        })),
        ...(report.scope_type === 'individual' && includePrivateLogs
          ? snapshot.privateLogs.map((l: any) => ({
              evidenceOrigin: 'system_record' as const,
              sourceType: 'daily_log',
              sourceId: String(l.log_id),
              snapshotPayload: {
                log_id: l.log_id,
                log_date: toCalendarDateString(l.log_date) || l.log_date,
                summary: sanitizeTextForAI(l.entry_summary || l.entry_text || ''),
              },
              verified: true,
            }))
          : []),
        ...preservedUserUploaded,
      ];

      const prevDoc = prevSnap?.canonical_document;
      const canonicalDocument: CanonicalReportDocument = {
        schemaVersion: '1.0',
        metadata: {
          reportId: report.report_id,
          title: report.title,
          scopeType: report.scope_type,
          teamId: report.team_id,
          teamName: prevDoc?.metadata?.teamName || '',
          subjectUserId: report.subject_user_id ?? null,
          periodStart: report.period_start,
          periodEnd: report.period_end,
          authors: snapshot.authors.map((a) => ({
            userId: a.user_id,
            fullName: a.full_name,
            role: a.role,
          })),
          snapshotVersion: report.current_snapshot_version + 1,
          generatedAt: new Date().toISOString(),
        },
        sections: [
          {
            sectionKey: 'executive_metrics',
            title: 'Execution Metrics Summary',
            order: 1,
            isAiGenerated: false,
            blocks: [
              {
                type: 'table',
                headers: ['Metric', 'Value'],
                rows: [
                  ['Tasks Completed / Total', `${metricsJson.tasksCompleted} / ${metricsJson.tasksTotal}`],
                  ['Task Completion Rate', `${metricsJson.tasksCompletionPct}%`],
                  ['Goals Average Progress', `${metricsJson.goalsAvgProgress}%`],
                  ['Open Blockers (Critical)', `${metricsJson.openBlockersCount} (${metricsJson.criticalBlockersCount})`],
                ],
              },
            ],
            claims: [],
          },
        ],
        references: [],
      };

      newSnapshot = {
        canonicalDocument,
        metricsJson,
        includePrivateLogs,
        evidenceItems,
      };
    }

    const { report: revised, replayed } = await reportsRepository.reviseReport({
      reportId,
      actorId: callerUserId,
      idempotencyKey,
      requestHash,
      newSnapshot,
    });

    return {
      report: sanitizeReportForApi(revised),
      replayed,
    };
  }
}

export const reportsService = new ReportsService();
