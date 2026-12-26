import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import PendingApprovalsCard from './PendingApprovalsCard';
import * as api from '../services/api';

vi.mock('../services/api');
vi.mock('../hooks/useRealtime', () => ({ useRealtime: vi.fn() }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock('../hooks/useToast', () => ({ useToast: () => toast }));

const TASK = { kind: 'task', id: 't1', title: 'Ship login', stage: 'review', team_name: 'Team A', context_name: 'Proj', submitted_by_name: 'Stu', via: 'classroom_leader' };
const GOAL = { kind: 'goal', id: 'g1', title: 'Launch', stage: 'review', team_name: 'Team A', context_name: null, submitted_by_name: 'Stu', via: 'team_leader' };
const page = (items: any[], has_more = false) => ({ data: { data: { items, has_more, total: items.length } } }) as any;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.spyOn(window, 'prompt').mockReturnValue('please add tests');
});

describe('PendingApprovalsCard', () => {
  it('renders nothing when there is nothing to approve', async () => {
    vi.mocked(api.getPendingApprovals).mockResolvedValue(page([]));
    const { container } = render(<PendingApprovalsCard />);
    await waitFor(() => expect(api.getPendingApprovals).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('lists items with who they are for, and opens a read-only view with comments', async () => {
    vi.mocked(api.getPendingApprovals).mockResolvedValue(page([TASK]));
    vi.mocked(api.getApprovalTaskView).mockResolvedValue({ data: { data: { task: { description: 'Details here', status: 'review' }, comments: [{ by: 'Stu', text: 'ready for review' }], timeline: [] } } } as any);
    render(<PendingApprovalsCard />);
    expect(await screen.findByText('Ship login')).toBeInTheDocument();
    expect(screen.getByText('Classroom lead')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(await screen.findByText('Details here')).toBeInTheDocument();
    expect(screen.getByText(/ready for review/)).toBeInTheDocument();
    expect(api.approveTask).not.toHaveBeenCalled();
  });

  it('approving a task calls approve, and the item disappears after the reload', async () => {
    vi.mocked(api.getPendingApprovals).mockResolvedValueOnce(page([TASK, GOAL])).mockResolvedValue(page([GOAL]));
    vi.mocked(api.approveTask).mockResolvedValue({} as any);
    render(<PendingApprovalsCard />);
    await screen.findByText('Ship login');
    fireEvent.click(screen.getAllByRole('button', { name: 'Approve' })[0]);
    await waitFor(() => expect(api.approveTask).toHaveBeenCalledWith('t1'));
    await waitFor(() => expect(screen.queryByText('Ship login')).not.toBeInTheDocument());
    expect(screen.getByText('Launch')).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Approved');
  });

  it('does nothing when the confirmation is cancelled', async () => {
    vi.mocked(api.getPendingApprovals).mockResolvedValue(page([TASK]));
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<PendingApprovalsCard />);
    await screen.findByText('Ship login');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(api.approveTask).not.toHaveBeenCalled();
  });

  it('request changes sends the reason; goals use return', async () => {
    vi.mocked(api.getPendingApprovals).mockResolvedValue(page([TASK, GOAL]));
    vi.mocked(api.requestTaskChanges).mockResolvedValue({} as any);
    vi.mocked(api.returnGoal).mockResolvedValue({} as any);
    render(<PendingApprovalsCard />);
    await screen.findByText('Ship login');
    const buttons = screen.getAllByRole('button', { name: 'Request changes' });
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(api.requestTaskChanges).toHaveBeenCalledWith('t1', 'please add tests'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Request changes' })[1]);
    await waitFor(() => expect(api.returnGoal).toHaveBeenCalledWith('g1'));
  });

  it('when someone else already handled it, shows a clear message and refreshes the list', async () => {
    vi.mocked(api.getPendingApprovals).mockResolvedValueOnce(page([TASK])).mockResolvedValue(page([]));
    vi.mocked(api.approveTask).mockRejectedValue({ response: { status: 400, data: { error: 'Only tasks in review can be approved.' } } });
    render(<PendingApprovalsCard />);
    await screen.findByText('Ship login');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/already have been handled/i)));
    await waitFor(() => expect(screen.queryByText('Ship login')).not.toBeInTheDocument());
  });

  it('a forbidden approval (e.g. own work) shows the server message', async () => {
    vi.mocked(api.getPendingApprovals).mockResolvedValue(page([TASK]));
    vi.mocked(api.approveTask).mockRejectedValue({ response: { status: 403, data: { error: 'You cannot approve your own work.' } } });
    render(<PendingApprovalsCard />);
    await screen.findByText('Ship login');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('You cannot approve your own work.'));
  });
});
