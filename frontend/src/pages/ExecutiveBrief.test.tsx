import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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
});
