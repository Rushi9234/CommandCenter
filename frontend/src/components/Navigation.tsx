import { useState, useRef, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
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

const MOBILE_ROUTE_META: Array<{ match: (p: string) => boolean; title: string; subtitle: string; isSecondary?: boolean }> = [
  { match: (p) => p === '/overview' || p.startsWith('/overview/'), title: 'Overview', subtitle: 'Workspace summary' },
  { match: (p) => p === '/pulse', title: 'Updates', subtitle: 'Daily check-ins & pulse' },
  { match: (p) => p === '/projects', title: 'Tasks Board', subtitle: 'Projects & Kanban' },
  { match: (p) => p === '/teams' || p.startsWith('/teams/') || p.startsWith('/classes/'), title: 'Teams', subtitle: 'Cohorts & members' },
  { match: (p) => p === '/help', title: 'Help Hub', subtitle: 'Quick team support' },
  { match: (p) => p === '/goals', title: 'Shared Goals', subtitle: 'Progress & milestones', isSecondary: true },
  { match: (p) => p === '/leaderboard', title: 'Highlights', subtitle: 'Team rankings', isSecondary: true },
  { match: (p) => p.startsWith('/analytics'), title: 'Cohort Insights', subtitle: 'Health & velocity', isSecondary: true },
  { match: (p) => p === '/chat', title: 'Messages', subtitle: 'Team conversations', isSecondary: true },
  { match: (p) => p === '/profile', title: 'Account', subtitle: 'Profile & theme', isSecondary: true },
  { match: (p) => p === '/help-center', title: 'Support Docs', subtitle: 'Guides & FAQ', isSecondary: true },
  { match: (p) => p === '/my-feedback', title: 'My Reports', subtitle: 'Submitted tickets', isSecondary: true },
  { match: (p) => p.startsWith('/admin/'), title: 'Admin Console', subtitle: 'Operations & queue', isSecondary: true },
];

export default function Navigation({
  onToggleMobileSidebar,
  isMobileSidebarOpen,
  onToggleDesktopSidebar,
  isDesktopSidebarOpen = true,
}: NavigationProps = {}) {
  const { user, logout } = useAuth();
  const { uiTheme, setUITheme } = useUITheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [isAIDrawerOpen, setIsAIDrawerOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeWorkspaceLabel, setActiveWorkspaceLabel] = useState<string>('Workspace');
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);

  const mobileMeta = MOBILE_ROUTE_META.find((r) => r.match(location.pathname)) || {
    title: 'Workspace',
    subtitle: 'CommandCenter',
    isSecondary: false,
  };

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
      <div className="px-3.5 sm:px-6 h-full flex items-center justify-between gap-2 sm:gap-3">
        {/* Left: Mobile Hamburger + Back Button (sub-pages) + Mobile Branding + Workspace Context Selector */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          {mobileMeta.isSecondary && (
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="lg:hidden w-9 h-9 rounded-full bg-[var(--well-bg)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--frame-text)] hover:bg-[var(--frame-hover)] shrink-0 transition-colors"
              aria-label="Go back"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
          )}

          {onToggleMobileSidebar && (
            <button
              onClick={onToggleMobileSidebar}
              className={`w-9 h-9 lg:hidden rounded-full flex items-center justify-center transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 shrink-0 ${
                isModern
                  ? 'bg-white/55 text-[var(--frame-text)] hover:bg-white/80 border border-white/75'
                  : 'bg-[var(--well-bg)] text-[var(--frame-text)] hover:bg-[var(--frame-hover)] border border-[var(--border-subtle)]'
              }`}
              aria-label="Toggle navigation menu"
              aria-expanded={isMobileSidebarOpen}
            >
              <svg className="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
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
            className={`items-center gap-1.5 sm:gap-2 min-w-0 ${isDesktopSidebarOpen ? 'flex lg:hidden' : 'flex'}`}
          >
            {!mobileMeta.isSecondary && (
              <img src="/logo-512.png" alt="CommandCenter logo" className="w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] sm:text-sm font-semibold tracking-tight text-[var(--frame-text)] truncate sm:hidden">
                  {mobileMeta.isSecondary ? mobileMeta.title : 'CommandCenter'}
                </span>
                <span className="hidden sm:inline text-sm font-semibold tracking-tight text-[var(--frame-text)]">
                  CommandCenter
                </span>
              </div>
              {mobileMeta.isSecondary && (
                <div className="text-[10px] leading-tight text-[var(--frame-muted)] truncate sm:hidden">
                  {mobileMeta.subtitle}
                </div>
              )}
            </div>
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

        {/* Right: Mobile Search + Dual-Theme Switch + AI Assistant + Notifications + Account */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Mobile Circular Search Trigger */}
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            aria-label="Search workspace"
            className={`md:hidden w-9 h-9 rounded-full flex items-center justify-center border transition-colors ${
              isModern
                ? 'bg-white/55 border-white/75 text-[var(--frame-text)] hover:bg-white/80'
                : 'bg-[var(--well-bg)] border-[var(--border-subtle)] text-[var(--frame-text)] hover:bg-[var(--frame-hover)]'
            }`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </button>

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
            className={`inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-8 px-0 sm:px-2.5 rounded-full sm:rounded-lg text-xs font-medium border transition-colors ${
              isModern
                ? 'bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-700'
                : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
            }`}
            title="Open AI Assistant"
            aria-label="Open AI Assistant"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-yellow-300 animate-pulse sm:inline hidden" />
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" className="sm:hidden">
              <path d="M12 2l2.2 6.6L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2L12 2z" />
            </svg>
            <span className="hidden sm:inline">AI Assistant</span>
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
              <>
                <div
                  onClick={() => setAccountMenuOpen(false)}
                  aria-hidden="true"
                  className="md:hidden fixed inset-0 bg-[#3B3552]/40 backdrop-blur-[2px] z-40"
                />
                <div className="max-md:fixed max-md:inset-x-3 max-md:bottom-20 max-md:top-auto max-md:mt-0 max-md:w-auto max-md:max-h-[78dvh] max-md:overflow-y-auto max-md:rounded-[26px] max-md:p-3 max-md:shadow-2xl max-md:z-[60] md:absolute md:right-0 md:mt-2 md:w-56 bg-[var(--card-bg)] rounded-xl shadow-elevated border border-[var(--border-subtle)] py-2 z-50 text-[var(--text-primary)]">
                <div className="px-3 pb-2 mb-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{user?.full_name}</div>
                    <div className="text-[11px] capitalize text-[var(--text-muted)]">{user?.role}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen(false)}
                    className="md:hidden w-8 h-8 rounded-full bg-[var(--well-bg)] flex items-center justify-center text-[var(--text-primary)]"
                    aria-label="Close account menu"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <path d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                </div>

                {/* Mobile Quick Jump to All Secondary Screens */}
                <div className="md:hidden grid grid-cols-2 gap-1.5 px-1 pb-2.5 mb-2 border-b border-[var(--border-subtle)]">
                  {[
                    { to: '/goals', label: 'Shared Goals' },
                    { to: '/leaderboard', label: 'Highlights' },
                    { to: '/analytics', label: 'Cohort Insights' },
                    { to: '/chat', label: 'Messages' },
                    { to: '/help-center', label: 'Help Center' },
                    { to: '/my-feedback', label: 'My Reports' },
                    ...(user?.role === 'admin'
                      ? [
                          { to: '/admin/dashboard', label: 'Admin' },
                          { to: '/admin/tickets', label: 'Support Queue' },
                        ]
                      : []),
                  ].map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setAccountMenuOpen(false)}
                      className="cc-mobile-soft-card px-3 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] truncate flex items-center justify-between"
                    >
                      <span className="truncate">{item.label}</span>
                      <span className="text-[var(--text-muted)] text-[11px]">→</span>
                    </Link>
                  ))}
                </div>

                {/* Mobile Workspace / Classroom Context Quick Switch */}
                {workspaces.length > 0 && (
                  <div className="sm:hidden px-1 pb-2.5 mb-2 border-b border-[var(--border-subtle)]">
                    <div className="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Switch Workspace
                    </div>
                    <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                      {workspaces.map((ws) => (
                        <button
                          key={ws.team_id}
                          type="button"
                          onClick={() => {
                            setActiveWorkspaceLabel(ws.team_name);
                            setAccountMenuOpen(false);
                            if (ws.team_type === 'classroom') {
                              navigate(`/overview/classes/${ws.team_id}`);
                            } else {
                              navigate(`/teams/${ws.team_id}`);
                            }
                          }}
                          className="shrink-0 rounded-full bg-[var(--well-bg)] border border-[var(--well-border)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span>{ws.team_name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <Link
                  to="/profile"
                  onClick={() => setAccountMenuOpen(false)}
                  className="block px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--well-bg)] rounded-lg mx-1"
                >
                  Settings & Profile
                </Link>
                <div className="md:hidden px-3.5 py-2 mx-1 flex items-center justify-between border-t border-[var(--border-subtle)] mt-1">
                  <span className="text-xs font-medium text-[var(--text-muted)]">Workspace Theme</span>
                  <button
                    type="button"
                    onClick={() => setUITheme(uiTheme === 'modern' ? 'classic' : 'modern')}
                    className="text-xs font-bold text-[var(--indigo)] px-2.5 py-1 rounded-full bg-[var(--indigo-soft)]"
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
                  className="block w-full text-left px-3.5 py-2.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg mt-1 border-t border-[var(--border-subtle)]"
                >
                  Sign out
                </button>
              </div>
              </>
            )}
          </div>
        </div>
      </div>

      <AIAssistantDrawer isOpen={isAIDrawerOpen} onClose={() => setIsAIDrawerOpen(false)} />
      <GlobalSearchModal isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
    </header>
  );
}
