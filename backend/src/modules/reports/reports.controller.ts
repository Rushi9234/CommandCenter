import crypto from 'crypto';
import { Request, Response } from 'express';
import { BadRequestError } from '../../common/errors';
import { env } from '../../config/env';
import { AuthRequest } from '../../middleware/auth';
import { parsePagination } from '../../common/pagination';
import { reportsJobsService } from './reports.jobs.service';
import { buildQStashWorkerUrl, verifyQStashSignature } from './reports.qstash';
import { reportsService } from './reports.service';

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

export const createReport = async (req: AuthRequest, res: Response) => {
  const report = await reportsService.createReport(req.user!.userId, req.body);
  res.status(201).json({ success: true, data: report, message: 'Report draft created' });
};

export const listReports = async (req: AuthRequest, res: Response) => {
  const { limit, offset } = parsePagination(req.query);
  const reports = await reportsService.listReports(req.user!.userId, {
    scope: req.query.scope as any,
    teamId: req.query.teamId as string | undefined,
    status: req.query.status as string | undefined,
    limit,
    offset,
  });
  res.json({ success: true, data: reports });
};

export const getReportById = async (req: AuthRequest, res: Response) => {
  const data = await reportsService.getReportById(req.user!.userId, req.params.reportId);
  res.json({ success: true, data });
};

export const updateReportInputs = async (req: AuthRequest, res: Response) => {
  const updated = await reportsService.updateReportInputs(req.user!.userId, req.params.reportId, req.body);
  res.json({ success: true, data: updated, message: 'Report inputs updated' });
};

export const getReportStatus = async (req: AuthRequest, res: Response) => {
  const status = await reportsService.getReportStatus(req.user!.userId, req.params.reportId);
  res.json({ success: true, data: status });
};

export const downloadReportArtifact = async (req: AuthRequest, res: Response) => {
  const format = req.query.format as 'pdf' | 'docx';
  const callerUserId = req.user!.userId;
  const reportId = req.params.reportId;
  const result = await reportsService.downloadReportArtifact(callerUserId, reportId, format);

  res.setHeader('Content-Type', result.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
  res.setHeader('Content-Length', String(result.sizeBytes));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  await new Promise<void>((resolve) => {
    let settled = false;
    const onFinish = () => {
      if (settled) return;
      settled = true;
      res.removeListener('close', onClose);
      void reportsService
        .recordArtifactDownloadedAudit({
          reportId,
          actorId: callerUserId,
          format,
          snapshotVersion: result.snapshotVersion,
          sha256: result.sha256,
          sizeBytes: result.sizeBytes,
        })
        .catch(() => {})
        .finally(() => resolve());
    };
    const onClose = () => {
      if (settled) return;
      settled = true;
      res.removeListener('finish', onFinish);
      // Stream interrupted or client disconnected before response finished: do not record downloaded audit.
      resolve();
    };
    res.once('finish', onFinish);
    res.once('close', onClose);
    res.status(200).send(result.buffer);
  });
};

export const generateReport = async (req: AuthRequest, res: Response) => {
  const idempotencyKey = req.header('Idempotency-Key')?.trim() || '';
  if (!IDEMPOTENCY_KEY_REGEX.test(idempotencyKey)) {
    throw new BadRequestError('Valid Idempotency-Key header (1-128 alphanumeric/._:- chars) is required');
  }
  const result = await reportsJobsService.enqueueGeneration(
    req.user!.userId,
    req.params.reportId,
    idempotencyKey,
    (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>
  );
  const statusCode = result.replayed && result.status === 'completed' ? 200 : 202;
  res.status(statusCode).json({
    success: true,
    data: result,
    message: result.replayed ? 'Existing generation job returned' : 'Report generation job queued',
  });
};

export const handleQStashWorker = async (req: Request, res: Response) => {
  const rawBody = typeof (req as any).rawBody === 'string' ? (req as any).rawBody : JSON.stringify(req.body ?? {});
  await verifyQStashSignature({
    signature: req.header('Upstash-Signature'),
    rawBody,
    url: buildQStashWorkerUrl(),
  });

  const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId : undefined;
  const result = await reportsJobsService.processWorkerJob({ jobId });
  res.status(200).json({ success: true, data: result });
};

export const handleReportRecoveryCron = async (req: Request, res: Response) => {
  const expectedSecret = env.cronSecret;
  if (!expectedSecret) {
    return res.status(401).json({ error: 'Cron secret not configured' });
  }
  const authHeader = String(req.headers.authorization || '');
  const expectedHeader = `Bearer ${expectedSecret}`;
  const a = Buffer.from(authHeader);
  const b = Buffer.from(expectedHeader);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const summary = await reportsJobsService.runRecoverySweeper();
  return res.status(200).json({ success: true, data: summary });
};

function parseOptionalIdempotencyKey(req: Request): string | undefined {
  const raw = req.header('Idempotency-Key');
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
    throw new BadRequestError('Valid Idempotency-Key header (1-128 alphanumeric/._:- chars) is required');
  }
  return trimmed;
}

export const submitReport = async (req: AuthRequest, res: Response) => {
  const idempotencyKey = parseOptionalIdempotencyKey(req);
  const result = await reportsService.submitReport(req.user!.userId, req.params.reportId, req.body, idempotencyKey);
  res.status(200).json({
    success: true,
    data: result.report,
    replayed: result.replayed,
    message: result.replayed ? 'Report submission replayed' : 'Report submitted for review',
  });
};

export const listReviewQueue = async (req: AuthRequest, res: Response) => {
  const { limit, offset } = parsePagination(req.query);
  const rows = await reportsService.listReviewQueue(req.user!.userId, {
    status: (req.query.status as any) || 'submitted',
    scope: req.query.scope as any,
    teamId: req.query.teamId as string | undefined,
    limit,
    offset,
  });
  res.json({ success: true, data: rows });
};

export const listReviews = async (req: AuthRequest, res: Response) => {
  const data = await reportsService.listReviewsForReport(req.user!.userId, req.params.reportId);
  res.json({ success: true, data });
};

export const reviewReport = async (req: AuthRequest, res: Response) => {
  const idempotencyKey = req.header('Idempotency-Key')?.trim() || '';
  if (!IDEMPOTENCY_KEY_REGEX.test(idempotencyKey)) {
    throw new BadRequestError('Valid Idempotency-Key header (1-128 alphanumeric/._:- chars) is required');
  }
  const result = await reportsService.reviewReport(req.user!.userId, req.params.reportId, idempotencyKey, req.body);
  res.status(200).json({
    success: true,
    data: { report: result.report, review: result.review },
    replayed: result.replayed,
    message: result.replayed ? 'Review decision replayed' : `Report marked as ${result.review.decision}`,
  });
};

export const reviseReport = async (req: AuthRequest, res: Response) => {
  const idempotencyKey = parseOptionalIdempotencyKey(req);
  const result = await reportsService.reviseReport(req.user!.userId, req.params.reportId, req.body, idempotencyKey);
  res.status(200).json({
    success: true,
    data: result.report,
    replayed: result.replayed,
    message: result.replayed ? 'Report revision replayed' : 'New report snapshot revision created',
  });
};
