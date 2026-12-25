import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { CreateReportModal, toLocalIsoDate, UserTeamOption } from './CreateReportModal';
import * as api from '../../services/api';
import * as reportsService from '../../services/reportsService';
import { ReportRow } from '../../types/reports';

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { user_id: 'u-self', full_name: 'Self User', role: 'member' },
  }),
}));

vi.mock('../../hooks/useToast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
}));

const mockTeams: UserTeamOption[] = [
  { team_id: 'team-1', team_name: 'Alpha Team', team_type: 'team', role: 'manager' },
  { team_id: 'class-1', team_name: 'CS 2026', team_type: 'classroom', role: 'owner' },
];

describe('CreateReportModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('validates title and reporting period constraints and restricts includePrivateLogs to self-individual', async () => {
    vi.spyOn(api, 'getTeamMembers').mockResolvedValue({
      data: {
        data: [
          { user_id: 'u-self', full_name: 'Self User', role: 'manager' },
          { user_id: 'u-other', full_name: 'Other Member', role: 'member' },
        ],
      },
    } as any);

    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(
      <CreateReportModal isOpen onClose={onClose} teams={mockTeams} onCreated={onCreated} />
    );

    // Step 1: Select Individual scope
    fireEvent.click(screen.getByText('Individual Report'));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Report Subject')).toBeInTheDocument();
    });

    // includePrivateLogs is visible for self
    expect(screen.getByText('Include my private daily logs (opt-in)')).toBeInTheDocument();

    // Switching subject to another user hides includePrivateLogs
    fireEvent.change(screen.getByLabelText('Report Subject'), { target: { value: 'u-other' } });
    expect(screen.queryByText('Include my private daily logs (opt-in)')).not.toBeInTheDocument();

    // Switch back to self and check opt-in
    fireEvent.change(screen.getByLabelText('Report Subject'), { target: { value: 'u-self' } });
    fireEvent.click(screen.getByRole('checkbox'));

    // Invalid short title shows validation error
    fireEvent.change(screen.getByLabelText('Report Title'), { target: { value: 'ab' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('between 3 and 250 characters');

    // Period > 366 days shows validation error
    fireEvent.change(screen.getByLabelText('Report Title'), { target: { value: 'Valid Report Title' } });
    fireEvent.change(screen.getByLabelText('Period Start'), { target: { value: '2025-01-01' } });
    fireEvent.change(screen.getByLabelText('Period End'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert')).toHaveTextContent('cannot exceed 366 days');

    // Valid period proceeds to Step 3 and creates draft
    fireEvent.change(screen.getByLabelText('Period Start'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Period End'), { target: { value: '2026-12-07' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Review Report Configuration')).toBeInTheDocument();
    expect(screen.getByText('Included (opt-in)')).toBeInTheDocument();

    const createSpy = vi.spyOn(reportsService, 'createReport').mockResolvedValue({
      report_id: 'rep-new',
      title: 'Valid Report Title',
    } as ReportRow);

    fireEvent.click(screen.getByRole('button', { name: 'Create Draft' }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        scopeType: 'individual',
        teamId: 'team-1',
        subjectUserId: 'u-self',
        format: 'ieee',
        title: 'Valid Report Title',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-07',
        includePrivateLogs: true,
      });
      expect(onCreated).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('formats local calendar dates without UTC day-shift', () => {
    const localDate = new Date(2026, 11, 23, 0, 15, 0); // Dec 23, 2026 00:15 local
    expect(toLocalIsoDate(localDate)).toBe('2026-12-23');
  });
});
