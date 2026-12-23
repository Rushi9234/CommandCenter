import { Link, useLocation } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useQuickOverview } from '../hooks/useQuickOverview';
import { useChatUnreadCount } from '../hooks/useChatUnreadCount';
import { useUITheme } from '../hooks/useUITheme';
import { usePerspective } from '../hooks/usePerspective';

interface NavItem {
  path: string;
  label: string;
  tourTarget?: string;
  isButton?: boolean;
  badge?: number;
  icon: React.ReactNode;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

interface SidebarProps {
  isOpenMobile?: boolean;
  isOpenDesktop?: boolean;
  onCloseMobile?: () => void;
  onToggleMobile?: () => void;
}

export default function Sidebar({ isOpenMobile, isOpenDesktop = true, onCloseMobile, onToggleMobile }: SidebarProps = {}) {
  const location = useLocation();
  const { user } = useAuth();
  const { uiTheme } = useUITheme();
  const { perspective, canSwitchPerspective, setPerspective } = usePerspective();
  const { onReopenGuide } = useQuickOverview();
  const [internalIsOpen, setInternalIsOpen] = useState(true);
  const chatUnreadCount = useChatUnreadCount();

  const isControlled = isOpenMobile !== undefined;
  const isMobileOpen = isControlled ? isOpenMobile : internalIsOpen;
  const isModern = uiTheme === 'modern';

  const handleCloseMobile = () => {
    if (onCloseMobile) onCloseMobile();
    setInternalIsOpen(false);
  };

  const handleToggleMobile = () => {
    if (onToggleMobile) onToggleMobile();
    else setInternalIsOpen(!internalIsOpen);
  };

  const navSections: NavSection[] = [
    {
      title: 'Core',
      items: [
        {
          path: '/overview',
          label: 'Overview',
          tourTarget: 'overview',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <rect x="3" y="3" width="7" height="9" rx="1.5" />
              <rect x="14" y="3" width="7" height="5" rx="1.5" />
              <rect x="14" y="12" width="7" height="9" rx="1.5" />
              <rect x="3" y="16" width="7" height="5" rx="1.5" />
            </svg>
          ),
        },
        {
          path: '/pulse',
          label: 'Work Activity',
          tourTarget: 'pulse',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
            </svg>
          ),
        },
        {
          path: '/teams',
          label: 'Teams',
          tourTarget: 'teams',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          ),
        },
        {
          path: '/projects',
          label: 'Projects',
          tourTarget: 'projects',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <path d="M9 3v18" />
              <path d="M15 3v18" />
            </svg>
          ),
        },
        {
          path: '/goals',
          label: 'Goals',
          tourTarget: 'goals',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="4" />
              <circle cx="12" cy="12" r="1" />
            </svg>
          ),
        },
      ],
    },
    {
      title: 'Operations',
      items: [
        {
          path: '/help',
          label: 'SOS Hub',
          tourTarget: 'sos-hub',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          ),
        },
        {
          path: '/chat',
          label: 'Chat',
          tourTarget: 'chat',
          badge: chatUnreadCount > 0 ? chatUnreadCount : undefined,
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
          ),
        },
        {
          path: '/leaderboard',
          label: 'Leaderboard',
          tourTarget: 'leaderboard',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
              <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
              <path d="M4 22h16" />
              <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
            </svg>
          ),
        },
        {
          path: '/analytics',
          label: 'Analytics',
          tourTarget: 'analytics',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <line x1="18" y1="20" x2="18" y2="10" />
              <line x1="12" y1="20" x2="12" y2="4" />
              <line x1="6" y1="20" x2="6" y2="14" />
            </svg>
          ),
        },
      ],
    },
    {
      title: 'Admin & Docs',
      items: [
        ...(user?.role === 'admin'
          ? [
              {
                path: '/admin/dashboard',
                label: 'Admin Dashboard',
                icon: (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  </svg>
                ),
              },
              {
                path: '/admin/tickets',
                label: 'Support Queue',
                icon: (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
                    <path d="M4 7h16M4 12h16M4 17h10" />
                  </svg>
                ),
              },
            ]
          : []),
        {
          path: '#how-to-use',
          label: 'How to Use',
          isButton: true,
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <circle cx="12" cy="12" r="10" />
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          ),
        },
        {
          path: '/help-center',
          label: 'Help Center',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
            </svg>
          ),
        },
        {
          path: '/my-feedback',
          label: 'My Reports',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
          ),
        },
        {
          path: '/profile',
          label: 'Settings',
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          ),
        },
      ],
    },
  ];

  const isActive = (path: string) => {
    if (path === '/analytics') return location.pathname.startsWith('/analytics');
    if (path === '/overview') return location.pathname === '/overview' || location.pathname.startsWith('/overview/');
    if (path === '/teams') {
      return (
        location.pathname === '/teams' ||
        location.pathname.startsWith('/teams/') ||
        location.pathname.startsWith('/classrooms/') ||
        location.pathname.startsWith('/classes/')
      );
    }
    return location.pathname === path;
  };

  return (
    <>
      {/* Standalone Sidebar Toggle Button for un-parented rendering */}
      {!isControlled && (
        <button
          onClick={handleToggleMobile}
          className="fixed top-3.5 left-4 z-50 lg:hidden bg-white border border-slate-200 rounded-lg p-2 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs text-slate-800"
          aria-label="Toggle sidebar"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
      )}

      {/* Backdrop for Mobile Drawer */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs z-40 lg:hidden transition-opacity duration-200"
          onClick={handleCloseMobile}
          aria-hidden="true"
          data-testid="sidebar-backdrop"
        />
      )}

      {/* Sidebar Drawer */}
      <aside
        className={`cc-sidebar-panel fixed left-0 top-0 bottom-0 h-screen transition-transform duration-300 ease-in-out z-50 w-72 lg:w-64 ${
          isMobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        } ${
          isOpenDesktop ? 'lg:translate-x-0' : 'lg:-translate-x-full lg:pointer-events-none lg:invisible'
        } lg:shadow-none overflow-hidden`}
        aria-label="Sidebar navigation"
      >
        <div className="h-full flex flex-col">
          {/* Brand Lockup */}
          <div className="h-14 px-4 flex items-center justify-between shrink-0 border-b border-[var(--frame-border)]">
            <Link to="/pulse" onClick={handleCloseMobile} className="flex items-center gap-2.5 min-w-0">
              <img src="/logo-512.png" alt="CommandCenter logo" className="w-8 h-8 object-contain shrink-0" />
              <span className="text-sm font-semibold tracking-tight text-[var(--frame-text)] truncate">CommandCenter</span>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border shrink-0 ${
                  isModern
                    ? 'bg-white/55 text-blue-700 border-white/75'
                    : 'bg-blue-50 text-blue-600 border-blue-200'
                }`}
              >
                COHORT
              </span>
            </Link>

            <button
              onClick={handleCloseMobile}
              className="lg:hidden text-[var(--frame-muted)] hover:text-[var(--frame-text)] p-1.5 rounded-lg hover:bg-[var(--frame-hover)] transition-colors"
              aria-label="Close sidebar"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Navigation Sections */}
          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
            {navSections.map((section, idx) => (
              <div key={idx}>
                <h3 className="px-3 mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--frame-muted)] opacity-85">
                  {section.title}
                </h3>
                <div className="space-y-0.5">
                  {section.items.map((item) => {
                    const active = isActive(item.path);

                    if (item.isButton) {
                      return (
                        <button
                          key={item.path}
                          onClick={() => {
                            if (item.path === '#how-to-use') onReopenGuide();
                            handleCloseMobile();
                          }}
                          className="cc-nav-item text-left"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            {item.icon}
                            <span className="truncate">{item.label}</span>
                          </span>
                        </button>
                      );
                    }

                    return (
                      <Link
                        key={item.path}
                        to={item.path}
                        data-tour-target={item.tourTarget}
                        onClick={handleCloseMobile}
                        className={`cc-nav-item ${active ? 'cc-nav-item-active' : ''}`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {item.icon}
                          <span className="truncate">{item.label}</span>
                        </span>
                        {!!item.badge && (
                          <span
                            aria-label={`${item.badge} unread`}
                            className={`min-w-[20px] h-[18px] px-1.5 flex items-center justify-center rounded-full text-[10.5px] font-semibold ${
                              isModern ? 'bg-indigo-600 text-white' : 'bg-blue-600 text-white'
                            }`}
                          >
                            {item.badge > 99 ? '99+' : item.badge}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* Footer: Authorized View Perspective + User Summary */}
          <div className="p-3 border-t border-[var(--frame-border)] space-y-2.5 shrink-0">
            <div
              className={`rounded-xl p-2.5 border ${
                isModern ? 'bg-white/45 border-white/65' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] mb-1.5">
                <span className="text-[var(--frame-muted)]">View Perspective</span>
                <span className="font-semibold text-blue-700 capitalize">{perspective}</span>
              </div>
              {canSwitchPerspective ? (
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => setPerspective('coordinator')}
                    className={`py-1 px-2 rounded-md text-[11px] font-medium transition-colors ${
                      perspective === 'coordinator'
                        ? 'bg-blue-600 text-white'
                        : 'text-[var(--frame-muted)] hover:text-[var(--frame-text)]'
                    }`}
                  >
                    Coordinator
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerspective('student')}
                    className={`py-1 px-2 rounded-md text-[11px] font-medium transition-colors ${
                      perspective === 'student'
                        ? 'bg-blue-600 text-white'
                        : 'text-[var(--frame-muted)] hover:text-[var(--frame-text)]'
                    }`}
                  >
                    Student
                  </button>
                </div>
              ) : (
                <div className="text-[10.5px] text-[var(--frame-muted)]">
                  Student / Member workspace active
                </div>
              )}
            </div>

            <div className="px-2 py-1 text-xs">
              <div className="font-semibold text-[var(--frame-text)] truncate">{user?.full_name}</div>
              <div className="text-[var(--frame-muted)] capitalize text-[11px]">{user?.role}</div>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
