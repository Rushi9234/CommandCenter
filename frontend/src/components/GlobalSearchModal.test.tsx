import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import GlobalSearchModal from './GlobalSearchModal';
import * as api from '../services/api';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});
vi.mock('../services/api');

describe('GlobalSearchModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders quick jump links when opened and calls globalSearch on typing', async () => {
    vi.mocked(api.globalSearch).mockResolvedValue({
      data: {
        data: {
          projects: [{ project_id: 'p-1', project_name: 'Core Redesign', status: 'active' }],
          tasks: [{ task_id: 't-1', project_id: 'p-1', title: 'Fix Auth Cookie', status: 'in_progress', project_name: 'Core Redesign' }],
          teams: [],
          goals: [],
          blockers: [],
          conversations: [],
        },
      },
    } as any);

    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <GlobalSearchModal isOpen={true} onClose={onClose} />
      </MemoryRouter>
    );

    expect(screen.getByText('Quick Jump')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('global-search-input'), { target: { value: 'Core' } });

    await waitFor(() => {
      expect(api.globalSearch).toHaveBeenCalledWith('Core');
    });

    const taskBtn = await screen.findByText('Fix Auth Cookie');
    fireEvent.click(taskBtn);

    expect(onClose).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/projects?projectId=p-1&taskId=t-1');
  });

  it('closes when Escape is pressed', () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <GlobalSearchModal isOpen={true} onClose={onClose} />
      </MemoryRouter>
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
