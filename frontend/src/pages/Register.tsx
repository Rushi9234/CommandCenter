import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuth } from '../hooks/useAuth';
import { mapAuthError, MappedAuthError } from '../utils/authErrorMapper';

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
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-indigo-50 via-white to-blue-50 p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="w-full max-w-md pro-card p-8 shadow-xl text-center"
        >
          <div className="w-16 h-16 bg-gradient-to-br from-indigo-600 to-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg">
            <span className="text-white font-bold text-2xl">CC</span>
          </div>
          <h1 className="text-2xl font-bold text-gray-900 mb-3">Check Your Email</h1>
          <p className="text-gray-600 mb-6 text-sm">
            We sent a 6-digit OTP code and a verification link to <strong className="text-gray-900">{formData.email}</strong>.
          </p>

          <div className="space-y-3">
            <button
              onClick={() => navigate(`/verify-otp?email=${encodeURIComponent(formData.email)}`)}
              className="btn-primary w-full"
            >
              Enter 6-Digit Code
            </button>
            <p className="text-xs text-gray-500">
              Or click the <strong>&quot;Verify Account&quot;</strong> link inside your email inbox.
            </p>
          </div>

          <div className="mt-6 pt-6 border-t border-gray-100">
            <Link to="/login" className="text-sm text-indigo-600 hover:text-indigo-700 font-medium">
              Back to Sign In
            </Link>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F4F6FA] p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200/80 rounded-2xl shadow-xl overflow-hidden"
      >
        {/* Left Midnight Navy Brand Panel */}
        <div className="hidden lg:flex lg:col-span-6 bg-[#0D1628] text-white p-7 flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 bg-gradient-to-br from-indigo-600 to-blue-600 rounded-xl flex items-center justify-center shadow-md">
                <span className="text-white font-bold text-sm">CC</span>
              </div>
              <div className="text-sm font-bold text-white">CommandCenter</div>
            </div>

            <div className="pt-1">
              <h2 className="text-xl font-bold tracking-tight text-white">CommandCenter</h2>
              <p className="text-sm text-slate-300 mt-1">
                Join CommandCenter to boost your productivity
              </p>
            </div>

            <div className="rounded-xl overflow-hidden border border-white/10 bg-[#091120] shadow-lg mt-2">
              <img
                src="/login-hero.jpg"
                alt="CommandCenter workspace"
                className="w-full h-52 object-cover"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-white/10 text-xs text-slate-400">
            By creating an account, you agree to our Terms of Service
          </div>
        </div>

        {/* Right Compact Registration Form (fits 100vh without scrolling) */}
        <div className="lg:col-span-6 p-6 sm:p-8 flex flex-col justify-center">
          <div className="flex items-center gap-2.5 mb-4 lg:hidden">
            <div className="w-8 h-8 bg-gradient-to-br from-indigo-600 to-blue-600 rounded-lg flex items-center justify-center shadow-sm">
              <span className="text-white font-bold text-xs">CC</span>
            </div>
            <span className="text-base font-bold text-slate-900">CommandCenter</span>
          </div>

          <div className="mb-4">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Create Account</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Join CommandCenter to boost your productivity
            </p>
          </div>

          {mappedError && (
            <motion.div
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              className="alert alert-error mb-4 text-xs sm:text-sm flex flex-col gap-1.5"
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

          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  className="input-field py-2 text-sm"
                  placeholder="John Doe"
                  required
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Username
                </label>
                <input
                  type="text"
                  value={formData.username}
                  onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                  className="input-field py-2 text-sm"
                  placeholder="johndoe"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Email Address
              </label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="input-field py-2 text-sm"
                placeholder="you@company.com"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Password
              </label>
              <input
                type="password"
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                className="input-field py-2 text-sm"
                placeholder="Minimum 6 characters"
                required
                minLength={6}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full mt-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="spinner w-4 h-4"></span>
                  Creating account...
                </span>
              ) : (
                'Create Account'
              )}
            </button>
          </form>

          <div className="mt-4 text-center">
            <p className="text-sm text-gray-600">
              Already have an account?{' '}
              <Link
                to="/login"
                className="text-blue-600 hover:text-blue-700 font-medium transition-colors"
              >
                Sign in
              </Link>
            </p>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
