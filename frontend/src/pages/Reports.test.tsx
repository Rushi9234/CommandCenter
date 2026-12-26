import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Reports from './Reports';
import * as api from '../services/api';
import * as reportsService from '../services/reportsService';
import { ReportRow } from '../types/reports';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { user_id: 'u1', full_name: 'Alice Student', role: 'member' },
  }),
}));

vi.mock('../hooks/useToast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
}));

const sampleReports: ReportRow[] = [
  {
    report_id: 'rep-1',
    scope_type: 'team',
    team_id: 'team-1',
    subject_user_id: null,
    created_by: 'u1',
    template_version_id: null,
    format: 'ieee',
    title: 'Sprint 4 Team Report',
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
    user_inputs: {},
    created_at: '2026-12-08T10:00:00Z',
    updated_at: '2026-12-08T10:00:00Z',
  },
  {
    report_id: 'rep-2',
    scope_type: 'individual',
    team_id: 'team-1',
    subject_user_id: 'u1',
    created_by: 'u1',
    template_version_id: null,
    format: 'ieee',
    title: 'Personal Weekly Summary',
    period_start: '2026-12-01',
    period_end: '2026-12-07',
    status: 'submitted',
    current_snapshot_version: 2,
    docx_storage_key: null,
    pdf_storage_key: null,
    has_docx: true,
    has_pdf: true,
    docx_sha256: 'abc',
    pdf_sha256: 'def',
    missing_fields: [],
    user_inputs: {},
    created_at: '2026-12-09T10:00:00Z',
    updated_at: '2026-12-09T10:00:00Z',
  },
];

describe('Reports Dashboard Page', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockNavigate.mockReset();
  });

  it('hides Review Queue tab for regular members, renders KPIs, filters, and navigates on click', async () => {
    vi.spyOn(api, 'getMyTeams').mockResolvedValue({
      data: { data: [{ team_id: 'team-1', team_name: 'Alpha Team', team_type: 'team', role: 'member' }] },
    } as any);
    vi.spyOn(reportsService, 'listReports').mockResolvedValue(sampleReports);

    render(
      <MemoryRouter>
        <Reports />
      </MemoryRouter>
    );

    expect(screen.getByRole('status', { name: 'Loading reports' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Sprint 4 Team Report')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Review Queue' })).not.toBeInTheDocument();
    expect(screen.getByText('v1')).toBeInTheDocument();
    expect(screen.getByText('v2')).toBeInTheDocument();

    // Search filter narrows rendered list
    fireEvent.change(screen.getByLabelText('Search reports'), { target: { value: 'Personal' } });
    expect(screen.queryByText('Sprint 4 Team Report')).not.toBeInTheDocument();
    expect(screen.getByText('Personal Weekly Summary')).toBeInTheDocument();

    // Clicking report navigates to /reports/:reportId
    fireEvent.click(screen.getByText('Personal Weekly Summary'));
    expect(mockNavigate).toHaveBeenCalledWith('/reports/rep-2');
  });

  it('shows Review Queue tab for eligible reviewers and handles error + retry', async () => {
    vi.spyOn(api, 'getMyTeams').mockResolvedValue({
      data: { data: [{ team_id: 'team-1', team_name: 'CS Class', team_type: 'classroom', role: 'owner' }] },
    } as any);
    const listSpy = vi
      .spyOn(reportsService, 'listReports')
      .mockRejectedValueOnce(new Error('Network timeout'))
      .mockResolvedValueOnce([]);
    const queueSpy = vi.spyOn(reportsService, 'getReviewQueue').mockResolvedValue([sampleReports[1]]);

    render(
      <MemoryRouter>
        <Reports />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Network timeout');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByText('No reports match the selected filters')).toBeInTheDocument();
    });
    expect(listSpy).toHaveBeenCalledTimes(2);

    const queueTab = screen.getByRole('button', { name: 'Review Queue' });
    fireEvent.click(queueTab);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalled();
      expect(screen.getByText('Personal Weekly Summary')).toBeInTheDocument();
    });
  });
});
