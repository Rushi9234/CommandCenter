import { z } from 'zod';

export const CHECK_IN_STATUSES = ['on_track', 'need_help', 'blocked', 'need_review'] as const;

export const upsertCheckInSchema = z.object({
  status: z.enum(CHECK_IN_STATUSES),
  note: z.string().max(500).optional().nullable(),
});

export type CheckInStatus = (typeof CHECK_IN_STATUSES)[number];
