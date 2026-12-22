import { useEffect, useState } from 'react';
import * as api from '../services/api';

interface Props {
  teamId?: string;
}

export default function LivingCommandCenterPanel({ teamId }: Props) {
  const [tab, setTab] = useState<'living' | 'weekly'>('living');
  const [living, setLiving] = useState<any>(null);
  const [weekly, setWeekly] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (typeof api.getLivingSummary !== 'function') return;
      setLoading(true);
      try {
        const [livingRes, weeklyRes] = await Promise.all([
          api.getLivingSummary(teamId),
          teamId && typeof api.getTeamWeeklyReview === 'function'
            ? api.getTeamWeeklyReview(teamId)
            : Promise.resolve(null),
        ]);
        if (!active) return;
        setLiving(livingRes?.data?.data || null);
        setWeekly(weeklyRes?.data?.data || null);
      } catch {
        // non-fatal
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [teamId]);

  if (loading && !living) {
    return (
      <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs text-xs text-slate-500">
        Loading Living CommandCenter brief...
      </div>
    );
  }

  if (!living) return null;

  const q = living.questions || {};

  return (
    <div data-testid="living-commandcenter-panel" className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Living CommandCenter Brief</h3>
          <p className="text-xs text-slate-500">
            Real-time synthesis from tasks, goals, blockers, check-ins, and guidance
          </p>
        </div>
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('living')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'living' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
            }`}
          >
            6-Question Brief
          </button>
          {teamId && (
            <button
              type="button"
              onClick={() => setTab('weekly')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                tab === 'weekly' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
              }`}
            >
              Weekly Review
            </button>
          )}
        </div>
      </div>

      {tab === 'living' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            { label: 'What is happening?', value: q.whatIsHappening },
            { label: 'What changed?', value: q.whatChanged },
            { label: 'What matters?', value: q.whatMatters },
            { label: 'Why does it matter?', value: q.whyItMatters },
            { label: 'What needs guidance?', value: q.whatNeedsGuidance },
            { label: 'What should happen next?', value: q.whatShouldHappenNext },
          ].map((item) => (
            <div key={item.label} className="rounded-xl bg-slate-50/80 border border-slate-200/70 p-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">{item.label}</div>
              <p className="text-xs text-slate-700 mt-1 leading-relaxed">{item.value || '—'}</p>
            </div>
          ))}
        </div>
      ) : weekly ? (
        <div className="space-y-3" data-testid="weekly-review-panel">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/70 p-3">
              <div className="text-[11px] font-semibold text-emerald-700">Tasks Done (7d)</div>
              <div className="text-lg font-bold text-slate-900">{weekly.tasksCompleted7d}</div>
            </div>
            <div className="rounded-xl bg-indigo-50/70 border border-indigo-200/70 p-3">
              <div className="text-[11px] font-semibold text-indigo-700">Completion Rate</div>
              <div className="text-lg font-bold text-slate-900">{weekly.metrics?.tasksCompletionPct ?? 0}%</div>
            </div>
            <div className="rounded-xl bg-amber-50/70 border border-amber-200/70 p-3">
              <div className="text-[11px] font-semibold text-amber-700">Work Logs / Standups</div>
              <div className="text-lg font-bold text-slate-900">
                {weekly.workLogsCount7d} / {weekly.dailySubmissionsCount7d}
              </div>
            </div>
            <div className="rounded-xl bg-rose-50/70 border border-rose-200/70 p-3">
              <div className="text-[11px] font-semibold text-rose-700">Open Blockers</div>
              <div className="text-lg font-bold text-slate-900">{weekly.metrics?.openBlockersCount ?? 0}</div>
            </div>
          </div>
          <div className="text-xs text-slate-600">
            Decisions &amp; guidance recorded this week: <span className="font-bold text-slate-900">{weekly.guidanceDecisionsCount7d}</span>
            {' • '}
            Key state transitions: <span className="font-bold text-slate-900">{weekly.keyChanges?.length ?? 0}</span>
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-500">Select a team to view its 7-day Weekly Review.</p>
      )}
    </div>
  );
}
