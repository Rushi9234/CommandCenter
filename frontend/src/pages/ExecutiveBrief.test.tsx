import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ExecutiveBrief from './ExecutiveBrief';
import { useAuth } from '../hooks/useAuth';
import * as api from '../services/api';

vi.mock('../hooks/useAuth', () => ({
  useAuth: vi.fn(),
}));
vi.mock('../hooks/useRealtime', () => ({
  useRealtime: vi.fn(),
}));
vi.mock('../services/api');
vi.mock('../components/AuditReportModal', () => ({
  default: ({ isOpen, teamName }: any) =>
    isOpen ? <div data-testid="mock-audit-modal">Audit Modal for {teamName}</div> : null,
}));
vi.mock('../components/charts/InteractiveCharts', () => ({
  InteractiveProgressRing: ({ label }: any) => <div data-testid="progress-ring">{label}</div>,
  InteractiveTaskDonut: () => <div data-testid="task-donut" />,
  InteractiveWorkTrendChart: () => <div data-testid="work-trend" />,
}));

const mockUseAuth = useAuth as unknown as ReturnType<typeof vi.fn>;

describe('ExecutiveBrief (Analytics) Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({
      user: { user_id: 'u-1', full_name: 'Ada Lovelace', role: 'owner' },
      isAuthenticated: true,
    });
  });

  it('renders analytics landing scopes and progress summary', async () => {
    vi.mocked(api.getAnalyticsScopes).mockResolvedValue({
      data: {
        data: {
          personal: {
            total_tasks: 8,
            completed_tasks: 5,
            completion_rate: 63,
            active_projects: 2,
            open_blockers: 0,
            goals_on_track: 2,
          },
          classes: [
            { team_id: 'c-1', team_name: 'CS 101', total_teams: 3, completion_rate: 70 },
          ],
          teams: [
            { team_id: 't-1', team_name: 'Alpha Squad', completion_rate: 80 },
          ],
        },
      },
    } as any);

    render(
      <MemoryRouter initialEntries={['/analytics']}>
        <Routes>
          <Route path="/analytics" element={<ExecutiveBrief />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(api.getAnalyticsScopes).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText(/keystrokes|screen time|worker ranking/i)).toBeNull();
  });

  it('renders error state when analytics scopes fail to load', async () => {
    vi.mocked(api.getAnalyticsScopes).mockRejectedValue({
      response: { data: { error: 'Analytics unavailable' } },
    });

    render(
      <MemoryRouter initialEntries={['/analytics']}>
        <Routes>
          <Route path="/analytics" element={<ExecutiveBrief />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText(/Analytics unavailable/i)).toBeInTheDocument();
  });

  it('shows Export Class Audit button in Class Analytics view and opens AuditReportModal', async () => {
    vi.mocked(api.getClassAnalytics).mockResolvedValue({
      data: {
        data: {
          class_info: { class_name: 'java engg 2026-27', description: 'CS Class', owner_name: 'Rushikesh' },
          metrics: { overall_progress: 50, completed_tasks: 3, assigned_tasks: 6, total_teams: 2, open_blockers: 1, active_goals: 2, member_count: 8, health_score: 75 },
          team_comparison: [],
        },
      },
    } as any);

    render(
      <MemoryRouter initialEntries={['/analytics/classes/c-1']}>
        <Routes>
          <Route path="/analytics/classes/:classId" element={<ExecutiveBrief />} />
        </Routes>
      </MemoryRouter>
    );

    const exportBtn = await screen.findByTestId('analytics-export-class-btn');
    fireEvent.click(exportBtn);
    expect(screen.getByTestId('mock-audit-modal')).toHaveTextContent('Audit Modal for java engg 2026-27');
  });

  it('shows Export Team CSV button in Team Analytics view', async () => {
    vi.mocked(api.getTeamAnalytics).mockResolvedValue({
      data: {
        data: {
          team_info: { team_name: 'Alpha Squad', description: 'Core', leader_name: 'Alice', member_count: 3 },
          progress: { overall_progress: 80, completed: 4, assigned: 5, in_progress: 1, pending_review: 0, blocked: 0 },
          task_distribution: { todo: 0, in_progress: 1, review: 0, done: 4 },
          work_trend: [],
          breakdowns: { projects: [], goals: [] },
          members: [{ user_id: 'u-2', full_name: 'Bob', role: 'member', assigned_count: 3, completed_count: 2, completion_rate: 67 }],
        },
      },
    } as any);

    render(
      <MemoryRouter initialEntries={['/analytics/teams/t-1']}>
        <Routes>
          <Route path="/analytics/teams/:teamId" element={<ExecutiveBrief />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('analytics-export-team-csv-btn')).toBeInTheDocument();
  });

  it('shows team-scoped Export Member CSV button in Member Analytics view', async () => {
    vi.mocked(api.getMemberAnalytics).mockResolvedValue({
      data: {
        data: {
          member_info: { user_id: 'u-2', full_name: 'Bob Smith', username: 'bob', role: 'member' },
          progress: { overall_progress: 67, completed: 2, assigned: 3, pending_review: 0, in_progress: 1 },
          tasks: [{ task_id: 'tk-1', title: 'Team Alpha Task', status: 'done', priority: 'high' }],
          goals: [],
          recent_activity: [],
        },
      },
    } as any);

    render(
      <MemoryRouter initialEntries={['/analytics/teams/t-1/members/u-2']}>
        <Routes>
          <Route path="/analytics/teams/:teamId/members/:memberId" element={<ExecutiveBrief />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('analytics-export-member-csv-btn')).toBeInTheDocument();
  });
});
