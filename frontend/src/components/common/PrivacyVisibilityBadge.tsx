export type PrivacyScope = 'private' | 'team' | 'coordinator';

const VISIBILITY_META: Record<PrivacyScope, { label: string; title: string; classes: string; icon: string }> = {
  private: {
    label: 'Private to Me',
    title: 'Server-enforced: only you can view this item.',
    classes: 'bg-slate-100 text-slate-700 border-slate-200',
    icon: '🔒',
  },
  team: {
    label: 'Team Visible',
    title: 'Server-enforced: visible only to current members of this team.',
    classes: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
    icon: '👥',
  },
  coordinator: {
    label: 'Classroom / Coordinator Visible',
    title: 'Server-enforced: visible to team members and parent classroom coordinators.',
    classes: 'bg-amber-50 text-amber-800 border-amber-200/80',
    icon: '🎓',
  },
};

export default function PrivacyVisibilityBadge({
  scope,
  className = '',
}: {
  scope: PrivacyScope;
  className?: string;
}) {
  const meta = VISIBILITY_META[scope];
  return (
    <span
      title={meta.title}
      data-testid={`privacy-badge-${scope}`}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${meta.classes} ${className}`}
    >
      <span aria-hidden="true">{meta.icon}</span>
      <span>{meta.label}</span>
    </span>
  );
}
