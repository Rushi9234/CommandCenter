import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuth } from '../hooks/useAuth';
import { mapAuthError, MappedAuthError } from '../utils/authErrorMapper';
import { Button, Card } from '../components/common/DesignSystem';

export default function Register() {
  const [formData, setFormData] = useState({
    email: '',
    username: '',
    fullName: '',
    password: '',
  });
  const [mappedError, setMappedError] = useState<MappedAuthError | null>(null);
  const [loading, setLoading] = useState(false);
  const [pendingVerification, setPendingVerification] = useState(false);
  const { register } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMappedError(null);
    setLoading(true);

    try {
      const result = await register(formData);
      if (result.is_verified) {
        navigate('/pulse');
      } else {
        setPendingVerification(true);
      }
    } catch (err: any) {
      setMappedError(mapAuthError(err, 'Registration failed. Please check your information and try again.'));
    } finally {
      setLoading(false);
    }
  };

  if (pendingVerification) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--canvas-bg)] p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          className="w-full max-w-md"
        >
          <Card variant="raised" padding="lg" className="text-center">
            <img src="/logo-512.png" alt="CommandCenter logo" className="w-16 h-16 object-contain mx-auto mb-4" />
            <h1 className="text-[28px] font-semibold text-slate-900 mb-3 tracking-tight">Check Your Email</h1>
            <p className="text-sm font-normal text-slate-600 mb-6">
              Verification code and link sent to <strong className="font-semibold text-slate-900">{formData.email}</strong>.
            </p>

            <div className="space-y-3">
              <Button
                type="button"
                variant="primary"
                onClick={() => navigate(`/verify-otp?email=${encodeURIComponent(formData.email)}`)}
                className="w-full"
              >
                Enter 6-Digit Code
              </Button>
              <p className="text-xs font-normal text-slate-500">
                Or open the <strong className="font-semibold">&quot;Verify Account&quot;</strong> link in your inbox.
              </p>
            </div>

            <div className="mt-6">
              <Link to="/login" className="text-sm text-blue-600 hover:text-blue-700 font-semibold">
                Back to Sign In
              </Link>
            </div>
          </Card>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--canvas-bg)]">
      {/* Brand Showcase Panel */}
      <div className="hidden lg:flex lg:w-5/12 bg-[var(--frame-bg)] text-[var(--frame-text)] p-12 flex-col justify-between border-r border-[var(--frame-border)]">
        <Link to="/" className="flex items-center gap-3 w-fit hover:opacity-85 transition-opacity">
          <img src="/logo-512.png" alt="CommandCenter logo" className="w-8 h-8 object-contain shrink-0" />
          <div>
            <div className="font-semibold tracking-tight text-[20px] leading-tight">CommandCenter</div>
            <div className="text-xs font-normal text-[var(--frame-muted)]">Cohort &amp; Execution OS</div>
          </div>
        </Link>

        <div className="space-y-4 max-w-md">
          <span className="cc-pill cc-pill-blue">Get Started</span>
          <h2 className="text-[28px] font-semibold tracking-tight leading-snug">
            Launch your team workspace in under a minute.
          </h2>
          <p className="text-sm font-normal text-[var(--frame-muted)] leading-relaxed">
            Organize cohorts, project boards, goals, and SOS support in one place.
          </p>
        </div>

        <div className="text-xs font-normal text-[var(--frame-muted)]">
          Protected with email verification &amp; encrypted JWT sessions
        </div>
      </div>

      {/* Registration Form Canvas */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-8">
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          className="w-full max-w-md"
        >
          <div className="text-center mb-6">
            <Link to="/" className="lg:hidden inline-block">
              <img src="/logo-512.png" alt="CommandCenter logo" className="w-16 h-16 object-contain mx-auto mb-3" />
            </Link>
            <h1 className="text-[28px] font-semibold text-slate-900 tracking-tight">Create Account</h1>
            <p className="text-sm font-normal text-slate-500 mt-1">Join CommandCenter to boost your productivity</p>
          </div>

          <Card variant="raised" padding="lg">
            {mappedError && (
              <motion.div
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                role="alert"
                className="alert alert-error mb-6 flex flex-col gap-2"
              >
                <span>{mappedError.message}</span>
                {mappedError.isDuplicateEmail && (
                  <div className="flex items-center gap-3 mt-1 text-xs">
                    <Link to="/login" className="font-semibold text-blue-700 underline hover:text-blue-900">
                      Sign In &rarr;
                    </Link>
                    <Link to="/forgot-password" className="font-semibold text-blue-700 underline hover:text-blue-900">
                      Forgot Password? &rarr;
                    </Link>
                  </div>
                )}
              </motion.div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="register-fullname" className="block text-sm font-semibold text-slate-800 mb-2">
                  Full Name
                </label>
                <input
                  id="register-fullname"
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  className="input-field"
                  placeholder="John Doe"
                  required
                  autoFocus
                />
              </div>

              <div>
                <label htmlFor="register-username" className="block text-sm font-semibold text-slate-800 mb-2">
                  Username
                </label>
                <input
                  id="register-username"
                  type="text"
                  value={formData.username}
                  onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                  className="input-field"
                  placeholder="johndoe"
                  required
                />
              </div>

              <div>
                <label htmlFor="register-email" className="block text-sm font-semibold text-slate-800 mb-2">
                  Email Address
                </label>
                <input
                  id="register-email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="input-field"
                  placeholder="you@company.com"
                  required
                />
              </div>

              <div>
                <label htmlFor="register-password" className="block text-sm font-semibold text-slate-800 mb-2">
                  Password
                </label>
                <input
                  id="register-password"
                  type="password"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className="input-field"
                  placeholder="Minimum 6 characters"
                  required
                  minLength={6}
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                disabled={loading}
                className="w-full mt-4"
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <span className="spinner w-4 h-4"></span>
                    Creating account...
                  </span>
                ) : (
                  'Create Account'
                )}
              </Button>
            </form>

            <div className="mt-6 text-center">
              <p className="text-sm font-normal text-slate-600">
                Already have an account?{' '}
                <Link
                  to="/login"
                  className="text-blue-600 hover:text-blue-700 font-semibold transition-colors"
                >
                  Sign in
                </Link>
              </p>
            </div>
          </Card>

          <p className="text-center text-xs font-normal text-slate-500 mt-4">
            By creating an account, you agree to our Terms of Service
          </p>
        </motion.div>
      </div>
    </div>
  );
}
