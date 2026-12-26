import { CanonicalWorkspaceMetrics } from '../../common/metrics';
import { buildHorizontalBarChart, GeneratedChartArtifact } from './reports.charts';
import {
  CanonicalClaim,
  CanonicalReportDocument,
  CanonicalSection,
  ReportEvidenceRow,
  ReportRow,
  ReportSnapshotRow,
} from './reports.types';

export interface DeterministicReportMetrics extends CanonicalWorkspaceMetrics {
  tasksPending: number;
  tasksExcluded: number;
  goalsCompleted: number;
  blockersTotal: number;
  resolvedBlockersCount: number;
  submissionsCount: number;
  privateLogsCount: number;
  unverifiedAttachmentsCount: number;
  blockerByUrgency: Record<'critical' | 'high' | 'medium' | 'low' | 'other', number>;
  contributions: Array<{
    userId: string;
    fullName: string;
    tasksAssigned: number;
    tasksCompleted: number;
    submissionsCount: number;
  }>;
  timelineByDate: Array<{ date: string; count: number }>;
}

const COMPLETED_TASK_STATUSES = new Set(['done', 'completed']);
const EXCLUDED_TASK_STATUSES = new Set(['cancelled', 'canceled', 'archived']);

function normalizeStatus(status?: string | null): string {
  return String(status ?? '').trim().toLowerCase();
}

function isDoneStatus(status?: string | null): boolean {
  return COMPLETED_TASK_STATUSES.has(normalizeStatus(status));
}

function isExcludedTaskStatus(status?: string | null): boolean {
  return EXCLUDED_TASK_STATUSES.has(normalizeStatus(status));
}

function isResolvedStatus(status?: string | null): boolean {
  const norm = normalizeStatus(status);
  return norm === 'resolved' || norm === 'closed';
}

export function sanitizeGoalProgress(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function toCalendarDateString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return null;
    // node-postgres parses DATE (OID 1082) as local midnight (new Date(y, m-1, d)).
    // Reading local y/m/d preserves the exact PostgreSQL calendar date across timezones.
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoPrefix) {
      const check = new Date(`${isoPrefix[1]}T00:00:00Z`);
      if (!isNaN(check.getTime())) {
        return isoPrefix[1];
      }
    }
    const parsed = new Date(trimmed);
    if (isNaN(parsed.getTime())) return null;
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

export function computeDeterministicSnapshotMetrics(params: {
  report: ReportRow;
  snapshot: ReportSnapshotRow;
  evidence: ReportEvidenceRow[];
}): DeterministicReportMetrics {
  const { report, snapshot } = params;
  // Legacy personal-log evidence on old reports is excluded from any (re)generation.
  const evidence = params.evidence.filter((e) => e.source_type !== 'daily_log');
  const periodStart = toCalendarDateString(report.period_start) || '';
  const periodEnd = toCalendarDateString(report.period_end) || '';

  const allTaskEvidence = evidence.filter((e) => e.source_type === 'task');
  const taskEvidence = allTaskEvidence.filter((e) => !isExcludedTaskStatus(e.snapshot_payload?.status));
  const tasksExcluded = allTaskEvidence.length - taskEvidence.length;
  const goalEvidence = evidence.filter((e) => e.source_type === 'goal');
  const blockerEvidence = evidence.filter((e) => e.source_type === 'blocker');
  const submissionEvidence = evidence.filter((e) => e.source_type === 'daily_work');
  const privateLogEvidence = evidence.filter((e) => e.source_type === 'daily_log');
  const unverifiedAttachments = evidence.filter((e) => e.evidence_origin === 'user_uploaded' || !e.verified);

  const tasksTotal = taskEvidence.length;
  const tasksCompleted = taskEvidence.filter((e) => isDoneStatus(e.snapshot_payload?.status)).length;
  const tasksPending = tasksTotal - tasksCompleted;
  const tasksCompletionPct = tasksTotal > 0 ? Math.round((tasksCompleted / tasksTotal) * 100) : 0;

  const goalsTotal = goalEvidence.length;
  const goalsCompleted = goalEvidence.filter(
    (e) => isDoneStatus(e.snapshot_payload?.status) || sanitizeGoalProgress(e.snapshot_payload?.progress) >= 100
  ).length;
  const goalsAvgProgress =
    goalsTotal > 0
      ? Math.round(
          goalEvidence.reduce((sum, e) => sum + sanitizeGoalProgress(e.snapshot_payload?.progress), 0) / goalsTotal
        )
      : 0;

  const blockersTotal = blockerEvidence.length;
  const openBlockers = blockerEvidence.filter((e) => !isResolvedStatus(e.snapshot_payload?.status));
  const openBlockersCount = openBlockers.length;
  const resolvedBlockersCount = blockersTotal - openBlockersCount;
  const criticalBlockersCount = openBlockers.filter((e) => e.snapshot_payload?.urgency === 'critical').length;

  const blockerByUrgency: Record<'critical' | 'high' | 'medium' | 'low' | 'other', number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    other: 0,
  };
  for (const b of blockerEvidence) {
    const u = String(b.snapshot_payload?.urgency || '').toLowerCase();
    if (u === 'critical' || u === 'high' || u === 'medium' || u === 'low') {
      blockerByUrgency[u]++;
    } else {
      blockerByUrgency.other++;
    }
  }

  // Contributions from saved authors + task.owner + task_contributors (deduplicated per task) + daily_work.user_id
  const authors = snapshot.canonical_document?.metadata?.authors || [];
  const contribMap = new Map<
    string,
    { userId: string; fullName: string; tasksAssigned: number; tasksCompleted: number; submissionsCount: number }
  >();
  for (const a of authors) {
    contribMap.set(a.userId, {
      userId: a.userId,
      fullName: a.fullName || a.userId,
      tasksAssigned: 0,
      tasksCompleted: 0,
      submissionsCount: 0,
    });
  }
  for (const t of taskEvidence) {
    const taskUsers = new Set<string>();
    if (t.snapshot_payload?.owner) {
      taskUsers.add(String(t.snapshot_payload.owner));
    }
    if (Array.isArray(t.snapshot_payload?.contributor_ids)) {
      for (const cid of t.snapshot_payload.contributor_ids) {
        if (cid) taskUsers.add(String(cid));
      }
    }
    const done = isDoneStatus(t.snapshot_payload?.status);
    for (const uid of taskUsers) {
      const entry = contribMap.get(uid) || {
        userId: uid,
        fullName: uid,
        tasksAssigned: 0,
        tasksCompleted: 0,
        submissionsCount: 0,
      };
      entry.tasksAssigned++;
      if (done) {
        entry.tasksCompleted++;
      }
      contribMap.set(uid, entry);
    }
  }
  for (const s of submissionEvidence) {
    const uid = s.snapshot_payload?.user_id;
    if (uid) {
      const entry = contribMap.get(uid) || {
        userId: uid,
        fullName: uid,
        tasksAssigned: 0,
        tasksCompleted: 0,
        submissionsCount: 0,
      };
      entry.submissionsCount++;
      contribMap.set(uid, entry);
    }
  }

  // Period-bounded timeline counts (inclusive [periodStart, periodEnd])
  const dateCounts = new Map<string, number>();
  const recordDate = (raw: unknown) => {
    const d = toCalendarDateString(raw);
    if (d && d >= periodStart && d <= periodEnd) {
      dateCounts.set(d, (dateCounts.get(d) || 0) + 1);
    }
  };
  for (const t of taskEvidence) recordDate(t.snapshot_payload?.completed_at || t.snapshot_payload?.created_at);
  for (const b of blockerEvidence) recordDate(b.snapshot_payload?.resolved_at || b.snapshot_payload?.created_at);
  for (const s of submissionEvidence) recordDate(s.snapshot_payload?.submission_date);
  for (const l of privateLogEvidence) recordDate(l.snapshot_payload?.log_date);

  const timelineByDate = Array.from(dateCounts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));

  return {
    tasksTotal,
    tasksCompleted,
    tasksPending,
    tasksExcluded,
    tasksCompletionPct,
    goalsTotal,
    goalsCompleted,
    goalsAvgProgress,
    openBlockersCount,
    criticalBlockersCount,
    blockersTotal,
    resolvedBlockersCount,
    submissionsCount: submissionEvidence.length,
    privateLogsCount: privateLogEvidence.length,
    unverifiedAttachmentsCount: unverifiedAttachments.length,
    blockerByUrgency,
    contributions: Array.from(contribMap.values()),
    timelineByDate,
  };
}

export function validateClaimsAgainstSnapshot(params: {
  claims: CanonicalClaim[];
  evidence: ReportEvidenceRow[];
  metrics: DeterministicReportMetrics;
}): CanonicalClaim[] {
  const evidenceById = new Map(params.evidence.map((e) => [e.evidence_id, e]));

  return params.claims.map((claim) => {
    if (!claim.evidenceIds || claim.evidenceIds.length === 0) {
      // Pure metric claim without row evidence must match metrics_json
      const metricsOk =
        Array.isArray(claim.assertedMetrics) &&
        claim.assertedMetrics.length > 0 &&
        claim.assertedMetrics.every(
          (m) => Number((params.metrics as any)[m.metricKey]) === Number(m.value)
        );
      return { ...claim, verified: metricsOk };
    }

    const allEvidenceExistsAndVerified = claim.evidenceIds.every((id) => {
      const ev = evidenceById.get(id);
      return Boolean(ev && ev.verified);
    });

    const metricsOk =
      !claim.assertedMetrics ||
      claim.assertedMetrics.every(
        (m) => Number((params.metrics as any)[m.metricKey]) === Number(m.value)
      );

    return {
      ...claim,
      verified: allEvidenceExistsAndVerified && metricsOk,
    };
  });
}

export async function buildDeterministicReport(params: {
  report: ReportRow;
  snapshot: ReportSnapshotRow;
  evidence: ReportEvidenceRow[];
}): Promise<{
  canonicalDocument: CanonicalReportDocument;
  metricsJson: CanonicalWorkspaceMetrics;
  deterministicMetrics: DeterministicReportMetrics;
  charts: GeneratedChartArtifact[];
}> {
  const { report, snapshot } = params;
  // Legacy personal-log evidence on old reports is excluded from any (re)generation.
  const evidence = params.evidence.filter((e) => e.source_type !== 'daily_log');
  const metrics = computeDeterministicSnapshotMetrics({ report, snapshot, evidence });

  const taskEv = evidence.filter((e) => e.source_type === 'task' && !isExcludedTaskStatus(e.snapshot_payload?.status));
  const goalEv = evidence.filter((e) => e.source_type === 'goal');
  const blockerEv = evidence.filter((e) => e.source_type === 'blocker');
  const submissionEv = evidence.filter((e) => e.source_type === 'daily_work');
  const userUploadedEv = evidence.filter((e) => e.evidence_origin === 'user_uploaded');

  const charts: GeneratedChartArtifact[] = [];
  let nextFig = 1;

  if (metrics.tasksTotal > 0) {
    charts.push(
      await buildHorizontalBarChart({
        chartType: 'task_completion',
        title: `Task Completion (${metrics.tasksCompleted}/${metrics.tasksTotal})`,
        bars: [
          { label: 'Completed', value: metrics.tasksCompleted, color: '#16a34a' },
          { label: 'Pending', value: metrics.tasksPending, color: '#d97706' },
        ],
      })
    );
  }

  const activeTaskContribs = metrics.contributions.filter((c) => c.tasksCompleted > 0);
  const activeSubContribs = metrics.contributions.filter((c) => c.submissionsCount > 0);
  if (activeTaskContribs.length > 0) {
    charts.push(
      await buildHorizontalBarChart({
        chartType: 'contributions',
        title: 'Tasks Completed by Contributor',
        bars: activeTaskContribs.slice(0, 10).map((c) => ({
          label: c.fullName,
          value: c.tasksCompleted,
          color: '#2563eb',
        })),
      })
    );
  } else if (activeSubContribs.length > 0) {
    charts.push(
      await buildHorizontalBarChart({
        chartType: 'contributions',
        title: 'Daily Work Submissions by Contributor',
        bars: activeSubContribs.slice(0, 10).map((c) => ({
          label: c.fullName,
          value: c.submissionsCount,
          color: '#2563eb',
        })),
      })
    );
  }

  if (metrics.blockersTotal > 0) {
    charts.push(
      await buildHorizontalBarChart({
        chartType: 'blocker_distribution',
        title: `Blockers (${metrics.openBlockersCount} Open / ${metrics.resolvedBlockersCount} Resolved)`,
        bars: [
          { label: 'Open', value: metrics.openBlockersCount, color: '#dc2626' },
          { label: 'Resolved', value: metrics.resolvedBlockersCount, color: '#16a34a' },
          { label: 'Critical (All)', value: metrics.blockerByUrgency.critical, color: '#991b1b' },
        ],
      })
    );
  }

  if (metrics.timelineByDate.length > 0) {
    charts.push(
      await buildHorizontalBarChart({
        chartType: 'timeline_activity',
        title: 'Period Activity Timeline',
        bars: metrics.timelineByDate.slice(0, 12).map((d) => ({
          label: d.date,
          value: d.count,
          color: '#4f46e5',
        })),
      })
    );
  }

  const chartByType = new Map(charts.map((c) => [c.chartType, c]));
  const figureBlock = (type: GeneratedChartArtifact['chartType'], caption: string) => {
    const c = chartByType.get(type);
    if (!c) return null;
    return {
      type: 'figure' as const,
      figureNumber: nextFig++,
      caption: `${caption} (PNG ${c.width}x${c.height}, sha256:${c.sha256.slice(0, 12)})`,
      storageKey: `inline:chart:${c.chartType}:${c.sha256}`,
    };
  };

  const completedTaskIds = taskEv.filter((e) => isDoneStatus(e.snapshot_payload?.status)).map((e) => e.evidence_id);
  const execClaims = validateClaimsAgainstSnapshot({
    evidence,
    metrics,
    claims:
      metrics.tasksTotal > 0
        ? [
            {
              claimId: 'claim-exec-tasks',
              text: `${metrics.tasksCompleted} of ${metrics.tasksTotal} tasks (${metrics.tasksCompletionPct}%) were completed during the reporting period.`,
              evidenceIds: completedTaskIds,
              assertedMetrics: [
                { metricKey: 'tasksCompleted', value: metrics.tasksCompleted },
                { metricKey: 'tasksTotal', value: metrics.tasksTotal },
                { metricKey: 'tasksCompletionPct', value: metrics.tasksCompletionPct },
              ],
              verified: false,
            },
          ]
        : [],
  });

  const sections: CanonicalSection[] = [
    {
      sectionKey: 'executive_summary',
      title: '1. Executive Summary',
      order: 1,
      isAiGenerated: false,
      blocks: [
        {
          type: 'paragraph',
          text:
            metrics.tasksTotal === 0 && metrics.goalsTotal === 0 && metrics.submissionsCount === 0
              ? 'Unavailable: No verified tasks, goals, or daily work submissions were recorded in this snapshot.'
              : `During ${toCalendarDateString(report.period_start) || ''} to ${toCalendarDateString(report.period_end) || ''}, ${metrics.tasksCompleted}/${metrics.tasksTotal} tasks (${metrics.tasksCompletionPct}%) were completed, ${metrics.goalsTotal} goals averaged ${metrics.goalsAvgProgress}% progress, and ${metrics.openBlockersCount} blockers remain open (${metrics.criticalBlockersCount} critical).`,
        },
      ],
      claims: execClaims,
    },
    {
      sectionKey: 'project_team_overview',
      title: '2. Project & Team Overview',
      order: 2,
      isAiGenerated: false,
      blocks: [
        {
          type: 'table',
          headers: ['Field', 'Value'],
          rows: [
            ['Report Title', report.title],
            ['Scope', report.scope_type],
            ['Team / Classroom', snapshot.canonical_document?.metadata?.teamName || report.team_id],
            ['Reporting Period', `${toCalendarDateString(report.period_start) || ''} to ${toCalendarDateString(report.period_end) || ''}`],
            ['Authors Count', snapshot.canonical_document?.metadata?.authors?.length || 0],
          ],
        },
      ],
      claims: [],
    },
    {
      sectionKey: 'objectives_goals',
      title: '3. Objectives and Goals',
      order: 3,
      isAiGenerated: false,
      blocks:
        goalEv.length > 0
          ? [
              {
                type: 'table',
                headers: ['Goal', 'Status', 'Progress (%)'],
                rows: goalEv.map((g) => [
                  String(g.snapshot_payload?.title || 'Untitled Goal'),
                  String(g.snapshot_payload?.status || 'unknown'),
                  sanitizeGoalProgress(g.snapshot_payload?.progress),
                ]),
              },
            ]
          : [{ type: 'callout', tone: 'info', text: 'Unavailable: No goals recorded in this snapshot.' }],
      claims: [],
    },
    {
      sectionKey: 'work_completed',
      title: '4. Work Completed',
      order: 4,
      isAiGenerated: false,
      blocks: [
        ...(completedTaskIds.length > 0
          ? [
              {
                type: 'list' as const,
                ordered: false,
                items: taskEv
                  .filter((e) => isDoneStatus(e.snapshot_payload?.status))
                  .map(
                    (e) =>
                      `[Task | ${e.evidence_origin} | verified=${e.verified}] ${e.snapshot_payload?.title}`
                  ),
              },
            ]
          : [{ type: 'callout' as const, tone: 'info' as const, text: 'No completed tasks recorded in this period.' }]),
        ...(submissionEv.length > 0
          ? [
              {
                type: 'list' as const,
                ordered: false,
                items: submissionEv.map(
                  (s) =>
                    `[Daily Work ${String(s.snapshot_payload?.submission_date || '').slice(0, 10)} | verified=${s.verified}] ${s.snapshot_payload?.summary}`
                ),
              },
            ]
          : []),
      ],
      claims: validateClaimsAgainstSnapshot({
        evidence,
        metrics,
        claims: completedTaskIds.length
          ? [
              {
                claimId: 'claim-work-completed',
                text: `${completedTaskIds.length} completed tasks are backed by verified system_record evidence.`,
                evidenceIds: completedTaskIds,
                assertedMetrics: [{ metricKey: 'tasksCompleted', value: metrics.tasksCompleted }],
                verified: false,
              },
            ]
          : [],
      }),
    },
    {
      sectionKey: 'progress_contribution_metrics',
      title: '5. Progress and Contribution Metrics',
      order: 5,
      isAiGenerated: false,
      blocks: [
        {
          type: 'table',
          headers: ['Metric', 'Value'],
          rows: [
            ['Tasks Total', metrics.tasksTotal],
            ['Tasks Completed', metrics.tasksCompleted],
            ['Tasks Pending', metrics.tasksPending],
            ['Tasks Excluded (Cancelled/Archived)', metrics.tasksExcluded],
            ['Task Completion (%)', `${metrics.tasksCompletionPct}%`],
            ['Goals Average Progress (%)', `${metrics.goalsAvgProgress}%`],
            ['Verified Daily Work Submissions', metrics.submissionsCount],
          ],
        },
        ...(metrics.contributions.length > 0
          ? [
              {
                type: 'table' as const,
                headers: ['Contributor', 'Tasks Assigned', 'Tasks Completed', 'Daily Submissions'],
                rows: metrics.contributions.map((c) => [
                  c.fullName,
                  c.tasksAssigned,
                  c.tasksCompleted,
                  c.submissionsCount,
                ]),
              },
            ]
          : []),
        ...[figureBlock('task_completion', 'Task Completion Breakdown'), figureBlock('contributions', 'Contributor Tasks Completed')].filter(
          (b): b is NonNullable<typeof b> => b !== null
        ),
      ],
      claims: [],
    },
    {
      sectionKey: 'blockers_challenges',
      title: '6. Blockers and Challenges',
      order: 6,
      isAiGenerated: false,
      blocks:
        blockerEv.length > 0
          ? [
              {
                type: 'table',
                headers: ['Blocker', 'Urgency', 'Status'],
                rows: blockerEv.map((b) => [
                  String(b.snapshot_payload?.title || 'Untitled Blocker'),
                  String(b.snapshot_payload?.urgency || 'unknown'),
                  String(b.snapshot_payload?.status || 'open'),
                ]),
              },
              ...[figureBlock('blocker_distribution', 'Blocker Resolution & Urgency')].filter(
                (b): b is NonNullable<typeof b> => b !== null
              ),
            ]
          : [{ type: 'callout', tone: 'info', text: 'No blockers recorded in this reporting period.' }],
      claims: [],
    },
    {
      sectionKey: 'timeline_milestones',
      title: '7. Timeline and Milestones',
      order: 7,
      isAiGenerated: false,
      blocks:
        metrics.timelineByDate.length > 0
          ? [
              {
                type: 'table',
                headers: ['Date', 'Verified Events'],
                rows: metrics.timelineByDate.map((d) => [d.date, d.count]),
              },
              ...[figureBlock('timeline_activity', 'Daily Activity Timeline')].filter(
                (b): b is NonNullable<typeof b> => b !== null
              ),
            ]
          : [{ type: 'callout', tone: 'info', text: 'Unavailable: No dated activity events recorded in this period.' }],
      claims: [],
    },
    {
      sectionKey: 'missing_info_limitations',
      title: '8. Missing Information and Limitations',
      order: 8,
      isAiGenerated: false,
      blocks: [
        {
          type: 'list',
          ordered: false,
          items: [
            ...(Array.isArray(report.missing_fields) && report.missing_fields.length > 0
              ? report.missing_fields.map((f) => `Missing input or evidence field: ${f}`)
              : ['All required narrative inputs are present or noted.']),
            ...(userUploadedEv.length > 0
              ? [`${userUploadedEv.length} user-uploaded attachment(s) remain unverified (verified=false).`]
              : []),
          ],
        },
      ],
      claims: [],
    },
    {
      sectionKey: 'conclusion',
      title: '9. Conclusion',
      order: 9,
      isAiGenerated: false,
      blocks: [
        {
          type: 'paragraph',
          text:
            metrics.tasksTotal === 0 && metrics.goalsTotal === 0 && metrics.submissionsCount === 0
              ? 'Unavailable: Insufficient verified snapshot evidence to draw a completion conclusion.'
              : `Based strictly on verified snapshot v${snapshot.snapshot_version} evidence, ${metrics.tasksCompleted} of ${metrics.tasksTotal} tasks (${metrics.tasksCompletionPct}%) are complete and ${metrics.openBlockersCount} blockers remain open.`,
        },
      ],
      claims: execClaims,
    },
  ];

  const references = evidence.map((e, idx) => ({
    refId: `REF-${idx + 1}`,
    label: `${e.source_type}:${e.source_id} (${e.evidence_origin}, verified=${e.verified})`,
    sourceType: e.source_type,
    sourceId: e.source_id,
  }));

  const canonicalDocument: CanonicalReportDocument = {
    schemaVersion: '1.0',
    metadata: {
      ...(snapshot.canonical_document?.metadata || {
        reportId: report.report_id,
        title: report.title,
        scopeType: report.scope_type,
        teamId: report.team_id,
        teamName: report.team_id,
        subjectUserId: report.subject_user_id,
        periodStart: toCalendarDateString(report.period_start) || '',
        periodEnd: toCalendarDateString(report.period_end) || '',
        authors: [],
        snapshotVersion: snapshot.snapshot_version,
        generatedAt: new Date().toISOString(),
      }),
      generatedAt: new Date().toISOString(),
    },
    sections,
    references,
  };

  const metricsJson: CanonicalWorkspaceMetrics = {
    tasksTotal: metrics.tasksTotal,
    tasksCompleted: metrics.tasksCompleted,
    tasksCompletionPct: metrics.tasksCompletionPct,
    goalsTotal: metrics.goalsTotal,
    goalsAvgProgress: metrics.goalsAvgProgress,
    openBlockersCount: metrics.openBlockersCount,
    criticalBlockersCount: metrics.criticalBlockersCount,
  };

  return { canonicalDocument, metricsJson, deterministicMetrics: metrics, charts };
}
