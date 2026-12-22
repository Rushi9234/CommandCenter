import { useEffect, useState } from 'react';
import * as guidanceService from '../services/guidanceService';

export default function WorkItemGuidanceHistory({
  contextType,
  contextId,
  teamId,
}: {
  contextType: 'task' | 'goal' | 'blocker';
  contextId: string;
  teamId?: string;
}) {
  const [items, setItems] = useState<guidanceService.GuidanceItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const loadHistory = async () => {
    if (!contextId || typeof guidanceService.getGuidanceList !== 'function') return;
    setLoading(true);
    try {
      const res = await guidanceService.getGuidanceList({ contextType, contextId });
      setItems(res?.data?.data || []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextType, contextId]);

  const handleAddDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setError('Enter at least 3 characters.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await guidanceService.createGuidance({
        contextType,
        contextId,
        teamId,
        message: trimmed,
      });
      setMessage('');
      await loadHistory();
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not record guidance/decision.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid={`guidance-history-${contextType}`} className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
          Guidance &amp; Decision History
        </h4>
        <span className="text-[11px] font-semibold text-slate-500">{items.length} recorded</span>
      </div>

      {loading ? (
        <p className="text-xs text-slate-500">Loading history...</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-slate-500">No guidance or decisions recorded for this item yet.</p>
      ) : (
        <ul className="space-y-2 max-h-48 overflow-y-auto">
          {items.map((item) => (
            <li key={item.guidance_id} className="bg-white border border-slate-200/80 rounded-lg p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-800">{item.author_name || 'Teammate'}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-600 uppercase">
                  {item.status}
                </span>
              </div>
              <p className="text-slate-700 mt-1">{item.message}</p>
            </li>
          ))}
        </ul>
      )}

      {teamId && (
        <form onSubmit={handleAddDecision} className="flex items-center gap-2">
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Record guidance or key decision..."
            className="flex-1 input-field text-xs py-1.5"
          />
          <button
            type="submit"
            disabled={submitting}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Saving...' : 'Record'}
          </button>
        </form>
      )}
      {error && <p className="text-[11px] text-rose-600 font-medium">{error}</p>}
    </div>
  );
}
