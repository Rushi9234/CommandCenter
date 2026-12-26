import { Client, Receiver } from '@upstash/qstash';
import { env } from '../../config/env';
import { UnauthorizedError } from '../../common/errors';

export interface QStashPublishResult {
  messageId: string;
}

export interface QStashDispatcher {
  publishJob(params: {
    destinationPath: string;
    payload: Record<string, any>;
    deduplicationId: string;
  }): Promise<QStashPublishResult>;
}

export const REPORT_WORKER_PATH = '/api/internal/jobs/report-worker';

export function buildQStashWorkerUrl(destinationPath: string = REPORT_WORKER_PATH): string {
  const baseUrl = env.backendPublicUrl.replace(/\/+$/, '');
  return `${baseUrl}${destinationPath.startsWith('/') ? '' : '/'}${destinationPath}`;
}

const defaultQStashDispatcher: QStashDispatcher = {
  async publishJob({ destinationPath, payload, deduplicationId }) {
    if (!env.qstashToken) {
      throw new Error('QSTASH_TOKEN is not configured');
    }
    const client = new Client({
      token: env.qstashToken,
      baseUrl: env.qstashUrl || undefined,
    });
    const targetUrl = buildQStashWorkerUrl(destinationPath);
    const bypassSecret = env.vercelAutomationBypassSecret?.trim();
    const res = await client.publishJSON({
      url: targetUrl,
      body: payload,
      deduplicationId,
      retries: 3,
      ...(bypassSecret ? { headers: { 'x-vercel-protection-bypass': bypassSecret } } : {}),
    });
    return { messageId: res.messageId };
  },
};

let activeDispatcher: QStashDispatcher = defaultQStashDispatcher;

export function setQStashDispatcherForTesting(dispatcher: QStashDispatcher | null) {
  activeDispatcher = dispatcher ?? defaultQStashDispatcher;
}

export function getQStashDispatcher(): QStashDispatcher {
  return activeDispatcher;
}

export async function verifyQStashSignature(params: {
  signature: string | undefined;
  rawBody: string;
  url?: string;
}): Promise<void> {
  if (!env.qstashCurrentSigningKey || !env.qstashNextSigningKey) {
    throw new UnauthorizedError('QStash signing keys are not configured');
  }
  if (!params.signature) {
    throw new UnauthorizedError('Missing Upstash-Signature header');
  }

  const receiver = new Receiver({
    currentSigningKey: env.qstashCurrentSigningKey,
    nextSigningKey: env.qstashNextSigningKey,
  });

  let isValid = false;
  try {
    isValid = await receiver.verify({
      signature: params.signature,
      body: params.rawBody,
      url: params.url,
    });
  } catch {
    throw new UnauthorizedError('Invalid Upstash-Signature');
  }

  if (!isValid) {
    throw new UnauthorizedError('Invalid Upstash-Signature');
  }
}
