import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { asyncHandler } from '../../common/middleware/asyncHandler';
import { validate, validateUuidParams } from '../../common/middleware/validate';
import { upsertCheckInSchema } from './livingCommandCenter.dto';
import * as controller from './livingCommandCenter.controller';

const router = Router();

router.put(
  '/teams/:teamId/check-in',
  authenticate,
  validateUuidParams('teamId'),
  validate(upsertCheckInSchema),
  asyncHandler(controller.upsertCheckIn)
);

router.get(
  '/teams/:teamId/check-ins',
  authenticate,
  validateUuidParams('teamId'),
  asyncHandler(controller.getTeamCheckIns)
);

router.get(
  '/teams/:teamId/weekly-review',
  authenticate,
  validateUuidParams('teamId'),
  asyncHandler(controller.getWeeklyReview)
);

router.get(
  '/living-summary',
  authenticate,
  asyncHandler(controller.getLivingSummary)
);

export default router;
