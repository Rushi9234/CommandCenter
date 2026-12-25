import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import * as api from '../services/api';
import { mapAuthError, MappedAuthError } from '../utils/authErrorMapper';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [mode, setMode] = useState<'link' | 'otp'>('link');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [mappedError, setMappedError] = useState<MappedAuthError | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMappedError(null);
    setLoading(true);
    try {
      await api.forgotPassword(email, mode);
      setSubmitted(true);
    } catch (err: any) {
      setMappedError(mapAuthError(err, "We couldn't connect right now. Please try again shortly."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--canvas-bg)] p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md cc-card-clean p-8"
      >
        <div className="w-16 h-16 rounded-2xl bg-[#F2EEFC] border border-[#C1B7E6]/80 p-2 mx-auto mb-4 flex items-center justify-center">
          <img src="/illustrations/profile-settings.svg" alt="Password recovery" className="w-full h-full object-contain" />
        </div>
        <h1 className="text-2xl font-semibold text-[#3B3552] mb-2 text-center tracking-tight">Reset your password</h1>
        <p className="text-[#5A5373] mb-6 text-center text-sm">
          Select your preferred recovery method and enter your email address.
        </p>

        {/* Method selector tabs */}
        <div className="cc-subtabs w-full mb-6">
          <button
            type="button"
            onClick={() => { setMode('link'); setSubmitted(false); }}
            className={`cc-subtab flex-1 justify-center ${
              mode === 'link' ? 'cc-subtab-active' : ''
            }`}
          >
            Email Reset Link
          </button>
          <button
            type="button"
            onClick={() => { setMode('otp'); setSubmitted(false); }}
            className={`cc-subtab flex-1 justify-center ${
              mode === 'otp' ? 'cc-subtab-active' : ''
            }`}
          >
            6-Digit OTP Code
          </button>
        </div>

        {submitted ? (
          <div className="text-center space-y-4">
            <p className="text-sm text-green-700 bg-green-50 p-4 rounded-xl border border-green-200">
              {mode === 'link'
                ? 'If that email is registered, a password reset link has been sent to your inbox.'
                : 'If that email is registered, a 6-digit password reset code has been sent to your inbox.'}
            </p>

            {mode === 'otp' && (
              <Link
                to={`/reset-password?email=${encodeURIComponent(email)}`}
                className="btn-primary w-full inline-block py-2.5 text-center text-sm font-semibold shadow-md"
              >
                Enter 6-digit OTP code &rarr;
              </Link>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {mappedError && <div className="alert alert-error text-sm">{mappedError.message}</div>}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Email Address</label>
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
            <button type="submit" disabled={loading} className="btn-primary w-full disabled:opacity-50">
              {loading ? 'Sending...' : mode === 'link' ? 'Send reset link' : 'Send 6-digit OTP code'}
            </button>
          </form>
        )}

        <div className="mt-6 text-center">
          <Link to="/login" className="text-sm text-blue-600 hover:text-blue-700 font-medium">
            Back to sign in
          </Link>
        </div>
      </motion.div>
    </div>
  );
}
