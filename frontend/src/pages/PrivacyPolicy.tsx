import { Link } from 'react-router-dom';

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl p-8 shadow-xs space-y-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Privacy Policy</h1>
            <p className="text-xs text-slate-500 mt-1">CommandCenter — Team Productivity &amp; Execution Ecosystem</p>
          </div>
          <Link to="/login" className="text-xs font-semibold text-indigo-600 hover:text-indigo-800">
            ← Back to App
          </Link>
        </div>

        <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">1. Data Ownership &amp; Visibility Boundaries</h2>
          <p>
            CommandCenter enforces strict server-side authorization across Private, Team, and Classroom Coordinator scopes.
            Personal Work Logs are private to your account; Team Standups, Projects, Goals, and Chat messages are
            accessible only to authorized members of their respective teams.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">2. Security, Sessions &amp; 2FA</h2>
          <p>
            Authentication uses short-lived JWT access tokens, rotating httpOnly refresh cookies with CSRF protection,
            optional TOTP two-factor authentication, and encrypted password hashing. You can inspect active sessions or
            revoke devices anytime from your Profile.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">3. GDPR Data Export &amp; Account Deletion</h2>
          <p>
            You may export your account data or permanently delete your account from the Profile Privacy &amp; Data
            Governance controls at any time.
          </p>
        </section>
      </div>
    </div>
  );
}
