import { EventEmitter } from 'events';
import request from 'supertest';
import { app } from './utils/testApp';
import * as reportsController from '../src/modules/reports/reports.controller';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import { BadRequestError, ConflictError, ServiceUnavailableError } from '../src/common/errors';
import { resetAllRateLimitStores } from '../src/common/rateLimit/rateLimitProviderFactory';
import { buildHorizontalBarChart } from '../src/modules/reports/reports.charts';
import { renderCanonicalDocumentToDocx } from '../src/modules/reports/reports.docx';
import { renderCanonicalDocumentToPdf } from '../src/modules/reports/reports.pdf';
import { setQStashDispatcherForTesting } from '../src/modules/reports/reports.qstash';
import {
  ARTIFACT_MIME_TYPES,
  computeSha256,
  getArtifactStorage,
  MAX_ARTIFACT_SIZE_BYTES,
  setArtifactStorageForTesting,
  validateRenderedArtifactBuffer,
} from '../src/modules/reports/reports.storage';
import { reportsJobsService } from '../src/modules/reports/reports.jobs.service';
import { CanonicalReportDocument } from '../src/modules/reports/reports.types';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
  resetAllRateLimitStores();
  setQStashDispatcherForTesting({
    async publishJob({ deduplicationId }) {
      return { messageId: `msg-2c-${deduplicationId}` };
    },
  });
}, 120000);

afterAll(async () => {
  setArtifactStorageForTesting(null);
  setQStashDispatcherForTesting(null);
  await closeTestPool();
  await pgPool.end();
});

function buildSampleCanonicalDoc(overrides?: Partial<CanonicalReportDocument>): CanonicalReportDocument {
  return {
    schemaVersion: '1.0',
    metadata: {
      reportId: '00000000-0000-0000-0000-000000000001',
      title: 'CommandCenter Phase 2C Unicode Report — ₹100 • Café • 日本語',
      scopeType: 'team',
      teamId: '00000000-0000-0000-0000-000000000002',
      teamName: 'Engineering Team',
      subjectUserId: null,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-15',
      authors: [{ userId: 'u1', fullName: 'Rushikesh Kedar', role: 'owner' }],
      snapshotVersion: 1,
      generatedAt: '2026-12-15T12:00:00.000Z',
    },
    sections: [
      {
        sectionKey: 'executive_summary',
        title: '1. Executive Summary',
        order: 1,
        isAiGenerated: false,
        verificationStatus: 'verified',
        blocks: [
          {
            type: 'paragraph',
            text: 'Long narrative paragraph '.repeat(25) + 'with verified facts.',
          },
        ],
        claims: [
          {
            claimId: 'c-verified',
            text: 'Verified claim',
            evidenceIds: ['e1'],
            verified: true,
          },
          {
            claimId: 'c-unverified-should-exclude',
            text: 'Rejected unverified claim',
            evidenceIds: [],
            verified: false,
          },
        ],
      },
      {
        sectionKey: 'progress_contribution_metrics',
        title: '5. Progress and Contribution Metrics',
        order: 5,
        isAiGenerated: false,
        verificationStatus: 'verified',
        blocks: [
          {
            type: 'table',
            headers: ['Item', 'Status', 'Count'],
            rows: Array.from({ length: 40 }, (_, i) => [`Row ${i + 1}`, 'done', i + 1]),
          },
        ],
        claims: [],
      },
    ],
    references: [],
    ...overrides,
  };
}

describe('Report Intelligence — Phase 2C DOCX & PDF Rendering Engine', () => {
  it('unit: renders valid PDF and editable DOCX with charts, tables, Unicode, and overflow handling', async () => {
    const chart = await buildHorizontalBarChart({
      chartType: 'task_completion',
      title: 'Task Completion (5/8)',
      bars: [
        { label: 'Completed', value: 5, color: '#16a34a' },
        { label: 'Pending', value: 3, color: '#d97706' },
      ],
    });

    const doc = buildSampleCanonicalDoc();
    doc.sections[1].blocks.push({
      type: 'figure',
      figureNumber: 1,
      caption: 'Task Completion Breakdown',
      storageKey: `inline:chart:${chart.chartType}:${chart.sha256}`,
    });

    const [pdfBuf, docxBuf] = await Promise.all([
      renderCanonicalDocumentToPdf(doc, [chart]),
      renderCanonicalDocumentToDocx(doc, [chart]),
    ]);

    validateRenderedArtifactBuffer('pdf', pdfBuf);
    validateRenderedArtifactBuffer('docx', docxBuf);

    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.length).toBeGreaterThan(2000);
    expect(docxBuf.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    expect(docxBuf.length).toBeGreaterThan(3000);

    // DOCX is genuine Word XML archive containing document.xml, not an embedded PDF
    const docxText = docxBuf.toString('latin1');
    expect(docxText).toContain('word/document.xml');
    expect(docxText).not.toContain('%PDF-');

    // Rejects invalid CanonicalReportDocument and invalid artifact signatures
    await expect(renderCanonicalDocumentToPdf({ sections: [] } as any)).rejects.toThrow(BadRequestError);
    expect(() => validateRenderedArtifactBuffer('pdf', Buffer.from('not-a-pdf'))).toThrow(BadRequestError);
    expect(() => validateRenderedArtifactBuffer('docx', Buffer.from('not-a-docx'))).toThrow(BadRequestError);
  });

  it('integration: generates PDF & DOCX from saved snapshot, verifies SHA-256 & report_artifacts, and hides raw storage keys', async () => {
    const uploadedStore = new Map<string, Buffer>();
    setArtifactStorageForTesting({
      async uploadArtifact({ pathname, buffer, format }) {
        const key = `private://blob/${pathname}`;
        uploadedStore.set(key, buffer);
        return {
          format,
          storageKey: key,
          sha256: computeSha256(buffer),
          sizeBytes: buffer.length,
          mimeType: ARTIFACT_MIME_TYPES[format],
        };
      },
      async downloadArtifact({ storageKey, expectedSha256 }) {
        const buf = uploadedStore.get(storageKey)!;
        expect(computeSha256(buf)).toBe(expectedSha256);
        return buf;
      },
      async deleteArtifacts(keys) {
        for (const k of keys) uploadedStore.delete(k);
      },
    });

    const owner = await registerAndLogin('p2c_owner');
    const outsider = await registerAndLogin('p2c_outsider');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: '2C Render Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    const projRes = await testPool.query(
      `INSERT INTO projects (project_name, team_id, created_by) VALUES ('2C Project', $1, $2) RETURNING project_id`,
      [teamId, owner.userId]
    );
    await testPool.query(
      `INSERT INTO tasks (project_id, title, status, owner, created_by, created_at, completed_at) VALUES
       ($1, 'Shipped PDF & DOCX', 'done', $2, $2, '2026-12-02', '2026-12-05')`,
      [projRes.rows[0].project_id, owner.userId]
    );

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'Phase 2C End-to-End Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'p2c-e2e-1')
      .expect(202);
    const jobId = genRes.body.data.job_id;

    // Duplicate concurrent worker delivery -> 1 processed, 1 skipped
    const [w1, w2] = await Promise.all([
      reportsJobsService.processWorkerJob({ jobId, workerId: 'w-2c-1' }),
      reportsJobsService.processWorkerJob({ jobId, workerId: 'w-2c-2' }),
    ]);
    expect([w1, w2].filter((r) => r.processed)).toHaveLength(1);
    expect([w1, w2].filter((r) => r.skipped)).toHaveLength(1);

    // Verify report_artifacts rows + SHA-256 against actual uploaded bytes
    const artRes = await testPool.query(
      'SELECT format, storage_key, sha256, size_bytes, mime_type, status FROM report_artifacts WHERE report_id = $1 ORDER BY format ASC',
      [reportId]
    );
    expect(artRes.rows).toHaveLength(2);
    const docxRow = artRes.rows.find((r: any) => r.format === 'docx');
    const pdfRow = artRes.rows.find((r: any) => r.format === 'pdf');
    expect(docxRow.mime_type).toBe(ARTIFACT_MIME_TYPES.docx);
    expect(pdfRow.mime_type).toBe(ARTIFACT_MIME_TYPES.pdf);
    expect(computeSha256(uploadedStore.get(docxRow.storage_key)!)).toBe(docxRow.sha256);
    expect(computeSha256(uploadedStore.get(pdfRow.storage_key)!)).toBe(pdfRow.sha256);

    // API response hides raw storage keys while exposing checksums & boolean availability
    const detail = await request(app).get(`/api/reports/${reportId}`).set(authHeader(owner.token)).expect(200);
    expect(detail.body.data.report.status).toBe('ready');
    expect(detail.body.data.report.docx_storage_key).toBeNull();
    expect(detail.body.data.report.pdf_storage_key).toBeNull();
    expect(detail.body.data.report.has_docx).toBe(true);
    expect(detail.body.data.report.has_pdf).toBe(true);
    expect(detail.body.data.report.pdf_sha256).toBe(pdfRow.sha256);

    // Outsider boundary
    await request(app).get(`/api/reports/${reportId}`).set(authHeader(outsider.token)).expect(403);
  });

  it('integration: cleans up partial uploads on second-upload failure and on stale-worker fencing', async () => {
    const uploadedStore = new Map<string, Buffer>();
    const deletedKeys: string[] = [];
    let failSecondUpload = true;

    setArtifactStorageForTesting({
      async uploadArtifact({ pathname, buffer, format }) {
        if (failSecondUpload && format === 'docx') {
          throw new Error('Simulated Blob 503 on DOCX upload');
        }
        const key = `private://blob/${pathname}`;
        uploadedStore.set(key, buffer);
        return {
          format,
          storageKey: key,
          sha256: computeSha256(buffer),
          sizeBytes: buffer.length,
          mimeType: ARTIFACT_MIME_TYPES[format],
        };
      },
      async downloadArtifact({ storageKey }) {
        return uploadedStore.get(storageKey)!;
      },
      async deleteArtifacts(keys) {
        for (const k of keys) {
          deletedKeys.push(k);
          uploadedStore.delete(k);
        }
      },
    });

    const owner = await registerAndLogin('p2c_cleanup_owner');
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Cleanup Team', teamType: 'team' })
      .expect(201);

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId: teamRes.body.data.team_id,
        title: 'Partial Cleanup Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id;

    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', 'p2c-cleanup-1')
      .expect(202);
    const jobId = genRes.body.data.job_id;

    // 1. Partial upload failure: PDF uploaded, DOCX fails -> PDF must be deleted & report NOT marked ready
    await expect(reportsJobsService.processWorkerJob({ jobId, workerId: 'w-partial' })).rejects.toThrow('Simulated Blob 503');
    expect(uploadedStore.size).toBe(0);
    expect(deletedKeys).toHaveLength(1);
    const repAfterPartial = await testPool.query('SELECT status FROM reports WHERE report_id = $1', [reportId]);
    expect(repAfterPartial.rows[0].status).not.toBe('ready');

    // 2. Stale-worker fencing: allow both uploads, then advance snapshot_version -> both blobs cleaned up
    failSecondUpload = false;
    deletedKeys.length = 0;
    await testPool.query(
      "UPDATE report_generation_jobs SET status = 'queued', next_run_at = NOW(), worker_id = NULL, lease_expires_at = NULL WHERE job_id = $1",
      [jobId]
    );
    await testPool.query('UPDATE reports SET current_snapshot_version = 2 WHERE report_id = $1', [reportId]);

    await expect(reportsJobsService.processWorkerJob({ jobId, workerId: 'w-stale-2c' })).rejects.toThrow(ConflictError);
    expect(uploadedStore.size).toBe(0);
    expect(deletedKeys).toHaveLength(0); // Version check aborts before upload!
  });
});

describe('Report Intelligence — Phase 3A Private Storage & Authenticated Download', () => {
  async function createReadyReportWithPrivateStorage() {
    setArtifactStorageForTesting(null);
    const owner = await registerAndLogin('p3a_owner');
    const outsider = await registerAndLogin('p3a_outsider');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Phase 3A Team', teamType: 'team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id as string;

    const createRes = await request(app)
      .post('/api/reports')
      .set(authHeader(owner.token))
      .send({
        scopeType: 'team',
        teamId,
        title: 'Phase 3A Secure Download Report',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-07',
      })
      .expect(201);
    const reportId = createRes.body.data.report_id as string;

    const genRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', `p3a-gen-${reportId}`)
      .expect(202);
    const jobId = genRes.body.data.job_id as string;

    await reportsJobsService.processWorkerJob({ jobId, workerId: 'w-p3a-1' });
    return { owner, outsider, teamId, reportId, jobId };
  }

  it('stores artifacts privately in PostgreSQL, streams PDF/DOCX to authorized user, and logs downloaded audit events without key leakage', async () => {
    const { owner, reportId } = await createReadyReportWithPrivateStorage();

    // Verify default storage is PostgresPrivateArtifactStorage (pg:// key, stored in report_artifact_blobs, no http/public URL)
    const reportRow = await testPool.query(
      'SELECT pdf_storage_key, docx_storage_key, pdf_sha256, docx_sha256, status FROM reports WHERE report_id = $1',
      [reportId]
    );
    expect(reportRow.rows[0].status).toBe('ready');
    expect(reportRow.rows[0].pdf_storage_key).toMatch(/^pg:\/\/reports\//);
    expect(reportRow.rows[0].docx_storage_key).toMatch(/^pg:\/\/reports\//);
    expect(reportRow.rows[0].pdf_storage_key).not.toMatch(/^https?:\/\//);

    const blobRows = await testPool.query(
      'SELECT storage_key, sha256, size_bytes FROM report_artifact_blobs WHERE storage_key = ANY($1::text[])',
      [[reportRow.rows[0].pdf_storage_key, reportRow.rows[0].docx_storage_key]]
    );
    expect(blobRows.rows).toHaveLength(2);

    // PDF download
    const pdfRes = await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(owner.token))
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(pdfRes.headers['content-type']).toContain(ARTIFACT_MIME_TYPES.pdf);
    expect(pdfRes.headers['content-disposition']).toContain('attachment;');
    expect(pdfRes.headers['content-disposition']).toContain('.pdf');
    expect(pdfRes.headers['cache-control']).toBe('private, no-store');
    expect(pdfRes.headers['x-content-type-options']).toBe('nosniff');
    const pdfBody = pdfRes.body as Buffer;
    expect(pdfBody.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(computeSha256(pdfBody)).toBe(reportRow.rows[0].pdf_sha256);

    // DOCX download
    const docxRes = await request(app)
      .get(`/api/reports/${reportId}/download?format=docx`)
      .set(authHeader(owner.token))
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(docxRes.headers['content-type']).toContain(ARTIFACT_MIME_TYPES.docx);
    expect(docxRes.headers['content-disposition']).toContain('.docx');
    expect(docxRes.headers['cache-control']).toBe('private, no-store');
    const docxBody = docxRes.body as Buffer;
    expect(docxBody.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(computeSha256(docxBody)).toBe(reportRow.rows[0].docx_sha256);

    // Audit logs are written on response 'finish' (after socket flush); wait briefly for both async inserts to commit
    let audits = await testPool.query(
      "SELECT action, metadata FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded' ORDER BY created_at ASC",
      [reportId]
    );
    for (let attempt = 0; attempt < 20 && audits.rows.length < 2; attempt++) {
      await new Promise((r) => setTimeout(r, 100));
      audits = await testPool.query(
        "SELECT action, metadata FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded' ORDER BY created_at ASC",
        [reportId]
      );
    }
    expect(audits.rows).toHaveLength(2);
    expect(JSON.stringify(audits.rows)).not.toContain('pg://');
    expect(JSON.stringify(audits.rows)).not.toContain(reportRow.rows[0].pdf_storage_key);
    expect(audits.rows.map((r) => r.metadata.format).sort()).toEqual(['docx', 'pdf']);
  });

  it('rejects unauthenticated (401) and cross-team unauthorized (403) download requests without audit logging', async () => {
    const { outsider, reportId } = await createReadyReportWithPrivateStorage();

    await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .expect(401);

    const forbiddenRes = await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(outsider.token))
      .expect(403);
    expect(JSON.stringify(forbiddenRes.body)).not.toContain('pg://');

    const audits = await testPool.query(
      "SELECT COUNT(*)::int AS cnt FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded'",
      [reportId]
    );
    expect(audits.rows[0].cnt).toBe(0);
  });

  it('rejects draft and changes_requested (requires_review) reports with 409 and no download audit', async () => {
    const { owner, reportId } = await createReadyReportWithPrivateStorage();

    await testPool.query("UPDATE reports SET status = 'draft' WHERE report_id = $1", [reportId]);
    await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(owner.token))
      .expect(409);

    await testPool.query("UPDATE reports SET status = 'changes_requested' WHERE report_id = $1", [reportId]);
    await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(owner.token))
      .expect(409);

    const audits = await testPool.query(
      "SELECT COUNT(*)::int AS cnt FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded'",
      [reportId]
    );
    expect(audits.rows[0].cnt).toBe(0);
  });

  it('rejects wrong report/artifact association (409) and SHA-256 mismatch (503) without streaming or leaking keys', async () => {
    const { owner, reportId } = await createReadyReportWithPrivateStorage();

    const row = await testPool.query('SELECT pdf_storage_key FROM reports WHERE report_id = $1', [reportId]);
    const realPdfKey = row.rows[0].pdf_storage_key as string;

    // 1. Wrong report/artifact association: mismatch reports.pdf_storage_key vs report_artifacts.storage_key
    await testPool.query("UPDATE reports SET pdf_storage_key = 'pg://reports/wrong/v1/report.pdf' WHERE report_id = $1", [reportId]);
    const mismatchRes = await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(owner.token))
      .expect(409);
    expect(JSON.stringify(mismatchRes.body)).not.toContain('pg://');

    // Restore key, then corrupt blob content to trigger SHA-256 mismatch
    await testPool.query('UPDATE reports SET pdf_storage_key = $2 WHERE report_id = $1', [reportId, realPdfKey]);
    await testPool.query(
      "UPDATE report_artifact_blobs SET content = $2 WHERE storage_key = $1",
      [realPdfKey, Buffer.from('%PDF-corrupted')]
    );

    const shaMismatchRes = await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(owner.token))
      .expect(503);
    expect(JSON.stringify(shaMismatchRes.body)).not.toContain('pg://');
    expect(JSON.stringify(shaMismatchRes.body)).not.toContain(realPdfKey);

    const audits = await testPool.query(
      "SELECT COUNT(*)::int AS cnt FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded'",
      [reportId]
    );
    expect(audits.rows[0].cnt).toBe(0);
  });

  it('returns 404 when artifact is missing and 503 on storage outage without leaking storage keys', async () => {
    const { owner, reportId } = await createReadyReportWithPrivateStorage();

    const row = await testPool.query('SELECT pdf_storage_key FROM reports WHERE report_id = $1', [reportId]);
    const realPdfKey = row.rows[0].pdf_storage_key as string;

    // 1. Missing artifact -> 404
    await testPool.query('DELETE FROM report_artifact_blobs WHERE storage_key = $1', [realPdfKey]);
    const missingRes = await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(owner.token))
      .expect(404);
    expect(JSON.stringify(missingRes.body)).not.toContain('pg://');

    // 2. Storage outage -> controlled 503 without leaking storage key/URL
    setArtifactStorageForTesting({
      async uploadArtifact() {
        throw new ServiceUnavailableError('storage outage');
      },
      async downloadArtifact() {
        throw new ServiceUnavailableError('Artifact storage unavailable');
      },
      async deleteArtifacts() {
        return;
      },
    });
    const outageRes = await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(owner.token))
      .expect(503);
    expect(JSON.stringify(outageRes.body)).not.toContain('pg://');
    expect(JSON.stringify(outageRes.body)).not.toContain(realPdfKey);

    const audits = await testPool.query(
      "SELECT COUNT(*)::int AS cnt FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded'",
      [reportId]
    );
    expect(audits.rows[0].cnt).toBe(0);
  });

  it('cleans up orphaned report_artifact_blobs on regeneration, report deletion, and recovery sweeper', async () => {
    const { owner, reportId } = await createReadyReportWithPrivateStorage();

    const firstKeysRes = await testPool.query(
      'SELECT pdf_storage_key, docx_storage_key FROM reports WHERE report_id = $1',
      [reportId]
    );
    const oldPdfKey = firstKeysRes.rows[0].pdf_storage_key as string;
    const oldDocxKey = firstKeysRes.rows[0].docx_storage_key as string;

    // 1. Regenerate same snapshot_version -> ON CONFLICT DO UPDATE trigger cleans up old blobs
    await testPool.query("UPDATE reports SET status = 'failed' WHERE report_id = $1", [reportId]);
    const regenRes = await request(app)
      .post(`/api/reports/${reportId}/generate`)
      .set(authHeader(owner.token))
      .set('Idempotency-Key', `p3a-regen-${reportId}`)
      .expect(202);
    await reportsJobsService.processWorkerJob({ jobId: regenRes.body.data.job_id, workerId: 'w-p3a-regen' });

    const oldBlobsAfterRegen = await testPool.query(
      'SELECT storage_key FROM report_artifact_blobs WHERE storage_key = ANY($1::text[])',
      [[oldPdfKey, oldDocxKey]]
    );
    expect(oldBlobsAfterRegen.rows).toHaveLength(0);

    const newKeysRes = await testPool.query(
      'SELECT pdf_storage_key, docx_storage_key FROM reports WHERE report_id = $1',
      [reportId]
    );
    const newPdfKey = newKeysRes.rows[0].pdf_storage_key as string;
    const newDocxKey = newKeysRes.rows[0].docx_storage_key as string;

    // 2. Delete report -> CASCADE to report_artifacts -> trigger deletes report_artifact_blobs
    await testPool.query('DELETE FROM reports WHERE report_id = $1', [reportId]);
    const blobsAfterDelete = await testPool.query(
      'SELECT storage_key FROM report_artifact_blobs WHERE storage_key = ANY($1::text[])',
      [[newPdfKey, newDocxKey]]
    );
    expect(blobsAfterDelete.rows).toHaveLength(0);

    // 3. Crashed worker orphan older than 15 minutes -> cleaned by runRecoverySweeper()
    const orphanKey = 'pg://reports/crashed-worker/v1/orphan.pdf';
    await testPool.query(
      `INSERT INTO report_artifact_blobs (storage_key, content, size_bytes, sha256, created_at)
       VALUES ($1, $2, 10, $3, NOW() - INTERVAL '30 minutes')`,
      [orphanKey, Buffer.from('%PDF-1.4\n.'), computeSha256(Buffer.from('%PDF-1.4\n.'))]
    );
    const sweep = await reportsJobsService.runRecoverySweeper();
    expect(sweep.orphanedBlobsCleaned).toBeGreaterThanOrEqual(1);
    const orphanCheck = await testPool.query(
      'SELECT storage_key FROM report_artifact_blobs WHERE storage_key = $1',
      [orphanKey]
    );
    expect(orphanCheck.rows).toHaveLength(0);
  });

  it('rejects oversized buffers and malformed artifact metadata without streaming or audit logging', async () => {
    const oversized = Buffer.alloc(MAX_ARTIFACT_SIZE_BYTES + 1, 0x25);
    oversized.write('%PDF-', 0, 'ascii');
    expect(() => validateRenderedArtifactBuffer('pdf', oversized)).toThrow(BadRequestError);

    const { owner, reportId } = await createReadyReportWithPrivateStorage();
    await testPool.query(
      "UPDATE report_artifacts SET size_bytes = $2 WHERE report_id = $1 AND format = 'pdf'",
      [reportId, MAX_ARTIFACT_SIZE_BYTES + 100]
    );

    const malformedRes = await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set(authHeader(owner.token))
      .expect(503);
    expect(JSON.stringify(malformedRes.body)).not.toContain('pg://');

    const audits = await testPool.query(
      "SELECT COUNT(*)::int AS cnt FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded'",
      [reportId]
    );
    expect(audits.rows[0].cnt).toBe(0);
  });

  it('handles concurrent downloads accurately and skips downloaded audit on interrupted streams', async () => {
    const { owner, reportId } = await createReadyReportWithPrivateStorage();

    // 1. Concurrent authorized downloads
    const responses = await Promise.all(
      [1, 2, 3].map(() =>
        request(app)
          .get(`/api/reports/${reportId}/download?format=pdf`)
          .set(authHeader(owner.token))
          .buffer(true)
          .parse((res, callback) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
            res.on('end', () => callback(null, Buffer.concat(chunks)));
          })
      )
    );
    for (const r of responses) {
      expect(r.status).toBe(200);
      expect((r.body as Buffer).subarray(0, 5).toString('utf8')).toBe('%PDF-');
      expect(Number(r.headers['content-length'])).toBe((r.body as Buffer).length);
    }

    const afterConcurrent = await testPool.query(
      "SELECT COUNT(*)::int AS cnt FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded'",
      [reportId]
    );
    expect(afterConcurrent.rows[0].cnt).toBe(3);

    // 2. Interrupted stream (emits 'close' before 'finish') -> must NOT record 'downloaded'
    const fakeRes = new EventEmitter() as any;
    fakeRes.setHeader = jest.fn();
    fakeRes.status = jest.fn().mockReturnValue(fakeRes);
    fakeRes.send = jest.fn().mockImplementation(() => {
      fakeRes.emit('close');
      return fakeRes;
    });

    await reportsController.downloadReportArtifact(
      {
        user: { userId: owner.userId },
        params: { reportId },
        query: { format: 'pdf' },
      } as any,
      fakeRes
    );

    const afterInterrupt = await testPool.query(
      "SELECT COUNT(*)::int AS cnt FROM report_audit_logs WHERE report_id = $1 AND action = 'downloaded'",
      [reportId]
    );
    expect(afterInterrupt.rows[0].cnt).toBe(3);
  });

  it('enforces per-user rate limiting (429) on GET /api/reports/:reportId/download without weakening RBAC', async () => {
    const { owner, outsider, reportId } = await createReadyReportWithPrivateStorage();
    const origDisable = process.env.DISABLE_RATE_LIMIT_FOR_TESTS;
    process.env.DISABLE_RATE_LIMIT_FOR_TESTS = 'false';

    try {
      for (let i = 0; i < 20; i++) {
        await request(app)
          .get(`/api/reports/${reportId}/download?format=pdf`)
          .set(authHeader(owner.token))
          .expect(200);
      }

      const rateLimited = await request(app)
        .get(`/api/reports/${reportId}/download?format=pdf`)
        .set(authHeader(owner.token))
        .expect(429);
      expect(rateLimited.body.error).toContain('Too many attempts');

      // Different user (outsider) still hits RBAC 403 (per-user limiter does not leak or bypass RBAC)
      await request(app)
        .get(`/api/reports/${reportId}/download?format=pdf`)
        .set(authHeader(outsider.token))
        .expect(403);
    } finally {
      process.env.DISABLE_RATE_LIMIT_FOR_TESTS = origDisable;
    }
  });
});
