import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { asyncHandler } from '../../common/middleware/asyncHandler';
import { validate, validateUuidParams } from '../../common/middleware/validate';
import { requireAccess } from '../../common/middleware/requireAccess';
import { requireTeamRoleIfSpecified, teamIdFromBody, teamIdFromBodySnakeCase } from '../../common/middleware/requireTeamRole';
import { getRateLimitProvider } from '../../common/rateLimit/rateLimitProviderFactory';
import { projectsRepository } from './projects.repository';
import { tasksRepository } from './tasks.repository';
import { teamsRepository } from '../teams/teams.repository';
import * as projectsController from './projects.controller';
import { createProjectSchema, analyzeProjectSchema, createTaskSchema, updateProjectSchema, updateTaskSchema } from './projects.dto';

// Milestone 5 review: viewer is documented as read-only, so it's excluded
// from the create-project allowlist (canWriteProject/canWriteTask below
// apply the same exclusion to update/delete).
const WRITE_ROLES = ['owner', 'admin', 'manager', 'member'];

// Mounted at the API root -- mirrors the original flat path list, which mixes
// /projects/* and /tasks/* and /teams/:teamId/projects under one controller.
const router = Router();

router.get('/projects/public', authenticate, asyncHandler(projectsController.getAllPublicProjects));
router.get('/projects/my', authenticate, asyncHandler(projectsController.getMyProjects));
router.get(
  '/projects/:projectId/details',
  authenticate,
  validateUuidParams('projectId'),
  asyncHandler(projectsController.getProjectDetails)
);
router.get(
  '/projects/:projectId',
  authenticate,
  validateUuidParams('projectId'),
  asyncHandler(projectsController.getProjectDetails)
);

// If the caller names a teamId, they must actually belong to it -- no check
// existed before, so any authenticated user could insert a project into a
// team they don't belong to just by putting that team's ID in the body.
router.post(
  '/projects',
  authenticate,
  validate(createProjectSchema),
  requireTeamRoleIfSpecified(teamIdFromBody, WRITE_ROLES),
  asyncHandler(projectsController.createProject)
);

router.get(
  '/teams/:teamId/projects',
  authenticate,
  validateUuidParams('teamId'),
  requireAccess((req) => teamsRepository.canAccessTeam(req.user!.userId, req.params.teamId), 'Access denied to this team'),
  asyncHandler(projectsController.getTeamProjects)
);

// Milestone 29: canWriteProject only checks the project's CURRENT team_id --
// it never validated a client-supplied team_id in the update body, so any
// non-viewer member could reassign a project (and its tasks) into an
// arbitrary team by naming that team's ID, exactly the createProject gap
// requireTeamRoleIfSpecified was built to close above, just missed here.
router.put(
  '/projects/:projectId',
  authenticate,
  validateUuidParams('projectId'),
  requireAccess((req) => projectsRepository.canWriteProject(req.user!.userId, req.params.projectId), 'Access denied to this project'),
  validate(updateProjectSchema),
  requireTeamRoleIfSpecified(teamIdFromBodySnakeCase, WRITE_ROLES),
  asyncHandler(projectsController.updateProject)
);

// Delete keeps its narrower rule -- creator only, not "any team member".
router.delete(
  '/projects/:projectId',
  authenticate,
  validateUuidParams('projectId'),
  requireAccess((req) => projectsRepository.isProjectCreator(req.user!.userId, req.params.projectId), 'Only project creator can delete'),
  asyncHandler(projectsController.deleteProject)
);

// Milestone 34: no natural brake of its own, same shape M22 identified for
// POST /api/ai/chat -- a direct, repeatable, authenticated call into
// whichever AIProvider is active, unlike project/task/blocker creation
// where an AI call only ever runs as a side effect of creating a
// resource. Reuses createApiLimiter() exactly as chat does (placed after
// authenticate so the per-user key has req.user, before validate/the
// controller so an over-limit request never reaches the AI provider);
// called here independently of ai.routes.ts's own call, so this route
// gets its own separate budget, not shared with chat's.
router.post(
  '/projects/analyze',
  authenticate,
  getRateLimitProvider().createApiLimiter(),
  validate(analyzeProjectSchema),
  asyncHandler(projectsController.analyzeProject)
);

router.post(
  '/projects/:projectId/tasks',
  authenticate,
  validateUuidParams('projectId'),
  requireAccess((req) => projectsRepository.canWriteProject(req.user!.userId, req.params.projectId), 'Access denied to this project'),
  validate(createTaskSchema),
  asyncHandler(projectsController.createTask)
);

router.get(
  '/projects/:projectId/tasks',
  authenticate,
  validateUuidParams('projectId'),
  requireAccess((req) => projectsRepository.canAccessProject(req.user!.userId, req.params.projectId), 'Access denied to this project'),
  asyncHandler(projectsController.getProjectTasks)
);

// Previously unprotected -- any authenticated user could update or delete
// any task by ID with no ownership/membership check at all.
router.put(
  '/tasks/:taskId',
  authenticate,
  validateUuidParams('taskId'),
  requireAccess((req) => tasksRepository.canWriteTask(req.user!.userId, req.params.taskId), 'Access denied to this task'),
  validate(updateTaskSchema),
  asyncHandler(projectsController.updateTask)
);
router.delete(
  '/tasks/:taskId',
  authenticate,
  validateUuidParams('taskId'),
  requireAccess((req) => tasksRepository.canDeleteTask(req.user!.userId, req.params.taskId), 'Access denied to delete this task'),
  asyncHandler(projectsController.deleteTask)
);

router.get('/tasks/my', authenticate, asyncHandler(projectsController.getMyTasks));

router.post(
  '/tasks/:taskId/submit',
  authenticate,
  validateUuidParams('taskId'),
  asyncHandler(projectsController.submitTaskForReview)
);

router.post(
  '/tasks/:taskId/approve',
  authenticate,
  validateUuidParams('taskId'),
  asyncHandler(projectsController.approveTask)
);

router.post(
  '/tasks/:taskId/withdraw',
  authenticate,
  validateUuidParams('taskId'),
  asyncHandler(projectsController.withdrawTaskFromReview)
);

router.post(
  '/tasks/:taskId/request-changes',
  authenticate,
  validateUuidParams('taskId'),
  asyncHandler(projectsController.requestTaskChanges)
);

router.post(
  '/classrooms/:classId/batch-tasks',
  authenticate,
  validateUuidParams('classId'),
  asyncHandler(projectsController.createBatchTeamTasks)
);

router.get(
  '/classrooms/:classId/members/search',
  authenticate,
  validateUuidParams('classId'),
  asyncHandler(projectsController.searchClassroomMembers)
);

// Collaboration routes
router.post(
  '/projects/:projectId/collaborate',
  authenticate,
  validateUuidParams('projectId'),
  asyncHandler(projectsController.requestCollaboration)
);

router.post(
  '/projects/:projectId/collaboration/:targetUserId/accept',
  authenticate,
  validateUuidParams('projectId'),
  validateUuidParams('targetUserId'),
  asyncHandler(projectsController.acceptCollaboration)
);

router.post(
  '/projects/:projectId/collaboration/:targetUserId/reject',
  authenticate,
  validateUuidParams('projectId'),
  validateUuidParams('targetUserId'),
  asyncHandler(projectsController.rejectCollaboration)
);

router.post(
  '/projects/:projectId/collaboration/:targetUserId/revoke',
  authenticate,
  validateUuidParams('projectId'),
  validateUuidParams('targetUserId'),
  asyncHandler(projectsController.revokeCollaboration)
);

router.get(
  '/projects/:projectId/collaborators',
  authenticate,
  validateUuidParams('projectId'),
  asyncHandler(projectsController.getProjectCollaborators)
);

export default router;
