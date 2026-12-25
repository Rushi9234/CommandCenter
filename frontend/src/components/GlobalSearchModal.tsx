import { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import * as api from '../services/api';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const QUICK_PAGES = [
  { label: 'Overview', path: '/overview', category: 'Page' },
  { label: 'Work Activity (Pulse)', path: '/pulse', category: 'Page' },
  { label: 'Projects & Tasks', path: '/projects', category: 'Page' },
  { label: 'Strategic Goals', path: '/goals', category: 'Page' },
  { label: 'Teams', path: '/teams', category: 'Page' },
  { label: 'SOS Hub', path: '/help', category: 'Page' },
  { label: 'Chat', path: '/chat', category: 'Page' },
  { label: 'Analytics', path: '/analytics', category: 'Page' },
  { label: 'Profile & Settings', path: '/profile', category: 'Page' },
];

export default function GlobalSearchModal({ isOpen, onClose }: GlobalSearchModalProps) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [queryText, setQueryText] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<any>({
    projects: [],
    tasks: [],
    teams: [],
    goals: [],
    blockers: [],
    conversations: [],
  });

  useEffect(() => {
    if (isOpen) {
      setQueryText('');
      setResults({ projects: [], tasks: [], teams: [], goals: [], blockers: [], conversations: [] });
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const q = queryText.trim();
    if (!q) {
      setResults({ projects: [], tasks: [], teams: [], goals: [], blockers: [], conversations: [] });
      return;
    }

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.globalSearch(q);
        setResults(res?.data?.data || { projects: [], tasks: [], teams: [], goals: [], blockers: [], conversations: [] });
      } catch {
        setResults({ projects: [], tasks: [], teams: [], goals: [], blockers: [], conversations: [] });
      } finally {
        setLoading(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [queryText, isOpen]);

  if (!isOpen) return null;

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  const qLower = queryText.trim().toLowerCase();
  const matchingPages = qLower
    ? QUICK_PAGES.filter((p) => p.label.toLowerCase().includes(qLower))
    : QUICK_PAGES;

  const totalMatches =
    (results.projects?.length || 0) +
    (results.tasks?.length || 0) +
    (results.teams?.length || 0) +
    (results.goals?.length || 0) +
    (results.blockers?.length || 0) +
    (results.conversations?.length || 0);

  return (
    <div
      className="fixed inset-0 bg-[#3B3552]/45 backdrop-blur-[2px] z-[60] flex items-end sm:items-start justify-center p-3 pb-20 sm:pt-24 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Global Search"
      data-testid="global-search-modal"
    >
      <div className="bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-[24px] sm:rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[74dvh] sm:max-h-[75vh]">
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-[var(--border-strong)]" />
        </div>
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)]">
          <svg className="w-5 h-5 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search projects, tasks, teams, goals, blockers, chats..."
            className="flex-1 text-sm text-slate-900 placeholder-slate-400 outline-none bg-transparent"
            data-testid="global-search-input"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-md"
          >
            Esc
          </button>
        </div>

        <div className="overflow-y-auto p-3 space-y-4">
          {loading && (
            <div className="text-xs text-slate-500 px-2 py-3">Searching workspace...</div>
          )}

          {!loading && qLower && totalMatches === 0 && matchingPages.length === 0 && (
            <div className="text-center py-8 text-xs text-slate-500">
              No matching items found for "{queryText}".
            </div>
          )}

          {results.projects?.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Projects</div>
              {results.projects.map((p: any) => (
                <button
                  key={p.project_id}
                  type="button"
                  onClick={() => go(`/projects?projectId=${p.project_id}`)}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-900">{p.project_name}</span>
                  <span className="text-[10px] text-slate-500 uppercase">{p.status}</span>
                </button>
              ))}
            </div>
          )}

          {results.tasks?.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Tasks</div>
              {results.tasks.map((t: any) => (
                <button
                  key={t.task_id}
                  type="button"
                  onClick={() => go(`/projects?projectId=${t.project_id}&taskId=${t.task_id}`)}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-900">{t.title}</span>
                  <span className="text-[10px] text-slate-500">{t.project_name} · {t.status}</span>
                </button>
              ))}
            </div>
          )}

          {results.teams?.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Teams</div>
              {results.teams.map((tm: any) => (
                <button
                  key={tm.team_id}
                  type="button"
                  onClick={() => go(`/teams/${tm.team_id}`)}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-900">{tm.team_name}</span>
                  <span className="text-[10px] text-slate-500 uppercase">{tm.team_type || 'team'}</span>
                </button>
              ))}
            </div>
          )}

          {results.goals?.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Goals</div>
              {results.goals.map((g: any) => (
                <button
                  key={g.goal_id}
                  type="button"
                  onClick={() => go(`/goals?goalId=${g.goal_id}`)}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-900">{g.title}</span>
                  <span className="text-[10px] text-slate-500 uppercase">{g.status}</span>
                </button>
              ))}
            </div>
          )}

          {results.blockers?.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">SOS Blockers</div>
              {results.blockers.map((b: any) => (
                <button
                  key={b.blocker_id}
                  type="button"
                  onClick={() => go('/help')}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-900">{b.title}</span>
                  <span className="text-[10px] text-slate-500 uppercase">{b.status}</span>
                </button>
              ))}
            </div>
          )}

          {results.conversations?.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Conversations</div>
              {results.conversations.map((c: any) => (
                <button
                  key={c.conversation_id}
                  type="button"
                  onClick={() => go(`/chat?conversation=${c.conversation_id}`)}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-slate-900">{c.title}</span>
                  <span className="text-[10px] text-slate-500 uppercase">{c.type}</span>
                </button>
              ))}
            </div>
          )}

          {matchingPages.length > 0 && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">
                {qLower ? 'Pages' : 'Quick Jump'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {matchingPages.map((p) => (
                  <button
                    key={p.path}
                    type="button"
                    onClick={() => go(p.path)}
                    className="text-left px-3 py-2 rounded-xl hover:bg-slate-100 flex items-center justify-between text-xs"
                  >
                    <span className="font-medium text-slate-800">{p.label}</span>
                    <span className="text-[10px] text-slate-400">Go →</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
