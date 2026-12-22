import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { computeWorkspaceMetrics } from '../utils/metrics';
import PrivacyVisibilityBadge from './common/PrivacyVisibilityBadge';
import MemberCheckInBar from './MemberCheckInBar';
import WorkItemGuidanceHistory from './WorkItemGuidanceHistory';
import LivingCommandCenterPanel from './LivingCommandCenterPanel';
import * as api from '../services/api';
import * as guidanceService from '../services/guidanceService';

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: { user_id: 'user-1', full_name: 'Alice' } }),
}));

vi.mock('../hooks/useRealtime', () => ({
  useRealtime: vi.fn(),
}));

describe('Living CommandCenter Targets 7–13', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('Target 12: computes consistent canonical metrics across levels', () => {
    const metrics = computeWorkspaceMetrics({
      tasks: [{ status: 'done' }, { status: 'todo' }, { status: 'completed' }, { status: 'in_progress' }],
      goals: [{ progress: 80 }, { progress: 40 }],
      blockers: [{ status: 'open', urgency: 'critical' }, { status: 'resolved', urgency: 'low' }],
    });
    expect(metrics).toEqual({
      tasksTotal: 4,
      tasksCompleted: 2,
      tasksCompletionPct: 50,
      goalsTotal: 2,
      goalsAvgProgress: 60,
      openBlockersCount: 1,
      criticalBlockersCount: 1,
    });
  });

  it('Target 10: renders explicit PrivacyVisibilityBadge boundaries', () => {
    render(
      <div>
        <PrivacyVisibilityBadge scope="private" />
        <PrivacyVisibilityBadge scope="team" />
        <PrivacyVisibilityBadge scope="coordinator" />
      </div>
    );
    expect(screen.getByText('Private to Me')).toBeInTheDocument();
    expect(screen.getByText('Team Visible')).toBeInTheDocument();
    expect(screen.getByText('Classroom / Coordinator Visible')).toBeInTheDocument();
  });

  it('Target 8: lets a member set a voluntary check-in signal', async () => {
    vi.spyOn(api, 'getTeamCheckIns').mockResolvedValue({ data: { data: [] } } as any);
    const upsertSpy = vi.spyOn(api, 'upsertMemberCheckIn').mockResolvedValue({ data: { data: {} } } as any);

    render(
      <MemoryRouter>
        <MemberCheckInBar teamId="team-1" />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId('checkin-btn-need_help'));
    await waitFor(() =>
      expect(upsertSpy).toHaveBeenCalledWith('team-1', { status: 'need_help', note: undefined })
    );
  });

  it('Target 9: displays and records scoped WorkItemGuidanceHistory', async () => {
    vi.spyOn(guidanceService, 'getGuidanceList').mockResolvedValue({
      data: {
        data: [
          {
            guidance_id: 'g-1',
            context_type: 'goal',
            context_id: 'goal-1',
            team_id: 'team-1',
            author_id: 'user-2',
            message: 'Ship v1 scope first',
            status: 'open',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            author_name: 'Lead Bob',
          },
        ],
      },
    } as any);
    const createSpy = vi.spyOn(guidanceService, 'createGuidance').mockResolvedValue({ data: { data: {} } } as any);

    render(<WorkItemGuidanceHistory contextType="goal" contextId="goal-1" teamId="team-1" />);
    await waitFor(() => expect(screen.getByText('Ship v1 scope first')).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText(/record guidance or key decision/i), {
      target: { value: 'Approved API contract' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));

    await waitFor(() =>
      expect(createSpy).toHaveBeenCalledWith({
        contextType: 'goal',
        contextId: 'goal-1',
        teamId: 'team-1',
        message: 'Approved API contract',
      })
    );
  });

  it('Targets 7 & 13: renders 6-question Living Summary and Weekly Review', async () => {
    vi.spyOn(api, 'getLivingSummary').mockResolvedValue({
      data: {
        data: {
          metrics: { tasksCompletionPct: 75, openBlockersCount: 1 },
          questions: {
            whatIsHappening: '3 active tasks across 2 goals.',
            whatChanged: '2 recent transitions.',
            whatMatters: '1 critical blocker.',
            whyItMatters: 'May delay launch.',
            whatNeedsGuidance: '1 open guidance item.',
            whatShouldHappenNext: 'Resolve critical blocker first.',
          },
        },
      },
    } as any);
    vi.spyOn(api, 'getTeamWeeklyReview').mockResolvedValue({
      data: {
        data: {
          tasksCompleted7d: 5,
          workLogsCount7d: 8,
          dailySubmissionsCount7d: 4,
          guidanceDecisionsCount7d: 2,
          keyChanges: [{ history_id: 'h-1' }],
          metrics: { tasksCompletionPct: 75, openBlockersCount: 1 },
        },
      },
    } as any);

    render(<LivingCommandCenterPanel teamId="team-1" />);
    await waitFor(() => expect(screen.getByText('3 active tasks across 2 goals.')).toBeInTheDocument());
    expect(screen.getByText('Resolve critical blocker first.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Weekly Review' }));
    await waitFor(() => expect(screen.getByTestId('weekly-review-panel')).toBeInTheDocument());
    expect(screen.getByText('75%')).toBeInTheDocument();
  });
});
