import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuthProvider, useAuth } from './useAuth';
import { UIThemeProvider, useUITheme } from './useUITheme';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  getMe: vi.fn(),
  updateMyProfile: vi.fn(),
  logout: vi.fn(),
}));

function IntegrationHarness() {
  const { user, isInitializing } = useAuth();
  const { uiTheme, setUITheme } = useUITheme();
  if (isInitializing) return <div>initializing</div>;
  return (
    <div>
      <span data-testid="ui-theme">{uiTheme}</span>
      <span data-testid="user-theme">{String((user as any)?.ui_theme ?? 'none')}</span>
      <button type="button" onClick={() => setUITheme('classic')}>
        Set Classic
      </button>
      <button type="button" onClick={() => setUITheme('modern')}>
        Set Modern
      </button>
    </div>
  );
}

describe('AuthProvider + UIThemeProvider real integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-ui');
  });

  it('gives unauthenticated users the default modern theme without calling updateMyProfile', async () => {
    render(
      <AuthProvider>
        <UIThemeProvider>
          <IntegrationHarness />
        </UIThemeProvider>
      </AuthProvider>
    );

    expect(await screen.findByTestId('ui-theme')).toHaveTextContent('modern');
    expect(document.documentElement.getAttribute('data-ui')).toBe('modern');
    expect(screen.getByTestId('user-theme')).toHaveTextContent('none');

    fireEvent.click(screen.getByRole('button', { name: 'Set Classic' }));
    expect(screen.getByTestId('ui-theme')).toHaveTextContent('classic');
    expect(api.updateMyProfile).not.toHaveBeenCalled();
  });

  it('hydrates saved user ui_theme, persists changes via updateMyProfile, and updates auth state', async () => {
    window.localStorage.setItem('token', 'valid-token');
    window.localStorage.setItem(
      'user',
      JSON.stringify({ user_id: 'u-real-1', email: 'u@test.local', username: 'u', full_name: 'U', role: 'member', impact_score: 0, streak_count: 0, ui_theme: 'classic' })
    );
    vi.mocked(api.getMe).mockResolvedValue({
      data: {
        user: { user_id: 'u-real-1', email: 'u@test.local', username: 'u', full_name: 'U', role: 'member', impact_score: 0, streak_count: 0, ui_theme: 'classic' },
      },
    } as any);
    vi.mocked(api.updateMyProfile).mockResolvedValue({
      data: { success: true, data: { ui_theme: 'modern' } },
    } as any);

    render(
      <AuthProvider>
        <UIThemeProvider>
          <IntegrationHarness />
        </UIThemeProvider>
      </AuthProvider>
    );

    expect(await screen.findByTestId('ui-theme')).toHaveTextContent('classic');
    expect(document.documentElement.getAttribute('data-ui')).toBe('classic');
    expect(screen.getByTestId('user-theme')).toHaveTextContent('classic');

    fireEvent.click(screen.getByRole('button', { name: 'Set Modern' }));

    await waitFor(() => {
      expect(api.updateMyProfile).toHaveBeenCalledWith({ ui_theme: 'modern' });
      expect(screen.getByTestId('user-theme')).toHaveTextContent('modern');
    });
    expect(screen.getByTestId('ui-theme')).toHaveTextContent('modern');
    expect(document.documentElement.getAttribute('data-ui')).toBe('modern');
    expect(window.localStorage.getItem('cc_ui_theme_u-real-1')).toBe('modern');
  });

  it('handles updateMyProfile API failure gracefully without crashing or reverting local theme', async () => {
    window.localStorage.setItem('token', 'valid-token');
    window.localStorage.setItem(
      'user',
      JSON.stringify({ user_id: 'u-real-2', email: 'u2@test.local', username: 'u2', full_name: 'U2', role: 'member', impact_score: 0, streak_count: 0, ui_theme: 'modern' })
    );
    vi.mocked(api.getMe).mockResolvedValue({
      data: {
        user: { user_id: 'u-real-2', email: 'u2@test.local', username: 'u2', full_name: 'U2', role: 'member', impact_score: 0, streak_count: 0, ui_theme: 'modern' },
      },
    } as any);
    vi.mocked(api.updateMyProfile).mockRejectedValue(new Error('backend down'));

    render(
      <AuthProvider>
        <UIThemeProvider>
          <IntegrationHarness />
        </UIThemeProvider>
      </AuthProvider>
    );

    expect(await screen.findByTestId('ui-theme')).toHaveTextContent('modern');

    fireEvent.click(screen.getByRole('button', { name: 'Set Classic' }));

    await waitFor(() => {
      expect(api.updateMyProfile).toHaveBeenCalledWith({ ui_theme: 'classic' });
    });
    expect(screen.getByTestId('ui-theme')).toHaveTextContent('classic');
    expect(document.documentElement.getAttribute('data-ui')).toBe('classic');
    expect(window.localStorage.getItem('cc_ui_theme_u-real-2')).toBe('classic');
    expect(screen.getByTestId('user-theme')).toHaveTextContent('modern');
  });
});
