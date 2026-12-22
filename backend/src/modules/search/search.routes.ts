import { Router, Response } from 'express';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { asyncHandler } from '../../common/middleware/asyncHandler';
import { searchService } from './search.service';

const router = Router();

router.get(
  '/search',
  authenticate,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const q = String(req.query.q || '').trim();
    const data = await searchService.searchAll(req.user!.userId, q);
    res.json({ success: true, data });
  })
);

export default router;
