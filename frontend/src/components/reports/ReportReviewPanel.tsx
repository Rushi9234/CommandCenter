import React, { useEffect, useMemo, useState } from 'react';
import * as api from '../../services/api';
import * as reportsService from '../../services/reportsService';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import {
  ReportReviewDecision,
  ReportReviewRow,
  ReportRow,
} from '../../types/reports';
import StatusBadge from '../common/StatusBadge';

interface TeamMemberOption {
  user_id: string;
  full_name: string;
  role: string;
}

interface ReportReviewPanelProps {
  report: ReportRow;
  reviews: ReportReviewRow[];
  approvedSnapshotVersion: number | null;
  callerRole: string | null;
  canSubmit: boolean;
  canReview: boolean;
  canRevise: boolean;
  onUpdated: () => Promise<void>;
}

export const ReportReviewPanel: React.FC<ReportReviewPanelProps> = ({
  report,
  reviews,
  approvedSnapshotVersion,
  canSubmit,
  canReview,
  canRevise,
  onUpdated,
}) => {
  const { user } = useAuth();
  const toast = useToast();

  // Submission state
  const [eligibleReviewers, setEligibleReviewers] = useState<TeamMemberOption[]>([]);
  const [selectedReviewerId, setSelectedReviewerId] = useState('');
  const [submitNote, setSubmitNote] = useState('');
  const [submitIdempotencyKey, setSubmitIdempotencyKey] = useState<string>(() =>
    reportsService.createIdempotencyKey()
  );
  const [submitting, setSubmitting] = useState(false);

  // Review state
  const [comments, setComments] = useState('');
  const [confirmingDecision, setConfirmingDecision] = useState<ReportReviewDecision | null>(null);
  const [reviewIdempotencyKey, setReviewIdempotencyKey] = useState<string>(() =>
    reportsService.createIdempotencyKey()
  );
  const [reviewing, setReviewing] = useState(false);

  // Revision state
  const [reSnapshotWorkspace, setReSnapshotWorkspace] = useState(false);
  const [reviseIdempotencyKey, setReviseIdempotencyKey] = useState<string>(() =>
    reportsService.createIdempotencyKey()
  );
  const [revising, setRevising] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);

  const isCreatorOrSubject = useMemo(
    () =>
      Boolean(
        user?.user_id &&
          (report.created_by === user.user_id || report.subject_user_id === user.user_id)
      ),
    [user?.user_id, report.created_by, report.subject_user_id]
  );

  const isAssignedToAnother = Boolean(
    report.assigned_reviewer_id && user?.user_id && report.assigned_reviewer_id !== user.user_id
  );

  useEffect(() => {
    setSubmitIdempotencyKey(reportsService.createIdempotencyKey());
    setReviewIdempotencyKey(reportsService.createIdempotencyKey());
    setReviseIdempotencyKey(reportsService.createIdempotencyKey());
    setConfirmingDecision(null);
    setActionError(null);
  }, [report.report_id, report.current_snapshot_version, report.status]);

  useEffect(() => {
    if (report.status !== 'ready' || !canSubmit) {
      setEligibleReviewers([]);
      return;
    }
    let cancelled = false;
    api
      .getTeamMembers(report.team_id)
      .then((res) => {
        if (cancelled) return;
        const members: TeamMemberOption[] = Array.isArray(res.data?.data) ? res.data.data : [];
        const allowedRoles =
          report.scope_type === 'individual' ? ['owner', 'admin', 'manager'] : ['owner', 'admin'];
        const filtered = members.filter(
          (m) =>
            allowedRoles.includes(m.role) &&
            m.user_id !== report.created_by &&
            m.user_id !== report.subject_user_id
        );
        setEligibleReviewers(filtered);
      })
      .catch(() => {
        if (!cancelled) setEligibleReviewers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [report.team_id, report.status, report.scope_type, report.created_by, report.subject_user_id, canSubmit]);

  const handleSubmitForReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setActionError(null);
    try {
      await reportsService.submitReport(
        report.report_id,
        {
          note: submitNote.trim() || undefined,
          reviewerId: selectedReviewerId || undefined,
        },
        submitIdempotencyKey
      );
      toast.success('Report submitted for review', 'Report Intelligence');
      setSubmitNote('');
      await onUpdated();
    } catch (err: any) {
      setActionError(err?.response?.data?.error || err?.message || 'Failed to submit report');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestReviewConfirmation = (targetDecision: ReportReviewDecision) => {
    setActionError(null);
    if (targetDecision !== 'approved' && comments.trim().length < 5) {
      setActionError('Please enter at least 5 characters of feedback when requesting changes or rejecting.');
      return;
    }
    setConfirmingDecision(targetDecision);
  };

  const handleConfirmReview = async () => {
    if (!confirmingDecision || reviewing) return;
    setReviewing(true);
    setActionError(null);
    try {
      await reportsService.reviewReport(
        report.report_id,
        {
          decision: confirmingDecision,
          comments: comments.trim() || undefined,
        },
        reviewIdempotencyKey
      );
      toast.success(`Report marked as ${confirmingDecision}`, 'Review Recorded');
      setComments('');
      setConfirmingDecision(null);
      await onUpdated();
    } catch (err: any) {
      setActionError(err?.response?.data?.error || err?.message || 'Failed to record review decision');
      setConfirmingDecision(null);
    } finally {
      setReviewing(false);
    }
  };

  const handleCreateRevision = async () => {
    if (revising) return;
    setRevising(true);
    setActionError(null);
    try {
      await reportsService.reviseReport(
        report.report_id,
        { reSnapshotWorkspace },
        reviseIdempotencyKey
      );
      toast.success('New snapshot revision created', 'Report Intelligence');
      await onUpdated();
    } catch (err: any) {
      setActionError(err?.response?.data?.error || err?.message || 'Failed to create revision');
    } finally {
      setRevising(false);
    }
  };

  return (
    <div className="space-y-6">
      {actionError && (
        <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
          {actionError}
        </div>
      )}

      {/* Submission Panel */}
      {report.status === 'ready' && canSubmit && (
        <form onSubmit={handleSubmitForReview} className="pro-card p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-gray-900">Submit for Review</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Locks snapshot v{report.current_snapshot_version} for teacher/reviewer evaluation.
            </p>
          </div>

          {eligibleReviewers.length > 0 && (
            <div>
              <label
                htmlFor="submit-reviewer-select"
                className="block text-xs font-semibold text-gray-700 mb-1"
              >
                Assign Reviewer (Optional)
              </label>
              <select
                id="submit-reviewer-select"
                value={selectedReviewerId}
                onChange={(e) => setSelectedReviewerId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white"
              >
                <option value="">Any eligible team/classroom reviewer</option>
                {eligibleReviewers.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name} ({m.role})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="submit-note-input" className="block text-xs font-semibold text-gray-700 mb-1">
              Submission Note (Optional)
            </label>
            <textarea
              id="submit-note-input"
              rows={2}
              maxLength={1000}
              value={submitNote}
              onChange={(e) => setSubmitNote(e.target.value)}
              placeholder="Context for the reviewer..."
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg"
          >
            {submitting ? 'Submitting...' : 'Submit for Review'}
          </button>
        </form>
      )}

      {/* Reviewer Action Panel */}
      {report.status === 'submitted' && (
        <div className="pro-card p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-gray-900">Reviewer Decision</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Snapshot v{report.current_snapshot_version} is awaiting review.
            </p>
          </div>

          {isCreatorOrSubject ? (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 p-3 rounded-lg">
              Separation of duties: report creators and subjects cannot review or approve their own report.
            </p>
          ) : isAssignedToAnother ? (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 p-3 rounded-lg">
              This report is assigned to a specific reviewer.
            </p>
          ) : !canReview ? (
            <p className="text-xs text-gray-600">
              You do not have reviewer permissions for this report scope.
            </p>
          ) : (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="review-comments-input"
                  className="block text-xs font-semibold text-gray-700 mb-1"
                >
                  Review Comments (Required for Request Changes / Reject)
                </label>
                <textarea
                  id="review-comments-input"
                  rows={3}
                  maxLength={4000}
                  value={comments}
                  onChange={(e) => setComments(e.target.value)}
                  placeholder="Provide clear feedback for the author..."
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg"
                />
              </div>

              {confirmingDecision ? (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <p className="text-xs font-semibold text-gray-900">
                    Confirm decision: <span className="uppercase">{confirmingDecision}</span> for snapshot v
                    {report.current_snapshot_version}?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleConfirmReview}
                      disabled={reviewing}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg"
                    >
                      {reviewing ? 'Saving...' : `Confirm ${confirmingDecision}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDecision(null)}
                      disabled={reviewing}
                      className="px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200 rounded-lg"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRequestReviewConfirmation('approved')}
                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                  >
                    Approve Report
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRequestReviewConfirmation('changes_requested')}
                    className="px-4 py-2 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg"
                  >
                    Request Changes
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRequestReviewConfirmation('rejected')}
                    className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                  >
                    Reject Report
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Revision Panel */}
      {['ready', 'changes_requested', 'rejected', 'approved'].includes(report.status) && canRevise && (
        <div className="pro-card p-5 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-gray-900">Create New Snapshot Revision</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Creates snapshot v{report.current_snapshot_version + 1} in draft state while preserving v
              {report.current_snapshot_version} history. Previous artifacts and approvals are cleared until regenerated.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={reSnapshotWorkspace}
              onChange={(e) => setReSnapshotWorkspace(e.target.checked)}
              className="rounded border-gray-300 text-indigo-600"
            />
            <span>Re-snapshot latest workspace tasks, goals, and blockers</span>
          </label>
          <button
            type="button"
            onClick={handleCreateRevision}
            disabled={revising}
            className="px-4 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg disabled:opacity-50"
          >
            {revising ? 'Creating Revision...' : `Create Revision (v${report.current_snapshot_version + 1})`}
          </button>
        </div>
      )}

      {/* Immutable Review History */}
      <div className="pro-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-gray-900">Review History ({reviews.length})</h3>
          {approvedSnapshotVersion && (
            <span className="text-xs font-semibold text-emerald-700">
              Approved Snapshot: v{approvedSnapshotVersion}
            </span>
          )}
        </div>

        {reviews.length === 0 ? (
          <p className="text-xs text-gray-500">No review decisions have been recorded yet.</p>
        ) : (
          <div className="divide-y divide-gray-100">
            {reviews.map((rev) => (
              <div key={rev.review_id} className="py-3 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={rev.decision} />
                    <span className="text-xs font-semibold text-gray-900">
                      {rev.reviewer_name || 'Former Reviewer'}
                    </span>
                    <span className="text-[11px] text-gray-500">
                      Cycle #{rev.review_cycle} · v{rev.snapshot_version}
                    </span>
                  </div>
                  <span className="text-[11px] text-gray-500">
                    {new Date(rev.created_at).toLocaleString()}
                  </span>
                </div>
                {rev.comments && (
                  <p className="text-xs text-gray-700 bg-gray-50 p-2.5 rounded-lg border border-gray-100">
                    {rev.comments}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default ReportReviewPanel;
