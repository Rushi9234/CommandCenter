import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useState, useEffect, lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { ErrorBoundary } from './components/ErrorBoundary';
import Navigation from './components/Navigation';
import Sidebar from './components/Sidebar';
import SpotlightTour from './components/SpotlightTour';
import { useQuickOverview } from './hooks/useQuickOverview';
import GlobalAIAssistant from './components/GlobalAIAssistant';
import { ToastProvider } from './hooks/useToast';
import { ToastContainer } from './components/common/ToastContainer';
import { UIThemeProvider } from './hooks/useUITheme';
import { PerspectiveProvider } from './hooks/usePerspective';

// Lazy-loaded route pages for code-splitting (FE-01)
const Login = lazy(() => import('./pages/Login'));
const Landing = lazy(() => import('./pages/Landing'));
const Register = lazy(() => import('./pages/Register'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const VerifyOtp = lazy(() => import('./pages/VerifyOtp'));
const VerifyEmailChange = lazy(() => import('./pages/VerifyEmailChange'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const Pulse = lazy(() => import('./pages/Pulse'));
const Projects = lazy(() => import('./pages/Projects'));
const Teams = lazy(() => import('./pages/Teams'));
const Goals = lazy(() => import('./pages/Goals'));
const Grid = lazy(() => import('./pages/Grid'));
const SOSHub = lazy(() => import('./pages/SOSHub'));
const ExecutiveBrief = lazy(() => import('./pages/ExecutiveBrief'));
const Profile = lazy(() => import('./pages/Profile'));
const Chat = lazy(() => import('./pages/Chat'));
const Overview = lazy(() => import('./pages/Overview'));
const OAuthCallback = lazy(() => import('./pages/OAuthCallback'));
const HelpCenter = lazy(() => import('./pages/HelpCenter'));
const MyFeedback = lazy(() => import('./pages/MyFeedback'));
const SupportAdminQueue = lazy(() => import('./pages/SupportAdminQueue'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const Reports = lazy(() => import('./pages/Reports'));
const ReportDetail = lazy(() => import('./pages/ReportDetail'));

export function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-[50vh] w-full" role="status" aria-label="Loading page">
      <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}


export function ProtectedLayoutWithWalkthrough({ children }: { children: React.ReactNode }) {
  const { isOpen, onClose } = useQuickOverview();
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  // Close mobile sidebar on route changes
  useEffect(() => {
    setMobileSidebarOpen(false);
  }, [location.pathname]);

  // Close mobile sidebar on ESC key press
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileSidebarOpen) {
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileSidebarOpen]);

  const mobileNavItems = [
    { path: '/overview', label: 'Home' },
    { path: '/pulse', label: 'Updates' },
    { path: '/projects', label: 'Board' },
    { path: '/teams', label: 'Teams' },
    { path: '/help', label: 'Help' },
  ];

  const renderMobileNavIcon = (path: string, active: boolean) => {
    const stroke = active ? 2.2 : 1.9;
    switch (path) {
      case '/overview':
        return (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z" />
          </svg>
        );
      case '/pulse':
        return (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 12h-4l-3 7-6-14-3 7H2" />
          </svg>
        );
      case '/projects':
        return (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="5" height="16" rx="1.4" />
            <rect x="10" y="4" width="5" height="11" rx="1.4" />
            <rect x="17" y="4" width="4" height="14" rx="1.4" />
          </svg>
        );
      case '/teams':
        return (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        );
      default:
        return (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="3.5" />
            <path d="M4.9 4.9l4.3 4.3M14.8 14.8l4.3 4.3M19.1 4.9l-4.3 4.3M9.2 14.8l-4.3 4.3" />
          </svg>
        );
    }
  };

  return (
    <div className="cc-frame cc-shell-root min-h-screen flex flex-col lg:flex-row">
      <SpotlightTour isOpen={isOpen} onClose={onClose} />
      <Sidebar
        isOpenMobile={mobileSidebarOpen}
        isOpenDesktop={desktopSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onToggleMobile={() => setMobileSidebarOpen((prev) => !prev)}
      />
      <div
        className={`flex-1 flex flex-col min-w-0 transition-[margin] duration-300 ease-in-out ${
          desktopSidebarOpen ? 'lg:ml-64' : 'lg:ml-0'
        } h-screen overflow-hidden`}
      >
        <Navigation
          onToggleMobileSidebar={() => setMobileSidebarOpen((prev) => !prev)}
          isMobileSidebarOpen={mobileSidebarOpen}
          onToggleDesktopSidebar={() => setDesktopSidebarOpen((prev) => !prev)}
          isDesktopSidebarOpen={desktopSidebarOpen}
        />
        <main className="cc-main-canvas flex-1 overflow-auto pb-24 lg:pb-0">
          <Suspense fallback={<PageLoader />}>
            {children}
          </Suspense>
        </main>
        <nav
          className="lg:hidden fixed bottom-0 left-0 right-0 h-[68px] safe-bottom bg-white dark:bg-[#1E1A2D] border-t border-[var(--border-subtle)] flex items-center justify-around px-2 z-40 shadow-[0_-4px_20px_rgba(59,53,82,0.10)]"
          style={{ backgroundColor: 'var(--card-bg)' }}
          aria-label="Mobile bottom navigation"
        >
          {mobileNavItems.map((item) => {
            const active =
              location.pathname === item.path ||
              (item.path === '/overview' && location.pathname.startsWith('/overview')) ||
              (item.path === '/teams' && (location.pathname.startsWith('/teams') || location.pathname.startsWith('/classes')));
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => navigate(item.path)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex-1 h-[52px] flex flex-col items-center justify-center gap-0.5 px-1.5 rounded-2xl text-[10.5px] transition-all cursor-pointer ${
                  active
                    ? 'bg-[var(--indigo-soft)] text-[var(--indigo)] font-bold shadow-xs'
                    : 'text-[var(--text-muted)] font-semibold hover:text-[var(--text-primary)]'
                }`}
              >
                {renderMobileNavIcon(item.path, active)}
                <span className="leading-none">{item.label}</span>
              </button>
            );
          })}
        </nav>
        <GlobalAIAssistant />
      </div>
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isInitializing } = useAuth();
  if (isInitializing) return null;
  return isAuthenticated ? (
    <ProtectedLayoutWithWalkthrough>{children}</ProtectedLayoutWithWalkthrough>
  ) : (
    <Navigate to="/login" />
  );
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isInitializing, user } = useAuth();
  if (isInitializing) return null;
  if (!isAuthenticated) return <Navigate to="/login" />;
  if (user?.role !== 'admin') return <Navigate to="/pulse" replace />;
  return <ProtectedLayoutWithWalkthrough>{children}</ProtectedLayoutWithWalkthrough>;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isInitializing } = useAuth();
  if (isInitializing) return null;
  return isAuthenticated ? <Navigate to="/pulse" /> : <>{children}</>;
}

function HomeRoute() {
  const { isAuthenticated, isInitializing } = useAuth();
  if (isInitializing) return <PageLoader />;
  return isAuthenticated ? <Navigate to="/pulse" replace /> : <Landing />;
}

function AppRoutes() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/login" element={<PublicOnlyRoute><Login /></PublicOnlyRoute>} />
      <Route path="/register" element={<PublicOnlyRoute><Register /></PublicOnlyRoute>} />
      <Route path="/oauth/callback/:provider" element={<OAuthCallback />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/verify-otp" element={<PublicOnlyRoute><VerifyOtp /></PublicOnlyRoute>} />
      <Route path="/verify-email-change" element={<VerifyEmailChange />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/privacy" element={<PrivacyPolicy />} />
      <Route path="/terms" element={<TermsOfService />} />

      <Route
        path="/pulse"
        element={
          <ProtectedRoute>
            <Pulse />
          </ProtectedRoute>
        }
      />

      <Route
        path="/tasks"
        element={
          <ProtectedRoute>
            <Pulse />
          </ProtectedRoute>
        }
      />

      <Route
        path="/daily-log"
        element={
          <ProtectedRoute>
            <Pulse />
          </ProtectedRoute>
        }
      />

      <Route
        path="/work-activity"
        element={
          <ProtectedRoute>
            <Pulse />
          </ProtectedRoute>
        }
      />

      <Route
        path="/overview"
        element={
          <ProtectedRoute>
            <Overview />
          </ProtectedRoute>
        }
      />
      <Route
        path="/overview/classes/:classId"
        element={
          <ProtectedRoute>
            <Overview />
          </ProtectedRoute>
        }
      />
      <Route
        path="/overview/classes/:classId/teams/:teamId"
        element={
          <ProtectedRoute>
            <Overview />
          </ProtectedRoute>
        }
      />
      <Route
        path="/overview/classes/:classId/teams/:teamId/members/:memberId"
        element={
          <ProtectedRoute>
            <Overview />
          </ProtectedRoute>
        }
      />

      <Route path="/classes" element={<Navigate to="/analytics" replace />} />
      <Route
        path="/classes/:classId"
        element={
          <ProtectedRoute>
            <Overview />
          </ProtectedRoute>
        }
      />
      <Route
        path="/classes/:classId/teams/:teamId"
        element={
          <ProtectedRoute>
            <Overview />
          </ProtectedRoute>
        }
      />
      <Route
        path="/classes/:classId/teams/:teamId/members/:memberId"
        element={
          <ProtectedRoute>
            <Overview />
          </ProtectedRoute>
        }
      />

      <Route
        path="/projects"
        element={
          <ProtectedRoute>
            <Projects />
          </ProtectedRoute>
        }
      />

      <Route
        path="/teams"
        element={
          <ProtectedRoute>
            <Teams />
          </ProtectedRoute>
        }
      />

      <Route
        path="/teams/:teamId"
        element={
          <ProtectedRoute>
            <Teams />
          </ProtectedRoute>
        }
      />

      <Route
        path="/teams/:teamId/members/:memberId"
        element={
          <ProtectedRoute>
            <Teams />
          </ProtectedRoute>
        }
      />

      <Route
        path="/classrooms/:teamId"
        element={
          <ProtectedRoute>
            <Teams />
          </ProtectedRoute>
        }
      />

      <Route
        path="/classrooms/:classId/teams/:teamId"
        element={
          <ProtectedRoute>
            <Teams />
          </ProtectedRoute>
        }
      />

      <Route
        path="/classrooms/:classId/teams/:teamId/members/:memberId"
        element={
          <ProtectedRoute>
            <Teams />
          </ProtectedRoute>
        }
      />

      <Route
        path="/goals"
        element={
          <ProtectedRoute>
            <Goals />
          </ProtectedRoute>
        }
      />

      <Route
        path="/leaderboard"
        element={
          <ProtectedRoute>
            <Grid />
          </ProtectedRoute>
        }
      />

      <Route
        path="/help"
        element={
          <ProtectedRoute>
            <SOSHub />
          </ProtectedRoute>
        }
      />

      <Route
        path="/sos"
        element={<Navigate to="/help" replace />}
      />

      <Route
        path="/help-center"
        element={
          <ProtectedRoute>
            <HelpCenter />
          </ProtectedRoute>
        }
      />

      <Route
        path="/my-feedback"
        element={
          <ProtectedRoute>
            <MyFeedback />
          </ProtectedRoute>
        }
      />

      <Route
        path="/admin/tickets"
        element={
          <AdminRoute>
            <SupportAdminQueue />
          </AdminRoute>
        }
      />

      <Route
        path="/admin/dashboard"
        element={
          <AdminRoute>
            <AdminDashboard />
          </AdminRoute>
        }
      />

      <Route
        path="/analytics"
        element={
          <ProtectedRoute>
            <ExecutiveBrief />
          </ProtectedRoute>
        }
      />

      <Route
        path="/analytics/classes/:classId"
        element={
          <ProtectedRoute>
            <ExecutiveBrief />
          </ProtectedRoute>
        }
      />

      <Route
        path="/analytics/classes/:classId/teams/:teamId"
        element={
          <ProtectedRoute>
            <ExecutiveBrief />
          </ProtectedRoute>
        }
      />

      <Route
        path="/analytics/classes/:classId/teams/:teamId/members/:memberId"
        element={
          <ProtectedRoute>
            <ExecutiveBrief />
          </ProtectedRoute>
        }
      />

      <Route
        path="/analytics/teams/:teamId"
        element={
          <ProtectedRoute>
            <ExecutiveBrief />
          </ProtectedRoute>
        }
      />

      <Route
        path="/analytics/teams/:teamId/members/:memberId"
        element={
          <ProtectedRoute>
            <ExecutiveBrief />
          </ProtectedRoute>
        }
      />

      <Route
        path="/analytics/members/:memberId"
        element={
          <ProtectedRoute>
            <ExecutiveBrief />
          </ProtectedRoute>
        }
      />

      <Route
        path="/reports"
        element={
          <ProtectedRoute>
            <Reports />
          </ProtectedRoute>
        }
      />

      <Route
        path="/reports/:reportId"
        element={
          <ProtectedRoute>
            <ReportDetail />
          </ProtectedRoute>
        }
      />

      <Route
        path="/profile"
        element={
          <ProtectedRoute>
            <Profile />
          </ProtectedRoute>
        }
      />

      <Route
        path="/chat"
        element={
          <ProtectedRoute>
            <Chat />
          </ProtectedRoute>
        }
      />

      <Route path="/landing" element={<Landing />} />
      <Route path="/" element={<HomeRoute />} />
    </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <UIThemeProvider>
            <PerspectiveProvider>
              <ToastProvider>
                <ToastContainer />
                <AppRoutes />
              </ToastProvider>
            </PerspectiveProvider>
          </UIThemeProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}