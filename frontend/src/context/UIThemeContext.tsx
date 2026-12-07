import React, { createContext, useContext, useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import * as api from '../services/api';

export type UIThemeMode = 'classic' | 'midnight';

interface UIThemeContextValue {
  uiTheme: UIThemeMode;
  setUITheme: (theme: UIThemeMode) => Promise<void>;
  savingTheme: boolean;
}

const UIThemeContext = createContext<UIThemeContextValue>({
  uiTheme: 'classic',
  setUITheme: async () => {},
  savingTheme: false,
});

const STORAGE_KEY_PREFIX = 'cc_ui_theme_';

function readCachedTheme(userId?: string): UIThemeMode {
  if (typeof window === 'undefined') return 'classic';
  const key = userId ? `${STORAGE_KEY_PREFIX}${userId}` : 'cc_ui_theme';
  const raw = localStorage.getItem(key) || localStorage.getItem('cc_ui_theme');
  return raw === 'midnight' ? 'midnight' : 'classic';
}

export function UIThemeProvider({ children }: { children: React.ReactNode }) {
  const { user, updateUser } = useAuth();
  const [uiTheme, setUiThemeState] = useState<UIThemeMode>(() => readCachedTheme(user?.user_id));
  const [savingTheme, setSavingTheme] = useState(false);

  // Sync from authenticated user profile when logged in
  useEffect(() => {
    const serverTheme = (user as any)?.ui_theme;
    if (serverTheme === 'midnight' || serverTheme === 'classic') {
      setUiThemeState(serverTheme);
      if (user?.user_id) {
        localStorage.setItem(`${STORAGE_KEY_PREFIX}${user.user_id}`, serverTheme);
      }
      localStorage.setItem('cc_ui_theme', serverTheme);
    } else if (user?.user_id) {
      setUiThemeState(readCachedTheme(user.user_id));
    }
  }, [user?.user_id, (user as any)?.ui_theme]);

  // Apply data-ui attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-ui', uiTheme);
  }, [uiTheme]);

  const setUITheme = async (theme: UIThemeMode) => {
    setUiThemeState(theme);
    document.documentElement.setAttribute('data-ui', theme);
    if (user?.user_id) {
      localStorage.setItem(`${STORAGE_KEY_PREFIX}${user.user_id}`, theme);
    }
    localStorage.setItem('cc_ui_theme', theme);

    if (user?.user_id) {
      setSavingTheme(true);
      try {
        await api.updateMyProfile({ ui_theme: theme } as any);
        updateUser({ ui_theme: theme } as any);
      } catch {
        // Keep local preference even if offline; next profile save retries
      } finally {
        setSavingTheme(false);
      }
    }
  };

  return (
    <UIThemeContext.Provider value={{ uiTheme, setUITheme, savingTheme }}>
      {children}
    </UIThemeContext.Provider>
  );
}

export function useUITheme() {
  return useContext(UIThemeContext);
}
