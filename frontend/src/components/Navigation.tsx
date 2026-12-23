import { useState, useRef, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useUITheme } from '../hooks/useUITheme';
import * as api from '../services/api';
import NotificationBell from './NotificationBell';
import Avatar from './common/Avatar';
import AIAssistantDrawer from './ai/AIAssistantDrawer';
import GlobalSearchModal from './GlobalSearchModal';

interface NavigationProps {
  onToggleMobileSidebar?: () => void;
  isMobileSidebarOpen?: boolean;
  onToggleDesktopSidebar?: () => void;
  isDesktopSidebarOpen?: boolean;
}

export default function Navigation({
  onToggleMobileSidebar,
  isMobileSidebarOpen,
  onToggleDesktopSidebar,
  isDesktopSidebarOpen = true,
}: NavigationProps = {}) {
  const { user, logout } = useAuth();
  const { uiTheme, setUITheme } = useUITheme();
  const navigate = useNavigate();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [isAIDrawerOpen, setIsAIDrawerOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeWorkspaceLabel, setActiveWorkspaceLabel] = useState<string>('Workspace');
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
      if (workspaceRef.current && !workspaceRef.current.contains(event.target as Node)) {
        setWorkspaceMenuOpen(false);
      }
    };

    if (accountMenuOpen || workspaceMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [accountMenuOpen, workspaceMenuOpen]);

  useEffect(() => {
    const handleCloseDrawer = () => setIsAIDrawerOpen(false);
    window.addEventListener('commandcenter:close-drawer-ai', handleCloseDrawer);
    return () => window.removeEventListener('commandcenter:close-drawer-ai', handleCloseDrawer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (typeof api.getMyTeams !== 'function') return;
    Promise.resolve(api.getMyTeams())
      .then((res: any) => {
        if (cancelled) return;
        const list = res?.data?.data || [];
        setWorkspaces(list);
        const classroom = list.find((t: any) => t.team_type === 'classroom');
        const first = classroom || list[0];
        if (first?.team_name) {
          setActiveWorkspaceLabel(first.team_name);
        }
      })
      .catch(() => {
        // Silent fallback to default workspace label
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isModern = uiTheme === 'modern';

  return (
    <header className="cc-topbar sticky top-0 z-30 flex-shrink-0 h-14 transition-colors duration-200">
      <div className="px-4 sm:px-6 h-full flex items-center justify-between gap-3">
        {/* Left: Mobile Hamburger + Mobile Branding + Workspace Context Selector */}
        <div className="flex items-center gap-3 min-w-0">
          {onToggleMobileSidebar && (
            <button
              onClick={onToggleMobileSidebar}
              className={`p-1.5 -ml-1 rounded-lg lg:hidden transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                isModern
                  ? 'text-slate-800 hover:text-slate-900 hover:bg-white/45 border border-white/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200'
              }`}
              aria-label="Toggle navigation menu"
              aria-expanded={isMobileSidebarOpen}
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {isMobileSidebarOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          )}

          {onToggleDesktopSidebar && (
            <button
              type="button"
              onClick={onToggleDesktopSidebar}
              className={`hidden lg:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                isModern
                  ? 'bg-white/45 border-white/65 text-slate-900 hover:bg-white/70'
                  : 'bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200/70'
              }`}
              aria-label={isDesktopSidebarOpen ? 'Hide menu' : 'Open menu'}
              aria-expanded={isDesktopSidebarOpen}
            >
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {isDesktopSidebarOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
              <span>Menu</span>
            </button>
          )}

          {/* Header Branding (visible on mobile, and on desktop when sidebar is hidden) */}
          <Link
            to="/pulse"
            className={`items-center gap-2 shrink-0 ${isDesktopSidebarOpen ? 'flex lg:hidden' : 'flex'}`}
          >
            <img src="/logo-512.png" alt="CommandCenter logo" className="w-8 h-8 object-contain shrink-0" />
            <span className="text-sm font-semibold tracking-tight text-[var(--frame-text)]">CommandCenter</span>
          </Link>

          {/* Workspace / Cohort Switcher Pill */}
          <div ref={workspaceRef} className="relative hidden sm:block">
            <button
              type="button"
              onClick={() => setWorkspaceMenuOpen((prev) => !prev)}
              className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                isModern
                  ? 'bg-white/45 border-white/65 text-slate-900 hover:bg-white/70'
                  : 'bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200/70'
              }`}
              aria-label="Switch workspace context"
              aria-expanded={workspaceMenuOpen}
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span className="truncate max-w-[180px]">{activeWorkspaceLabel}</span>
              <svg className="w-3.5 h-3.5 opacity-70 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {workspaceMenuOpen && (
              <div className="absolute left-0 mt-2 w-64 bg-white rounded-xl shadow-elevated border border-slate-200 py-1.5 z-50 text-slate-900">
                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Authorized Workspaces
                </div>
                {workspaces.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-slate-500">Personal Workspace</div>
                ) : (
                  <div className="max-h-56 overflow-y-auto">
                    {workspaces.map((ws) => (
                      <button
                        key={ws.team_id}
                        type="button"
                        onClick={() => {
                          setActiveWorkspaceLabel(ws.team_name);
                          setWorkspaceMenuOpen(false);
                          if (ws.team_type === 'classroom') {
                            navigate(`/overview/classes/${ws.team_id}`);
                          } else {
                            navigate(`/teams/${ws.team_id}`);
                          }
                        }}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 flex items-center justify-between gap-2"
                      >
                        <span className="font-medium text-slate-800 truncate">{ws.team_name}</span>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                          {ws.team_type === 'classroom' ? 'Cohort' : 'Team'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Center: Global Search (Ctrl+K) */}
        <div className="flex-1 hidden md:flex items-center max-w-xs lg:max-w-sm">
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            data-testid="global-search-trigger"
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg border text-xs transition-colors ${
              isModern
                ? 'bg-white/45 border-white/65 text-slate-800 hover:bg-white/70'
                : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
            }`}
          >
            <span>Search workspace...</span>
            <kbd className="text-[10px] font-mono opacity-75">Ctrl+K</kbd>
          </button>
        </div>

        {/* Right: Dual-Theme Switch + AI Assistant + Notifications + Account */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          {/* Dual-Theme Toggle (Modern Soft Pastel vs Classic Light) */}
          <div
            className={`hidden md:inline-flex items-center p-0.5 rounded-lg border ${
              isModern
                ? 'bg-white/40 border-white/60'
                : 'bg-slate-100 border-slate-200'
            }`}
            role="group"
            aria-label="UI theme switch"
          >
            <button
              type="button"
              onClick={() => setUITheme('modern')}
              aria-pressed={uiTheme === 'modern'}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                uiTheme === 'modern'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              New UI
            </button>
            <button
              type="button"
              onClick={() => setUITheme('classic')}
              aria-pressed={uiTheme === 'classic'}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                uiTheme === 'classic'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : isModern
                  ? 'text-slate-700 hover:text-slate-900'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Classic UI
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('commandcenter:close-floating-ai'));
              setIsAIDrawerOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
              isModern
                ? 'bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-700'
                : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
            }`}
            title="Open AI Assistant"
            aria-label="Open AI Assistant"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-yellow-300 animate-pulse" />
            <span className="hidden sm:inline">AI Assistant</span>
            <span className="sm:hidden">AI</span>
          </button>

          <div data-tour-target="notifications">
            <NotificationBell />
          </div>

          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setAccountMenuOpen(!accountMenuOpen)}
              className={`inline-flex items-center gap-2 rounded-full pl-1 pr-2.5 py-1 border transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                isModern
                  ? 'bg-white/45 border-white/65 text-slate-900 hover:bg-white/70'
                  : 'bg-slate-100 border-slate-200 text-slate-900 hover:bg-slate-200/70'
              }`}
              aria-label="Account menu"
              aria-expanded={accountMenuOpen}
              data-tour-target="profile"
            >
              <Avatar name={user?.full_name || 'User'} src={user?.avatar_url} size="sm" />
              <div className="text-left hidden sm:block">
                <div className="text-xs font-medium leading-tight text-[var(--frame-text)]">{user?.full_name}</div>
                <div className="text-[10px] capitalize leading-none text-[var(--frame-muted)]">{user?.role}</div>
              </div>
            </button>

            {accountMenuOpen && (
              <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-elevated border border-slate-200 py-1.5 z-50 text-slate-900">
                <Link
                  to="/profile"
                  onClick={() => setAccountMenuOpen(false)}
                  className="block px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Settings & Profile
                </Link>
                <div className="md:hidden px-4 py-1.5 border-t border-slate-100 flex items-center justify-between">
                  <span className="text-[11px] text-slate-500">Theme</span>
                  <button
                    type="button"
                    onClick={() => setUITheme(uiTheme === 'modern' ? 'classic' : 'modern')}
                    className="text-xs font-semibold text-blue-600"
                  >
                    {uiTheme === 'modern' ? 'Switch to Classic' : 'Switch to Modern'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    logout();
                  }}
                  className="block w-full text-left px-4 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 border-t border-slate-100"
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <AIAssistantDrawer isOpen={isAIDrawerOpen} onClose={() => setIsAIDrawerOpen(false)} />
      <GlobalSearchModal isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
    </header>
  );
}
