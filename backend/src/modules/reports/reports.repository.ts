import { PoolClient } from 'pg';
import { istDateFromTimestamp } from '../../common/timezone';
import { ConflictError, NotFoundError } from '../../common/errors';
import { query, queryOne, withTransaction } from '../../db/client';
import { assertSnapshotVerifiedForApproval } from './reports.security';
import { MAX_ARTIFACT_SIZE_BYTES, SHA256_HEX_REGEX } from './reports.storage';
import {
  CanonicalReportDocument,
  ReportEvidenceRow,
  ReportGenerationJobRow,
  ReportReviewDecision,
  ReportReviewRow,
  ReportRow,
  ReportScopeType,
  ReportSnapshotRow,
} from './reports.types';
import { CanonicalWorkspaceMetrics } from '../../common/metrics';

export class ReportsRepository {
  async listReportsForUser(params: {
    userId: string;
    scope?: ReportScopeType;
    teamId?: string;
    status?: string;
    limit: number;
    offset: number;
  }): Promise<ReportRow[]> {
    const conditions: string[] = [
      `(
        EXISTS (
          SELECT 1 FROM team_members tm
          WHERE tm.team_id = r.team_id AND tm.user_id = $1
            AND (
              r.scope_type = 'team'
              OR (r.scope_type = 'classroom' AND tm.role IN ('owner', 'admin'))
              OR (
                r.scope_type = 'individual'
                AND (r.created_by = $1 OR r.subject_user_id = $1 OR tm.role IN ('owner', 'admin', 'manager'))
              )
            )
        )
        OR EXISTS (
          SELECT 1 FROM teams t
          JOIN team_members ptm ON ptm.team_id = t.parent_team_id AND ptm.user_id = $1 AND ptm.role IN ('owner', 'admin')
          WHERE t.team_id = r.team_id
            AND r.scope_type IN ('team', 'individual')
        )
      )`,
    ];
    const values: any[] = [params.userId];
    let idx = 2;

    if (params.scope) {
      conditions.push(`r.scope_type = $${idx++}`);
      values.push(params.scope);
    }
    if (params.teamId) {
      conditions.push(`r.team_id = $${idx++}`);
      values.push(params.teamId);
    }
    if (params.status) {
      conditions.push(`r.status = $${idx++}`);
      values.push(params.status);
    }

    values.push(params.limit, params.offset);
    return query<ReportRow>(
      `SELECT r.*, r.period_start::text AS period_start, r.period_end::text AS period_end
       FROM reports r
       WHERE ${conditions.join(' AND ')}
       ORDER BY r.created_at DESC
       LIMIT $${idx++} OFFSET $${idx}`,
      values
    );
  }

  /**
   * Of the given reports, the ids whose CURRENT version holds personal daily-log content: the snapshot opted in,
   * it has a private_daily_logs section, or it has daily_log evidence. Generated text and stored PDF/DOCX files
   * of such a version may embed that content, so the whole version counts as affected. Read-only.
   */
  async findReportIdsWithPrivateLogContent(reportIds: string[]): Promise<Set<string>> {
    if (!reportIds.length) return new Set();
    const rows = await query<{ report_id: string }>(
      `SELECT r.report_id FROM reports r
       WHERE r.report_id = ANY($1::uuid[])
         AND (
           EXISTS (
             SELECT 1 FROM report_snapshots s
             WHERE s.report_id = r.report_id AND s.snapshot_version = r.current_snapshot_version
               AND (s.include_private_logs = true
                    OR s.canonical_document::jsonb @> '{"sections":[{"sectionKey":"private_daily_logs"}]}'::jsonb)
           )
           OR EXISTS (
             SELECT 1 FROM report_evidence e
             WHERE e.report_id = r.report_id AND e.snapshot_version = r.current_snapshot_version
               AND e.source_type = 'daily_log'
           )
         )`,
      [reportIds]
    );
    return new Set(rows.map((r) => r.report_id));
  }

  async getReportById(reportId: string): Promise<ReportRow | null> {
    return queryOne<ReportRow>(
      'SELECT *, period_start::text AS period_start, period_end::text AS period_end FROM reports WHERE report_id = $1',
      [reportId]
    );
  }

  async getLatestSnapshot(reportId: string, version: number): Promise<ReportSnapshotRow | null> {
    return queryOne<ReportSnapshotRow>(
      'SELECT * FROM report_snapshots WHERE report_id = $1 AND snapshot_version = $2',
      [reportId, version]
    );
  }

  async getReportEvidence(reportId: string, version: number): Promise<ReportEvidenceRow[]> {
    return query<ReportEvidenceRow>(
      'SELECT * FROM report_evidence WHERE report_id = $1 AND snapshot_version = $2 ORDER BY created_at ASC',
      [reportId, version]
    );
  }

  async getLatestJob(reportId: string): Promise<ReportGenerationJobRow | null> {
    return queryOne<ReportGenerationJobRow>(
      'SELECT * FROM report_generation_jobs WHERE report_id = $1 ORDER BY created_at DESC LIMIT 1',
      [reportId]
    );
  }

  async getReportArtifact(
    reportId: string,
    snapshotVersion: number,
    format: 'pdf' | 'docx'
  ): Promise<{
    artifact_id: string;
    report_id: string;
    snapshot_version: number;
    format: 'pdf' | 'docx';
    storage_key: string;
    sha256: string;
    size_bytes: number;
    mime_type: string;
    status: string;
  } | null> {
    return queryOne(
      `SELECT artifact_id, report_id, snapshot_version, format, storage_key, sha256, size_bytes, mime_type, status
       FROM report_artifacts
       WHERE report_id = $1 AND snapshot_version = $2 AND format = $3 AND status = 'ready'`,
      [reportId, snapshotVersion, format]
    );
  }

  async recordArtifactDownloadedAudit(params: {
    reportId: string;
    actorId: string;
    format: 'pdf' | 'docx';
    snapshotVersion: number;
    sha256: string;
    sizeBytes: number;
  }): Promise<void> {
    await query(
      `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
       VALUES ($1, $2, 'downloaded', $3)`,
      [
        params.reportId,
        params.actorId,
        JSON.stringify({
          format: params.format,
          snapshotVersion: params.snapshotVersion,
          sha256: params.sha256,
          sizeBytes: params.sizeBytes,
        }),
      ]
    );
  }

  async snapshotWorkspaceData(params: {
    scopeType: ReportScopeType;
    teamId: string;
    subjectUserId?: string;
    periodStart: string;
    periodEnd: string;
    includePrivateLogs: boolean;
  }) {
    const { scopeType, teamId, subjectUserId, periodStart, periodEnd, includePrivateLogs } = params;

    let teamIds: string[] = [teamId];
    if (scopeType === 'classroom') {
      const subTeams = await query<{ team_id: string }>('SELECT team_id FROM teams WHERE parent_team_id = $1', [teamId]);
      teamIds = [teamId, ...subTeams.map((s) => s.team_id)];
    }

    const authors = await query<{ user_id: string; full_name: string; role: string }>(
      `SELECT u.user_id, u.full_name, tm.role
       FROM team_members tm
       JOIN users u ON u.user_id = tm.user_id
       WHERE tm.team_id = ANY($1::uuid[])
       ${scopeType === 'individual' ? 'AND tm.user_id = $2' : ''}
       ORDER BY tm.joined_at ASC`,
      scopeType === 'individual' ? [teamIds, subjectUserId] : [teamIds]
    );

    const tasks = await query<any>(
      `SELECT t.task_id, t.project_id, t.title,
              CASE
                WHEN t.completed_at IS NOT NULL AND ${istDateFromTimestamp('t.completed_at')} > $3::date THEN 'in_progress'
                ELSE t.status
              END AS status,
              t.priority, t.due_date, t.completed_at, t.created_at, t.owner, p.team_id,
              COALESCE(
                (SELECT array_agg(DISTINCT tc.user_id) FROM task_contributors tc WHERE tc.task_id = t.task_id),
                '{}'
              ) AS contributor_ids
       FROM tasks t
       JOIN projects p ON p.project_id = t.project_id
       WHERE p.team_id = ANY($1::uuid[])
         AND ${istDateFromTimestamp('t.created_at')} <= $3::date
         AND (
           (t.completed_at IS NULL AND t.status NOT IN ('done', 'completed'))
           OR ${istDateFromTimestamp('t.completed_at')} >= $2::date
           OR (t.completed_at IS NULL AND t.status IN ('done', 'completed') AND ${istDateFromTimestamp('t.created_at')} >= $2::date)
         )
         ${scopeType === 'individual' ? 'AND (t.owner = $4 OR t.reviewer = $4 OR EXISTS (SELECT 1 FROM task_contributors tc WHERE tc.task_id = t.task_id AND tc.user_id = $4))' : ''}`,
      scopeType === 'individual' ? [teamIds, periodStart, periodEnd, subjectUserId] : [teamIds, periodStart, periodEnd]
    );

    const goals = await query<any>(
      `SELECT g.goal_id, g.title,
              CASE
                WHEN g.completed_at IS NOT NULL AND ${istDateFromTimestamp('g.completed_at')} > $3::date THEN 'in_progress'
                ELSE g.status
              END AS status,
              g.progress, g.target_date, g.team_id, g.owner_id
       FROM goals g
       WHERE g.team_id = ANY($1::uuid[])
         AND ${istDateFromTimestamp('g.created_at')} <= $3::date
         AND (
           (g.completed_at IS NULL AND g.status NOT IN ('completed', 'done'))
           OR ${istDateFromTimestamp('g.completed_at')} >= $2::date
           OR (g.completed_at IS NULL AND g.status IN ('completed', 'done') AND ${istDateFromTimestamp('g.created_at')} >= $2::date)
         )
         ${scopeType === 'individual' ? 'AND (g.owner_id = $4 OR g.created_by = $4)' : ''}`,
      scopeType === 'individual' ? [teamIds, periodStart, periodEnd, subjectUserId] : [teamIds, periodStart, periodEnd]
    );

    const blockers = await query<any>(
      `SELECT b.blocker_id, b.title,
              CASE
                WHEN b.resolved_at IS NOT NULL AND ${istDateFromTimestamp('b.resolved_at')} > $3::date THEN 'open'
                ELSE b.status
              END AS status,
              b.urgency, b.created_at, b.resolved_at, b.team_id
       FROM blockers b
       WHERE b.team_id = ANY($1::uuid[])
         AND ${istDateFromTimestamp('b.created_at')} <= $3::date
         AND (
           (b.resolved_at IS NULL AND b.status NOT IN ('resolved', 'closed'))
           OR ${istDateFromTimestamp('b.resolved_at')} >= $2::date
           OR (b.resolved_at IS NULL AND b.status IN ('resolved', 'closed') AND ${istDateFromTimestamp('b.created_at')} >= $2::date)
         )
         ${scopeType === 'individual' ? 'AND b.created_by = $4' : ''}`,
      scopeType === 'individual' ? [teamIds, periodStart, periodEnd, subjectUserId] : [teamIds, periodStart, periodEnd]
    );

    const submissions = await query<any>(
      `SELECT dws.submission_id, dws.team_id, dws.user_id, dws.work_date::text AS submission_date, dws.confirmed_summary
       FROM daily_work_submissions dws
       WHERE dws.team_id = ANY($1::uuid[])
         AND dws.work_date >= $2::date AND dws.work_date <= $3::date
         ${scopeType === 'individual' ? 'AND dws.user_id = $4' : ''}`,
      scopeType === 'individual' ? [teamIds, periodStart, periodEnd, subjectUserId] : [teamIds, periodStart, periodEnd]
    );

    // Personal daily_logs are never read into report snapshots (private to their author).
    const privateLogs: any[] = [];

    return { authors, tasks, goals, blockers, submissions, privateLogs };
  }

  async createReportWithSnapshot(params: {
    scopeType: ReportScopeType;
    teamId: string;
    subjectUserId?: string;
    templateVersionId?: string;
    format: 'ieee' | 'custom_template';
    title: string;
    periodStart: string;
    periodEnd: string;
    createdBy: string;
    includePrivateLogs: boolean;
    missingFields: string[];
    canonicalDocument: CanonicalReportDocument;
    metricsJson: CanonicalWorkspaceMetrics;
    evidenceItems: Array<{
      evidenceOrigin: 'system_record' | 'user_uploaded' | 'external_verified';
      sourceType: string;
      sourceId: string;
      snapshotPayload: Record<string, any>;
      verified: boolean;
    }>;
  }): Promise<ReportRow> {
    return withTransaction(async (client: PoolClient) => {
      const reportRes = await client.query<ReportRow>(
        `INSERT INTO reports (
          scope_type, team_id, subject_user_id, created_by, template_version_id,
          format, title, period_start, period_end, status, current_snapshot_version, missing_fields
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'draft', 1, $10)
        RETURNING *, period_start::text AS period_start, period_end::text AS period_end`,
        [
          params.scopeType,
          params.teamId,
          params.subjectUserId ?? null,
          params.createdBy,
          params.templateVersionId ?? null,
          params.format,
          params.title,
          params.periodStart,
          params.periodEnd,
          JSON.stringify(params.missingFields),
        ]
      );
      const report = reportRes.rows[0];

      const docWithId: CanonicalReportDocument = {
        ...params.canonicalDocument,
        metadata: { ...params.canonicalDocument.metadata, reportId: report.report_id },
      };

      await client.query(
        `INSERT INTO report_snapshots (report_id, snapshot_version, canonical_document, metrics_json, include_private_logs)
         VALUES ($1, 1, $2, $3, $4)`,
        [report.report_id, JSON.stringify(docWithId), JSON.stringify(params.metricsJson), params.includePrivateLogs]
      );

      for (const ev of params.evidenceItems) {
        await client.query(
          `INSERT INTO report_evidence (report_id, snapshot_version, evidence_origin, source_type, source_id, snapshot_payload, verified)
           VALUES ($1, 1, $2, $3, $4, $5, $6)`,
          [report.report_id, ev.evidenceOrigin, ev.sourceType, ev.sourceId, JSON.stringify(ev.snapshotPayload), ev.verified]
        );
      }

      await client.query(
        `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
         VALUES ($1, $2, 'created', $3)`,
        [
          report.report_id,
          params.createdBy,
          JSON.stringify({ scopeType: params.scopeType, format: params.format, evidenceCount: params.evidenceItems.length }),
        ]
      );

      return report;
    });
  }

  async updateReportInputs(params: {
    reportId: string;
    actorId: string;
    snapshotVersion: number;
    title?: string;
    userInputs: Record<string, any>;
    missingFields: string[];
    userAttachments?: Array<{ label: string; url: string; sourceType: string }>;
  }): Promise<ReportRow> {
    return withTransaction(async (client: PoolClient) => {
      const updatedRes = await client.query<ReportRow>(
        `UPDATE reports
         SET title = COALESCE($2, title),
             user_inputs = $3,
             missing_fields = $4,
             updated_at = NOW()
         WHERE report_id = $1
           AND status IN ('draft', 'changes_requested', 'failed')
           AND NOT EXISTS (
             SELECT 1 FROM report_reviews rr
             WHERE rr.report_id = reports.report_id
               AND rr.snapshot_version = reports.current_snapshot_version
           )
         RETURNING *, period_start::text AS period_start, period_end::text AS period_end`,
        [params.reportId, params.title ?? null, JSON.stringify(params.userInputs), JSON.stringify(params.missingFields)]
      );

      if (updatedRes.rows.length === 0) {
        throw new ConflictError(
          'Report cannot be edited because it is not in an editable state or this snapshot has already been reviewed'
        );
      }

      if (params.userAttachments && params.userAttachments.length > 0) {
        await client.query(
          `DELETE FROM report_evidence
           WHERE report_id = $1 AND snapshot_version = $2 AND evidence_origin = 'user_uploaded'`,
          [params.reportId, params.snapshotVersion]
        );
        for (const att of params.userAttachments) {
          // Security: user-uploaded attachments ALWAYS start with verified = FALSE
          await client.query(
            `INSERT INTO report_evidence (report_id, snapshot_version, evidence_origin, source_type, source_id, snapshot_payload, verified)
             VALUES ($1, $2, 'user_uploaded', $3, $4, $5, FALSE)`,
            [params.reportId, params.snapshotVersion, att.sourceType, att.url, JSON.stringify(att)]
          );
        }
      }

      await client.query(
        `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
         VALUES ($1, $2, 'inputs_updated', $3)`,
        [params.reportId, params.actorId, JSON.stringify({ attachmentCount: params.userAttachments?.length ?? 0 })]
      );

      return updatedRes.rows[0];
    });
  }

  private async verifySnapshotAndArtifactsForTransition(
    client: PoolClient,
    report: ReportRow
  ): Promise<void> {
    const snapRes = await client.query<ReportSnapshotRow>(
      `SELECT * FROM report_snapshots WHERE report_id = $1 AND snapshot_version = $2`,
      [report.report_id, report.current_snapshot_version]
    );
    const snapshot = snapRes.rows[0];
    if (!snapshot) {
      throw new NotFoundError('Report snapshot not found for current version');
    }

    assertSnapshotVerifiedForApproval(snapshot.canonical_document);

    if (!report.pdf_storage_key || !report.pdf_sha256 || !report.docx_storage_key || !report.docx_sha256) {
      throw new ConflictError('PDF and DOCX artifacts must be generated for the current snapshot before submission or approval');
    }

    const artRes = await client.query<{
      format: 'pdf' | 'docx';
      storage_key: string;
      sha256: string;
      size_bytes: number;
      status: string;
    }>(
      `SELECT format, storage_key, sha256, size_bytes, status
       FROM report_artifacts
       WHERE report_id = $1 AND snapshot_version = $2 AND status = 'ready'`,
      [report.report_id, report.current_snapshot_version]
    );
    const pdfArt = artRes.rows.find((a) => a.format === 'pdf');
    const docxArt = artRes.rows.find((a) => a.format === 'docx');
    if (
      !pdfArt ||
      !docxArt ||
      pdfArt.storage_key !== report.pdf_storage_key ||
      pdfArt.sha256 !== report.pdf_sha256 ||
      docxArt.storage_key !== report.docx_storage_key ||
      docxArt.sha256 !== report.docx_sha256 ||
      !Number.isInteger(pdfArt.size_bytes) ||
      pdfArt.size_bytes <= 0 ||
      pdfArt.size_bytes > MAX_ARTIFACT_SIZE_BYTES ||
      !Number.isInteger(docxArt.size_bytes) ||
      docxArt.size_bytes <= 0 ||
      docxArt.size_bytes > MAX_ARTIFACT_SIZE_BYTES ||
      !SHA256_HEX_REGEX.test(pdfArt.sha256) ||
      !SHA256_HEX_REGEX.test(docxArt.sha256)
    ) {
      throw new ConflictError('Report artifacts are missing or do not match the current snapshot version');
    }

    const blobRes = await client.query<{
      storage_key: string;
      sha256: string;
      size_bytes: number;
      actual_bytes: number;
    }>(
      `SELECT storage_key, sha256, size_bytes, OCTET_LENGTH(content)::int AS actual_bytes
       FROM report_artifact_blobs
       WHERE storage_key = ANY($1::text[])`,
      [[report.pdf_storage_key, report.docx_storage_key]]
    );
    const pdfBlob = blobRes.rows.find((b) => b.storage_key === report.pdf_storage_key);
    const docxBlob = blobRes.rows.find((b) => b.storage_key === report.docx_storage_key);
    if (
      !pdfBlob ||
      !docxBlob ||
      pdfBlob.sha256 !== pdfArt.sha256 ||
      pdfBlob.size_bytes !== pdfArt.size_bytes ||
      pdfBlob.actual_bytes !== pdfBlob.size_bytes ||
      docxBlob.sha256 !== docxArt.sha256 ||
      docxBlob.size_bytes !== docxArt.size_bytes ||
      docxBlob.actual_bytes !== docxBlob.size_bytes
    ) {
      throw new ConflictError('Report artifact payload is missing or failed integrity metadata verification');
    }
  }

  async submitReport(params: {
    reportId: string;
    actorId: string;
    idempotencyKey?: string;
    requestHash?: string;
    reviewerId?: string;
    note?: string;
  }): Promise<{ report: ReportRow; replayed: boolean }> {
    return withTransaction(async (client) => {
      const locked = await client.query<ReportRow>(
        'SELECT *, period_start::text AS period_start, period_end::text AS period_end FROM reports WHERE report_id = $1 FOR UPDATE',
        [params.reportId]
      );
      if (locked.rows.length === 0) {
        throw new NotFoundError('Report not found');
      }
      const report = locked.rows[0];

      if (params.idempotencyKey && report.submit_idempotency_key === params.idempotencyKey) {
        if (report.submit_request_hash !== params.requestHash) {
          throw new ConflictError('Idempotency-Key cannot be reused with a different submit payload');
        }
        return { report, replayed: true };
      }

      if (report.status !== 'ready') {
        throw new ConflictError(`Report cannot be submitted while in '${report.status}' state`);
      }

      await this.verifySnapshotAndArtifactsForTransition(client, report);

      const updated = await client.query<ReportRow>(
        `UPDATE reports
         SET status = 'submitted',
             submitted_at = NOW(),
             submitted_by = $2,
             assigned_reviewer_id = COALESCE($3, assigned_reviewer_id),
             submit_idempotency_key = COALESCE($4, submit_idempotency_key),
             submit_request_hash = COALESCE($5, submit_request_hash),
             updated_at = NOW()
         WHERE report_id = $1
         RETURNING *, period_start::text AS period_start, period_end::text AS period_end`,
        [
          params.reportId,
          params.actorId,
          params.reviewerId ?? null,
          params.idempotencyKey ?? null,
          params.requestHash ?? null,
        ]
      );

      await client.query(
        `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
         VALUES ($1, $2, 'submitted', $3)`,
        [
          params.reportId,
          params.actorId,
          JSON.stringify({
            snapshotVersion: report.current_snapshot_version,
            assignedReviewerId: params.reviewerId ?? report.assigned_reviewer_id ?? null,
            hasNote: Boolean(params.note),
          }),
        ]
      );

      return { report: updated.rows[0], replayed: false };
    });
  }

  async listReviewQueueForUser(params: {
    userId: string;
    status: 'submitted' | 'changes_requested' | 'approved' | 'rejected' | 'all';
    scope?: ReportScopeType;
    teamId?: string;
    limit: number;
    offset: number;
  }): Promise<ReportRow[]> {
    const conditions: string[] = [
      `r.created_by <> $1`,
      `(r.subject_user_id IS NULL OR r.subject_user_id <> $1)`,
      `(r.assigned_reviewer_id IS NULL OR r.assigned_reviewer_id = $1)`,
      `(
        EXISTS (
          SELECT 1 FROM team_members tm
          WHERE tm.team_id = r.team_id AND tm.user_id = $1
            AND (
              (r.scope_type IN ('classroom', 'team') AND tm.role IN ('owner', 'admin'))
              OR (r.scope_type = 'individual' AND tm.role IN ('owner', 'admin', 'manager'))
            )
        )
        OR EXISTS (
          SELECT 1 FROM teams t
          JOIN team_members ptm ON ptm.team_id = t.parent_team_id AND ptm.user_id = $1 AND ptm.role IN ('owner', 'admin')
          WHERE t.team_id = r.team_id
            AND r.scope_type IN ('team', 'individual')
        )
      )`,
    ];
    const values: any[] = [params.userId];
    let idx = 2;

    if (params.status === 'all') {
      conditions.push(`r.status IN ('submitted', 'changes_requested', 'approved', 'rejected')`);
    } else {
      conditions.push(`r.status = $${idx++}`);
      values.push(params.status);
    }

    if (params.scope) {
      conditions.push(`r.scope_type = $${idx++}`);
      values.push(params.scope);
    }
    if (params.teamId) {
      conditions.push(`r.team_id = $${idx++}`);
      values.push(params.teamId);
    }

    values.push(params.limit, params.offset);
    return query<ReportRow>(
      `SELECT r.*, r.period_start::text AS period_start, r.period_end::text AS period_end
       FROM reports r
       WHERE ${conditions.join(' AND ')}
       ORDER BY COALESCE(r.submitted_at, r.updated_at) DESC, r.created_at DESC
       LIMIT $${idx++} OFFSET $${idx}`,
      values
    );
  }

  async listReviewsForReport(reportId: string): Promise<ReportReviewRow[]> {
    return query<ReportReviewRow>(
      `SELECT rr.review_id, rr.report_id, rr.snapshot_version, rr.reviewer_id,
              rr.decision, rr.comments, rr.review_cycle, rr.created_at,
              u.full_name AS reviewer_name
       FROM report_reviews rr
       LEFT JOIN users u ON u.user_id = rr.reviewer_id
       WHERE rr.report_id = $1
       ORDER BY rr.created_at DESC, rr.review_cycle DESC`,
      [reportId]
    );
  }

  async reviewReport(params: {
    reportId: string;
    reviewerId: string;
    decision: ReportReviewDecision;
    comments?: string;
    idempotencyKey: string;
    requestHash: string;
  }): Promise<{ report: ReportRow; review: ReportReviewRow; replayed: boolean }> {
    return withTransaction(async (client) => {
      const locked = await client.query<ReportRow>(
        'SELECT *, period_start::text AS period_start, period_end::text AS period_end FROM reports WHERE report_id = $1 FOR UPDATE',
        [params.reportId]
      );
      if (locked.rows.length === 0) {
        throw new NotFoundError('Report not found');
      }
      const report = locked.rows[0];

      // Check idempotency across current snapshot version (or latest review by this reviewer with same key)
      const existingReviewRes = await client.query<ReportReviewRow>(
        `SELECT rr.*, u.full_name AS reviewer_name
         FROM report_reviews rr
         LEFT JOIN users u ON u.user_id = rr.reviewer_id
         WHERE rr.report_id = $1
           AND rr.reviewer_id = $2
           AND rr.idempotency_key = $3
         ORDER BY rr.created_at DESC
         LIMIT 1`,
        [params.reportId, params.reviewerId, params.idempotencyKey]
      );
      if (existingReviewRes.rows.length > 0) {
        const existingReview = existingReviewRes.rows[0];
        if (existingReview.request_hash !== params.requestHash) {
          throw new ConflictError('Idempotency-Key cannot be reused with a different review payload');
        }
        if (existingReview.snapshot_version === report.current_snapshot_version) {
          const { idempotency_key: _ik, request_hash: _rh, ...safeReview } = existingReview;
          return { report, review: safeReview, replayed: true };
        }
        throw new ConflictError('Idempotency-Key was already used for an earlier snapshot version');
      }

      if (report.status !== 'submitted') {
        throw new ConflictError(`Report cannot be reviewed while in '${report.status}' state`);
      }

      if (params.decision === 'approved') {
        await this.verifySnapshotAndArtifactsForTransition(client, report);
      }

      const cycleRes = await client.query<{ next_cycle: number }>(
        `SELECT COALESCE(MAX(review_cycle), 0)::int + 1 AS next_cycle
         FROM report_reviews
         WHERE report_id = $1`,
        [params.reportId]
      );
      const reviewCycle = cycleRes.rows[0].next_cycle;

      const reviewRes = await client.query<ReportReviewRow>(
        `INSERT INTO report_reviews (
           report_id, snapshot_version, reviewer_id, decision, comments, review_cycle, idempotency_key, request_hash
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          params.reportId,
          report.current_snapshot_version,
          params.reviewerId,
          params.decision,
          params.comments ?? null,
          reviewCycle,
          params.idempotencyKey,
          params.requestHash,
        ]
      );

      const updatedReportRes = await client.query<ReportRow>(
        `UPDATE reports
         SET status = $2::varchar(30),
             reviewed_at = NOW(),
             reviewed_by = $3,
             approved_snapshot_version = CASE WHEN $2::text = 'approved' THEN current_snapshot_version ELSE NULL END,
             updated_at = NOW()
         WHERE report_id = $1
         RETURNING *, period_start::text AS period_start, period_end::text AS period_end`,
        [params.reportId, params.decision, params.reviewerId]
      );

      await client.query(
        `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
         VALUES ($1, $2, $3, $4)`,
        [
          params.reportId,
          params.reviewerId,
          params.decision,
          JSON.stringify({
            reviewId: reviewRes.rows[0].review_id,
            snapshotVersion: report.current_snapshot_version,
            reviewCycle,
            hasComments: Boolean(params.comments),
          }),
        ]
      );

      const { idempotency_key: _ik, request_hash: _rh, ...safeReview } = reviewRes.rows[0];
      return { report: updatedReportRes.rows[0], review: safeReview, replayed: false };
    });
  }

  async reviseReport(params: {
    reportId: string;
    actorId: string;
    idempotencyKey?: string;
    requestHash?: string;
    newSnapshot?: {
      canonicalDocument: CanonicalReportDocument;
      metricsJson: CanonicalWorkspaceMetrics;
      includePrivateLogs: boolean;
      evidenceItems: Array<{
        evidenceOrigin: 'system_record' | 'user_uploaded' | 'external_verified';
        sourceType: string;
        sourceId: string;
        snapshotPayload: Record<string, any>;
        verified: boolean;
      }>;
    };
  }): Promise<{ report: ReportRow; replayed: boolean }> {
    return withTransaction(async (client) => {
      const locked = await client.query<ReportRow>(
        'SELECT *, period_start::text AS period_start, period_end::text AS period_end FROM reports WHERE report_id = $1 FOR UPDATE',
        [params.reportId]
      );
      if (locked.rows.length === 0) {
        throw new NotFoundError('Report not found');
      }
      const report = locked.rows[0];

      if (params.idempotencyKey && report.revise_idempotency_key === params.idempotencyKey) {
        if (report.revise_request_hash !== params.requestHash) {
          throw new ConflictError('Idempotency-Key cannot be reused with a different revise payload');
        }
        if (
          report.revise_from_snapshot_version === report.current_snapshot_version - 1 &&
          report.status === 'draft'
        ) {
          return { report, replayed: true };
        }
        throw new ConflictError('Idempotency-Key was already used for an earlier revision cycle');
      }

      if (!['ready', 'changes_requested', 'rejected', 'approved'].includes(report.status)) {
        throw new ConflictError(`Report cannot be revised while in '${report.status}' state`);
      }

      const activeJobRes = await client.query<{ job_id: string }>(
        `SELECT job_id FROM report_generation_jobs
         WHERE report_id = $1 AND status IN ('queued', 'claimed', 'running')
         LIMIT 1`,
        [params.reportId]
      );
      if (activeJobRes.rows.length > 0) {
        throw new ConflictError('Cannot revise report while a generation job is active');
      }

      const prevVersion = report.current_snapshot_version;
      const nextVersion = prevVersion + 1;

      if (params.newSnapshot) {
        const docWithVersion: CanonicalReportDocument = {
          ...params.newSnapshot.canonicalDocument,
          metadata: {
            ...params.newSnapshot.canonicalDocument.metadata,
            reportId: report.report_id,
            snapshotVersion: nextVersion,
          },
        };
        await client.query(
          `INSERT INTO report_snapshots (report_id, snapshot_version, canonical_document, metrics_json, include_private_logs)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            params.reportId,
            nextVersion,
            JSON.stringify(docWithVersion),
            JSON.stringify(params.newSnapshot.metricsJson),
            params.newSnapshot.includePrivateLogs,
          ]
        );
        for (const ev of params.newSnapshot.evidenceItems) {
          await client.query(
            `INSERT INTO report_evidence (report_id, snapshot_version, evidence_origin, source_type, source_id, snapshot_payload, verified)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              params.reportId,
              nextVersion,
              ev.evidenceOrigin,
              ev.sourceType,
              ev.sourceId,
              JSON.stringify(ev.snapshotPayload),
              ev.verified,
            ]
          );
        }
      } else {
        const prevSnapRes = await client.query<ReportSnapshotRow>(
          'SELECT * FROM report_snapshots WHERE report_id = $1 AND snapshot_version = $2',
          [params.reportId, prevVersion]
        );
        const prevSnap = prevSnapRes.rows[0];
        if (!prevSnap) {
          throw new NotFoundError('Previous report snapshot not found');
        }
        // Never carry personal-log content into a new snapshot version.
        const clonedDoc: CanonicalReportDocument = {
          ...prevSnap.canonical_document,
          sections: (prevSnap.canonical_document.sections || []).filter(
            (sec: any) => sec.sectionKey !== 'private_daily_logs'
          ),
          metadata: {
            ...prevSnap.canonical_document.metadata,
            snapshotVersion: nextVersion,
          },
        };
        await client.query(
          `INSERT INTO report_snapshots (report_id, snapshot_version, canonical_document, metrics_json, include_private_logs)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            params.reportId,
            nextVersion,
            JSON.stringify(clonedDoc),
            JSON.stringify(prevSnap.metrics_json),
            false,
          ]
        );
        await client.query(
          `INSERT INTO report_evidence (report_id, snapshot_version, evidence_origin, source_type, source_id, snapshot_payload, verified)
           SELECT report_id, $2, evidence_origin, source_type, source_id, snapshot_payload, verified
           FROM report_evidence
           WHERE report_id = $1 AND snapshot_version = $3 AND source_type <> 'daily_log'`,
          [params.reportId, nextVersion, prevVersion]
        );
      }

      const updatedRes = await client.query<ReportRow>(
        `UPDATE reports
         SET status = 'draft',
             current_snapshot_version = $2,
             approved_snapshot_version = NULL,
             submitted_at = NULL,
             submitted_by = NULL,
             reviewed_at = NULL,
             reviewed_by = NULL,
             submit_idempotency_key = NULL,
             submit_request_hash = NULL,
             docx_storage_key = NULL,
             pdf_storage_key = NULL,
             docx_sha256 = NULL,
             pdf_sha256 = NULL,
             revise_idempotency_key = COALESCE($3, revise_idempotency_key),
             revise_request_hash = COALESCE($4, revise_request_hash),
             revise_from_snapshot_version = CASE WHEN $3::varchar IS NOT NULL THEN $5::int ELSE revise_from_snapshot_version END,
             updated_at = NOW()
         WHERE report_id = $1
         RETURNING *, period_start::text AS period_start, period_end::text AS period_end`,
        [params.reportId, nextVersion, params.idempotencyKey ?? null, params.requestHash ?? null, prevVersion]
      );

      await client.query(
        `INSERT INTO report_audit_logs (report_id, actor_id, action, metadata)
         VALUES ($1, $2, 'revision_created', $3)`,
        [
          params.reportId,
          params.actorId,
          JSON.stringify({
            previousSnapshotVersion: prevVersion,
            newSnapshotVersion: nextVersion,
            previousStatus: report.status,
            reSnapshottedWorkspace: Boolean(params.newSnapshot),
          }),
        ]
      );

      return { report: updatedRes.rows[0], replayed: false };
    });
  }
}

export const reportsRepository = new ReportsRepository();
