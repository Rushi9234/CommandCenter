import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import { resetAllRateLimitStores } from '../src/common/rateLimit/rateLimitProviderFactory';
import { setQStashDispatcherForTesting } from '../src/modules/reports/reports.qstash';
import { setArtifactStorageForTesting } from '../src/modules/reports/reports.storage';
import { reportsJobsService } from '../src/modules/reports/reports.jobs.service';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
  resetAllRateLimitStores();
  setArtifactStorageForTesting(null);
  setQStashDispatcherForTesting({
    async publishJob({ deduplicationId }) {
      return { messageId: `msg-3b-${deduplicationId}` };
    },
  });
}, 120000);

afterAll(async () => {
  setArtifactStorageForTesting(null);
  setQStashDispatcherForTesting(null);
  await closeTestPool();
  await pgPool.end();
});

async function createReadyReport(params: {
  creatorToken: string;
  teamId: string;
  scopeType: 'individual' | 'team' | 'classroom';
  subjectUserId?: string;
  title?: string;
}) {
  const createRes = await request(app)
    .post('/api/reports')
    .set(authHeader(params.creatorToken))
    .send({
      scopeType: params.scopeType,
      teamId: params.teamId,
      subjectUserId: params.subjectUserId,
      title: params.title || `Phase 3B ${params.scopeType} Report`,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-07',
    })
    .expect(201);

  const reportId = createRes.body.data.report_id as string;

  const genRes = await request(app)
    .post(`/api/reports/${reportId}/generate`)
    .set(authHeader(params.creatorToken))
    .set('Idempotency-Key', `gen-v1-${reportId}`)
    .expect(202);

  await reportsJobsService.processWorkerJob({
    jobId: genRes.body.data.job_id,
    workerId: `w-3b-${reportId}`,
  });

  return reportId;
}

describe('Report Intelligence — Phase 3B.2 Teacher Review, Approval & Revision', () => {
  it('enforces RBAC across individual, team, and classroom scopes, including removed-member revocation', async () => {
    const teacher = await registerAndLogin('p3b_teacher');
    const coAdmin = await registerAndLogin('p3b_coadmin');
    const student = await registerAndLogin('p3b_student');
    const peer = await registerAndLogin('p3b_peer');
    const viewer = await registerAndLogin('p3b_viewer');
    const outsider = await registerAndLogin('p3b_outsider');

    // Classroom + sub-team setup
    const classRes = await request(app)
      .post('/api/teams')
      .set(authHeader(teacher.token))
      .send({ teamName: 'CS 2026 Classroom', teamType: 'classroom' })
      .expect(201);
    const classId = classRes.body.data.team_id as string;

    await request(app)
      .post(`/api/teams/${classId}/members`)
      .set(authHeader(teacher.token))
      .send({ userId: coAdmin.userId, role: 'admin' })
      .expect(200);

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(teacher.token))
      .send({ teamName: 'Alpha Subteam', teamType: 'team', parentTeamId: classId })
      .expect(201);
    const teamId = teamRes.body.data.team_id as string;

    for (const [uid, role] of [
      [student.userId, 'member'],
      [peer.userId, 'member'],
      [viewer.userId, 'viewer'],
    ] as const) {
      await request(app)
        .post(`/api/teams/${teamId}/members`)
        .set(authHeader(teacher.token))
        .send({ userId: uid, role })
        .expect(200);
    }

    const indivId = await createReadyReport({
      creatorToken: student.token,
      teamId,
      scopeType: 'individual',
      subjectUserId: student.userId,
    });
    const teamReportId = await createReadyReport({
      creatorToken: student.token,
      teamId,
      scopeType: 'team',
    });
    const classReportId = await createReadyReport({
      creatorToken: teacher.token,
      teamId: classId,
      scopeType: 'classroom',
    });

    // Viewer & outsider cannot submit
    await request(app)
      .post(`/api/reports/${teamReportId}/submit`)
      .set(authHeader(viewer.token))
      .send({})
      .expect(403);
    await request(app)
      .post(`/api/reports/${teamReportId}/submit`)
      .set(authHeader(outsider.token))
      .send({})
      .expect(403);

    // Student submits individual & team reports; teacher submits classroom report
    await request(app)
      .post(`/api/reports/${indivId}/submit`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'sub-indiv-1')
      .send({ note: 'Ready for grading' })
      .expect(200);

    await request(app)
      .post(`/api/reports/${teamReportId}/submit`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'sub-team-1')
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/reports/${classReportId}/submit`)
      .set(authHeader(teacher.token))
      .set('Idempotency-Key', 'sub-class-1')
      .send({})
      .expect(200);

    // Peer student cannot view another student's individual report or review anything
    await request(app)
      .get(`/api/reports/${indivId}/reviews`)
      .set(authHeader(peer.token))
      .expect(403);

    await request(app)
      .post(`/api/reports/${teamReportId}/review`)
      .set(authHeader(peer.token))
      .set('Idempotency-Key', 'peer-rev-1')
      .send({ decision: 'approved' })
      .expect(403);

    // Student's review queue is empty
    const studentQueue = await request(app)
      .get('/api/reports/review-queue')
      .set(authHeader(student.token))
      .expect(200);
    expect(studentQueue.body.data).toHaveLength(0);

    // Teacher sees indiv + team reports in queue, but NOT their own classroom report
    const teacherQueue = await request(app)
      .get('/api/reports/review-queue')
      .set(authHeader(teacher.token))
      .expect(200);
    const teacherQueueIds = teacherQueue.body.data.map((r: any) => r.report_id).sort();
    expect(teacherQueueIds).toEqual([indivId, teamReportId].sort());

    // Co-admin sees all 3 submitted reports in queue
    const coAdminQueue = await request(app)
      .get('/api/reports/review-queue')
      .set(authHeader(coAdmin.token))
      .expect(200);
    expect(coAdminQueue.body.data).toHaveLength(3);

    // Co-admin approves classroom report
    const classApprove = await request(app)
      .post(`/api/reports/${classReportId}/review`)
      .set(authHeader(coAdmin.token))
      .set('Idempotency-Key', 'coadmin-approve-class')
      .send({ decision: 'approved', comments: 'Verified classroom summary' })
      .expect(200);
    expect(classApprove.body.data.report.status).toBe('approved');

    // Remove coAdmin from classroom -> immediate loss of access to reviews & queue
    await testPool.query('DELETE FROM team_members WHERE team_id = $1 AND user_id = $2', [classId, coAdmin.userId]);
    await request(app)
      .get(`/api/reports/${classReportId}/reviews`)
      .set(authHeader(coAdmin.token))
      .expect(403);
    const removedQueue = await request(app)
      .get('/api/reports/review-queue')
      .set(authHeader(coAdmin.token))
      .expect(200);
    expect(removedQueue.body.data).toHaveLength(0);
  });

  it('prevents self-approval across individual, team, and sole-owner classroom scenarios', async () => {
    const soleOwner = await registerAndLogin('p3b_sole');
    const teamAdmin = await registerAndLogin('p3b_tadmin');

    const classRes = await request(app)
      .post('/api/teams')
      .set(authHeader(soleOwner.token))
      .send({ teamName: 'Sole Owner Classroom', teamType: 'classroom' })
      .expect(201);
    const classId = classRes.body.data.team_id as string;

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(teamAdmin.token))
      .send({ teamName: 'Standalone Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id as string;

    // 1. Sole-owner classroom report: creator CANNOT approve own report
    const classReportId = await createReadyReport({
      creatorToken: soleOwner.token,
      teamId: classId,
      scopeType: 'classroom',
    });
    await request(app)
      .post(`/api/reports/${classReportId}/submit`)
      .set(authHeader(soleOwner.token))
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/reports/${classReportId}/review`)
      .set(authHeader(soleOwner.token))
      .set('Idempotency-Key', 'self-class-1')
      .send({ decision: 'approved' })
      .expect(403);

    // 2. Team owner creating team report CANNOT approve own report
    const teamReportId = await createReadyReport({
      creatorToken: teamAdmin.token,
      teamId,
      scopeType: 'team',
    });
    await request(app)
      .post(`/api/reports/${teamReportId}/submit`)
      .set(authHeader(teamAdmin.token))
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/reports/${teamReportId}/review`)
      .set(authHeader(teamAdmin.token))
      .set('Idempotency-Key', 'self-team-1')
      .send({ decision: 'approved' })
      .expect(403);

    // 3. Individual report creator/subject CANNOT approve own report
    const indivReportId = await createReadyReport({
      creatorToken: teamAdmin.token,
      teamId,
      scopeType: 'individual',
      subjectUserId: teamAdmin.userId,
    });
    await request(app)
      .post(`/api/reports/${indivReportId}/submit`)
      .set(authHeader(teamAdmin.token))
      .send({})
      .expect(200);
    await request(app)
      .post(`/api/reports/${indivReportId}/review`)
      .set(authHeader(teamAdmin.token))
      .set('Idempotency-Key', 'self-indiv-1')
      .send({ decision: 'approved' })
      .expect(403);
  });

  it('handles concurrent teacher review decisions safely and enforces idempotency replay vs payload mismatch', async () => {
    const teacher1 = await registerAndLogin('p3b_rev1');
    const teacher2 = await registerAndLogin('p3b_rev2');
    const student = await registerAndLogin('p3b_stud_conc');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(teacher1.token))
      .send({ teamName: 'Concurrent Review Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id as string;

    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(teacher1.token))
      .send({ userId: teacher2.userId, role: 'admin' })
      .expect(200);
    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(teacher1.token))
      .send({ userId: student.userId, role: 'member' })
      .expect(200);

    const reportId = await createReadyReport({
      creatorToken: student.token,
      teamId,
      scopeType: 'team',
    });

    // Submit idempotency: exact replay succeeds; different payload -> 409
    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'sub-key-1')
      .send({ note: 'First submit' })
      .expect(200);

    const subReplay = await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'sub-key-1')
      .send({ note: 'First submit' })
      .expect(200);
    expect(subReplay.body.replayed).toBe(true);

    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'sub-key-1')
      .send({ note: 'Different note' })
      .expect(409);

    // Concurrent review decisions by teacher1 and teacher2
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/reports/${reportId}/review`)
        .set(authHeader(teacher1.token))
        .set('Idempotency-Key', 'conc-t1')
        .send({ decision: 'approved', comments: 'Looks good' }),
      request(app)
        .post(`/api/reports/${reportId}/review`)
        .set(authHeader(teacher2.token))
        .set('Idempotency-Key', 'conc-t2')
        .send({ decision: 'rejected', comments: 'Missing architecture details' }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winner = r1.status === 200 ? { token: teacher1.token, key: 'conc-t1', body: r1.body.data.review.decision === 'approved' ? { decision: 'approved', comments: 'Looks good' } : { decision: 'rejected', comments: 'Missing architecture details' } } : { token: teacher2.token, key: 'conc-t2', body: r2.body.data.review.decision === 'approved' ? { decision: 'approved', comments: 'Looks good' } : { decision: 'rejected', comments: 'Missing architecture details' } };

    // Review idempotency replay returns original result without duplicating review/audit rows
    const revReplay = await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(winner.token))
      .set('Idempotency-Key', winner.key)
      .send(winner.body)
      .expect(200);
    expect(revReplay.body.replayed).toBe(true);

    // Review idempotency key with different payload -> 409
    await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(winner.token))
      .set('Idempotency-Key', winner.key)
      .send({ decision: 'changes_requested', comments: 'Changed mind with same key' })
      .expect(409);

    const reviewRows = await testPool.query('SELECT * FROM report_reviews WHERE report_id = $1', [reportId]);
    expect(reviewRows.rows).toHaveLength(1);
    const decisionAudits = await testPool.query(
      "SELECT * FROM report_audit_logs WHERE report_id = $1 AND action IN ('approved', 'rejected', 'changes_requested')",
      [reportId]
    );
    expect(decisionAudits.rows).toHaveLength(1);
  });

  it('preserves snapshot immutability, DB-level append-only history, clears stale artifacts on revise, and prevents inheriting approvals', async () => {
    const teacher = await registerAndLogin('p3b_rev_teacher');
    const student = await registerAndLogin('p3b_rev_student');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(teacher.token))
      .send({ teamName: 'Revision Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id as string;

    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(teacher.token))
      .send({ userId: student.userId, role: 'member' })
      .expect(200);

    const reportId = await createReadyReport({
      creatorToken: student.token,
      teamId,
      scopeType: 'team',
    });

    // 1. Submit v1 and teacher requests changes
    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(teacher.token))
      .set('Idempotency-Key', 't-chg-v1')
      .send({ decision: 'changes_requested', comments: 'Please expand the methodology section' })
      .expect(200);

    // 2. Reviewed snapshot v1 is immutable: cannot PATCH /inputs or POST /generate in place!
    await request(app)
      .patch(`/api/reports/${reportId}/inputs`)
      .set(authHeader(student.token))
      .send({ methodologyNote: 'Trying to mutate reviewed v1 directly in place' })
      .expect(409);

    await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'gen-v1-blocked')
      .expect(409);

    // 3. DB-level append-only triggers block UPDATE/DELETE on report_reviews and report_audit_logs
    await expect(
      testPool.query("UPDATE report_reviews SET decision = 'approved' WHERE report_id = $1", [reportId])
    ).rejects.toThrow(/append-only/);
    await expect(
      testPool.query('DELETE FROM report_reviews WHERE report_id = $1', [reportId])
    ).rejects.toThrow(/append-only/);
    await expect(
      testPool.query("UPDATE report_audit_logs SET action = 'tampered' WHERE report_id = $1", [reportId])
    ).rejects.toThrow(/append-only/);
    await expect(
      testPool.query('DELETE FROM report_audit_logs WHERE report_id = $1', [reportId])
    ).rejects.toThrow(/append-only/);

    // 4. Create v2 revision -> clears artifacts/approval, increments snapshot_version to 2, keeps v1 snapshot intact
    const reviseRes = await request(app)
      .post(`/api/reports/${reportId}/revise`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'revise-v2-key')
      .send({ reSnapshotWorkspace: false })
      .expect(200);
    expect(reviseRes.body.data.status).toBe('draft');
    expect(reviseRes.body.data.current_snapshot_version).toBe(2);
    expect(reviseRes.body.data.has_pdf).toBe(false);
    expect(reviseRes.body.data.has_docx).toBe(false);
    expect(reviseRes.body.data.approved_snapshot_version).toBeNull();

    // Revise idempotency replay vs mismatch
    const reviseReplay = await request(app)
      .post(`/api/reports/${reportId}/revise`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'revise-v2-key')
      .send({ reSnapshotWorkspace: false })
      .expect(200);
    expect(reviseReplay.body.replayed).toBe(true);

    await request(app)
      .post(`/api/reports/${reportId}/revise`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'revise-v2-key')
      .send({ reSnapshotWorkspace: true })
      .expect(409);

    // Cannot submit or download v2 before regenerating v2 artifacts
    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .send({})
      .expect(409);
    await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(student.token))
      .expect(409);

    // Edit v2 inputs, regenerate v2, submit v2, and teacher approves v2
    await request(app)
      .patch(`/api/reports/${reportId}/inputs`)
      .set(authHeader(student.token))
      .send({ methodologyNote: 'Expanded deterministic methodology with evidence references.' })
      .expect(200);

    const genV2Res = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'gen-v2-1')
      .expect(202);
    await reportsJobsService.processWorkerJob({ jobId: genV2Res.body.data.job_id, workerId: 'w-3b-v2' });

    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .send({})
      .expect(200);

    const approveV2 = await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(teacher.token))
      .set('Idempotency-Key', 't-app-v2')
      .send({ decision: 'approved', comments: 'Approved v2' })
      .expect(200);
    expect(approveV2.body.data.report.status).toBe('approved');
    expect(approveV2.body.data.report.approved_snapshot_version).toBe(2);

    // Review history preserves both v1 (cycle 1) and v2 (cycle 2)
    const reviewsRes = await request(app)
      .get(`/api/reports/${reportId}/reviews`)
      .set(authHeader(student.token))
      .expect(200);
    expect(reviewsRes.body.data.approvedSnapshotVersion).toBe(2);
    expect(reviewsRes.body.data.reviews).toHaveLength(2);
    expect(reviewsRes.body.data.reviews.map((r: any) => r.review_cycle)).toEqual([2, 1]);

    // 5. Revising an approved report creates v3 and MUST clear earlier v2 approval!
    const reviseV3 = await request(app)
      .post(`/api/reports/${reportId}/revise`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'revise-v3-key')
      .send({ reSnapshotWorkspace: true })
      .expect(200);
    expect(reviseV3.body.data.status).toBe('draft');
    expect(reviseV3.body.data.current_snapshot_version).toBe(3);
    expect(reviseV3.body.data.approved_snapshot_version).toBeNull();
    expect(reviseV3.body.data.has_pdf).toBe(false);

    // Both v1 and v2 snapshots remain intact in report_snapshots
    const snaps = await testPool.query(
      'SELECT snapshot_version FROM report_snapshots WHERE report_id = $1 ORDER BY snapshot_version ASC',
      [reportId]
    );
    expect(snaps.rows.map((r) => r.snapshot_version)).toEqual([1, 2, 3]);
  });

  it('blocks approval when snapshot contains unverified claims and keeps review/audit atomic on failure', async () => {
    const teacher = await registerAndLogin('p3b_atom_t');
    const student = await registerAndLogin('p3b_atom_s');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(teacher.token))
      .send({ teamName: 'Atomic Check Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id as string;

    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(teacher.token))
      .send({ userId: student.userId, role: 'member' })
      .expect(200);

    const reportId = await createReadyReport({
      creatorToken: student.token,
      teamId,
      scopeType: 'team',
    });

    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .send({})
      .expect(200);

    // Simulate unverified section in canonical_document -> approval must fail with 409 and write 0 review/audit rows
    await testPool.query(
      `UPDATE report_snapshots
       SET canonical_document = jsonb_set(
         canonical_document,
         '{sections,0,verificationStatus}',
         '"requires_review"'::jsonb
       )
       WHERE report_id = $1 AND snapshot_version = 1`,
      [reportId]
    );

    await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(teacher.token))
      .set('Idempotency-Key', 't-atom-fail')
      .send({ decision: 'approved' })
      .expect(409);

    const reviews = await testPool.query('SELECT * FROM report_reviews WHERE report_id = $1', [reportId]);
    expect(reviews.rows).toHaveLength(0);
    const audits = await testPool.query(
      "SELECT * FROM report_audit_logs WHERE report_id = $1 AND action = 'approved'",
      [reportId]
    );
    expect(audits.rows).toHaveLength(0);
  });

  it('anonymizes reviewer_id on user deletion while blocking direct UPDATE/DELETE, and enforces assigned_reviewer_id', async () => {
    const owner = await registerAndLogin('p3b4_owner');
    const assignedTeacher = await registerAndLogin('p3b4_assigned');
    const otherTeacher = await registerAndLogin('p3b4_other');
    const student = await registerAndLogin('p3b4_student');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Assigned Reviewer Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id as string;

    for (const [uid, role] of [
      [assignedTeacher.userId, 'admin'],
      [otherTeacher.userId, 'admin'],
      [student.userId, 'member'],
    ] as const) {
      await request(app)
        .post(`/api/teams/${teamId}/members`)
        .set(authHeader(owner.token))
        .send({ userId: uid, role })
        .expect(200);
    }

    const reportId = await createReadyReport({
      creatorToken: student.token,
      teamId,
      scopeType: 'team',
    });

    // Submit with explicit assigned reviewer
    const subRes = await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'sub-assigned-1')
      .send({ reviewerId: assignedTeacher.userId })
      .expect(200);
    expect(subRes.body.data.submit_idempotency_key).toBeUndefined();
    expect(subRes.body.data.submit_request_hash).toBeUndefined();

    // Other admin does NOT see assigned report in queue and is rejected (403)
    const otherQueue = await request(app)
      .get('/api/reports/review-queue')
      .set(authHeader(otherTeacher.token))
      .expect(200);
    expect(otherQueue.body.data).toHaveLength(0);

    await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(otherTeacher.token))
      .set('Idempotency-Key', 'other-try-1')
      .send({ decision: 'approved' })
      .expect(403);

    // Assigned reviewer sees it and approves
    const assignedQueue = await request(app)
      .get('/api/reports/review-queue')
      .set(authHeader(assignedTeacher.token))
      .expect(200);
    expect(assignedQueue.body.data).toHaveLength(1);

    const revRes = await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(assignedTeacher.token))
      .set('Idempotency-Key', 'assigned-ok-1')
      .send({ decision: 'approved', comments: 'Approved by assigned reviewer' })
      .expect(200);
    expect(revRes.body.data.review.idempotency_key).toBeUndefined();
    expect(revRes.body.data.review.request_hash).toBeUndefined();

    // Deleting assignedTeacher from users succeeds via ON DELETE SET NULL and preserves review history
    await testPool.query('DELETE FROM users WHERE user_id = $1', [assignedTeacher.userId]);
    const preserved = await testPool.query(
      'SELECT reviewer_id, decision, comments FROM report_reviews WHERE report_id = $1',
      [reportId]
    );
    expect(preserved.rows).toHaveLength(1);
    expect(preserved.rows[0].reviewer_id).toBeNull();
    expect(preserved.rows[0].decision).toBe('approved');
    expect(preserved.rows[0].comments).toBe('Approved by assigned reviewer');

    // Direct UPDATE/DELETE on report_reviews and report_audit_logs remains blocked
    await expect(
      testPool.query("UPDATE report_reviews SET decision = 'rejected' WHERE report_id = $1", [reportId])
    ).rejects.toThrow(/append-only/);
    await expect(
      testPool.query('DELETE FROM report_reviews WHERE report_id = $1', [reportId])
    ).rejects.toThrow(/append-only/);
  });

  it('preserves user_uploaded evidence on reSnapshotWorkspace=true, enforces cross-version revise idempotency, strips hashes, and checks blobs', async () => {
    const teacher = await registerAndLogin('p3b4_t2');
    const student = await registerAndLogin('p3b4_s2');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(teacher.token))
      .send({ teamName: 'Resnapshot & Blob Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id as string;

    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(teacher.token))
      .send({ userId: student.userId, role: 'member' })
      .expect(200);

    // Create draft, add user_uploaded attachment, then generate v1
    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(student.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'User Evidence Preservation Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-07',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id as string;

    await request(app)
      .patch(`/api/reports/${reportId}/inputs`)
      .set(authHeader(student.token))
      .send({
        userAttachments: [
          { label: 'Architecture Diagram', url: 'https://example.com/arch.png', sourceType: 'diagram' },
        ],
      })
      .expect(200);

    const genV1 = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'p3b4-genv1')
      .expect(202);
    await reportsJobsService.processWorkerJob({ jobId: genV1.body.data.job_id, workerId: 'w-p3b4-1' });

    // Missing/corrupt report_artifact_blobs blocks submission (409)
    const keysRow = await testPool.query('SELECT pdf_storage_key FROM reports WHERE report_id = $1', [reportId]);
    const pdfKey = keysRow.rows[0].pdf_storage_key as string;
    await testPool.query("UPDATE report_artifact_blobs SET sha256 = repeat('0', 64) WHERE storage_key = $1", [pdfKey]);
    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .send({})
      .expect(409);

    // Restore valid sha256, submit, and reject v1
    const artRow = await testPool.query('SELECT pdf_sha256 FROM reports WHERE report_id = $1', [reportId]);
    await testPool.query('UPDATE report_artifact_blobs SET sha256 = $2 WHERE storage_key = $1', [
      pdfKey,
      artRow.rows[0].pdf_sha256,
    ]);
    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'p3b4-subv1')
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(teacher.token))
      .set('Idempotency-Key', 'p3b4-rejv1')
      .send({ decision: 'rejected', comments: 'Needs updated workspace snapshot and clearer diagram' })
      .expect(200);

    // Revise v1 -> v2 with reSnapshotWorkspace=true and Idempotency-Key
    const revV2 = await request(app)
      .post(`/api/reports/${reportId}/revise`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'revise-cycle-key')
      .send({ reSnapshotWorkspace: true })
      .expect(200);
    expect(revV2.body.data.current_snapshot_version).toBe(2);
    expect(revV2.body.data.revise_idempotency_key).toBeUndefined();
    expect(revV2.body.data.revise_request_hash).toBeUndefined();

    // Same-cycle replay succeeds
    const revV2Replay = await request(app)
      .post(`/api/reports/${reportId}/revise`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'revise-cycle-key')
      .send({ reSnapshotWorkspace: true })
      .expect(200);
    expect(revV2Replay.body.replayed).toBe(true);

    // Verify user_uploaded evidence preserved as unverified without duplicates
    const v2Ev = await testPool.query(
      "SELECT evidence_origin, source_type, source_id, verified FROM report_evidence WHERE report_id = $1 AND snapshot_version = 2 AND evidence_origin = 'user_uploaded'",
      [reportId]
    );
    expect(v2Ev.rows).toHaveLength(1);
    expect(v2Ev.rows[0].source_id).toBe('https://example.com/arch.png');
    expect(v2Ev.rows[0].verified).toBe(false);

    // Regenerate v2, submit v2, request changes on v2, then try reusing 'revise-cycle-key' -> MUST reject 409!
    const genV2 = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'p3b4-genv2')
      .expect(202);
    await reportsJobsService.processWorkerJob({ jobId: genV2.body.data.job_id, workerId: 'w-p3b4-2' });

    await request(app)
      .post(`/api/reports/${reportId}/submit`)
      .set(authHeader(student.token))
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/reports/${reportId}/review`)
      .set(authHeader(teacher.token))
      .set('Idempotency-Key', 'p3b4-chgv2')
      .send({ decision: 'changes_requested', comments: 'One more pass needed' })
      .expect(200);

    await request(app)
      .post(`/api/reports/${reportId}/revise`)
      .set(authHeader(student.token))
      .set('Idempotency-Key', 'revise-cycle-key')
      .send({ reSnapshotWorkspace: true })
      .expect(409);

    // Verify GET /reports/:id, GET /reports, and GET /reviews never expose idempotency keys or request hashes
    const getRes = await request(app)
      .get(`/api/reports/${reportId}`)
      .set(authHeader(student.token))
      .expect(200);
    const listRes = await request(app)
      .get('/api/reports')
      .set(authHeader(student.token))
      .expect(200);
    const revsRes = await request(app)
      .get(`/api/reports/${reportId}/reviews`)
      .set(authHeader(student.token))
      .expect(200);

    const serialized = JSON.stringify([getRes.body.data.report, listRes.body.data, revsRes.body.data]);
    expect(serialized).not.toContain('submit_idempotency_key');
    expect(serialized).not.toContain('submit_request_hash');
    expect(serialized).not.toContain('revise_idempotency_key');
    expect(serialized).not.toContain('revise_request_hash');
    expect(serialized).not.toContain('idempotency_key');
    expect(serialized).not.toContain('request_hash');

    // Verify 1799500000000 + 1799400000000 + 1799300000000 Down Migration succeeds cleanly WITH rejected rows present (rolled back in test tx)
    const m5Down = fs
      .readFileSync(path.resolve(__dirname, '../migrations/1799500000000_fix-append-only-trigger-fk-anonymization.sql'), 'utf8')
      .split('-- Down Migration')[1];
    const m4Down = fs
      .readFileSync(path.resolve(__dirname, '../migrations/1799400000000_harden-phase3b-review-workflow.sql'), 'utf8')
      .split('-- Down Migration')[1];
    const m3Down = fs
      .readFileSync(path.resolve(__dirname, '../migrations/1799300000000_add-phase3b-review-workflow.sql'), 'utf8')
      .split('-- Down Migration')[1];

    const client = await testPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(m5Down);
      await client.query(m4Down);
      await client.query(m3Down);
      const checkNormalized = await client.query('SELECT status FROM reports WHERE report_id = $1', [reportId]);
      expect(checkNormalized.rows[0].status).toBe('changes_requested');
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
