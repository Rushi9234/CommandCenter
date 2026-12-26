import { useEffect, useState } from 'react';
import * as api from '../services/api';

export default function TwoFactorAuthCard() {
  const [enabled, setEnabled] = useState(false);
  const [hasPassword, setHasPassword] = useState(true);
  const [loading, setLoading] = useState(true);
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [copiedMsg, setCopiedMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Re-authentication state for disable / recovery-code regeneration
  const [activeAction, setActiveAction] = useState<'none' | 'disable' | 'regenerate'>('none');
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthCode, setReauthCode] = useState('');

  useEffect(() => {
    try {
      const fn = (api as any).get2FAStatus;
      if (typeof fn !== 'function') {
        setLoading(false);
        return;
      }
      fn()
        .then((res: any) => {
          setEnabled(Boolean(res?.data?.data?.enabled));
          if (typeof res?.data?.data?.hasPassword === 'boolean') {
            setHasPassword(res.data.data.hasPassword);
          }
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    } catch {
      setLoading(false);
    }
  }, []);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(`${label} copied`);
      setTimeout(() => setCopiedMsg(''), 2500);
    } catch {
      setError(`Could not copy ${label.toLowerCase()}. Please select and copy manually.`);
    }
  };

  const downloadRecoveryCodes = () => {
    const content = [
      'CommandCenter 2FA Recovery Codes',
      'Store these codes in a safe place. Each code can be used only once.',
      '',
      ...recoveryCodes,
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'commandcenter-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    link.parentNode?.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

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

  const handleReauthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!reauthCode.trim()) {
      setError('Enter your 6-digit authenticator code or a recovery code.');
      return;
    }
    if (hasPassword && !reauthPassword) {
      setError('Enter your current password to confirm.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        currentPassword: hasPassword ? reauthPassword : undefined,
        code: reauthCode.trim(),
      };
      if (activeAction === 'disable') {
        await api.disable2FA(payload);
        setEnabled(false);
        setSetupData(null);
        setRecoveryCodes([]);
      } else if (activeAction === 'regenerate') {
        const res = await api.regenerate2FARecoveryCodes(payload);
        setRecoveryCodes(res.data?.data?.recoveryCodes || []);
      }
      setActiveAction('none');
      setReauthPassword('');
      setReauthCode('');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Verification failed. Please check your credentials.');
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
      {copiedMsg && <p className="text-xs text-emerald-700 font-medium">{copiedMsg}</p>}

      {recoveryCodes.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-2">
          <div className="font-bold text-amber-900">
            Save these recovery codes now — they are shown only once and each works once:
          </div>
          <div className="font-mono text-amber-800 flex flex-wrap gap-2">
            {recoveryCodes.map((c) => (
              <span key={c} className="px-2 py-0.5 bg-white rounded border border-amber-200">
                {c}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => void copyText(recoveryCodes.join('\n'), 'Recovery codes')}
              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100"
            >
              Copy All Codes
            </button>
            <button
              type="button"
              onClick={downloadRecoveryCodes}
              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100"
            >
              Download .txt
            </button>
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
            Add this key in Google Authenticator, Authy, or 1Password, then enter the 6-digit code below.
            (For security, your secret is never sent to any external QR service.)
          </p>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex-1 font-mono text-xs bg-white border border-slate-200 rounded-lg px-3 py-2 select-all break-all">
              {setupData.secret}
            </div>
            <button
              type="button"
              onClick={() => void copyText(setupData.secret, 'Secret key')}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
            >
              Copy Key
            </button>
          </div>
          {setupData.otpauthUrl && (
            <a
              href={setupData.otpauthUrl}
              className="inline-block text-xs font-semibold text-indigo-700 underline hover:text-indigo-900"
            >
              Open in Authenticator App
            </a>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit code"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              className="input-field text-xs py-1.5 w-36 font-mono"
            />
            <button type="submit" disabled={busy} className="btn-primary text-xs px-4 py-1.5">
              {busy ? 'Verifying...' : 'Verify & Activate'}
            </button>
          </div>
        </form>
      )}

      {enabled && activeAction === 'none' && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveAction('regenerate');
              setError('');
            }}
            disabled={busy}
            className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
          >
            Regenerate Recovery Codes
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveAction('disable');
              setError('');
            }}
            disabled={busy}
            className="px-3.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50 cursor-pointer"
          >
            Disable 2FA
          </button>
        </div>
      )}

      {enabled && activeAction !== 'none' && (
        <form onSubmit={handleReauthSubmit} className="space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-800">
            {activeAction === 'disable'
              ? 'Confirm your identity to disable Two-Factor Authentication.'
              : 'Confirm your identity to invalidate old recovery codes and generate new ones.'}
          </p>
          {hasPassword && (
            <input
              type="password"
              value={reauthPassword}
              onChange={(e) => setReauthPassword(e.target.value)}
              placeholder="Current password"
              autoComplete="current-password"
              className="input-field text-xs py-1.5 w-full sm:w-72"
              required
            />
          )}
          <input
            type="text"
            value={reauthCode}
            onChange={(e) => setReauthCode(e.target.value)}
            placeholder="6-digit code or recovery code"
            autoComplete="one-time-code"
            maxLength={32}
            className="input-field text-xs py-1.5 w-full sm:w-72 font-mono"
            required
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold text-white ${
                activeAction === 'disable' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
              }`}
            >
              {busy
                ? 'Confirming...'
                : activeAction === 'disable'
                ? 'Confirm Disable 2FA'
                : 'Generate New Codes'}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveAction('none');
                setReauthPassword('');
                setReauthCode('');
                setError('');
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-white"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
