import { z } from 'zod';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const createReportSchema = z
  .object({
    scopeType: z.enum(['individual', 'team', 'classroom']),
    teamId: z.string().uuid('teamId must be a valid UUID'),
    subjectUserId: z.string().uuid('subjectUserId must be a valid UUID').optional(),
    templateVersionId: z.string().uuid('templateVersionId must be a valid UUID').optional(),
    format: z.enum(['ieee', 'custom_template']).default('ieee'),
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(250),
    periodStart: z.string().regex(isoDateRegex, 'periodStart must be YYYY-MM-DD'),
    periodEnd: z.string().regex(isoDateRegex, 'periodEnd must be YYYY-MM-DD'),
    includePrivateLogs: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((data, ctx) => {
    const start = new Date(`${data.periodStart}T00:00:00Z`);
    const end = new Date(`${data.periodEnd}T00:00:00Z`);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid calendar date' });
      return;
    }
    if (end < start) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['periodEnd'], message: 'periodEnd must be on or after periodStart' });
    }
    const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays > 366) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['periodEnd'], message: 'Reporting period cannot exceed 366 days' });
    }
    const maxFuture = new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (end > maxFuture) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['periodEnd'], message: 'periodEnd cannot be in the future' });
    }
    if (data.scopeType === 'individual' && !data.subjectUserId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['subjectUserId'], message: 'subjectUserId is required for individual reports' });
    }
  });

export const listReportsQuerySchema = z.object({
  scope: z.enum(['individual', 'team', 'classroom']).optional(),
  teamId: z.string().uuid().optional(),
  status: z
    .enum(['draft', 'queued', 'generating', 'ready', 'failed', 'submitted', 'changes_requested', 'approved', 'rejected'])
    .optional(),
  limit: z.string().regex(/^\d+$/).optional(),
  offset: z.string().regex(/^\d+$/).optional(),
});

export const downloadReportQuerySchema = z
  .object({
    format: z.enum(['pdf', 'docx']),
  })
  .strict();

// Deliberately omits any client-supplied `verified` or `evidence_origin` fields
// so callers can never mark self-uploaded evidence as verified.
export const updateReportInputsSchema = z
  .object({
    title: z.string().trim().min(3).max(250).optional(),
    abstractNote: z.string().trim().max(4000).optional(),
    methodologyNote: z.string().trim().max(8000).optional(),
    architectureNote: z.string().trim().max(8000).optional(),
    demoUrl: z.string().url().max(500).optional().or(z.literal('')),
    repoUrl: z.string().url().max(500).optional().or(z.literal('')),
    references: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
    userAttachments: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(200),
            url: z.string().url().max(1000),
            sourceType: z.enum(['screenshot', 'diagram', 'external_link']),
          })
          .strict()
      )
      .max(20)
      .optional(),
  })
  .strict();

export const submitReportSchema = z
  .object({
    note: z.string().trim().max(1000).optional(),
    reviewerId: z.string().uuid('reviewerId must be a valid UUID').optional(),
  })
  .strict();

export const reviewQueueQuerySchema = z.object({
  status: z
    .enum(['submitted', 'changes_requested', 'approved', 'rejected', 'all'])
    .optional()
    .default('submitted'),
  scope: z.enum(['individual', 'team', 'classroom']).optional(),
  teamId: z.string().uuid().optional(),
  limit: z.string().regex(/^\d+$/).optional(),
  offset: z.string().regex(/^\d+$/).optional(),
});

export const reviewDecisionSchema = z
  .object({
    decision: z.enum(['approved', 'changes_requested', 'rejected']),
    comments: z.string().trim().max(4000).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.decision !== 'approved' && (!data.comments || data.comments.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comments'],
        message: 'Comments (at least 5 characters) are required when requesting changes or rejecting a report',
      });
    }
  });

export const reviseReportSchema = z
  .object({
    reSnapshotWorkspace: z.boolean().optional().default(false),
  })
  .strict();
