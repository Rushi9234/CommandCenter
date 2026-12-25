import { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuth } from '../hooks/useAuth';
import { mapAuthError, MappedAuthError } from '../utils/authErrorMapper';

export default function Login() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mappedError, setMappedError] = useState<MappedAuthError | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { login, completeMfaLogin, loginWithOAuth } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    const reason = searchParams.get('reason');
    const passwordReset = searchParams.get('password_reset');
    const emailChanged = searchParams.get('email_changed');
    const oauthStatus = searchParams.get('oauth');

    // Securely read and immediately remove #mfa_challenge from the URL (OAuth GET callback)
    const hash = window.location.hash || '';
    const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
    const hashChallenge = hashParams.get('mfa_challenge');
    if (hashChallenge) {
      window.history.replaceState(null, '', window.location.pathname);
      setMfaChallengeToken(hashChallenge);
      setInfoMessage('Enter your 6-digit authenticator code or a recovery code to finish signing in.');
      return;
    }

    // Support OAuth POST callback handing off challenge token via in-memory router state
    const navState = location.state as { mfaChallengeToken?: string } | null;
    if (navState?.mfaChallengeToken) {
      setMfaChallengeToken(navState.mfaChallengeToken);
      setInfoMessage('Enter your 6-digit authenticator code or a recovery code to finish signing in.');
      navigate(location.pathname, { replace: true, state: null });
      return;
    }

    if (reason === 'session_expired') {
      setInfoMessage('Your session has expired or your credentials were updated. Please sign in again.');
    } else if (passwordReset === 'success') {
      setSuccessMessage('Your password has been changed successfully. Please sign in using your new password.');
    } else if (emailChanged === 'success') {
      setSuccessMessage('Your email address has been updated. Please sign in with your new email.');
    } else if (oauthStatus === 'failed') {
      setMappedError({ message: "Google sign-in couldn't be completed. Please try again." });
    }
  }, [searchParams, location.pathname, location.state, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMappedError(null);
    setInfoMessage(null);
    setLoading(true);

    try {
      const result = await login(email, password);
      if (result?.mfaRequired) {
        setMfaChallengeToken(result.mfaChallengeToken);
        setMfaCode('');
        setPassword('');
        setInfoMessage('Enter your 6-digit authenticator code or a recovery code to finish signing in.');
        return;
      }
      navigate('/pulse');
    } catch (err: any) {
      setMappedError(mapAuthError(err, 'Invalid email or password. Please check your credentials and try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallengeToken || !mfaCode.trim()) return;
    setMappedError(null);
    setLoading(true);
    try {
      await completeMfaLogin(mfaChallengeToken, mfaCode.trim());
      setMfaChallengeToken(null);
      setMfaCode('');
      navigate('/pulse');
    } catch (err: any) {
      setMappedError(mapAuthError(err, 'Invalid verification or recovery code. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleOAuthLogin = async (provider: 'google' | 'microsoft') => {
    setMappedError(null);
    try {
      await loginWithOAuth(provider);
    } catch (err: any) {
      setMappedError(mapAuthError(err, "Google sign-in couldn't be completed. Please try again."));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F4F6FA] p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200/80 rounded-2xl shadow-xl overflow-hidden"
      >
        {/* Left Midnight Navy Brand & Illustration Panel (Figma 07 — Auth) */}
        <div className="hidden lg:flex lg:col-span-6 bg-[#0D1628] text-white p-8 flex-col justify-between relative overflow-hidden">
          <div className="space-y-4 relative z-10">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-xl flex items-center justify-center shadow-md">
                <span className="text-white font-bold text-sm">CC</span>
              </div>
              <div>
                <div className="text-sm font-bold text-white leading-tight">CommandCenter</div>
                <div className="text-[10px] font-semibold tracking-widest uppercase text-slate-400">
                  Proof-First Execution
                </div>
              </div>
            </div>

            <div className="pt-2">
              <h2 className="text-2xl font-bold tracking-tight text-white leading-snug">
                CommandCenter
              </h2>
              <p className="text-sm text-slate-300 mt-2 leading-relaxed">
                Sign in to continue to CommandCenter.
              </p>
            </div>

            <div className="rounded-xl overflow-hidden border border-white/10 bg-[#091120] shadow-lg mt-2">
              <img
                src="/login-hero.jpg"
                alt="CommandCenter workspace"
                className="w-full h-56 object-cover"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-6 border-t border-white/10 text-xs text-slate-400 relative z-10">
            <span>Secure authentication powered by JWT</span>
          </div>
        </div>

        {/* Right Sign-In Form Panel */}
        <div className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-center">
          <div className="flex items-center gap-2.5 mb-6 lg:hidden">
            <div className="w-9 h-9 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-xl flex items-center justify-center shadow-sm">
              <span className="text-white font-bold text-sm">CC</span>
            </div>
            <span className="text-base font-bold text-slate-900">CommandCenter</span>
          </div>

          <div className="mb-6">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Welcome Back</h1>
            <p className="text-sm text-slate-500 mt-1">Sign in to continue to CommandCenter</p>
          </div>

          {successMessage && (
            <motion.div
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              className="alert alert-success mb-5 text-sm bg-green-50 border border-green-200 text-green-800 p-3 rounded-xl"
            >
              {successMessage}
            </motion.div>
          )}

          {infoMessage && (
            <motion.div
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              className="alert alert-info mb-5 text-sm bg-blue-50 border border-blue-200 text-blue-800 p-3 rounded-xl"
            >
              {infoMessage}
            </motion.div>
          )}

          {mappedError && (
            <motion.div
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              className="alert alert-error mb-5 text-sm flex flex-col gap-2"
            >
              <span>{mappedError.message}</span>
              {mappedError.isUnverified && (
                <Link
                  to={`/verify-otp?email=${encodeURIComponent(email)}`}
                  className="text-xs font-semibold text-blue-700 underline hover:text-blue-900 mt-1 inline-block"
                >
                  Verify Email Now &rarr;
                </Link>
              )}
            </motion.div>
          )}

          {mfaChallengeToken ? (
            <form onSubmit={handleMfaSubmit} className="space-y-4" data-testid="mfa-challenge-form">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  Authenticator or Recovery Code
                </label>
                <input
                  type="text"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className="input-field font-mono tracking-wider text-center"
                  placeholder="123456 or recovery code"
                  autoComplete="one-time-code"
                  maxLength={32}
                  required
                  autoFocus
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary w-full disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? 'Verifying...' : 'Verify & Sign In'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setMfaChallengeToken(null);
                  setMfaCode('');
                  setMappedError(null);
                  setInfoMessage(null);
                }}
                className="w-full text-sm text-gray-600 hover:text-gray-900 font-medium py-1"
              >
                Cancel and return to sign in
              </button>
            </form>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input-field"
                placeholder="you@company.com"
                required
                autoFocus
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-sm font-medium text-gray-700">
                  Password
                </label>
                <Link to="/forgot-password" className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                  Forgot password?
                </Link>
              </div>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-field"
                placeholder="Enter your password"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="spinner w-4 h-4"></span>
                  Signing in...
                </span>
              ) : (
                'Sign In'
              )}
            </button>
          </form>
          )}

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-gray-200"></div>
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-2 bg-white text-gray-500">Or continue with</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleOAuthLogin('google')}
              className="flex items-center justify-center gap-2 px-4 py-2.5 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors shadow-sm"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
              </svg>
              Google
            </button>
            <button
              type="button"
              onClick={() => handleOAuthLogin('microsoft')}
              className="flex items-center justify-center gap-2 px-4 py-2.5 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors shadow-sm"
            >
              <svg className="w-4 h-4" viewBox="0 0 23 23">
                <path fill="#f35325" d="M1 1h10v10H1z" />
                <path fill="#81bc06" d="M12 1h10v10H12z" />
                <path fill="#05a6f0" d="M1 12h10v10H1z" />
                <path fill="#ffba08" d="M12 12h10v10H12z" />
              </svg>
              Microsoft
            </button>
          </div>

          <div className="mt-6 text-center">
            <p className="text-sm text-gray-600">
              Don't have an account?{' '}
              <Link
                to="/register"
                className="text-blue-600 hover:text-blue-700 font-medium transition-colors"
              >
                Create account
              </Link>
            </p>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
