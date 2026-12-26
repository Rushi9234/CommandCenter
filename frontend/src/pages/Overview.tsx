import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import * as api from '../services/api';
import { useRealtime, type RealtimeEvent } from '../hooks/useRealtime';
import pulseService, { PulseItem } from '../services/pulseService';
import ClassroomCoordinatorDashboard from '../components/ClassroomCoordinatorDashboard';
import TeamLeaderWorklogDashboard from '../components/TeamLeaderWorklogDashboard';
import MemberDetailView from '../components/MemberDetailView';
import AssignWorkModal from '../components/AssignWorkModal';
import AIAssistantDrawer from '../components/ai/AIAssistantDrawer';
import CompactCalendarWidget from '../components/CompactCalendarWidget';
import { useUITheme } from '../hooks/useUITheme';
import LivingCommandCenterPanel from '../components/LivingCommandCenterPanel';
import AttentionActionCenter from '../components/AttentionActionCenter';
import WorkPulseFeed from '../components/WorkPulseFeed';
import PendingApprovalsCard from '../components/PendingApprovalsCard';
import { InteractiveTaskDonut } from '../components/charts/InteractiveCharts';
import { KpiCard, PageHeader, SubTabs, EmptyStateCard } from '../components/common/DesignSystem';

export interface ClassOverviewCardData {
  class_id: string;
  class_name: string;
  description: string | null;
  total_teams: number;
  total_members: number;
  total_tasks: number;
  completed_tasks: number;
  open_blockers: number;
  completion_rate: number;
  status_badge: string;
  badge_class: string;
}

type OverviewSubtab = 'action-center' | 'pulse' | 'analytics';

const SVGFileText = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
  </svg>
);

const SVGUsers = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M23 21v-2a4 4 0 00-3-3.87" />
    <path d="M16 3.13a4 4 0 010 7.75" />
  </svg>
);

const SVGFolderKanban = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
  </svg>
);

const SVGTarget = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="12" cy="12" r="1" />
  </svg>
);

function formatRelativeTime(dateStr: string): string {
  if (!dateStr) return 'Just now';
  const now = new Date();
  const date = new Date(dateStr);
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function getInitials(name: string | null): string {
  if (!name) return 'CC';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export default function Overview() {
  const { user } = useAuth();
  const { uiTheme } = useUITheme();
  const { success: showToastSuccess, error: showToastError } = useToast();
  const params = useParams<{ classId?: string; teamId?: string; memberId?: string }>();
  const navigate = useNavigate();

  const [activeSubtab, setActiveSubtab] = useState<OverviewSubtab>('action-center');
  const [selectedMatrixClassId, setSelectedMatrixClassId] = useState<string>('');

  // Root Overview state
  const [classesList, setClassesList] = useState<ClassOverviewCardData[]>([]);
  const [myTeams, setMyTeams] = useState<any[]>([]);
  const [assignedTasks, setAssignedTasks] = useState<any[]>([]);
  const [allWorkspaceTasks, setAllWorkspaceTasks] = useState<any[]>([]);
  const [myProjects, setMyProjects] = useState<any[]>([]);
  const [myGoals, setMyGoals] = useState<any[]>([]);
  const [recentActivity, setRecentActivity] = useState<PulseItem[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Quick Daily Check-in inside Pulse subtab
  const [quickLogText, setQuickLogText] = useState('');
  const [submittingQuickLog, setSubmittingQuickLog] = useState(false);

  // Active Context Names for Breadcrumb Navigation
  const [activeClassName, setActiveClassName] = useState<string | null>(null);
  const [activeTeamName, setActiveTeamName] = useState<string | null>(null);
  const [activeMemberName, setActiveMemberName] = useState<string | null>(null);

  // Member Dashboard Data
  const [memberDetail, setMemberDetail] = useState<any | null>(null);
  const [memberTasks, setMemberTasks] = useState<any[]>([]);
  const [memberDailySubmissions, setMemberDailySubmissions] = useState<any[]>([]);
  const [memberBlockers, setMemberBlockers] = useState<any[]>([]);
  const [memberLoading, setMemberLoading] = useState(false);

  // Modals / Drawers
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);

  const isOwnerOrCoordinator =
    user?.role === 'owner' ||
    user?.role === 'coordinator' ||
    user?.role === 'admin' ||
    myTeams.some((t) => t.team_type === 'classroom' && (!t.my_role || ['owner', 'admin', 'manager'].includes(t.my_role)));

  // Role-based access check: Coordinator UI sections show strictly based on authenticated role/team permissions.
  const showCoordinatorView = isOwnerOrCoordinator;

  useEffect(() => {
    loadRootData();
  }, [user?.user_id]);

  useRealtime((event: RealtimeEvent) => {
    if (
      event.type.startsWith('task.') ||
      event.type.startsWith('blocker.') ||
      event.type.startsWith('project.') ||
      event.type.startsWith('team.') ||
      event.type.startsWith('goal.') ||
      event.type.startsWith('notification.') ||
      event.type.startsWith('submission.') ||
      event.type.startsWith('worklog.')
    ) {
      void loadRootData();
    }
  });

  useEffect(() => {
    if (params.memberId && params.teamId) {
      loadMemberDashboardData(params.teamId, params.memberId);
    }
  }, [params.memberId, params.teamId]);

  const loadRootData = async () => {
    setLoadingOverview(true);
    setOverviewError(null);
    try {
      const teamsRes = await api.getMyTeams();
      const allMyTeams = teamsRes?.data?.data || [];
      setMyTeams(allMyTeams);

      let allMyProjects: any[] = [];
      try {
        const projRes = await api.getMyProjects();
        allMyProjects = projRes?.data?.data || [];
        setMyProjects(allMyProjects);
      } catch {
        setMyProjects([]);
      }

      try {
        if (typeof api.getGoals === 'function') {
          const goalsRes = await api.getGoals();
          setMyGoals(goalsRes?.data?.data || []);
        }
      } catch {
        setMyGoals([]);
      }

      try {
        if (allMyProjects.length > 0 && typeof api.getProjectTasks === 'function') {
          const taskArrays = await Promise.all(
            allMyProjects.map((p: any) =>
              api.getProjectTasks(p.project_id).then((r: any) => r?.data?.data || []).catch(() => [])
            )
          );
          const allTasks = taskArrays.flat();
          setAllWorkspaceTasks(allTasks);
          const myAssigned = allTasks.filter((t: any) => t.owner === user?.user_id);
          setAssignedTasks(myAssigned);
        }
      } catch {
        setAllWorkspaceTasks([]);
        setAssignedTasks([]);
      }

      try {
        if (pulseService && typeof pulseService.getIndividualPulse === 'function') {
          const pulseRes = await pulseService.getIndividualPulse({ limit: 5 });
          if (pulseRes && Array.isArray(pulseRes.events)) {
            setRecentActivity(pulseRes.events);
          }
        }
      } catch {
        setRecentActivity([]);
      }

      const classrooms = allMyTeams.filter((t: any) => t.team_type === 'classroom');
      const classCards: ClassOverviewCardData[] = await Promise.all(
        classrooms.map(async (cls: any) => {
          try {
            const dashRes = await api.getContextDashboard(cls.team_id);
            const data = dashRes?.data?.data || {};
            const teams = data.teams || [];
            const summary = data.summary || {};

            const totalTasks = teams.reduce((acc: number, t: any) => acc + (t.task_progress?.total || 0), 0);
            const completedTasks = teams.reduce((acc: number, t: any) => acc + (t.task_progress?.completed || 0), 0);
            const openBlockers = teams.reduce((acc: number, t: any) => acc + (t.open_blocker_count || 0), 0);
            const totalMembers = teams.reduce((acc: number, t: any) => acc + (t.member_count || 0), 0);
            const rate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

            let badge = 'On Track';
            let badgeClass = 'cc-pill-green';
            if (openBlockers > 1) {
              badge = 'At Risk';
              badgeClass = 'cc-pill-red';
            } else if (openBlockers > 0 || summary.needs_attention_count > 0) {
              badge = 'Needs Attention';
              badgeClass = 'cc-pill-amber';
            }

            return {
              class_id: cls.team_id,
              class_name: cls.team_name,
              description: cls.description,
              total_teams: summary.total_teams || teams.length,
              total_members: totalMembers,
              total_tasks: totalTasks,
              completed_tasks: completedTasks,
              open_blockers: openBlockers,
              completion_rate: rate,
              status_badge: badge,
              badge_class: badgeClass,
            };
          } catch {
            return {
              class_id: cls.team_id,
              class_name: cls.team_name,
              description: cls.description,
              total_teams: 0,
              total_members: 0,
              total_tasks: 0,
              completed_tasks: 0,
              open_blockers: 0,
              completion_rate: 0,
              status_badge: 'Active Context',
              badge_class: 'cc-pill-slate',
            };
          }
        })
      );
      setClassesList(classCards);
      if (classCards.length > 0 && !selectedMatrixClassId) {
        setSelectedMatrixClassId(classCards[0].class_id);
      }
    } catch (err: any) {
      console.error('Failed to load root overview data:', err);
      setOverviewError(err.response?.data?.error || 'Failed to load overview data');
    } finally {
      setLoadingOverview(false);
    }
  };

  const loadMemberDashboardData = async (teamId: string, memberId: string) => {
    setMemberLoading(true);
    try {
      const [membersRes, worklogRes] = await Promise.all([
        api.getTeamMembers(teamId),
        api.getWorklog(teamId),
      ]);

      const members = membersRes.data?.data || [];
      const worklog = worklogRes.data?.data || {};

      const targetMember =
        members.find((m: any) => m.user_id === memberId) ||
        worklog.member_summary?.find((m: any) => m.user_id === memberId);

      if (targetMember) {
        setActiveMemberName(targetMember.full_name || targetMember.username);
        setMemberDetail({
          user_id: targetMember.user_id,
          full_name: targetMember.full_name || targetMember.username,
          username: targetMember.username,
          role: targetMember.role || 'member',
          avatar_url: targetMember.avatar_url,
          tasks: targetMember.tasks || { assigned: 0, in_progress: 0, completed: 0, remaining: 0 },
        });
      }

      const tasks = (worklog.work_items?.tasks || []).filter((t: any) => t.owner === memberId);
      const submissions = (worklog.work_items?.daily_work_submissions || []).filter((s: any) => s.user_id === memberId);
      const blockers = (worklog.work_items?.blockers || []).filter((b: any) => b.user_id === memberId);

      setMemberTasks(tasks);
      setMemberDailySubmissions(submissions);
      setMemberBlockers(blockers);
    } catch (err) {
      console.error('Failed to load member dashboard data:', err);
    } finally {
      setMemberLoading(false);
    }
  };

  const handleQuickPulseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickLogText.trim();
    if (text.length < 10) {
      showToastError('Please enter at least 10 characters for your work log.');
      return;
    }
    setSubmittingQuickLog(true);
    try {
      await api.createLog(text);
      setQuickLogText('');
      showToastSuccess('Work log submitted!');
      void loadRootData();
    } catch (err: any) {
      showToastError(err.response?.data?.error || 'Failed to submit work log');
    } finally {
      setSubmittingQuickLog(false);
    }
  };

  const handleExportAudit = async () => {
    const targetTeam = classesList[0]
      ? { team_id: classesList[0].class_id, team_name: classesList[0].class_name }
      : myTeams[0];
    if (!targetTeam) {
      showToastError('Join or create a team first to export an audit report.');
      return;
    }
    try {
      await api.downloadAuditReportCsv(targetTeam.team_id, targetTeam.team_name);
      showToastSuccess(`Audit CSV exported for ${targetTeam.team_name}`);
    } catch (err: any) {
      showToastError(err.response?.data?.error || 'Failed to export audit report');
    }
  };

  const activeClassId = params.classId;
  const activeTeamId = params.teamId;
  const activeMemberId = params.memberId;

  const currentHour = new Date().getHours();
  const timeOfDay = currentHour < 12 ? 'morning' : currentHour < 18 ? 'afternoon' : 'evening';
  const userName = user?.full_name || user?.username || 'User';
  const formattedDate = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const inProgressTasksCount = assignedTasks.filter((t) => t.status === 'in_progress' || t.status === 'review').length;
  const totalMembersCount = myTeams.reduce((acc, t) => acc + (t.member_count || 1), 0);
  const activeProjectsCount = myProjects.filter((p) => p.status !== 'completed' && p.status !== 'archived').length;
  const onTrackGoalsCount = myGoals.filter(
    (g) => g.status === 'in_progress' || g.status === 'approved' || g.status === 'active'
  ).length;

  const totalOpenBlockers = classesList.reduce((acc, c) => acc + (c.open_blockers || 0), 0);
  const atRiskClass = classesList.find((c) => c.open_blockers > 0);

  // Task breakdown across accessible workspace tasks (for Analytics Donut)
  const taskStats = allWorkspaceTasks.reduce(
    (acc, t) => {
      if (t.status === 'done') acc.completed += 1;
      else if (t.status === 'in_progress') acc.inProgress += 1;
      else if (t.status === 'review' || t.status === 'pending') acc.pendingReview += 1;
      else acc.todo += 1;
      return acc;
    },
    { completed: 0, inProgress: 0, pendingReview: 0, todo: 0 }
  );

  return (
    <div className="min-h-full pb-12" data-testid="overview-page" data-ui-theme={uiTheme}>
      {/* Contextual Breadcrumb Bar */}
      <div className="bg-white/90 backdrop-blur-xs border-b border-slate-200/80 px-4 sm:px-8 py-2.5 text-xs sticky top-0 z-20">
        <div className="max-w-clean mx-auto flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap font-medium text-slate-600">
            <Link
              to="/overview"
              className={`hover:text-blue-600 transition-colors flex items-center gap-1.5 px-2.5 py-1 rounded-lg ${
                !activeClassId && !activeTeamId
                  ? 'bg-blue-50 text-blue-700 font-semibold border border-blue-200/70'
                  : 'text-slate-600'
              }`}
              data-testid="breadcrumb-overview"
            >
              Overview
            </Link>

            {activeClassId && (
              <>
                <span className="text-slate-400">/</span>
                <Link
                  to={`/classes/${activeClassId}`}
                  className={`hover:text-blue-600 transition-colors flex items-center gap-1.5 px-2.5 py-1 rounded-lg ${
                    !activeTeamId
                      ? 'bg-blue-50 text-blue-700 font-semibold border border-blue-200/70'
                      : 'text-slate-700'
                  }`}
                  data-testid="breadcrumb-class"
                >
                  {activeClassName || 'Classroom'}
                </Link>
              </>
            )}

            {activeTeamId && (
              <>
                <span className="text-slate-400">/</span>
                <Link
                  to={activeClassId ? `/classes/${activeClassId}/teams/${activeTeamId}` : `/teams/${activeTeamId}`}
                  className={`hover:text-blue-600 transition-colors flex items-center gap-1.5 px-2.5 py-1 rounded-lg ${
                    !activeMemberId
                      ? 'bg-blue-50 text-blue-700 font-semibold border border-blue-200/70'
                      : 'text-slate-700'
                  }`}
                  data-testid="breadcrumb-team"
                >
                  {activeTeamName || 'Team'}
                </Link>
              </>
            )}

            {activeMemberId && (
              <>
                <span className="text-slate-400">/</span>
                <span
                  className="bg-blue-50 text-blue-700 font-semibold px-2.5 py-1 rounded-lg border border-blue-200/70"
                  data-testid="breadcrumb-member"
                >
                  {activeMemberName || 'Member'}
                </span>
              </>
            )}
          </div>

          <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">{formattedDate}</span>
        </div>
      </div>

      <div className="max-w-clean mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-8 lg:pb-14 space-y-5 sm:space-y-6">
        {/* LEVEL 4: MEMBER DASHBOARD VIEW */}
        {activeMemberId && activeTeamId ? (
          memberLoading ? (
            <div className="cc-card p-12 text-center text-slate-500 text-sm">Loading member dashboard details...</div>
          ) : memberDetail ? (
            <MemberDetailView
              member={memberDetail}
              teamName={activeTeamName || 'Team'}
              parentTeamName={activeClassName || undefined}
              tasks={memberTasks}
              dailySubmissions={memberDailySubmissions}
              blockers={memberBlockers}
              onBackToTeam={() =>
                navigate(activeClassId ? `/classes/${activeClassId}/teams/${activeTeamId}` : `/teams/${activeTeamId}`)
              }
            />
          ) : (
            <div className="cc-card p-8 text-center text-rose-600 text-sm font-medium">
              Member details not found or access restricted.
            </div>
          )
        ) : activeTeamId ? (
          /* LEVEL 3: TEAM DASHBOARD VIEW */
          <TeamLeaderWorklogDashboard
            teamId={activeTeamId}
            teamName={activeTeamName || 'Team Dashboard'}
            parentTeamName={activeClassName || undefined}
            onBackToClassroom={activeClassId ? () => navigate(`/classes/${activeClassId}`) : undefined}
            onSelectMember={(mId) => {
              navigate(
                activeClassId
                  ? `/classes/${activeClassId}/teams/${activeTeamId}/members/${mId}`
                  : `/teams/${activeTeamId}/members/${mId}`
              );
            }}
          />
        ) : activeClassId ? (
          /* LEVEL 2: CLASS OVERVIEW VIEW */
          <ClassroomCoordinatorDashboard
            contextTeamId={activeClassId}
            onSelectTeam={(tId, tName) => {
              setActiveTeamName(tName);
              navigate(`/classes/${activeClassId}/teams/${tId}`);
            }}
          />
        ) : (
          /* LEVEL 1: ROOT OVERVIEW — 3-TIER DEPTH + 3 SUBTABS */
          <div data-testid="root-overview">
            <PageHeader
              title={showCoordinatorView ? 'Cohort & Workspace Overview' : `Good ${timeOfDay}, ${userName}`}
              subtitle={
                showCoordinatorView
                  ? 'Real-time work verification, sprint velocity & team attention triage across your workspace.'
                  : 'Your assigned tasks, team activity, deadlines, and goal progress.'
              }
              actions={
                <>
                  <button type="button" onClick={handleExportAudit} className="btn-secondary">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    Export Audit
                  </button>
                  <button type="button" onClick={() => setIsAssignModalOpen(true)} className="btn-primary">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <line x1="12" y1="5" x2="12" y2="19" />
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                    Assign Work
                  </button>
                </>
              }
            />

            <SubTabs<OverviewSubtab>
              activeTab={activeSubtab}
              onChange={setActiveSubtab}
              tabs={[
                {
                  id: 'action-center',
                  label: 'Action Center',
                  badge: assignedTasks.length + totalOpenBlockers || undefined,
                },
                { id: 'pulse', label: 'Work Activity & Pulse' },
                { id: 'analytics', label: 'Analytics & Velocity Matrix' },
              ]}
            />

            {/* SUBTAB A: ACTION CENTER */}
            {activeSubtab === 'action-center' && (
              <div className="space-y-4 sm:space-y-6">
                {/* 4 Pastel KPI Summary Cards (2x2 compact grid on mobile, 4-col on desktop) */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                  <KpiCard
                    label="My Tasks"
                    value={assignedTasks.length}
                    meta={`${inProgressTasksCount} in progress`}
                    icon={<SVGFileText className="w-4 h-4" />}
                    iconBgClass="bg-white/90 text-[#9A6010]"
                    cardClassName="bg-[#FEF6DF] border-[#F3D98E]/80 rounded-[18px]"
                    onClick={() => navigate('/projects')}
                    testId="summary-card-tasks"
                  />
                  <KpiCard
                    label="Teams & Cohorts"
                    value={myTeams.length}
                    meta={`${totalMembersCount} total members`}
                    icon={<SVGUsers className="w-4 h-4" />}
                    iconBgClass="bg-white/90 text-[#2E5B84]"
                    cardClassName="bg-[#E6F2FC] border-[#A9CFEF]/80 rounded-[18px]"
                    onClick={() => navigate('/teams')}
                    testId="summary-card-teams"
                  />
                  <KpiCard
                    label="Active Projects"
                    value={myProjects.length}
                    meta={`${activeProjectsCount} active`}
                    icon={<SVGFolderKanban className="w-4 h-4" />}
                    iconBgClass="bg-white/90 text-[#28734B]"
                    cardClassName="bg-[#EAF7EE] border-[#B8DFC6]/80 rounded-[18px]"
                    onClick={() => navigate('/projects')}
                    testId="summary-card-projects"
                  />
                  <KpiCard
                    label="Goals & Milestones"
                    value={myGoals.length}
                    meta={`${onTrackGoalsCount} on track`}
                    icon={<SVGTarget className="w-4 h-4" />}
                    iconBgClass="bg-white/90 text-[#4E4380]"
                    cardClassName="bg-[#F2EEFC] border-[#C1B7E6]/80 rounded-[18px]"
                    onClick={() => navigate('/goals')}
                    testId="summary-card-goals"
                  />
                </div>

                {/* Mobile Horizontal Quick-Action Pill Strip */}
                <div className="flex lg:hidden gap-2 overflow-x-auto no-scrollbar pb-0.5">
                  {[
                    { label: 'Write Update', action: () => navigate('/pulse') },
                    { label: '+ Assign Work', action: () => setIsAssignModalOpen(true) },
                    { label: 'Shared Goals', action: () => navigate('/goals') },
                    { label: 'Highlights', action: () => navigate('/leaderboard') },
                    { label: 'Team Chat', action: () => navigate('/chat') },
                    { label: 'Analytics', action: () => navigate('/analytics') },
                  ].map((pill) => (
                    <button
                      key={pill.label}
                      type="button"
                      onClick={pill.action}
                      className="cc-btn-pill shrink-0 min-h-[40px] px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>

                {/* Featured Snoozy Workspace Hero & Smart Helper Banner */}
                <div className="rounded-[20px] bg-gradient-to-br from-[#3B3552] via-[#4E4380] to-[#2E5B84] text-white overflow-hidden shadow-clean-raised grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_320px] items-center">
                  <div className="p-4 sm:p-6 md:p-8 space-y-3 sm:space-y-4 min-w-0">
                    <span className="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-semibold bg-white/15 text-[#F3D98E]">
                      {showCoordinatorView ? 'COHORT WORKSPACE' : 'DAILY WORKSPACE'}
                    </span>
                    <h2 className="text-[18px] sm:text-[22px] md:text-[24px] font-semibold tracking-tight leading-snug text-white max-w-md">
                      {showCoordinatorView
                        ? 'Coordinate Teams, Clear Blockers, and Verify Daily Progress'
                        : 'Stay Focused, Log Daily Progress, and Ship Your Milestones'}
                    </h2>
                    <p className="text-xs sm:text-sm font-normal text-white/80 max-w-md">
                      Review open work items, check team timelines, or get instant guidance from AI Copilot.
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {['What needs my attention?', 'Write standup', 'Team status'].map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => setIsAiDrawerOpen(true)}
                          className="shrink-0 rounded-full bg-white/15 hover:bg-white/25 border border-white/20 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors cursor-pointer"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap pt-1">
                      <button
                        type="button"
                        onClick={() => navigate('/pulse')}
                        className="min-h-[44px] px-4 sm:px-5 py-2 rounded-full bg-white text-[#3B3552] hover:bg-[#F3D98E] text-xs sm:text-sm font-semibold transition-colors"
                      >
                        Open Work Activity
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsAiDrawerOpen(true)}
                        className="min-h-[44px] px-4 py-2 rounded-full bg-white/15 text-white hover:bg-white/25 border border-white/20 text-xs sm:text-sm font-semibold transition-colors"
                      >
                        Ask AI Copilot
                      </button>
                    </div>
                  </div>
                  <div className="hidden md:block h-full">
                    <img
                      src="/illustrations/hero-workspace.png"
                      alt="Collaborator working on laptop illustration"
                      className="w-full h-56 object-cover object-center"
                    />
                  </div>
                </div>

                {/* Coordinator Intervention Alert (real open blockers in authorized classes) */}
                {showCoordinatorView && atRiskClass && (
                  <div className="cc-card p-4 bg-rose-50/90 border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-rose-900">
                        Coordinator Intervention Recommended ({atRiskClass.class_name})
                      </div>
                      <div className="text-xs text-rose-700 mt-0.5">
                        {totalOpenBlockers} open SOS {totalOpenBlockers === 1 ? 'blocker requires' : 'blockers require'} review across your classrooms.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('/help')}
                      className="btn-danger-soft text-xs py-1.5 px-3 shrink-0"
                    >
                      Inspect Blockers &rarr;
                    </button>
                  </div>
                )}

                {/* Coordinator Classes Section (when authorized and in Coordinator perspective) */}
                {showCoordinatorView && (
                  <div className="cc-card p-5 space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">MY CLASSES ({classesList.length})</h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Authorized classrooms owned or led by you. Click a classroom to inspect sub-teams.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/teams')}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                      >
                        Manage Teams &rarr;
                      </button>
                    </div>

                    {loadingOverview ? (
                      <div className="py-8 text-center text-slate-500 text-xs" data-testid="loading-classes">
                        Loading authorized classrooms...
                      </div>
                    ) : overviewError ? (
                      <div className="alert alert-error text-xs">{overviewError}</div>
                    ) : classesList.length === 0 ? (
                      <div className="py-6 text-center text-slate-500 space-y-1 text-xs" data-testid="empty-classes">
                        <p className="font-semibold text-slate-700">No Authorized Classrooms Found</p>
                        <p>Create or join a classroom context to manage teams and assign work items.</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5" data-testid="my-classes-grid">
                        {classesList.map((cls) => (
                          <div
                            key={cls.class_id}
                            onClick={() => {
                              setActiveClassName(cls.class_name);
                              navigate(`/classes/${cls.class_id}`);
                            }}
                            className="cc-card-3d p-4 space-y-3 cursor-pointer group"
                            data-testid={`class-card-${cls.class_id}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h3 className="font-semibold text-slate-900 text-sm group-hover:text-blue-600 transition-colors truncate">
                                  {cls.class_name}
                                </h3>
                                <p className="text-xs text-slate-500 line-clamp-1 mt-0.5">
                                  {cls.description || 'Classroom cohort workspace'}
                                </p>
                              </div>
                              <span className={`cc-pill text-[10.5px] shrink-0 ${cls.badge_class}`}>{cls.status_badge}</span>
                            </div>

                            <div className="grid grid-cols-4 gap-2 text-center text-xs border-y border-slate-200/70 py-2">
                              <div>
                                <div className="text-slate-400 text-[10px] uppercase font-semibold">Teams</div>
                                <div className="font-bold text-slate-900">{cls.total_teams}</div>
                              </div>
                              <div>
                                <div className="text-slate-400 text-[10px] uppercase font-semibold">Members</div>
                                <div className="font-bold text-slate-900">{cls.total_members}</div>
                              </div>
                              <div>
                                <div className="text-slate-400 text-[10px] uppercase font-semibold">Tasks</div>
                                <div className="font-bold text-blue-600">{cls.total_tasks}</div>
                              </div>
                              <div>
                                <div className="text-slate-400 text-[10px] uppercase font-semibold">Blockers</div>
                                <div className={`font-bold ${cls.open_blockers > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                                  {cls.open_blockers}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-500">Completion: {cls.completion_rate}%</span>
                              <span className="font-semibold text-blue-600">Open Class &rarr;</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Main Split Rail: Left (Action Queue + Assigned Tasks + Activity) | Right (Calendar + Copilot + Summaries) */}
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
                  <div className="space-y-5 min-w-0">
                    {/* Priority Action Center powered by Attention Engine */}
                    <AttentionActionCenter
                      scope={showCoordinatorView && classesList[0] ? 'CLASSROOM' : 'INDIVIDUAL'}
                      teamId={showCoordinatorView && classesList[0] ? classesList[0].class_id : undefined}
                      title="Priority Action Queue"
                    />

                    <PendingApprovalsCard />

                    {/* Assigned Tasks Card */}
                    <div className="cc-card p-5 space-y-4">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                        <div>
                          <h2 className="text-sm font-semibold text-slate-900">My Assigned Tasks</h2>
                          <p className="text-xs text-slate-500">Your latest assigned tasks across all teams and projects.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate('/projects')}
                          className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                        >
                          View All &rarr;
                        </button>
                      </div>

                      {assignedTasks.length === 0 ? (
                        <EmptyStateCard
                          imageSrc="/illustrations/empty-tasks.png"
                          imageAlt="No assigned tasks illustration"
                          title="No assigned tasks yet"
                          description="Tasks assigned to you across projects will appear here."
                          action={
                            <button
                              type="button"
                              onClick={() => navigate('/projects')}
                              className="btn-secondary"
                            >
                              Browse Projects
                            </button>
                          }
                        />
                      ) : (
                        <div className="space-y-2">
                          {assignedTasks.slice(0, 5).map((task) => (
                            <div
                              key={task.task_id}
                              onClick={() => navigate(`/projects?projectId=${task.project_id}&taskId=${task.task_id}`)}
                              className="cc-well p-3 hover:bg-white hover:border-blue-300 transition-all cursor-pointer flex items-center justify-between gap-3 group"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 truncate group-hover:text-blue-600">
                                  {task.title}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                  {task.project_name || 'Project'} {task.team_name ? `• ${task.team_name}` : ''}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`cc-pill text-[10.5px] uppercase ${
                                    task.priority === 'high'
                                      ? 'cc-pill-red'
                                      : task.priority === 'medium'
                                      ? 'cc-pill-amber'
                                      : 'cc-pill-green'
                                  }`}
                                >
                                  {task.priority || 'medium'}
                                </span>
                                <span className="text-[11px] text-slate-400 font-mono">
                                  {task.due_date
                                    ? new Date(task.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                                    : 'No due'}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Recent Activity Card */}
                    <div className="cc-card p-5 space-y-4">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                        <div>
                          <h2 className="text-sm font-semibold text-slate-900">Recent Activity</h2>
                          <p className="text-xs text-slate-500">Latest verified updates from your teams and projects.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate('/pulse')}
                          className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                        >
                          View All &rarr;
                        </button>
                      </div>

                      {recentActivity.length === 0 ? (
                        <EmptyStateCard
                          imageSrc="/illustrations/empty-tasks.png"
                          imageAlt="No recent activity illustration"
                          title="No recent activity yet"
                          description="Team updates and daily check-ins will show up here."
                          action={
                            <button
                              type="button"
                              onClick={() => navigate('/pulse')}
                              className="btn-secondary"
                            >
                              Log Work Activity
                            </button>
                          }
                        />
                      ) : (
                        <div className="space-y-2">
                          {recentActivity.slice(0, 5).map((item) => (
                            <div
                              key={item.history_id}
                              onClick={() => navigate('/pulse')}
                              className="cc-well p-3 hover:bg-white hover:border-blue-300 transition-all cursor-pointer flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-7 h-7 rounded-full bg-blue-50 text-blue-700 border border-blue-200 flex items-center justify-center text-[11px] font-bold shrink-0">
                                  {getInitials(item.actor_name)}
                                </div>
                                <div className="min-w-0 text-xs">
                                  <div className="text-slate-800 truncate">
                                    <span className="font-semibold text-slate-900">{item.actor_name || 'Someone'}</span>{' '}
                                    <span className="text-slate-600">
                                      {item.event_type === 'completed'
                                        ? 'completed'
                                        : item.event_type === 'submitted'
                                        ? 'submitted'
                                        : 'updated'}
                                    </span>{' '}
                                    <span className="font-medium text-slate-900">{item.artifact_title || 'item'}</span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate">
                                    {item.project_name ? `${item.project_name} • ` : ''}
                                    {item.team_name}
                                  </div>
                                </div>
                              </div>
                              <span className="text-[11px] text-slate-400 shrink-0">
                                {formatRelativeTime(item.created_at)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Sidebar Rail */}
                  <div className="space-y-5">
                    <CompactCalendarWidget
                      tasks={allWorkspaceTasks.length > 0 ? allWorkspaceTasks : assignedTasks}
                      projects={myProjects}
                      goals={myGoals}
                      onSelectTask={(task) =>
                        navigate(`/projects?projectId=${task.project_id || ''}&taskId=${task.task_id}`)
                      }
                      onSelectProject={(project) =>
                        navigate(`/projects?projectId=${project.project_id}`)
                      }
                      onSelectGoal={() => navigate('/goals')}
                    />

                    {/* AI Work Copilot Launch Card */}
                    <div className="rounded-xl p-6 bg-[#1F1D2B] text-white shadow-clean-raised space-y-4 text-center">
                      <img
                        src="/illustrations/copilot-rocket.png"
                        alt="AI Work Copilot rocket illustration"
                        className="w-16 h-16 rounded-full object-cover mx-auto ring-2 ring-[#C1B7E6]/30"
                      />
                      <div className="space-y-1">
                        <div className="text-xs font-semibold uppercase tracking-wider text-[#C1B7E6]">
                          AI Work Copilot
                        </div>
                        <p className="text-xs font-normal text-slate-300 leading-relaxed">
                          Summarize workload, inspect blockers, and get instant guidance.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsAiDrawerOpen(true)}
                        className="w-full min-h-[44px] py-2 px-4 bg-white hover:bg-[#F3D98E] text-[#1F1D2B] rounded-full text-sm font-semibold transition-colors"
                      >
                        Launch AI Copilot
                      </button>
                    </div>

                    {/* Quick Active Projects Card */}
                    <div className="cc-card p-5 space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">Active Projects</h3>
                        <button
                          type="button"
                          onClick={() => navigate('/projects')}
                          className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                        >
                          All &rarr;
                        </button>
                      </div>
                      {myProjects.length === 0 ? (
                        <p className="text-xs text-slate-400 py-2">No active projects.</p>
                      ) : (
                        <div className="space-y-2">
                          {myProjects.slice(0, 3).map((p) => (
                            <div
                              key={p.project_id}
                              onClick={() => navigate(`/projects?projectId=${p.project_id}`)}
                              className="cc-well p-2.5 flex items-center justify-between gap-2 cursor-pointer hover:bg-white hover:border-blue-300 transition-colors"
                            >
                              <span className="text-xs font-semibold text-slate-800 truncate">{p.project_name}</span>
                              <span className="cc-pill cc-pill-blue text-[10px] shrink-0">{p.status || 'active'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SUBTAB B: WORK ACTIVITY & PULSE */}
            {activeSubtab === 'pulse' && (
              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
                <div className="space-y-5">
                  <form onSubmit={handleQuickPulseSubmit} className="cc-card p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">Log Daily Work Activity</h2>
                        <p className="text-xs text-slate-500">
                          Record progress toward today&apos;s goals or open the full Work Activity page for team summaries.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/pulse')}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700 shrink-0"
                      >
                        Full Workspace &rarr;
                      </button>
                    </div>
                    <textarea
                      value={quickLogText}
                      onChange={(e) => setQuickLogText(e.target.value)}
                      rows={3}
                      placeholder="What did you ship, unblock, or make progress on today? (min 10 characters)"
                      className="input-field resize-none"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">{quickLogText.length}/5000 characters</span>
                      <button
                        type="submit"
                        disabled={submittingQuickLog || quickLogText.trim().length < 10}
                        className="btn-primary text-xs py-1.5 px-3.5"
                      >
                        {submittingQuickLog ? 'Submitting...' : 'Submit Check-In'}
                      </button>
                    </div>
                  </form>

                  <WorkPulseFeed
                    scope={showCoordinatorView && classesList[0] ? 'CLASSROOM' : 'INDIVIDUAL'}
                    teamId={showCoordinatorView && classesList[0] ? classesList[0].class_id : undefined}
                  />
                </div>

                <CompactCalendarWidget
                  tasks={allWorkspaceTasks.length > 0 ? allWorkspaceTasks : assignedTasks}
                  projects={myProjects}
                  goals={myGoals}
                  onSelectTask={(task) =>
                    navigate(`/projects?projectId=${task.project_id || ''}&taskId=${task.task_id}`)
                  }
                  onSelectProject={(project) =>
                    navigate(`/projects?projectId=${project.project_id}`)
                  }
                  onSelectGoal={() => navigate('/goals')}
                />
              </div>
            )}

            {/* SUBTAB C: ANALYTICS & VELOCITY MATRIX */}
            {activeSubtab === 'analytics' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="cc-card p-5">
                    <div className="flex items-center justify-between mb-2">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">Workspace Task Distribution</h2>
                        <p className="text-xs text-slate-500">Live status breakdown across your accessible project tasks</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/analytics')}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                      >
                        Analytics Hub &rarr;
                      </button>
                    </div>
                    <InteractiveTaskDonut
                      completed={taskStats.completed}
                      inProgress={taskStats.inProgress}
                      pendingReview={taskStats.pendingReview}
                      todo={taskStats.todo}
                    />
                  </div>

                  <div className="cc-card p-5 space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">Active Goals Progress</h2>
                        <p className="text-xs text-slate-500">Objectives & key milestones across your teams</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/goals')}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700"
                      >
                        All Goals &rarr;
                      </button>
                    </div>
                    {myGoals.length === 0 ? (
                      <EmptyStateCard title="No goals tracked yet" description="Create a goal on the Goals page to track milestone progress." />
                    ) : (
                      <div className="space-y-2.5">
                        {myGoals.slice(0, 4).map((g) => {
                          const pct = g.progress_percent ?? (g.status === 'completed' || g.status === 'approved' ? 100 : 50);
                          return (
                            <div
                              key={g.goal_id}
                              onClick={() => navigate(`/goals?goalId=${g.goal_id}`)}
                              className="cc-well p-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-white hover:border-blue-300 transition-colors"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-slate-900 truncate">{g.title}</div>
                                <div className="text-[11px] text-slate-500 capitalize">{g.status?.replace('_', ' ') || 'active'}</div>
                              </div>
                              <div className="flex items-center gap-2.5 w-32 shrink-0">
                                <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                  <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                                </div>
                                <span className="text-xs font-mono font-semibold text-slate-700 w-9 text-right">{pct}%</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {showCoordinatorView && classesList.length > 0 && (
                  <div className="space-y-3">
                    {classesList.length > 1 && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-600">Classroom Matrix:</span>
                        {classesList.map((cls) => (
                          <button
                            key={cls.class_id}
                            type="button"
                            onClick={() => setSelectedMatrixClassId(cls.class_id)}
                            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                              (selectedMatrixClassId || classesList[0].class_id) === cls.class_id
                                ? 'bg-blue-600 text-white'
                                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {cls.class_name}
                          </button>
                        ))}
                      </div>
                    )}
                    <ClassroomCoordinatorDashboard
                      contextTeamId={selectedMatrixClassId || classesList[0].class_id}
                      onSelectTeam={(tId, tName) => {
                        setActiveTeamName(tName);
                        navigate(`/classes/${selectedMatrixClassId || classesList[0].class_id}/teams/${tId}`);
                      }}
                    />
                  </div>
                )}
              </div>
            )}
            {/* Living CommandCenter Executive Brief */}
            <LivingCommandCenterPanel />
          </div>
        )}
      </div>

      {/* Assign Work Modal */}
      <AssignWorkModal
        isOpen={isAssignModalOpen}
        onClose={() => setIsAssignModalOpen(false)}
        onSuccess={loadRootData}
        classId={activeClassId}
        teamId={activeTeamId}
        teams={myTeams}
      />

      <AIAssistantDrawer isOpen={isAiDrawerOpen} onClose={() => setIsAiDrawerOpen(false)} />
    </div>
  );
}
