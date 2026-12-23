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
    { path: '/overview', label: 'Overview' },
    { path: '/teams', label: 'Teams' },
    { path: '/projects', label: 'Projects' },
    { path: '/help', label: 'SOS' },
    { path: '/profile', label: 'Settings' },
  ];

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
          className="lg:hidden fixed bottom-0 left-0 right-0 h-16 bg-white border-t border-slate-200 flex items-center justify-around px-1 z-40"
          aria-label="Mobile bottom navigation"
        >
          {mobileNavItems.map((item) => {
            const active =
              location.pathname === item.path ||
              (item.path === '/overview' && location.pathname.startsWith('/overview')) ||
              (item.path === '/teams' && location.pathname.startsWith('/teams'));
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => navigate(item.path)}
                className={`flex-1 min-h-[44px] flex flex-col items-center justify-center px-1.5 py-2 rounded-lg text-[11px] font-medium transition-colors ${
                  active ? 'text-blue-600 font-semibold' : 'text-slate-500'
                }`}
              >
                {item.label}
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
        <UIThemeProvider>
          <AuthProvider>
            <PerspectiveProvider>
              <ToastProvider>
                <ToastContainer />
                <AppRoutes />
              </ToastProvider>
            </PerspectiveProvider>
          </AuthProvider>
        </UIThemeProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}