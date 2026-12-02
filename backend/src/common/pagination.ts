import { z } from 'zod';

export interface PaginationParams {
  limit: number;
  offset: number;
}

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).optional().default(DEFAULT_PAGE_LIMIT),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

/**
 * Parses and bounds pagination parameters from Express req.query.
 * Defaults to limit=50, offset=0, with an upper cap of 200.
 */
export const parsePagination = (query: Record<string, any> = {}): PaginationParams => {
  const rawLimit = Number(query?.limit);
  const rawOffset = Number(query?.offset);

  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(Math.floor(rawLimit), MAX_PAGE_LIMIT)
      : DEFAULT_PAGE_LIMIT;

  const offset =
    Number.isFinite(rawOffset) && rawOffset >= 0
      ? Math.floor(rawOffset)
      : 0;

  return { limit, offset };
};
