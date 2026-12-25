import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

export interface CalendarTaskItem {
  task_id: string;
  project_id?: string;
  title: string;
  project_name?: string;
  due_date?: string | null;
  created_at?: string;
  updated_at?: string;
  priority?: string;
  status?: string;
  owner_user?: { full_name?: string; username?: string; avatar_url?: string } | null;
  reviewer_name?: string | null;
  assigned_by?: string | null;
}

export interface CalendarProjectItem {
  project_id: string;
  project_name: string;
  deadline?: string | null;
  status?: string;
  owner_name?: string | null;
}

export interface CalendarGoalItem {
  goal_id: string;
  title: string;
  target_date?: string | null;
  status?: string;
  goal_type?: string;
}

interface CompactCalendarWidgetProps {
  tasks: CalendarTaskItem[];
  projects?: CalendarProjectItem[];
  goals?: CalendarGoalItem[];
  onSelectTask?: (task: CalendarTaskItem) => void;
  onSelectProject?: (project: CalendarProjectItem) => void;
  onSelectGoal?: (goal: CalendarGoalItem) => void;
}

interface UnifiedDeadlineItem {
  id: string;
  kind: 'task' | 'project' | 'goal';
  title: string;
  dateStr: string;
  dateKey: string;
  isDone: boolean;
  isOverdue: boolean;
  statusLabel: string;
  statusTone: 'late' | 'done' | 'active' | 'scheduled';
  subtitle: string;
  ownerName: string;
  timeLabel: string;
  durationLabel: string;
  priority: string;
  raw: any;
}

const WEEKDAYS_SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const WEEKDAYS_MOBILE = ['M', 'Tu', 'W', 'Th', 'F', 'Sa', 'Su'];
const WEEKDAYS_FULL = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getMondayOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay(); // 0 = Sun, 1 = Mon...
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function getISOWeekNumber(d: Date): number {
  const tmp = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  return Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0] || 'CC').slice(0, 2).toUpperCase();
}

function parseSlotTime(dateStr: string, indexInDay: number): { timeLabel: string; durationLabel: string } {
  const hasExplicitTime = /T\d{2}:\d{2}/.test(dateStr) && !dateStr.includes('T00:00:00');
  if (hasExplicitTime) {
    const parsed = new Date(dateStr);
    if (!Number.isNaN(parsed.getTime())) {
      return {
        timeLabel: parsed.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
        durationLabel: '1 hr',
      };
    }
  }
  const defaultHours = ['9:00 am', '10:30 am', '1:00 pm', '3:00 pm', '4:30 pm'];
  return {
    timeLabel: defaultHours[indexInDay % defaultHours.length],
    durationLabel: indexInDay % 2 === 0 ? '1 hr' : '2 hrs',
  };
}

export default function CompactCalendarWidget({
  tasks,
  projects = [],
  goals = [],
  onSelectTask,
  onSelectProject,
  onSelectGoal,
}: CompactCalendarWidgetProps) {
  const today = useMemo(() => new Date(), []);
  const todayKey = toDateKey(today);

  const [viewDate, setViewDate] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedKey, setSelectedKey] = useState(() => toDateKey(today));
  const [isExpandedOpen, setIsExpandedOpen] = useState(false);
  const [plannerViewMode, setPlannerViewMode] = useState<'week' | 'day'>('week');
  const weekScrollRef = useRef<HTMLDivElement | null>(null);
  const selectedWeekColRef = useRef<HTMLButtonElement | null>(null);

  // Expanded planner filter states
  const [enabledKinds, setEnabledKinds] = useState<{ task: boolean; project: boolean; goal: boolean }>({
    task: true,
    project: true,
    goal: true,
  });
  const [focusFilter, setFocusFilter] = useState<'all' | 'high_priority' | 'active_only'>('all');

  const unifiedItems = useMemo<UnifiedDeadlineItem[]>(() => {
    const rawItems: Array<{
      id: string;
      kind: 'task' | 'project' | 'goal';
      title: string;
      dateStr: string;
      dateKey: string;
      isDone: boolean;
      isOverdue: boolean;
      statusLabel: string;
      statusTone: 'late' | 'done' | 'active' | 'scheduled';
      subtitle: string;
      ownerName: string;
      priority: string;
      raw: any;
    }> = [];

    for (const t of tasks) {
      const rawDate = t.due_date || t.updated_at || t.created_at;
      if (!rawDate) continue;
      const parsed = new Date(rawDate);
      if (Number.isNaN(parsed.getTime())) continue;
      const key = toDateKey(parsed);
      const isDone = t.status === 'done' || t.status === 'completed';
      const isOverdue = !isDone && key < todayKey;
      const isActive = t.status === 'in_progress' || t.status === 'review';

      rawItems.push({
        id: `task-${t.task_id}`,
        kind: 'task',
        title: t.title,
        dateStr: rawDate,
        dateKey: key,
        isDone,
        isOverdue,
        statusLabel: isDone ? 'COMPLETE' : isOverdue ? 'OVERDUE' : isActive ? 'IN PROGRESS' : 'SCHEDULED',
        statusTone: isDone ? 'done' : isOverdue ? 'late' : isActive ? 'active' : 'scheduled',
        subtitle: t.project_name || 'Task Deliverable',
        ownerName: t.owner_user?.full_name || t.reviewer_name || t.assigned_by || 'Assigned Task',
        priority: (t.priority || 'medium').toLowerCase(),
        raw: t,
      });
    }

    for (const p of projects) {
      if (!p.deadline) continue;
      const parsed = new Date(p.deadline);
      if (Number.isNaN(parsed.getTime())) continue;
      const key = toDateKey(parsed);
      const isDone = p.status === 'completed';
      const isOverdue = !isDone && key < todayKey;

      rawItems.push({
        id: `project-${p.project_id}`,
        kind: 'project',
        title: p.project_name,
        dateStr: p.deadline,
        dateKey: key,
        isDone,
        isOverdue,
        statusLabel: isDone ? 'COMPLETE' : isOverdue ? 'OVERDUE' : 'PROJECT DUE',
        statusTone: isDone ? 'done' : isOverdue ? 'late' : 'active',
        subtitle: 'Project Milestone',
        ownerName: p.owner_name || 'Project Owner',
        priority: 'high',
        raw: p,
      });
    }

    for (const g of goals) {
      if (!g.target_date) continue;
      const parsed = new Date(g.target_date);
      if (Number.isNaN(parsed.getTime())) continue;
      const key = toDateKey(parsed);
      const isDone = g.status === 'completed';
      const isOverdue = !isDone && key < todayKey;

      rawItems.push({
        id: `goal-${g.goal_id}`,
        kind: 'goal',
        title: g.title,
        dateStr: g.target_date,
        dateKey: key,
        isDone,
        isOverdue,
        statusLabel: isDone ? 'COMPLETE' : isOverdue ? 'AT RISK' : 'GOAL TARGET',
        statusTone: isDone ? 'done' : isOverdue ? 'late' : 'scheduled',
        subtitle: g.goal_type ? `${g.goal_type} Goal` : 'Strategic Goal',
        ownerName: 'Goal Target',
        priority: 'high',
        raw: g,
      });
    }

    const perDayCounter = new Map<string, number>();
    return rawItems.map((item) => {
      const idx = perDayCounter.get(item.dateKey) || 0;
      perDayCounter.set(item.dateKey, idx + 1);
      const { timeLabel, durationLabel } = parseSlotTime(item.dateStr, idx);
      return {
        ...item,
        timeLabel,
        durationLabel,
      };
    });
  }, [tasks, projects, goals, todayKey]);

  const filteredItems = useMemo(() => {
    return unifiedItems.filter((item) => {
      if (!enabledKinds[item.kind]) return false;
      if (focusFilter === 'high_priority') return item.priority === 'high' || item.isOverdue;
      if (focusFilter === 'active_only') return !item.isDone;
      return true;
    });
  }, [unifiedItems, enabledKinds, focusFilter]);

  const itemsByDateAll = useMemo(() => {
    const map = new Map<string, UnifiedDeadlineItem[]>();
    for (const item of unifiedItems) {
      const list = map.get(item.dateKey) || [];
      list.push(item);
      map.set(item.dateKey, list);
    }
    return map;
  }, [unifiedItems]);

  const itemsByDateFiltered = useMemo(() => {
    const map = new Map<string, UnifiedDeadlineItem[]>();
    for (const item of filteredItems) {
      const list = map.get(item.dateKey) || [];
      list.push(item);
      map.set(item.dateKey, list);
    }
    return map;
  }, [filteredItems]);

  // Monday-start month grid (matching reference layout)
  const calendarCells = useMemo(() => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const rawDow = new Date(year, month, 1).getDay(); // 0=Sun..6=Sat
    const mondayOffset = rawDow === 0 ? 6 : rawDow - 1;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();

    const cells: { day: number; key: string; inMonth: boolean }[] = [];
    for (let i = mondayOffset - 1; i >= 0; i--) {
      const d = new Date(year, month - 1, prevMonthDays - i);
      cells.push({ day: d.getDate(), key: toDateKey(d), inMonth: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, month, d);
      cells.push({ day: d, key: toDateKey(dt), inMonth: true });
    }
    while (cells.length % 7 !== 0) {
      const nextDay = cells.length - (mondayOffset + daysInMonth) + 1;
      const dt = new Date(year, month + 1, nextDay);
      cells.push({ day: dt.getDate(), key: toDateKey(dt), inMonth: false });
    }
    return cells;
  }, [viewDate]);

  // 7-day week array around selectedKey (for Week Grid & Mobile Week Strip)
  const weekDays = useMemo(() => {
    const selectedDateObj = new Date(`${selectedKey}T00:00:00`);
    const monday = getMondayOfWeek(selectedDateObj);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return {
        date: d,
        key: toDateKey(d),
        dayNum: d.getDate(),
        shortLabel: WEEKDAYS_FULL[i],
        mobileLabel: WEEKDAYS_MOBILE[i],
      };
    });
  }, [selectedKey]);

  const weekNumber = useMemo(() => getISOWeekNumber(new Date(`${selectedKey}T00:00:00`)), [selectedKey]);
  const weekRangeLabel = useMemo(() => {
    const start = weekDays[0].date;
    const end = weekDays[6].date;
    const sameMonth = start.getMonth() === end.getMonth();
    const startText = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const endText = sameMonth
      ? `${end.getDate()}, ${end.getFullYear()}`
      : `${end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${end.getFullYear()}`;
    return `${startText} – ${endText}`;
  }, [weekDays]);

  const selectedDayItemsCompact = itemsByDateAll.get(selectedKey) || [];
  const selectedDayItemsExpanded = itemsByDateFiltered.get(selectedKey) || [];

  const upcomingTasks = useMemo(() => {
    return unifiedItems
      .filter((item) => !item.isDone)
      .slice()
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
      .slice(0, 4);
  }, [unifiedItems]);

  const monthLabel = viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const selectedLongLabel = new Date(`${selectedKey}T00:00:00`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  const selectedShortLabel = new Date(`${selectedKey}T00:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });

  const shiftMonth = (delta: number) => {
    setViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  const shiftWeek = (deltaWeeks: number) => {
    const cur = new Date(`${selectedKey}T00:00:00`);
    cur.setDate(cur.getDate() + deltaWeeks * 7);
    setSelectedKey(toDateKey(cur));
    setViewDate(new Date(cur.getFullYear(), cur.getMonth(), 1));
  };

  const selectDateAndSyncMonth = (dateKey: string) => {
    setSelectedKey(dateKey);
    const parsed = new Date(`${dateKey}T00:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      setViewDate(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
    }
  };

  useEffect(() => {
    if (!isExpandedOpen || plannerViewMode !== 'week') return;
    const container = weekScrollRef.current;
    const targetCol = selectedWeekColRef.current;
    if (!container || !targetCol) return;
    if (container.scrollWidth <= container.clientWidth) return;
    const desiredLeft = Math.max(
      0,
      targetCol.offsetLeft - container.clientWidth / 2 + targetCol.offsetWidth / 2
    );
    container.scrollLeft = desiredLeft;
  }, [isExpandedOpen, plannerViewMode, selectedKey]);

  const handleItemClick = (item: UnifiedDeadlineItem) => {
    setIsExpandedOpen(false);
    if (item.kind === 'task') onSelectTask?.(item.raw);
    else if (item.kind === 'project') onSelectProject?.(item.raw);
    else onSelectGoal?.(item.raw);
  };

  const getToneColors = (tone: UnifiedDeadlineItem['statusTone']) => {
    switch (tone) {
      case 'late':
        return {
          text: 'text-[#AD3340]',
          block: 'bg-[#FCEFEF] border-[#E8B4BA] border-l-[#AD3340]',
          dot: 'bg-[#AD3340]',
        };
      case 'done':
        return {
          text: 'text-[#28734B]',
          block: 'bg-[#EAF7EE] border-[#B8DFC6] border-l-[#28734B]',
          dot: 'bg-[#28734B]',
        };
      case 'active':
        return {
          text: 'text-[#2E5B84]',
          block: 'bg-[#E6F2FC] border-[#A9CFEF] border-l-[#2E5B84]',
          dot: 'bg-[#2E5B84]',
        };
      default:
        return {
          text: 'text-[#4E4380]',
          block: 'bg-[#F2EEFC] border-[#C1B7E6] border-l-[#4E4380]',
          dot: 'bg-[#4E4380]',
        };
    }
  };

  const taskCount = unifiedItems.filter((i) => i.kind === 'task').length;
  const projectCount = unifiedItems.filter((i) => i.kind === 'project').length;
  const goalCount = unifiedItems.filter((i) => i.kind === 'goal').length;

  return (
    <>
      {/* COMPACT SIDEBAR / RAIL CALENDAR WIDGET */}
      <div
        className="cc-card p-4 sm:p-5 flex flex-col justify-between space-y-4"
        data-testid="compact-calendar-widget"
      >
        <div>
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3 gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Previous month"
                className="w-7 h-7 rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:bg-[var(--well-bg)] flex items-center justify-center text-xs font-bold cursor-pointer"
              >
                ‹
              </button>
              <h2 className="text-[13.5px] font-bold text-[var(--text-primary)] tracking-tight">{monthLabel}</h2>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="Next month"
                className="w-7 h-7 rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:bg-[var(--well-bg)] flex items-center justify-center text-xs font-bold cursor-pointer"
              >
                ›
              </button>
            </div>
            <button
              type="button"
              onClick={() => setIsExpandedOpen(true)}
              data-testid="expand-calendar-btn"
              className="cc-pill cc-pill-blue text-[11px] font-bold hover:brightness-95 transition-all cursor-pointer"
            >
              Schedule →
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center mt-3">
            {WEEKDAYS_SHORT.map((w, idx) => (
              <div key={idx} className="text-[10px] font-bold text-[var(--text-muted)] pb-1">
                {w}
              </div>
            ))}
            {calendarCells.map((cell) => {
              const isSelected = cell.key === selectedKey;
              const isToday = cell.key === todayKey;
              const dayList = itemsByDateAll.get(cell.key) || [];
              const hasTask = dayList.some((i) => i.kind === 'task');
              const hasProject = dayList.some((i) => i.kind === 'project');
              const hasGoal = dayList.some((i) => i.kind === 'goal');
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => {
                    selectDateAndSyncMonth(cell.key);
                    setPlannerViewMode('week');
                    setIsExpandedOpen(true);
                  }}
                  className={`relative h-8 rounded-xl text-xs font-medium flex flex-col items-center justify-center transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--indigo-soft)] text-[var(--indigo)] ring-1 ring-[var(--snz-moon)] font-bold'
                      : isToday
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-bold'
                      : cell.inMonth
                      ? 'text-[var(--text-primary)] hover:bg-[var(--well-bg)]'
                      : 'text-slate-300'
                  }`}
                >
                  <span className="leading-none">{cell.day}</span>
                  {(hasTask || hasProject || hasGoal) && (
                    <span className="flex items-center gap-0.5 mt-0.5">
                      {hasTask && <span className="w-1 h-1 rounded-full bg-[#2E5B84]" />}
                      {hasProject && <span className="w-1 h-1 rounded-full bg-[#28734B]" />}
                      {hasGoal && <span className="w-1 h-1 rounded-full bg-[#AD3340]" />}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Date / Upcoming Mini-Agenda Cards */}
        <div className="cc-well p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {selectedDayItemsCompact.length > 0 ? `Schedule · ${selectedShortLabel}` : 'Upcoming Deadlines'}
            </span>
            <button
              type="button"
              onClick={() => setIsExpandedOpen(true)}
              className="text-[11px] font-bold text-[var(--accent)] hover:underline cursor-pointer"
            >
              {selectedDayItemsCompact.length > 0
                ? `${selectedDayItemsCompact.length} item(s)`
                : `${upcomingTasks.length} upcoming`}
            </button>
          </div>

          {(selectedDayItemsCompact.length > 0 ? selectedDayItemsCompact : upcomingTasks).length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-1">No scheduled deadlines yet. Tap Schedule to explore.</p>
          ) : (
            <div className="space-y-1.5">
              {(selectedDayItemsCompact.length > 0 ? selectedDayItemsCompact : upcomingTasks).slice(0, 4).map((item) => {
                const tone = getToneColors(item.statusTone);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleItemClick(item)}
                    className={`w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-l-4 transition-all hover:-translate-y-0.5 cursor-pointer ${tone.block}`}
                  >
                    <div className="min-w-0">
                      <div className={`text-[9.5px] font-extrabold uppercase tracking-wider ${tone.text}`}>
                        {item.statusLabel}
                      </div>
                      <div className="text-xs font-bold text-[var(--text-primary)] truncate">{item.title}</div>
                    </div>
                    <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">
                      {new Date(item.dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* EXPANDED SCHEDULE PLANNER (Desktop Weekly Planner / Mobile Week-Strip Timeline) */}
      <AnimatePresence>
        {isExpandedOpen && (
          <div
            className="fixed inset-0 bg-[#3B3552]/50 backdrop-blur-[2px] z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 lg:p-6"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsExpandedOpen(false);
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Workspace Calendar Planner"
            data-testid="expanded-calendar-modal"
          >
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className="w-full max-w-5xl bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-t-[26px] sm:rounded-[24px] shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] sm:max-h-[86vh] safe-bottom"
            >
              {/* Top Modal Header */}
              <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5 bg-[var(--card-bg)] shrink-0">
                <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => shiftWeek(-1)}
                    aria-label="Previous week"
                    className="w-8 h-8 rounded-full bg-[var(--well-bg)] border border-[var(--well-border)] flex items-center justify-center text-sm font-bold text-[var(--text-primary)] hover:bg-[var(--frame-hover)] cursor-pointer shrink-0"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    onClick={() => shiftWeek(1)}
                    aria-label="Next week"
                    className="w-8 h-8 rounded-full bg-[var(--well-bg)] border border-[var(--well-border)] flex items-center justify-center text-sm font-bold text-[var(--text-primary)] hover:bg-[var(--frame-hover)] cursor-pointer shrink-0"
                  >
                    ›
                  </button>
                  <h2 className="text-[14px] sm:text-[18px] font-bold text-[var(--text-primary)] truncate">
                    {weekRangeLabel}
                  </h2>
                  <span className="inline-flex px-2 sm:px-2.5 py-0.5 rounded-full bg-[var(--well-bg)] border border-[var(--well-border)] text-[11px] sm:text-xs font-semibold text-[var(--text-muted)] shrink-0">
                    Week {weekNumber}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 ml-auto">
                  <div className="inline-flex md:hidden items-center rounded-full bg-[var(--well-bg)] border border-[var(--well-border)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setPlannerViewMode('week')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                        plannerViewMode === 'week'
                          ? 'bg-[var(--indigo)] text-white shadow-xs'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      Week
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlannerViewMode('day')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                        plannerViewMode === 'day'
                          ? 'bg-[var(--indigo)] text-white shadow-xs'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      Day
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKey(todayKey);
                      setViewDate(new Date(today.getFullYear(), today.getMonth(), 1));
                    }}
                    className="px-2.5 sm:px-3 py-1.5 rounded-full bg-[var(--indigo-soft)] text-[var(--indigo)] text-xs font-bold hover:brightness-95 cursor-pointer"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsExpandedOpen(false)}
                    aria-label="Close calendar planner"
                    className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[var(--well-bg)] border border-[var(--well-border)] flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--frame-hover)] cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* BODY: UNIFIED WEEKLY PLANNER (Mobile + Desktop) OR OPTIONAL DAY TIMELINE */}
              <div className="flex-1 overflow-y-auto bg-[var(--canvas-bg)] p-3 sm:p-5">
                {plannerViewMode === 'week' ? (
                  <div className="flex flex-col md:grid md:grid-cols-[248px_minmax(0,1fr)] gap-4 md:gap-5 items-start">
                    {/* Left Rail (Stacks below Week Grid on mobile, sits on left on desktop) */}
                    <div className="order-2 md:order-1 w-full grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 gap-3.5 md:gap-4">
                      <div className="bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-2xl p-4 shadow-xs sm:col-span-2 md:col-span-1">
                        <div className="flex items-center justify-between mb-3">
                          <span className="text-sm font-bold text-[var(--text-primary)]">{monthLabel}</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => shiftMonth(-1)}
                              aria-label="Planner previous month"
                              className="w-7 h-7 rounded-lg hover:bg-[var(--well-bg)] text-[var(--emerald)] font-bold flex items-center justify-center cursor-pointer"
                            >
                              ‹
                            </button>
                            <button
                              type="button"
                              onClick={() => shiftMonth(1)}
                              aria-label="Planner next month"
                              className="w-7 h-7 rounded-lg hover:bg-[var(--well-bg)] text-[var(--emerald)] font-bold flex items-center justify-center cursor-pointer"
                            >
                              ›
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-7 gap-1 text-center">
                          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                            <div key={d} className="text-[10px] font-semibold text-[var(--text-muted)] pb-1">
                              {d}
                            </div>
                          ))}
                          {calendarCells.map((cell) => {
                            const isSelected = cell.key === selectedKey;
                            const dayItems = itemsByDateFiltered.get(cell.key) || [];
                            return (
                              <button
                                key={cell.key}
                                type="button"
                                onClick={() => selectDateAndSyncMonth(cell.key)}
                                className={`relative h-7 rounded-full text-xs flex flex-col items-center justify-center transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-[var(--indigo)] text-white font-bold'
                                    : cell.inMonth
                                    ? 'text-[var(--text-primary)] hover:bg-[var(--well-bg)]'
                                    : 'text-slate-300'
                                }`}
                              >
                                <span className="leading-none">{cell.day}</span>
                                {dayItems.length > 0 && (
                                  <span className="flex gap-0.5 mt-0.5">
                                    {dayItems.slice(0, 2).map((it) => (
                                      <span
                                        key={it.id}
                                        className={`w-1 h-1 rounded-full ${
                                          isSelected ? 'bg-[#F3D98E]' : getToneColors(it.statusTone).dot
                                        }`}
                                      />
                                    ))}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Categories Checklist */}
                      <div className="bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-2xl p-4 shadow-xs space-y-2.5">
                        <h3 className="text-sm font-bold text-[var(--text-primary)]">Categories</h3>
                        {[
                          {
                            key: 'task' as const,
                            label: 'Task Deadlines',
                            count: taskCount,
                            color: 'accent-[#2E5B84]',
                          },
                          {
                            key: 'project' as const,
                            label: 'Project Milestones',
                            count: projectCount,
                            color: 'accent-[#28734B]',
                          },
                          {
                            key: 'goal' as const,
                            label: 'Strategic Goals',
                            count: goalCount,
                            color: 'accent-[#4E4380]',
                          },
                        ].map((cat) => (
                          <label
                            key={cat.key}
                            className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-primary)] py-1 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={enabledKinds[cat.key]}
                                onChange={() =>
                                  setEnabledKinds((prev) => ({ ...prev, [cat.key]: !prev[cat.key] }))
                                }
                                className={`w-4 h-4 rounded ${cat.color}`}
                              />
                              <span className="truncate">{cat.label}</span>
                            </span>
                            <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">
                              {cat.count}
                            </span>
                          </label>
                        ))}
                      </div>

                      {/* Prioritize Focus Filter */}
                      <div className="bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-2xl p-4 shadow-xs space-y-1.5">
                        <h3 className="text-sm font-bold text-[var(--text-primary)] mb-1">Prioritize</h3>
                        {[
                          { id: 'all' as const, label: 'All Scheduled Items' },
                          { id: 'high_priority' as const, label: 'High Priority & Overdue' },
                          { id: 'active_only' as const, label: 'Open Items Only' },
                        ].map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setFocusFilter(f.id)}
                            className={`w-full text-left px-2.5 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                              focusFilter === f.id
                                ? 'bg-[var(--indigo-soft)] text-[var(--indigo)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--well-bg)]'
                            }`}
                          >
                            <span>{f.label}</span>
                            <span>›</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Main 7-Day Weekly Grid (Scrollable horizontally on narrow mobile screens, full width on desktop) */}
                    <div className="order-1 md:order-2 w-full min-w-0 space-y-2">
                      <div className="flex items-center justify-between md:hidden px-0.5">
                        <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                          7-Day Weekly Grid · {selectedLongLabel}
                        </span>
                        <span className="text-[10.5px] font-semibold text-[var(--indigo)]">Swipe ‹ ›</span>
                      </div>
                      <div
                        ref={weekScrollRef}
                        className="bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-2xl overflow-x-auto shadow-xs"
                        data-testid="weekly-grid-container"
                      >
                        <div className="min-w-[680px] md:min-w-0">
                          <div className="grid grid-cols-7 border-b border-[var(--border-subtle)] bg-[var(--well-bg)]/50">
                            {weekDays.map((wd) => {
                              const isSel = wd.key === selectedKey;
                              const isTod = wd.key === todayKey;
                              return (
                                <button
                                  key={wd.key}
                                  ref={isSel ? selectedWeekColRef : undefined}
                                  type="button"
                                  onClick={() => setSelectedKey(wd.key)}
                                  className={`py-2.5 sm:py-3 text-center border-r last:border-r-0 border-[var(--border-subtle)] transition-colors cursor-pointer ${
                                    isSel ? 'bg-[var(--indigo-soft)]' : 'hover:bg-[var(--well-bg)]'
                                  }`}
                                >
                                  <div
                                    className={`text-[10px] font-bold uppercase tracking-wider ${
                                      isSel || isTod ? 'text-[var(--indigo)]' : 'text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {wd.shortLabel}
                                  </div>
                                  <div
                                    className={`text-base sm:text-lg font-bold mt-0.5 ${
                                      isSel || isTod ? 'text-[var(--indigo)]' : 'text-[var(--text-primary)]'
                                    }`}
                                  >
                                    {wd.dayNum}
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          <div className="grid grid-cols-7 min-h-[270px] sm:min-h-[380px] divide-x divide-[var(--border-subtle)]">
                            {weekDays.map((wd) => {
                              const dayEvents = itemsByDateFiltered.get(wd.key) || [];
                              const isSel = wd.key === selectedKey;
                              return (
                                <div
                                  key={wd.key}
                                  onClick={() => setSelectedKey(wd.key)}
                                  className={`p-2 space-y-2 transition-colors ${
                                    isSel ? 'bg-[var(--well-bg)]/35' : 'bg-[var(--card-bg)]'
                                  }`}
                                >
                                  {dayEvents.length === 0 ? (
                                    <div className="h-full min-h-[120px] flex items-center justify-center">
                                      <span className="text-[10px] text-slate-300 font-medium">—</span>
                                    </div>
                                  ) : (
                                    dayEvents.map((ev) => {
                                      const tone = getToneColors(ev.statusTone);
                                      return (
                                        <button
                                          key={ev.id}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleItemClick(ev);
                                          }}
                                          className={`w-full text-left rounded-xl p-2.5 border border-l-4 transition-all hover:shadow-sm hover:-translate-y-0.5 cursor-pointer space-y-1.5 ${tone.block}`}
                                        >
                                          <div className={`text-[9px] font-extrabold uppercase tracking-wider ${tone.text}`}>
                                            {ev.statusLabel}
                                          </div>
                                          <div className="text-xs font-bold text-[var(--text-primary)] leading-snug line-clamp-3">
                                            {ev.title}
                                          </div>
                                          <div className="text-[10px] font-medium text-[var(--text-muted)] truncate">
                                            {ev.timeLabel} · {ev.subtitle}
                                          </div>
                                        </button>
                                      );
                                    })
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* OPTIONAL MOBILE DAY AGENDA TIMELINE */
                  <div className="space-y-4">
                    {/* Week Strip Card */}
                    <div className="bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-2xl p-3 shadow-xs">
                      <div className="grid grid-cols-7 gap-1 text-center">
                        {weekDays.map((wd) => {
                          const isSel = wd.key === selectedKey;
                          const dayItems = itemsByDateFiltered.get(wd.key) || [];
                          return (
                            <button
                              key={wd.key}
                              type="button"
                              onClick={() => setSelectedKey(wd.key)}
                              className={`py-2 rounded-xl flex flex-col items-center justify-center transition-all cursor-pointer ${
                                isSel
                                  ? 'bg-[var(--indigo-soft)] text-[var(--indigo)] font-bold shadow-xs'
                                  : 'text-[var(--text-primary)] hover:bg-[var(--well-bg)]'
                              }`}
                            >
                              <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                                {wd.mobileLabel}
                              </span>
                              <span className="text-sm font-bold mt-1">{wd.dayNum}</span>
                              <span
                                className={`w-1.5 h-1.5 rounded-full mt-1 ${
                                  dayItems.length > 0 ? getToneColors(dayItems[0].statusTone).dot : 'bg-transparent'
                                }`}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Category Filter Pills */}
                    <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                      {[
                        { key: 'task' as const, label: `Tasks (${taskCount})` },
                        { key: 'project' as const, label: `Projects (${projectCount})` },
                        { key: 'goal' as const, label: `Goals (${goalCount})` },
                      ].map((cat) => (
                        <button
                          key={cat.key}
                          type="button"
                          onClick={() => setEnabledKinds((prev) => ({ ...prev, [cat.key]: !prev[cat.key] }))}
                          className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                            enabledKinds[cat.key]
                              ? 'bg-[var(--indigo)] text-white border-[var(--indigo)]'
                              : 'bg-[var(--card-bg)] text-[var(--text-muted)] border-[var(--border-subtle)]'
                          }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>

                    {/* Selected Day Heading */}
                    <div className="text-center text-xs font-bold text-[var(--text-secondary)] py-0.5">
                      {selectedLongLabel}
                    </div>

                    {/* Time-Slotted Day Agenda */}
                    {selectedDayItemsExpanded.length === 0 ? (
                      <div className="bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-2xl p-6 text-center space-y-2">
                        <p className="text-sm font-bold text-[var(--text-primary)]">Nothing scheduled for this day</p>
                        <p className="text-xs text-[var(--text-muted)]">
                          Tap a highlighted date in the week strip above or switch to Week view to inspect the full week.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {selectedDayItemsExpanded.map((item) => {
                          const tone = getToneColors(item.statusTone);
                          return (
                            <div key={item.id} className="grid grid-cols-[62px_minmax(0,1fr)] gap-2.5 items-start">
                              <div className="pt-2 text-left">
                                <div className="text-xs font-bold text-[var(--text-primary)]">{item.timeLabel}</div>
                                <div className="text-[11px] text-[var(--text-muted)]">{item.durationLabel}</div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleItemClick(item)}
                                className="w-full text-left bg-[var(--card-bg)] border border-[var(--border-subtle)] rounded-2xl p-3.5 shadow-xs space-y-2 hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                              >
                                <div className={`text-[10px] font-extrabold uppercase tracking-wider ${tone.text}`}>
                                  {item.statusLabel}
                                </div>
                                <div className="text-[14px] font-bold text-[var(--text-primary)] leading-snug">
                                  {item.title}
                                </div>
                                <div className="flex items-center justify-between gap-2 pt-1">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="w-6 h-6 rounded-lg bg-[var(--well-bg)] border border-[var(--well-border)] text-[10px] font-bold text-[var(--indigo)] flex items-center justify-center shrink-0">
                                      {getInitials(item.ownerName)}
                                    </span>
                                    <span className="text-xs font-medium text-[var(--text-secondary)] truncate">
                                      {item.ownerName} · {item.subtitle}
                                    </span>
                                  </div>
                                  <span className="text-[var(--text-muted)] text-xs shrink-0">→</span>
                                </div>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
