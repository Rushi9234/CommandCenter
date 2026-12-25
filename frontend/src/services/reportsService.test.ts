import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AxiosRequestConfig } from 'axios';
import api from './api';
import * as reportsService from './reportsService';

describe('reportsService', () => {
  const originalAdapter = api.defaults.adapter;
  let capturedConfigs: AxiosRequestConfig[] = [];

  beforeEach(() => {
    capturedConfigs = [];
    localStorage.setItem('token', 'test-jwt-token');
    document.cookie = 'csrf_token=csrf-test; path=/';
  });

  afterEach(() => {
    api.defaults.adapter = originalAdapter;
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function mockAdapter(responseData: unknown, headers: Record<string, string> = {}) {
    api.defaults.adapter = async (config) => {
      capturedConfigs.push(config);
      return {
        data: responseData,
        status: 200,
        statusText: 'OK',
        headers,
        config,
      };
    };
  }

  it('constructs listReports, createReport, getReport, updateReportInputs, getReportStatus, getReviewQueue, and getReportReviews requests', async () => {
    mockAdapter({ success: true, data: [] });
    await reportsService.listReports({ scope: 'team', status: 'ready', limit: 10, offset: 0 });
    expect(capturedConfigs[0].method).toBe('get');
    expect(capturedConfigs[0].url).toBe('/reports');
    expect(capturedConfigs[0].params).toEqual({ scope: 'team', status: 'ready', limit: 10, offset: 0 });

    mockAdapter({ success: true, data: { report_id: 'r1' } });
    await reportsService.createReport({
      scopeType: 'team',
      teamId: 't1',
      title: 'Weekly Report',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-07',
    });
    expect(capturedConfigs[1].method).toBe('post');
    expect(capturedConfigs[1].url).toBe('/reports');

    await reportsService.getReport('r1');
    expect(capturedConfigs[2].method).toBe('get');
    expect(capturedConfigs[2].url).toBe('/reports/r1');

    await reportsService.updateReportInputs('r1', { abstractNote: 'Updated abstract note text' });
    expect(capturedConfigs[3].method).toBe('patch');
    expect(capturedConfigs[3].url).toBe('/reports/r1/inputs');

    await reportsService.getReportStatus('r1');
    expect(capturedConfigs[4].method).toBe('get');
    expect(capturedConfigs[4].url).toBe('/reports/r1/status');

    await reportsService.getReviewQueue({ status: 'submitted', limit: 20 });
    expect(capturedConfigs[5].method).toBe('get');
    expect(capturedConfigs[5].url).toBe('/reports/review-queue');
    expect(capturedConfigs[5].params).toEqual({ status: 'submitted', limit: 20 });

    await reportsService.getReportReviews('r1');
    expect(capturedConfigs[6].method).toBe('get');
    expect(capturedConfigs[6].url).toBe('/reports/r1/reviews');
  });

  it('sends Idempotency-Key via crypto.randomUUID() and preserves explicit retry keys on generate, submit, review, and revise', async () => {
    const uuidSpy = vi.spyOn(crypto, 'randomUUID').mockReturnValue('11111111-1111-4111-8111-111111111111');
    mockAdapter({ success: true, data: { report: { report_id: 'r1' }, review: { review_id: 'rev1' } }, replayed: false });

    await reportsService.generateReport('r1');
    expect(capturedConfigs[0].headers?.['Idempotency-Key']).toBe('11111111-1111-4111-8111-111111111111');

    await reportsService.generateReport('r1', 'explicit-retry-key');
    expect(capturedConfigs[1].headers?.['Idempotency-Key']).toBe('explicit-retry-key');

    await reportsService.submitReport('r1', { note: 'Ready' }, 'submit-key-1');
    expect(capturedConfigs[2].url).toBe('/reports/r1/submit');
    expect(capturedConfigs[2].headers?.['Idempotency-Key']).toBe('submit-key-1');

    await reportsService.reviewReport('r1', { decision: 'approved', comments: 'LGTM' }, 'review-key-1');
    expect(capturedConfigs[3].url).toBe('/reports/r1/review');
    expect(capturedConfigs[3].headers?.['Idempotency-Key']).toBe('review-key-1');

    await reportsService.reviseReport('r1', { reSnapshotWorkspace: true }, 'revise-key-1');
    expect(capturedConfigs[4].url).toBe('/reports/r1/revise');
    expect(capturedConfigs[4].headers?.['Idempotency-Key']).toBe('revise-key-1');

    expect(uuidSpy).toHaveBeenCalledTimes(1);
  });

  it('downloads PDF/DOCX blobs with 60s timeout, Content-Disposition filename parsing, and safe URL cleanup', async () => {
    const pdfBlob = new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' });
    mockAdapter(pdfBlob, { 'content-disposition': 'attachment; filename="report-r1-v2.pdf"' });

    const createObjectUrlSpy = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectUrlSpy = vi.fn();
    window.URL.createObjectURL = createObjectUrlSpy;
    window.URL.revokeObjectURL = revokeObjectUrlSpy;

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const result = await reportsService.downloadReport('r1', 'pdf');

    expect(capturedConfigs[0].url).toBe('/reports/r1/download');
    expect(capturedConfigs[0].params).toEqual({ format: 'pdf' });
    expect(capturedConfigs[0].responseType).toBe('blob');
    expect(capturedConfigs[0].timeout).toBe(60000);
    expect(result.filename).toBe('report-r1-v2.pdf');
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-url');
  });

  it('parses JSON error bodies returned as Blob responses on download failures', async () => {
    const errorBlob = new Blob([JSON.stringify({ error: 'Artifact checksum mismatch' })], {
      type: 'application/json',
    });
    api.defaults.adapter = async (config) => {
      const err: any = new Error('Request failed with status code 503');
      err.config = config;
      err.response = { status: 503, data: errorBlob, headers: {}, config };
      throw err;
    };

    await expect(reportsService.downloadReport('r1', 'pdf')).rejects.toMatchObject({
      response: {
        status: 503,
        data: { error: 'Artifact checksum mismatch' },
      },
    });
  });
});
