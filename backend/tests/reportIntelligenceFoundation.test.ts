import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import { ConflictError } from '../src/common/errors';
import { reportsRepository } from '../src/modules/reports/reports.repository';
import { reportsService } from '../src/modules/reports/reports.service';
import { validateTemplateUploadBuffer } from '../src/modules/reports/reports.security';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
}, 120000);

afterAll(async () => {
  await closeTestPool();
  await pgPool.end();
});

describe('Report Intelligence — Phase 1 Database, API & Security Foundation', () => {
  it('validates reporting period, individual subjectUserId, and RBAC across scopes', async () => {
    const owner = await registerAndLogin('rep_owner');
    const member = await registerAndLogin('rep_member');
    const viewer = await registerAndLogin('rep_viewer');
    const outsider = await registerAndLogin('rep_outsider');

    // Create classroom
    const classRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Report Class 2026', teamType: 'classroom' })
      .expect(201);
    const classId = classRes.body.data.team_id;

    await request(app)
      .post(`/api/teams/${classId}/members`)
      .set(authHeader(owner.token))
      .send({ userId: member.userId, role: 'member' })
      .expect(200);

    await request(app)
      .post(`/api/teams/${classId}/members`)
      .set(authHeader(owner.token))
      .send({ userId: viewer.userId, role: 'viewer' })
      .expect(200);

    // 1. Period validation: periodEnd < periodStart -> 400
    await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId: classId,
        title: 'Invalid Period',
        periodStart: '2026-12-10',
        periodEnd: '2026-12-01',
      })
      .expect(400);

    // 2. Period validation: span > 366 days -> 400
    await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId: classId,
        title: 'Too Long Period',
        periodStart: '2025-01-01',
        periodEnd: '2026-12-01',
      })
      .expect(400);

    // 3. Individual without subjectUserId -> 400
    await request(app)
      .post('/api/reports')
      .set(authHeader(member.token))
      .send({
        scopeType: 'individual',
        teamId: classId,
        title: 'Missing Subject',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(400);

    // 4. Viewer cannot create report -> 403
    await request(app)
      .post('/api/reports')
      .set(authHeader(viewer.token))
      .send({
        scopeType: 'team',
        teamId: classId,
        title: 'Viewer Draft',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(403);

    // 5. Regular member cannot create classroom report -> 403
    await request(app)
      .post('/api/reports')
      .set(authHeader(member.token))
      .send({
        scopeType: 'classroom',
        teamId: classId,
        title: 'Member Classroom Attempt',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(403);

    // 6. Owner cannot include another user's private daily_logs -> 403
    await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'individual',
        teamId: classId,
        subjectUserId: member.userId,
        includePrivateLogs: true,
        title: 'Private Log Leak Attempt',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(403);

    // 7. Owner creates classroom report -> 201 + snapshot + audit log
    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'classroom',
        teamId: classId,
        title: 'Weekly Cohort Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    // 8. Outsider & regular member cannot retrieve classroom report -> 403
    await request(app).get(`/api/reports/${reportId}`).set(authHeader(outsider.token)).expect(403);
    await request(app).get(`/api/reports/${reportId}`).set(authHeader(member.token)).expect(403);

    // 9. Owner retrieves report + status
    const detailRes = await request(app).get(`/api/reports/${reportId}`).set(authHeader(owner.token)).expect(200);
    expect(detailRes.body.data.snapshot.snapshot_version).toBe(1);

    await request(app).get(`/api/reports/${reportId}/status`).set(authHeader(owner.token)).expect(200);

    // 10. PATCH /inputs rejects client-supplied verified field (.strict()) and forces verified=false on attachments
    await request(app)
      .patch(`/api/reports/${reportId}/inputs`)
      .set(authHeader(owner.token))
      .send({ verified: true })
      .expect(400);

    await request(app)
      .patch(`/api/reports/${reportId}/inputs`)
      .set(authHeader(owner.token))
      .send({
        abstractNote: 'Comprehensive IEEE-aligned project execution summary for cohort 2026.',
        userAttachments: [
          { label: 'Architecture Screenshot', url: 'https://example.com/arch.png', sourceType: 'screenshot' },
        ],
      })
      .expect(200);

    const evRes = await testPool.query(
      "SELECT verified, evidence_origin FROM report_evidence WHERE report_id = $1 AND evidence_origin = 'user_uploaded'",
      [reportId]
    );
    expect(evRes.rows).toHaveLength(1);
    expect(evRes.rows[0].verified).toBe(false);

    // 11. Audit logs recorded for created & inputs_updated
    const auditRes = await testPool.query(
      'SELECT action FROM report_audit_logs WHERE report_id = $1 ORDER BY created_at ASC',
      [reportId]
    );
    expect(auditRes.rows.map((r) => r.action)).toEqual(['created', 'inputs_updated']);

    // 12. DB idempotency & active-job uniqueness constraints
    await testPool.query(
      `INSERT INTO report_generation_jobs (report_id, snapshot_version, idempotency_key, status)
       VALUES ($1, 1, 'idem-key-1', 'queued')`,
      [reportId]
    );
    await expect(
      testPool.query(
        `INSERT INTO report_generation_jobs (report_id, snapshot_version, idempotency_key, status)
         VALUES ($1, 1, 'idem-key-2', 'queued')`,
        [reportId]
      )
    ).rejects.toThrow();
  });

  it('enforces template upload security controls (size, magic bytes, .docm, XXE)', () => {
    // Reject .docm macro file
    const docm = validateTemplateUploadBuffer({
      buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]),
      originalName: 'evil.docm',
      mimeType: 'application/vnd.ms-word.document.macroEnabled.12',
    });
    expect(docm.valid).toBe(false);

    // Reject invalid magic bytes
    const fakeDocx = validateTemplateUploadBuffer({
      buffer: Buffer.from('not-a-zip'),
      originalName: 'fake.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(fakeDocx.valid).toBe(false);

    // Reject XXE <!ENTITY inside DOCX
    const xxeDocx = validateTemplateUploadBuffer({
      buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('<!ENTITY xxe SYSTEM "file:///etc/passwd">')]),
      originalName: 'xxe.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(xxeDocx.valid).toBe(false);

    // Accept valid PDF magic bytes
    const validPdf = validateTemplateUploadBuffer({
      buffer: Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj'),
      originalName: 'template.pdf',
      mimeType: 'application/pdf',
    });
    expect(validPdf).toEqual({ valid: true, sourceType: 'pdf_outline' });
  });

  it('C1: protects ready, submitted, and approved reports from PATCH /inputs mutations', async () => {
    const owner = await registerAndLogin('c1_owner');
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'C1 Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'Immutable Ready Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    for (const protectedStatus of ['ready', 'submitted', 'approved']) {
      await testPool.query(
        `UPDATE reports
         SET status = $2,
             docx_storage_key = 'reports/test.docx',
             pdf_storage_key = 'reports/test.pdf',
             docx_sha256 = 'abc123docx',
             pdf_sha256 = 'def456pdf'
         WHERE report_id = $1`,
        [reportId, protectedStatus]
      );

      await request(app)
        .patch(`/api/reports/${reportId}/inputs`)
        .set(authHeader(owner.token))
        .send({ title: 'Tampered Title', abstractNote: 'Attempted overwrite after generation.' })
        .expect(409);

      const checkRes = await testPool.query(
        'SELECT title, status, docx_storage_key, pdf_storage_key, docx_sha256, pdf_sha256, current_snapshot_version FROM reports WHERE report_id = $1',
        [reportId]
      );
      expect(checkRes.rows[0].title).toBe('Immutable Ready Report');
      expect(checkRes.rows[0].status).toBe(protectedStatus);
      expect(checkRes.rows[0].docx_storage_key).toBe('reports/test.docx');
      expect(checkRes.rows[0].pdf_storage_key).toBe('reports/test.pdf');
      expect(checkRes.rows[0].docx_sha256).toBe('abc123docx');
      expect(checkRes.rows[0].pdf_sha256).toBe('def456pdf');
      expect(checkRes.rows[0].current_snapshot_version).toBe(1);
    }
  });

  it('C2: enforces active membership and scope rules in GET /api/reports', async () => {
    const classOwner = await registerAndLogin('c2_owner');
    const subLead = await registerAndLogin('c2_lead');
    const member = await registerAndLogin('c2_member');
    const outsider = await registerAndLogin('c2_outsider');

    const classRes = await request(app)
      .post('/api/teams')
      .set(authHeader(classOwner.token))
      .send({ teamName: 'C2 Classroom', teamType: 'classroom' })
      .expect(201);
    const classId = classRes.body.data.team_id;

    await request(app)
      .post(`/api/teams/${classId}/members`)
      .set(authHeader(classOwner.token))
      .send({ userId: subLead.userId, role: 'admin' })
      .expect(200);

    const subTeamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(subLead.token))
      .send({ teamName: 'C2 SubTeam', teamType: 'team', parentTeamId: classId })
      .expect(201);
    const subTeamId = subTeamRes.body.data.team_id;

    await request(app)
      .post(`/api/teams/${subTeamId}/members`)
      .set(authHeader(subLead.token))
      .send({ userId: member.userId, role: 'member' })
      .expect(200);

    // Classroom report (owner only) + sub-team report + member individual report + lead individual report
    const classRep = await request(app)
      .post('/api/reports')
      .set(authHeader(classOwner.token))
      .send({ scopeType: 'classroom', teamId: classId, title: 'Class Rep', periodStart: '2026-12-01', periodEnd: '2026-12-15' })
      .expect(201);

    const teamRep = await request(app)
      .post('/api/reports')
      .set(authHeader(member.token))
      .send({ scopeType: 'team', teamId: subTeamId, title: 'SubTeam Rep', periodStart: '2026-12-01', periodEnd: '2026-12-15' })
      .expect(201);

    const memberIndRep = await request(app)
      .post('/api/reports')
      .set(authHeader(member.token))
      .send({
        scopeType: 'individual',
        teamId: subTeamId,
        subjectUserId: member.userId,
        title: 'Member Ind Rep',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);

    const leadIndRep = await request(app)
      .post('/api/reports')
      .set(authHeader(subLead.token))
      .send({
        scopeType: 'individual',
        teamId: subTeamId,
        subjectUserId: subLead.userId,
        title: 'Lead Ind Rep',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);

    // Active member sees sub-team + own individual report, NOT lead's individual or classroom report
    const memberList = await request(app).get('/api/reports').set(authHeader(member.token)).expect(200);
    const memberIds = memberList.body.data.map((r: any) => r.report_id);
    expect(memberIds).toContain(teamRep.body.data.report_id);
    expect(memberIds).toContain(memberIndRep.body.data.report_id);
    expect(memberIds).not.toContain(leadIndRep.body.data.report_id);
    expect(memberIds).not.toContain(classRep.body.data.report_id);

    // Parent classroom owner sees classroom report AND sub-team reports
    const ownerList = await request(app).get('/api/reports').set(authHeader(classOwner.token)).expect(200);
    const ownerIds = ownerList.body.data.map((r: any) => r.report_id);
    expect(ownerIds).toContain(classRep.body.data.report_id);
    expect(ownerIds).toContain(teamRep.body.data.report_id);
    expect(ownerIds).toContain(memberIndRep.body.data.report_id);

    // Outsider sees nothing
    const outsiderList = await request(app).get('/api/reports').set(authHeader(outsider.token)).expect(200);
    expect(outsiderList.body.data).toHaveLength(0);

    // Remove member from subTeam -> member immediately loses list visibility even for reports they created
    await testPool.query('DELETE FROM team_members WHERE team_id = $1 AND user_id = $2', [subTeamId, member.userId]);
    const removedList = await request(app).get('/api/reports').set(authHeader(member.token)).expect(200);
    expect(removedList.body.data).toHaveLength(0);
  });

  it('C3: includes masked private daily_logs only for self individual opt-in and excludes otherwise', async () => {
    const member = await registerAndLogin('c3_member');
    const other = await registerAndLogin('c3_other');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(member.token))
      .send({ teamName: 'C3 Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    await testPool.query(
      `INSERT INTO daily_logs (user_id, entry_text, entry_summary, log_date, log_time)
       VALUES ($1, 'Fixed auth bug; email secret@example.com for details', 'Fixed auth bug; contact secret@example.com', '2026-12-05', '10:00:00')`,
      [member.userId]
    );
    await testPool.query(
      `INSERT INTO daily_logs (user_id, entry_text, entry_summary, log_date, log_time)
       VALUES ($1, 'Other user private secret', 'Other user private secret', '2026-12-05', '11:00:00')`,
      [other.userId]
    );

    // Opt-in for self -> includes masked daily_log in evidence & canonical_document
    const optInRes = await request(app)
      .post('/api/reports')
      .set(authHeader(member.token))
      .send({
        scopeType: 'individual',
        teamId,
        subjectUserId: member.userId,
        includePrivateLogs: true,
        title: 'Self Report With Logs',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);

    const optInDetail = await request(app)
      .get(`/api/reports/${optInRes.body.data.report_id}`)
      .set(authHeader(member.token))
      .expect(200);
    const logEvidence = optInDetail.body.data.evidence.filter((e: any) => e.source_type === 'daily_log');
    expect(logEvidence).toHaveLength(1);
    expect(logEvidence[0].evidence_origin).toBe('system_record');
    expect(logEvidence[0].verified).toBe(true);
    expect(JSON.stringify(logEvidence[0].snapshot_payload)).not.toContain('secret@example.com');
    expect(JSON.stringify(optInDetail.body.data.snapshot.canonical_document)).toContain('private_daily_logs');
    expect(JSON.stringify(optInDetail.body.data.snapshot.canonical_document)).not.toContain('Other user private secret');

    // Opt-out for self -> excludes daily_log
    const optOutRes = await request(app)
      .post('/api/reports')
      .set(authHeader(member.token))
      .send({
        scopeType: 'individual',
        teamId,
        subjectUserId: member.userId,
        includePrivateLogs: false,
        title: 'Self Report Without Logs',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const optOutDetail = await request(app)
      .get(`/api/reports/${optOutRes.body.data.report_id}`)
      .set(authHeader(member.token))
      .expect(200);
    expect(optOutDetail.body.data.evidence.filter((e: any) => e.source_type === 'daily_log')).toHaveLength(0);

    // Team scope with includePrivateLogs: true -> 403
    await request(app)
      .post('/api/reports')
      .set(authHeader(member.token))
      .send({
        scopeType: 'team',
        teamId,
        includePrivateLogs: true,
        title: 'Team Private Log Attempt',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(403);
  });

  it('H2: filters tasks, blockers, and goals accurately to the reporting period', async () => {
    const owner = await registerAndLogin('h2_owner');
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'H2 Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    const projRes = await testPool.query(
      `INSERT INTO projects (project_name, team_id, created_by)
       VALUES ('H2 Project', $1, $2) RETURNING project_id`,
      [teamId, owner.userId]
    );
    const projectId = projRes.rows[0].project_id;

    // Tasks:
    // 1. Completed BEFORE periodStart (2026-11-20) -> EXCLUDED
    // 2. Completed WITHIN period (2026-12-05) -> INCLUDED as done
    // 3. Created within period, completed AFTER periodEnd (2026-12-20) -> INCLUDED as in_progress
    // 4. Open task created before periodEnd -> INCLUDED as todo
    // 5. Created AFTER periodEnd (2026-12-22) -> EXCLUDED
    await testPool.query(
      `INSERT INTO tasks (project_id, title, status, created_by, created_at, completed_at) VALUES
       ($1, 'Old Done Task', 'done', $2, '2026-11-01', '2026-11-20'),
       ($1, 'In-Period Done Task', 'done', $2, '2026-11-25', '2026-12-05'),
       ($1, 'Post-Period Done Task', 'done', $2, '2026-12-02', '2026-12-20'),
       ($1, 'Active Open Task', 'todo', $2, '2026-12-03', NULL),
       ($1, 'Future Task', 'todo', $2, '2026-12-22', NULL)`,
      [projectId, owner.userId]
    );

    // Blockers: 1 resolved before periodStart (EXCLUDED), 1 open (INCLUDED)
    await testPool.query(
      `INSERT INTO blockers (team_id, title, status, urgency, created_by, created_at, resolved_at) VALUES
       ($1, 'Old Resolved Blocker', 'resolved', 'high', $2, '2026-11-01', '2026-11-15'),
       ($1, 'Active Open Blocker', 'open', 'critical', $2, '2026-12-04', NULL)`,
      [teamId, owner.userId]
    );

    // Goals: 1 completed before periodStart (EXCLUDED), 1 active (INCLUDED)
    await testPool.query(
      `INSERT INTO goals (title, status, progress, created_by, team_id, created_at, completed_at) VALUES
       ('Old Completed Goal', 'completed', 100, $2, $1, '2026-11-01', '2026-11-18'),
       ('Active Q4 Goal', 'in_progress', 60, $2, $1, '2026-11-15', NULL)`,
      [teamId, owner.userId]
    );

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'H2 Period Boundary Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);

    const detailRes = await request(app)
      .get(`/api/reports/${createRes.body.data.report_id}`)
      .set(authHeader(owner.token))
      .expect(200);

    const metrics = detailRes.body.data.snapshot.metrics_json;
    expect(metrics.tasksTotal).toBe(3); // In-Period Done + Post-Period Done (as in_progress) + Active Open
    expect(metrics.tasksCompleted).toBe(1);
    expect(metrics.openBlockersCount).toBe(1);
    expect(metrics.criticalBlockersCount).toBe(1);
    expect(metrics.goalsTotal).toBe(1);
    expect(metrics.goalsAvgProgress).toBe(60);

    const taskTitles = detailRes.body.data.evidence
      .filter((e: any) => e.source_type === 'task')
      .map((e: any) => e.snapshot_payload.title);
    expect(taskTitles).not.toContain('Old Done Task');
    expect(taskTitles).not.toContain('Future Task');
  });

  it('C1 atomic SQL guard: blocks direct repository update & racing status transitions with 409', async () => {
    const owner = await registerAndLogin('c1_atomic_owner');
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'C1 Atomic Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'Atomic Guard Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    for (const protectedStatus of ['ready', 'submitted', 'approved']) {
      await testPool.query('UPDATE reports SET status = $2 WHERE report_id = $1', [reportId, protectedStatus]);

      await expect(
        reportsRepository.updateReportInputs({
          reportId,
          actorId: owner.userId,
          snapshotVersion: 1,
          title: 'Bypass Attempt',
          userInputs: { abstractNote: 'Should not persist' },
          missingFields: [],
          userAttachments: [{ label: 'Sneaky', url: 'https://example.com/x.png', sourceType: 'screenshot' }],
        })
      ).rejects.toThrow(ConflictError);

      const repRow = await testPool.query('SELECT title, user_inputs FROM reports WHERE report_id = $1', [reportId]);
      expect(repRow.rows[0].title).toBe('Atomic Guard Report');
      expect(repRow.rows[0].user_inputs).toEqual({});
      const evRows = await testPool.query(
        "SELECT * FROM report_evidence WHERE report_id = $1 AND evidence_origin = 'user_uploaded'",
        [reportId]
      );
      expect(evRows.rows).toHaveLength(0);
    }

    // Concurrency test: race status transition to 'queued' against service.updateReportInputs
    await testPool.query("UPDATE reports SET status = 'draft' WHERE report_id = $1", [reportId]);
    const [transitionResult, updateResult] = await Promise.allSettled([
      testPool.query("UPDATE reports SET status = 'queued' WHERE report_id = $1", [reportId]),
      reportsService.updateReportInputs(owner.userId, reportId, {
        title: 'Raced Title',
        abstractNote: 'Concurrent update during status transition.',
      }),
    ]);

    expect(transitionResult.status).toBe('fulfilled');
    const finalRow = await testPool.query('SELECT status, title FROM reports WHERE report_id = $1', [reportId]);
    expect(finalRow.rows[0].status).toBe('queued');
    if (updateResult.status === 'rejected') {
      expect(updateResult.reason).toBeInstanceOf(ConflictError);
      expect(finalRow.rows[0].title).toBe('Atomic Guard Report');
    }
  });

  it('C2 parent-classroom scope boundary: restricts child-team access to team/individual and isolates sibling sub-teams', async () => {
    const classOwner = await registerAndLogin('c2_scope_owner');
    const sub1Admin = await registerAndLogin('c2_sub1_admin');
    const sub2Admin = await registerAndLogin('c2_sub2_admin');

    const classRes = await request(app)
      .post('/api/teams')
      .set(authHeader(classOwner.token))
      .send({ teamName: 'C2 Scope Classroom', teamType: 'classroom' })
      .expect(201);
    const classId = classRes.body.data.team_id;

    await request(app)
      .post(`/api/teams/${classId}/members`)
      .set(authHeader(classOwner.token))
      .send({ userId: sub1Admin.userId, role: 'admin' })
      .expect(200);

    const sub1Res = await request(app)
      .post('/api/teams')
      .set(authHeader(classOwner.token))
      .send({ teamName: 'SubTeam 1', teamType: 'team', parentTeamId: classId })
      .expect(201);
    const sub1Id = sub1Res.body.data.team_id;

    const sub2Res = await request(app)
      .post('/api/teams')
      .set(authHeader(classOwner.token))
      .send({ teamName: 'SubTeam 2', teamType: 'team', parentTeamId: classId })
      .expect(201);
    const sub2Id = sub2Res.body.data.team_id;

    await request(app)
      .post(`/api/teams/${sub1Id}/members`)
      .set(authHeader(classOwner.token))
      .send({ userId: sub1Admin.userId, role: 'admin' })
      .expect(200);
    await request(app)
      .post(`/api/teams/${sub2Id}/members`)
      .set(authHeader(classOwner.token))
      .send({ userId: sub2Admin.userId, role: 'admin' })
      .expect(200);

    const sub1TeamRep = await request(app)
      .post('/api/reports')
      .set(authHeader(sub1Admin.token))
      .send({ scopeType: 'team', teamId: sub1Id, title: 'Sub1 Team Rep', periodStart: '2026-12-01', periodEnd: '2026-12-15' })
      .expect(201);

    const sub2IndRep = await request(app)
      .post('/api/reports')
      .set(authHeader(sub2Admin.token))
      .send({
        scopeType: 'individual',
        teamId: sub2Id,
        subjectUserId: sub2Admin.userId,
        title: 'Sub2 Ind Rep',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);

    // Parent classroom owner sees both child team & individual reports
    const ownerList = await request(app).get('/api/reports').set(authHeader(classOwner.token)).expect(200);
    const ownerIds = ownerList.body.data.map((r: any) => r.report_id);
    expect(ownerIds).toContain(sub1TeamRep.body.data.report_id);
    expect(ownerIds).toContain(sub2IndRep.body.data.report_id);

    // SubTeam 2 admin does NOT see SubTeam 1 report
    const sub2List = await request(app).get('/api/reports').set(authHeader(sub2Admin.token)).expect(200);
    const sub2Ids = sub2List.body.data.map((r: any) => r.report_id);
    expect(sub2Ids).toContain(sub2IndRep.body.data.report_id);
    expect(sub2Ids).not.toContain(sub1TeamRep.body.data.report_id);
  });
});
