import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../common/errors';
import { maskPII } from '../ai/privacy-config';
import { teamsRepository } from '../teams/teams.repository';
import { reportsRepository } from './reports.repository';
import { ReportRow, ReportScopeType, TemplateUploadValidationResult } from './reports.types';

const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_XML_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB ZIP-bomb guard
const WRITE_ROLES = ['owner', 'admin', 'manager', 'member'];
const LEADERSHIP_ROLES = ['owner', 'admin'];
export const PRIVATE_LOGS_DISABLED_MESSAGE =
  'Including personal daily logs in reports is disabled. Personal logs are private to their author.';

export const PRIVATE_LOG_VERSION_BLOCKED_MESSAGE =
  'This report version contains personal daily-log content, so only its author can open it. ' +
  'The author can create a clean new version (Revise) without private logs; reviewers can then review that version normally.';

/** The author of any private-log content in a report: the (self) creator / subject. Private logs were self-only. */
export function isPrivateLogAuthor(viewerId: string, report: Pick<ReportRow, 'created_by' | 'subject_user_id'>): boolean {
  return report.created_by === viewerId || report.subject_user_id === viewerId;
}

/**
 * THE single server-side gate for private-log content in stored reports. Every read path (detail/preview/evidence/
 * snapshot, PDF/DOCX download, review) calls this; list endpoints use it through flagPrivateLogRestriction.
 * Nothing is deleted or rewritten: the author keeps access, everyone else is blocked on affected versions.
 */
export async function assertReportContentReadable(
  viewerId: string,
  report: Pick<ReportRow, 'report_id' | 'created_by' | 'subject_user_id'>
): Promise<void> {
  if (isPrivateLogAuthor(viewerId, report)) return;
  const affected = await reportsRepository.findReportIdsWithPrivateLogContent([report.report_id]);
  if (affected.has(report.report_id)) {
    throw new ForbiddenError(PRIVATE_LOG_VERSION_BLOCKED_MESSAGE);
  }
}

export async function isReportVersionAffected(reportId: string): Promise<boolean> {
  return (await reportsRepository.findReportIdsWithPrivateLogContent([reportId])).has(reportId);
}

/** Batch variant for list endpoints: adds private_logs_restricted (true only for non-authors of affected versions). */
export async function flagPrivateLogRestriction<T extends { report_id: string; created_by: string; subject_user_id?: string | null }>(
  viewerId: string,
  rows: T[]
): Promise<Array<T & { private_logs_restricted: boolean }>> {
  const others = rows.filter((r) => !isPrivateLogAuthor(viewerId, r as any));
  const affected = await reportsRepository.findReportIdsWithPrivateLogContent(others.map((r) => r.report_id));
  return rows.map((r) => ({ ...r, private_logs_restricted: affected.has(r.report_id) }));
}

async function resolveTeamAndCallerRole(callerUserId: string, teamId: string) {
  const team = await teamsRepository.getTeam(teamId);
  if (!team) {
    throw new NotFoundError('Team not found');
  }
  const directRole = await teamsRepository.getMemberRole(callerUserId, teamId);
  let parentRole: string | null = null;
  if (team.parent_team_id) {
    parentRole = await teamsRepository.getMemberRole(callerUserId, team.parent_team_id);
  }
  const effectiveRole = directRole || (parentRole && LEADERSHIP_ROLES.includes(parentRole) ? parentRole : null);
  return { team, directRole, parentRole, effectiveRole };
}

export async function assertCanCreateReport(params: {
  callerUserId: string;
  scopeType: ReportScopeType;
  teamId: string;
  subjectUserId?: string;
  includePrivateLogs: boolean;
}) {
  // Personal daily logs are private to their author; the report opt-in is disabled on the server.
  if (params.includePrivateLogs) {
    throw new BadRequestError(PRIVATE_LOGS_DISABLED_MESSAGE);
  }

  const { team, directRole, effectiveRole } = await resolveTeamAndCallerRole(params.callerUserId, params.teamId);

  if (!effectiveRole) {
    throw new ForbiddenError('You do not have access to this team');
  }
  if (!WRITE_ROLES.includes(effectiveRole)) {
    throw new ForbiddenError('Viewers cannot create or modify reports');
  }

  if (params.scopeType === 'classroom') {
    if (team.team_type !== 'classroom') {
      throw new BadRequestError('Classroom scope requires a classroom team');
    }
    if (!LEADERSHIP_ROLES.includes(effectiveRole)) {
      throw new ForbiddenError('Only classroom owners or admins can create classroom reports');
    }
    if (params.includePrivateLogs) {
      throw new ForbiddenError('Private daily logs cannot be included in classroom reports');
    }
  }

  if (params.scopeType === 'team' && params.includePrivateLogs) {
    throw new ForbiddenError('Private daily logs cannot be included in team reports');
  }

  if (params.scopeType === 'individual') {
    const targetUserId = params.subjectUserId!;
    const targetRole = await teamsRepository.getMemberRole(targetUserId, params.teamId);
    if (!targetRole) {
      throw new ForbiddenError('Subject user is not a member of the specified team');
    }
    // Only the subject user themselves, or team/classroom leadership, may create an individual report
    const isSelf = targetUserId === params.callerUserId;
    const isLeader = effectiveRole === 'owner' || effectiveRole === 'admin' || effectiveRole === 'manager';
    if (!isSelf && !isLeader) {
      throw new ForbiddenError('Cannot create an individual report for another member');
    }
    // Strict privacy: private daily logs are ONLY accessible to the owner of those logs
    if (params.includePrivateLogs && !isSelf) {
      throw new ForbiddenError('Cannot include private daily logs of another user');
    }
  }

  return { team, directRole, effectiveRole };
}

export async function assertCanViewReport(callerUserId: string, report: ReportRow) {
  const { effectiveRole } = await resolveTeamAndCallerRole(callerUserId, report.team_id);
  if (!effectiveRole) {
    throw new ForbiddenError('You do not have access to this report');
  }

  if (report.scope_type === 'classroom' && !LEADERSHIP_ROLES.includes(effectiveRole)) {
    throw new ForbiddenError('Only classroom owners or admins can view classroom reports');
  }

  if (report.scope_type === 'individual') {
    const isOwnerOrSubject = report.created_by === callerUserId || report.subject_user_id === callerUserId;
    const isLeader = effectiveRole === 'owner' || effectiveRole === 'admin' || effectiveRole === 'manager';
    if (!isOwnerOrSubject && !isLeader) {
      throw new ForbiddenError('You do not have permission to view this individual report');
    }
  }

  return { effectiveRole };
}

export async function assertCanEditReport(callerUserId: string, report: ReportRow) {
  const { effectiveRole } = await assertCanViewReport(callerUserId, report);
  if (!WRITE_ROLES.includes(effectiveRole)) {
    throw new ForbiddenError('Viewers cannot modify reports');
  }
  if (report.scope_type === 'individual' && report.created_by !== callerUserId && report.subject_user_id !== callerUserId) {
    throw new ForbiddenError('Only the report owner or subject user can edit individual report inputs');
  }
  if (!['draft', 'changes_requested', 'failed'].includes(report.status)) {
    throw new ConflictError(
      `Report cannot be edited while in '${report.status}' state; create a new draft/version to modify inputs`
    );
  }
}

export async function assertCanGenerateReport(callerUserId: string, report: ReportRow) {
  const { effectiveRole } = await assertCanViewReport(callerUserId, report);
  if (!WRITE_ROLES.includes(effectiveRole)) {
    throw new ForbiddenError('Viewers cannot generate reports');
  }
  if (report.scope_type === 'individual' && report.created_by !== callerUserId && report.subject_user_id !== callerUserId) {
    throw new ForbiddenError('Only the report owner or subject user can generate an individual report');
  }
}

export async function assertCanSubmitReport(callerUserId: string, report: ReportRow) {
  const { effectiveRole } = await assertCanViewReport(callerUserId, report);
  if (!WRITE_ROLES.includes(effectiveRole)) {
    throw new ForbiddenError('Viewers cannot submit reports for review');
  }
  if (report.scope_type === 'classroom' && !LEADERSHIP_ROLES.includes(effectiveRole)) {
    throw new ForbiddenError('Only classroom owners or admins can submit classroom reports');
  }
  if (report.scope_type === 'individual') {
    const isOwnerOrSubject = report.created_by === callerUserId || report.subject_user_id === callerUserId;
    const isLeader = effectiveRole === 'owner' || effectiveRole === 'admin' || effectiveRole === 'manager';
    if (!isOwnerOrSubject && !isLeader) {
      throw new ForbiddenError('You do not have permission to submit this individual report');
    }
  }
}

export async function assertCanReviewReport(callerUserId: string, report: ReportRow) {
  const { team, directRole, parentRole, effectiveRole } = await resolveTeamAndCallerRole(callerUserId, report.team_id);
  if (!effectiveRole) {
    throw new ForbiddenError('You do not have access to review this report');
  }

  // Mandatory separation of duties across ALL scopes (including sole-owner classrooms)
  if (report.created_by === callerUserId || report.subject_user_id === callerUserId) {
    throw new ForbiddenError('Report creators and subjects cannot review or approve their own report');
  }

  if (report.scope_type === 'classroom') {
    if (!LEADERSHIP_ROLES.includes(effectiveRole)) {
      throw new ForbiddenError('Only classroom owners or admins can review classroom reports');
    }
    return { effectiveRole };
  }

  if (report.scope_type === 'team') {
    if (team.parent_team_id) {
      const canReviewChildTeam =
        LEADERSHIP_ROLES.includes(parentRole || '') || LEADERSHIP_ROLES.includes(directRole || '');
      if (!canReviewChildTeam) {
        throw new ForbiddenError('Only classroom or team owners/admins can review team reports');
      }
    } else if (!LEADERSHIP_ROLES.includes(effectiveRole)) {
      throw new ForbiddenError('Only team owners or admins can review team reports');
    }
    return { effectiveRole };
  }

  // Individual report: team/classroom owner, admin, or manager (excluding creator/subject above)
  if (!['owner', 'admin', 'manager'].includes(effectiveRole)) {
    throw new ForbiddenError('Only team or classroom leadership can review individual reports');
  }
  return { effectiveRole };
}

export async function assertCanReviseReport(callerUserId: string, report: ReportRow) {
  const { effectiveRole } = await assertCanViewReport(callerUserId, report);
  if (!WRITE_ROLES.includes(effectiveRole)) {
    throw new ForbiddenError('Viewers cannot revise reports');
  }
  if (report.scope_type === 'classroom' && !LEADERSHIP_ROLES.includes(effectiveRole)) {
    throw new ForbiddenError('Only classroom owners or admins can revise classroom reports');
  }
  if (
    report.scope_type === 'individual' &&
    report.created_by !== callerUserId &&
    report.subject_user_id !== callerUserId
  ) {
    throw new ForbiddenError('Only the report owner or subject user can create a revision of an individual report');
  }
}

export function assertSnapshotVerifiedForApproval(canonicalDocument: {
  sections?: Array<{ sectionKey: string; verificationStatus?: string; claims?: Array<{ verified: boolean }> }>;
}) {
  const sections = canonicalDocument?.sections || [];
  const blocked = sections.find(
    (s) => s.verificationStatus === 'requires_review' || (s.claims || []).some((c) => !c.verified)
  );
  if (blocked) {
    throw new ConflictError(
      `Report cannot transition to ready or approved while section '${blocked.sectionKey}' requires review`
    );
  }
}

export function sanitizeTextForAI(text: string): string {
  return maskPII(text || '');
}

/**
 * Phase 1C security validator for future DOCX/PDF template uploads:
 * - <= 10 MB
 * - Rejects .docm macro-enabled MIME/extension
 * - Validates ZIP (PK\x03\x04) or PDF (%PDF-) magic bytes
 * - Rejects XXE <!ENTITY / <!DOCTYPE declarations & ZIP EOCD uncompressed size bombs
 */
export function validateTemplateUploadBuffer(params: {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}): TemplateUploadValidationResult {
  const { buffer, originalName, mimeType } = params;
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: 'Uploaded template file is empty' };
  }
  if (buffer.length > MAX_TEMPLATE_BYTES) {
    return { valid: false, error: 'Template file exceeds 10 MB maximum size limit' };
  }

  const lowerName = (originalName || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();

  if (lowerName.endsWith('.docm') || lowerMime.includes('macroenabled')) {
    return { valid: false, error: 'Macro-enabled .docm templates are rejected for security' };
  }

  const isDocx =
    lowerName.endsWith('.docx') ||
    lowerMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const isPdf = lowerName.endsWith('.pdf') || lowerMime === 'application/pdf';

  if (!isDocx && !isPdf) {
    return { valid: false, error: 'Only .docx or .pdf templates are supported' };
  }

  if (isDocx) {
    // ZIP local file header magic bytes: PK\x03\x04
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
      return { valid: false, error: 'Invalid DOCX file signature' };
    }
    // Check raw bytes for embedded macro binary marker or XXE declarations
    const rawLatin = buffer.toString('latin1');
    if (rawLatin.includes('vbaProject.bin')) {
      return { valid: false, error: 'Templates containing VBA macros are not permitted' };
    }
    if (/<!ENTITY\s|<!DOCTYPE\s/i.test(rawLatin)) {
      return { valid: false, error: 'XML external entity declarations are not permitted in templates' };
    }
    // Basic ZIP local-header uncompressed size check against obvious zip bombs
    if (buffer.length >= 26) {
      const uncompressedHint = buffer.readUInt32LE(22);
      if (uncompressedHint > MAX_XML_UNCOMPRESSED_BYTES) {
        return { valid: false, error: 'Template archive exceeds safe uncompressed size limit' };
      }
    }
    return { valid: true, sourceType: 'docx' };
  }

  // PDF magic bytes: %PDF-
  if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return { valid: false, error: 'Invalid PDF file signature' };
  }
  return { valid: true, sourceType: 'pdf_outline' };
}
