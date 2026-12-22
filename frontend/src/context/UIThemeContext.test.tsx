import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { UIThemeProvider, useUITheme } from './UIThemeContext';
import { useAuth } from '../hooks/useAuth';
import * as api from '../services/api';

vi.mock('../hooks/useAuth', () => ({
  useAuth: vi.fn(),
}));
vi.mock('../services/api');

const mockUseAuth = useAuth as unknown as ReturnType<typeof vi.fn>;

function ThemeConsumer() {
  const { uiTheme, setUITheme } = useUITheme();
  return (
    <div>
      <span data-testid="current-theme">{uiTheme}</span>
      <button type="button" onClick={() => void setUITheme('midnight')}>
        Switch Midnight
      </button>
      <button type="button" onClick={() => void setUITheme('classic')}>
        Switch Classic
      </button>
    </div>
  );
}

describe('UIThemeContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    document.documentElement.removeAttribute('data-ui');
  });

  it('defaults to classic theme and applies data-ui attribute', () => {
    mockUseAuth.mockReturnValue({ user: null, updateUser: vi.fn() });
    render(
      <UIThemeProvider>
        <ThemeConsumer />
      </UIThemeProvider>
    );

    expect(screen.getByTestId('current-theme')).toHaveTextContent('classic');
    expect(document.documentElement.getAttribute('data-ui')).toBe('classic');
  });

  it('switches to midnight, updates localStorage, and persists to profile when signed in', async () => {
    const updateUser = vi.fn();
    mockUseAuth.mockReturnValue({
      user: { user_id: 'u-1', ui_theme: 'classic' },
      updateUser,
    });
    vi.mocked(api.updateMyProfile).mockResolvedValue({ data: { success: true } } as any);

    render(
      <UIThemeProvider>
        <ThemeConsumer />
      </UIThemeProvider>
    );

    fireEvent.click(screen.getByText('Switch Midnight'));

    await waitFor(() => {
      expect(screen.getByTestId('current-theme')).toHaveTextContent('midnight');
      expect(document.documentElement.getAttribute('data-ui')).toBe('midnight');
      expect(localStorage.getItem('cc_ui_theme_u-1')).toBe('midnight');
      expect(api.updateMyProfile).toHaveBeenCalledWith({ ui_theme: 'midnight' });
      expect(updateUser).toHaveBeenCalledWith({ ui_theme: 'midnight' });
    });
  });
});
