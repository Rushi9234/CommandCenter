import { Router, Response } from 'express';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { asyncHandler } from '../../common/middleware/asyncHandler';
import { validate, validateUuidParams } from '../../common/middleware/validate';
import { ok } from '../../common/http/respond';
import { approvalsService } from './approvals.service';

const router = Router();

const pendingQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
});

// Tasks and goals the CURRENT user may approve under approvalPolicy. Read-only; viewer-specific, so never cached.
router.get(
  '/approvals/pending',
  authenticate,
  validate(pendingQuerySchema, 'query'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { limit, offset } = (req.query as unknown) as z.infer<typeof pendingQuerySchema>;
    const data = await approvalsService.listPending(req.user!.userId, { limit, offset });
    res.setHeader('Cache-Control', 'private, no-store');
    ok(res, data);
  })
);

// Read-only detail for an item the user may approve (the check lives in the service; no write rights follow).
router.get(
  '/approvals/tasks/:taskId',
  authenticate,
  validateUuidParams('taskId'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    ok(res, await approvalsService.viewTask(req.user!.userId, req.params.taskId));
  })
);
router.get(
  '/approvals/goals/:goalId',
  authenticate,
  validateUuidParams('goalId'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    ok(res, await approvalsService.viewGoal(req.user!.userId, req.params.goalId));
  })
);

export default router;
