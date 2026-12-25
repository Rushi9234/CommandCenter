export type ReportStatus =
  | 'draft'
  | 'queued'
  | 'generating'
  | 'ready'
  | 'failed'
  | 'submitted'
  | 'changes_requested'
  | 'approved'
  | 'rejected';

export type ReportScopeType = 'individual' | 'team' | 'classroom';
export type ReportFormat = 'ieee' | 'custom_template';
export type ReportReviewDecision = 'approved' | 'changes_requested' | 'rejected';
export type JobStatus = 'queued' | 'claimed' | 'running' | 'completed' | 'failed' | 'dead_letter';
export type EvidenceOrigin = 'system_record' | 'user_uploaded' | 'external_verified';

export interface CanonicalWorkspaceMetrics {
  tasksTotal: number;
  tasksCompleted: number;
  tasksCompletionPct: number;
  goalsTotal: number;
  goalsAvgProgress: number;
  openBlockersCount: number;
  criticalBlockersCount: number;
}

export interface CanonicalClaim {
  claimId: string;
  text: string;
  evidenceIds: string[];
  assertedMetrics?: Array<{ metricKey: keyof CanonicalWorkspaceMetrics; value: number }>;
  verified: boolean;
}

export type CanonicalBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; headers: string[]; rows: Array<Array<string | number>> }
  | { type: 'figure'; figureNumber: number; caption: string; storageKey?: string }
  | { type: 'callout'; tone: 'info' | 'warning'; text: string };

export interface SectionGenerationMetadata {
  provider: string;
  model: string;
  promptVersion: string;
  generatedAt: string;
  status: 'ai_synthesized' | 'deterministic_fallback';
  validationResult: 'passed' | 'rejected_fallback' | 'skipped_fallback';
  retryCount: number;
  fallbackReason?: string;
}

export interface CanonicalSection {
  sectionKey: string;
  title: string;
  order: number;
  isAiGenerated: boolean;
  blocks: CanonicalBlock[];
  claims: CanonicalClaim[];
  verificationStatus?: 'verified' | 'requires_review';
  generationMetadata?: SectionGenerationMetadata;
}

export interface CanonicalReportDocument {
  schemaVersion: '1.0';
  metadata: {
    reportId: string;
    title: string;
    scopeType: ReportScopeType;
    teamId: string;
    teamName: string;
    subjectUserId: string | null;
    periodStart: string;
    periodEnd: string;
    authors: Array<{ userId: string; fullName: string; role: string }>;
    snapshotVersion: number;
    generatedAt: string;
    aiSynthesis?: {
      provider: string;
      model: string;
      promptVersion: string;
      generatedAt: string;
      status: 'completed' | 'partial_fallback' | 'deterministic_fallback';
      retryCount: number;
      fallbackReason?: string;
    };
  };
  sections: CanonicalSection[];
  references: Array<{ refId: string; label: string; sourceType: string; sourceId: string }>;
}

export interface ReportUserAttachment {
  label: string;
  url: string;
  sourceType: 'screenshot' | 'diagram' | 'external_link';
}

export interface ReportUserInputs {
  abstractNote?: string;
  methodologyNote?: string;
  architectureNote?: string;
  demoUrl?: string;
  repoUrl?: string;
  references?: string[];
  userAttachments?: ReportUserAttachment[];
}

export interface ReportRow {
  report_id: string;
  scope_type: ReportScopeType;
  team_id: string;
  subject_user_id: string | null;
  created_by: string;
  template_version_id: string | null;
  format: ReportFormat;
  title: string;
  period_start: string;
  period_end: string;
  status: ReportStatus;
  current_snapshot_version: number;
  docx_storage_key: null;
  pdf_storage_key: null;
  has_docx: boolean;
  has_pdf: boolean;
  docx_sha256: string | null;
  pdf_sha256: string | null;
  missing_fields: string[];
  user_inputs: ReportUserInputs;
  submitted_at?: string | null;
  submitted_by?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  assigned_reviewer_id?: string | null;
  approved_snapshot_version?: number | null;
  evidence_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ReportSnapshotRow {
  snapshot_id: string;
  report_id: string;
  snapshot_version: number;
  canonical_document: CanonicalReportDocument;
  metrics_json: CanonicalWorkspaceMetrics;
  include_private_logs: boolean;
  created_at: string;
}

export interface ReportEvidenceRow {
  evidence_id: string;
  report_id: string;
  snapshot_version: number;
  evidence_origin: EvidenceOrigin;
  source_type: string;
  source_id: string;
  snapshot_payload: Record<string, unknown>;
  verified: boolean;
  created_at: string;
}

export interface ReportGenerationJobRow {
  job_id: string;
  report_id: string;
  snapshot_version: number;
  status: JobStatus;
  worker_id: string | null;
  lease_expires_at: string | null;
  next_run_at: string;
  attempts: number;
  max_attempts: number;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface ReportReviewRow {
  review_id: string;
  report_id: string;
  snapshot_version: number;
  reviewer_id: string | null;
  reviewer_name?: string | null;
  decision: ReportReviewDecision;
  comments: string | null;
  review_cycle: number;
  created_at: string;
}

export interface ReportStatusSummary {
  report_id: string;
  report_status: ReportStatus;
  snapshot_version: number;
  job_id: string | null;
  job_status: JobStatus | null;
  attempts: number;
  max_attempts: number | null;
  lease_expires_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  error_message: string | null;
  docx_sha256: string | null;
  pdf_sha256: string | null;
}

export interface ReportDetailResponse {
  report: ReportRow;
  snapshot: ReportSnapshotRow | null;
  evidence: ReportEvidenceRow[];
  latestJob: ReportGenerationJobRow | null;
}

export interface ReportListResponse {
  success: boolean;
  data: ReportRow[];
}

export interface ReportReviewsResponse {
  reportId: string;
  status: ReportStatus;
  currentSnapshotVersion: number;
  approvedSnapshotVersion: number | null;
  reviews: ReportReviewRow[];
}

export interface GenerateReportResponse {
  job_id: string;
  report_id: string;
  snapshot_version: number;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  replayed: boolean;
  dispatched: boolean;
}

export interface CreateReportRequest {
  scopeType: ReportScopeType;
  teamId: string;
  subjectUserId?: string;
  templateVersionId?: string;
  format?: ReportFormat;
  title: string;
  periodStart: string;
  periodEnd: string;
  includePrivateLogs?: boolean;
}

export interface UpdateReportInputsRequest {
  title?: string;
  abstractNote?: string;
  methodologyNote?: string;
  architectureNote?: string;
  demoUrl?: string;
  repoUrl?: string;
  references?: string[];
  userAttachments?: ReportUserAttachment[];
}

export interface SubmitReportRequest {
  note?: string;
  reviewerId?: string;
}

export interface ReviewReportRequest {
  decision: ReportReviewDecision;
  comments?: string;
}

export interface ReviseReportRequest {
  reSnapshotWorkspace?: boolean;
}

export interface ListReportsParams {
  scope?: ReportScopeType;
  teamId?: string;
  status?: ReportStatus;
  limit?: number;
  offset?: number;
}

export interface ReviewQueueParams {
  status?: 'submitted' | 'changes_requested' | 'approved' | 'rejected' | 'all';
  scope?: ReportScopeType;
  teamId?: string;
  limit?: number;
  offset?: number;
}
