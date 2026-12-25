import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import * as api from '../services/api';
import * as reportsService from '../services/reportsService';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import {
  ReportDetailResponse,
  ReportReviewRow,
  ReportStatusSummary,
  ReportUserAttachment,
} from '../types/reports';
import PrivacyVisibilityBadge, { PrivacyScope } from '../components/common/PrivacyVisibilityBadge';
import StatusBadge from '../components/common/StatusBadge';
import ReportDocumentPreview from '../components/reports/ReportDocumentPreview';
import ReportReviewPanel from '../components/reports/ReportReviewPanel';

type DetailTab = 'preview' | 'inputs' | 'review';

interface TeamMembershipInfo {
  team_id: string;
  team_name: string;
  team_type?: string;
  parent_team_id?: string | null;
  role?: string;
}

function mapScopeToPrivacy(scope: 'individual' | 'team' | 'classroom'): PrivacyScope {
  if (scope === 'individual') return 'private';
  if (scope === 'classroom') return 'coordinator';
  return 'team';
}

function getDownloadErrorMessage(err: any): string {
  const status = err?.response?.status;
  const serverMsg = err?.response?.data?.error;
  if (status === 401) return 'Session expired. Please sign in again.';
  if (status === 403) return serverMsg || 'You do not have permission to download this report.';
  if (status === 404) return serverMsg || 'Requested artifact file was not found.';
  if (status === 409) return serverMsg || 'Report artifacts are not ready or require review.';
  if (status === 429) return 'Download rate limit reached. Please wait a moment and try again.';
  return serverMsg || err?.message || 'Unable to download report artifact.';
}

export default function ReportDetail() {
  const { reportId } = useParams<{ reportId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();

  const [detail, setDetail] = useState<ReportDetailResponse | null>(null);
  const [reviews, setReviews] = useState<ReportReviewRow[]>([]);
  const [approvedSnapshotVersion, setApprovedSnapshotVersion] = useState<number | null>(null);
  const [statusSummary, setStatusSummary] = useState<ReportStatusSummary | null>(null);
  const [teams, setTeams] = useState<TeamMembershipInfo[]>([]);

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>('preview');

  // Inputs editor state
  const [inputTitle, setInputTitle] = useState('');
  const [abstractNote, setAbstractNote] = useState('');
  const [methodologyNote, setMethodologyNote] = useState('');
  const [architectureNote, setArchitectureNote] = useState('');
  const [demoUrl, setDemoUrl] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [attachments, setAttachments] = useState<ReportUserAttachment[]>([]);
  const [inputError, setInputError] = useState<string | null>(null);
  const [savingInputs, setSavingInputs] = useState(false);

  // Generation & Download state
  const [generating, setGenerating] = useState(false);
  const [generateIdempotencyKey, setGenerateIdempotencyKey] = useState<string>(() =>
    reportsService.createIdempotencyKey()
  );
  const [downloadingFormat, setDownloadingFormat] = useState<'pdf' | 'docx' | null>(null);

  const loadAll = useCallback(async () => {
    if (!reportId) return;
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const [detailData, reviewsData, teamsRes] = await Promise.all([
        reportsService.getReport(reportId),
        reportsService.getReportReviews(reportId),
        api.getMyTeams().catch(() => ({ data: { data: [] } })),
      ]);

      setDetail(detailData);
      setReviews(reviewsData.reviews);
      setApprovedSnapshotVersion(reviewsData.approvedSnapshotVersion);
      setTeams(Array.isArray(teamsRes.data?.data) ? teamsRes.data.data : []);

      const r = detailData.report;
      setInputTitle(r.title || '');
      setAbstractNote(r.user_inputs?.abstractNote || '');
      setMethodologyNote(r.user_inputs?.methodologyNote || '');
      setArchitectureNote(r.user_inputs?.architectureNote || '');
      setDemoUrl(r.user_inputs?.demoUrl || '');
      setRepoUrl(r.user_inputs?.repoUrl || '');
      setAttachments(Array.isArray(r.user_inputs?.userAttachments) ? r.user_inputs.userAttachments : []);
      if (r.status === 'failed') {
        setGenerateIdempotencyKey(reportsService.createIdempotencyKey());
      }
    } catch (err: any) {
      if (err?.response?.status === 404) {
        setNotFound(true);
      } else {
        setError(err?.response?.data?.error || err?.message || 'Failed to load report details');
      }
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => {
    setGenerateIdempotencyKey(reportsService.createIdempotencyKey());
  }, [reportId, detail?.report?.current_snapshot_version]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll job status when queued or generating
  useEffect(() => {
    const status = detail?.report?.status;
    if (!reportId || (status !== 'queued' && status !== 'generating')) {
      return;
    }
    let active = true;
    const poll = async () => {
      try {
        const st = await reportsService.getReportStatus(reportId);
        if (!active) return;
        setStatusSummary(st);
        if (st.report_status !== 'queued' && st.report_status !== 'generating') {
          await loadAll();
        }
      } catch {
        // Ignore transient poll errors; next tick or manual retry handles recovery
      }
    };
    const timer = window.setInterval(poll, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [reportId, detail?.report?.status, loadAll]);

  const roleContext = useMemo(() => {
    const report = detail?.report;
    if (!report) {
      return {
        teamName: '',
        effectiveRole: null as string | null,
        canEdit: false,
        canGenerate: false,
        canSubmit: false,
        canReview: false,
        canRevise: false,
      };
    }

    const directTeam = teams.find((t) => t.team_id === report.team_id);
    const parentTeam = directTeam?.parent_team_id
      ? teams.find((t) => t.team_id === directTeam.parent_team_id)
      : undefined;

    const directRole = directTeam?.role || null;
    const parentRole = parentTeam?.role || null;
    const effectiveRole =
      directRole || (parentRole === 'owner' || parentRole === 'admin' ? parentRole : null);

    const isWriteRole = Boolean(effectiveRole && ['owner', 'admin', 'manager', 'member'].includes(effectiveRole));
    const isLeadership = Boolean(effectiveRole && ['owner', 'admin'].includes(effectiveRole));
    const isOwnerOrSubject = Boolean(
      user?.user_id && (report.created_by === user.user_id || report.subject_user_id === user.user_id)
    );

    const hasReviewedCurrentSnapshot = reviews.some(
      (rev) => rev.snapshot_version === report.current_snapshot_version
    );

    const canEdit =
      isWriteRole &&
      ['draft', 'changes_requested', 'failed'].includes(report.status) &&
      !hasReviewedCurrentSnapshot &&
      (report.scope_type !== 'individual' || isOwnerOrSubject) &&
      (report.scope_type !== 'classroom' || isLeadership);

    const canGenerate =
      isWriteRole &&
      ['draft', 'changes_requested', 'failed'].includes(report.status) &&
      !hasReviewedCurrentSnapshot &&
      (report.scope_type !== 'individual' || isOwnerOrSubject);

    const canSubmit =
      isWriteRole &&
      (report.scope_type !== 'classroom' || isLeadership) &&
      (report.scope_type !== 'individual' ||
        isOwnerOrSubject ||
        effectiveRole === 'owner' ||
        effectiveRole === 'admin' ||
        effectiveRole === 'manager');

    const canReview =
      Boolean(effectiveRole) &&
      !isOwnerOrSubject &&
      (!report.assigned_reviewer_id || report.assigned_reviewer_id === user?.user_id) &&
      (report.scope_type === 'classroom'
        ? isLeadership
        : report.scope_type === 'team'
        ? directTeam?.parent_team_id
          ? parentRole === 'owner' || parentRole === 'admin' || directRole === 'owner' || directRole === 'admin'
          : isLeadership
        : ['owner', 'admin', 'manager'].includes(effectiveRole || ''));

    const canRevise =
      isWriteRole &&
      (report.scope_type !== 'classroom' || isLeadership) &&
      (report.scope_type !== 'individual' || isOwnerOrSubject);

    return {
      teamName: directTeam?.team_name || detail?.snapshot?.canonical_document?.metadata?.teamName || 'Team',
      effectiveRole,
      hasReviewedCurrentSnapshot,
      canEdit,
      canGenerate,
      canSubmit,
      canReview,
      canRevise,
    };
  }, [detail, teams, reviews, user?.user_id]);

  const handleSaveInputs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportId || savingInputs) return;
    setInputError(null);

    if (inputTitle.trim().length < 3 || inputTitle.trim().length > 250) {
      setInputError('Title must be between 3 and 250 characters.');
      return;
    }

    for (const att of attachments) {
      if (!att.label.trim() || !att.url.trim()) {
        setInputError('Each attachment must include both a label and a valid URL.');
        return;
      }
    }

    setSavingInputs(true);
    try {
      await reportsService.updateReportInputs(reportId, {
        title: inputTitle.trim(),
        abstractNote: abstractNote.trim() || undefined,
        methodologyNote: methodologyNote.trim() || undefined,
        architectureNote: architectureNote.trim() || undefined,
        demoUrl: demoUrl.trim(),
        repoUrl: repoUrl.trim(),
        userAttachments: attachments.length > 0 ? attachments : undefined,
      });
      toast.success('Report inputs updated', 'Report Intelligence');
      await loadAll();
    } catch (err: any) {
      setInputError(err?.response?.data?.error || err?.message || 'Failed to save inputs');
    } finally {
      setSavingInputs(false);
    }
  };

  const handleGenerate = async () => {
    if (!reportId || generating) return;
    setGenerating(true);
    try {
      await reportsService.generateReport(reportId, generateIdempotencyKey);
      toast.info('Report generation queued', 'Report Intelligence');
      await loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || 'Failed to queue generation');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async (format: 'pdf' | 'docx') => {
    if (!reportId || downloadingFormat || !detail?.report) return;
    setDownloadingFormat(format);
    try {
      const { filename } = await reportsService.downloadReport(
        reportId,
        format,
        `${detail.report.title}-v${detail.report.current_snapshot_version}`
      );
      toast.success(`Downloaded ${filename}`, 'Secure Download');
    } catch (err: any) {
      toast.error(getDownloadErrorMessage(err), 'Download Failed');
    } finally {
      setDownloadingFormat(null);
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-4" role="status" aria-label="Loading report">
        <div className="pro-card p-6 animate-pulse space-y-3">
          <div className="h-6 bg-gray-200 rounded w-1/3" />
          <div className="h-4 bg-gray-100 rounded w-1/2" />
        </div>
        <div className="pro-card p-6 animate-pulse h-64" />
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center space-y-4">
        <div className="pro-card p-8 space-y-3">
          <h1 className="text-xl font-bold text-gray-900">Report Not Found</h1>
          <p className="text-sm text-gray-500">
            The requested report does not exist or you no longer have access to it.
          </p>
          <button
            type="button"
            onClick={() => navigate('/reports')}
            className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
          >
            Back to Reports
          </button>
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center space-y-4">
        <div className="pro-card p-8 space-y-3" role="alert">
          <h1 className="text-lg font-bold text-rose-700">Unable to Load Report</h1>
          <p className="text-sm text-gray-600">{error || 'Unexpected error occurred.'}</p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => navigate('/reports')}
              className="px-4 py-2 text-sm font-medium text-gray-700 border border-gray-300 rounded-lg"
            >
              Back to Reports
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { report, snapshot, evidence, latestJob } = detail;
  const canDownloadStatus =
    ['ready', 'submitted', 'approved'].includes(report.status) &&
    (report.status !== 'approved' || report.approved_snapshot_version === report.current_snapshot_version);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => navigate('/reports')}
          className="text-sm font-medium text-gray-600 hover:text-gray-900"
        >
          ← Back to Reports
        </button>
      </div>

      {/* Header Card */}
      <div className="pro-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900">{report.title}</h1>
              <StatusBadge status={report.status} size="md" />
              <PrivacyVisibilityBadge scope={mapScopeToPrivacy(report.scope_type)} />
              <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-gray-100 text-gray-800 border border-gray-200">
                Snapshot v{report.current_snapshot_version}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-gray-500">
              <span className="capitalize">Scope: {report.scope_type}</span>
              <span>Team: {roleContext.teamName}</span>
              <span>
                Period: {report.period_start} – {report.period_end}
              </span>
              <span>Format: {report.format.toUpperCase()}</span>
              <span>Updated: {new Date(report.updated_at).toLocaleString()}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {roleContext.canGenerate && (
              <button
                type="button"
                onClick={handleGenerate}
                disabled={generating}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg"
              >
                {generating ? 'Queueing...' : 'Generate Report'}
              </button>
            )}

            {canDownloadStatus && (
              <>
                <button
                  type="button"
                  onClick={() => void handleDownload('pdf')}
                  disabled={!report.has_pdf || downloadingFormat !== null}
                  className="px-3.5 py-2 text-xs font-semibold text-gray-800 bg-white hover:bg-gray-50 border border-gray-300 disabled:opacity-50 rounded-lg"
                >
                  {downloadingFormat === 'pdf' ? 'Downloading PDF...' : 'Download PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownload('docx')}
                  disabled={!report.has_docx || downloadingFormat !== null}
                  className="px-3.5 py-2 text-xs font-semibold text-gray-800 bg-white hover:bg-gray-50 border border-gray-300 disabled:opacity-50 rounded-lg"
                >
                  {downloadingFormat === 'docx' ? 'Downloading DOCX...' : 'Download DOCX'}
                </button>
              </>
            )}
          </div>
        </div>

        {(report.status === 'queued' || report.status === 'generating') && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 text-xs flex items-center justify-between gap-3"
          >
            <span>
              Generation in progress ({statusSummary?.job_status || latestJob?.status || report.status})...
              This page will refresh automatically when ready.
            </span>
            <span className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin shrink-0" />
          </div>
        )}

        {report.status === 'failed' && latestJob?.error_message && (
          <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
            Last generation attempt failed: {latestJob.error_message}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200 flex items-center gap-6 overflow-x-auto">
        {(
          [
            { id: 'preview', label: 'Document Preview & Evidence' },
            { id: 'inputs', label: 'Inputs & Attachments' },
            { id: 'review', label: `Review & History (${reviews.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`pb-3 text-sm font-semibold border-b-2 whitespace-nowrap transition-colors ${
              activeTab === tab.id
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'preview' && (
        <ReportDocumentPreview
          snapshot={snapshot}
          evidence={evidence}
          missingFields={report.missing_fields || []}
        />
      )}

      {activeTab === 'inputs' && (
        <form onSubmit={handleSaveInputs} className="pro-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-gray-900">Report Inputs & Attachments</h2>
              <p className="text-xs text-gray-500">
                User-provided inputs and attachments are stored as unverified until reviewed.
              </p>
            </div>
            {!roleContext.canEdit && (
              <span className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                {roleContext.hasReviewedCurrentSnapshot
                  ? 'Reviewed snapshot is immutable — create a new revision to edit'
                  : `Read-only while status is '${report.status}'`}
              </span>
            )}
          </div>

          {inputError && (
            <div role="alert" className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {inputError}
            </div>
          )}

          <div>
            <label htmlFor="detail-title-input" className="block text-xs font-semibold text-gray-700 mb-1">
              Title
            </label>
            <input
              id="detail-title-input"
              type="text"
              value={inputTitle}
              disabled={!roleContext.canEdit}
              onChange={(e) => setInputTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg disabled:bg-gray-50"
            />
          </div>

          <div>
            <label htmlFor="detail-abstract-input" className="block text-xs font-semibold text-gray-700 mb-1">
              Abstract Note
            </label>
            <textarea
              id="detail-abstract-input"
              rows={3}
              value={abstractNote}
              disabled={!roleContext.canEdit}
              onChange={(e) => setAbstractNote(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg disabled:bg-gray-50"
            />
          </div>

          <div>
            <label htmlFor="detail-methodology-input" className="block text-xs font-semibold text-gray-700 mb-1">
              Methodology Note
            </label>
            <textarea
              id="detail-methodology-input"
              rows={3}
              value={methodologyNote}
              disabled={!roleContext.canEdit}
              onChange={(e) => setMethodologyNote(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg disabled:bg-gray-50"
            />
          </div>

          <div>
            <label htmlFor="detail-architecture-input" className="block text-xs font-semibold text-gray-700 mb-1">
              Architecture Note
            </label>
            <textarea
              id="detail-architecture-input"
              rows={3}
              value={architectureNote}
              disabled={!roleContext.canEdit}
              onChange={(e) => setArchitectureNote(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg disabled:bg-gray-50"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="detail-demo-url" className="block text-xs font-semibold text-gray-700 mb-1">
                Demo URL
              </label>
              <input
                id="detail-demo-url"
                type="url"
                value={demoUrl}
                disabled={!roleContext.canEdit}
                onChange={(e) => setDemoUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg disabled:bg-gray-50"
              />
            </div>
            <div>
              <label htmlFor="detail-repo-url" className="block text-xs font-semibold text-gray-700 mb-1">
                Repository URL
              </label>
              <input
                id="detail-repo-url"
                type="url"
                value={repoUrl}
                disabled={!roleContext.canEdit}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/..."
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg disabled:bg-gray-50"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-700">User Attachments</span>
              {roleContext.canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => [
                      ...prev,
                      { label: '', url: '', sourceType: 'screenshot' },
                    ])
                  }
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  + Add Attachment
                </button>
              )}
            </div>
            {attachments.map((att, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                <input
                  type="text"
                  placeholder="Label"
                  value={att.label}
                  disabled={!roleContext.canEdit}
                  onChange={(e) =>
                    setAttachments((prev) =>
                      prev.map((a, i) => (i === idx ? { ...a, label: e.target.value } : a))
                    )
                  }
                  className="px-2.5 py-1.5 text-xs border border-gray-300 rounded-lg disabled:bg-gray-50"
                />
                <input
                  type="url"
                  placeholder="https://..."
                  value={att.url}
                  disabled={!roleContext.canEdit}
                  onChange={(e) =>
                    setAttachments((prev) =>
                      prev.map((a, i) => (i === idx ? { ...a, url: e.target.value } : a))
                    )
                  }
                  className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-gray-300 rounded-lg disabled:bg-gray-50"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={att.sourceType}
                    disabled={!roleContext.canEdit}
                    onChange={(e) =>
                      setAttachments((prev) =>
                        prev.map((a, i) =>
                          i === idx
                            ? {
                                ...a,
                                sourceType: e.target.value as 'screenshot' | 'diagram' | 'external_link',
                              }
                            : a
                        )
                      )
                    }
                    className="flex-1 px-2 py-1.5 text-xs border border-gray-300 rounded-lg bg-white disabled:bg-gray-50"
                  >
                    <option value="screenshot">Screenshot</option>
                    <option value="diagram">Diagram</option>
                    <option value="external_link">External Link</option>
                  </select>
                  {roleContext.canEdit && (
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-xs text-rose-600 hover:text-rose-700"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {roleContext.canEdit && (
            <button
              type="submit"
              disabled={savingInputs}
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg"
            >
              {savingInputs ? 'Saving...' : 'Save Inputs'}
            </button>
          )}
        </form>
      )}

      {activeTab === 'review' && (
        <ReportReviewPanel
          report={report}
          reviews={reviews}
          approvedSnapshotVersion={approvedSnapshotVersion}
          callerRole={roleContext.effectiveRole}
          canSubmit={roleContext.canSubmit}
          canReview={roleContext.canReview}
          canRevise={roleContext.canRevise}
          onUpdated={loadAll}
        />
      )}
    </div>
  );
}
