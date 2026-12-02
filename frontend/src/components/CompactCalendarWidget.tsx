import { useMemo, useState } from 'react';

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
}

interface CompactCalendarWidgetProps {
  tasks: CalendarTaskItem[];
  onSelectTask?: (task: CalendarTaskItem) => void;
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function CompactCalendarWidget({ tasks, onSelectTask }: CompactCalendarWidgetProps) {
  const today = useMemo(() => new Date(), []);
  const [viewDate, setViewDate] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedKey, setSelectedKey] = useState(() => toDateKey(today));

  const tasksByDate = useMemo(() => {
    const map = new Map<string, CalendarTaskItem[]>();
    for (const t of tasks) {
      const rawDate = t.due_date || t.updated_at || t.created_at;
      if (!rawDate) continue;
      const parsed = new Date(rawDate);
      if (Number.isNaN(parsed.getTime())) continue;
      const key = toDateKey(parsed);
      const list = map.get(key) || [];
      list.push(t);
      map.set(key, list);
    }
    return map;
  }, [tasks]);

  const calendarCells = useMemo(() => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const firstDow = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();

    const cells: { day: number; key: string; inMonth: boolean }[] = [];
    for (let i = firstDow - 1; i >= 0; i--) {
      const d = new Date(year, month - 1, prevMonthDays - i);
      cells.push({ day: d.getDate(), key: toDateKey(d), inMonth: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, month, d);
      cells.push({ day: d, key: toDateKey(dt), inMonth: true });
    }
    return cells;
  }, [viewDate]);

  const todayKey = toDateKey(today);
  const selectedTasks = tasksByDate.get(selectedKey) || [];

  const upcomingTasks = useMemo(() => {
    return tasks
      .filter((t) => !!(t.due_date || t.updated_at || t.created_at) && t.status !== 'done')
      .slice()
      .sort((a, b) => {
        const da = new Date((a.due_date || a.updated_at || a.created_at)!).getTime();
        const db = new Date((b.due_date || b.updated_at || b.created_at)!).getTime();
        return da - db;
      })
      .slice(0, 3);
  }, [tasks]);

  const monthLabel = viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const selectedLabel = new Date(`${selectedKey}T00:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });

  const shiftMonth = (delta: number) => {
    setViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  return (
    <div
      className="bg-white border border-slate-200/80 rounded-2xl p-6 shadow-2xs flex flex-col justify-between space-y-4"
      data-testid="compact-calendar-widget"
    >
      <div>
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 flex items-center justify-center text-xs font-bold"
            >
              ‹
            </button>
            <h2 className="text-sm font-bold text-slate-900 tracking-tight">{monthLabel}</h2>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 flex items-center justify-center text-xs font-bold"
            >
              ›
            </button>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 border border-blue-100">
            Deadlines
          </span>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center mt-3">
          {WEEKDAYS.map((w, idx) => (
            <div key={idx} className="text-[10px] font-bold text-slate-400 pb-1">
              {w}
            </div>
          ))}
          {calendarCells.map((cell) => {
            const isSelected = cell.key === selectedKey;
            const isToday = cell.key === todayKey;
            const hasDue = (tasksByDate.get(cell.key)?.length || 0) > 0;
            return (
              <button
                key={cell.key}
                type="button"
                onClick={() => setSelectedKey(cell.key)}
                className={`relative h-8 rounded-lg text-xs font-medium flex items-center justify-center transition-colors ${
                  isSelected
                    ? 'bg-slate-900 text-white font-bold'
                    : isToday
                    ? 'bg-blue-50 text-blue-700 font-bold'
                    : cell.inMonth
                    ? 'text-slate-700 hover:bg-slate-100'
                    : 'text-slate-300'
                }`}
              >
                {cell.day}
                {hasDue && (
                  <span
                    className={`absolute bottom-1 w-1 h-1 rounded-full ${
                      isSelected ? 'bg-blue-400' : 'bg-blue-600'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="bg-slate-50/80 border border-slate-200/70 rounded-xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {selectedTasks.length > 0 ? `Tasks on ${selectedLabel}` : 'Upcoming Tasks'}
          </span>
          <span className="text-[10px] font-semibold text-slate-400">
            {selectedTasks.length > 0 ? `${selectedTasks.length} item(s)` : `${upcomingTasks.length} upcoming`}
          </span>
        </div>

        {(selectedTasks.length > 0 ? selectedTasks : upcomingTasks).length === 0 ? (
          <p className="text-xs text-slate-400 py-1">No scheduled task deadlines yet.</p>
        ) : (
          <div className="space-y-1.5">
            {(selectedTasks.length > 0 ? selectedTasks : upcomingTasks).slice(0, 3).map((t) => {
              const displayDate = t.due_date || t.updated_at || t.created_at;
              return (
                <button
                  key={t.task_id}
                  type="button"
                  onClick={() => onSelectTask?.(t)}
                  className="w-full text-left flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200/70 hover:border-blue-300 transition-colors"
                >
                  <span className="text-xs font-semibold text-slate-800 truncate">{t.title}</span>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">
                    {displayDate
                      ? new Date(displayDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                      : ''}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
