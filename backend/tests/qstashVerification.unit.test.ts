import crypto from 'crypto';
import { env } from '../src/config/env';
import {
  REPORT_WORKER_PATH,
  buildQStashWorkerUrl,
  verifyQStashSignature,
} from '../src/modules/reports/reports.qstash';
import { handleQStashWorker } from '../src/modules/reports/reports.controller';
import { reportsJobsService } from '../src/modules/reports/reports.jobs.service';
import { UnauthorizedError } from '../src/common/errors';

function signQStashBody(params: { signingKey: string; url: string; rawBody: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const bodyHash = crypto.createHash('sha256').update(params.rawBody).digest('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: 'Upstash',
      sub: params.url,
      exp: now + 300,
      nbf: now - 5,
      iat: now,
      jti: `jti_${now}`,
      body: bodyHash,
    })
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', params.signingKey)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

describe('QStash canonical URL signature verification (BUG-4)', () => {
  const originalCurrent = env.qstashCurrentSigningKey;
  const originalNext = env.qstashNextSigningKey;
  const originalBaseUrl = env.backendPublicUrl;
  const currentKey = 'sig_current_test_key_for_qstash';
  const nextKey = 'sig_next_test_key_for_qstash';

  beforeEach(() => {
    env.qstashCurrentSigningKey = currentKey;
    env.qstashNextSigningKey = nextKey;
    env.backendPublicUrl = 'https://commandcenter-backend.example.com/';
  });

  afterEach(() => {
    env.qstashCurrentSigningKey = originalCurrent;
    env.qstashNextSigningKey = originalNext;
    env.backendPublicUrl = originalBaseUrl;
    jest.restoreAllMocks();
  });

  it('builds the canonical worker URL without duplicate slashes', () => {
    expect(buildQStashWorkerUrl()).toBe(`https://commandcenter-backend.example.com${REPORT_WORKER_PATH}`);
  });

  it('accepts a valid signature matching the canonical URL', async () => {
    const rawBody = JSON.stringify({ jobId: 'job-123' });
    const canonicalUrl = buildQStashWorkerUrl();
    const signature = signQStashBody({ signingKey: currentKey, url: canonicalUrl, rawBody });

    await expect(
      verifyQStashSignature({ signature, rawBody, url: canonicalUrl })
    ).resolves.toBeUndefined();
  });

  it('rejects an invalid signature', async () => {
    const rawBody = JSON.stringify({ jobId: 'job-123' });
    await expect(
      verifyQStashSignature({
        signature: 'invalid.jwt.signature',
        rawBody,
        url: buildQStashWorkerUrl(),
      })
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('rejects a valid signature when the signed URL mismatches the canonical URL', async () => {
    const rawBody = JSON.stringify({ jobId: 'job-123' });
    const wrongUrl = 'https://evil.example.com/api/internal/jobs/report-worker';
    const signature = signQStashBody({ signingKey: currentKey, url: wrongUrl, rawBody });

    await expect(
      verifyQStashSignature({
        signature,
        rawBody,
        url: buildQStashWorkerUrl(),
      })
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('enforces canonical URL binding inside handleQStashWorker', async () => {
    const rawBody = JSON.stringify({ jobId: 'job-456' });
    const processSpy = jest.spyOn(reportsJobsService, 'processWorkerJob').mockResolvedValue({ processed: true } as any);

    const wrongSignature = signQStashBody({
      signingKey: currentKey,
      url: 'https://other-host.example.com/api/internal/jobs/report-worker',
      rawBody,
    });
    const badReq: any = {
      rawBody,
      body: { jobId: 'job-456' },
      header: (name: string) => (name.toLowerCase() === 'upstash-signature' ? wrongSignature : undefined),
    };
    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };

    await expect(handleQStashWorker(badReq, res)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(processSpy).not.toHaveBeenCalled();

    const validSignature = signQStashBody({
      signingKey: currentKey,
      url: buildQStashWorkerUrl(),
      rawBody,
    });
    const goodReq: any = {
      rawBody,
      body: { jobId: 'job-456' },
      header: (name: string) => (name.toLowerCase() === 'upstash-signature' ? validSignature : undefined),
    };
    await handleQStashWorker(goodReq, res);
    expect(processSpy).toHaveBeenCalledWith({ jobId: 'job-456' });
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
