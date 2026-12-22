import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MyFeedback from './MyFeedback';
import * as api from '../services/api';

vi.mock('../components/TicketDetailDrawer', () => ({
  default: () => null,
}));
vi.mock('../services/api');

const MOCK_REPORTS = [
  {
    reference_id: 'FB-1001',
    user_id: 'u-1',
    report_type: 'bug',
    subject: 'Sidebar flicker on resize',
    description: 'Happens near 1024px breakpoint',
    severity: 'medium',
    status: 'under_review',
    created_at: '2026-12-01T10:00:00Z',
  },
  {
    reference_id: 'FB-1002',
    user_id: 'u-1',
    report_type: 'feature',
    subject: 'Add dark mode',
    description: 'Would love a dark shell',
    severity: 'low',
    status: 'resolved',
    created_at: '2026-12-02T10:00:00Z',
  },
];

describe('MyFeedback Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders submitted feedback reports and supports search filtering', async () => {
    vi.mocked(api.getMyFeedback).mockResolvedValue({
      data: { data: MOCK_REPORTS },
    } as any);

    render(
      <MemoryRouter>
        <MyFeedback />
      </MemoryRouter>
    );

    expect(await screen.findByText('Sidebar flicker on resize')).toBeInTheDocument();
    expect(screen.getByText('Add dark mode')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/search/i);
    fireEvent.change(searchInput, { target: { value: 'Sidebar' } });

    expect(screen.getByText('Sidebar flicker on resize')).toBeInTheDocument();
    expect(screen.queryByText('Add dark mode')).not.toBeInTheDocument();
  });

  it('shows empty state when user has no reports', async () => {
    vi.mocked(api.getMyFeedback).mockResolvedValue({
      data: { data: [] },
    } as any);

    render(
      <MemoryRouter>
        <MyFeedback />
      </MemoryRouter>
    );

    expect(await screen.findByText(/No submitted reports found/i)).toBeInTheDocument();
  });
});
