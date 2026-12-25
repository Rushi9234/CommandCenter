import { useCallback, useEffect, useState } from 'react';
import * as api from '../services/api';
import { useToast } from '../hooks/useToast';
import { useRealtime, type RealtimeEvent } from '../hooks/useRealtime';

// "Needs your approval": the tasks and goals the signed-in user may approve right now (server decides, via
// GET /approvals/pending). Renders nothing when there is nothing to approve. The future Review inbox can reuse the
// same endpoint.

interface PendingItem {
  kind: 'task' | 'goal';
  id: string;
  title: string;
  stage: 'review' | 'proposal' | 'creation';
  team_name: string | null;
  context_name: string | null;
  submitted_by_name: string | null;
  via: 'assigned_reviewer' | 'team_leader' | 'classroom_leader';
}

const VIA_LABEL: Record<PendingItem['via'], string> = {
  assigned_reviewer: 'Assigned to you',
  team_leader: 'Team lead',
  classroom_leader: 'Classroom lead',
};
const STAGE_LABEL: Record<PendingItem['stage'], string> = {
  review: 'In review',
  proposal: 'Task proposal',
  creation: 'Goal proposal',
};
const keyOf = (i: PendingItem) => `${i.kind}:${i.id}`;

export default function PendingApprovalsCard() {
  const { success: toastSuccess, error: toastError } = useToast();
  const [items, setItems] = useState<PendingItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(async (offset = 0) => {
    try {
      const res = await api.getPendingApprovals?.({ limit: 10, offset });
      const data = res?.data?.data;
      if (!data) return;
      setItems((prev) => (offset === 0 ? data.items : [...prev, ...data.items]));
      setHasMore(Boolean(data.has_more));
    } catch {
      /* the inbox is best-effort; the rest of Overview must keep working */
    }
  }, []);

  useEffect(() => {
    void load(0);
  }, [load]);

  useRealtime((event: RealtimeEvent) => {
    if (event.type.startsWith('task.') || event.type.startsWith('goal.')) void load(0);
  });

  if (items.length === 0) return null;

  const toggleView = async (item: PendingItem) => {
    const k = keyOf(item);
    if (openKey === k) {
      setOpenKey(null);
      return;
    }
    setOpenKey(k);
    setDetail(null);
    setDetailError(null);
    try {
      const res =
        item.kind === 'task' ? await api.getApprovalTaskView(item.id) : await api.getApprovalGoalView(item.id);
      setDetail(res?.data?.data ?? null);
    } catch (err: any) {
      setDetailError(err?.response?.data?.error || 'Could not load details');
    }
  };

  // Whatever happens, reload: an approved item disappears, and one somebody else already handled is removed too.
  const act = async (item: PendingItem, action: 'approve' | 'changes') => {
    const k = keyOf(item);
    if (busyKey) return;
    let reason: string | null = null;
    if (action === 'approve') {
      if (!window.confirm(`Approve "${item.title}"?`)) return;
    } else if (item.kind === 'task') {
      reason = window.prompt('Reason for requesting changes:');
      if (reason === null) return;
    }
    setBusyKey(k);
    try {
      if (item.kind === 'task') {
        if (action === 'approve') await api.approveTask(item.id);
        else await api.requestTaskChanges(item.id, reason || '');
      } else if (item.stage === 'creation') {
        if (action === 'approve') await api.approveGoalCreation(item.id);
        else await api.rejectGoalCreation(item.id);
      } else if (action === 'approve') {
        await api.approveGoal(item.id);
      } else {
        await api.returnGoal(item.id);
      }
      toastSuccess(action === 'approve' ? 'Approved' : item.stage === 'creation' ? 'Proposal rejected' : 'Changes requested');
    } catch (err: any) {
      const status = err?.response?.status;
      const serverMsg = err?.response?.data?.error as string | undefined;
      if (status === 400 || status === 404 || status === 409) {
        toastError(`${serverMsg || 'This item can no longer be approved.'} It may already have been handled by someone else.`);
      } else {
        toastError(serverMsg || 'Action failed');
      }
    } finally {
      setBusyKey(null);
      if (openKey === k) setOpenKey(null);
      await load(0);
    }
  };

  return (
    <div className="cc-card p-5 space-y-4" data-testid="pending-approvals">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Needs your approval</h2>
          <p className="text-xs text-slate-500">Work you can approve or send back.</p>
        </div>
      </div>
      <div className="space-y-2">
        {items.map((item) => {
          const k = keyOf(item);
          return (
            <div key={k} className="cc-well p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">{item.title}</div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {item.kind === 'task' ? 'Task' : 'Goal'} • {STAGE_LABEL[item.stage]}
                    {item.context_name ? ` • ${item.context_name}` : ''}
                    {item.team_name ? ` • ${item.team_name}` : ''}
                    {item.submitted_by_name ? ` • ${item.submitted_by_name}` : ''}
                  </div>
                </div>
                <span className="cc-pill text-[10.5px] shrink-0">{VIA_LABEL[item.via]}</span>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" className="btn-secondary" onClick={() => void toggleView(item)}>
                  {openKey === k ? 'Hide' : 'View'}
                </button>
                <button type="button" className="btn-secondary" disabled={busyKey === k} onClick={() => void act(item, 'approve')}>
                  Approve
                </button>
                <button type="button" className="btn-secondary" disabled={busyKey === k} onClick={() => void act(item, 'changes')}>
                  {item.stage === 'creation' ? 'Reject' : 'Request changes'}
                </button>
              </div>
              {openKey === k && (
                <div className="text-xs text-slate-700 space-y-2 border-t border-slate-100 pt-2" data-testid="approval-detail">
                  {detailError && <div className="text-red-600">{detailError}</div>}
                  {!detail && !detailError && <div className="text-slate-500">Loading…</div>}
                  {detail && item.kind === 'task' && (
                    <>
                      {detail.task?.description && <p className="whitespace-pre-wrap">{detail.task.description}</p>}
                      <div>
                        Status: {detail.task?.status}
                        {detail.task?.owner?.name ? ` • Owner: ${detail.task.owner.name}` : ''}
                      </div>
                      {(detail.comments || []).map((c: any, i: number) => (
                        <div key={i} className="italic">
                          {c.by || 'Someone'}: {c.text}
                        </div>
                      ))}
                    </>
                  )}
                  {detail && item.kind === 'goal' && (
                    <>
                      {detail.goal?.description && <p className="whitespace-pre-wrap">{detail.goal.description}</p>}
                      <div>
                        Status: {detail.goal?.status}
                        {typeof detail.goal?.progress === 'number' ? ` • Progress: ${detail.goal.progress}%` : ''}
                        {detail.goal?.requested_status ? ` • Requested: ${detail.goal.requested_status}` : ''}
                      </div>
                      <div>Evidence items: {(detail.evidence?.evidence || []).length}</div>
                    </>
                  )}
                  {detail && (detail.timeline || []).slice(0, 6).map((e: any, i: number) => (
                    <div key={i} className="text-slate-500">
                      {e.by || 'Someone'} • {e.event_type}
                      {e.to ? ` → ${e.to}` : ''}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {hasMore && (
        <button type="button" className="btn-secondary" onClick={() => void load(items.length)}>
          Show more
        </button>
      )}
    </div>
  );
}
