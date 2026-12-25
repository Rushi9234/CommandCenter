import crypto from 'crypto';
import { env } from '../../config/env';
import { ServiceUnavailableError } from '../../common/errors';
import { getLogger } from '../../common/logging/loggerFactory';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_ENCRYPTED_PREFIX = 'enc:v1.';
const RECOVERY_HASH_PREFIX = 'sha256:';

function getTotpEncryptionKey(): Buffer {
  const rawKey = env.totpEncryptionKey;
  if (!rawKey) {
    if (process.env.NODE_ENV === 'test') {
      return crypto.createHash('sha256').update('test-only-totp-encryption-key-32-chars').digest();
    }
    throw new ServiceUnavailableError('TOTP_ENCRYPTION_KEY is not configured');
  }
  if (rawKey.length < 32 && process.env.NODE_ENV !== 'test') {
    throw new ServiceUnavailableError('TOTP_ENCRYPTION_KEY must be at least 32 characters');
  }
  return crypto.createHash('sha256').update(rawKey).digest();
}

export function isEncryptedTotpSecret(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(TOTP_ENCRYPTED_PREFIX);
}

/**
 * Encrypts a Base32 TOTP secret using AES-256-GCM.
 * Format: enc:v1.<iv>.<ciphertext>.<authTag> (base64url segments).
 */
export function encryptTotpSecret(plaintextSecret: string): string {
  const key = getTotpEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintextSecret, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${TOTP_ENCRYPTED_PREFIX}${iv.toString('base64url')}.${ciphertext.toString('base64url')}.${authTag.toString('base64url')}`;
}

/**
 * Decrypts a stored TOTP secret.
 * - `enc:v1.*` values are authenticated and decrypted via AES-256-GCM; fails closed on error.
 * - Legacy plaintext values are supported temporarily to avoid silently invalidating existing
 *   enrollments; logs a warning until migrated via a planned backfill.
 */
export function decryptTotpSecret(stored: string): string {
  if (!stored || typeof stored !== 'string') {
    throw new ServiceUnavailableError('TOTP secret is unavailable');
  }

  if (!isEncryptedTotpSecret(stored)) {
    getLogger().warn('Encountered legacy plaintext TOTP secret; backfill encryption recommended', {
      event: 'auth.totp_legacy_plaintext_secret',
    });
    return stored;
  }

  const key = getTotpEncryptionKey();
  const payload = stored.slice(TOTP_ENCRYPTED_PREFIX.length);
  const parts = payload.split('.');
  if (parts.length !== 3) {
    throw new ServiceUnavailableError('Failed to decrypt TOTP secret');
  }

  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const ciphertext = Buffer.from(parts[1], 'base64url');
    const authTag = Buffer.from(parts[2], 'base64url');
    if (iv.length !== 12 || authTag.length !== 16) {
      throw new Error('Invalid GCM segment lengths');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new ServiceUnavailableError('Failed to decrypt TOTP secret');
  }
}

export function normalizeRecoveryCode(code: string): string {
  return String(code || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .trim();
}

/**
 * Hashes a recovery code with SHA-256 domain-separated by userId so identical
 * codes across different accounts never share the same stored digest.
 */
export function hashRecoveryCode(code: string, userId: string): string {
  const normalized = normalizeRecoveryCode(code);
  const digest = crypto
    .createHash('sha256')
    .update(`totp-recovery:v1:${userId}:${normalized}`)
    .digest('hex');
  return `${RECOVERY_HASH_PREFIX}${digest}`;
}

export function hashRecoveryCodes(codes: string[], userId: string): string[] {
  return codes.map((code) => hashRecoveryCode(code, userId));
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies a submitted recovery code against stored codes (hashed `sha256:*` or legacy plaintext)
 * and returns the remaining unused codes so single-use consumption can be persisted atomically.
 */
export function consumeRecoveryCode(
  storedCodes: unknown,
  submittedCode: string,
  userId: string
): { valid: boolean; remaining: string[] } {
  const list: string[] = Array.isArray(storedCodes)
    ? storedCodes.filter((c): c is string => typeof c === 'string')
    : [];
  const normalized = normalizeRecoveryCode(submittedCode);
  if (!normalized || list.length === 0) {
    return { valid: false, remaining: list };
  }

  const submittedHash = hashRecoveryCode(normalized, userId);
  const matchIndex = list.findIndex((entry) => {
    if (entry.startsWith(RECOVERY_HASH_PREFIX)) {
      return timingSafeStringEqual(entry, submittedHash);
    }
    // Legacy plaintext recovery code support (avoid silently locking out existing enrolled users)
    return timingSafeStringEqual(normalizeRecoveryCode(entry), normalized);
  });

  if (matchIndex === -1) {
    return { valid: false, remaining: list };
  }

  const remaining = list.filter((_, idx) => idx !== matchIndex);
  return { valid: true, remaining };
}

export function generateTotpSecret(bytes = 20): string {
  const buf = crypto.randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(secret: string): Buffer {
  const clean = (secret || '').toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  if (!clean || !/^[A-Z2-7]+$/.test(clean)) {
    throw new Error('Invalid Base32 TOTP secret');
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret: string, timeStepOffset = 0): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}

export function verifyTotpCode(secret: string, code: string): boolean {
  return verifyTotpCodeWithStep(secret, code).valid;
}

export function verifyTotpCodeWithStep(secret: string, code: string): { valid: boolean; step: number | null } {
  const clean = (code || '').trim();
  if (!/^\d{6}$/.test(clean)) return { valid: false, step: null };
  const baseCounter = Math.floor(Date.now() / 1000 / 30);
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return { valid: true, step: baseCounter + offset };
    }
  }
  return { valid: false, step: null };
}

export function buildTotpUri(secret: string, email: string, issuer = 'CommandCenter'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function generateRecoveryCodes(count = 6): string[] {
  return Array.from({ length: count }, () => crypto.randomBytes(4).toString('hex').toUpperCase());
}
