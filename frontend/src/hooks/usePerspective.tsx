import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './useAuth';
import * as api from '../services/api';

export type ViewPerspective = 'coordinator' | 'student';

const STORAGE_KEY = 'cc_view_perspective';

interface PerspectiveContextValue {
  perspective: ViewPerspective;
  canSwitchPerspective: boolean;
  setPerspective: (next: ViewPerspective) => void;
  hasClassroomContext: boolean;
}

const PerspectiveContext = createContext<PerspectiveContextValue | undefined>(undefined);

export function PerspectiveProvider({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated } = useAuth();
  const [hasCoordinatorTeams, setHasCoordinatorTeams] = useState(false);

  const [requestedPerspective, setRequestedPerspective] = useState<ViewPerspective>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'coordinator' || saved === 'student') return saved;
    } catch {}
    return 'coordinator';
  });

  useEffect(() => {
    let cancelled = false;
    if (!isAuthenticated || !user?.user_id) {
      setHasCoordinatorTeams(false);
      return;
    }
    api
      .getMyTeams()
      .then((res) => {
        if (cancelled) return;
        const list = res?.data?.data || [];
        const eligible = list.some(
          (t: any) =>
            t.team_type === 'classroom' ||
            t.my_role === 'owner' ||
            t.my_role === 'admin' ||
            t.role === 'owner' ||
            t.role === 'admin'
        );
        setHasCoordinatorTeams(eligible);
      })
      .catch(() => {
        if (!cancelled) setHasCoordinatorTeams(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, user?.user_id]);

  // Strict authorization gate: only genuine coordinators, owners, admins,
  // or team owners/classroom leads can toggle into Coordinator perspective.
  const roleAllowed =
    user?.role === 'admin' || user?.role === 'owner' || user?.role === 'coordinator' || hasCoordinatorTeams;

  const effectivePerspective: ViewPerspective = roleAllowed ? requestedPerspective : 'student';

  const setPerspective = (next: ViewPerspective) => {
    if (!roleAllowed && next === 'coordinator') return;
    setRequestedPerspective(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {}
  };

  const value = useMemo(
    () => ({
      perspective: effectivePerspective,
      canSwitchPerspective: roleAllowed,
      setPerspective,
      hasClassroomContext: hasCoordinatorTeams,
    }),
    [effectivePerspective, roleAllowed, hasCoordinatorTeams]
  );

  return <PerspectiveContext.Provider value={value}>{children}</PerspectiveContext.Provider>;
}

export function usePerspective(): PerspectiveContextValue {
  const ctx = useContext(PerspectiveContext);
  if (!ctx) {
    return {
      perspective: 'coordinator',
      canSwitchPerspective: false,
      setPerspective: () => {},
      hasClassroomContext: false,
    };
  }
  return ctx;
}
