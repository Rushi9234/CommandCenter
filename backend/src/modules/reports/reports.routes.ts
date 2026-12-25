import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { asyncHandler } from '../../common/middleware/asyncHandler';
import { validate, validateUuidParams } from '../../common/middleware/validate';
import { getRateLimitProvider } from '../../common/rateLimit/rateLimitProviderFactory';
import * as reportsController from './reports.controller';
import {
  createReportSchema,
  downloadReportQuerySchema,
  listReportsQuerySchema,
  reviewDecisionSchema,
  reviewQueueQuerySchema,
  reviseReportSchema,
  submitReportSchema,
  updateReportInputsSchema,
} from './reports.dto';

const router = Router();
const reportGenerateLimiter = getRateLimitProvider().createApiLimiter();
const reportDownloadLimiter = getRateLimitProvider().createApiLimiter();
const reportReviewLimiter = getRateLimitProvider().createApiLimiter();

router.post(
  '/reports',
  authenticate,
  validate(createReportSchema),
  asyncHandler(reportsController.createReport)
);

router.get(
  '/reports',
  authenticate,
  validate(listReportsQuerySchema, 'query'),
  asyncHandler(reportsController.listReports)
);

router.get(
  '/reports/review-queue',
  authenticate,
  validate(reviewQueueQuerySchema, 'query'),
  asyncHandler(reportsController.listReviewQueue)
);

router.get(
  '/reports/:reportId',
  authenticate,
  validateUuidParams('reportId'),
  asyncHandler(reportsController.getReportById)
);

router.patch(
  '/reports/:reportId/inputs',
  authenticate,
  validateUuidParams('reportId'),
  validate(updateReportInputsSchema),
  asyncHandler(reportsController.updateReportInputs)
);

router.get(
  '/reports/:reportId/status',
  authenticate,
  validateUuidParams('reportId'),
  asyncHandler(reportsController.getReportStatus)
);

router.get(
  '/reports/:reportId/download',
  authenticate,
  validateUuidParams('reportId'),
  validate(downloadReportQuerySchema, 'query'),
  reportDownloadLimiter,
  asyncHandler(reportsController.downloadReportArtifact)
);

router.post(
  '/reports/:reportId/generate',
  authenticate,
  validateUuidParams('reportId'),
  reportGenerateLimiter,
  asyncHandler(reportsController.generateReport)
);

router.post(
  '/reports/:reportId/submit',
  authenticate,
  validateUuidParams('reportId'),
  reportReviewLimiter,
  validate(submitReportSchema),
  asyncHandler(reportsController.submitReport)
);

router.get(
  '/reports/:reportId/reviews',
  authenticate,
  validateUuidParams('reportId'),
  asyncHandler(reportsController.listReviews)
);

router.post(
  '/reports/:reportId/review',
  authenticate,
  validateUuidParams('reportId'),
  reportReviewLimiter,
  validate(reviewDecisionSchema),
  asyncHandler(reportsController.reviewReport)
);

router.post(
  '/reports/:reportId/revise',
  authenticate,
  validateUuidParams('reportId'),
  validate(reviseReportSchema),
  asyncHandler(reportsController.reviseReport)
);

router.post(
  '/internal/jobs/report-worker',
  asyncHandler(reportsController.handleQStashWorker)
);

router.post(
  '/internal/cron/report-recovery',
  asyncHandler(reportsController.handleReportRecoveryCron)
);

export default router;
