import React, { useEffect, useMemo, useState } from 'react';
import * as api from '../../services/api';
import * as reportsService from '../../services/reportsService';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { ReportRow, ReportScopeType } from '../../types/reports';
import CompactTeamSelector, { TeamOption } from '../common/CompactTeamSelector';
import PrivacyVisibilityBadge from '../common/PrivacyVisibilityBadge';

export interface UserTeamOption extends TeamOption {
  role?: string;
}

interface TeamMemberOption {
  user_id: string;
  full_name: string;
  email?: string;
  role: string;
}

interface CreateReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  teams: UserTeamOption[];
  onCreated: (report: ReportRow) => void;
}

export function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDefaultPeriod(): { start: string; end: string } {
  const end = new Date();
  const start = new Date();
  start.setDate(end.getDate() - 6);
  return { start: toLocalIsoDate(start), end: toLocalIsoDate(end) };
}

export const CreateReportModal: React.FC<CreateReportModalProps> = ({
  isOpen,
  onClose,
  teams,
  onCreated,
}) => {
  const { user } = useAuth();
  const toast = useToast();
  const defaults = useMemo(() => getDefaultPeriod(), []);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [scopeType, setScopeType] = useState<ReportScopeType>('team');
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [members, setMembers] = useState<TeamMemberOption[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [subjectUserId, setSubjectUserId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [periodStart, setPeriodStart] = useState(defaults.start);
  const [periodEnd, setPeriodEnd] = useState(defaults.end);
  const [includePrivateLogs, setIncludePrivateLogs] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const classroomTeams = useMemo(
    () =>
      teams.filter(
        (t) => t.team_type === 'classroom' && (!t.role || t.role === 'owner' || t.role === 'admin')
      ),
    [teams]
  );

  const eligibleTeams = useMemo(() => {
    if (scopeType === 'classroom') return classroomTeams;
    return teams.filter((t) => !t.role || t.role !== 'viewer');
  }, [scopeType, teams, classroomTeams]);

  const selectedTeam = useMemo(
    () => eligibleTeams.find((t) => t.team_id === selectedTeamId) || null,
    [eligibleTeams, selectedTeamId]
  );

  const isLeaderInSelectedTeam = useMemo(() => {
    if (!selectedTeam?.role) return false;
    return ['owner', 'admin', 'manager'].includes(selectedTeam.role);
  }, [selectedTeam]);

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setScopeType('team');
    setTitle('');
    setPeriodStart(defaults.start);
    setPeriodEnd(defaults.end);
    setIncludePrivateLogs(false);
    setValidationError(null);
    setSubmitting(false);
  }, [isOpen, defaults.start, defaults.end]);

  useEffect(() => {
    if (!isOpen) return;
    if (eligibleTeams.length > 0 && !eligibleTeams.some((t) => t.team_id === selectedTeamId)) {
      setSelectedTeamId(eligibleTeams[0].team_id);
    } else if (eligibleTeams.length === 0) {
      setSelectedTeamId(null);
    }
  }, [isOpen, eligibleTeams, selectedTeamId]);

  useEffect(() => {
    if (!isOpen || scopeType !== 'individual' || !selectedTeamId) {
      setMembers([]);
      return;
    }
    let cancelled = false;
    setLoadingMembers(true);
    api
      .getTeamMembers(selectedTeamId)
      .then((res) => {
        if (cancelled) return;
        const list: TeamMemberOption[] = Array.isArray(res.data?.data) ? res.data.data : [];
        setMembers(list);
        const selfMember = list.find((m) => m.user_id === user?.user_id);
        if (selfMember) {
          setSubjectUserId(selfMember.user_id);
        } else if (list.length > 0 && isLeaderInSelectedTeam) {
          setSubjectUserId(list[0].user_id);
        } else {
          setSubjectUserId('');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMembers([]);
          setSubjectUserId(user?.user_id || '');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMembers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, scopeType, selectedTeamId, user?.user_id, isLeaderInSelectedTeam]);

  useEffect(() => {
    if (scopeType !== 'individual' || subjectUserId !== user?.user_id) {
      setIncludePrivateLogs(false);
    }
  }, [scopeType, subjectUserId, user?.user_id]);

  if (!isOpen) return null;

  const validateStep2 = (): string | null => {
    if (!selectedTeamId) {
      return 'Please select a valid team or classroom.';
    }
    if (scopeType === 'individual') {
      if (!subjectUserId) {
        return 'Please select a valid team member as the report subject.';
      }
      if (members.length > 0 && !members.some((m) => m.user_id === subjectUserId)) {
        return 'Selected subject must be an active member of the selected team.';
      }
    }
    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3 || trimmedTitle.length > 250) {
      return 'Report title must be between 3 and 250 characters.';
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
      return 'Start and end dates must be valid YYYY-MM-DD dates.';
    }
    const start = new Date(`${periodStart}T00:00:00Z`);
    const end = new Date(`${periodEnd}T00:00:00Z`);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return 'Invalid calendar date selected.';
    }
    if (end < start) {
      return 'Period end date must be on or after the start date.';
    }
    const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays > 366) {
      return 'Reporting period cannot exceed 366 days.';
    }
    const todayStr = toLocalIsoDate(new Date());
    if (periodEnd > todayStr) {
      return 'Period end date cannot be in the future.';
    }
    return null;
  };

  const handleNext = () => {
    setValidationError(null);
    if (step === 1) {
      if (eligibleTeams.length === 0) {
        setValidationError(
          scopeType === 'classroom'
            ? 'You need classroom owner or admin access to create a classroom report.'
            : 'You need an active writable team membership to create a report.'
        );
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      const err = validateStep2();
      if (err) {
        setValidationError(err);
        return;
      }
      setStep(3);
    }
  };

  const handleCreate = async () => {
    if (submitting) return;
    const err = validateStep2();
    if (err) {
      setValidationError(err);
      setStep(2);
      return;
    }

    setSubmitting(true);
    setValidationError(null);
    try {
      const created = await reportsService.createReport({
        scopeType,
        teamId: selectedTeamId!,
        subjectUserId: scopeType === 'individual' ? subjectUserId : undefined,
        format: 'ieee',
        title: title.trim(),
        periodStart,
        periodEnd,
        includePrivateLogs:
          scopeType === 'individual' && subjectUserId === user?.user_id ? includePrivateLogs : false,
      });
      toast.success('Report draft created', 'Report Intelligence');
      onCreated(created);
      onClose();
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || 'Failed to create report draft';
      setValidationError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const selectedSubject = members.find((m) => m.user_id === subjectUserId);

  return (
    <div
      className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-report-modal-title"
    >
      <div className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 id="create-report-modal-title" className="text-lg font-bold text-gray-900">
              Create New Report
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">Step {step} of 3 · IEEE Standard Format</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        <div className="p-6 space-y-5">
          {validationError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm"
            >
              {validationError}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <p className="text-sm font-medium text-gray-700">Select Report Scope</p>
              <div className="grid grid-cols-1 gap-3">
                {(
                  [
                    {
                      value: 'individual' as const,
                      label: 'Individual Report',
                      desc: 'Personal or member-specific contribution and execution summary.',
                      privacy: 'private' as const,
                      disabled: false,
                    },
                    {
                      value: 'team' as const,
                      label: 'Team Report',
                      desc: 'Shared team sprint progress, tasks, goals, and blockers.',
                      privacy: 'team' as const,
                      disabled: false,
                    },
                    {
                      value: 'classroom' as const,
                      label: 'Classroom Report',
                      desc: 'Coordinator-level report across a classroom and its sub-teams.',
                      privacy: 'coordinator' as const,
                      disabled: classroomTeams.length === 0,
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={opt.disabled}
                    onClick={() => {
                      setScopeType(opt.value);
                      setValidationError(null);
                    }}
                    className={`text-left p-4 rounded-xl border transition-all ${
                      scopeType === opt.value
                        ? 'border-indigo-600 bg-indigo-50/40 ring-2 ring-indigo-500/20'
                        : 'border-gray-200 hover:border-gray-300 bg-white'
                    } ${opt.disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-gray-900">{opt.label}</span>
                      <PrivacyVisibilityBadge scope={opt.privacy} />
                    </div>
                    <p className="text-xs text-gray-500 mt-1">{opt.desc}</p>
                    {opt.disabled && (
                      <p className="text-[11px] text-amber-700 mt-1">
                        Requires classroom owner or admin role.
                      </p>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5">
                  {scopeType === 'classroom' ? 'Classroom' : 'Team / Classroom'}
                </label>
                <CompactTeamSelector
                  teams={eligibleTeams}
                  selectedTeamId={selectedTeamId}
                  onSelectTeam={(t) => setSelectedTeamId(t.team_id)}
                  placeholder="Select team..."
                />
              </div>

              {scopeType === 'individual' && (
                <div>
                  <label
                    htmlFor="report-subject-select"
                    className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5"
                  >
                    Report Subject
                  </label>
                  {loadingMembers ? (
                    <p className="text-xs text-gray-500 py-2">Loading team members...</p>
                  ) : (
                    <select
                      id="report-subject-select"
                      value={subjectUserId}
                      onChange={(e) => setSubjectUserId(e.target.value)}
                      disabled={!isLeaderInSelectedTeam && members.some((m) => m.user_id === user?.user_id)}
                      className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {members
                        .filter((m) => isLeaderInSelectedTeam || m.user_id === user?.user_id)
                        .map((m) => (
                          <option key={m.user_id} value={m.user_id}>
                            {m.full_name} ({m.role})
                          </option>
                        ))}
                    </select>
                  )}
                </div>
              )}

              <div>
                <label
                  htmlFor="report-title-input"
                  className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5"
                >
                  Report Title
                </label>
                <input
                  id="report-title-input"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={250}
                  placeholder="e.g. Sprint 4 Engineering Progress Report"
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="report-period-start"
                    className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5"
                  >
                    Period Start
                  </label>
                  <input
                    id="report-period-start"
                    type="date"
                    value={periodStart}
                    onChange={(e) => setPeriodStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="report-period-end"
                    className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1.5"
                  >
                    Period End
                  </label>
                  <input
                    id="report-period-end"
                    type="date"
                    value={periodEnd}
                    max={toLocalIsoDate(new Date())}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {scopeType === 'individual' && subjectUserId === user?.user_id && (
                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includePrivateLogs}
                    onChange={(e) => setIncludePrivateLogs(e.target.checked)}
                    className="mt-0.5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="text-xs text-gray-700">
                    <strong className="font-semibold text-gray-900 block">
                      Include my private daily logs (opt-in)
                    </strong>
                    Only available for your own individual report. Private logs are never visible in team or classroom reports.
                  </span>
                </label>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3 bg-gray-50 rounded-xl p-4 border border-gray-200 text-sm">
              <h3 className="font-semibold text-gray-900">Review Report Configuration</h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-gray-500">Title</dt>
                  <dd className="font-semibold text-gray-900 mt-0.5">{title.trim()}</dd>
                </div>
                <div>
                  <dt className="text-gray-500">Scope & Format</dt>
                  <dd className="font-semibold text-gray-900 mt-0.5 capitalize">
                    {scopeType} · IEEE
                  </dd>
                </div>
                <div>
                  <dt className="text-gray-500">Team / Classroom</dt>
                  <dd className="font-semibold text-gray-900 mt-0.5">{selectedTeam?.team_name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-gray-500">Reporting Period</dt>
                  <dd className="font-semibold text-gray-900 mt-0.5">
                    {periodStart} to {periodEnd}
                  </dd>
                </div>
                {scopeType === 'individual' && (
                  <div>
                    <dt className="text-gray-500">Subject</dt>
                    <dd className="font-semibold text-gray-900 mt-0.5">
                      {selectedSubject?.full_name || user?.full_name || 'Current User'}
                    </dd>
                  </div>
                )}
                {scopeType === 'individual' && subjectUserId === user?.user_id && (
                  <div>
                    <dt className="text-gray-500">Private Daily Logs</dt>
                    <dd className="font-semibold text-gray-900 mt-0.5">
                      {includePrivateLogs ? 'Included (opt-in)' : 'Excluded'}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-gray-50 border-t border-gray-200 flex items-center justify-between">
          <button
            type="button"
            onClick={() => (step === 1 ? onClose() : setStep((s) => (s === 3 ? 2 : 1)))}
            disabled={submitting}
            className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg"
          >
            {step === 1 ? 'Cancel' : 'Back'}
          </button>

          {step < 3 ? (
            <button
              type="button"
              onClick={handleNext}
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCreate}
              disabled={submitting}
              className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg"
            >
              {submitting ? 'Creating Draft...' : 'Create Draft'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default CreateReportModal;
