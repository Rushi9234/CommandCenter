import React, { createContext, useContext, useEffect, useState } from 'react';
import { useAuth } from './useAuth';
import * as api from '../services/api';

export type UIThemeMode = 'modern' | 'classic';

const STORAGE_KEY = 'cc_ui_theme';
const STORAGE_KEY_PREFIX = 'cc_ui_theme_';

interface UIThemeContextValue {
  uiTheme: UIThemeMode;
  setUITheme: (mode: UIThemeMode) => void;
  toggleUITheme: () => void;
}

const UIThemeContext = createContext<UIThemeContextValue | undefined>(undefined);

function isUIThemeMode(value: unknown): value is UIThemeMode {
  return value === 'classic' || value === 'modern';
}

function readInitialTheme(userId?: string): UIThemeMode {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (userId) {
        const userSaved = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${userId}`);
        if (isUIThemeMode(userSaved)) return userSaved;
      }
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (isUIThemeMode(saved)) return saved;
    }
  } catch {
    // Ignore storage access failures in restricted environments
  }
  return 'modern';
}

function writeCachedTheme(mode: UIThemeMode, userId?: string) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, mode);
      if (userId) {
        window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${userId}`, mode);
      }
    }
  } catch {
    // Ignore storage write failures
  }
}

export function UIThemeProvider({ children }: { children: React.ReactNode }) {
  let auth: { user?: any; updateUser?: (updates: Record<string, any>) => void } | undefined;
  try {
    auth = useAuth();
  } catch {
    // Allow mounting UIThemeProvider standalone in isolated tests without AuthProvider
    auth = undefined;
  }

  const userId = auth?.user?.user_id as string | undefined;
  const serverTheme = auth?.user?.ui_theme;

  const [uiTheme, setUIThemeState] = useState<UIThemeMode>(() =>
    isUIThemeMode(serverTheme) ? serverTheme : readInitialTheme(userId)
  );

  // Sync theme from authenticated user profile when loaded/changed
  useEffect(() => {
    if (isUIThemeMode(serverTheme)) {
      setUIThemeState(serverTheme);
      writeCachedTheme(serverTheme, userId);
    }
  }, [userId, serverTheme]);

  // Apply data-ui attribute and cache locally
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-ui', uiTheme);
    }
    writeCachedTheme(uiTheme, userId);
  }, [uiTheme, userId]);

  const persistTheme = (mode: UIThemeMode) => {
    setUIThemeState(mode);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-ui', mode);
    }
    writeCachedTheme(mode, userId);

    if (userId && typeof api.updateMyProfile === 'function') {
      void api
        .updateMyProfile({ ui_theme: mode })
        .then(() => {
          auth?.updateUser?.({ ui_theme: mode });
        })
        .catch(() => {
          // Keep local preference working even if backend persistence fails
        });
    }
  };

  const setUITheme = (mode: UIThemeMode) => {
    persistTheme(mode);
  };

  const toggleUITheme = () => {
    const next: UIThemeMode = uiTheme === 'modern' ? 'classic' : 'modern';
    persistTheme(next);
  };

  return (
    <UIThemeContext.Provider value={{ uiTheme, setUITheme, toggleUITheme }}>
      {children}
    </UIThemeContext.Provider>
  );
}

export function useUITheme(): UIThemeContextValue {
  const ctx = useContext(UIThemeContext);
  if (!ctx) {
    // Safe standalone fallback for unit tests that mount components directly
    const current =
      (typeof document !== 'undefined'
        ? (document.documentElement.getAttribute('data-ui') as UIThemeMode | null)
        : null) || 'modern';
    return {
      uiTheme: current === 'classic' ? 'classic' : 'modern',
      setUITheme: (mode: UIThemeMode) => {
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-ui', mode);
        }
        writeCachedTheme(mode);
      },
      toggleUITheme: () => {
        const next = current === 'modern' ? 'classic' : 'modern';
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-ui', next);
        }
        writeCachedTheme(next);
      },
    };
  }
  return ctx;
}
