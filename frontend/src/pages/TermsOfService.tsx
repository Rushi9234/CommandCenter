import { Link } from 'react-router-dom';

export default function TermsOfService() {
  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl p-8 shadow-xs space-y-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Terms of Service</h1>
            <p className="text-xs text-slate-500 mt-1">CommandCenter — Team Productivity &amp; Execution Ecosystem</p>
          </div>
          <Link to="/login" className="text-xs font-semibold text-indigo-600 hover:text-indigo-800">
            ← Back to App
          </Link>
        </div>

        <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">1. Acceptable Workspace Use</h2>
          <p>
            CommandCenter is designed for collaborative project execution, goal tracking, and team coordination. Users
            agree to respect team RBAC permissions, avoid unauthorized access attempts, and maintain accurate workspace records.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">2. Account &amp; Team Governance</h2>
          <p>
            Team owners and administrators are responsible for managing membership invites, role assignments, and
            project collaboration approvals within their teams.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">3. Service Availability</h2>
          <p>
            Automated AI summaries and external calendar/push connectors are provided on a best-effort basis and never
            override authoritative database state.
          </p>
        </section>
      </div>
    </div>
  );
}
