/**
 * Target 12: Cross-Level Metric Consistency
 * Single canonical mathematical definitions shared across Individual, Team,
 * Weekly Review, and Classroom tiers.
 */
export interface CanonicalTaskMetricInput {
  status?: string | null;
}

export interface CanonicalGoalMetricInput {
  progress?: number | null;
  status?: string | null;
}

export interface CanonicalBlockerMetricInput {
  status?: string | null;
  urgency?: string | null;
}

export interface CanonicalWorkspaceMetrics {
  tasksTotal: number;
  tasksCompleted: number;
  tasksCompletionPct: number;
  goalsTotal: number;
  goalsAvgProgress: number;
  openBlockersCount: number;
  criticalBlockersCount: number;
}

export function computeCanonicalWorkspaceMetrics(params: {
  tasks: CanonicalTaskMetricInput[];
  goals: CanonicalGoalMetricInput[];
  blockers: CanonicalBlockerMetricInput[];
}): CanonicalWorkspaceMetrics {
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
