import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { ok, created } from '../../common/http/respond';
import { goalsService } from './goals.service';

export const createGoal = async (req: AuthRequest, res: Response) => {
  const goal = await goalsService.createGoal(req.user!.userId, req.body);
  created(res, goal, 'Goal created successfully');
};

export const getGoals = async (req: AuthRequest, res: Response) => {
  const { teamId, goalType } = req.query;
  const goals = await goalsService.getGoals(req.user!.userId, teamId as string | undefined, goalType as string | undefined);
  ok(res, goals);
};

export const getGoalHierarchy = async (req: AuthRequest, res: Response) => {
  const hierarchy = await goalsService.getGoalHierarchy(req.user!.userId, req.query.teamId as string | undefined);
  ok(res, hierarchy);
};

export const updateGoal = async (req: AuthRequest, res: Response) => {
  const goal = await goalsService.updateGoal(req.user!.userId, req.params.goalId, req.body);
  ok(res, goal, 'Goal updated successfully');
};

export const deleteGoal = async (req: AuthRequest, res: Response) => {
  await goalsService.deleteGoal(req.params.goalId);
  ok(res, undefined, 'Goal deleted successfully');
};

export const getGoalProgress = async (req: AuthRequest, res: Response) => {
  const progress = await goalsService.getGoalProgress(req.params.goalId);
  ok(res, progress);
};

export const submitGoalForReview = async (req: AuthRequest, res: Response) => {
  const goal = await goalsService.submitForReview(req.user!.userId, req.params.goalId, req.body?.requestedStatus);
  ok(res, goal, 'Goal submitted for review');
};

export const approveGoal = async (req: AuthRequest, res: Response) => {
  const goal = await goalsService.approveReview(req.user!.userId, req.params.goalId);
  ok(res, goal, 'Goal review approved');
};

export const withdrawGoalReview = async (req: AuthRequest, res: Response) => {
  const goal = await goalsService.withdrawReview(req.user!.userId, req.params.goalId);
  ok(res, goal, 'Goal withdrawn from review');
};

export const returnGoal = async (req: AuthRequest, res: Response) => {
  const goal = await goalsService.returnGoal(req.user!.userId, req.params.goalId, req.body?.status);
  ok(res, goal, 'Goal returned for further work');
};

export const approveGoalCreation = async (req: AuthRequest, res: Response) => {
  const goal = await goalsService.approveCreation(req.user!.userId, req.params.goalId);
  ok(res, goal, 'Goal approved');
};

export const rejectGoalCreation = async (req: AuthRequest, res: Response) => {
  const goal = await goalsService.rejectCreation(req.user!.userId, req.params.goalId);
  ok(res, goal, 'Goal rejected');
};

export const getGoalEvidence = async (req: AuthRequest, res: Response) => {
  const evidence = await goalsService.getGoalEvidence(req.user!.userId, req.params.goalId);
  ok(res, evidence);
};
