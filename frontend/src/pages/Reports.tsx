import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as api from '../services/api';
import * as reportsService from '../services/reportsService';
import { ReportRow, ReportScopeType, ReportStatus } from '../types/reports';
import CompactTeamSelector from '../components/common/CompactTeamSelector';
import PrivacyVisibilityBadge, { PrivacyScope } from '../components/common/PrivacyVisibilityBadge';
import SearchField from '../components/common/SearchField';
import StatusBadge from '../components/common/StatusBadge';
import CreateReportModal, { UserTeamOption } from '../components/reports/CreateReportModal';

type ActiveTab = 'my_reports' | 'review_queue';

const STATUS_OPTIONS: Array<{ value: '' | ReportStatus; label: string }> = [
  { value: '', label: 'All Statuses' },
  { value: 'draft', label: 'Draft' },
  { value: 'queued', label: 'Queued' },
  { value: 'generating', label: 'Generating' },
  { value: 'ready', label: 'Ready' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'changes_requested', label: 'Changes Requested' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'failed', label: 'Failed' },
];

function mapScopeToPrivacy(scope: ReportScopeType): PrivacyScope {
  if (scope === 'individual') return 'private';
  if (scope === 'classroom') return 'coordinator';
  return 'team';
}

export default function Reports() {
  const navigate = useNavigate();

  const [teams, setTeams] = useState<UserTeamOption[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>('my_reports');
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'' | ReportScopeType>('');
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'' | ReportStatus>('');
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const hasReviewAuthority = useMemo(
    () => teams.some((t) => ['owner', 'admin', 'manager'].includes(t.role || '')),
    [teams]
  );

  useEffect(() => {
    let cancelled = false;
    api
      .getMyTeams()
      .then((res) => {
        if (cancelled) return;
        const list: UserTeamOption[] = Array.isArray(res.data?.data) ? res.data.data : [];
        setTeams(list);
      })
      .catch(() => {
        if (!cancelled) setTeams([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (activeTab === 'review_queue') {
        const queueStatus =
          statusFilter && ['submitted', 'changes_requested', 'approved', 'rejected'].includes(statusFilter)
            ? (statusFilter as 'submitted' | 'changes_requested' | 'approved' | 'rejected')
            : 'all';
        const data = await reportsService.getReviewQueue({
          status: queueStatus,
          scope: scopeFilter || undefined,
          teamId: teamFilter || undefined,
          limit: 50,
          offset: 0,
        });
        setReports(data);
      } else {
        const data = await reportsService.listReports({
          scope: scopeFilter || undefined,
          teamId: teamFilter || undefined,
          status: statusFilter || undefined,
          limit: 50,
          offset: 0,
        });
        setReports(data);
      }
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.message || 'Failed to load reports');
    } finally {
      setLoading(false);
    }
  }, [activeTab, scopeFilter, teamFilter, statusFilter]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter((r) => r.title.toLowerCase().includes(q));
  }, [reports, searchQuery]);

  const kpis = useMemo(() => {
    const total = filteredReports.length;
    const readyOrApproved = filteredReports.filter(
      (r) => r.status === 'ready' || r.status === 'approved'
    ).length;
    const pendingReview = filteredReports.filter((r) => r.status === 'submitted').length;
    const needsAttention = filteredReports.filter(
      (r) => r.status === 'changes_requested' || r.status === 'rejected' || r.status === 'failed'
    ).length;
    return { total, readyOrApproved, pendingReview, needsAttention };
  }, [filteredReports]);

  const teamNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of teams) {
      map.set(t.team_id, t.team_name);
    }
    return map;
  }, [teams]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Report Intelligence</h1>
          <p className="text-sm text-gray-500 mt-1">
            Generate, review, and download evidence-backed individual, team, and classroom reports.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsCreateOpen(true)}
          className="inline-flex items-center justify-center px-4 py-2.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs transition-colors"
        >
          + New Report
        </button>
      </div>

      {/* KPI Strip derived from fetched list */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="pro-card p-4">
          <p className="text-xs font-medium text-gray-500">Listed Reports</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{kpis.total}</p>
        </div>
        <div className="pro-card p-4">
          <p className="text-xs font-medium text-gray-500">Ready / Approved</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">{kpis.readyOrApproved}</p>
        </div>
        <div className="pro-card p-4">
          <p className="text-xs font-medium text-gray-500">Submitted for Review</p>
          <p className="text-2xl font-bold text-violet-700 mt-1">{kpis.pendingReview}</p>
        </div>
        <div className="pro-card p-4">
          <p className="text-xs font-medium text-gray-500">Needs Attention</p>
          <p className="text-2xl font-bold text-amber-700 mt-1">{kpis.needsAttention}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200 flex items-center gap-6">
        <button
          type="button"
          onClick={() => setActiveTab('my_reports')}
          className={`pb-3 text-sm font-semibold border-b-2 transition-colors ${
            activeTab === 'my_reports'
              ? 'border-indigo-600 text-indigo-600'
              : 'border-transparent text-gray-500 hover:text-gray-800'
          }`}
        >
          My & Team Reports
        </button>
        {hasReviewAuthority && (
          <button
            type="button"
            onClick={() => setActiveTab('review_queue')}
            className={`pb-3 text-sm font-semibold border-b-2 transition-colors ${
              activeTab === 'review_queue'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            Review Queue
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="pro-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-center">
        <SearchField
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search report title..."
          ariaLabel="Search reports"
        />

        <select
          aria-label="Filter by scope"
          value={scopeFilter}
          onChange={(e) => setScopeFilter(e.target.value as '' | ReportScopeType)}
          className="px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">All Scopes</option>
          <option value="individual">Individual</option>
          <option value="team">Team</option>
          <option value="classroom">Classroom</option>
        </select>

        <div className="flex items-center gap-2">
          <div className="flex-1">
            <CompactTeamSelector
              teams={teams}
              selectedTeamId={teamFilter}
              onSelectTeam={(t) => setTeamFilter(t.team_id)}
              placeholder="All teams / classrooms"
              compact
            />
          </div>
          {teamFilter && (
            <button
              type="button"
              onClick={() => setTeamFilter(null)}
              className="px-2 py-1.5 text-xs text-gray-500 hover:text-gray-800 border border-gray-200 rounded-lg"
              aria-label="Clear team filter"
            >
              Clear
            </button>
          )}
        </div>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as '' | ReportStatus)}
          className="px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value || 'all'} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Content */}
      {loading ? (
        <div className="space-y-3" role="status" aria-label="Loading reports">
          {[1, 2, 3].map((n) => (
            <div key={n} className="pro-card p-5 animate-pulse space-y-2.5">
              <div className="h-4 bg-gray-200 rounded w-1/3" />
              <div className="h-3 bg-gray-100 rounded w-1/2" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="pro-card p-8 text-center space-y-3" role="alert">
          <p className="text-sm font-medium text-rose-700">{error}</p>
          <button
            type="button"
            onClick={() => void loadReports()}
            className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
          >
            Retry
          </button>
        </div>
      ) : filteredReports.length === 0 ? (
        <div className="pro-card p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-gray-800">
            {activeTab === 'review_queue'
              ? 'No reports awaiting your review'
              : 'No reports match the selected filters'}
          </p>
          <p className="text-xs text-gray-500">
            {activeTab === 'review_queue'
              ? 'Submitted reports from your teams or classrooms will appear here.'
              : 'Create a new report draft to snapshot workspace progress and generate IEEE PDF/DOCX documents.'}
          </p>
          {activeTab === 'my_reports' && (
            <button
              type="button"
              onClick={() => setIsCreateOpen(true)}
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
            >
              + New Report
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredReports.map((report) => (
            <button
              key={report.report_id}
              type="button"
              onClick={() => navigate(`/reports/${report.report_id}`)}
              className="w-full text-left pro-card-hover p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-gray-900 truncate">{report.title}</span>
                  <StatusBadge status={report.status} />
                  <PrivacyVisibilityBadge scope={mapScopeToPrivacy(report.scope_type)} />
                  <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-gray-100 text-gray-700 border border-gray-200">
                    v{report.current_snapshot_version}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                  <span className="capitalize">{report.scope_type} scope</span>
                  <span>{teamNameMap.get(report.team_id) || 'Team'}</span>
                  <span>
                    Period: {report.period_start} – {report.period_end}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs text-gray-500 shrink-0">
                <span>Updated {new Date(report.updated_at).toLocaleDateString()}</span>
                <span className="text-indigo-600 font-semibold">Open →</span>
              </div>
            </button>
          ))}
        </div>
      )}

      <CreateReportModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        teams={teams}
        onCreated={() => {
          void loadReports();
        }}
      />
    </div>
  );
}
