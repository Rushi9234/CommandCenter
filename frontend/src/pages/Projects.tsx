import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../hooks/useAuth';
import { useRealtime, type RealtimeEvent } from '../hooks/useRealtime';
import * as api from '../services/api';
import WorkActivityTimeline from '../components/WorkActivityTimeline';
import ContextualQuickGuide from '../components/common/ContextualQuickGuide';
import { MobileSegmentedTabs } from '../components/common/MobileUI';

export default function Projects() {
  const { user } = useAuth();
  const [selectedTimelineTask, setSelectedTimelineTask] = useState<any>(null);
  const [expandedSubtasksTaskIds, setExpandedSubtasksTaskIds] = useState<Record<string, boolean>>({});
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<string | null>(null);
  const [newSubtaskInput, setNewSubtaskInput] = useState('');
  // Notification deep-linking: ?projectId=&taskId= selects that project
  // (overriding the normal "keep current, else first" logic) and scrolls
  // to/highlights the specific task once its tasks have loaded. Tracked
  // by last-processed value (not a one-shot boolean) so a second,
  // different notification click while already on /projects -- same
  // route, no remount -- is still processed.
  const [searchParams, setSearchParams] = useSearchParams();
  const lastProcessedProjectDeepLink = useRef<string | null>(null);
  const retriedProjectDeepLink = useRef<string | null>(null);
  const lastLoadedSearchRef = useRef<string | null>(null);
  const lastScrolledTaskId = useRef<string | null>(null);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  const [projectDeepLinkError, setProjectDeepLinkError] = useState('');
  const [taskDeepLinkError, setTaskDeepLinkError] = useState('');

  const [projects, setProjects] = useState<any[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsLoadedOnce, setProjectsLoadedOnce] = useState(false);
  const [projectsError, setProjectsError] = useState('');

  const [activeTab, setActiveTab] = useState<'my_projects' | 'discover'>('my_projects');
  const [mobileKanbanStage, setMobileKanbanStage] = useState<'todo' | 'in_progress' | 'review' | 'done'>('todo');
  const [publicProjects, setPublicProjects] = useState<any[]>([]);
  const [publicLoading, setPublicLoading] = useState(false);
  const [publicSearchQuery, setPublicSearchQuery] = useState('');
  const [myProjectsSearchQuery, setMyProjectsSearchQuery] = useState('');
  const [collaboratingProjectId, setCollaboratingProjectId] = useState<string | null>(null);

  const [collaborators, setCollaborators] = useState<any[]>([]);

  const loadPublicProjects = async () => {
    setPublicLoading(true);
    try {
      const res = await api.getPublicProjects();
      setPublicProjects(res.data.data || []);
    } catch (err) {
      console.error('Failed to load public projects:', err);
    } finally {
      setPublicLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'discover') {
      loadPublicProjects();
    }
  }, [activeTab]);

  const handleRequestCollaboration = async (projectId: string) => {
    setCollaboratingProjectId(projectId);
    try {
      await api.requestProjectCollaboration(projectId);
      alert('Collaboration request sent successfully!');
      await loadPublicProjects();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to send collaboration request');
    } finally {
      setCollaboratingProjectId(null);
    }
  };

  const [teams, setTeams] = useState<any[]>([]);

  // Projects UX + reliability pass: selection is tracked by ID only, and
  // the selected project object is DERIVED from the current `projects`
  // array -- this is what makes edit/delete mutation responses become
  // authoritative automatically (patch `projects`, selectedProject
  // reflects it on the next render) without a second, separate
  // "selectedProject" object to keep in sync.
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const selectedProject = projects.find((p) => p.project_id === selectedProjectId) || null;
  // Mutation-race fix: every task mutation handler (create/update-status/
  // edit/delete) closes over `selectedProject` from the render it was
  // DEFINED in -- if the user switches projects while that mutation's
  // request is still in flight, the handler's own closure is stale by
  // the time it resolves and calls loadTasks(). A plain ref (updated
  // every render, same pattern as SOSHub.tsx's selectedTeamRef) gives
  // loadTasks() a way to check the TRUE current selection regardless of
  // which render's closure triggered it.
  const selectedProjectIdRef = useRef<string | null>(null);
  selectedProjectIdRef.current = selectedProjectId;

  const [tasks, setTasks] = useState<any[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksLoadedOnce, setTasksLoadedOnce] = useState(false);
  const [tasksError, setTasksError] = useState('');

  // Task assignment & collaboration: candidate assignees for the
  // SELECTED PROJECT's team. Sourced from GET /teams/:teamId/members
  // (already exists, already used by Teams.tsx, already gated by
  // requireTeamMembership -- the same-or-stricter rule canAccessProject
  // itself relies on) rather than any new "all users" endpoint. Keyed on
  // the project's team_id (not project_id) so switching between two
  // projects that share the same team reuses the already-loaded list
  // instead of refetching it.
  const [members, setMembers] = useState<any[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersLoadedOnce, setMembersLoadedOnce] = useState(false);
  const [membersError, setMembersError] = useState('');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showAIModal, setShowAIModal] = useState(false);
  const [showTaskModal, setShowTaskModal] = useState(false);

  // Duplicate-submission guards -- one per independent mutation, not a
  // single shared `loading` flag, so an in-flight create-project can't
  // disable an unrelated task-status control and vice versa.
  const [creatingProject, setCreatingProject] = useState(false);
  const [savingProjectEdit, setSavingProjectEdit] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [analyzingProject, setAnalyzingProject] = useState(false);
  const [creatingFromAI, setCreatingFromAI] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);
  const [savingTaskEdit, setSavingTaskEdit] = useState(false);

  const [aiAnalysis, setAiAnalysis] = useState<any>(null);
  const [aiError, setAiError] = useState('');

  const [newProject, setNewProject] = useState({
    projectName: '',
    description: '',
    teamId: '',
    priority: 'medium',
    deadline: '',
    isPublic: true,
  });

  const [editProjectDraft, setEditProjectDraft] = useState<{
    project_name: string;
    description: string;
    team_id: string;
    priority: string;
    status: string;
    deadline: string;
    is_public: boolean;
  } | null>(null);

  const [aiInput, setAiInput] = useState({
    projectName: '',
    description: '',
    requirements: '',
  });

  const emptyTaskDraft = {
    title: '',
    description: '',
    priority: 'medium',
    due_date: '',
    subtasks: [] as Array<{ id: string; title: string; completed: boolean }>,
    owner: '',
    reviewer: '',
    contributors: [] as string[],
    dependencies: [] as string[],
  };
  const [newTask, setNewTask] = useState(emptyTaskDraft);

  // Task edit: the task being edited (for self-dependency exclusion and
  // defaults) plus a SEPARATE draft -- same server-truth-sync reasoning
  // as editProjectDraft: typing must never mutate the confirmed task
  // card, and a failed save must not leave an unconfirmed edit visible.
  const [editingTask, setEditingTask] = useState<any>(null);
  const [editTaskDraft, setEditTaskDraft] = useState<typeof emptyTaskDraft & { status: string } | null>(null);
  const [editTaskError, setEditTaskError] = useState<string | null>(null);

  // Stale-response/race-protection refs -- same version-token pattern
  // already proven in Teams.tsx/Goals.tsx/SOSHub.tsx, one per independent
  // async resource (projects, tasks, members) so a stale response from a
  // previous selection can never overwrite a newer one.
  const loadProjectsVersion = useRef(0);
  const loadTasksVersion = useRef(0);
  const loadMembersVersion = useRef(0);

  useEffect(() => {
    loadProjects();
    loadTeams();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Context switch: clear the previous project's tasks immediately so
    // Project A's tasks can never render under Project B's header, even
    // for one frame, and mark "not loaded yet" for the new selection so
    // the blocking loading state is correct for a genuine first load of
    // this project's tasks (as opposed to a same-project background
    // refresh after a mutation, which must NOT blank the board -- see
    // loadTasks()).
    setTasks([]);
    setTasksError('');
    setTasksLoadedOnce(false);
    loadTasks();
    loadCollaborators();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId]);

  const loadCollaborators = async () => {
    if (!selectedProjectId) {
      setCollaborators([]);
      return;
    }
    try {
      const res = await api.getProjectCollaborators(selectedProjectId);
      setCollaborators(res.data.data || []);
    } catch {
      setCollaborators([]);
    }
  };

  const handleAcceptCollaboration = async (targetUserId: string) => {
    if (!selectedProjectId) return;
    try {
      await api.acceptProjectCollaboration(selectedProjectId, targetUserId);
      await loadCollaborators();
      await loadProjects();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to accept collaboration request');
    }
  };

  const handleRejectCollaboration = async (targetUserId: string) => {
    if (!selectedProjectId) return;
    try {
      await api.rejectProjectCollaboration(selectedProjectId, targetUserId);
      await loadCollaborators();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to reject collaboration request');
    }
  };

  const handleApproveTask = async (taskId: string) => {
    try {
      await api.approveTask(taskId);
      await loadTasks();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to approve task');
    }
  };

  const handleRequestTaskChanges = async (taskId: string) => {
    const reason = prompt('Reason for requesting changes:');
    if (reason === null) return;
    try {
      await api.requestTaskChanges(taskId, reason);
      await loadTasks();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to request task changes');
    }
  };

  const handleWithdrawTaskFromReview = async (taskId: string) => {
    try {
      await api.withdrawTaskFromReview(taskId);
      await loadTasks();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to withdraw task from review');
    }
  };

  const handleSubmitTaskForReview = async (taskId: string) => {
    try {
      await api.submitTaskForReview(taskId);
      await loadTasks();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to submit task for review');
    }
  };

  // Notification deep-link: reacts to `searchParams` itself, not just
  // mount -- clicking a Projects notification while already on /projects
  // (same route, only the query string changes) does not remount this
  // component. Waits for `projects` to actually be populated (covers the
  // fresh-page-load case where the param is present before
  // getMyProjects() resolves).
  useEffect(() => {
    const projectId = searchParams.get('projectId');
    const taskId = searchParams.get('taskId');
    if (!projectId && !taskId) {
      lastProcessedProjectDeepLink.current = null;
      retriedProjectDeepLink.current = null;
      return;
    }
    if (projectId) {
      setActiveTab('my_projects');
    }
    const deepLinkKey = `${projectId || ''}:${taskId || ''}`;
    if (lastProcessedProjectDeepLink.current === deepLinkKey) return;
    if (projectsLoading) return;

    let target = projectId ? projects.find((p: any) => p.project_id === projectId) : null;
    if (!target && !projectId && taskId) {
      target = projects.find((p: any) => p.project_id === selectedProjectId) || projects[0] || null;
    }

    if (target) {
      lastProcessedProjectDeepLink.current = deepLinkKey;
      setProjectDeepLinkError('');
      setSelectedProjectId(target.project_id);
      if (taskId) {
        setTaskDeepLinkError('');
        setHighlightedTaskId(taskId);
        loadTasks(target.project_id);
      }
      setSearchParams({}, { replace: true });
    } else if (projectsLoadedOnce && projectId) {
      if (lastLoadedSearchRef.current !== searchParams.toString() && retriedProjectDeepLink.current !== deepLinkKey) {
        retriedProjectDeepLink.current = deepLinkKey;
        void loadProjects();
        return;
      }
      lastProcessedProjectDeepLink.current = deepLinkKey;
      setProjectDeepLinkError("You no longer have access to that project, or it doesn't exist.");
      setSelectedProjectId((current) => {
        if (current && projects.some((p: any) => p.project_id === current)) return current;
        return projects[0]?.project_id ?? null;
      });
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, projects, projectsLoadedOnce, projectsLoading]);

  // Deep-linked task: scroll to / confirm it once this project's tasks
  // have actually finished loading. Keyed on the task ID itself (not a
  // one-shot boolean) so a second, different deep-linked task is still
  // scrolled to, while a same-project mutation refresh for the SAME
  // already-scrolled task doesn't re-scroll the board.
  useEffect(() => {
    if (!highlightedTaskId || highlightedTaskId === lastScrolledTaskId.current || !tasksLoadedOnce) return;
    const found = tasks.some((t) => t.task_id === highlightedTaskId);
    if (!found) {
      if (tasksLoading) return;
      setTaskDeepLinkError("That task is no longer available, or you don't have access to it.");
      return;
    }
    lastScrolledTaskId.current = highlightedTaskId;
    setTaskDeepLinkError('');
    const el = document.getElementById(`task-${highlightedTaskId}`);
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightedTaskId, tasksLoadedOnce, tasksLoading, tasks]);

  useEffect(() => {
    // Member list is TEAM-scoped, not project-scoped -- keyed on team_id
    // so switching between two projects under the same team does not
    // refetch, but switching to a different team (or an independent
    // project) does, with the same context-switch clear pattern as tasks.
    setMembers([]);
    setMembersError('');
    setMembersLoadedOnce(false);
    loadMembers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProject?.team_id]);

  useRealtime((event: RealtimeEvent) => {
    // Realtime events: refresh the currently-selected project's tasks and collaborators
    // automatically so card movements and edits reflect on all screens without manual refresh.
    if (
      event.type.startsWith('task.') ||
      event.type.startsWith('blocker.') ||
      event.type.startsWith('project.')
    ) {
      if (selectedProjectIdRef.current) {
        loadTasks();
        loadCollaborators();
      }
    }
    if (event.type.startsWith('project.') || event.type === 'notification.created') {
      loadProjects();
    }
  });

  const loadProjects = async () => {
    const requestVersion = ++loadProjectsVersion.current;
    const searchAtStart = searchParams.toString();
    setProjectsLoading(true);
    setProjectsError('');
    try {
      const response = await api.getMyProjects();
      if (loadProjectsVersion.current !== requestVersion) return;
      const data = response.data.data;
      lastLoadedSearchRef.current = searchAtStart;
      setProjects(data);
      setProjectsLoadedOnce(true);

      // Default-select is skipped when a projectId deep link is currently
      // pending -- the dedicated deep-link effect below owns selection in
      // that case, so this doesn't race it and briefly select the wrong
      // project.
      if (!searchParams.get('projectId')) {
        setSelectedProjectId((current) => {
          if (current && data.some((p: any) => p.project_id === current)) return current;
          return data[0]?.project_id ?? null;
        });
      }
    } catch (error: any) {
      if (loadProjectsVersion.current !== requestVersion) return;
      console.error('Failed to load projects:', error);
      setProjectsError(error.response?.data?.error || 'Failed to load projects. Please try again.');
    } finally {
      if (loadProjectsVersion.current === requestVersion) setProjectsLoading(false);
    }
  };

  const loadTeams = async () => {
    try {
      const response = await api.getMyTeams();
      setTeams(response.data.data);
    } catch (error) {
      console.error('Failed to load teams:', error);
    }
  };

  // The ONE authoritative task-loading path -- called by the
  // selection-change effect above (project switch / initial auto-select)
  // AND directly by every task mutation handler below (create/update/
  // delete) for a same-project refresh. Deliberately does not clear
  // `tasks`/reset `tasksLoadedOnce` itself -- a same-project refresh must
  // preserve the currently-visible tasks and avoid the blocking spinner.
  // `projectIdOverride` lets a mutation handler tell loadTasks() exactly
  // which project it operated on (the value from ITS OWN render's
  // closure -- genuinely correct data, not a bug in itself). What
  // matters is that loadTasks() then validates that ID against the LIVE
  // selection (selectedProjectIdRef, not a closure) before ever fetching
  // or applying anything -- a mutation's refresh for a project the user
  // has since switched away from becomes a safe no-op instead of
  // silently corrupting the now-displayed project's task list or its
  // shared version counter.
  const loadTasks = async (projectIdOverride?: string) => {
    const projectId = projectIdOverride ?? selectedProjectIdRef.current;
    if (!projectId) {
      setTasksLoading(false);
      return;
    }
    if (projectId !== selectedProjectIdRef.current) return;

    const requestVersion = ++loadTasksVersion.current;
    setTasksLoading(true);
    setTasksError('');
    try {
      const response = await api.getProjectTasks(projectId);
      if (loadTasksVersion.current !== requestVersion || projectId !== selectedProjectIdRef.current) return;
      setTasks(response.data.data);
      setTasksLoadedOnce(true);
    } catch (error: any) {
      if (loadTasksVersion.current !== requestVersion || projectId !== selectedProjectIdRef.current) return;
      console.error('Failed to load tasks:', error);
      setTasksError(error.response?.data?.error || 'Failed to load tasks. Please try again.');
    } finally {
      if (loadTasksVersion.current === requestVersion) setTasksLoading(false);
    }
  };

  // The ONE authoritative member-loading path, mirroring loadTasks()'s
  // shape exactly. An independent project (no team_id) has no fetch to
  // perform at all -- canAccessProject/canWriteProject can never match
  // anyone but the creator when team_id is null, so there is no backend-
  // valid "other assignee" to look up.
  const loadMembers = async () => {
    const teamId = selectedProject?.team_id;
    const requestVersion = ++loadMembersVersion.current;
    if (!teamId) {
      setMembersLoading(false);
      setMembersLoadedOnce(true);
      return;
    }
    setMembersLoading(true);
    setMembersError('');
    try {
      const response = await api.getTeamMembers(teamId);
      if (loadMembersVersion.current !== requestVersion) return;
      setMembers(response.data.data);
      setMembersLoadedOnce(true);
    } catch (error: any) {
      if (loadMembersVersion.current !== requestVersion) return;
      console.error('Failed to load team members:', error);
      setMembersError(error.response?.data?.error || 'Failed to load assignment options. Please try again.');
    } finally {
      if (loadMembersVersion.current === requestVersion) setMembersLoading(false);
    }
  };

  const selectProject = (project: any) => {
    if (project.project_id === selectedProjectId) return;
    setSelectedProjectId(project.project_id);
    setTasks([]);
    setTasksError('');
    setTasksLoadedOnce(false);
  };

  // ---------------------------------------------------------------------
  // Permissions -- mirrors the backend exactly (canWriteProject /
  // isProjectCreator in projects.repository.ts), using data already
  // fetched (getMyTeams already returns the caller's own role per team as
  // `my_role` -- no extra request needed). The backend remains
  // authoritative regardless; this only controls whether a control that
  // the backend would reject is shown at all.
  // ---------------------------------------------------------------------
  const isProjectCreator = !!selectedProject && !!user && selectedProject.created_by === user.user_id;
  const isAcceptedCollaborator = collaborators.some(
    (c) => c.user_id === user?.user_id && c.status === 'accepted'
  );
  const myRoleInProjectTeam = selectedProject?.team_id
    ? teams.find((t) => t.team_id === selectedProject.team_id)?.my_role
    : null;
  const isProjectTeamLeader = !!selectedProject?.team_id && !!myRoleInProjectTeam && ['owner', 'admin', 'manager'].includes(myRoleInProjectTeam);
  const canWriteProject = isProjectCreator || isAcceptedCollaborator || (!!myRoleInProjectTeam && myRoleInProjectTeam !== 'viewer');
  const canDeleteProject = isProjectCreator;

  const canEditTask = (task: any) => {
    if (!user) return false;
    const isTaskOwner = task.owner === user.user_id;
    const isTaskCreator = task.created_by === user.user_id;
    const isTaskContributor = Array.isArray(task.contributors) && task.contributors.includes(user.user_id);
    // The parent-classroom owner may edit child-team tasks too (the server allows it), which is also how they replace a stuck reviewer.
    return isProjectCreator || isProjectTeamLeader || isClassOwner || isTaskOwner || isTaskCreator || isTaskContributor || isAcceptedCollaborator;
  };

  const canDeleteTaskForUser = (task: any) => {
    if (!user) return false;
    const isTaskCreator = task.created_by === user.user_id;
    return isProjectCreator || isProjectTeamLeader || isTaskCreator;
  };

  const canChangeTaskStatus = (task: any) => {
    if (!user) return false;
    const isTaskOwner = task.owner === user.user_id;
    const isTaskCreator = task.created_by === user.user_id;
    const isTaskContributor = Array.isArray(task.contributors) && task.contributors.includes(user.user_id);
    const isReviewer = task.reviewer === user.user_id;
    return isProjectCreator || isProjectTeamLeader || isTaskOwner || isTaskCreator || isTaskContributor || isReviewer;
  };

  const canSubmitTaskForReview = (task: any) => {
    if (!user) return false;
    // Project owner or team leader never submits tasks to themselves for review
    if (isProjectCreator || isProjectTeamLeader) return false;
    if (task.status !== 'todo' && task.status !== 'in_progress') return false;
    const isTaskOwner = task.owner === user.user_id;
    const isTaskContributor = Array.isArray(task.contributors) && task.contributors.includes(user.user_id);
    const isUnassignedCreator = task.created_by === user.user_id && !task.owner;
    return isTaskOwner || isTaskContributor || isUnassignedCreator;
  };

  // The person who submitted a team task can take it back out of review (the server checks who actually submitted).
  const canWithdrawTaskFromReview = (task: any) => {
    if (!user || !selectedProject?.team_id || task.status !== 'review') return false;
    const isTaskOwner = task.owner === user.user_id;
    const isTaskContributor = Array.isArray(task.contributors) && task.contributors.includes(user.user_id);
    const isUnassignedCreator = task.created_by === user.user_id && !task.owner;
    return isTaskOwner || isTaskContributor || isUnassignedCreator;
  };

  // Assignable users for the CURRENTLY SELECTED project -- the single
  // source of truth every assignment control (owner/reviewer/
  // contributors, in both the create and edit task forms) reads from.
  // Team project: the team roster already loaded. Independent project:
  // project owner + accepted collaborators.
  const ownerUser = selectedProject ? {
    user_id: selectedProject.created_by,
    full_name: selectedProject.owner_name || (selectedProject.created_by === user?.user_id ? user?.full_name || 'You' : 'Project Owner'),
    username: selectedProject.owner_username || ''
  } : null;

  const acceptedCollabs = collaborators
    .filter((c) => c.status === 'accepted')
    .map((c) => ({
      user_id: c.user_id,
      full_name: c.full_name,
      username: c.username,
    }));

  const assignableUsers = selectedProject?.team_id
    ? members
    : selectedProject
      ? [
          ...(ownerUser ? [ownerUser] : []),
          ...acceptedCollabs.filter((c) => c.user_id !== ownerUser?.user_id),
        ]
      : [];

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingProject) return;
    setCreatingProject(true);
    try {
      const response = await api.createProject(newProject);
      const created = response.data.data;
      setShowCreateModal(false);
      setNewProject({ projectName: '', description: '', teamId: '', priority: 'medium', deadline: '', isPublic: true });
      await loadProjects();
      setSelectedProjectId(created.project_id);
    } catch (error: any) {
      alert(error.response?.data?.error || 'Failed to create project');
    } finally {
      setCreatingProject(false);
    }
  };

  const openEditModal = () => {
    if (!selectedProject) return;
    setEditProjectDraft({
      project_name: selectedProject.project_name,
      description: selectedProject.description || '',
      team_id: selectedProject.team_id || '',
      priority: selectedProject.priority || 'medium',
      status: selectedProject.status || 'planning',
      deadline: selectedProject.deadline ? String(selectedProject.deadline).slice(0, 10) : '',
      is_public: selectedProject.is_public !== false,
    });
    setShowEditModal(true);
  };

  const handleUpdateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || !editProjectDraft || savingProjectEdit) return;
    setSavingProjectEdit(true);
    try {
      const payload: Record<string, any> = {
        project_name: editProjectDraft.project_name,
        description: editProjectDraft.description,
        team_id: editProjectDraft.team_id || null,
        priority: editProjectDraft.priority,
        status: editProjectDraft.status,
        is_public: editProjectDraft.is_public,
      };
      if (editProjectDraft.deadline) payload.deadline = editProjectDraft.deadline;

      const response = await api.updateProject(selectedProject.project_id, payload);
      const updated = response.data.data;
      setShowEditModal(false);
      setEditProjectDraft(null);
      setProjects((prev) => prev.map((p) => (p.project_id === updated.project_id ? updated : p)));
    } catch (error: any) {
      alert(error.response?.data?.error || 'Failed to update project');
    } finally {
      setSavingProjectEdit(false);
    }
  };

  const handleAIAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (analyzingProject) return;
    setAnalyzingProject(true);
    setAiError('');
    try {
      const response = await api.analyzeProject(aiInput);
      const data = response.data.data;
      if (
        data?.isFallback ||
        ((!data?.suggested_tasks || data.suggested_tasks.length === 0) &&
          Array.isArray(data?.risks) &&
          data.risks.includes('Unable to analyze at this time'))
      ) {
        setAiError('AI could not generate project tasks right now. Please check your AI configuration or try again.');
        return;
      }
      setAiAnalysis(data);
    } catch (error: any) {
      setAiError(error.response?.data?.error || 'Failed to analyze project. Please try again.');
    } finally {
      setAnalyzingProject(false);
    }
  };

  const handleCreateFromAI = async () => {
    if (creatingFromAI) return;
    setCreatingFromAI(true);
    setAiError('');
    try {
      const projectRes = await api.createProject({
        projectName: aiInput.projectName,
        description: aiInput.description,
        priority: 'medium',
      });
      const projectId = projectRes.data.data.project_id;

      for (const task of aiAnalysis?.suggested_tasks || []) {
        const rawPriority = String(task.priority || 'medium').toLowerCase();
        const normalizedPriority = ['low', 'medium', 'high'].includes(rawPriority) ? rawPriority : 'medium';
        await api.createTask(projectId, {
          title: task.title,
          description: task.description,
          priority: normalizedPriority,
        });
      }

      setShowAIModal(false);
      setAiAnalysis(null);
      setAiError('');
      setAiInput({ projectName: '', description: '', requirements: '' });
      await loadProjects();
      setSelectedProjectId(projectId);
    } catch (error: any) {
      setAiError(error.response?.data?.error || 'Failed to create project');
    } finally {
      setCreatingFromAI(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || creatingTask) return;
    const projectId = selectedProject.project_id;
    setCreatingTask(true);
    try {
      const payload: Record<string, any> = {
        title: newTask.title,
        description: newTask.description,
        priority: newTask.priority,
      };
      // createTaskSchema's owner/reviewer/contributors/dependencies are
      // all .optional() (not .nullable()) -- omit the key entirely when
      // unselected rather than sending an empty string/array.
      if (newTask.owner) payload.owner = newTask.owner;
      if (newTask.reviewer) payload.reviewer = newTask.reviewer;
      if (newTask.due_date) payload.due_date = newTask.due_date;
      if (newTask.subtasks.length > 0) payload.subtasks = newTask.subtasks;
      if (newTask.contributors.length > 0) payload.contributors = newTask.contributors;
      if (newTask.dependencies.length > 0) payload.dependencies = newTask.dependencies;

      await api.createTask(projectId, payload);
      setShowTaskModal(false);
      setNewTask(emptyTaskDraft);
      await loadTasks(projectId);
    } catch (error: any) {
      alert(error.response?.data?.error || 'Failed to create task');
    } finally {
      setCreatingTask(false);
    }
  };

  const handleUpdateTaskStatus = async (taskId: string, status: string) => {
    if (updatingTaskId) return;
    const projectId = selectedProject?.project_id;
    const currentTask = tasks.find((t) => t.task_id === taskId);
    // Team tasks become Done only by approval (from Review). Never approve on an accidental drag/click:
    // ask first, and if the request fails put the card back (reload = server truth).
    const isTeamTask = !!selectedProject?.team_id;
    const approving = status === 'done' && isTeamTask && currentTask?.status !== 'done';
    if (approving) {
      if (currentTask?.status !== 'review') {
        alert('Only tasks in Review can be approved. Ask the owner to submit it for review first.');
        return;
      }
      if (!confirm(`Approve "${currentTask?.title ?? 'this task'}" and mark it Done? This cannot be undone by dragging.`)) {
        return;
      }
    }
    setUpdatingTaskId(taskId);
    try {
      if (approving) {
        await api.approveTask(taskId);
      } else {
        await api.updateTask(taskId, {
          status,
          expected_updated_at: currentTask?.updated_at,
        });
      }
      await loadTasks(projectId);
    } catch (error: any) {
      await loadTasks(projectId);
      if (error.response?.status === 409) {
        return;
      }
      alert(error.response?.data?.error || 'Failed to update task');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const openEditTaskModal = (task: any) => {
    setEditingTask(task);
    setEditTaskError(null);
    setEditTaskDraft({
      title: task.title,
      description: task.description || '',
      priority: task.priority || 'medium',
      status: task.status || 'todo',
      due_date: task.due_date ? String(task.due_date).slice(0, 10) : '',
      subtasks: Array.isArray(task.subtasks) ? task.subtasks : [],
      owner: task.owner || '',
      reviewer: task.reviewer || '',
      contributors: Array.isArray(task.contributors) ? task.contributors : [],
      dependencies: Array.isArray(task.dependencies) ? task.dependencies : [],
    });
  };

  const handleSaveTaskEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask || !editTaskDraft || savingTaskEdit) return;
    const projectId = selectedProject?.project_id;
    setSavingTaskEdit(true);
    setEditTaskError(null);
    try {
      // updateTaskSchema's owner/reviewer ARE .nullable() (unlike create)
      // -- an explicit null correctly clears a previous assignment,
      // rather than the field being silently omitted and left unchanged.
      await api.updateTask(editingTask.task_id, {
        title: editTaskDraft.title,
        description: editTaskDraft.description,
        owner: editTaskDraft.owner || null,
        reviewer: editTaskDraft.reviewer || null,
        contributors: editTaskDraft.contributors,
        dependencies: editTaskDraft.dependencies,
        status: editTaskDraft.status,
        priority: editTaskDraft.priority,
        due_date: editTaskDraft.due_date || null,
        subtasks: editTaskDraft.subtasks,
        expected_updated_at: editingTask.updated_at,
      });
      setEditingTask(null);
      setEditTaskDraft(null);
      // Server response for a single PUT is the raw row, not the
      // owner_user/contributor_users/dependency_tasks-enriched shape
      // GET /projects/:id/tasks returns -- loadTasks() is what makes the
      // task card's assignment chips/labels reflect server truth
      // immediately, not a hand-reconstructed guess.
      await loadTasks(projectId);
    } catch (error: any) {
      if (error.response?.status === 409) {
        await loadTasks(projectId);
      }
      const msg = error.response?.data?.error || 'Failed to update task';
      setEditTaskError(msg);
      alert(msg);
    } finally {
      setSavingTaskEdit(false);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (deletingTaskId) return;
    if (!confirm('Delete this task?')) return;
    const projectId = selectedProject?.project_id;
    setDeletingTaskId(taskId);
    try {
      await api.deleteTask(taskId);
      if (editingTask?.task_id === taskId) {
        setEditingTask(null);
        setEditTaskDraft(null);
      }
      await loadTasks(projectId);
    } catch (error: any) {
      alert(error.response?.data?.error || 'Failed to delete task');
    } finally {
      setDeletingTaskId(null);
    }
  };

  const handleDeleteProject = async () => {
    if (!selectedProject || deletingProject) return;
    if (!confirm('Delete this project and all its tasks? This cannot be undone.')) return;
    setDeletingProject(true);
    try {
      await api.deleteProject(selectedProject.project_id);
      await loadProjects();
    } catch (error: any) {
      alert(error.response?.data?.error || 'Failed to delete project');
    } finally {
      setDeletingProject(false);
    }
  };

  const getStatusColor = (status: string) => {
    const colors: any = {
      planning: 'gray', active: 'blue', completed: 'green', on_hold: 'yellow',
      todo: 'gray', in_progress: 'blue', review: 'yellow', done: 'green',
    };
    return colors[status] || 'gray';
  };

  const getPriorityColor = (priority: string) => {
    const colors: any = { low: 'green', medium: 'yellow', high: 'red' };
    return colors[priority] || 'gray';
  };

  const sortColumnTasks = (list: any[]) =>
    list.slice().sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  const tasksByStatus = {
    todo: sortColumnTasks(tasks.filter(t => t.status === 'todo')),
    in_progress: sortColumnTasks(tasks.filter(t => t.status === 'in_progress')),
    review: sortColumnTasks(tasks.filter(t => t.status === 'review')),
    done: sortColumnTasks(tasks.filter(t => t.status === 'done')),
  };

  const handleToggleCardSubtask = async (task: any, subtaskId: string) => {
    if (updatingTaskId) return;
    const projectId = selectedProject?.project_id;
    const currentSubtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const nextSubtasks = currentSubtasks.map((st: any) =>
      st.id === subtaskId ? { ...st, completed: !st.completed } : st
    );
    setUpdatingTaskId(task.task_id);
    try {
      await api.updateTask(task.task_id, {
        subtasks: nextSubtasks,
        expected_updated_at: task.updated_at,
      });
      await loadTasks(projectId);
    } catch (error: any) {
      if (error.response?.status === 409) await loadTasks(projectId);
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleReorderTask = async (columnStatus: keyof typeof tasksByStatus, taskIndex: number, direction: -1 | 1) => {
    const colTasks = tasksByStatus[columnStatus];
    const targetIdx = taskIndex + direction;
    if (targetIdx < 0 || targetIdx >= colTasks.length || updatingTaskId) return;
    const current = colTasks[taskIndex];
    const neighbor = colTasks[targetIdx];
    const projectId = selectedProject?.project_id;
    setUpdatingTaskId(current.task_id);
    try {
      await api.updateTask(current.task_id, {
        sort_order: targetIdx,
        expected_updated_at: current.updated_at,
      });
      await api.updateTask(neighbor.task_id, {
        sort_order: taskIndex,
        expected_updated_at: neighbor.updated_at,
      });
      await loadTasks(projectId);
    } catch {
      await loadTasks(projectId);
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleDropTaskOnColumn = async (targetStatus: 'todo' | 'in_progress' | 'review' | 'done') => {
    setDragOverStatus(null);
    if (!draggedTaskId) return;
    const task = tasks.find((t) => t.task_id === draggedTaskId);
    setDraggedTaskId(null);
    if (!task || task.status === targetStatus) return;
    if (!canChangeTaskStatus(task)) return;
    if (targetStatus === 'done' && !(isProjectCreator || isProjectTeamLeader)) return;
    await handleUpdateTaskStatus(task.task_id, targetStatus);
  };

  const renderSubtasksFields = <T extends typeof emptyTaskDraft>(
    draft: T,
    setDraft: (updater: (d: T) => T) => void,
    idPrefix: string
  ) => (
    <div className="space-y-2 border-t border-gray-100 pt-3">
      <label htmlFor={`${idPrefix}-subtask-input`} className="block text-sm font-medium text-gray-700">
        Subtasks ({draft.subtasks.length})
      </label>
      <div className="flex gap-2">
        <input
          id={`${idPrefix}-subtask-input`}
          type="text"
          value={newSubtaskInput}
          onChange={(e) => setNewSubtaskInput(e.target.value)}
          placeholder="Add a subtask..."
          className="input-field flex-1 text-sm"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const trimmed = newSubtaskInput.trim();
              if (!trimmed) return;
              setDraft((d) => ({
                ...d,
                subtasks: [...d.subtasks, { id: `st-${Date.now()}-${d.subtasks.length}`, title: trimmed, completed: false }],
              }));
              setNewSubtaskInput('');
            }
          }}
        />
        <button
          type="button"
          onClick={() => {
            const trimmed = newSubtaskInput.trim();
            if (!trimmed) return;
            setDraft((d) => ({
              ...d,
              subtasks: [...d.subtasks, { id: `st-${Date.now()}-${d.subtasks.length}`, title: trimmed, completed: false }],
            }));
            setNewSubtaskInput('');
          }}
          className="btn-secondary text-xs px-3"
          data-testid={`${idPrefix}-add-subtask-btn`}
        >
          + Add
        </button>
      </div>
      {draft.subtasks.length > 0 && (
        <div className="space-y-1.5 max-h-32 overflow-y-auto">
          {draft.subtasks.map((st) => (
            <div key={st.id} className="flex items-center justify-between gap-2 bg-gray-50 px-2.5 py-1.5 rounded-lg text-xs">
              <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={st.completed}
                  onChange={() =>
                    setDraft((d) => ({
                      ...d,
                      subtasks: d.subtasks.map((item) =>
                        item.id === st.id ? { ...item, completed: !item.completed } : item
                      ),
                    }))
                  }
                />
                <span className={`truncate ${st.completed ? 'line-through text-gray-400' : 'text-gray-800'}`}>
                  {st.title}
                </span>
              </label>
              <button
                type="button"
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    subtasks: d.subtasks.filter((item) => item.id !== st.id),
                  }))
                }
                aria-label={`Remove subtask ${st.title}`}
                className="text-gray-400 hover:text-red-600 font-bold"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const selectedProjectTeam = selectedProject?.team_id
    ? teams.find((t) => t.team_id === selectedProject.team_id)
    : null;

  const isProjectOwner = selectedProject?.created_by === user?.user_id;
  const isClassOwner = selectedProjectTeam?.parent_team_id
    ? teams.find((t) => t.team_id === selectedProjectTeam.parent_team_id)?.created_by === user?.user_id
    : false;
  const userMemberRole = selectedProjectTeam
    ? members.find((m) => m.user_id === user?.user_id)?.role
    : null;
  const isTeamLeaderOrAdmin = userMemberRole === 'owner' || userMemberRole === 'admin' || userMemberRole === 'manager' || selectedProjectTeam?.created_by === user?.user_id;
  const canAssignTasks = isProjectOwner || isTeamLeaderOrAdmin || isClassOwner;
  const pendingTasks = tasks.filter((t) => t.status === 'pending');

  const toggleArrayValue = (arr: string[], value: string) =>
    arr.includes(value) ? arr.filter((v) => v !== value) : [...arr, value];

  // Shared assignment-fields block: Owner/Reviewer selects + Contributors/
  // Dependencies checkbox groups. Used by BOTH the create-task and
  // edit-task forms so the two never drift out of sync. `excludeTaskId`
  // prevents a task from listing itself as a dependency candidate.
  const renderAssignmentFields = <T extends typeof emptyTaskDraft>(
    draft: T,
    setDraft: (updater: (d: T) => T) => void,
    idPrefix: string,
    excludeTaskId?: string
  ) => (
    <>
      {membersLoading && !membersLoadedOnce ? (
        <p className="text-xs text-gray-500">Loading assignment options…</p>
      ) : !membersLoadedOnce && !!membersError ? (
        <div role="alert" className="text-xs text-red-600">
          {membersError}{' '}
          <button type="button" onClick={loadMembers} className="underline">Retry</button>
        </div>
      ) : (
        <>
          {!selectedProject?.team_id && (
            <p className="text-xs text-gray-500">Independent project -- assign work to the owner or accepted collaborators.</p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${idPrefix}-owner`} className="block text-sm font-medium text-gray-700 mb-2">Owner (optional)</label>
              <select
                id={`${idPrefix}-owner`}
                value={draft.owner}
                onChange={(e) => setDraft((d) => ({ ...d, owner: e.target.value }))}
                className="input-field"
              >
                <option value="">Unassigned</option>
                {assignableUsers.map((u: any) => (
                  <option key={u.user_id} value={u.user_id}>{u.full_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${idPrefix}-reviewer`} className="block text-sm font-medium text-gray-700 mb-2">Reviewer (optional)</label>
              <select
                id={`${idPrefix}-reviewer`}
                value={draft.reviewer}
                onChange={(e) => setDraft((d) => ({ ...d, reviewer: e.target.value }))}
                className="input-field"
              >
                <option value="">Unassigned</option>
                {assignableUsers.map((u: any) => (
                  <option key={u.user_id} value={u.user_id}>{u.full_name}</option>
                ))}
              </select>
            </div>
          </div>

          {assignableUsers.length > 0 && (
            <fieldset className="border border-gray-200 rounded-lg p-3">
              <legend className="text-sm font-medium text-gray-700 px-1">Contributors (optional)</legend>
              <div className="max-h-28 overflow-y-auto space-y-1">
                {assignableUsers.map((u: any) => (
                  <label key={u.user_id} htmlFor={`${idPrefix}-contributor-${u.user_id}`} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      id={`${idPrefix}-contributor-${u.user_id}`}
                      type="checkbox"
                      checked={draft.contributors.includes(u.user_id)}
                      onChange={() => setDraft((d) => ({ ...d, contributors: toggleArrayValue(d.contributors, u.user_id) }))}
                      className="w-4 h-4 text-blue-600"
                    />
                    {u.full_name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </>
      )}

      {tasks.filter((t) => t.task_id !== excludeTaskId).length > 0 && (
        <fieldset className="border border-gray-200 rounded-lg p-3">
          <legend className="text-sm font-medium text-gray-700 px-1">Depends on (optional)</legend>
          <div className="max-h-28 overflow-y-auto space-y-1">
            {tasks.filter((t) => t.task_id !== excludeTaskId).map((t) => (
              <label key={t.task_id} htmlFor={`${idPrefix}-dependency-${t.task_id}`} className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  id={`${idPrefix}-dependency-${t.task_id}`}
                  type="checkbox"
                  checked={draft.dependencies.includes(t.task_id)}
                  onChange={() => setDraft((d) => ({ ...d, dependencies: toggleArrayValue(d.dependencies, t.task_id) }))}
                  className="w-4 h-4 text-blue-600"
                />
                {t.title} <span className="text-gray-400">({t.status})</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </>
  );

  return (
    <div className="min-h-full pb-12">
      <div className="bg-white/95 border-b border-slate-200/80">
        <div className="max-w-clean mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="hidden sm:flex w-14 h-14 rounded-2xl bg-[#E6F2FC] border border-[#A9CFEF]/70 p-1.5 items-center justify-center shrink-0">
                <img src="/illustrations/projects-board.png" alt="Projects workspace" className="w-full h-full object-contain" />
              </div>
              <div>
                <h1 className="text-[28px] font-semibold text-[#3B3552] tracking-tight leading-tight">Projects</h1>
                <p className="text-sm text-[#5A5373] mt-1">Manage your projects, collaborate across teams, and discover public work</p>
              </div>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <ContextualQuickGuide pageKey="projects" />
              <button onClick={() => setShowAIModal(true)} className="btn-secondary rounded-full min-h-[44px] px-5">
                🤖 AI Project Setup
              </button>
              <button onClick={() => setShowCreateModal(true)} className="btn-primary rounded-full min-h-[44px] px-5">
                + New Project
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="cc-subtabs mt-4">
            <button
              onClick={() => setActiveTab('my_projects')}
              className={`cc-subtab ${
                activeTab === 'my_projects'
                  ? 'cc-subtab-active'
                  : ''
              }`}
            >
              MY PROJECTS ({projects.length})
            </button>
            <button
              onClick={() => setActiveTab('discover')}
              className={`cc-subtab ${
                activeTab === 'discover'
                  ? 'cc-subtab-active'
                  : ''
              }`}
            >
              DISCOVER PROJECTS
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-clean mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6">
        {(projectDeepLinkError || taskDeepLinkError) && (
          <div role="alert" className="mb-6 p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-yellow-800 text-sm flex items-center justify-between">
            <span>{projectDeepLinkError || taskDeepLinkError}</span>
            <button
              type="button"
              onClick={() => { setProjectDeepLinkError(''); setTaskDeepLinkError(''); }}
              className="text-yellow-700 hover:text-yellow-900 text-xs underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'discover' ? (
          <div className="space-y-6">
            <div className="cc-card-clean p-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-[20px] font-semibold text-[#3B3552]">Discover Public Projects</h2>
                  <p className="text-sm text-[#5A5373] mt-0.5">Browse ongoing public team projects and request to collaborate safely.</p>
                </div>
                <div className="w-full sm:w-72">
                  <input
                    type="text"
                    placeholder="Search public projects..."
                    value={publicSearchQuery}
                    onChange={(e) => setPublicSearchQuery(e.target.value)}
                    className="input-field text-sm rounded-xl"
                  />
                </div>
              </div>

              {publicLoading ? (
                <div className="text-center py-12 text-gray-500">
                  <div className="spinner w-6 h-6 mx-auto mb-2"></div>
                  Loading discoverable projects...
                </div>
              ) : publicProjects.length === 0 ? (
                <div className="text-center py-12 text-sm text-[#5A5373]">
                  <img src="/illustrations/empty-teams.png" alt="No public projects" className="w-28 h-28 object-contain mx-auto mb-3" />
                  <p>No public projects available for discovery right now.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {publicProjects
                    .filter((p) =>
                      p.project_name.toLowerCase().includes(publicSearchQuery.toLowerCase()) ||
                      (p.description && p.description.toLowerCase().includes(publicSearchQuery.toLowerCase()))
                    )
                    .map((p, idx) => {
                      const isOwner = p.created_by === user?.user_id;
                      const pastelBanners = [
                        { bg: 'bg-[#E6F2FC] border-[#A9CFEF]/70', img: '/illustrations/projects-board.png' },
                        { bg: 'bg-[#F2EEFC] border-[#C1B7E6]/70', img: '/illustrations/goals-target.png' },
                        { bg: 'bg-[#FEF6DF] border-[#F3D98E]/80', img: '/illustrations/team-hub.png' },
                        { bg: 'bg-[#EAF7EE] border-[#B8DFC6]/80', img: '/illustrations/card-analytics.png' },
                      ];
                      const theme = pastelBanners[idx % pastelBanners.length];
                      return (
                        <div key={p.project_id} className="cc-card-clean p-6 flex flex-col justify-between">
                          <div>
                            <div className={`rounded-xl border px-3.5 py-2.5 mb-4 flex items-center justify-between ${theme.bg}`}>
                              <div className="flex items-center gap-2.5">
                                <img src={theme.img} alt="" aria-hidden="true" className="w-9 h-9 object-contain shrink-0" />
                                <span className="text-xs font-semibold text-[#3B3552] capitalize">{p.priority} priority</span>
                              </div>
                              <span className={`badge badge-${getStatusColor(p.status)} text-xs uppercase tracking-wider`}>
                                {p.status}
                              </span>
                            </div>
                            <h3 className="font-semibold text-[#3B3552] text-base mb-1.5">{p.project_name}</h3>
                            <p className="text-xs text-[#5A5373] line-clamp-3 mb-4">
                              {p.description || 'No public description provided.'}
                            </p>
                            <div className="text-xs text-[#5A5373] space-y-1.5 mb-4 border-t border-slate-100 pt-3">
                              <div className="flex items-center justify-between">
                                <span className="font-medium">Owner / Creator:</span>
                                <span className="font-semibold text-[#3B3552]">👤 {p.owner_name || (isOwner ? user?.full_name || 'You' : 'Project Creator')}</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="font-medium">Priority:</span>
                                <span className={`badge badge-${getPriorityColor(p.priority)} capitalize`}>{p.priority}</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="font-medium">Visibility:</span>
                                <span className="text-[#28734B] font-semibold">🌐 Public</span>
                              </div>
                            </div>
                          </div>

                          <div className="border-t border-slate-100 pt-3 flex items-center justify-between">
                            {isOwner ? (
                              <span className="text-xs font-semibold text-[#2E5B84] bg-[#E6F2FC] px-3 py-1 rounded-full">Your Project (Owner)</span>
                            ) : p.collaboration_status === 'accepted' ? (
                              <span className="text-xs font-semibold text-[#28734B] bg-[#EAF7EE] px-3 py-1 rounded-full">🤝 Collaborating</span>
                            ) : p.collaboration_status === 'pending' ? (
                              <span className="text-xs font-semibold text-[#9A6010] bg-[#FEF6DF] px-3 py-1 rounded-full">⏳ Request Pending</span>
                            ) : (
                              <button
                                onClick={() => handleRequestCollaboration(p.project_id)}
                                disabled={collaboratingProjectId === p.project_id}
                                className="btn-secondary rounded-full min-h-[44px] text-xs w-full py-2 flex items-center justify-center gap-1 font-semibold"
                              >
                                {collaboratingProjectId === p.project_id ? (
                                  'Requesting...'
                                ) : p.collaboration_status === 'rejected' || p.collaboration_status === 'revoked' ? (
                                  '🤝 Re-request Collaboration'
                                ) : (
                                  '🤝 Request to Collaborate'
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <div className="lg:col-span-1 space-y-4">
            <div className="cc-card-clean p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-semibold text-gray-900">Your Projects ({projects.length})</h2>
                {myProjectsSearchQuery && (
                  <span className="text-xs text-gray-500 font-medium">
                    {projects.filter((p) =>
                      p.project_name.toLowerCase().includes(myProjectsSearchQuery.toLowerCase()) ||
                      (p.description && p.description.toLowerCase().includes(myProjectsSearchQuery.toLowerCase())) ||
                      (p.owner_name && p.owner_name.toLowerCase().includes(myProjectsSearchQuery.toLowerCase()))
                    ).length} results
                  </span>
                )}
              </div>
              <div className="relative mb-3">
                <input
                  type="text"
                  placeholder="Search projects..."
                  value={myProjectsSearchQuery}
                  onChange={(e) => setMyProjectsSearchQuery(e.target.value)}
                  className="input-field text-xs pr-7 py-1.5"
                />
                {myProjectsSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setMyProjectsSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-xs font-bold"
                    aria-label="Clear search"
                  >
                    ✕
                  </button>
                )}
              </div>
              {projectsLoading && !projectsLoadedOnce ? (
                <div role="status" className="text-center text-gray-500 py-4 text-sm">
                  <div className="spinner w-5 h-5 mx-auto mb-2"></div>
                  Loading projects...
                </div>
              ) : !projectsLoadedOnce && !!projectsError ? (
                <div role="alert" className="text-center py-4">
                  <p className="text-red-600 text-sm mb-2">{projectsError}</p>
                  <button type="button" onClick={loadProjects} className="btn-secondary text-xs">Retry</button>
                </div>
              ) : (
                <div className="flex lg:block gap-2 lg:gap-0 lg:space-y-2 overflow-x-auto lg:overflow-x-visible lg:max-h-[32rem] lg:overflow-y-auto no-scrollbar pb-1 lg:pb-0 lg:pr-1">
                  {projectsLoadedOnce && !!projectsError && (
                    <div role="alert" className="p-2 mb-2 bg-red-50 border border-red-200 rounded text-red-800 text-xs text-center">
                      Failed to refresh projects. Showing the last known results.
                      <button type="button" onClick={loadProjects} className="underline ml-1">Retry</button>
                    </div>
                  )}
                  {projects
                    .filter((project) =>
                      project.project_name.toLowerCase().includes(myProjectsSearchQuery.toLowerCase()) ||
                      (project.description && project.description.toLowerCase().includes(myProjectsSearchQuery.toLowerCase())) ||
                      (project.owner_name && project.owner_name.toLowerCase().includes(myProjectsSearchQuery.toLowerCase()))
                    )
                    .map((project) => (
                      <button
                        key={project.project_id}
                        onClick={() => selectProject(project)}
                        className={`shrink-0 lg:shrink min-w-[180px] lg:min-w-0 lg:w-full text-left p-3 rounded-2xl lg:rounded-xl transition-all ${
                          selectedProject?.project_id === project.project_id
                            ? 'bg-[#E6F2FC] border-2 border-[#75AEE0]'
                            : 'bg-[var(--well-bg)] lg:bg-transparent hover:bg-[#F7F9FC] border-2 border-transparent'
                        }`}
                      >
                        <div className="font-medium text-gray-900">{project.project_name}</div>
                        <div className="text-[11px] text-gray-500 mt-0.5 font-medium">
                          👤 {project.owner_name || (project.created_by === user?.user_id ? user?.full_name || 'You' : 'Owner')}
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <span className={`badge badge-${getStatusColor(project.status)} text-xs`}>
                            {project.status}
                          </span>
                          <span className={`badge badge-${getPriorityColor(project.priority)} text-xs`}>
                            {project.priority}
                          </span>
                        </div>
                      </button>
                    ))}
                  {projects.filter((project) =>
                    project.project_name.toLowerCase().includes(myProjectsSearchQuery.toLowerCase()) ||
                    (project.description && project.description.toLowerCase().includes(myProjectsSearchQuery.toLowerCase())) ||
                    (project.owner_name && project.owner_name.toLowerCase().includes(myProjectsSearchQuery.toLowerCase()))
                  ).length === 0 && (
                    <p className="text-sm text-gray-500 text-center py-8">
                      {myProjectsSearchQuery ? `No projects matching "${myProjectsSearchQuery}"` : 'No projects yet'}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#1F1D2B] p-4 text-white shadow-clean-raised">
              <div className="flex items-center gap-3">
                <img src="/illustrations/copilot-rocket.png" alt="AI Project Architect" className="w-12 h-12 rounded-xl object-contain shrink-0 bg-white/10 p-1" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#F3D98E] uppercase tracking-wider">Smart Setup</p>
                  <p className="text-sm font-semibold text-white leading-snug">Plan tasks with AI</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAIModal(true)}
                className="mt-3 w-full rounded-full bg-white text-[#1F1D2B] hover:bg-[#F3D98E] font-semibold text-xs py-2.5 min-h-[44px] transition-colors"
              >
                Launch AI Planner
              </button>
            </div>
          </div>

          <div className="lg:col-span-3">
            {projectsLoading && !projectsLoadedOnce ? (
              <div role="status" className="cc-card-clean p-12 text-center text-gray-500">
                <div className="spinner w-8 h-8 mx-auto mb-4"></div>
                Loading projects...
              </div>
            ) : !projectsLoadedOnce && !!projectsError ? (
              <div role="alert" className="cc-card-clean p-12 text-center">
                <p className="text-red-600 mb-4">{projectsError}</p>
                <button type="button" onClick={loadProjects} className="btn-secondary rounded-full">Retry</button>
              </div>
            ) : selectedProject ? (
              <div className="space-y-6">
                <div className="cc-card-clean p-6">
                  <div className="flex flex-col md:flex-row items-start justify-between gap-4">
                    <div className="flex-1">
                      <h2 className="text-2xl font-bold text-gray-900">{selectedProject.project_name}</h2>
                      <p className="text-gray-600 mt-2">{selectedProject.description}</p>
                      <div className="flex items-center gap-4 text-xs text-gray-500 mt-2 flex-wrap font-medium">
                        <span>
                          👤 <strong>Owner:</strong> {selectedProject.owner_name || (selectedProject.created_by === user?.user_id ? user?.full_name || 'You' : 'Project Owner')}
                        </span>
                        <span>
                          <span aria-hidden="true">📁 </span>
                          {selectedProject.team_id ? `Team Project${selectedProjectTeam ? `: ${selectedProjectTeam.team_name}` : ''}` : 'Independent Project'}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 mt-4">
                        <span className={`badge badge-${getStatusColor(selectedProject.status)}`}>
                          {selectedProject.status}
                        </span>
                        <span className={`badge badge-${getPriorityColor(selectedProject.priority)}`}>
                          {selectedProject.priority} priority
                        </span>
                        <span className={`badge ${selectedProject.is_public ? 'badge-green' : 'badge-gray'}`}>
                          {selectedProject.is_public ? '🌐 Public' : '🔒 Private'}
                        </span>
                        {selectedProject.deadline && (
                          <span className="text-sm text-gray-500">
                            📅 {new Date(selectedProject.deadline).toLocaleDateString()}
                          </span>
                        )}
                      </div>

                      {/* Pending Collaboration Requests Section (Owner view) */}
                      {selectedProject.created_by === user?.user_id && collaborators.filter((c) => c.status === 'pending').length > 0 && (
                        <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-xl space-y-3 mt-4">
                          <div className="flex items-center justify-between">
                            <h4 className="font-bold text-sm text-indigo-900 flex items-center gap-2">
                              <span>🤝 Pending Collaboration Requests</span>
                              <span className="bg-indigo-600 text-white text-xs px-2 py-0.5 rounded-full font-bold">
                                {collaborators.filter((c) => c.status === 'pending').length}
                              </span>
                            </h4>
                          </div>
                          <div className="space-y-2">
                            {collaborators.filter((c) => c.status === 'pending').map((req) => (
                              <div key={req.user_id} className="p-3 bg-white rounded-lg border border-indigo-100 flex items-center justify-between gap-4">
                                <div>
                                  <div className="font-bold text-xs text-gray-900">{req.full_name} (@{req.username})</div>
                                  <div className="text-[11px] text-gray-500">Requested {new Date(req.requested_at).toLocaleDateString()}</div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleAcceptCollaboration(req.user_id)}
                                    className="btn-primary text-xs py-1 px-3"
                                  >
                                    Accept
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRejectCollaboration(req.user_id)}
                                    className="btn-secondary text-xs py-1 px-3 text-red-600 hover:bg-red-50"
                                  >
                                    Reject
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canWriteProject && (
                        <button onClick={() => setShowTaskModal(true)} className="btn-primary rounded-full min-h-[44px]">
                          + Add Task
                        </button>
                      )}
                      {canWriteProject && (
                        <button onClick={openEditModal} className="btn-secondary rounded-full min-h-[44px]">
                          ✏️ Edit
                        </button>
                      )}
                      {canDeleteProject && (
                        <button onClick={handleDeleteProject} disabled={deletingProject} className="btn-secondary rounded-full min-h-[44px] text-red-600 disabled:opacity-50">
                          {deletingProject ? 'Deleting...' : '🗑️ Delete'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {tasksLoading && !tasksLoadedOnce ? (
                  <div role="status" className="cc-card-clean p-12 text-center text-gray-500">
                    <div className="spinner w-6 h-6 mx-auto mb-3"></div>
                    Loading tasks...
                  </div>
                ) : !tasksLoadedOnce && !!tasksError ? (
                  <div role="alert" className="cc-card-clean p-12 text-center">
                    <p className="text-red-600 mb-4">{tasksError}</p>
                    <button type="button" onClick={() => loadTasks()} className="btn-secondary rounded-full">Retry</button>
                  </div>
                ) : (
                  <>
                    {tasksLoadedOnce && !!tasksError && (
                      <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-800 text-sm text-center">
                        Failed to refresh tasks. Showing the last known results.
                      </div>
                    )}
                    {pendingTasks.length > 0 && (
                      <div className="mb-6 p-4 bg-amber-50/70 border border-amber-200 rounded-xl space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="font-semibold text-amber-900 flex items-center gap-2">
                            <span>⏳ Pending Task Proposals</span>
                            <span className="badge badge-yellow text-xs">{pendingTasks.length}</span>
                          </h3>
                          <span className="text-xs text-amber-700 font-medium">
                            {canAssignTasks ? 'Requires Project Owner Approval' : 'Waiting for Project Owner approval'}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                          {pendingTasks.map((task) => (
                            <motion.div
                              key={task.task_id}
                              id={`task-${task.task_id}`}
                              layout
                              className={`p-3 bg-white/90 border rounded-lg shadow-sm ${
                                highlightedTaskId === task.task_id ? 'ring-2 ring-amber-500 border-amber-400' : 'border-amber-200'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="font-medium text-sm text-gray-900">{task.title}</div>
                                <span className={`badge badge-${getPriorityColor(task.priority)} text-xs shrink-0`}>
                                  {task.priority}
                                </span>
                              </div>
                              {task.description && (
                                <p className="text-xs text-gray-600 mt-1 line-clamp-2">{task.description}</p>
                              )}
                              <div className="mt-2 text-xs text-amber-800 font-medium">
                                ⏳ Waiting for Project Owner approval
                              </div>
                              {(canAssignTasks || task.created_by === user?.user_id) && (
                                <div className="flex items-center gap-2 mt-3 pt-2 border-t border-amber-100">
                                  {canAssignTasks && (
                                    <button
                                      type="button"
                                      onClick={() => handleApproveTask(task.task_id)}
                                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded transition-colors"
                                    >
                                      ✅ Approve
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openEditTaskModal(task)}
                                    className="px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs rounded transition-colors"
                                  >
                                    ✏️ Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTask(task.task_id)}
                                    className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 text-xs rounded transition-colors"
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                            </motion.div>
                          ))}
                        </div>
                      </div>
                    )}
                    {/* Mobile Segmented Stage Selector (< lg) */}
                    <div className="lg:hidden mb-3">
                      <MobileSegmentedTabs<'todo' | 'in_progress' | 'review' | 'done'>
                        active={mobileKanbanStage}
                        onChange={setMobileKanbanStage}
                        tabs={[
                          { id: 'todo', label: 'Todo', count: tasksByStatus.todo.length },
                          { id: 'in_progress', label: 'Active', count: tasksByStatus.in_progress.length },
                          { id: 'review', label: 'In Review', count: tasksByStatus.review.length },
                          { id: 'done', label: 'Completed', count: tasksByStatus.done.length },
                        ]}
                      />
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
                      {([
                        { key: 'todo', well: 'bg-[#E6F2FC]/65 border border-[#A9CFEF]/70', pill: 'bg-white text-[#2E5B84]' },
                        { key: 'in_progress', well: 'bg-[#FEF6DF]/75 border border-[#F3D98E]/80', pill: 'bg-white text-[#9A6010]' },
                        { key: 'review', well: 'bg-[#F2EEFC]/75 border border-[#C1B7E6]/80', pill: 'bg-white text-[#4E4380]' },
                        { key: 'done', well: 'bg-[#EAF7EE]/75 border border-[#B8DFC6]/80', pill: 'bg-white text-[#28734B]' },
                      ] as const).map(({ key: status, well, pill }) => (
                        <div
                          key={status}
                          onDragOver={(e) => {
                            if (draggedTaskId) {
                              e.preventDefault();
                              if (dragOverStatus !== status) setDragOverStatus(status);
                            }
                          }}
                          onDragLeave={() => {
                            if (dragOverStatus === status) setDragOverStatus(null);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            void handleDropTaskOnColumn(status);
                          }}
                          data-testid={`kanban-col-${status}`}
                          className={`${well} rounded-2xl lg:rounded-xl p-3.5 flex flex-col transition-colors ${
                            mobileKanbanStage !== status ? 'max-lg:hidden' : ''
                          } ${
                            dragOverStatus === status ? 'ring-2 ring-blue-400' : ''
                          }`}
                        >
                          <h3 className="font-semibold text-[#3B3552] text-sm mb-3 capitalize flex items-center justify-between">
                            <span>{status.replace('_', ' ')} ({tasksByStatus[status].length})</span>
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${pill}`}>
                              {tasksByStatus[status].length}
                            </span>
                          </h3>
                          <div className="space-y-2.5 flex-1">
                            {tasksByStatus[status].map((task, taskIdx) => {
                              const subtasksList: Array<{ id: string; title: string; completed: boolean }> = Array.isArray(task.subtasks) ? task.subtasks : [];
                              const completedSubtasks = subtasksList.filter((s) => s.completed).length;
                              const subtaskPct = subtasksList.length > 0 ? Math.round((completedSubtasks / subtasksList.length) * 100) : 0;
                              const isSubtasksExpanded = !!expandedSubtasksTaskIds[task.task_id];

                              return (
                              <motion.div
                                key={task.task_id}
                                id={`task-${task.task_id}`}
                                layout
                                draggable={canChangeTaskStatus(task)}
                                onDragStart={() => setDraggedTaskId(task.task_id)}
                                onDragEnd={() => {
                                  setDraggedTaskId(null);
                                  setDragOverStatus(null);
                                }}
                                className={`cc-card-clean p-3.5 transition-shadow ${
                                  highlightedTaskId === task.task_id ? 'ring-2 ring-blue-500 border-blue-400' : ''
                                } ${canChangeTaskStatus(task) ? 'cursor-grab active:cursor-grabbing' : ''}`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="font-medium text-sm text-gray-900">{task.title}</div>
                                  {canChangeTaskStatus(task) && tasksByStatus[status].length > 1 && (
                                    <div className="flex items-center gap-0.5 shrink-0">
                                      <button
                                        type="button"
                                        disabled={taskIdx === 0 || updatingTaskId === task.task_id}
                                        onClick={() => void handleReorderTask(status, taskIdx, -1)}
                                        aria-label={`Move ${task.title} up`}
                                        data-testid={`task-move-up-${task.task_id}`}
                                        className="text-[11px] px-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"
                                      >
                                        ↑
                                      </button>
                                      <button
                                        type="button"
                                        disabled={taskIdx === tasksByStatus[status].length - 1 || updatingTaskId === task.task_id}
                                        onClick={() => void handleReorderTask(status, taskIdx, 1)}
                                        aria-label={`Move ${task.title} down`}
                                        data-testid={`task-move-down-${task.task_id}`}
                                        className="text-[11px] px-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"
                                      >
                                        ↓
                                      </button>
                                    </div>
                                  )}
                                </div>
                                <p className="text-xs text-gray-600 mt-1 line-clamp-2">{task.description}</p>

                                {subtasksList.length > 0 && (
                                  <div className="mt-2.5 space-y-1.5" data-testid={`task-subtasks-${task.task_id}`}>
                                    <div className="flex items-center justify-between text-[11px]">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedSubtasksTaskIds((prev) => ({
                                            ...prev,
                                            [task.task_id]: !prev[task.task_id],
                                          }))
                                        }
                                        className="font-semibold text-slate-600 hover:text-blue-600 flex items-center gap-1"
                                      >
                                        <span>{isSubtasksExpanded ? '▾' : '▸'} Subtasks</span>
                                        <span className="font-mono text-slate-500">
                                          ({completedSubtasks}/{subtasksList.length})
                                        </span>
                                      </button>
                                      <span className="text-[10px] font-mono text-slate-400">{subtaskPct}%</span>
                                    </div>
                                    <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                                      <div
                                        className="bg-emerald-500 h-full transition-all duration-300 rounded-full"
                                        style={{ width: `${subtaskPct}%` }}
                                      />
                                    </div>
                                    {isSubtasksExpanded && (
                                      <div className="pt-1 space-y-1">
                                        {subtasksList.map((st) => (
                                          <label
                                            key={st.id}
                                            className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer"
                                          >
                                            <input
                                              type="checkbox"
                                              checked={st.completed}
                                              disabled={!(canEditTask(task) || canChangeTaskStatus(task))}
                                              onChange={() => void handleToggleCardSubtask(task, st.id)}
                                            />
                                            <span className={st.completed ? 'line-through text-slate-400' : ''}>
                                              {st.title}
                                            </span>
                                          </label>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {/* Assignment display -- from the already-
                                    enriched getProjectTasks response
                                    (owner_user/reviewer_user/
                                    contributor_users/dependency_tasks),
                                    never a client-side guess. */}
                                {(task.owner_user || task.reviewer_user || (task.contributor_users?.length > 0) || (task.dependency_tasks?.length > 0)) && (
                                  <div className="mt-2 space-y-1 text-xs text-gray-500">
                                    {task.owner_user && <div>👤 Owner: {task.owner_user.full_name}</div>}
                                    {task.reviewer_user && <div>🔍 Reviewer: {task.reviewer_user.full_name}</div>}
                                    {task.contributor_users?.length > 0 && (
                                      <div>🤝 {task.contributor_users.map((u: any) => u.full_name).join(', ')}</div>
                                    )}
                                    {task.dependency_tasks?.length > 0 && (
                                      <div>🔗 Depends on: {task.dependency_tasks.map((t: any) => t.title).join(', ')}</div>
                                    )}
                                  </div>
                                )}

                                {task.status === 'review' && (isProjectCreator || isProjectTeamLeader) && (
                                  <div className="flex gap-1.5 mt-2.5 pt-2 border-t border-gray-100">
                                    <button
                                      type="button"
                                      onClick={() => handleApproveTask(task.task_id)}
                                      className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] rounded transition-colors"
                                    >
                                      ✅ Approve
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRequestTaskChanges(task.task_id)}
                                      className="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[11px] rounded transition-colors"
                                    >
                                      💬 Request Changes
                                    </button>
                                  </div>
                                )}

                                {task.status === 'review' && !(isProjectCreator || isProjectTeamLeader) && (
                                  <div className="mt-2.5 pt-2 border-t border-amber-100/60 flex items-center gap-1.5 text-xs text-amber-700 font-medium bg-amber-50/50 px-2 py-1 rounded">
                                    <span>⏳</span>
                                    <span>Awaiting Project Owner Review</span>
                                  </div>
                                )}

                                {canWithdrawTaskFromReview(task) && (
                                  <button
                                    type="button"
                                    onClick={() => handleWithdrawTaskFromReview(task.task_id)}
                                    className="mt-2 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 transition-colors flex items-center gap-1"
                                  >
                                    <span>↩️ Withdraw from Review</span>
                                  </button>
                                )}

                                {canSubmitTaskForReview(task) && (
                                  <button
                                    type="button"
                                    onClick={() => handleSubmitTaskForReview(task.task_id)}
                                    className="mt-2 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 transition-colors flex items-center gap-1"
                                  >
                                    <span>📤 Submit for Review</span>
                                  </button>
                                )}

                                <div className="flex items-center justify-between mt-2 gap-2">
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedTimelineTask(task)}
                                      data-testid={`task-timeline-btn-${task.task_id}`}
                                      title="View Timeline"
                                      aria-label={`View timeline for ${task.title}`}
                                      className="text-xs text-gray-500 hover:text-indigo-600 font-medium p-1 rounded hover:bg-indigo-50 transition-colors"
                                    >
                                      📜
                                    </button>
                                    <span className={`badge badge-${getPriorityColor(task.priority)} text-xs`}>
                                      {task.priority}
                                    </span>
                                    {task.due_date && (
                                      <span
                                        className={`text-[11px] font-medium px-1.5 py-0.5 rounded border whitespace-nowrap ${
                                          task.status !== 'done' && new Date(task.due_date) < new Date(new Date().toDateString())
                                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                                            : 'bg-slate-50 text-slate-600 border-slate-200'
                                        }`}
                                        data-testid={`task-due-date-${task.task_id}`}
                                      >
                                        📅 {new Date(task.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                      </span>
                                    )}
                                  </div>
                                  {(canChangeTaskStatus(task) || canEditTask(task) || canDeleteTaskForUser(task)) && (
                                    <div className="flex items-center gap-1 flex-wrap justify-end">
                                      {canChangeTaskStatus(task) && !(task.status === 'review' && !(isProjectCreator || isProjectTeamLeader)) && (
                                        <div className="flex lg:hidden items-center gap-1">
                                          {task.status !== 'todo' && (
                                            <button
                                              type="button"
                                              disabled={updatingTaskId === task.task_id}
                                              onClick={() =>
                                                handleUpdateTaskStatus(
                                                  task.task_id,
                                                  task.status === 'done'
                                                    ? 'review'
                                                    : task.status === 'review'
                                                    ? 'in_progress'
                                                    : 'todo'
                                                )
                                              }
                                              className="h-8 px-2.5 rounded-xl bg-[var(--well-bg)] border border-[var(--well-border)] text-[11px] font-bold text-[var(--text-primary)] disabled:opacity-40"
                                            >
                                              ← Back
                                            </button>
                                          )}
                                          {task.status !== 'done' &&
                                            !(task.status === 'review' && !(isProjectCreator || isProjectTeamLeader)) && (
                                              <button
                                                type="button"
                                                disabled={updatingTaskId === task.task_id}
                                                onClick={() =>
                                                  handleUpdateTaskStatus(
                                                    task.task_id,
                                                    task.status === 'todo'
                                                      ? 'in_progress'
                                                      : task.status === 'in_progress'
                                                      ? 'review'
                                                      : 'done'
                                                  )
                                                }
                                                className="h-8 px-2.5 rounded-xl bg-[var(--indigo-soft)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--indigo)] disabled:opacity-40"
                                              >
                                                Next →
                                              </button>
                                            )}
                                        </div>
                                      )}
                                      {canChangeTaskStatus(task) && (
                                        task.status === 'review' && !(isProjectCreator || isProjectTeamLeader) ? (
                                          <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200/60">
                                            In Review
                                          </span>
                                        ) : (
                                          <select
                                            value={task.status}
                                            onChange={(e) => handleUpdateTaskStatus(task.task_id, e.target.value)}
                                            disabled={updatingTaskId === task.task_id || deletingTaskId === task.task_id}
                                            aria-label={`Status for ${task.title}`}
                                            className="text-xs border border-gray-300 rounded px-2 py-1 disabled:opacity-50"
                                          >
                                            <option value="todo">To Do</option>
                                            <option value="in_progress">In Progress</option>
                                            <option value="review">Review</option>
                                            {(isProjectCreator || isProjectTeamLeader) && (
                                              <option value="done">Done</option>
                                            )}
                                          </select>
                                        )
                                      )}
                                      {canEditTask(task) && (
                                        <button
                                          type="button"
                                          onClick={() => openEditTaskModal(task)}
                                          disabled={deletingTaskId === task.task_id}
                                          aria-label={`Edit ${task.title}`}
                                          className="text-gray-600 hover:text-gray-900 text-xs disabled:opacity-50"
                                        >
                                          ✏️
                                        </button>
                                      )}
                                      {canDeleteTaskForUser(task) && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteTask(task.task_id)}
                                          disabled={deletingTaskId === task.task_id || updatingTaskId === task.task_id}
                                          aria-label={`Delete ${task.title}`}
                                          className="text-red-600 hover:text-red-700 text-xs disabled:opacity-50"
                                        >
                                          {deletingTaskId === task.task_id ? '...' : '🗑️'}
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </motion.div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                    {tasks.length === 0 && (
                      <div className="cc-card-clean p-10 text-center text-[#5A5373]">
                        <img src="/illustrations/empty-tasks.png" alt="No tasks" className="w-24 h-24 object-contain mx-auto mb-3" />
                        <p className="text-sm">No tasks yet. {canWriteProject ? 'Add your first task to get started.' : ''}</p>
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="cc-card-clean p-12 text-center">
                <img src="/illustrations/projects-board.png" alt="Select a project" className="w-28 h-28 object-contain mx-auto mb-4" />
                <h3 className="text-[20px] font-semibold text-[#3B3552] mb-2">No Project Selected</h3>
                <p className="text-sm text-[#5A5373] mb-6">Select a project or create a new one</p>
                <button onClick={() => setShowCreateModal(true)} className="btn-primary rounded-full min-h-[44px] px-6">
                  Create Your First Project
                </button>
              </div>
            )}
          </div>
        </div>
        )}
      </div>

      {/* Create Project Modal */}
      <AnimatePresence>
        {showCreateModal && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="pro-card p-6 w-full max-w-md max-h-[90vh] overflow-y-auto"
            >
              <h2 className="text-xl font-bold text-gray-900 mb-4">Create New Project</h2>
              <form onSubmit={handleCreateProject} className="space-y-4">
                <div>
                  <label htmlFor="project-name" className="block text-sm font-medium text-gray-700 mb-2">Project Name *</label>
                  <input
                    id="project-name"
                    type="text"
                    value={newProject.projectName}
                    onChange={(e) => setNewProject({ ...newProject, projectName: e.target.value })}
                    className="input-field"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="project-description" className="block text-sm font-medium text-gray-700 mb-2">Description (optional)</label>
                  <textarea
                    id="project-description"
                    value={newProject.description}
                    onChange={(e) => setNewProject({ ...newProject, description: e.target.value })}
                    className="input-field resize-none"
                    rows={3}
                  />
                </div>
                <div>
                  <label htmlFor="project-team" className="block text-sm font-medium text-gray-700 mb-2">Team (optional)</label>
                  <select
                    id="project-team"
                    value={newProject.teamId}
                    onChange={(e) => setNewProject({ ...newProject, teamId: e.target.value })}
                    className="input-field"
                  >
                    <option value="">Solo Project</option>
                    {teams.map((team) => (
                      <option key={team.team_id} value={team.team_id}>{team.team_name}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="project-priority" className="block text-sm font-medium text-gray-700 mb-2">Priority</label>
                    <select
                      id="project-priority"
                      value={newProject.priority}
                      onChange={(e) => setNewProject({ ...newProject, priority: e.target.value })}
                      className="input-field"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="project-deadline" className="block text-sm font-medium text-gray-700 mb-2">Deadline (optional)</label>
                    <input
                      id="project-deadline"
                      type="date"
                      value={newProject.deadline}
                      onChange={(e) => setNewProject({ ...newProject, deadline: e.target.value })}
                      className="input-field"
                    />
                  </div>
                </div>
                <div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      id="project-public"
                      type="checkbox"
                      checked={newProject.isPublic}
                      onChange={(e) => setNewProject({ ...newProject, isPublic: e.target.checked })}
                      className="w-4 h-4 text-blue-600"
                    />
                    <span className="text-sm font-medium text-gray-700">Public project (discoverable)</span>
                  </label>
                </div>
                <div className="flex gap-3">
                  <button type="submit" disabled={creatingProject} className="btn-primary flex-1 disabled:opacity-50">
                    {creatingProject ? 'Creating...' : 'Create Project'}
                  </button>
                  <button type="button" disabled={creatingProject} onClick={() => setShowCreateModal(false)} className="btn-secondary flex-1 disabled:opacity-50">
                    Cancel
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Project Modal */}
      <AnimatePresence>
        {showEditModal && editProjectDraft && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="pro-card p-6 w-full max-w-md max-h-[90vh] overflow-y-auto"
            >
              <h2 className="text-xl font-bold text-gray-900 mb-4">Edit Project</h2>
              <form onSubmit={handleUpdateProject} className="space-y-4">
                <div>
                  <label htmlFor="edit-project-name" className="block text-sm font-medium text-gray-700 mb-2">Project Name *</label>
                  <input
                    id="edit-project-name"
                    type="text"
                    value={editProjectDraft.project_name}
                    onChange={(e) => setEditProjectDraft({ ...editProjectDraft, project_name: e.target.value })}
                    className="input-field"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="edit-project-description" className="block text-sm font-medium text-gray-700 mb-2">Description (optional)</label>
                  <textarea
                    id="edit-project-description"
                    value={editProjectDraft.description}
                    onChange={(e) => setEditProjectDraft({ ...editProjectDraft, description: e.target.value })}
                    className="input-field resize-none"
                    rows={3}
                  />
                </div>
                <div>
                  <label htmlFor="edit-project-team" className="block text-sm font-medium text-gray-700 mb-2">Team (optional)</label>
                  <select
                    id="edit-project-team"
                    value={editProjectDraft.team_id}
                    onChange={(e) => setEditProjectDraft({ ...editProjectDraft, team_id: e.target.value })}
                    className="input-field"
                  >
                    <option value="">Solo Project</option>
                    {teams.map((team) => (
                      <option key={team.team_id} value={team.team_id}>{team.team_name}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="edit-project-status" className="block text-sm font-medium text-gray-700 mb-2">Status</label>
                    <select
                      id="edit-project-status"
                      value={editProjectDraft.status}
                      onChange={(e) => setEditProjectDraft({ ...editProjectDraft, status: e.target.value })}
                      className="input-field"
                    >
                      <option value="planning">Planning</option>
                      <option value="active">Active</option>
                      <option value="on_hold">On Hold</option>
                      <option value="completed">Completed</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="edit-project-priority" className="block text-sm font-medium text-gray-700 mb-2">Priority</label>
                    <select
                      id="edit-project-priority"
                      value={editProjectDraft.priority}
                      onChange={(e) => setEditProjectDraft({ ...editProjectDraft, priority: e.target.value })}
                      className="input-field"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="edit-project-deadline" className="block text-sm font-medium text-gray-700 mb-2">Deadline (optional)</label>
                  <input
                    id="edit-project-deadline"
                    type="date"
                    value={editProjectDraft.deadline}
                    onChange={(e) => setEditProjectDraft({ ...editProjectDraft, deadline: e.target.value })}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      id="edit-project-public"
                      type="checkbox"
                      checked={editProjectDraft.is_public}
                      onChange={(e) => setEditProjectDraft({ ...editProjectDraft, is_public: e.target.checked })}
                      className="w-4 h-4 text-blue-600"
                    />
                    <span className="text-sm font-medium text-gray-700">Public project (discoverable)</span>
                  </label>
                </div>
                <div className="flex gap-3">
                  <button type="submit" disabled={savingProjectEdit} className="btn-primary flex-1 disabled:opacity-50">
                    {savingProjectEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    disabled={savingProjectEdit}
                    onClick={() => { setShowEditModal(false); setEditProjectDraft(null); }}
                    className="btn-secondary flex-1 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* AI Project Setup Modal */}
      <AnimatePresence>
        {showAIModal && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="cc-card p-6 w-full max-w-2xl max-h-[90vh] overflow-auto"
            >
              <div className="flex items-center justify-between mb-4 rounded-xl bg-[#1F1D2B] text-white p-4">
                <div className="flex items-center gap-3">
                  <img src="/illustrations/copilot-rocket.png" alt="AI Project Setup" className="w-12 h-12 rounded-xl object-contain bg-white/10 p-1 shrink-0" />
                  <div>
                    <h2 className="text-lg font-semibold text-white">AI Project Setup</h2>
                    <p className="text-xs text-slate-300">Generate initial tasks, stack, and risks</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={analyzingProject || creatingFromAI}
                  onClick={() => { setAiAnalysis(null); setAiError(''); setShowAIModal(false); }}
                  className="text-slate-300 hover:text-white text-xl leading-none px-2 py-1"
                  aria-label="Close AI Project Setup"
                >
                  &times;
                </button>
              </div>
              {aiError && (
                <div role="alert" className="alert alert-error mb-4 text-xs">
                  {aiError}
                </div>
              )}
              {!aiAnalysis ? (
                <form onSubmit={handleAIAnalyze} className="space-y-4">
                  <div>
                    <label htmlFor="ai-project-name" className="block text-sm font-medium text-gray-700 mb-2">Project Name *</label>
                    <input
                      id="ai-project-name"
                      type="text"
                      value={aiInput.projectName}
                      onChange={(e) => setAiInput({ ...aiInput, projectName: e.target.value })}
                      className="input-field"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-project-description" className="block text-sm font-medium text-gray-700 mb-2">Description *</label>
                    <textarea
                      id="ai-project-description"
                      value={aiInput.description}
                      onChange={(e) => setAiInput({ ...aiInput, description: e.target.value })}
                      className="input-field resize-none"
                      rows={3}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-project-requirements" className="block text-sm font-medium text-gray-700 mb-2">Requirements (optional)</label>
                    <textarea
                      id="ai-project-requirements"
                      value={aiInput.requirements}
                      onChange={(e) => setAiInput({ ...aiInput, requirements: e.target.value })}
                      className="input-field resize-none"
                      rows={4}
                      placeholder="List any specific requirements, features, or constraints..."
                    />
                  </div>
                  <div className="flex gap-3">
                    <button type="submit" disabled={analyzingProject} className="btn-primary flex-1 disabled:opacity-50">
                      {analyzingProject ? 'Analyzing...' : '✨ Analyze with AI'}
                    </button>
                    <button type="button" disabled={analyzingProject} onClick={() => setShowAIModal(false)} className="btn-secondary flex-1 disabled:opacity-50">
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                    <h3 className="font-semibold text-green-900 mb-2">✅ Analysis Complete</h3>
                    <p className="text-sm text-green-700">AI has analyzed your project and generated recommendations</p>
                  </div>

                  <div>
                    <h3 className="font-semibold text-gray-900 mb-2">Suggested Tasks ({aiAnalysis.suggested_tasks?.length || 0})</h3>
                    <div className="space-y-2">
                      {aiAnalysis.suggested_tasks?.map((task: any, i: number) => (
                        <div key={i} className="p-3 bg-gray-50 rounded-lg">
                          <div className="flex items-start justify-between">
                            <div className="flex-1">
                              <div className="font-medium text-sm">{task.title}</div>
                              <div className="text-xs text-gray-600 mt-1">{task.description}</div>
                            </div>
                            <span className={`badge badge-${getPriorityColor(task.priority)} text-xs`}>
                              {task.priority}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <h3 className="font-semibold text-gray-900 mb-2">Tech Stack</h3>
                      <div className="flex flex-wrap gap-2">
                        {aiAnalysis.tech_stack?.map((tech: string, i: number) => (
                          <span key={i} className="badge badge-blue text-xs">{tech}</span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <h3 className="font-semibold text-gray-900 mb-2">Estimates</h3>
                      <div className="text-sm text-gray-700">
                        <div>Timeline: {aiAnalysis.timeline_estimate}</div>
                        <div>Team Size: {aiAnalysis.team_size_recommendation} people</div>
                      </div>
                    </div>
                  </div>

                  {aiAnalysis.risks?.length > 0 && (
                    <div>
                      <h3 className="font-semibold text-gray-900 mb-2">⚠️ Potential Risks</h3>
                      <ul className="text-sm text-gray-700 space-y-1">
                        {aiAnalysis.risks.map((risk: string, i: number) => (
                          <li key={i}>• {risk}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex gap-3">
                    <button onClick={handleCreateFromAI} disabled={creatingFromAI} className="btn-primary flex-1 disabled:opacity-50">
                      {creatingFromAI ? 'Creating...' : '🚀 Create Project with Tasks'}
                    </button>
                    <button disabled={creatingFromAI} onClick={() => { setAiAnalysis(null); setShowAIModal(false); }} className="btn-secondary flex-1 disabled:opacity-50">
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Create Task Modal */}
      <AnimatePresence>
        {showTaskModal && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="pro-card p-6 w-full max-w-md max-h-[90vh] overflow-auto"
            >
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-gray-900">Add New Task</h2>
                <button
                  type="button"
                  onClick={() => setShowTaskModal(false)}
                  className="p-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                  aria-label="Close modal"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <form onSubmit={handleCreateTask} className="space-y-4">
                <div>
                  <label htmlFor="task-title" className="block text-sm font-medium text-gray-700 mb-2">Task Title *</label>
                  <input
                    id="task-title"
                    type="text"
                    value={newTask.title}
                    onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
                    className="input-field"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="task-description" className="block text-sm font-medium text-gray-700 mb-2">Description (optional)</label>
                  <textarea
                    id="task-description"
                    value={newTask.description}
                    onChange={(e) => setNewTask({ ...newTask, description: e.target.value })}
                    className="input-field resize-none"
                    rows={3}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="task-priority" className="block text-sm font-medium text-gray-700 mb-2">Priority</label>
                    <select
                      id="task-priority"
                      value={newTask.priority}
                      onChange={(e) => setNewTask({ ...newTask, priority: e.target.value })}
                      className="input-field"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="task-due-date" className="block text-sm font-medium text-gray-700 mb-2">Due Date (optional)</label>
                    <input
                      id="task-due-date"
                      type="date"
                      value={newTask.due_date}
                      onChange={(e) => setNewTask({ ...newTask, due_date: e.target.value })}
                      className="input-field"
                    />
                  </div>
                </div>

                {canAssignTasks ? (
                  renderAssignmentFields(newTask, (updater) => setNewTask(updater), 'task-create')
                ) : (
                  <p className="text-xs text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                    ℹ️ As a project collaborator, your task proposal will be sent to the Project Owner for approval.
                  </p>
                )}

                {renderSubtasksFields(newTask, (updater) => setNewTask(updater), 'task-create')}

                <div className="flex gap-3">
                  <button type="submit" disabled={creatingTask} className="btn-primary flex-1 disabled:opacity-50">
                    {creatingTask ? 'Creating...' : 'Create Task'}
                  </button>
                  <button type="button" disabled={creatingTask} onClick={() => setShowTaskModal(false)} className="btn-secondary flex-1 disabled:opacity-50">
                    Cancel
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Task Modal */}
      <AnimatePresence>
        {editingTask && editTaskDraft && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="pro-card p-6 w-full max-w-md max-h-[90vh] overflow-auto"
            >
              <h2 className="text-xl font-bold text-gray-900 mb-4">Edit Task</h2>

              {editTaskError && (
                <div role="alert" className="p-3 mb-4 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg flex items-center justify-between">
                  <span>⚠️ {editTaskError}</span>
                  <button type="button" onClick={() => setEditTaskError(null)} className="text-red-500 hover:text-red-700 font-bold ml-2">✕</button>
                </div>
              )}

              <form onSubmit={handleSaveTaskEdit} className="space-y-4">
                <div>
                  <label htmlFor="edit-task-title" className="block text-sm font-medium text-gray-700 mb-2">Task Title *</label>
                  <input
                    id="edit-task-title"
                    type="text"
                    value={editTaskDraft.title}
                    onChange={(e) => setEditTaskDraft({ ...editTaskDraft, title: e.target.value })}
                    className="input-field"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="edit-task-description" className="block text-sm font-medium text-gray-700 mb-2">Description (optional)</label>
                  <textarea
                    id="edit-task-description"
                    value={editTaskDraft.description}
                    onChange={(e) => setEditTaskDraft({ ...editTaskDraft, description: e.target.value })}
                    className="input-field resize-none"
                    rows={3}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="edit-task-status" className="block text-sm font-medium text-gray-700 mb-2">Status</label>
                    {canAssignTasks ? (
                      <select
                        id="edit-task-status"
                        value={editTaskDraft.status}
                        onChange={(e) => setEditTaskDraft({ ...editTaskDraft, status: e.target.value })}
                        className="input-field"
                      >
                        <option value="todo">To Do</option>
                        <option value="in_progress">In Progress</option>
                        <option value="review">Review</option>
                        <option value="done">Done</option>
                        <option value="pending">Pending Approval</option>
                        <option value="submitted_for_review">Submitted for Review</option>
                        <option value="changes_requested">Changes Requested</option>
                      </select>
                    ) : (
                      <div className="input-field bg-amber-50 text-amber-800 border-amber-200 text-xs font-semibold flex items-center">
                        ⏳ Review (Auto on save)
                      </div>
                    )}
                  </div>
                  <div>
                    <label htmlFor="edit-task-priority" className="block text-sm font-medium text-gray-700 mb-2">Priority</label>
                    <select
                      id="edit-task-priority"
                      value={editTaskDraft.priority}
                      onChange={(e) => setEditTaskDraft({ ...editTaskDraft, priority: e.target.value })}
                      className="input-field"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="edit-task-due-date" className="block text-sm font-medium text-gray-700 mb-2">Due Date (optional)</label>
                  <input
                    id="edit-task-due-date"
                    type="date"
                    value={editTaskDraft.due_date}
                    onChange={(e) => setEditTaskDraft({ ...editTaskDraft, due_date: e.target.value })}
                    className="input-field"
                  />
                </div>

                {!canAssignTasks && (
                  <p className="text-xs text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                    ℹ️ As a project collaborator, any saved edits automatically submit this task for <strong>Project Owner Review</strong>.
                  </p>
                )}

                {canAssignTasks && renderAssignmentFields(editTaskDraft, (updater) => setEditTaskDraft((d) => (d ? updater(d) : d)), 'task-edit', editingTask.task_id)}

                {renderSubtasksFields(editTaskDraft, (updater) => setEditTaskDraft((d) => (d ? updater(d) : d)), 'task-edit')}

                <div className="flex gap-3">
                  <button type="submit" disabled={savingTaskEdit} className="btn-primary flex-1 disabled:opacity-50">
                    {savingTaskEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    disabled={savingTaskEdit}
                    onClick={() => { setEditingTask(null); setEditTaskDraft(null); setEditTaskError(null); }}
                    className="btn-secondary flex-1 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Task Work Activity Timeline Modal */}
      {selectedTimelineTask && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <WorkActivityTimeline
            artifactType="task"
            artifactId={selectedTimelineTask.task_id}
            title={selectedTimelineTask.title}
            onClose={() => setSelectedTimelineTask(null)}
          />
        </div>
      )}
    </div>
  );
}
