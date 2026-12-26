import { app, request, authHeader, addMember, createTeam, registerAndLogin, resetDatabase, closeAll, testPool } from './itHelpers';

beforeEach(resetDatabase);
afterAll(closeAll);

const SECRET = 'SECRET-PERSONAL-LOG-TEXT';
let n = 0;
const idem = () => `it-key-${Date.now()}-${n++}`;

async function oldAffectedReport() {
  const [lead, author, other] = await Promise.all(['lead', 'author', 'other'].map((l) => registerAndLogin(l)));
  const teamId = await createTeam(lead.token, 'T');
  await addMember(lead.token, teamId, author.userId, 'member');
  await addMember(lead.token, teamId, other.userId, 'member');
  const { rows } = await testPool.query(
    `INSERT INTO reports (scope_type, team_id, subject_user_id, created_by, format, title, period_start, period_end, status, current_snapshot_version)
     VALUES ('individual', $1, $2, $2, 'ieee', 'Old report', '2026-11-01', '2026-11-07', 'ready', 1) RETURNING report_id`,
    [teamId, author.userId]
  );
  const reportId = rows[0].report_id as string;
  await testPool.query(
    `INSERT INTO report_snapshots (report_id, snapshot_version, canonical_document, include_private_logs)
     VALUES ($1, 1, $2, true)`,
    [reportId, JSON.stringify({ schemaVersion: '1.0', metadata: { snapshotVersion: 1 }, sections: [{ sectionKey: 'private_daily_logs', title: 'Logs', blocks: [{ text: SECRET }] }] })]
  );
  await testPool.query(
    `INSERT INTO report_evidence (report_id, snapshot_version, evidence_origin, source_type, source_id, snapshot_payload, verified)
     VALUES ($1, 1, 'system_record', 'daily_log', 'log-1', $2, true)`,
    [reportId, JSON.stringify({ summary: SECRET })]
  );
  return { lead, author, other, teamId, reportId };
}

describe('old reports with private logs (real DB)', () => {
  it('every non-author read path is blocked with a clear message; nothing leaks', async () => {
    const s = await oldAffectedReport();
    for (const who of [s.lead, s.other]) {
      const detail = await request(app).get(`/api/reports/${s.reportId}`).set(authHeader(who.token));
      expect(detail.status).toBe(403);
      expect(JSON.stringify(detail.body)).not.toContain(SECRET);
      // The lead can otherwise view individual reports, so they get the explicit private-log message. A plain member
      // is already refused earlier by the pre-existing individual-report permission (still 403, still no leak).
      if (who === s.lead) expect(String(detail.body.error)).toMatch(/personal daily-log content/i);
      const dl = await request(app).get(`/api/reports/${s.reportId}/download?format=pdf`).set(authHeader(who.token));
      expect(dl.status).toBe(403);
    }
    const list = await request(app).get('/api/reports').set(authHeader(s.lead.token)).expect(200);
    const row = list.body.data.find((r: any) => r.report_id === s.reportId);
    expect(row.private_logs_restricted).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(SECRET);
  });

  it('the author keeps access to the old version', async () => {
    const s = await oldAffectedReport();
    const res = await request(app).get(`/api/reports/${s.reportId}`).set(authHeader(s.author.token)).expect(200);
    expect(JSON.stringify(res.body)).toContain(SECRET);
  });

  it('reviewer cannot approve it but can send it back; author then creates a clean version; reviewer reviews that normally', async () => {
    const s = await oldAffectedReport();
    await testPool.query("UPDATE reports SET status = 'submitted', submitted_at = NOW(), submitted_by = $2 WHERE report_id = $1", [s.reportId, s.author.userId]);
    const approve = await request(app).post(`/api/reports/${s.reportId}/review`).set(authHeader(s.lead.token)).set('Idempotency-Key', idem()).send({ decision: 'approved' });
    expect(approve.status).toBe(403);
    await request(app).post(`/api/reports/${s.reportId}/review`).set(authHeader(s.lead.token)).set('Idempotency-Key', idem())
      .send({ decision: 'changes_requested', comments: 'contains private logs, please create a clean version' }).expect(200);

    const revise = await request(app).post(`/api/reports/${s.reportId}/revise`).set(authHeader(s.author.token)).set('Idempotency-Key', idem()).send({});
    expect(revise.status).toBe(200);

    // old data is untouched
    const old = await testPool.query('SELECT count(*)::int AS n FROM report_evidence WHERE report_id = $1 AND snapshot_version = 1 AND source_type = $2', [s.reportId, 'daily_log']);
    expect(old.rows[0].n).toBe(1);
    // the new version is clean
    const v2 = await testPool.query('SELECT include_private_logs, canonical_document::text AS doc FROM report_snapshots WHERE report_id = $1 AND snapshot_version = 2', [s.reportId]);
    expect(v2.rows[0].include_private_logs).toBe(false);
    expect(v2.rows[0].doc).not.toContain(SECRET);
    const ev2 = await testPool.query("SELECT count(*)::int AS n FROM report_evidence WHERE report_id = $1 AND snapshot_version = 2 AND source_type = 'daily_log'", [s.reportId]);
    expect(ev2.rows[0].n).toBe(0);

    // the reviewer can now open it
    const detail = await request(app).get(`/api/reports/${s.reportId}`).set(authHeader(s.lead.token));
    expect(detail.status).toBe(200);
    expect(JSON.stringify(detail.body)).not.toContain(SECRET);

    // Reviewing the clean version works. NOT COVERED here: generate -> submit -> approve end to end, because submit and
    // approve require generated PDF/DOCX artifacts (report worker + file storage), which are disabled in this environment.
    await testPool.query("UPDATE reports SET status = 'submitted', submitted_at = NOW(), submitted_by = $2 WHERE report_id = $1", [s.reportId, s.author.userId]);
    const approve2 = await request(app).post(`/api/reports/${s.reportId}/review`).set(authHeader(s.lead.token)).set('Idempotency-Key', idem()).send({ decision: 'approved' });
    // may be refused for missing artifacts, but never by the private-log gate
    expect(String(approve2.body.error || '')).not.toMatch(/personal daily-log content/i);
    await request(app).post(`/api/reports/${s.reportId}/review`).set(authHeader(s.lead.token)).set('Idempotency-Key', idem())
      .send({ decision: 'changes_requested', comments: 'looks fine, one more pass please' }).expect(200);
  });
});
