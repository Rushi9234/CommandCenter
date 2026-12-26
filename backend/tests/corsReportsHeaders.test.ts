import request from 'supertest';
import { app } from '../src/app';

describe('Reports CORS Preflight & Exposed Headers', () => {
  const allowedOrigin = 'https://commandcenter-sand.vercel.app';
  const localOrigin = 'http://localhost:5173';
  const evilOrigin = 'https://commandcenter-evil.vercel.app';
  const reportId = '00000000-0000-0000-0000-000000000000';

  it.each(['generate', 'submit', 'review', 'revise'])(
    'allows Idempotency-Key on OPTIONS preflight for /api/reports/:reportId/%s from production origin',
    async (action) => {
      const res = await request(app)
        .options(`/api/reports/${reportId}/${action}`)
        .set('Origin', allowedOrigin)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'Content-Type, Authorization, X-CSRF-Token, Idempotency-Key');

      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(allowedOrigin);
      expect(res.headers['access-control-allow-credentials']).toBe('true');

      const allowHeaders = String(res.headers['access-control-allow-headers'] || '').toLowerCase();
      expect(allowHeaders).toContain('content-type');
      expect(allowHeaders).toContain('authorization');
      expect(allowHeaders).toContain('x-csrf-token');
      expect(allowHeaders).toContain('idempotency-key');

      const exposeHeaders = String(res.headers['access-control-expose-headers'] || '').toLowerCase();
      expect(exposeHeaders).toContain('content-disposition');
    }
  );

  it('allows Idempotency-Key on OPTIONS preflight from local dev origin', async () => {
    const res = await request(app)
      .options(`/api/reports/${reportId}/generate`)
      .set('Origin', localOrigin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Idempotency-Key');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(localOrigin);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(String(res.headers['access-control-allow-headers'] || '').toLowerCase()).toContain('idempotency-key');
  });

  it('exposes Content-Disposition on cross-origin download responses from allowed origin', async () => {
    const res = await request(app)
      .get(`/api/reports/${reportId}/download?format=pdf`)
      .set('Origin', allowedOrigin);

    expect(res.status).toBe(401);
    expect(res.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(String(res.headers['access-control-expose-headers'] || '').toLowerCase()).toContain('content-disposition');
  });

  it('rejects disallowed origins without wildcard fallback', async () => {
    const res = await request(app)
      .options(`/api/reports/${reportId}/generate`)
      .set('Origin', evilOrigin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Idempotency-Key');

    expect(res.status).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
  });
});
