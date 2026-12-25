import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UIThemeProvider, useUITheme } from './useUITheme';
import { PerspectiveProvider, usePerspective } from './usePerspective';
import { useAuth } from './useAuth';
import * as api from '../services/api';

vi.mock('./useAuth', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../services/api', () => ({
  getMyTeams: vi.fn(),
  updateMyProfile: vi.fn(),
}));

const mockUseAuth = useAuth as unknown as ReturnType<typeof vi.fn>;

function ThemeHarness() {
  const { uiTheme, setUITheme } = useUITheme();
  return (
    <div>
      <span data-testid="current-theme">{uiTheme}</span>
      <button type="button" onClick={() => setUITheme('classic')}>
        Classic UI
      </button>
      <button type="button" onClick={() => setUITheme('modern')}>
        New UI
      </button>
    </div>
  );
}

function PerspectiveHarness() {
  const { perspective, canSwitchPerspective, setPerspective } = usePerspective();
  return (
    <div>
      <span data-testid="current-perspective">{perspective}</span>
      <span data-testid="can-switch">{String(canSwitchPerspective)}</span>
      <button type="button" onClick={() => setPerspective('student')}>
        Student View
      </button>
      <button type="button" onClick={() => setPerspective('coordinator')}>
        Coordinator View
      </button>
    </div>
  );
}

describe('useUITheme and usePerspective', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-ui');
  });

  it('defaults to modern UI theme, switches to classic, and persists in localStorage and html[data-ui]', () => {
    render(
      <UIThemeProvider>
        <ThemeHarness />
      </UIThemeProvider>
    );

    expect(screen.getByTestId('current-theme')).toHaveTextContent('modern');
    expect(document.documentElement.getAttribute('data-ui')).toBe('modern');

    fireEvent.click(screen.getByText('Classic UI'));
    expect(screen.getByTestId('current-theme')).toHaveTextContent('classic');
    expect(document.documentElement.getAttribute('data-ui')).toBe('classic');
    expect(window.localStorage.getItem('cc_ui_theme')).toBe('classic');

    fireEvent.click(screen.getByText('New UI'));
    expect(screen.getByTestId('current-theme')).toHaveTextContent('modern');
    expect(document.documentElement.getAttribute('data-ui')).toBe('modern');
    expect(window.localStorage.getItem('cc_ui_theme')).toBe('modern');
  });

  it('hydrates theme from authenticated user ui_theme and persists updates to backend', async () => {
    const updateUser = vi.fn();
    mockUseAuth.mockReturnValue({
      user: { user_id: 'u-theme-1', ui_theme: 'classic' },
      updateUser,
      isAuthenticated: true,
    });
    vi.mocked(api.updateMyProfile).mockResolvedValue({ data: { success: true, data: { ui_theme: 'modern' } } } as any);

    render(
      <UIThemeProvider>
        <ThemeHarness />
      </UIThemeProvider>
    );

    expect(screen.getByTestId('current-theme')).toHaveTextContent('classic');
    expect(document.documentElement.getAttribute('data-ui')).toBe('classic');

    fireEvent.click(screen.getByText('New UI'));

    await waitFor(() => {
      expect(api.updateMyProfile).toHaveBeenCalledWith({ ui_theme: 'modern' });
      expect(updateUser).toHaveBeenCalledWith({ ui_theme: 'modern' });
    });
    expect(window.localStorage.getItem('cc_ui_theme_u-theme-1')).toBe('modern');
  });

  it('keeps local theme switching working when backend persistence fails', async () => {
    const updateUser = vi.fn();
    mockUseAuth.mockReturnValue({
      user: { user_id: 'u-theme-2', ui_theme: 'modern' },
      updateUser,
      isAuthenticated: true,
    });
    vi.mocked(api.updateMyProfile).mockRejectedValue(new Error('network error'));

    render(
      <UIThemeProvider>
        <ThemeHarness />
      </UIThemeProvider>
    );

    fireEvent.click(screen.getByText('Classic UI'));

    expect(screen.getByTestId('current-theme')).toHaveTextContent('classic');
    expect(document.documentElement.getAttribute('data-ui')).toBe('classic');
    expect(window.localStorage.getItem('cc_ui_theme_u-theme-2')).toBe('classic');
    await waitFor(() => expect(api.updateMyProfile).toHaveBeenCalledWith({ ui_theme: 'classic' }));
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('prevents non-coordinator members from switching into coordinator perspective', async () => {
    mockUseAuth.mockReturnValue({
      user: { user_id: 'stu-1', role: 'member' },
      isAuthenticated: true,
    });
    vi.mocked(api.getMyTeams).mockResolvedValue({ data: { data: [] } } as any);

    render(
      <PerspectiveProvider>
        <PerspectiveHarness />
      </PerspectiveProvider>
    );

    await waitFor(() => expect(api.getMyTeams).toHaveBeenCalled());
    expect(screen.getByTestId('current-perspective')).toHaveTextContent('student');
    expect(screen.getByTestId('can-switch')).toHaveTextContent('false');

    fireEvent.click(screen.getByText('Coordinator View'));
    expect(screen.getByTestId('current-perspective')).toHaveTextContent('student');
  });

  it('allows classroom owners / coordinators to toggle between coordinator and student views', async () => {
    mockUseAuth.mockReturnValue({
      user: { user_id: 'prof-1', role: 'owner' },
      isAuthenticated: true,
    });
    vi.mocked(api.getMyTeams).mockResolvedValue({
      data: { data: [{ team_id: 'cls-1', team_type: 'classroom' }] },
    } as any);

    render(
      <PerspectiveProvider>
        <PerspectiveHarness />
      </PerspectiveProvider>
    );

    await waitFor(() => expect(screen.getByTestId('can-switch')).toHaveTextContent('true'));
    expect(screen.getByTestId('current-perspective')).toHaveTextContent('coordinator');

    fireEvent.click(screen.getByText('Student View'));
    expect(screen.getByTestId('current-perspective')).toHaveTextContent('student');

    fireEvent.click(screen.getByText('Coordinator View'));
    expect(screen.getByTestId('current-perspective')).toHaveTextContent('coordinator');
  });
});
