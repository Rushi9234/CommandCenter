import React, { createContext, useContext, useEffect, useState } from 'react';

export type UIThemeMode = 'modern' | 'classic';

const STORAGE_KEY = 'cc_ui_theme';

interface UIThemeContextValue {
  uiTheme: UIThemeMode;
  setUITheme: (mode: UIThemeMode) => void;
  toggleUITheme: () => void;
}

const UIThemeContext = createContext<UIThemeContextValue | undefined>(undefined);

function readInitialTheme(): UIThemeMode {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'classic' || saved === 'modern') return saved;
    }
  } catch {
    // Ignore storage access failures in restricted environments
  }
  return 'modern';
}

export function UIThemeProvider({ children }: { children: React.ReactNode }) {
  const [uiTheme, setUIThemeState] = useState<UIThemeMode>(readInitialTheme);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-ui', uiTheme);
    }
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, uiTheme);
      }
    } catch {
      // Ignore storage write failures
    }
  }, [uiTheme]);

  const setUITheme = (mode: UIThemeMode) => {
    setUIThemeState(mode);
  };

  const toggleUITheme = () => {
    setUIThemeState((prev) => (prev === 'modern' ? 'classic' : 'modern'));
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
        try {
          window.localStorage.setItem(STORAGE_KEY, mode);
        } catch {}
      },
      toggleUITheme: () => {
        const next = current === 'modern' ? 'classic' : 'modern';
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-ui', next);
        }
        try {
          window.localStorage.setItem(STORAGE_KEY, next);
        } catch {}
      },
    };
  }
  return ctx;
}
