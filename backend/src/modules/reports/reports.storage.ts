import crypto from 'crypto';
import { BadRequestError, NotFoundError, ServiceUnavailableError } from '../../common/errors';
import { query, queryOne } from '../../db/client';

export type ArtifactFormat = 'pdf' | 'docx';

export const MAX_ARTIFACT_SIZE_BYTES = 25 * 1024 * 1024; // 25 MiB serverless memory & BYTEA safeguard
export const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

export const ARTIFACT_MIME_TYPES: Record<ArtifactFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export interface StoredArtifact {
  format: ArtifactFormat;
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
}

export interface ReportArtifactStorage {
  uploadArtifact(params: {
    pathname: string;
    buffer: Buffer;
    format: ArtifactFormat;
  }): Promise<StoredArtifact>;
  downloadArtifact(params: { storageKey: string; expectedSha256: string }): Promise<Buffer>;
  deleteArtifacts(storageKeys: string[]): Promise<void>;
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function validateRenderedArtifactBuffer(format: ArtifactFormat, buffer: Buffer): void {
  if (!buffer || buffer.length === 0) {
    throw new BadRequestError(`Rendered ${format.toUpperCase()} buffer is empty`);
  }
  if (buffer.length > MAX_ARTIFACT_SIZE_BYTES) {
    throw new BadRequestError(`Rendered ${format.toUpperCase()} buffer exceeds maximum allowed size (${MAX_ARTIFACT_SIZE_BYTES} bytes)`);
  }
  if (format === 'pdf') {
    if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new BadRequestError('Rendered PDF output failed %PDF- signature check');
    }
    return;
  }
  if (
    buffer.length < 4 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    throw new BadRequestError('Rendered DOCX output failed PK\\x03\\x04 signature check');
  }
}

/**
 * Private PostgreSQL BYTEA storage adapter (`report_artifact_blobs`).
 * Artifacts never receive public CDN URLs and are only streamed through
 * authenticated backend RBAC + SHA-256 verification.
 */
class PostgresPrivateArtifactStorage implements ReportArtifactStorage {
  async uploadArtifact(params: {
    pathname: string;
    buffer: Buffer;
    format: ArtifactFormat;
  }): Promise<StoredArtifact> {
    validateRenderedArtifactBuffer(params.format, params.buffer);
    const sha256 = computeSha256(params.buffer);
    const mimeType = ARTIFACT_MIME_TYPES[params.format];
    const storageKey = `pg://${params.pathname}/${crypto.randomUUID()}`;

    try {
      await query(
        `INSERT INTO report_artifact_blobs (storage_key, content, size_bytes, sha256)
         VALUES ($1, $2, $3, $4)`,
        [storageKey, params.buffer, params.buffer.length, sha256]
      );
    } catch {
      throw new ServiceUnavailableError('Private artifact storage unavailable');
    }

    return {
      format: params.format,
      storageKey,
      sha256,
      sizeBytes: params.buffer.length,
      mimeType,
    };
  }

  async downloadArtifact(params: { storageKey: string; expectedSha256: string }): Promise<Buffer> {
    if (!SHA256_HEX_REGEX.test(params.expectedSha256)) {
      throw new ServiceUnavailableError('Artifact integrity metadata is malformed');
    }

    let row: { content: Buffer; sha256: string; size_bytes: number } | null;
    try {
      row = await queryOne<{ content: Buffer; sha256: string; size_bytes: number }>(
        'SELECT content, sha256, size_bytes FROM report_artifact_blobs WHERE storage_key = $1',
        [params.storageKey]
      );
    } catch {
      throw new ServiceUnavailableError('Private artifact storage unavailable');
    }

    if (!row || !row.content) {
      throw new NotFoundError('Report artifact payload not found');
    }

    if (
      !Number.isInteger(row.size_bytes) ||
      row.size_bytes <= 0 ||
      row.size_bytes > MAX_ARTIFACT_SIZE_BYTES
    ) {
      throw new ServiceUnavailableError('Artifact size metadata is invalid or exceeds limits');
    }

    const buf = Buffer.isBuffer(row.content) ? row.content : Buffer.from(row.content);
    if (buf.length !== row.size_bytes || buf.length > MAX_ARTIFACT_SIZE_BYTES) {
      throw new ServiceUnavailableError('Artifact payload size verification failed');
    }
    const actualSha = computeSha256(buf);
    if (actualSha !== params.expectedSha256 || row.sha256 !== params.expectedSha256) {
      throw new ServiceUnavailableError('Artifact SHA-256 integrity verification failed');
    }
    return buf;
  }

  async deleteArtifacts(storageKeys: string[]): Promise<void> {
    const validKeys = storageKeys.filter((k) => Boolean(k));
    if (validKeys.length === 0) return;
    await query('DELETE FROM report_artifact_blobs WHERE storage_key = ANY($1::text[])', [validKeys]);
  }
}

const defaultStorage = new PostgresPrivateArtifactStorage();
let activeStorage: ReportArtifactStorage = defaultStorage;

export function setArtifactStorageForTesting(storage: ReportArtifactStorage | null): void {
  activeStorage = storage ?? defaultStorage;
}

export function getArtifactStorage(): ReportArtifactStorage {
  return activeStorage;
}
