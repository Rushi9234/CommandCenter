import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SupportAdminQueue from './SupportAdminQueue';
import * as api from '../services/api';

vi.mock('../components/TicketDetailDrawer', () => ({
  default: () => null,
}));
vi.mock('../services/api');

describe('SupportAdminQueue Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads and renders admin support tickets', async () => {
    vi.mocked(api.getAdminTickets).mockResolvedValue({
      data: {
        data: [
          {
            reference_id: 'SUP-404',
            user_id: 'u-2',
            user_name: 'Grace Hopper',
            user_email: 'grace@example.com',
            report_type: 'support',
            subject: 'Cannot join classroom',
            description: 'Join code returns 404',
            severity: 'high',
            status: 'submitted',
            created_at: '2026-12-01T09:00:00Z',
            updated_at: '2026-12-01T09:00:00Z',
          },
        ],
        total: 1,
      },
    } as any);

    render(
      <MemoryRouter>
        <SupportAdminQueue />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(api.getAdminTickets).toHaveBeenCalled();
    });
    expect((await screen.findAllByText('Cannot join classroom')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('SUP-404').length).toBeGreaterThan(0);
  });

  it('renders error message when ticket queue fetch fails', async () => {
    vi.mocked(api.getAdminTickets).mockRejectedValue({
      response: { data: { error: 'Failed to load support queue' } },
    });

    render(
      <MemoryRouter>
        <SupportAdminQueue />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Failed to load support queue/i)).toBeInTheDocument();
  });
});
