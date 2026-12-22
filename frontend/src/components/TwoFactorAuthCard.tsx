import { useEffect, useState } from 'react';
import * as api from '../services/api';

export default function TwoFactorAuthCard() {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      const fn = (api as any).get2FAStatus;
      if (typeof fn !== 'function') {
        setLoading(false);
        return;
      }
      fn()
        .then((res: any) => setEnabled(Boolean(res?.data?.data?.enabled)))
        .catch(() => {})
        .finally(() => setLoading(false));
    } catch {
      setLoading(false);
    }
  }, []);

  const handleStartSetup = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await api.setup2FA();
      setSetupData(res.data?.data || null);
      setRecoveryCodes([]);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not start 2FA setup');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api.verify2FA(code.trim());
      setEnabled(true);
      setSetupData(null);
      setCode('');
      setRecoveryCodes(res.data?.data?.recoveryCodes || []);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Invalid 6-digit code');
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setError('');
    setBusy(true);
    try {
      await api.disable2FA();
      setEnabled(false);
      setSetupData(null);
      setRecoveryCodes([]);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to disable 2FA');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pro-card p-6 space-y-4" data-testid="two-factor-auth-section">
      <div className="flex items-center justify-between border-b border-gray-100 pb-3">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Two-Factor Authentication (2FA)</h2>
          <p className="text-xs text-gray-500 mt-0.5">Protect your account with an authenticator app (TOTP)</p>
        </div>
        <span
          className={`px-2.5 py-1 rounded-full text-xs font-bold ${
            enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'
          }`}
        >
          {loading ? 'Checking...' : enabled ? 'Enabled' : 'Off'}
        </span>
      </div>

      {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}

      {recoveryCodes.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1.5">
          <div className="font-bold text-amber-900">Save your recovery codes:</div>
          <div className="font-mono text-amber-800 flex flex-wrap gap-2">
            {recoveryCodes.map((c) => (
              <span key={c} className="px-2 py-0.5 bg-white rounded border border-amber-200">
                {c}
              </span>
            ))}
          </div>
        </div>
      )}

      {!enabled && !setupData && (
        <button
          type="button"
          onClick={() => void handleStartSetup()}
          disabled={busy || loading}
          className="btn-primary text-xs px-4 py-2"
        >
          {busy ? 'Starting...' : 'Enable 2FA'}
        </button>
      )}

      {setupData && (
        <form onSubmit={handleVerify} className="space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-700">
            Add this secret key in Google Authenticator / Authy, then enter the 6-digit code below:
          </p>
          <div className="font-mono text-xs bg-white border border-slate-200 rounded-lg px-3 py-2 select-all break-all">
            {setupData.secret}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit code"
              maxLength={6}
              className="input-field text-xs py-1.5 w-36 font-mono"
            />
            <button type="submit" disabled={busy} className="btn-primary text-xs px-4 py-1.5">
              {busy ? 'Verifying...' : 'Verify & Activate'}
            </button>
          </div>
        </form>
      )}

      {enabled && (
        <button
          type="button"
          onClick={() => void handleDisable()}
          disabled={busy}
          className="px-3.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50 cursor-pointer"
        >
          {busy ? 'Disabling...' : 'Disable 2FA'}
        </button>
      )}
    </div>
  );
}
