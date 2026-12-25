import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import * as api from '../services/api';
import { useRealtime, type RealtimeEvent } from '../hooks/useRealtime';
import Avatar from '../components/common/Avatar';
import StatusBadge from '../components/common/StatusBadge';
import SearchField from '../components/common/SearchField';
import CompactTeamSelector from '../components/common/CompactTeamSelector';
import WorkActivityTimeline from '../components/WorkActivityTimeline';
import GoalDetailView from '../components/GoalDetailView';
import ContextualQuickGuide from '../components/common/ContextualQuickGuide';

export default function Goals() {
  const [searchParams] = useSearchParams();
  const [goals, setGoals] = useState<any[]>([]);
  const [hierarchy, setHierarchy] = useState<any[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedTimelineGoal, setSelectedTimelineGoal] = useState<any>(null);
  const [selectedDetailGoalId, setSelectedDetailGoalId] = useState<string | null>(null);
  const [goalPendingDelete, setGoalPendingDelete] = useState<any>(null);
  const [deletingGoal, setDeletingGoal] = useState(false);
  const [deleteGoalError, setDeleteGoalError] = useState<string | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<string>('');
  const [teams, setTeams] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTypeFilter, setActiveTypeFilter] = useState<string>('all');
  const [newGoal, setNewGoal] = useState({
    title: '',
    description: '',
    goalType: 'project',
    parentGoalId: '',
    targetDate: '',
    teamId: '',
    ownerId: '',
    contributors: [] as string[],
    successCriteria: '',
  });
  const [goalTeamMembers, setGoalTeamMembers] = useState<any[]>([]);

  useEffect(() => {
    const goalIdParam = searchParams.get('goalId');
    const teamIdParam = searchParams.get('teamId');

    if (teamIdParam && teamIdParam !== selectedTeam) {
      setSelectedTeam(teamIdParam);
    }
    if (goalIdParam) {
      setSelectedDetailGoalId(goalIdParam);
    }
  }, [searchParams]);

  useEffect(() => {
    loadGoals();
    loadTeams();
  }, [selectedTeam]);

  useRealtime((event: RealtimeEvent) => {
    if (event.type.startsWith('goal.')) {
      loadGoals();
    }
  });

  const loadGoals = async () => {
    try {
      const params = selectedTeam ? `?teamId=${selectedTeam}` : '';
      const res = await api.getGoals(params);
      setGoals(res.data.data);

      const hierarchyRes = await api.getGoalHierarchy(params);
      setHierarchy(hierarchyRes.data.data);
    } catch (error) {
      console.error('Failed to load goals:', error);
    }
  };

  const loadTeams = async () => {
    try {
      const res = await api.getMyTeams();
      setTeams(res.data.data);
    } catch (error) {
      console.error('Failed to load teams:', error);
    }
  };

  useEffect(() => {
    if (!newGoal.teamId || !showCreateModal) {
      setGoalTeamMembers([]);
      return;
    }
    api.getTeamMembers(newGoal.teamId)
      .then((res) => setGoalTeamMembers(res?.data?.data || []))
      .catch(() => setGoalTeamMembers([]));
  }, [newGoal.teamId, showCreateModal]);

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload: Record<string, any> = {
        title: newGoal.title,
        description: newGoal.description,
        goalType: newGoal.goalType,
      };
      if (newGoal.parentGoalId) payload.parentGoalId = newGoal.parentGoalId;
      if (newGoal.targetDate) payload.targetDate = newGoal.targetDate;
      if (newGoal.teamId) payload.teamId = newGoal.teamId;
      if (newGoal.ownerId) payload.ownerId = newGoal.ownerId;
      if (newGoal.contributors.length > 0) payload.contributors = newGoal.contributors;
      if (newGoal.successCriteria.trim()) payload.successCriteria = newGoal.successCriteria.trim();

      await api.createGoal(payload);
      setShowCreateModal(false);
      setNewGoal({
        title: '',
        description: '',
        goalType: 'project',
        parentGoalId: '',
        targetDate: '',
        teamId: '',
        ownerId: '',
        contributors: [],
        successCriteria: '',
      });
      loadGoals();
    } catch (error: any) {
      alert(error.response?.data?.error || 'Failed to create goal');
    }
  };

  const updateGoalStatus = async (goalId: string, status: string) => {
    try {
      await api.updateGoal(goalId, { status });
      loadGoals();
    } catch (error) {
      console.error('Failed to update goal:', error);
    }
  };

  const handleConfirmDeleteGoal = async () => {
    if (!goalPendingDelete || deletingGoal) return;
    setDeletingGoal(true);
    setDeleteGoalError(null);
    try {
      await api.deleteGoal(goalPendingDelete.goal_id);
      if (selectedDetailGoalId === goalPendingDelete.goal_id) {
        setSelectedDetailGoalId(null);
      }
      setGoalPendingDelete(null);
      await loadGoals();
    } catch (error: any) {
      setDeleteGoalError(error.response?.data?.error || 'Failed to delete goal');
    } finally {
      setDeletingGoal(false);
    }
  };

  const KNOWN_GOAL_TYPES = ['company', 'department', 'project', 'milestone'];

  const filterGoalTree = (goal: any): boolean => {
    const matchesSearch = !searchQuery ||
      goal.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      goal.description?.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesType =
      activeTypeFilter === 'all' ||
      (activeTypeFilter === 'other'
        ? !KNOWN_GOAL_TYPES.includes(goal.goal_type)
        : goal.goal_type === activeTypeFilter);
    const hasMatchingChild = goal.children && goal.children.some((child: any) => filterGoalTree(child));
    return (matchesSearch && matchesType) || hasMatchingChild;
  };

  const renderGoalTree = (goal: any, level: number = 0) => {
    if (!filterGoalTree(goal)) return null;

    const typeIcons: Record<string, string> = {
      company: '🏢',
      department: '🏛️',
      project: '📁',
      milestone: '🎯',
    };
    const levelTint: Record<string, string> = {
      company: 'bg-[#F2EEFC] border-[#C1B7E6]/80 text-[#4E4380]',
      department: 'bg-[#E6F2FC] border-[#A9CFEF]/80 text-[#2E5B84]',
      project: 'bg-[#FEF6DF] border-[#F3D98E]/80 text-[#9A6010]',
      milestone: 'bg-[#EAF7EE] border-[#B8DFC6]/80 text-[#28734B]',
    };

    return (
      <motion.div
        key={goal.goal_id}
        initial={{ opacity: 0, x: -20 }}
        animate={{ opacity: 1, x: 0 }}
        className={`mb-3 ${level > 0 ? 'ml-6 sm:ml-8 border-l-2 border-[#C1B7E6]/60 pl-3 sm:pl-4' : ''}`}
      >
        <div className="cc-card-clean p-5 transition-all">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2.5 mb-2 flex-wrap">
                <span className={`w-8 h-8 rounded-lg border flex items-center justify-center text-base shrink-0 ${levelTint[goal.goal_type] || 'bg-[#F2EEFC] border-[#C1B7E6]/80'}`}>
                  {typeIcons[goal.goal_type] || '🎯'}
                </span>
                <h3 className="text-base font-semibold text-[#3B3552] truncate">{goal.title}</h3>
                <StatusBadge status={goal.status} />
                {goal.creation_status === 'pending_approval' && (
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#FEF6DF] text-[#9A6010] border border-[#F3D98E]/80 font-semibold">
                    ⏳ Proposed (Pending Approval)
                  </span>
                )}
                {goal.creation_status === 'rejected' && (
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 font-semibold">
                    ❌ Proposal Rejected
                  </span>
                )}
                {goal.status === 'pending_review' && (
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#E6F2FC] text-[#2E5B84] border border-[#A9CFEF]/80 font-semibold">
                    ◐ Pending Review
                  </span>
                )}
              </div>
              {goal.description && (
                <p className="text-sm text-[#5A5373] mb-3 line-clamp-2">{goal.description}</p>
              )}

              {goal.success_criteria && (
                <div
                  className="text-xs text-emerald-800 bg-emerald-50/70 border border-emerald-200/80 rounded-lg px-2.5 py-1.5 mb-2.5"
                  data-testid={`goal-criteria-${goal.goal_id}`}
                >
                  <span className="font-semibold">Success Criteria:</span> {goal.success_criteria}
                </div>
              )}

              {Array.isArray(goal.contributors) && goal.contributors.length > 0 && (
                <div
                  className="text-xs text-indigo-700 font-medium mb-2"
                  data-testid={`goal-contributors-${goal.goal_id}`}
                >
                  👥 {goal.contributors.length} contributor{goal.contributors.length > 1 ? 's' : ''}
                </div>
              )}

              <div className="flex items-center gap-4 text-xs sm:text-sm flex-wrap mt-2">
                <div className="flex items-center gap-2">
                  <div className="w-28 sm:w-36 h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200/70">
                    <div
                      className="h-full bg-[#8C7FD4] rounded-full transition-all duration-300"
                      style={{ width: `${goal.progress || 0}%` }}
                    />
                  </div>
                  <span className="text-[#3B3552] font-semibold">{goal.progress || 0}%</span>
                </div>

                {goal.target_date && (
                  <span className="text-gray-500 flex items-center gap-1">
                    📅 {new Date(goal.target_date).toLocaleDateString()}
                  </span>
                )}

                {goal.owner && (
                  <div className="flex items-center gap-1.5 ml-auto sm:ml-0">
                    <Avatar name={goal.owner.full_name || goal.owner.name} src={goal.owner.avatar_url} size="sm" />
                    <span className="text-xs text-gray-600 font-medium">{goal.owner.full_name || goal.owner.name}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 self-end sm:self-start flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedDetailGoalId(goal.goal_id)}
                data-testid={`goal-detail-btn-${goal.goal_id}`}
                title="View Goal Details & Evidence"
                aria-label={`View details and evidence for ${goal.title}`}
                className="text-xs text-[#4E4380] hover:bg-[#E7E0FB] font-semibold px-3 py-1.5 rounded-full border border-[#C1B7E6]/80 bg-[#F2EEFC] transition-colors flex items-center gap-1"
              >
                <span>🛡️</span>
                <span>Details & Evidence</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedTimelineGoal(goal)}
                data-testid={`goal-timeline-btn-${goal.goal_id}`}
                title="View Timeline"
                aria-label={`View timeline for ${goal.title}`}
                className="text-xs text-[#2E5B84] hover:bg-[#D7EAF9] font-semibold px-3 py-1.5 rounded-full border border-[#A9CFEF]/80 bg-[#E6F2FC] transition-colors flex items-center gap-1"
              >
                <span>📜</span>
                <span>Timeline</span>
              </button>
              <select
                value={goal.status}
                onChange={(e) => updateGoalStatus(goal.goal_id, e.target.value)}
                className="input-field text-xs sm:text-sm py-1.5 px-3 border-slate-200 rounded-full bg-slate-50 hover:bg-white transition-colors"
              >
                <option value="planning">Planning</option>
                <option value="active">Active</option>
                <option value="at_risk">At Risk</option>
                <option value="blocked">Blocked</option>
                <option value="completed">Completed</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setDeleteGoalError(null);
                  setGoalPendingDelete(goal);
                }}
                data-testid={`goal-delete-btn-${goal.goal_id}`}
                title="Delete Goal"
                aria-label={`Delete goal ${goal.title}`}
                className="text-xs text-rose-600 hover:text-rose-800 font-medium px-2 py-1 rounded border border-rose-200 hover:border-rose-300 bg-rose-50 hover:bg-rose-100 transition-colors"
              >
                🗑️ Delete
              </button>
            </div>
          </div>
        </div>

        {goal.children && goal.children.length > 0 && (
          <div className="mt-2 space-y-2">
            {goal.children.map((child: any) => renderGoalTree(child, level + 1))}
          </div>
        )}
      </motion.div>
    );
  };

  const activeGoalCount = goals.filter((g) => g.status === 'active').length;
  const completedGoalCount = goals.filter((g) => g.status === 'completed').length;
  const atRiskGoalCount = goals.filter((g) => g.status === 'at_risk' || g.status === 'blocked').length;

  return (
    <div className="max-w-clean mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div className="flex items-center gap-4">
          <div className="hidden sm:flex w-14 h-14 rounded-2xl bg-[#FEF6DF] border border-[#F3D98E]/80 p-1.5 items-center justify-center shrink-0">
            <img src="/illustrations/goals-target.png" alt="Strategic Goals" className="w-full h-full object-contain" />
          </div>
          <div>
            <h1 className="text-[28px] font-semibold text-[#3B3552] tracking-tight leading-tight">Strategic Goals</h1>
            <p className="text-sm text-[#5A5373] mt-1">Connect tasks to company objectives and cohort milestones</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ContextualQuickGuide pageKey="goals" />
          <button onClick={() => setShowCreateModal(true)} className="btn-primary rounded-full min-h-[44px] px-5 shrink-0">
            + Create Goal
          </button>
        </div>
      </div>

      {/* Featured Hero Banner */}
      <div className="rounded-[20px] bg-gradient-to-br from-[#3B3552] via-[#4E4380] to-[#2E5B84] p-4 sm:p-6 text-white shadow-clean-raised mb-5 sm:mb-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 sm:gap-6">
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#F3D98E]">Outcome Alignment</p>
          <h2 className="text-[20px] font-semibold text-white mt-1">Keep every milestone measurable and on track</h2>
          <p className="text-sm text-slate-300 mt-1 max-w-2xl">
            Link team tasks and daily work directly to company, department, or milestone targets with live progress rollups.
          </p>
        </div>
        <div className="flex items-center gap-4 shrink-0 self-end md:self-center">
          <div className="rounded-2xl bg-[#FEF6DF] border border-[#F3D98E]/80 p-2">
            <img src="/illustrations/goals-target.png" alt="Goal alignment artwork" className="w-20 h-20 object-contain" />
          </div>
        </div>
      </div>

      {/* Pastel KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-6 mb-5 sm:mb-6">
        <div className="rounded-[18px] border border-[#A9CFEF]/80 bg-[#E6F2FC] p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 shadow-clean-raised">
          <div>
            <p className="text-[11px] sm:text-xs font-semibold text-[#2E5B84] uppercase tracking-wider">Total Goals</p>
            <p className="text-[22px] sm:text-[28px] font-semibold text-[#3B3552] mt-1 leading-none">{goals.length}</p>
            <p className="text-[11px] sm:text-xs text-[#2E5B84] mt-1">Across all levels</p>
          </div>
          <img src="/illustrations/goals-target.png" alt="" aria-hidden="true" className="w-8 h-8 sm:w-12 sm:h-12 object-contain shrink-0" />
        </div>
        <div className="rounded-[18px] border border-[#C1B7E6]/80 bg-[#F2EEFC] p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 shadow-clean-raised">
          <div>
            <p className="text-[11px] sm:text-xs font-semibold text-[#4E4380] uppercase tracking-wider">Active</p>
            <p className="text-[22px] sm:text-[28px] font-semibold text-[#3B3552] mt-1 leading-none">{activeGoalCount}</p>
            <p className="text-[11px] sm:text-xs text-[#4E4380] mt-1">Currently moving</p>
          </div>
          <img src="/illustrations/copilot-rocket.png" alt="" aria-hidden="true" className="w-8 h-8 sm:w-12 sm:h-12 object-contain shrink-0" />
        </div>
        <div className="rounded-[18px] border border-[#B8DFC6]/80 bg-[#EAF7EE] p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 shadow-clean-raised">
          <div>
            <p className="text-[11px] sm:text-xs font-semibold text-[#28734B] uppercase tracking-wider">Completed</p>
            <p className="text-[22px] sm:text-[28px] font-semibold text-[#3B3552] mt-1 leading-none">{completedGoalCount}</p>
            <p className="text-[11px] sm:text-xs text-[#28734B] mt-1">Milestones hit</p>
          </div>
          <img src="/illustrations/card-analytics.png" alt="" aria-hidden="true" className="w-8 h-8 sm:w-12 sm:h-12 object-contain shrink-0" />
        </div>
        <div className="rounded-[18px] border border-[#F3D98E]/80 bg-[#FEF6DF] p-3.5 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 shadow-clean-raised">
          <div>
            <p className="text-[11px] sm:text-xs font-semibold text-[#9A6010] uppercase tracking-wider">Attention</p>
            <p className="text-[22px] sm:text-[28px] font-semibold text-[#3B3552] mt-1 leading-none">{atRiskGoalCount}</p>
            <p className="text-[11px] sm:text-xs text-[#9A6010] mt-1">At risk or blocked</p>
          </div>
          <img src="/illustrations/card-suggestions.png" alt="" aria-hidden="true" className="w-8 h-8 sm:w-12 sm:h-12 object-contain shrink-0" />
        </div>
      </div>

      <div className="cc-card-clean mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <CompactTeamSelector
            teams={[{ team_id: '', team_name: '👤 Personal Goals' }, ...teams]}
            selectedTeamId={selectedTeam}
            onSelectTeam={(t) => setSelectedTeam(t.team_id)}
            placeholder="Filter teams..."
          />

          <SearchField
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search goals..."
            className="w-full md:w-64"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 md:pb-0 flex-nowrap md:flex-wrap">
          {[
            { id: 'all', label: `All Types (${goals.length})`, icon: '🎯' },
            { id: 'company', label: `Company (${goals.filter((g) => g.goal_type === 'company').length})`, icon: '🏢' },
            { id: 'department', label: `Department (${goals.filter((g) => g.goal_type === 'department').length})`, icon: '🏛️' },
            { id: 'project', label: `Project (${goals.filter((g) => g.goal_type === 'project').length})`, icon: '📁' },
            { id: 'milestone', label: `Milestone (${goals.filter((g) => g.goal_type === 'milestone').length})`, icon: '🎯' },
            ...(goals.some((g) => !KNOWN_GOAL_TYPES.includes(g.goal_type))
              ? [{ id: 'other', label: `Other (${goals.filter((g) => !KNOWN_GOAL_TYPES.includes(g.goal_type)).length})`, icon: '✨' }]
              : []),
          ].map((type) => (
            <button
              key={type.id}
              onClick={() => setActiveTypeFilter(type.id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-full border transition-all flex items-center gap-1.5 ${
                activeTypeFilter === type.id
                  ? 'bg-[#E6F2FC] text-[#2E5B84] border-[#75AEE0]'
                  : 'bg-white text-[#5A5373] border-slate-200 hover:bg-[#F7F9FC]'
              }`}
            >
              <span>{type.icon}</span>
              <span>{type.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        {hierarchy.length > 0 ? (
          hierarchy.map((goal) => renderGoalTree(goal))
        ) : (
          <div className="cc-card-clean p-12 text-center text-[#5A5373]">
            <img src="/illustrations/goals-target.png" alt="No goals yet" className="w-28 h-28 object-contain mx-auto mb-4" />
            <p className="text-lg font-semibold text-[#3B3552] mb-1">No goals yet</p>
            <p className="text-sm mb-5">Create your first goal to get started</p>
            <button type="button" onClick={() => setShowCreateModal(true)} className="btn-primary rounded-full min-h-[44px] px-6">
              + Create Goal
            </button>
          </div>
        )}
      </div>

      {showCreateModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-white rounded-xl p-6 max-w-md w-full mx-4"
          >
            <h2 className="text-2xl font-bold mb-4">Create New Goal</h2>
            <form onSubmit={handleCreateGoal} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Title</label>
                <input
                  type="text"
                  value={newGoal.title}
                  onChange={(e) => setNewGoal({ ...newGoal, title: e.target.value })}
                  className="input-field"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                <textarea
                  value={newGoal.description}
                  onChange={(e) => setNewGoal({ ...newGoal, description: e.target.value })}
                  className="input-field"
                  rows={3}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Type</label>
                <select
                  value={newGoal.goalType}
                  onChange={(e) => setNewGoal({ ...newGoal, goalType: e.target.value })}
                  className="input-field"
                >
                  <option value="company">🏢 Company Goal</option>
                  <option value="department">🏛️ Department Objective</option>
                  <option value="project">📁 Project Milestone</option>
                  <option value="milestone">🎯 Task Milestone</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Parent Goal (Optional)</label>
                <select
                  value={newGoal.parentGoalId}
                  onChange={(e) => setNewGoal({ ...newGoal, parentGoalId: e.target.value })}
                  className="input-field"
                >
                  <option value="">None (Root Goal)</option>
                  {goals.map((goal) => (
                    <option key={goal.goal_id} value={goal.goal_id}>
                      {goal.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Team (Optional)</label>
                <select
                  value={newGoal.teamId}
                  onChange={(e) => setNewGoal({ ...newGoal, teamId: e.target.value })}
                  className="input-field"
                >
                  <option value="">Personal Goal</option>
                  {teams.map((team) => (
                    <option key={team.team_id} value={team.team_id}>
                      {team.team_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Target Date</label>
                <input
                  type="date"
                  value={newGoal.targetDate}
                  onChange={(e) => setNewGoal({ ...newGoal, targetDate: e.target.value })}
                  className="input-field"
                />
              </div>

              <div>
                <label htmlFor="goal-success-criteria" className="block text-sm font-medium text-gray-700 mb-1">
                  Success Criteria (Optional)
                </label>
                <textarea
                  id="goal-success-criteria"
                  value={newGoal.successCriteria}
                  onChange={(e) => setNewGoal({ ...newGoal, successCriteria: e.target.value })}
                  placeholder="How will we measure that this goal is achieved?"
                  className="input-field"
                  rows={2}
                />
              </div>

              {newGoal.teamId && goalTeamMembers.length > 0 && (
                <div className="space-y-3 border-t border-gray-100 pt-3">
                  <div>
                    <label htmlFor="goal-owner-select" className="block text-sm font-medium text-gray-700 mb-1">
                      Goal Owner (Optional)
                    </label>
                    <select
                      id="goal-owner-select"
                      value={newGoal.ownerId}
                      onChange={(e) => setNewGoal({ ...newGoal, ownerId: e.target.value })}
                      className="input-field"
                    >
                      <option value="">Default (Creator)</option>
                      {goalTeamMembers.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.user?.full_name || m.full_name || m.username}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <span className="block text-sm font-medium text-gray-700 mb-1">
                      Contributors ({newGoal.contributors.length})
                    </span>
                    <div className="max-h-28 overflow-y-auto border border-gray-200 rounded-lg p-2 space-y-1">
                      {goalTeamMembers.map((m) => {
                        const checked = newGoal.contributors.includes(m.user_id);
                        return (
                          <label key={m.user_id} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setNewGoal((prev) => ({
                                  ...prev,
                                  contributors: checked
                                    ? prev.contributors.filter((id) => id !== m.user_id)
                                    : [...prev.contributors, m.user_id],
                                }))
                              }
                            />
                            <span>{m.user?.full_name || m.full_name || m.username}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex gap-3 pt-4">
                <button type="submit" className="btn-primary flex-1">
                  Create Goal
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="btn-secondary flex-1"
                >
                  Cancel
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Goal Work Activity Timeline Modal */}
      {selectedTimelineGoal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <WorkActivityTimeline
            artifactType="goal"
            artifactId={selectedTimelineGoal.goal_id}
            title={selectedTimelineGoal.title}
            onClose={() => setSelectedTimelineGoal(null)}
          />
        </div>
      )}

      {/* Dedicated Goal Detail & Evidence Modal */}
      {selectedDetailGoalId && (
        <GoalDetailView
          goalId={selectedDetailGoalId}
          onClose={() => setSelectedDetailGoalId(null)}
        />
      )}

      {/* Delete Goal Confirmation Modal */}
      {goalPendingDelete && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-goal-title"
          data-testid="delete-goal-modal"
        >
          <div className="pro-card p-6 w-full max-w-md bg-white rounded-2xl space-y-4">
            <h2 id="delete-goal-title" className="text-lg font-bold text-gray-900">
              Delete Goal
            </h2>
            <p className="text-sm text-gray-600">
              Are you sure you want to delete <strong>{goalPendingDelete.title}</strong>? This action cannot be undone.
            </p>
            {deleteGoalError && (
              <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {deleteGoalError}
              </div>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setGoalPendingDelete(null)}
                disabled={deletingGoal}
                className="btn-secondary text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteGoal}
                disabled={deletingGoal}
                data-testid="confirm-delete-goal-btn"
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50"
              >
                {deletingGoal ? 'Deleting...' : 'Delete Goal'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
