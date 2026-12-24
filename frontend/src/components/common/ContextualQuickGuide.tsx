import { useState } from 'react';

export type QuickGuidePageKey = 'goals' | 'projects' | 'chat' | 'sos' | 'pulse';

interface GuideItem {
  title: string;
  description: string;
}

const GUIDE_CONTENT: Record<QuickGuidePageKey, { heading: string; subtitle: string; items: GuideItem[] }> = {
  goals: {
    heading: 'Goals Quick Guide',
    subtitle: 'Align objectives, track ownership, and close the review loop.',
    items: [
      { title: 'Parent & Sub-Goals', description: 'Link child goals to parent objectives and filter by type (Team, Individual, Sub-Goal).' },
      { title: 'Owner & Success Criteria', description: 'Assign a clear owner, contributors, and measurable success criteria before launch.' },
      { title: 'Review & Sign-Off', description: 'Track completion approvals and link projects directly to each goal.' },
    ],
  },
  projects: {
    heading: 'Projects & Tasks Quick Guide',
    subtitle: 'Break work into tasks, subtasks, due dates, and dependencies.',
    items: [
      { title: 'Subtasks & Due Dates', description: 'Add checklist subtasks and due dates (automatically plotted on the Overview Calendar).' },
      { title: 'Dependencies & Reordering', description: 'Link blocking tasks and reorder columns; completing a dependency notifies downstream owners.' },
      { title: 'Cross-Team Collaboration', description: 'Discover public projects or invite collaborating teams with role-scoped permissions.' },
    ],
  },
  chat: {
    heading: 'Chat Quick Guide',
    subtitle: 'Coordinate in real time with full workspace context.',
    items: [
      { title: 'In-Thread Search & Jump', description: 'Use the header search icon to filter messages or click the new-messages pill to jump to latest.' },
      { title: '+ Link Work & Formatting', description: 'Insert clickable project links, bold/code formatting, and quick reactions from the composer.' },
      { title: '@Mentions & Context Panel', description: 'Mention teammates with @name and open Details for team members, Projects, and SOS shortcuts.' },
    ],
  },
  sos: {
    heading: 'SOS Hub Quick Guide',
    subtitle: 'Surface blockers early and route them to the right helpers.',
    items: [
      { title: 'Report & Prioritize', description: 'Tag affected tasks and set urgency; critical escalations alert team leadership immediately.' },
      { title: 'AI Helper Suggestions', description: 'Use AI suggestions to find teammates with relevant context and past resolutions.' },
      { title: 'Resolve & Record', description: 'Document resolution notes so future blockers are solved faster.' },
    ],
  },
  pulse: {
    heading: 'Work Activity Quick Guide',
    subtitle: 'Separate personal reflection from team standup submissions.',
    items: [
      { title: 'Personal Work Log vs Team Standup', description: 'Add New Log is your private reflection; Today\'s Daily Work submits to your selected team.' },
      { title: 'URL-Synced Team Context', description: 'Selecting a team updates ?teamId= in the URL so you can bookmark or share team views.' },
      { title: 'Team Activity Feed', description: 'Switch to the Team Activity Feed tab to follow live completions, logs, and standups.' },
    ],
  },
};

export default function ContextualQuickGuide({ pageKey }: { pageKey: QuickGuidePageKey }) {
  const [open, setOpen] = useState(false);
  const content = GUIDE_CONTENT[pageKey];

  const handleClose = () => {
    setOpen(false);
    try {
      localStorage.setItem(`cc_quick_guide_seen_${pageKey}`, 'true');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label="Quick Guide"
        data-testid={`quick-guide-btn-${pageKey}`}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-indigo-700 shadow-2xs transition-colors cursor-pointer"
      >
        <span aria-hidden="true" className="w-4 h-4 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center text-[10px] font-bold">
          ?
        </span>
        <span>Quick Guide</span>
      </button>

      {open && (
        <>
          <div
            onClick={handleClose}
            aria-hidden="true"
            className="fixed inset-0 bg-[#3B3552]/35 backdrop-blur-[1px] z-[55] sm:hidden"
          />
          <div
            role="region"
            aria-label={content.heading}
            data-testid={`quick-guide-panel-${pageKey}`}
            className="fixed inset-x-3 bottom-20 max-h-[75dvh] overflow-y-auto z-[60] sm:inset-x-auto sm:bottom-auto sm:max-h-none sm:overflow-visible sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-96 sm:z-40 rounded-2xl border border-slate-200 bg-white shadow-2xl p-4 text-left"
          >
          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">{content.heading}</h3>
              <p className="text-xs text-slate-500 mt-0.5">{content.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close quick guide"
              className="text-slate-400 hover:text-slate-700 text-xs font-bold px-1.5 py-0.5 rounded cursor-pointer"
            >
              ✕
            </button>
          </div>

          <ul className="mt-3 space-y-2.5">
            {content.items.map((item) => (
              <li key={item.title} className="rounded-xl bg-slate-50/80 border border-slate-100 p-2.5">
                <div className="text-xs font-bold text-slate-800">{item.title}</div>
                <div className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">{item.description}</div>
              </li>
            ))}
          </ul>

          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={handleClose}
              className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
        </>
      )}
    </div>
  );
}
