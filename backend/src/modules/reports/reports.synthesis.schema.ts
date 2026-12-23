import { z } from 'zod';

export const REPORT_SECTION_KEYS = [
  'executive_summary',
  'project_team_overview',
  'objectives_goals',
  'work_completed',
  'progress_contribution_metrics',
  'blockers_challenges',
  'timeline_milestones',
  'missing_info_limitations',
  'conclusion',
] as const;

export type ReportSectionKey = (typeof REPORT_SECTION_KEYS)[number];

export const ALLOWED_ASSERTED_METRIC_KEYS = [
  'tasksTotal',
  'tasksCompleted',
  'tasksPending',
  'tasksExcluded',
  'tasksCompletionPct',
  'goalsTotal',
  'goalsCompleted',
  'goalsAvgProgress',
  'blockersTotal',
  'openBlockersCount',
  'resolvedBlockersCount',
  'criticalBlockersCount',
  'submissionsCount',
  'privateLogsCount',
] as const;

export const aiAssertedMetricSchema = z
  .object({
    metricKey: z.enum(ALLOWED_ASSERTED_METRIC_KEYS),
    value: z.number().finite(),
  })
  .strict();

export const aiClaimSchema = z
  .object({
    claimId: z.string().trim().min(1).max(80),
    text: z.string().trim().min(5).max(800),
    evidenceIds: z.array(z.string().uuid()).max(50),
    assertedMetrics: z.array(aiAssertedMetricSchema).max(20).optional(),
  })
  .strict();

export const aiSectionResponseSchema = z
  .object({
    sectionKey: z.enum(REPORT_SECTION_KEYS),
    title: z.string().trim().min(3).max(160),
    content: z.string().trim().min(10).max(6000),
    claims: z.array(aiClaimSchema).max(25),
    evidenceIds: z.array(z.string().uuid()).max(50),
    assertedMetrics: z.array(aiAssertedMetricSchema).max(20),
  })
  .strict();

export const aiSynthesisEnvelopeSchema = z
  .object({
    sections: z.array(aiSectionResponseSchema).min(1).max(9),
  })
  .strict();

export type AISectionResponse = z.infer<typeof aiSectionResponseSchema>;
export type AISynthesisEnvelope = z.infer<typeof aiSynthesisEnvelopeSchema>;
