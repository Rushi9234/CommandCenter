import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import * as api from '../services/api';
import { mapAuthError, MappedAuthError } from '../utils/authErrorMapper';

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const tokenParam = searchParams.get('token');

  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [mappedError, setMappedError] = useState<MappedAuthError | null>(null);

  const emailParam = searchParams.get('email') || undefined;

  const effectiveToken = tokenParam || resetCode.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveToken) {
      setMappedError({ message: 'Please provide a valid verification token or 6-digit code.' });
      return;
    }
    setMappedError(null);
    setLoading(true);
    try {
      await api.resetPassword(effectiveToken, newPassword, emailParam);
      setSuccess(true);
    } catch (err: any) {
      setMappedError(mapAuthError(err, "We couldn't reset your password. Please try again or request a new reset link."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--canvas-bg)] p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md cc-card-clean p-8 text-center"
      >
        <div className="w-16 h-16 rounded-2xl bg-[#F2EEFC] border border-[#C1B7E6]/80 p-2 mx-auto mb-4 flex items-center justify-center">
          <img src="/illustrations/profile-settings.svg" alt="Password reset" className="w-full h-full object-contain" />
        </div>
        {success ? (
          <>
            <h1 className="text-2xl font-semibold text-[#3B3552] mb-3">Password reset</h1>
            <p className="text-[#5A5373] mb-6 text-sm">Your password has been changed successfully. Please sign in using your new password.</p>
            <Link to="/login?password_reset=success" className="btn-primary rounded-full inline-block px-6 py-2.5">
              Go to sign in
            </Link>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-[#3B3552] mb-2">Set a new password</h1>
            <p className="text-sm text-[#5A5373] mb-4">
              {tokenParam
                ? 'Enter your new password below to reset your account credentials.'
                : 'Enter your 6-digit OTP recovery code and choose a new password.'}
            </p>
            <form onSubmit={handleSubmit} className="space-y-4 text-left mt-4">
              {mappedError && (
                <div className="alert alert-error text-sm flex flex-col gap-2">
                  <span>{mappedError.message}</span>
                  <Link to="/forgot-password" className="text-xs font-semibold text-blue-700 underline hover:text-blue-900 mt-1 inline-block">
                    Request a new reset link &rarr;
                  </Link>
                </div>
              )}

              {!tokenParam && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">6-Digit Recovery Code</label>
                  <input
                    type="text"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="input-field tracking-widest text-center text-lg font-mono"
                    placeholder="123456"
                    maxLength={6}
                    required
                    autoFocus
                  />
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">New password</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="input-field"
                  placeholder="Minimum 8 characters"
                  minLength={8}
                  required
                  autoFocus={Boolean(tokenParam)}
                />
              </div>
              <button type="submit" disabled={loading} className="btn-primary w-full disabled:opacity-50">
                {loading ? 'Resetting...' : 'Reset password'}
              </button>
            </form>
            <div className="mt-6 text-center">
              <Link to="/forgot-password" className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                Back to password recovery
              </Link>
            </div>
          </>
        )}
      </motion.div>
    </div>
  );
}
