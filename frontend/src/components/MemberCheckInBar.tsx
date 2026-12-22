import { useEffect, useState } from 'react';
import * as api from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useRealtime, type RealtimeEvent } from '../hooks/useRealtime';

export type CheckInStatus = 'on_track' | 'need_help' | 'blocked' | 'need_review';

const STATUS_OPTIONS: Array<{ value: CheckInStatus; label: string; activeClass: string }> = [
  { value: 'on_track', label: 'On Track', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'need_help', label: 'Need Help', activeClass: 'bg-amber-500 text-white border-amber-500' },
  { value: 'blocked', label: 'Blocked', activeClass: 'bg-rose-600 text-white border-rose-600' },
  { value: 'need_review', label: 'Need Review', activeClass: 'bg-indigo-600 text-white border-indigo-600' },
];

export default function MemberCheckInBar({ teamId }: { teamId: string }) {
  const { user } = useAuth();
  const [checkIns, setCheckIns] = useState<any[]>([]);
  const [myStatus, setMyStatus] = useState<CheckInStatus | ''>('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const loadCheckIns = async () => {
    if (!teamId || typeof api.getTeamCheckIns !== 'function') return;
    try {
      const res = await api.getTeamCheckIns(teamId);
      const list = res?.data?.data || [];
      setCheckIns(list);
      const mine = list.find((c: any) => c.user_id === user?.user_id);
      if (mine) {
        setMyStatus(mine.status);
        setNote(mine.note || '');
      } else {
        setMyStatus('');
        setNote('');
      }
    } catch {
      // ignore non-fatal load errors
    }
  };

  useEffect(() => {
    void loadCheckIns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId]);

  useRealtime((event: RealtimeEvent) => {
    if (event.type === 'checkin.updated' && event.teamId === teamId) {
      void loadCheckIns();
    }
  });

  const handleSelectStatus = async (status: CheckInStatus) => {
    if (!teamId || typeof api.upsertMemberCheckIn !== 'function') return;
    setSaving(true);
    try {
      setMyStatus(status);
      await api.upsertMemberCheckIn(teamId, { status, note: note.trim() || undefined });
      await loadCheckIns();
    } catch {
      // keep UI responsive
    } finally {
      setSaving(false);
    }
  };

  if (!teamId) return null;

  return (
    <div
      data-testid="member-checkin-bar"
      className="bg-white border border-slate-200/80 rounded-2xl px-4 py-3 shadow-2xs flex flex-col gap-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-bold text-slate-900">Your Voluntary Check-In Signal</span>
          <span className="text-[11px] text-slate-500 ml-2">
            Signal teammates if you need help, review, or are blocked
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={saving}
              onClick={() => void handleSelectStatus(opt.value)}
              data-testid={`checkin-btn-${opt.value}`}
              className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                myStatus === opt.value
                  ? opt.activeClass
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional check-in context (e.g. waiting on API review)..."
          maxLength={500}
          className="flex-1 min-w-[200px] input-field text-xs py-1"
        />
        {checkIns.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
            <span className="font-semibold text-slate-500">Team:</span>
            {STATUS_OPTIONS.map((opt) => {
              const count = checkIns.filter((c) => c.status === opt.value).length;
              if (count === 0) return null;
              return (
                <span key={opt.value} className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                  {opt.label}: {count}
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
