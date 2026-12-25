import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import { BadRequestError, ConflictError } from '../src/common/errors';
import { resetAllRateLimitStores } from '../src/common/rateLimit/rateLimitProviderFactory';
import { setQStashDispatcherForTesting } from '../src/modules/reports/reports.qstash';
import { ARTIFACT_MIME_TYPES, computeSha256, setArtifactStorageForTesting } from '../src/modules/reports/reports.storage';
import { reportsJobsRepository } from '../src/modules/reports/reports.jobs.repository';
import { reportsJobsService } from '../src/modules/reports/reports.jobs.service';
import { buildHorizontalBarChart, escapeSvgText, validateChartDimensions } from '../src/modules/reports/reports.charts';
import {
  computeDeterministicSnapshotMetrics,
  sanitizeGoalProgress,
  toCalendarDateString,
  validateClaimsAgainstSnapshot,
} from '../src/modules/reports/reports.pipeline';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
  resetAllRateLimitStores();
  setQStashDispatcherForTesting({
    async publishJob({ deduplicationId }) {
      return { messageId: `msg-2b1-${deduplicationId}` };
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

describe('Report Intelligence — Phase 2B.1 Deterministic Generation Pipeline', () => {
  it('generates accurate metrics, all 9 sections, verified claims, Sharp PNG charts, and preserves saved snapshot over live DB changes', async () => {
    const owner = await registerAndLogin('p2b1_owner');
    const member = await registerAndLogin('p2b1_member');
    const viewer = await registerAndLogin('p2b1_viewer');
    const outsider = await registerAndLogin('p2b1_outsider');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Phase 2B.1 Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(owner.token))
      .send({ userId: member.userId, role: 'member' })
      .expect(200);
    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(owner.token))
      .send({ userId: viewer.userId, role: 'viewer' })
      .expect(200);

    const projRes = await testPool.query(
      `INSERT INTO projects (project_name, team_id, created_by) VALUES ('2B1 Project', $1, $2) RETURNING project_id`,
      [teamId, owner.userId]
    );
    const projectId = projRes.rows[0].project_id;

    await testPool.query(
      `INSERT INTO tasks (project_id, title, status, owner, created_by, created_at, completed_at) VALUES
       ($1, 'Task <script>1</script>', 'done', $2, $2, '2026-12-02', '2026-12-04'),
       ($1, 'Task 2', 'done', $3, $2, '2026-12-03', '2026-12-06'),
       ($1, 'Task 3', 'todo', $3, $2, '2026-12-04', NULL)`,
      [projectId, owner.userId, member.userId]
    );

    await testPool.query(
      `INSERT INTO goals (title, status, progress, created_by, team_id, created_at) VALUES
       ('Goal Alpha', 'in_progress', 80, $2, $1, '2026-12-01'),
       ('Goal Beta', 'completed', 100, $2, $1, '2026-12-02')`,
      [teamId, owner.userId]
    );

    await testPool.query(
      `INSERT INTO blockers (team_id, title, status, urgency, created_by, created_at) VALUES
       ($1, 'DB Connection Blocker', 'open', 'critical', $2, '2026-12-05'),
       ($1, 'CSS Glitch', 'resolved', 'low', $2, '2026-12-03')`,
      [teamId, owner.userId]
    );

    await testPool.query(
      `INSERT INTO daily_work_submissions (user_id, team_id, work_date, confirmed_summary) VALUES
       ($1, $2, '2026-12-05', 'Implemented deterministic pipeline.')`,
      [member.userId, teamId]
    );

    // Create report snapshot v1
    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'Phase 2B.1 Full Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    // Attach unverified user upload
    await request(app)
      .patch(`/api/reports/${reportId}/inputs`)
      .set(authHeader(owner.token))
      .send({
        userAttachments: [{ label: 'Demo Screenshot', url: 'https://example.com/demo.png', sourceType: 'screenshot' }],
      })
      .expect(200);

    // Mutate live DB AFTER snapshot creation -> worker must NOT pick up this live task!
    await testPool.query(
      `INSERT INTO tasks (project_id, title, status, owner, created_by, created_at) VALUES
       ($1, 'Live Post-Snapshot Task', 'done', $2, $2, '2026-12-07')`,
      [projectId, owner.userId]
    );

    // Enqueue and process job
    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'p2b1-full-1')
      .expect(202);
    const jobId = genRes.body.data.job_id;

    const workerRes = await reportsJobsService.processWorkerJob({ jobId, workerId: 'worker-2b1' });
    expect(workerRes.processed).toBe(true);
    expect((workerRes as any).chart_count).toBe(4);

    // Outsider cannot read generated report -> 403; viewer cannot generate -> 403
    await request(app).get(`/api/reports/${reportId}`).set(authHeader(outsider.token)).expect(403);
    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(viewer.token))
      .set('Idempotency-Key', 'viewer-denied')
      .expect(403);

    // Verify persisted snapshot & canonical_document
    const detail = await request(app).get(`/api/reports/${reportId}`).set(authHeader(owner.token)).expect(200);
    expect(detail.body.data.report.status).toBe('ready');

    const metrics = detail.body.data.snapshot.metrics_json;
    expect(metrics.tasksTotal).toBe(3); // NOT 4 (live post-snapshot task excluded)
    expect(metrics.tasksCompleted).toBe(2);
    expect(metrics.tasksCompletionPct).toBe(67);
    expect(metrics.goalsTotal).toBe(2);
    expect(metrics.goalsAvgProgress).toBe(90);
    expect(metrics.openBlockersCount).toBe(1);
    expect(metrics.criticalBlockersCount).toBe(1);

    const doc = detail.body.data.snapshot.canonical_document;
    expect(doc.sections.map((s: any) => s.sectionKey)).toEqual([
      'executive_summary',
      'project_team_overview',
      'objectives_goals',
      'work_completed',
      'progress_contribution_metrics',
      'blockers_challenges',
      'timeline_milestones',
      'missing_info_limitations',
      'conclusion',
    ]);
    // Verified claims & unverified user_uploaded preservation
    expect(doc.sections[0].claims[0].verified).toBe(true);
    const userEv = detail.body.data.evidence.find((e: any) => e.evidence_origin === 'user_uploaded');
    expect(userEv.verified).toBe(false);
    expect(JSON.stringify(doc)).toContain('user-uploaded attachment(s) remain unverified');
    expect(JSON.stringify(doc)).not.toContain('Live Post-Snapshot Task');
  });

  it('handles empty snapshots without fabricating metrics or charts', async () => {
    const owner = await registerAndLogin('p2b1_empty_owner');
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Empty Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'Empty Snapshot Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'empty-1')
      .expect(202);

    const workerRes = await reportsJobsService.processWorkerJob({ jobId: genRes.body.data.job_id, workerId: 'w-empty' });
    expect((workerRes as any).chart_count).toBe(0);

    const detail = await request(app).get(`/api/reports/${reportId}`).set(authHeader(owner.token)).expect(200);
    const doc = detail.body.data.snapshot.canonical_document;
    expect(doc.sections[0].blocks[0].text).toContain('Unavailable');
    expect(doc.sections[8].blocks[0].text).toContain('Unavailable');
    expect(detail.body.data.snapshot.metrics_json.tasksTotal).toBe(0);
  });

  it('marks unsupported claims verified=false and enforces SVG escaping & chart dimension validation', async () => {
    // Unsupported claim tests
    const validated = validateClaimsAgainstSnapshot({
      evidence: [
        {
          evidence_id: 'ev-unverified',
          report_id: 'r1',
          snapshot_version: 1,
          evidence_origin: 'user_uploaded',
          source_type: 'screenshot',
          source_id: 'https://example.com/a.png',
          snapshot_payload: {},
          verified: false,
          created_at: new Date().toISOString(),
        },
      ],
      metrics: {
        tasksTotal: 5,
        tasksCompleted: 2,
        tasksPending: 3,
        tasksExcluded: 0,
        tasksCompletionPct: 40,
        goalsTotal: 0,
        goalsCompleted: 0,
        goalsAvgProgress: 0,
        openBlockersCount: 0,
        criticalBlockersCount: 0,
        blockersTotal: 0,
        resolvedBlockersCount: 0,
        submissionsCount: 0,
        privateLogsCount: 0,
        unverifiedAttachmentsCount: 1,
        blockerByUrgency: { critical: 0, high: 0, medium: 0, low: 0, other: 0 },
        contributions: [],
        timelineByDate: [],
      },
      claims: [
        {
          claimId: 'c-missing-ev',
          text: 'Nonexistent evidence',
          evidenceIds: ['does-not-exist'],
          verified: true,
        },
        {
          claimId: 'c-unverified-ev',
          text: 'Unverified upload',
          evidenceIds: ['ev-unverified'],
          verified: true,
        },
        {
          claimId: 'c-wrong-metric',
          text: 'Wrong metric value',
          evidenceIds: [],
          assertedMetrics: [{ metricKey: 'tasksCompleted', value: 999 }],
          verified: true,
        },
      ],
    });
    expect(validated.every((c) => c.verified === false)).toBe(true);

    // SVG escaping & dimension validation
    expect(escapeSvgText('<script>alert("xss")</script> & \'test\'')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;'
    );
    expect(() => validateChartDimensions(50, 300)).toThrow(BadRequestError);
    expect(() => validateChartDimensions(600, Number.NaN)).toThrow(BadRequestError);

    const chart = await buildHorizontalBarChart({
      chartType: 'task_completion',
      title: 'XSS <script>alert(1)</script>',
      bars: [{ label: '<img onerror=alert(1)>', value: 3, color: '#16a34a' }],
    });
    expect(chart.svg).not.toContain('<script>');
    expect(chart.pngBytes).toBeGreaterThan(0);
    expect(chart.pngBuffer[0]).toBe(0x89);
  });

  it('prevents stale snapshot-version overwrite, duplicate worker execution, stale worker fencing, and marks failed jobs safely', async () => {
    const owner = await registerAndLogin('p2b1_fence_owner');
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Fence Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'Fence Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'fence-1')
      .expect(202);
    const jobId = genRes.body.data.job_id;

    // Simulate snapshot version advancing to v2 while v1 job tries to complete
    await testPool.query('UPDATE reports SET current_snapshot_version = 2 WHERE report_id = $1', [reportId]);
    await expect(reportsJobsService.processWorkerJob({ jobId, workerId: 'stale-ver-worker' })).rejects.toThrow(ConflictError);

    // Report must NOT be falsely marked ready
    const repAfterFail = await testPool.query('SELECT status FROM reports WHERE report_id = $1', [reportId]);
    expect(repAfterFail.rows[0].status).not.toBe('ready');

    // Reset to v1 queued and test duplicate concurrent worker delivery
    await testPool.query("UPDATE reports SET current_snapshot_version = 1, status = 'queued' WHERE report_id = $1", [reportId]);
    await testPool.query("UPDATE report_generation_jobs SET status = 'queued', worker_id = NULL, lease_expires_at = NULL, next_run_at = NOW() WHERE job_id = $1", [jobId]);

    const [w1, w2] = await Promise.all([
      reportsJobsService.processWorkerJob({ jobId, workerId: 'w-dup-1' }),
      reportsJobsService.processWorkerJob({ jobId, workerId: 'w-dup-2' }),
    ]);
    expect([w1, w2].filter((r) => r.processed)).toHaveLength(1);
    expect([w1, w2].filter((r) => r.skipped)).toHaveLength(1);
  });

  it('M-1/M-2/M-3/M-4: handles task status exclusion, NaN goal progress, deduplicated contributors, and inclusive DATE boundaries across UTC & Asia/Kolkata', async () => {
    // M-4: Verify toCalendarDateString preserves exact calendar date for local Date objects and ISO strings
    expect(toCalendarDateString(new Date(2026, 11, 15, 0, 0, 0))).toBe('2026-12-15');
    expect(toCalendarDateString('2026-12-15T18:30:00.000Z')).toBe('2026-12-15');
    expect(toCalendarDateString('not-a-date')).toBeNull();

    // M-2: Verify sanitizeGoalProgress handles null, malformed, Infinity, negative, and >100 values
    expect(sanitizeGoalProgress(null)).toBe(0);
    expect(sanitizeGoalProgress(undefined)).toBe(0);
    expect(sanitizeGoalProgress('abc')).toBe(0);
    expect(sanitizeGoalProgress(Number.NaN)).toBe(0);
    expect(sanitizeGoalProgress(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeGoalProgress(-15)).toBe(0);
    expect(sanitizeGoalProgress(145)).toBe(100);
    expect(sanitizeGoalProgress(72.6)).toBe(73);

    const owner = await registerAndLogin('p2b1_hard_owner');
    const contrib = await registerAndLogin('p2b1_hard_contrib');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Hardening Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(owner.token))
      .send({ userId: contrib.userId, role: 'member' })
      .expect(200);

    const projRes = await testPool.query(
      `INSERT INTO projects (project_name, team_id, created_by) VALUES ('Hardening Project', $1, $2) RETURNING project_id`,
      [teamId, owner.userId]
    );
    const projectId = projRes.rows[0].project_id;

    // M-1: 1 done, 1 in_progress, 1 cancelled, 1 archived
    const taskRes = await testPool.query(
      `INSERT INTO tasks (project_id, title, status, owner, created_by, created_at, completed_at) VALUES
       ($1, 'Done Task', 'done', $2, $2, '2026-12-02', '2026-12-10'),
       ($1, 'Pending Task', 'in_progress', $3, $2, '2026-12-03', NULL),
       ($1, 'Cancelled Task', 'cancelled', $2, $2, '2026-12-04', NULL),
       ($1, 'Archived Task', 'archived', $3, $2, '2026-12-05', NULL)
       RETURNING task_id, title`,
      [projectId, owner.userId, contrib.userId]
    );
    const doneTaskId = taskRes.rows.find((r: any) => r.title === 'Done Task').task_id;

    // M-3: Add BOTH owner (duplicate of task.owner!) and contrib to task_contributors on Done Task
    await testPool.query(
      `INSERT INTO task_contributors (task_id, user_id) VALUES ($1, $2), ($1, $3)`,
      [doneTaskId, owner.userId, contrib.userId]
    );

    // M-4: Submission on exact inclusive periodEnd ('2026-12-15')
    await testPool.query(
      `INSERT INTO daily_work_submissions (user_id, team_id, work_date, confirmed_summary) VALUES
       ($1, $2, '2026-12-15', 'Period-end boundary submission.')`,
      [contrib.userId, teamId]
    );

    // M-2: Goal with malformed / null progress in snapshot
    await testPool.query(
      `INSERT INTO goals (title, status, progress, created_by, team_id, created_at) VALUES
       ('Null Progress Goal', 'in_progress', NULL, $2, $1, '2026-12-02'),
       ('Over Progress Goal', 'completed', 150, $2, $1, '2026-12-03')`,
      [teamId, owner.userId]
    );

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'Hardening Verification Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'hardening-1')
      .expect(202);

    await reportsJobsService.processWorkerJob({ jobId: genRes.body.data.job_id, workerId: 'w-hardening' });

    const detail = await request(app).get(`/api/reports/${reportId}`).set(authHeader(owner.token)).expect(200);
    const report = detail.body.data.report;
    const snapshot = detail.body.data.snapshot;
    const evidence = detail.body.data.evidence;

    // M-1 assertions: cancelled & archived excluded from active tasksTotal/tasksPending
    expect(snapshot.metrics_json.tasksTotal).toBe(2);
    expect(snapshot.metrics_json.tasksCompleted).toBe(1);
    expect(snapshot.metrics_json.tasksCompletionPct).toBe(50);

    // M-2 assertions: NULL -> 0, 150 -> 100 => avg = 50; no NaN/Infinity in JSON
    expect(snapshot.metrics_json.goalsAvgProgress).toBe(50);
    const jsonStr = JSON.stringify(snapshot.canonical_document);
    expect(jsonStr).not.toContain('NaN');
    expect(jsonStr).not.toContain('Infinity');

    // M-3 & M-4 assertions via deterministic metrics calculation
    const detMetrics = computeDeterministicSnapshotMetrics({ report, snapshot, evidence });
    expect(detMetrics.tasksExcluded).toBe(2);

    const ownerContrib = detMetrics.contributions.find((c) => c.userId === owner.userId)!;
    const memberContrib = detMetrics.contributions.find((c) => c.userId === contrib.userId)!;
    // Owner was both owner and in task_contributors on Done Task -> counted ONCE!
    expect(ownerContrib.tasksAssigned).toBe(1);
    expect(ownerContrib.tasksCompleted).toBe(1);
    expect(ownerContrib.submissionsCount).toBe(0);
    // Contributor was on Done Task (1) + Pending Task (1) = 2 assigned, 1 completed, 1 submission
    expect(memberContrib.tasksAssigned).toBe(2);
    expect(memberContrib.tasksCompleted).toBe(1);
    expect(memberContrib.submissionsCount).toBe(1);

    // M-4 inclusive periodEnd retention
    expect(detMetrics.timelineByDate.some((d) => d.date === '2026-12-15')).toBe(true);
  });
});
