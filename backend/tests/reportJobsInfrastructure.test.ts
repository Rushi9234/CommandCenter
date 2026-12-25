import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import { ConflictError } from '../src/common/errors';
import { env } from '../src/config/env';
import { resetAllRateLimitStores } from '../src/common/rateLimit/rateLimitProviderFactory';
import { Client } from '@upstash/qstash';
import { getQStashDispatcher, setQStashDispatcherForTesting } from '../src/modules/reports/reports.qstash';
import { ARTIFACT_MIME_TYPES, computeSha256, setArtifactStorageForTesting } from '../src/modules/reports/reports.storage';
import { reportsJobsRepository } from '../src/modules/reports/reports.jobs.repository';
import { reportsJobsService } from '../src/modules/reports/reports.jobs.service';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
  resetAllRateLimitStores();
  setQStashDispatcherForTesting({
    async publishJob({ deduplicationId }) {
      return { messageId: `msg-test-${deduplicationId}` };
    },
  });
  const memBlobs = new Map<string, Buffer>();
  setArtifactStorageForTesting({
    async uploadArtifact({ pathname, buffer, format }) {
      const key = `mem://${pathname}`;
      memBlobs.set(key, buffer);
      return { format, storageKey: key, sha256: computeSha256(buffer), sizeBytes: buffer.length, mimeType: ARTIFACT_MIME_TYPES[format] };
    },
    async downloadArtifact({ storageKey }) {
      const b = memBlobs.get(storageKey);
      if (!b) throw new Error('Not found');
      return b;
    },
    async deleteArtifacts(keys) {
      for (const k of keys) memBlobs.delete(k);
    },
  });
}, 120000);

afterAll(async () => {
  setArtifactStorageForTesting(null);
  setQStashDispatcherForTesting(null);
  await closeTestPool();
  await pgPool.end();
});

async function createTeamAndDraftReport(prefix: string) {
  const owner = await registerAndLogin(`${prefix}_owner`);
  const viewer = await registerAndLogin(`${prefix}_viewer`);
  const outsider = await registerAndLogin(`${prefix}_outsider`);

  const teamRes = await request(app)
    .post('/api/teams')
    .set(authHeader(owner.token))
    .send({ teamName: `${prefix} Team`, teamType: 'team' })
    .expect(201);
  const teamId = teamRes.body.data.team_id;

  await request(app)
    .post(`/api/teams/${teamId}/members`)
    .set(authHeader(owner.token))
    .send({ userId: viewer.userId, role: 'viewer' })
    .expect(200);

  const repRes = await request(app)
    .post('/api/reports')
    .set(authHeader(owner.token))
    .send({
      scopeType: 'team',
      teamId,
      title: `${prefix} Report`,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-15',
    })
    .expect(201);

  return { owner, viewer, outsider, teamId, reportId: repRes.body.data.report_id as string };
}

describe('Report Intelligence — Phase 2A Reliable Job Infrastructure', () => {
  it('enforces RBAC, Idempotency-Key validation, replay, and report state conflicts on POST /generate', async () => {
    const { owner, viewer, outsider, reportId } = await createTeamAndDraftReport('p2a_api');

    // Missing / invalid Idempotency-Key -> 400
    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .expect(400);

    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'bad key with spaces!')
      .expect(400);

    // Outsider & viewer -> 403
    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(outsider.token))
      .set('Idempotency-Key', 'key-outsider-1')
      .expect(403);

    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(viewer.token))
      .set('Idempotency-Key', 'key-viewer-1')
      .expect(403);

    // First valid generate -> 202 Accepted + queued + outbox dispatched
    const gen1 = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'idem-key-1')
      .expect(202);
    expect(gen1.body.data.status).toBe('queued');
    expect(gen1.body.data.replayed).toBe(false);
    expect(gen1.body.data.dispatched).toBe(true);

    // Duplicate request with same Idempotency-Key -> 202 replayed, same job_id, 1 row in DB
    const gen2 = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'idem-key-1')
      .expect(202);
    expect(gen2.body.data.replayed).toBe(true);
    expect(gen2.body.data.job_id).toBe(gen1.body.data.job_id);

    const jobsCount = await testPool.query('SELECT COUNT(*)::int AS cnt FROM report_generation_jobs WHERE report_id = $1', [reportId]);
    expect(jobsCount.rows[0].cnt).toBe(1);

    // Different Idempotency-Key while active -> 409 Conflict
    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'idem-key-2')
      .expect(409);

    // Status endpoint exposes full job progress
    const statusRes = await request(app)
      .get(`/api/reports/${reportId}/status`)
      .set(authHeader(owner.token))
      .expect(200);
    expect(statusRes.body.data.job_id).toBe(gen1.body.data.job_id);
    expect(statusRes.body.data.job_status).toBe('queued');
    expect(statusRes.body.data.report_status).toBe('queued');
  });

  it('handles QStash publish failure via transactional outbox and reconciles via Cron recovery', async () => {
    const { owner, reportId } = await createTeamAndDraftReport('p2a_outbox');
    const origCron = env.cronSecret;
    env.cronSecret = 'test-cron-secret-value';

    try {
      setQStashDispatcherForTesting({
        async publishJob() {
          throw new Error('QStash 503 Service Unavailable');
        },
      });

      const genRes = await request(app)
        .post(`/api/reports/${reportId}/generate`)
        .set(authHeader(owner.token))
        .set('Idempotency-Key', 'outbox-fail-1')
        .expect(202);
      expect(genRes.body.data.dispatched).toBe(false);

      const outboxBefore = await testPool.query('SELECT status, dispatch_attempts, last_error FROM report_job_outbox WHERE report_id = $1', [reportId]);
      expect(outboxBefore.rows[0].status).toBe('pending');
      expect(outboxBefore.rows[0].dispatch_attempts).toBe(1);
      expect(outboxBefore.rows[0].last_error).toContain('503');

      // Make outbox row immediately eligible for recovery
      await testPool.query('UPDATE report_job_outbox SET next_attempt_at = NOW() - INTERVAL \'1 second\' WHERE report_id = $1', [reportId]);

      // Unauthorized cron -> 401
      await request(app).post('/api/internal/cron/report-recovery').expect(401);
      await request(app)
        .post('/api/internal/cron/report-recovery')
        .set('Authorization', 'Bearer wrong-secret')
        .expect(401);

      // Restore healthy QStash dispatcher and run authorized cron recovery
      setQStashDispatcherForTesting({
        async publishJob({ deduplicationId }) {
          return { messageId: `reconciled-${deduplicationId}` };
        },
      });

      const cronRes = await request(app)
        .post('/api/internal/cron/report-recovery')
        .set('Authorization', 'Bearer test-cron-secret-value')
        .expect(200);
      expect(cronRes.body.data.dispatchedOutbox).toBe(1);

      const outboxAfter = await testPool.query('SELECT status, qstash_message_id FROM report_job_outbox WHERE report_id = $1', [reportId]);
      expect(outboxAfter.rows[0].status).toBe('dispatched');
      expect(outboxAfter.rows[0].qstash_message_id).toContain('reconciled-');
    } finally {
      env.cronSecret = origCron;
    }
  });

  it('prevents duplicate execution under concurrent worker claims and duplicate deliveries', async () => {
    const { owner, reportId } = await createTeamAndDraftReport('p2a_concurrent');
    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'concurrent-1')
      .expect(202);
    const jobId = genRes.body.data.job_id;

    // Two concurrent workers attempt to claim & process the same job
    const [r1, r2] = await Promise.all([
      reportsJobsService.processWorkerJob({ jobId, workerId: 'worker-a' }),
      reportsJobsService.processWorkerJob({ jobId, workerId: 'worker-b' }),
    ]);

    const processedCount = [r1, r2].filter((r) => r.processed).length;
    const skippedCount = [r1, r2].filter((r) => r.skipped).length;
    expect(processedCount).toBe(1);
    expect(skippedCount).toBe(1);

    // Duplicate delivery after completion is also safely skipped
    const dup = await reportsJobsService.processWorkerJob({ jobId, workerId: 'worker-c' });
    expect(dup.processed).toBe(false);
    expect(dup.skipped).toBe(true);
  });

  it('enforces 90s lease renewal, crash recovery, and stale-worker fencing', async () => {
    const { owner, reportId } = await createTeamAndDraftReport('p2a_lease');
    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'lease-1')
      .expect(202);
    const jobId = genRes.body.data.job_id;

    // Worker 1 claims and renews lease
    const claimed1 = await reportsJobsRepository.claimNextJob({ jobId, workerId: 'worker-1' });
    expect(claimed1?.status).toBe('claimed');
    const renewed1 = await reportsJobsRepository.renewJobLease(jobId, 'worker-1');
    expect(renewed1).not.toBeNull();

    // Simulate Worker 1 crash -> lease expires
    await testPool.query(
      "UPDATE report_generation_jobs SET lease_expires_at = NOW() - INTERVAL '5 seconds' WHERE job_id = $1",
      [jobId]
    );

    // Recovery sweeper requeues expired job
    const rec = await reportsJobsRepository.recoverExpiredLeases(10);
    expect(rec.requeued).toBe(1);

    // Worker 2 claims the recovered job
    const claimed2 = await reportsJobsRepository.claimNextJob({ jobId, workerId: 'worker-2' });
    expect(claimed2?.worker_id).toBe('worker-2');
    expect(claimed2?.attempts).toBe(2);

    // Stale Worker 1 attempts lease renewal, completion, and failure -> all fenced!
    expect(await reportsJobsRepository.renewJobLease(jobId, 'worker-1')).toBeNull();
    await expect(reportsJobsRepository.completeJobFenced(jobId, 'worker-1')).rejects.toThrow(ConflictError);
    await expect(reportsJobsRepository.failJobFenced(jobId, 'worker-1', 'late error')).rejects.toThrow(ConflictError);

    // Worker 2 completes cleanly
    const completed = await reportsJobsRepository.completeJobFenced(jobId, 'worker-2');
    expect(completed.status).toBe('completed');

    const repRow = await testPool.query('SELECT status FROM reports WHERE report_id = $1', [reportId]);
    expect(repRow.rows[0].status).toBe('ready');
  });

  it('transitions to dead_letter on max attempts and rejects reusing failed Idempotency-Key', async () => {
    const { owner, reportId } = await createTeamAndDraftReport('p2a_dead');
    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'fail-key-1')
      .expect(202);
    const jobId = genRes.body.data.job_id;

    // Exhaust 3 attempts
    await testPool.query('UPDATE report_generation_jobs SET attempts = 2 WHERE job_id = $1', [jobId]);
    const claimed = await reportsJobsRepository.claimNextJob({ jobId, workerId: 'worker-final' });
    expect(claimed?.attempts).toBe(3);

    const dead = await reportsJobsRepository.failJobFenced(jobId, 'worker-final', 'Terminal failure');
    expect(dead.status).toBe('dead_letter');

    const repRow = await testPool.query('SELECT status FROM reports WHERE report_id = $1', [reportId]);
    expect(repRow.rows[0].status).toBe('failed');

    // Reusing failed Idempotency-Key -> 409 Conflict
    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'fail-key-1')
      .expect(409);

    // Supplying a NEW Idempotency-Key -> 202 Accepted
    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'retry-key-2')
      .expect(202);
  });

  it('rejects unauthorized QStash worker requests and invalid signatures', async () => {
    const origCur = env.qstashCurrentSigningKey;
    const origNext = env.qstashNextSigningKey;
    env.qstashCurrentSigningKey = 'test_cur_signing_key';
    env.qstashNextSigningKey = 'test_next_signing_key';

    try {
      // Missing signature -> 401
      await request(app)
        .post('/api/internal/jobs/report-worker')
        .send({ jobId: '00000000-0000-0000-0000-000000000000' })
        .expect(401);

      // Invalid signature -> 401
      await request(app)
        .post('/api/internal/jobs/report-worker')
        .set('Upstash-Signature', 'invalid.jwt.signature')
        .send({ jobId: '00000000-0000-0000-0000-000000000000' })
        .expect(401);
    } finally {
      env.qstashCurrentSigningKey = origCur;
      env.qstashNextSigningKey = origNext;
    }
  });

  it('rejects duplicate Idempotency-Key with different payload (409) and handles overlapping recovery safely', async () => {
    const { owner, reportId } = await createTeamAndDraftReport('p2a_idem_overlap');

    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'payload-check-1')
      .send({ note: 'first' })
      .expect(202);

    // Same Idempotency-Key with different payload -> 409 Conflict
    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'payload-check-1')
      .send({ note: 'second' })
      .expect(409);

    // Expire a claimed job and run two overlapping recovery sweepers concurrently
    const jobRow = await testPool.query('SELECT job_id FROM report_generation_jobs WHERE report_id = $1', [reportId]);
    const jobId = jobRow.rows[0].job_id;
    await reportsJobsRepository.claimNextJob({ jobId, workerId: 'crash-worker' });
    await testPool.query("UPDATE report_generation_jobs SET lease_expires_at = NOW() - INTERVAL '5 seconds' WHERE job_id = $1", [jobId]);

    let publishCount = 0;
    setQStashDispatcherForTesting({
      async publishJob({ deduplicationId }) {
        publishCount++;
        return { messageId: `overlap-${deduplicationId}` };
      },
    });

    const [s1, s2] = await Promise.all([
      reportsJobsService.runRecoverySweeper(),
      reportsJobsService.runRecoverySweeper(),
    ]);

    expect(s1.requeuedLeases + s2.requeuedLeases).toBe(1);
    expect(publishCount).toBe(1);
  });

  it('enforces per-user rate limiting on POST /api/reports/:reportId/generate before job creation or QStash publish', async () => {
    const { owner, reportId } = await createTeamAndDraftReport('p2a_ratelimit');
    const origDisable = process.env.DISABLE_RATE_LIMIT_FOR_TESTS;
    process.env.DISABLE_RATE_LIMIT_FOR_TESTS = 'false';

    let publishCount = 0;
    setQStashDispatcherForTesting({
      async publishJob({ deduplicationId }) {
        publishCount++;
        return { messageId: `rl-${deduplicationId}` };
      },
    });

    try {
      // First 20 requests are allowed (replaying same key keeps 1 job, still hits limiter)
      for (let i = 0; i < 20; i++) {
        await request(app)
          .post(`/api/reports/${reportId}/generate`)
          .set(authHeader(owner.token))
          .set('Idempotency-Key', 'rl-key-1')
          .expect(202);
      }
      expect(publishCount).toBe(1);

      // 21st request with a new key is blocked with 429 BEFORE creating a job or publishing
      const blockedRes = await request(app)
        .post(`/api/reports/${reportId}/generate`)
        .set(authHeader(owner.token))
        .set('Idempotency-Key', 'rl-key-blocked')
        .expect(429);
      expect(blockedRes.body.error).toContain('Too many attempts');
      expect(publishCount).toBe(1);
    } finally {
      process.env.DISABLE_RATE_LIMIT_FOR_TESTS = origDisable;
    }
  });

  it('defaultQStashDispatcher attaches x-vercel-protection-bypass header only when VERCEL_AUTOMATION_BYPASS_SECRET is configured', async () => {
    const origToken = env.qstashToken;
    const origBypass = env.vercelAutomationBypassSecret;
    const origBackendUrl = env.backendPublicUrl;
    setQStashDispatcherForTesting(null);

    const publishSpy = jest.spyOn(Client.prototype, 'publishJSON').mockResolvedValue({ messageId: 'msg-bypass-1' } as any);
    try {
      env.qstashToken = 'qstash_test_token';
      env.backendPublicUrl = 'https://preview-backend.example.com';

      // Case 1: secret configured
      env.vercelAutomationBypassSecret = 'bypass_secret_123';
      await getQStashDispatcher().publishJob({
        destinationPath: '/api/internal/jobs/report-worker',
        payload: { jobId: 'job-1' },
        deduplicationId: 'dedup-1',
      });
      expect(publishSpy).toHaveBeenLastCalledWith({
        url: 'https://preview-backend.example.com/api/internal/jobs/report-worker',
        body: { jobId: 'job-1' },
        deduplicationId: 'dedup-1',
        retries: 3,
        headers: { 'x-vercel-protection-bypass': 'bypass_secret_123' },
      });

      // Case 2: secret absent
      env.vercelAutomationBypassSecret = '';
      await getQStashDispatcher().publishJob({
        destinationPath: '/api/internal/jobs/report-worker',
        payload: { jobId: 'job-2' },
        deduplicationId: 'dedup-2',
      });
      const secondCallArg = publishSpy.mock.calls[1][0] as any;
      expect(secondCallArg).toEqual({
        url: 'https://preview-backend.example.com/api/internal/jobs/report-worker',
        body: { jobId: 'job-2' },
        deduplicationId: 'dedup-2',
        retries: 3,
      });
      expect(secondCallArg.headers).toBeUndefined();
    } finally {
      publishSpy.mockRestore();
      setQStashDispatcherForTesting(null);
      env.qstashToken = origToken;
      env.vercelAutomationBypassSecret = origBypass;
      env.backendPublicUrl = origBackendUrl;
    }
  });
});
