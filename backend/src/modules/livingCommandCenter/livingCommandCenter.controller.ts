import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { livingCommandCenterService } from './livingCommandCenter.service';

export async function upsertCheckIn(req: AuthRequest, res: Response) {
  const userId = req.user!.userId;
  const { teamId } = req.params;
  const { status, note } = req.body;
  const data = await livingCommandCenterService.upsertCheckIn(teamId, userId, status, note);
  res.json({ success: true, data });
}

export async function getTeamCheckIns(req: AuthRequest, res: Response) {
  const userId = req.user!.userId;
  const { teamId } = req.params;
  const data = await livingCommandCenterService.getTeamCheckIns(teamId, userId);
  res.json({ success: true, data });
}

export async function getWeeklyReview(req: AuthRequest, res: Response) {
  const userId = req.user!.userId;
  const { teamId } = req.params;
  const data = await livingCommandCenterService.getWeeklyReview(teamId, userId);
  res.json({ success: true, data });
}

export async function getLivingSummary(req: AuthRequest, res: Response) {
  const userId = req.user!.userId;
  const teamId = typeof req.query.teamId === 'string' && req.query.teamId ? req.query.teamId : undefined;
  const data = await livingCommandCenterService.getLivingSummary(userId, teamId);
  res.json({ success: true, data });
}
