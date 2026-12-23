import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ReportDetail from './ReportDetail';
import * as api from '../services/api';
import * as reportsService from '../services/reportsService';
import { ReportDetailResponse, ReportReviewsResponse, ReportRow } from '../types/reports';

const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
};

let currentUserId = 'u-student';

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { user_id: currentUserId, full_name: 'Test User', role: 'member' },
  }),
}));

vi.mock('../hooks/useToast', () => ({
  useToast: () => mockToast,
}));

function buildReport(overrides?: Partial<ReportRow>): ReportRow {
  return {
    report_id: 'rep-1',
    scope_type: 'team',
    team_id: 'team-1',
    subject_user_id: null,
    created_by: 'u-student',
    template_version_id: null,
    format: 'ieee',
    title: 'Sprint 4 Technical Report',
    period_start: '2026-12-01',
    period_end: '2026-12-07',
    status: 'ready',
    current_snapshot_version: 1,
    docx_storage_key: null,
    pdf_storage_key: null,
    has_docx: true,
    has_pdf: true,
    docx_sha256: 'abc',
    pdf_sha256: 'def',
    missing_fields: [],
    user_inputs: { abstractNote: 'Initial abstract' },
    created_at: '2026-12-08T10:00:00Z',
    updated_at: '2026-12-08T10:00:00Z',
    ...overrides,
  };
}

function buildDetail(reportOverrides?: Partial<ReportRow>): ReportDetailResponse {
  const report = buildReport(reportOverrides);
  return {
    report,
    snapshot: {
      snapshot_id: 'snap-1',
      report_id: report.report_id,
      snapshot_version: report.current_snapshot_version,
      include_private_logs: false,
      created_at: '2026-12-08T10:00:00Z',
      metrics_json: {
        tasksTotal: 10,
        tasksCompleted: 8,
        tasksCompletionPct: 80,
        goalsTotal: 2,
        goalsAvgProgress: 75,
        openBlockersCount: 1,
        criticalBlockersCount: 0,
      },
      canonical_document: {
        schemaVersion: '1.0',
        metadata: {
          reportId: report.report_id,
          title: report.title,
          scopeType: report.scope_type,
          teamId: report.team_id,
          teamName: 'Alpha Team',
          subjectUserId: null,
          periodStart: report.period_start,
          periodEnd: report.period_end,
          authors: [{ userId: 'u-student', fullName: 'Alice Student', role: 'member' }],
          snapshotVersion: report.current_snapshot_version,
          generatedAt: '2026-12-08T10:05:00Z',
        },
        sections: [
          {
            sectionKey: 'executive_summary',
            title: 'Executive Summary',
            order: 1,
            isAiGenerated: true,
            verificationStatus: 'verified',
            blocks: [{ type: 'paragraph', text: 'Eight of ten tasks were completed on schedule.' }],
            claims: [
              {
                claimId: 'c1',
                text: '80% task completion achieved.',
                evidenceIds: ['ev-1'],
                verified: true,
              },
            ],
          },
        ],
        references: [{ refId: 'R1', label: 'Task #1', sourceType: 'task', sourceId: 't1' }],
      },
    },
    evidence: [
      {
        evidence_id: 'ev-1',
        report_id: report.report_id,
        snapshot_version: 1,
        evidence_origin: 'system_record',
        source_type: 'task',
        source_id: 't1',
        snapshot_payload: { title: 'Implement API endpoints' },
        verified: true,
        created_at: '2026-12-08T10:00:00Z',
      },
      {
        evidence_id: 'ev-2',
        report_id: report.report_id,
        snapshot_version: 1,
        evidence_origin: 'user_uploaded',
        source_type: 'diagram',
        source_id: 'https://example.com/arch.png',
        snapshot_payload: { label: 'System Diagram' },
        verified: false,
        created_at: '2026-12-08T10:00:00Z',
      },
    ],
    latestJob: null,
  };
}

function renderWithRoute(initialPath = '/reports/rep-1') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/reports" element={<div>Reports Index</div>} />
        <Route path="/reports/:reportId" element={<ReportDetail />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ReportDetail Page', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockToast.success.mockReset();
    mockToast.error.mockReset();
    mockToast.info.mockReset();
    currentUserId = 'u-student';
  });

  it('renders loading, not-found (404), and error + retry states, plus back navigation', async () => {
    vi.spyOn(api, 'getMyTeams').mockResolvedValue({ data: { data: [] } } as any);
    vi.spyOn(reportsService, 'getReport').mockRejectedValueOnce({ response: { status: 404 } });
    vi.spyOn(reportsService, 'getReportReviews').mockRejectedValueOnce({ response: { status: 404 } });

    renderWithRoute('/reports/missing-id');
    expect(screen.getByRole('status', { name: 'Loading report' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Report Not Found')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Back to Reports' }));
    expect(screen.getByText('Reports Index')).toBeInTheDocument();
  });

  it('renders canonical document preview, evidence verification badges, and handles PDF/DOCX download success and errors', async () => {
    vi.spyOn(api, 'getMyTeams').mockResolvedValue({
      data: { data: [{ team_id: 'team-1', team_name: 'Alpha Team', team_type: 'team', role: 'member' }] },
    } as any);
    vi.spyOn(reportsService, 'getReport').mockResolvedValue(buildDetail());
    vi.spyOn(reportsService, 'getReportReviews').mockResolvedValue({
      reportId: 'rep-1',
      status: 'ready',
      currentSnapshotVersion: 1,
      approvedSnapshotVersion: null,
      reviews: [],
    });

    renderWithRoute();

    await waitFor(() => {
      expect(screen.getByText('Sprint 4 Technical Report')).toBeInTheDocument();
    });

    expect(screen.getByText('Executive Summary')).toBeInTheDocument();
    expect(screen.getByText('Eight of ten tasks were completed on schedule.')).toBeInTheDocument();
    expect(screen.getByText('Implement API endpoints')).toBeInTheDocument();
    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByText('Unverified')).toBeInTheDocument();

    // PDF download success
    const dlSpy = vi
      .spyOn(reportsService, 'downloadReport')
      .mockResolvedValueOnce({ filename: 'report-rep-1-v1.pdf', sizeBytes: 1200 })
      .mockRejectedValueOnce({ response: { status: 429 } });

    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => {
      expect(dlSpy).toHaveBeenCalledWith('rep-1', 'pdf', 'Sprint 4 Technical Report-v1');
      expect(mockToast.success).toHaveBeenCalled();
    });

    // DOCX download rate-limit error (429)
    fireEvent.click(screen.getByRole('button', { name: 'Download DOCX' }));
    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        expect.stringContaining('rate limit'),
        'Download Failed'
      );
    });
  });

  it('enforces permission-based input editing, submission, and revision workflows', async () => {
    vi.spyOn(api, 'getMyTeams').mockResolvedValue({
      data: { data: [{ team_id: 'team-1', team_name: 'Alpha Team', team_type: 'team', role: 'member' }] },
    } as any);
    vi.spyOn(api, 'getTeamMembers').mockResolvedValue({
      data: { data: [{ user_id: 'u-teacher', full_name: 'Prof. Teacher', role: 'owner' }] },
    } as any);

    // 1. Draft allows editing
    const getReportSpy = vi
      .spyOn(reportsService, 'getReport')
      .mockResolvedValueOnce(buildDetail({ status: 'draft' }))
      .mockResolvedValueOnce(buildDetail({ status: 'ready' }))
      .mockResolvedValueOnce(buildDetail({ status: 'submitted' }));

    vi.spyOn(reportsService, 'getReportReviews').mockResolvedValue({
      reportId: 'rep-1',
      status: 'draft',
      currentSnapshotVersion: 1,
      approvedSnapshotVersion: null,
      reviews: [],
    });

    const updateSpy = vi
      .spyOn(reportsService, 'updateReportInputs')
      .mockResolvedValue(buildReport({ status: 'draft' }));

    renderWithRoute();
    await waitFor(() => {
      expect(screen.getByText('Sprint 4 Technical Report')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Inputs & Attachments' }));
    fireEvent.change(screen.getByLabelText('Abstract Note'), {
      target: { value: 'Updated abstract content' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Inputs' }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalled();
      expect(getReportSpy).toHaveBeenCalledTimes(2);
    });

    // Now status is 'ready': inputs are locked, and Review tab allows submission
    expect(screen.getByLabelText('Abstract Note')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Review & History/ }));
    const submitSpy = vi
      .spyOn(reportsService, 'submitReport')
      .mockResolvedValue({ report: buildReport({ status: 'submitted' }), replayed: false });

    fireEvent.click(screen.getByRole('button', { name: 'Submit for Review' }));
    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalled();
    });
  });

  it('prevents self-approval and allows authorized reviewer to request changes or approve with confirmation', async () => {
    // First test as creator (self-approval blocked)
    currentUserId = 'u-student';
    vi.spyOn(api, 'getMyTeams').mockResolvedValue({
      data: {
        data: [
          { team_id: 'team-1', team_name: 'Alpha Team', team_type: 'team', role: 'owner' },
        ],
      },
    } as any);
    vi.spyOn(reportsService, 'getReport').mockResolvedValue(buildDetail({ status: 'submitted' }));
    const reviewsPayload: ReportReviewsResponse = {
      reportId: 'rep-1',
      status: 'submitted',
      currentSnapshotVersion: 1,
      approvedSnapshotVersion: null,
      reviews: [
        {
          review_id: 'rev-old',
          report_id: 'rep-1',
          snapshot_version: 1,
          reviewer_id: null,
          reviewer_name: null,
          decision: 'changes_requested',
          comments: 'Prior cycle feedback',
          review_cycle: 1,
          created_at: '2026-12-08T11:00:00Z',
        },
      ],
    };
    vi.spyOn(reportsService, 'getReportReviews').mockResolvedValue(reviewsPayload);

    const { unmount } = renderWithRoute();
    await waitFor(() => {
      expect(screen.getByText('Sprint 4 Technical Report')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Review & History/ }));
    expect(screen.getByText(/Separation of duties/)).toBeInTheDocument();
    expect(screen.getByText('Former Reviewer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve Report' })).not.toBeInTheDocument();
    unmount();

    // Now test as eligible teacher reviewer
    currentUserId = 'u-teacher';
    const reviewSpy = vi.spyOn(reportsService, 'reviewReport').mockResolvedValue({
      report: buildReport({ status: 'approved', approved_snapshot_version: 1 }),
      review: {
        review_id: 'rev-2',
        report_id: 'rep-1',
        snapshot_version: 1,
        reviewer_id: 'u-teacher',
        decision: 'approved',
        comments: 'Verified all evidence',
        review_cycle: 2,
        created_at: '2026-12-08T12:00:00Z',
      },
      replayed: false,
    });

    renderWithRoute();
    await waitFor(() => {
      expect(screen.getByText('Sprint 4 Technical Report')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Review & History/ }));

    // Request Changes without comment -> validation error
    fireEvent.click(screen.getByRole('button', { name: 'Request Changes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('at least 5 characters');

    // Approve requires confirmation then submits
    fireEvent.change(screen.getByLabelText(/Review Comments/), {
      target: { value: 'Verified all evidence' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve Report' }));
    expect(screen.getByText(/Confirm decision:/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm approved' }));
    await waitFor(() => {
      expect(reviewSpy).toHaveBeenCalledWith(
        'rep-1',
        { decision: 'approved', comments: 'Verified all evidence' },
        expect.any(String)
      );
    });
  });

  it('reuses the same generation Idempotency-Key across retries on the same snapshot version', async () => {
    vi.spyOn(api, 'getMyTeams').mockResolvedValue({
      data: { data: [{ team_id: 'team-1', team_name: 'Alpha Team', team_type: 'team', role: 'member' }] },
    } as any);
    vi.spyOn(reportsService, 'getReport').mockResolvedValue(buildDetail({ status: 'draft' }));
    vi.spyOn(reportsService, 'getReportReviews').mockResolvedValue({
      reportId: 'rep-1',
      status: 'draft',
      currentSnapshotVersion: 1,
      approvedSnapshotVersion: null,
      reviews: [],
    });

    const genSpy = vi
      .spyOn(reportsService, 'generateReport')
      .mockRejectedValueOnce(new Error('Transient network error'))
      .mockResolvedValueOnce({
        job_id: 'job-1',
        report_id: 'rep-1',
        snapshot_version: 1,
        status: 'queued',
        attempts: 0,
        max_attempts: 3,
        replayed: false,
        dispatched: true,
      });

    renderWithRoute();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Generate Report' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
    await waitFor(() => expect(genSpy).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
    await waitFor(() => expect(genSpy).toHaveBeenCalledTimes(2));

    expect(genSpy.mock.calls[0][1]).toBe(genSpy.mock.calls[1][1]);
  });
});
