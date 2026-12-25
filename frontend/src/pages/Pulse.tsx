import { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../hooks/useAuth';
import * as api from '../services/api';
import AttentionActionCenter from '../components/AttentionActionCenter';
import CompactTeamSelector from '../components/common/CompactTeamSelector';
import WorkPulseFeed from '../components/WorkPulseFeed';
import { useUITheme } from '../hooks/useUITheme';
import { useRealtime, type RealtimeEvent } from '../hooks/useRealtime';
import LineChart from '../components/charts/LineChart';
import DonutChart from '../components/charts/DonutChart';
import ContextualQuickGuide from '../components/common/ContextualQuickGuide';
import PrivacyVisibilityBadge from '../components/common/PrivacyVisibilityBadge';
import MemberCheckInBar from '../components/MemberCheckInBar';
import { MobileSegmentedTabs } from '../components/common/MobileUI';

export default function Pulse() {
  const { user } = useAuth();
  const { uiTheme } = useUITheme();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activePulseTab, setActivePulseTab] = useState<'all' | 'log' | 'tasks' | 'feed' | 'trends'>('all');

  const [entryText, setEntryText] = useState('');
  const [logs, setLogs] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [showAIChat, setShowAIChat] = useState(false);
  const aiChatPanelRef = useRef<HTMLDivElement | null>(null);
  const suggestionsPanelRef = useRef<HTMLDivElement | null>(null);
  const [aiChatMessage, setAiChatMessage] = useState('');
  const [aiChatHistory, setAiChatHistory] = useState<any[]>([]);
  const [aiChatLoading, setAiChatLoading] = useState(false);
  const [selectedLog, setSelectedLog] = useState<any>(null);

  // Assigned Tasks
  const [assignedTasks, setAssignedTasks] = useState<any[]>([]);
  const [assignedTasksLoading, setAssignedTasksLoading] = useState(false);

  // Daily Work (Team Scoped)
  const [myTeams, setMyTeams] = useState<any[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(true);
  const [selectedTeam, setSelectedTeam] = useState(() => searchParams.get('teamId') || '');
  const [teamDataLoading, setTeamDataLoading] = useState(false);
  const [todaysSubmission, setTodaysSubmission] = useState<any>(null);
  const [workEntries, setWorkEntries] = useState<any[]>([]);
  const [newEntryText, setNewEntryText] = useState('');
  const [draftSummary, setDraftSummary] = useState<string | null>(null);
  const [confirmedSummary, setConfirmedSummary] = useState('');
  const [addingEntry, setAddingEntry] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [submittingWork, setSubmittingWork] = useState(false);

  // History
  const [showHistory, setShowHistory] = useState(false);
  const [historyRecords, setHistoryRecords] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  const wordCount = entryText.trim().split(/\s+/).filter(Boolean).length;
  const charCount = entryText.length;
  const progress = Math.min((charCount / 200) * 100, 100);

  const currentDateFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  useEffect(() => {
    loadLogs();
    loadSuggestions();
    loadMyTeams();
    loadAssignedTasks();
  }, []);

  useRealtime((event: RealtimeEvent) => {
    if (
      event.type.startsWith('task.') ||
      event.type.startsWith('submission.') ||
      event.type.startsWith('worklog.') ||
      event.type.startsWith('notification.')
    ) {
      void loadLogs();
      void loadAssignedTasks();
      if (selectedTeam) {
        void loadTeamWorkState(selectedTeam);
      }
    }
  });

  // When a quick action opens a panel, bring the panel into view so the
  // button click has an immediate, visible effect instead of only toggling state.
  useEffect(() => {
    if (showAIChat) {
      requestAnimationFrame(() => {
        aiChatPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }, [showAIChat]);

  useEffect(() => {
    if (showSuggestions && suggestions) {
      requestAnimationFrame(() => {
        suggestionsPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }, [showSuggestions, suggestions]);

  useEffect(() => {
    setTodaysSubmission(null);
    setWorkEntries([]);
    setDraftSummary(null);
    setConfirmedSummary('');
    setNewEntryText('');

    setShowHistory(false);
    setHistoryRecords([]);
    setHistoryLoaded(false);

    if (!selectedTeam) return;

    loadTeamWorkState(selectedTeam);
  }, [selectedTeam]);

  useEffect(() => {
    const urlTeamId = searchParams.get('teamId') || '';
    if (urlTeamId !== selectedTeam) {
      setSelectedTeam(urlTeamId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleSelectTeam = (teamId: string) => {
    setSelectedTeam(teamId);
    const next = new URLSearchParams(searchParams);
    if (teamId) {
      next.set('teamId', teamId);
    } else {
      next.delete('teamId');
    }
    setSearchParams(next, { replace: true });
  };

  const loadMyTeams = async () => {
    try {
      const response = await api.getMyTeams();
      setMyTeams(response.data.data || []);
    } catch (error) {
      console.error('Failed to load teams:', error);
    } finally {
      setTeamsLoading(false);
    }
  };

  const loadAssignedTasks = async () => {
    setAssignedTasksLoading(true);
    try {
      const response = await api.getMyTasks();
      setAssignedTasks(response?.data?.data || []);
    } catch (error) {
      // Safe catch for unit tests / network error
    } finally {
      setAssignedTasksLoading(false);
    }
  };

  const loadTeamWorkState = async (teamId: string) => {
    setTeamDataLoading(true);
    try {
      const submissionsRes = await api.getTeamWorkSubmissions(teamId);
      const mine = (submissionsRes.data.data || []).find((s: any) => s.user_id === user?.user_id);

      if (mine) {
        setTodaysSubmission(mine);
      } else {
        const entriesRes = await api.getTodaysWorkEntries(teamId);
        setWorkEntries(entriesRes.data.data || []);
      }
    } catch (error) {
      console.error('Failed to load daily work state:', error);
    } finally {
      setTeamDataLoading(false);
    }
  };

  const resyncSubmissionState = async () => {
    if (!selectedTeam) return;
    try {
      const submissionsRes = await api.getTeamWorkSubmissions(selectedTeam);
      const mine = (submissionsRes.data.data || []).find((s: any) => s.user_id === user?.user_id);
      if (mine) {
        setTodaysSubmission(mine);
        setWorkEntries([]);
      }
    } catch (error) {
      console.error('Failed to resync daily work submission state:', error);
    }
  };

  const handleAddEntry = async () => {
    if (!selectedTeam || newEntryText.trim().length === 0) return;

    setAddingEntry(true);
    try {
      const response = await api.createWorkEntry(selectedTeam, newEntryText);
      setWorkEntries([...workEntries, response.data.data]);
      setNewEntryText('');
    } catch (error: any) {
      if (error.response?.status === 409) {
        await resyncSubmissionState();
      } else {
        alert(error.response?.data?.error || 'Failed to add entry');
      }
    } finally {
      setAddingEntry(false);
    }
  };

  const handleSummarizeWork = async () => {
    if (!selectedTeam || workEntries.length === 0) return;

    setSummarizing(true);
    try {
      const response = await api.summarizeWork(selectedTeam);
      setDraftSummary(response.data.data.draftSummary);
      setConfirmedSummary(response.data.data.draftSummary);
    } catch (error: any) {
      if (error.response?.status === 409) {
        await resyncSubmissionState();
      } else {
        alert(error.response?.data?.error || 'Failed to generate summary');
      }
    } finally {
      setSummarizing(false);
    }
  };

  const handleSubmitWork = async () => {
    if (!selectedTeam || confirmedSummary.trim().length < 10) return;

    setSubmittingWork(true);
    try {
      const response = await api.submitWork(selectedTeam, confirmedSummary, draftSummary || undefined);
      setTodaysSubmission(response.data.data);
      setWorkEntries([]);
      setDraftSummary(null);
      setConfirmedSummary('');
    } catch (error: any) {
      if (error.response?.status === 409) {
        await resyncSubmissionState();
      } else {
        alert(error.response?.data?.error || 'Failed to submit work');
      }
    } finally {
      setSubmittingWork(false);
    }
  };

  const handleToggleHistory = async () => {
    const opening = !showHistory;
    setShowHistory(opening);

    if (opening && !historyLoaded && selectedTeam) {
      setHistoryLoading(true);
      try {
        const response = await api.getWorkHistory(selectedTeam, 30);
        setHistoryRecords(response.data.data || []);
        setHistoryLoaded(true);
      } catch (error: any) {
        alert(error.response?.data?.error || 'Failed to load past submissions');
      } finally {
        setHistoryLoading(false);
      }
    }
  };

  const loadLogs = async () => {
    try {
      const response = await api.getMyLogs(30);
      setLogs(response.data.data || []);
    } catch (error) {
      console.error('Failed to load logs:', error);
    }
  };

  const loadSuggestions = async () => {
    try {
      const response = await api.getLogSuggestions();
      setSuggestions(response.data.data);
    } catch (error) {
      console.error('Failed to load suggestions:', error);
    }
  };

  const handleSubmit = async () => {
    if (charCount < 10 || charCount > 5000) return;

    setLoading(true);
    try {
      await api.createLog(entryText);
      setSuccess(true);
      setEntryText('');

      setTimeout(() => setSuccess(false), 3000);
      loadLogs();
    } catch (error: any) {
      alert(error.response?.data?.error || 'Failed to create log');
    } finally {
      setLoading(false);
    }
  };

  const handleAIChat = async () => {
    if (!aiChatMessage.trim()) return;

    const userMessage = { role: 'user', content: aiChatMessage };
    const newHistory = [...aiChatHistory, userMessage];
    setAiChatHistory(newHistory);
    setAiChatMessage('');
    setAiChatLoading(true);

    try {
      const context = `User is logging daily work. Recent logs: ${logs.slice(0, 2).map((l) => l.entry_summary || l.entry_text.substring(0, 100)).join('. ')}`;
      const response = await api.chatWithAI(aiChatMessage, context);
      const aiMessage = { role: 'assistant', content: response.data.data || response.data };
      setAiChatHistory([...newHistory, aiMessage]);
    } catch (error: any) {
      console.error('AI chat error:', error);
      const errorMessage = {
        role: 'assistant',
        content: `Sorry, I encountered an error: ${error.response?.data?.error || error.message || 'Please try again.'}`,
      };
      setAiChatHistory([...newHistory, errorMessage]);
    } finally {
      setAiChatLoading(false);
    }
  };

  const handleOpenTask = (projectId: string, taskId: string) => {
    navigate(`/projects?projectId=${projectId}&taskId=${taskId}`);
  };

  const todayLogs = logs.filter((log) => {
    const logDate = new Date(log.log_date).toDateString();
    const today = new Date().toDateString();
    return logDate === today;
  });

  const getPriorityBadgeClass = (priority: string) => {
    switch (priority?.toLowerCase()) {
      case 'high':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      case 'medium':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'low':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      default:
        return 'bg-blue-50 text-blue-700 border-blue-200';
    }
  };

  const isMidnight = (uiTheme as string) === 'midnight';
  const showPulseSection = (sec: 'log' | 'tasks' | 'feed' | 'trends') =>
    activePulseTab === 'all' || activePulseTab === sec;

  const logTrendPoints = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - idx));
    const dayKey = d.toISOString().slice(0, 10);
    const count = logs.filter((l) => (l.created_at || '').slice(0, 10) === dayKey).length;
    return {
      label: d.toLocaleDateString('en-US', { weekday: 'short' }),
      value: count,
    };
  });

  const completedAssigned = assignedTasks.filter((t) => t.status === 'completed' || t.status === 'done').length;
  const inProgressAssigned = assignedTasks.filter((t) => t.status === 'in_progress' || t.status === 'review').length;
  const pendingAssigned = Math.max(0, assignedTasks.length - completedAssigned - inProgressAssigned);
  const pulseTaskSegments = [
    { label: 'Completed', value: completedAssigned, color: '#10b981' },
    { label: 'In Progress', value: inProgressAssigned, color: '#3b82f6' },
    { label: 'Pending', value: pendingAssigned, color: '#f59e0b' },
  ];

  return (
    <div className="min-h-full pb-12 font-sans" data-testid="pulse-page">
      {/* LEVEL 1 — INDIVIDUAL HIERARCHICAL CONTEXT BAR */}
      <div className="bg-[var(--frame-bg)] text-[var(--frame-text)] border-b border-[var(--frame-border)] px-3.5 sm:px-6 py-2.5 sm:py-3 text-xs" data-testid="individual-hierarchy-bar">
        <div className="max-w-clean mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-[var(--frame-muted)]">Context:</span>
            <span className="bg-white/75 border border-white/80 text-slate-900 px-3 py-1 rounded-full font-semibold flex items-center gap-1">
              <svg className="w-4 h-4 inline" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
              Individual (My Work)
            </span>
            {myTeams.length > 0 && (
              <>
                <span className="text-[var(--frame-muted)] font-mono">›</span>
                <CompactTeamSelector
                  teams={myTeams}
                  selectedTeamId={selectedTeam || null}
                  onSelectTeam={(t) => handleSelectTeam(t.team_id)}
                  compact={true}
                  placeholder="Filter my teams..."
                />
              </>
            )}
          </div>
          <div className="text-xs text-[var(--frame-muted)] flex items-center gap-2">
            <svg className="w-4 h-4 text-[var(--frame-muted)] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
            <span>Personal logs are private to you.</span>
          </div>
        </div>
      </div>

      {/* WORK ACTIVITY HEADER */}
      <div className="bg-white border-b border-slate-200/80">
        <div className="max-w-clean mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <img
                src="/illustrations/pulse-activity.png"
                alt="Daily work activity illustration"
                className="w-16 h-16 rounded-xl object-contain shrink-0 bg-[#F2EEFC]/50 p-1"
              />
              <div>
                <h1 className="text-[28px] font-semibold text-slate-900 tracking-tight leading-tight">Work Activity</h1>
                <p className="text-sm font-normal text-slate-500 mt-1">Track your daily work and log team progress.</p>
                <span className="inline-flex items-center gap-2 mt-2 text-xs font-normal text-slate-500">
                  <svg className="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  {currentDateFormatted}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full lg:w-auto">
              <div className="self-start sm:self-center">
                <ContextualQuickGuide pageKey="pulse" />
              </div>
              <div className="grid grid-cols-3 gap-3 w-full lg:w-auto">
                <div className="rounded-xl bg-[#FEF6DF] border border-[#F3D98E]/80 px-4 py-3 text-center">
                  <div className="text-[20px] sm:text-[24px] font-semibold text-[#3B3552]">
                    {user?.streak_count || 0}
                  </div>
                  <div className="text-xs font-semibold text-[#7A5D12]">Streak</div>
                </div>
              <div className="rounded-xl bg-[#E6F2FC] border border-[#A9CFEF]/80 px-4 py-3 text-center">
                <div className="text-[20px] sm:text-[24px] font-semibold text-[#3B3552]">
                  {user?.impact_score || 0}
                </div>
                <div className="text-xs font-semibold text-[#2E5B84]">Impact</div>
              </div>
              <div className="rounded-xl bg-[#EAF7EE] border border-[#B8DFC6]/80 px-4 py-3 text-center">
                <div className="text-[20px] sm:text-[24px] font-semibold text-[#3B3552]">
                  {todayLogs.length}
                </div>
                <div className="text-xs font-semibold text-[#28734B]">Today&apos;s Logs</div>
              </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-clean mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-5 sm:space-y-6">
        {/* Mobile Segmented Section Filter (prevents mobile doom-scroll while keeping desktop/tests full) */}
        {!isMidnight && (
          <div className="lg:hidden">
            <MobileSegmentedTabs<'all' | 'log' | 'tasks' | 'feed'>
              active={activePulseTab === 'trends' ? 'all' : activePulseTab}
              onChange={(id) => setActivePulseTab(id)}
              tabs={[
                { id: 'all', label: 'All' },
                { id: 'log', label: 'Write Update', count: todayLogs.length },
                { id: 'tasks', label: 'Tasks', count: assignedTasks.length },
                { id: 'feed', label: 'Feed' },
              ]}
            />
          </div>
        )}

        {/* ZERO-DOOM-SCROLL SUB-SECTION SWITCHER (New UI / Midnight) */}
        {isMidnight && (
          <div
            className="bg-white border border-slate-200/80 rounded-2xl p-2 shadow-2xs flex flex-wrap items-center justify-between gap-2"
            data-testid="pulse-section-tabs"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: 'All Focus' },
                { id: 'log', label: `Daily Work & Log (${todayLogs.length})` },
                { id: 'tasks', label: `Tasks & Attention (${assignedTasks.length})` },
                { id: 'feed', label: 'Team Activity Feed' },
                { id: 'trends', label: 'Charts & Trends' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivePulseTab(tab.id as any)}
                  data-testid={`pulse-tab-${tab.id}`}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    activePulseTab === tab.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => navigate('/analytics')}
              className="text-xs font-bold text-blue-600 hover:text-blue-700 px-2.5 py-1 rounded-lg hover:bg-blue-50 transition-colors"
            >
              Full Analytics →
            </button>
          </div>
        )}

        {/* REAL CHARTS ROW (New UI / Midnight) */}
        {isMidnight && showPulseSection('trends') && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6" data-testid="pulse-analytics-charts">
            <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
              <LineChart data={logTrendPoints} title="7-Day Work Log Trend" height={190} />
            </div>
            <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
              <DonutChart segments={pulseTaskSegments} totalLabel="Assigned Tasks" title="Assigned Work Breakdown" />
            </div>
          </div>
        )}

        {/* QUICK ACTION CARDS (4 PASTEL CARDS WITH ILLUSTRATIONS) */}
        {!isMidnight && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6">
          {/* Card 1: Add Daily Log */}
          <div
            onClick={() => {
              const el = document.getElementById('new-log-section');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }}
            className="rounded-xl bg-[#E6F2FC] border border-[#A9CFEF]/80 p-6 cursor-pointer hover:-translate-y-0.5 hover:shadow-clean-raised transition-all flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <img
                src="/illustrations/card-daily-log.png"
                alt="Add daily log illustration"
                className="w-full h-28 object-contain rounded-xl"
              />
              <div>
                <h3 className="font-semibold text-slate-900 text-[20px] leading-snug">Add Daily Log</h3>
                <p className="text-xs font-normal text-slate-600 mt-1">Record what you worked on today.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const el = document.getElementById('new-log-section');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
              className="w-full min-h-[44px] py-2 px-4 text-sm font-semibold bg-white hover:bg-[#F3D98E] text-[#1F1D2B] border border-[#A9CFEF]/80 rounded-full transition-colors flex items-center justify-center"
            >
              + Add Daily Log
            </button>
          </div>

          {/* Card 2: AI Chat */}
          <div
            onClick={() => setShowAIChat((visible) => !visible)}
            className={`rounded-xl bg-[#F2EEFC] border p-6 cursor-pointer hover:-translate-y-0.5 hover:shadow-clean-raised transition-all flex flex-col justify-between gap-4 ${
              showAIChat ? 'border-[#4E4380] ring-2 ring-[#C1B7E6]/50' : 'border-[#C1B7E6]/80'
            }`}
          >
            <div className="space-y-3">
              <img
                src="/illustrations/card-ai-chat.png"
                alt="AI Chat illustration"
                className="w-full h-28 object-contain rounded-xl"
              />
              <div>
                <h3 className="font-semibold text-slate-900 text-[20px] leading-snug">AI Chat</h3>
                <p className="text-xs font-normal text-slate-600 mt-1">Get help, ideas, and suggestions.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowAIChat((visible) => !visible);
              }}
              className="w-full min-h-[44px] py-2 px-4 text-sm font-semibold bg-white hover:bg-[#C1B7E6]/35 text-[#1F1D2B] border border-[#C1B7E6]/80 rounded-full transition-colors flex items-center justify-center"
            >
              {showAIChat ? 'Hide AI Chat' : 'Open AI Chat'}
            </button>
          </div>

          {/* Card 3: Get Suggestions */}
          <div
            onClick={() => {
              if (!suggestions) loadSuggestions();
              setShowSuggestions((visible) => !visible);
            }}
            className={`rounded-xl bg-[#EAF7EE] border p-6 cursor-pointer hover:-translate-y-0.5 hover:shadow-clean-raised transition-all flex flex-col justify-between gap-4 ${
              showSuggestions ? 'border-[#28734B] ring-2 ring-[#B8DFC6]/60' : 'border-[#B8DFC6]/80'
            }`}
          >
            <div className="space-y-3">
              <img
                src="/illustrations/card-suggestions.png"
                alt="Suggestions illustration"
                className="w-full h-28 object-contain rounded-xl"
              />
              <div>
                <h3 className="font-semibold text-slate-900 text-[20px] leading-snug">Get Suggestions</h3>
                <p className="text-xs font-normal text-slate-600 mt-1">Find focus areas and next steps.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!suggestions) loadSuggestions();
                setShowSuggestions(!showSuggestions);
              }}
              className="w-full min-h-[44px] py-2 px-4 text-sm font-semibold bg-white hover:bg-[#B8DFC6]/40 text-[#1F1D2B] border border-[#B8DFC6]/80 rounded-full transition-colors flex items-center justify-center"
            >
              {showSuggestions ? 'Hide Suggestions' : 'View Suggestions'}
            </button>
          </div>

          {/* Card 4: View Reports */}
          <div
            onClick={() => navigate('/analytics')}
            className="rounded-xl bg-[#FEF6DF] border border-[#F3D98E]/80 p-6 cursor-pointer hover:-translate-y-0.5 hover:shadow-clean-raised transition-all flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <img
                src="/illustrations/card-analytics.png"
                alt="Analytics reports illustration"
                className="w-full h-28 object-contain rounded-xl"
              />
              <div>
                <h3 className="font-semibold text-slate-900 text-[20px] leading-snug">View Reports</h3>
                <p className="text-xs font-normal text-slate-600 mt-1">See your work insights and progress.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigate('/analytics');
              }}
              className="w-full min-h-[44px] py-2 px-4 text-sm font-semibold bg-white hover:bg-[#F3D98E]/45 text-[#1F1D2B] border border-[#F3D98E]/80 rounded-full transition-colors flex items-center justify-center"
            >
              View Analytics
            </button>
          </div>
        </div>
        )}

        {/* TWO-COLUMN LAYOUT: MY ASSIGNED WORK + TODAY'S DAILY WORK */}
        {(showPulseSection('tasks') || showPulseSection('log')) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT COLUMN: MY ASSIGNED WORK & ADD LOG FORM */}
          <div className="lg:col-span-7 space-y-6">
            {/* MY ASSIGNED WORK CARD */}
            {showPulseSection('tasks') && (
            <div className="cc-card-clean p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#E6F2FC] text-[#2E5B84] flex items-center justify-center shrink-0">
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
                    </svg>
                  </div>
                  <div>
                    <h2 className="font-semibold text-slate-900 text-[20px] tracking-tight">My Assigned Work</h2>
                    <p className="text-xs font-normal text-slate-500">Tasks assigned to you across your teams.</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/projects')}
                  className="btn-ghost text-xs font-semibold text-blue-600 hover:text-blue-700"
                >
                  View All
                </button>
              </div>

              {assignedTasksLoading ? (
                <div className="space-y-3 py-2">
                  {[1, 2].map((i) => (
                    <div key={i} className="animate-pulse bg-slate-50 rounded-xl p-4 flex items-center justify-between">
                      <div className="space-y-2 flex-1">
                        <div className="h-4 bg-slate-200 rounded w-1/2"></div>
                        <div className="h-3 bg-slate-200 rounded w-1/3"></div>
                      </div>
                      <div className="h-8 bg-slate-200 rounded w-24"></div>
                    </div>
                  ))}
                </div>
              ) : assignedTasks.length === 0 ? (
                <div className="cc-card-bordered py-8 px-6 text-center space-y-2">
                  <img
                    src="/illustrations/empty-tasks.png"
                    alt="No assigned tasks illustration"
                    className="w-24 h-24 mx-auto object-contain mb-2 rounded-xl"
                  />
                  <p className="text-sm font-semibold text-slate-800">No tasks currently assigned to you</p>
                  <p className="text-xs font-normal text-slate-500">Tasks assigned to you across teams will appear here automatically.</p>
                </div>
              ) : (
                <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                  {assignedTasks.slice(0, 6).map((task) => (
                    <div
                      key={task.task_id}
                      className="p-4 rounded-xl border border-slate-200 bg-white hover:border-[#C1B7E6] transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-2 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-slate-900 text-sm">{task.title}</span>
                          <span className={`text-xs font-semibold px-3 py-0.5 rounded-full border ${getPriorityBadgeClass(task.priority)}`}>
                            {task.priority || 'Medium'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
                          <span className="bg-slate-100 text-slate-700 font-semibold px-2 py-0.5 rounded-full text-xs flex items-center gap-1">
                            <svg className="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                            </svg>
                            {task.project_name || 'Project'}
                          </span>
                          {task.team_name && (
                            <span className="bg-slate-100 text-slate-700 font-semibold px-2 py-0.5 rounded-full text-xs flex items-center gap-1">
                              <svg className="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                              </svg>
                              {task.team_name}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-normal text-slate-500">
                          Assigned by <strong className="font-semibold text-slate-700">{task.reviewer_name || task.assigned_by || 'Team Leader'}</strong>
                          {task.created_at && ` · ${new Date(task.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleOpenTask(task.project_id, task.task_id)}
                        className="btn-secondary rounded-full self-end sm:self-center shrink-0"
                      >
                        Open Task
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}

            {/* ATTENTION ACTION CENTER */}
            {showPulseSection('tasks') && <AttentionActionCenter scope="INDIVIDUAL" />}

            {/* ADD NEW LOG ENTRY SECTION */}
            {showPulseSection('log') && (
            <div id="new-log-section" className="cc-card-clean p-6 space-y-4">
              <div className="flex items-center gap-3">
                <img
                  src="/illustrations/card-daily-log.png"
                  alt="New log illustration"
                  className="w-11 h-11 rounded-xl object-contain shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[20px] font-semibold text-slate-900 tracking-tight">Add New Log</h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                      Personal Work Log
                    </span>
                    <PrivacyVisibilityBadge scope="private" />
                  </div>
                  <p className="text-xs font-normal text-slate-500 mt-1">Record what you accomplished today.</p>
                </div>
              </div>

              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {[
                  'Completed UI polish and tested mobile spacing.',
                  'Reviewed PRs and unblocked teammate tasks.',
                  'Updated project milestones and checked blockers.',
                ].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setEntryText((prev) => (prev.trim() ? `${prev.trim()} ${chip}` : chip))}
                    className="shrink-0 rounded-full bg-[var(--well-bg)] border border-[var(--well-border)] hover:border-[var(--border-strong)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] cursor-pointer transition-colors"
                  >
                    + {chip.slice(0, 26)}…
                  </button>
                ))}
              </div>

              <textarea
                value={entryText}
                onChange={(e) => setEntryText(e.target.value)}
                placeholder="What are you working on? Be specific about your progress, challenges, and next steps..."
                className="input-field min-h-[140px] sm:min-h-[160px] resize-none font-body text-sm leading-relaxed"
                maxLength={5000}
              />

              {charCount > 0 && (
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div initial={{ width: 0 }} animate={{ width: `${progress}%` }} className="h-full bg-blue-600" />
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                <div className="text-xs font-normal text-slate-500">
                  <span className={wordCount < 10 ? 'text-rose-600 font-semibold' : 'text-slate-900 font-semibold'}>{wordCount} words</span>
                  {' • '}
                  <span>{charCount}/5000 characters</span>
                </div>

                <button onClick={handleSubmit} disabled={loading || charCount < 10} className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 cc-btn-accent rounded-2xl sm:rounded-full text-sm font-bold">
                  {loading ? 'Submitting...' : 'Submit Log'}
                </button>
              </div>
            </div>
            )}
          </div>

          {/* RIGHT COLUMN: TODAY'S DAILY WORK */}
          {showPulseSection('log') && (
          <div className="lg:col-span-5 space-y-6">
            {/* TODAY'S DAILY WORK CARD */}
            <div className="cc-card-clean p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#EAF7EE] text-[#28734B] flex items-center justify-center shrink-0">
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-semibold text-slate-900 text-[20px] tracking-tight">Today&apos;s Daily Work</h2>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                        Team Standup
                      </span>
                      <PrivacyVisibilityBadge scope="team" />
                    </div>
                    <p className="text-xs font-normal text-slate-500">Your submitted work for today.</p>
                  </div>
                </div>
                <button type="button" onClick={() => handleToggleHistory()} className="btn-ghost text-xs font-semibold text-blue-600 hover:text-blue-700">
                  View All
                </button>
              </div>

              {/* Team Selector Combobox */}
              <div className="space-y-2">
                <label htmlFor="pulse-team-select" className="block text-sm font-semibold text-slate-800">Team Context</label>
                <select
                  id="pulse-team-select"
                  aria-label="Select a team"
                  value={selectedTeam}
                  onChange={(e) => handleSelectTeam(e.target.value)}
                  className="input-field"
                  disabled={teamsLoading}
                >
                  <option value="">{teamsLoading ? 'Loading teams...' : 'Select a team'}</option>
                  {myTeams.map((team) => (
                    <option key={team.team_id} value={team.team_id}>
                      {team.team_name}
                    </option>
                  ))}
                </select>
              </div>

              {selectedTeam && <MemberCheckInBar teamId={selectedTeam} />}

              {/* Submission Ring / Metrics Banner */}
              <div className="p-4 rounded-xl bg-[#EAF7EE] border border-[#B8DFC6]/80 flex items-center gap-4">
                <div className="w-12 h-12 rounded-full border-4 border-[#28734B] flex items-center justify-center text-[#28734B] font-semibold text-[20px] bg-white shrink-0">
                  {todaysSubmission ? 1 : workEntries.length}
                </div>
                <div>
                  <div className="font-semibold text-slate-900 text-sm">Logs submitted</div>
                  <div className="text-xs font-normal text-slate-600 mt-1">Keep going! Great progress.</div>
                </div>
              </div>

              {/* Empty / Loading States */}
              {!teamsLoading && myTeams.length === 0 && (
                <p className="text-xs font-normal text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-200">
                  You&apos;re not on any team yet. Join or create one from the Teams page to log team work.
                </p>
              )}

              {myTeams.length > 0 && !selectedTeam && (
                <p className="text-xs font-normal text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-200">
                  Select a team above to log or view today&apos;s work.
                </p>
              )}

              {selectedTeam && teamDataLoading && <p className="text-xs text-slate-500">Loading...</p>}

              {/* Submitted Work Display */}
              {selectedTeam && !teamDataLoading && todaysSubmission && (
                <div className="p-4 bg-[#EAF7EE] border border-[#B8DFC6] rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#28734B] text-xs">Today&apos;s work submitted</span>
                    {todaysSubmission.confirmed_at && (
                      <span className="text-xs font-semibold text-[#28734B]">
                        {new Date(todaysSubmission.confirmed_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-normal text-slate-800 whitespace-pre-wrap leading-relaxed">{todaysSubmission.confirmed_summary}</p>
                </div>
              )}

              {/* Unsubmitted Work Entries & Log Submission Form */}
              {selectedTeam && !teamDataLoading && !todaysSubmission && (
                <div className="space-y-3">
                  {workEntries.length === 0 ? (
                    <p className="text-xs font-normal text-slate-500 py-1">No entries yet today for this team.</p>
                  ) : (
                    <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                      {workEntries.map((entry) => (
                        <div key={entry.entry_id} className="text-sm font-normal text-slate-700 p-3 bg-slate-50 rounded-xl border border-slate-200">
                          {entry.entry_text}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newEntryText}
                      onChange={(e) => setNewEntryText(e.target.value)}
                      onKeyPress={(e) => e.key === 'Enter' && handleAddEntry()}
                      placeholder="What did you work on?"
                      className="input-field flex-1"
                      maxLength={1000}
                      disabled={addingEntry}
                    />
                    <button onClick={handleAddEntry} disabled={addingEntry || newEntryText.trim().length === 0} className="btn-secondary rounded-xl shrink-0">
                      {addingEntry ? 'Adding...' : 'Add Entry'}
                    </button>
                  </div>

                  {workEntries.length > 0 && draftSummary === null && (
                    <button onClick={handleSummarizeWork} disabled={summarizing} className="w-full btn-secondary rounded-xl">
                      {summarizing ? 'Generating...' : 'Get AI Summary'}
                    </button>
                  )}

                  {draftSummary !== null && (
                    <div className="space-y-2 pt-3 border-t border-slate-100">
                      <label className="block text-sm font-semibold text-slate-800">Review and confirm your summary</label>
                      <textarea
                        value={confirmedSummary}
                        onChange={(e) => setConfirmedSummary(e.target.value)}
                        className="input-field min-h-[100px] resize-none"
                        maxLength={5000}
                      />
                      <button onClick={handleSubmitWork} disabled={submittingWork || confirmedSummary.trim().length < 10} className="w-full btn-primary rounded-full">
                        {submittingWork ? 'Submitting...' : "Submit Today's Work"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Past History Toggle */}
              {selectedTeam && !teamDataLoading && (
                <div className="pt-3 border-t border-slate-100">
                  <button type="button" onClick={handleToggleHistory} className="text-xs font-semibold text-blue-600 hover:text-blue-700 min-h-[44px] inline-flex items-center">
                    {showHistory ? 'Hide past submissions' : 'View past submissions'}
                  </button>

                  {showHistory && (
                    <div className="mt-3 space-y-2 max-h-48 overflow-y-auto pr-1">
                      {historyLoading ? (
                        <p className="text-xs text-slate-500">Loading...</p>
                      ) : historyRecords.length === 0 ? (
                        <p className="text-xs text-slate-500">No past submissions yet for this team.</p>
                      ) : (
                        historyRecords.map((record) => (
                          <div key={record.work_date} className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                            <div className="text-xs font-semibold text-slate-900 mb-1">
                              {new Date(record.work_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                            </div>
                            <p className="text-xs font-normal text-slate-600 whitespace-pre-wrap">{record.confirmed_summary}</p>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* AI ASSISTANT — SOFT LAVENDER CARD */}
            <motion.div
              ref={aiChatPanelRef}
              id="ai-assistant-panel"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-[#F2EEFC] border border-[#C1B7E6]/80 rounded-xl p-6 space-y-4 scroll-mt-24"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src="/illustrations/copilot-rocket.png"
                    alt="AI Assistant rocket badge"
                    className="w-12 h-12 rounded-full object-cover shrink-0 ring-2 ring-white"
                  />
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-semibold text-slate-900 text-[20px]">AI Assistant</h2>
                      <span className="cc-pill cc-pill-blue">Beta</span>
                    </div>
                    <p className="text-xs font-normal text-slate-600">Your work companion</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAiChatMessage('How do I use CommandCenter?');
                    requestAnimationFrame(() => aiChatPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
                  }}
                  className="text-xs font-semibold text-[#4E4380] hover:underline min-h-[44px] inline-flex items-center"
                >
                  Help Center
                </button>
              </div>

              <div className="p-4 bg-white rounded-xl border border-[#C1B7E6]/50">
                <p className="text-sm font-normal text-slate-700 leading-relaxed">
                  I can help summarize tasks, suggest next steps, draft updates, or explain CommandCenter.
                </p>
              </div>

              {aiChatHistory.length > 0 && (
                <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                  {aiChatHistory.map((msg, i) => (
                    <div key={i} className={`p-3 rounded-xl text-sm font-normal ${msg.role === 'user' ? 'bg-[#E6F2FC] text-slate-900 ml-6' : 'bg-white text-slate-800 mr-6'}`}>
                      {msg.content}
                    </div>
                  ))}
                  {aiChatLoading && <div className="p-3 bg-white text-slate-600 mr-6 rounded-xl text-xs">Thinking...</div>}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => { setShowSuggestions(true); loadSuggestions(); }} className="px-3 py-2 text-xs font-semibold text-[#28734B] bg-white border border-[#B8DFC6] rounded-full hover:bg-[#EAF7EE]">
                  Suggest next steps
                </button>
                <button type="button" onClick={() => setAiChatMessage('Draft a status update from my recent work.')} className="px-3 py-2 text-xs font-semibold text-[#2E5B84] bg-white border border-[#A9CFEF] rounded-full hover:bg-[#E6F2FC]">
                  Draft a status update
                </button>
                <button type="button" onClick={() => setAiChatMessage('Summarize my recent tasks.')} className="px-3 py-2 text-xs font-semibold text-[#2E5B84] bg-white border border-[#A9CFEF] rounded-full hover:bg-[#E6F2FC]">
                  Summarize my tasks
                </button>
                <button type="button" onClick={() => setAiChatMessage('How do I use CommandCenter?')} className="px-3 py-2 text-xs font-semibold text-[#4E4380] bg-white border border-[#C1B7E6] rounded-full hover:bg-white/80">
                  Help Center
                </button>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={aiChatMessage}
                  onChange={(e) => setAiChatMessage(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAIChat()}
                  placeholder="Ask about your work..."
                  className="input-field flex-1 bg-white"
                  disabled={aiChatLoading}
                />
                <button
                  type="button"
                  onClick={handleAIChat}
                  disabled={aiChatLoading || !aiChatMessage.trim()}
                  className="min-h-[44px] w-11 shrink-0 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center disabled:opacity-50"
                  aria-label="Send message"
                >
                  {aiChatLoading ? (
                    <span className="spinner w-4 h-4 border-white/40 border-t-white" />
                  ) : (
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M13 5l7 7-7 7" />
                    </svg>
                  )}
                </button>
              </div>
              <p className="text-xs font-normal text-slate-500 text-center">AI can make mistakes. Verify important details.</p>
            </motion.div>

            {/* Add Another Log Trigger */}
            <button
              type="button"
              onClick={() => {
                const el = document.getElementById('new-log-section');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
              className="btn-secondary w-full rounded-full"
            >
              + Add Another Log
            </button>
          </div>
          )}
        </div>
        )}

        {/* TEAM ACTIVITY FEED CONTAINER */}
        {showPulseSection('feed') && (
        <div className="space-y-3" data-testid="team-activity-feed-section">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200/80 rounded-2xl px-5 py-3 shadow-2xs">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {selectedTeam
                  ? `Team Activity Feed — ${myTeams.find((t) => t.team_id === selectedTeam)?.team_name || 'Selected Team'}`
                  : 'Team Activity Feed (Showing Individual Activity)'}
              </h2>
              <p className="text-xs text-slate-500">
                {selectedTeam
                  ? 'Live work logs, task completions, and standup submissions across this team.'
                  : 'Select a team to filter the live feed to team-wide activity.'}
              </p>
            </div>
            {myTeams.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelectTeam('')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    !selectedTeam
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Individual
                </button>
                {myTeams.map((team) => (
                  <button
                    key={team.team_id}
                    type="button"
                    onClick={() => handleSelectTeam(team.team_id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      selectedTeam === team.team_id
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {team.team_name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <WorkPulseFeed scope={selectedTeam ? 'TEAM' : 'INDIVIDUAL'} teamId={selectedTeam || undefined} />
        </div>
        )}
      </div>

      {/* SUCCESS NOTIFICATION ALERT */}
      <AnimatePresence>
        {success && (
          <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 alert alert-success shadow-clean-raised">
            <div>
              <div className="font-semibold text-xs">Log submitted successfully!</div>
              <div className="text-xs font-normal">AI analysis complete</div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* FULL LOG MODAL */}
      <AnimatePresence>
        {selectedLog && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-50 p-4" onClick={() => setSelectedLog(null)}>
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} onClick={(e) => e.stopPropagation()} className="cc-card-clean p-6 w-full max-w-2xl max-h-[80vh] overflow-auto">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-[20px] font-semibold text-slate-900">{new Date(selectedLog.created_at).toLocaleString()}</h2>
                <button type="button" onClick={() => setSelectedLog(null)} className="btn-ghost">
                  Close
                </button>
              </div>

              {selectedLog.bullet_points && selectedLog.bullet_points.length > 0 && (
                <div className="mb-4 p-4 bg-[#E6F2FC] border border-[#A9CFEF] rounded-xl">
                  <h3 className="font-semibold text-[#2E5B84] text-xs mb-2">Key Points</h3>
                  <div className="space-y-2">
                    {selectedLog.bullet_points.map((point: string, i: number) => (
                      <div key={i} className="text-sm font-normal text-slate-800 flex items-start gap-2">
                        <span className="text-[#2E5B84]">•</span>
                        <span>{point}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-sm font-normal text-slate-700 whitespace-pre-wrap leading-relaxed">{selectedLog.entry_text}</p>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}