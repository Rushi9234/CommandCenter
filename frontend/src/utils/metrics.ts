/**
 * Target 12: Cross-Level Metric Consistency
 * Mirrors backend/src/common/metrics.ts so Individual, Team, Weekly Review,
 * and Classroom tiers use the exact same formulas.
 */
export interface WorkspaceMetrics {
  tasksTotal: number;
  tasksCompleted: number;
  tasksCompletionPct: number;
  goalsTotal: number;
  goalsAvgProgress: number;
  openBlockersCount: number;
  criticalBlockersCount: number;
}

export function computeWorkspaceMetrics(params: {
  tasks: Array<{ status?: string | null }>;
  goals: Array<{ progress?: number | null; status?: string | null }>;
  blockers: Array<{ status?: string | null; urgency?: string | null }>;
}): WorkspaceMetrics {
  const tasksTotal = params.tasks.length;
  const tasksCompleted = params.tasks.filter((t) => t.status === 'done' || t.status === 'completed').length;
  const tasksCompletionPct = tasksTotal > 0 ? Math.round((tasksCompleted / tasksTotal) * 100) : 0;

  const goalsTotal = params.goals.length;
  const goalsAvgProgress =
    goalsTotal > 0
      ? Math.round(
          params.goals.reduce((sum, g) => sum + Math.max(0, Math.min(100, Number(g.progress ?? 0))), 0) / goalsTotal
        )
      : 0;

  const openBlockers = params.blockers.filter((b) => b.status !== 'resolved' && b.status !== 'closed');
  const openBlockersCount = openBlockers.length;
  const criticalBlockersCount = openBlockers.filter((b) => b.urgency === 'critical').length;

  return {
    tasksTotal,
    tasksCompleted,
    tasksCompletionPct,
    goalsTotal,
    goalsAvgProgress,
    openBlockersCount,
    criticalBlockersCount,
  };
}
