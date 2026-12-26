jest.mock('../../src/modules/reports/reports.repository', () => ({
  reportsRepository: {
    getReportById: jest.fn(), getLatestSnapshot: jest.fn(), getReportEvidence: jest.fn(), getLatestJob: jest.fn(),
    getReportArtifact: jest.fn(), findReportIdsWithPrivateLogContent: jest.fn(), listReportsForUser: jest.fn(),
    listReviewQueueForUser: jest.fn(), submitReport: jest.fn(), reviewReport: jest.fn(), reviseReport: jest.fn(),
    snapshotWorkspaceData: jest.fn(), recordArtifactDownloadedAudit: jest.fn(),
  },
}));
jest.mock('../../src/modules/reports/reports.jobs.service', () => ({ reportsJobsService: {} }));
jest.mock('../../src/modules/teams/teams.repository', () => ({ teamsRepository: { getTeam: jest.fn(), getMemberRole: jest.fn() } }));
jest.mock('../../src/db/client', () => ({ query: jest.fn(), queryOne: jest.fn(), withTransaction: jest.fn() }));

import { reportsService } from '../../src/modules/reports/reports.service';
import { reportsRepository as repo } from '../../src/modules/reports/reports.repository';
import { teamsRepository } from '../../src/modules/teams/teams.repository';
import { PRIVATE_LOG_VERSION_BLOCKED_MESSAGE, assertReportContentReadable } from '../../src/modules/reports/reports.security';

const m = (x: any) => x as jest.Mock;
const R = 'rep-1';
const report = (over: any = {}) => ({
  report_id: R, team_id: 'team-1', scope_type: 'individual', created_by: 'author', subject_user_id: 'author', status: 'ready',
  current_snapshot_version: 2, approved_snapshot_version: null, docx_storage_key: 'k', pdf_storage_key: 'k2', ...over,
});
const affected = (yes: boolean) => m(repo.findReportIdsWithPrivateLogContent).mockImplementation(async (ids: string[]) => new Set(yes ? ids : []));

beforeEach(() => {
  jest.clearAllMocks();
  m(repo.getReportById).mockResolvedValue(report());
  m(teamsRepository.getTeam).mockResolvedValue({ team_id: 'team-1', parent_team_id: null });
  m(teamsRepository.getMemberRole).mockImplementation(async (u: string) => (u === 'author' ? 'member' : u === 'lead' ? 'owner' : null));
  m(repo.getLatestSnapshot).mockResolvedValue({ canonical_document: { sections: [] } });
  m(repo.getReportEvidence).mockResolvedValue([{ source_type: 'daily_log', snapshot_payload: { summary: 'SECRET LOG' } }]);
  m(repo.getLatestJob).mockResolvedValue(null);
});

describe('old report private logs: one shared gate on every read path', () => {
  it('detail/preview/evidence/snapshot: non-author lead is blocked with a clear message', async () => {
    affected(true);
    await expect(reportsService.getReportById('lead', R)).rejects.toThrow(PRIVATE_LOG_VERSION_BLOCKED_MESSAGE);
    expect(repo.getReportEvidence).not.toHaveBeenCalled();
    expect(repo.getLatestSnapshot).not.toHaveBeenCalled();
  });
  it('the author keeps full access (and nothing is rewritten)', async () => {
    affected(true);
    const res = await reportsService.getReportById('author', R);
    expect(res.evidence).toHaveLength(1);
    expect(repo.reviseReport).not.toHaveBeenCalled();
  });
  it('an unaffected report is readable normally by a lead', async () => {
    affected(false);
    await expect(reportsService.getReportById('lead', R)).resolves.toBeDefined();
  });
  it('PDF/DOCX download is blocked for non-authors before touching storage', async () => {
    affected(true);
    await expect(reportsService.downloadReportArtifact('lead', R, 'pdf')).rejects.toThrow(PRIVATE_LOG_VERSION_BLOCKED_MESSAGE);
    expect(repo.getReportArtifact).not.toHaveBeenCalled();
  });
  it('lists flag affected versions as restricted for non-authors only', async () => {
    affected(true);
    m(repo.listReportsForUser).mockResolvedValue([report(), report({ report_id: 'rep-2', created_by: 'other', subject_user_id: 'other' })]);
    const rows = await reportsService.listReports('author', { limit: 10, offset: 0 } as any);
    expect(rows.find((r: any) => r.report_id === R)!.private_logs_restricted).toBe(false);
    expect(rows.find((r: any) => r.report_id === 'rep-2')!.private_logs_restricted).toBe(true);
  });
  it('review queue is flagged the same way', async () => {
    affected(true);
    m(repo.listReviewQueueForUser).mockResolvedValue([report({ status: 'submitted' })]);
    const rows = await reportsService.listReviewQueue('lead', { status: 'submitted', limit: 10, offset: 0 } as any);
    expect(rows[0].private_logs_restricted).toBe(true);
  });
  it('affected versions cannot be submitted for review as-is', async () => {
    affected(true);
    await expect(reportsService.submitReport('author', R, {})).rejects.toThrow(PRIVATE_LOG_VERSION_BLOCKED_MESSAGE);
    expect(repo.submitReport).not.toHaveBeenCalled();
  });
  it('reviewer cannot approve an affected version, but can send it back', async () => {
    affected(true);
    m(repo.getReportById).mockResolvedValue(report({ status: 'submitted', assigned_reviewer_id: null }));
    await expect(reportsService.reviewReport('lead', R, 'key-1', { decision: 'approved' })).rejects.toThrow(PRIVATE_LOG_VERSION_BLOCKED_MESSAGE);
    m(repo.reviewReport).mockResolvedValue({ report: report(), review: { decision: 'changes_requested' }, replayed: false });
    await expect(reportsService.reviewReport('lead', R, 'key-2', { decision: 'changes_requested', comments: 'contains private logs' })).resolves.toBeDefined();
  });
  it('author can create a clean new version: re-snapshot without private logs, no daily_log evidence', async () => {
    affected(true);
    m(repo.getReportById).mockResolvedValue(report({ status: 'changes_requested' }));
    m(repo.snapshotWorkspaceData).mockResolvedValue({ tasks: [], goals: [], blockers: [], submissions: [], privateLogs: [{ log_id: 'x', entry_text: 'SECRET' }], authors: [] });
    m(repo.reviseReport).mockResolvedValue({ report: report({ status: 'draft', current_snapshot_version: 3 }), replayed: false });
    await reportsService.reviseReport('author', R, {});
    expect(repo.snapshotWorkspaceData).toHaveBeenCalledWith(expect.objectContaining({ includePrivateLogs: false }));
    const arg = m(repo.reviseReport).mock.calls[0][0];
    expect(arg.newSnapshot).toBeDefined();
    expect(arg.newSnapshot.includePrivateLogs).toBe(false);
    expect(JSON.stringify(arg.newSnapshot)).not.toMatch(/SECRET|daily_log/);
  });
  it('after the clean version exists, reviewers read it normally', async () => {
    affected(false);
    m(repo.getReportEvidence).mockResolvedValue([]);
    await expect(reportsService.getReportById('lead', R)).resolves.toBeDefined();
  });
  it('the guard itself is the only decision point (author short-circuits without a query)', async () => {
    await assertReportContentReadable('author', report() as any);
    expect(repo.findReportIdsWithPrivateLogContent).not.toHaveBeenCalled();
  });
});
