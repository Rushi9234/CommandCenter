import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminDashboard from './AdminDashboard';
import * as api from '../services/api';

vi.mock('react-apexcharts', () => ({
  default: () => <div data-testid="apex-chart" />,
}));
vi.mock('../components/TicketDetailDrawer', () => ({
  default: () => null,
}));
vi.mock('../services/api');

const MOCK_ANALYTICS = {
  kpis: {
    total_users: 42,
    active_users_24h: 15,
    active_users_7d: 28,
    active_users_30d: 39,
    total_classes: 3,
    total_teams: 9,
    personal_teams: 2,
    class_associated_teams: 7,
    total_projects: 14,
    solo_projects: 4,
    team_projects: 10,
    class_linked_projects: 6,
    total_tasks: 120,
    completed_tasks: 75,
    pending_tasks: 20,
    in_progress_tasks: 25,
    overdue_tasks: 3,
  },
  trends: {
    teams_created: [],
    classes_created: [],
    projects_created: [],
    tasks: [],
    tickets: [],
    user_registrations: [],
    active_users: [],
  },
  meta: {
    range: '30d',
    generated_at: new Date().toISOString(),
  },
};

describe('AdminDashboard Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads and displays platform KPIs and recent tickets', async () => {
    vi.mocked(api.getPlatformAnalytics).mockResolvedValue({
      data: { data: MOCK_ANALYTICS },
    } as any);
    vi.mocked(api.getAdminTickets).mockResolvedValue({
      data: {
        data: [
          {
            reference_id: 'TKT-101',
            subject: 'Login OAuth issue',
            severity: 'high',
            status: 'submitted',
            report_type: 'bug',
            user_name: 'Raju',
            created_at: new Date().toISOString(),
          },
        ],
      },
    } as any);

    render(
      <MemoryRouter>
        <AdminDashboard />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(api.getPlatformAnalytics).toHaveBeenCalled();
      expect(api.getAdminTickets).toHaveBeenCalled();
    });

    expect(await screen.findByText('TKT-101')).toBeInTheDocument();
    expect(screen.getByText('Login OAuth issue')).toBeInTheDocument();
  });

  it('renders error alert when platform analytics fail to load', async () => {
    vi.mocked(api.getPlatformAnalytics).mockRejectedValue({
      response: { data: { error: 'Forbidden: Admin access required' } },
    });
    vi.mocked(api.getAdminTickets).mockResolvedValue({ data: { data: [] } } as any);

    render(
      <MemoryRouter>
        <AdminDashboard />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Forbidden: Admin access required/i)).toBeInTheDocument();
  });
});
