import crypto from 'crypto';
import { authRepository } from '../src/modules/auth/auth.repository';
import { hashToken } from '../src/modules/auth/jwt';
import { query, queryOne } from '../src/db/client';
import { resetDatabase, closeTestPool } from './utils/db';
import { registerAndLogin } from './utils/fixtures';

jest.setTimeout(120000);

describe('P0.4 Phase 1: refresh-token families & atomic rotation (PostgreSQL integration)', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await closeTestPool();
  });

  it('rotates an active token into the same family and records parent/replacement links', async () => {
    const { userId } = await registerAndLogin('rot_user');
    const familyId = crypto.randomUUID();
    const raw1 = crypto.randomBytes(32).toString('hex');
    const raw2 = crypto.randomBytes(32).toString('hex');
    const future = new Date(Date.now() + 60 * 60 * 1000);

    const t1 = await authRepository.createRefreshToken(userId, hashToken(raw1), future, familyId);
    const result = await authRepository.rotateRefreshTokenAtomic(hashToken(raw1), hashToken(raw2), future);

    expect(result.status).toBe('rotated');
    if (result.status !== 'rotated') return;

    expect(result.token.family_id).toBe(familyId);
    expect(result.token.parent_token_id).toBe(t1.token_id);

    const oldRow = await queryOne<any>('SELECT * FROM refresh_tokens WHERE token_id = $1', [t1.token_id]);
    expect(oldRow.revoked_at).not.toBeNull();
    expect(oldRow.revocation_reason).toBe('rotated');
    expect(oldRow.replaced_by_token_id).toBe(result.token.token_id);
  });

  it('handles concurrent reuse atomically and revokes only the compromised family', async () => {
    const { userId } = await registerAndLogin('reuse_user');
    const familyA = crypto.randomUUID();
    const familyB = crypto.randomUUID();
    const rawA1 = crypto.randomBytes(32).toString('hex');
    const rawB1 = crypto.randomBytes(32).toString('hex');
    const future = new Date(Date.now() + 60 * 60 * 1000);

    await authRepository.createRefreshToken(userId, hashToken(rawA1), future, familyA);
    const tokenB = await authRepository.createRefreshToken(userId, hashToken(rawB1), future, familyB);

    const [r1, r2] = await Promise.all([
      authRepository.rotateRefreshTokenAtomic(
        hashToken(rawA1),
        hashToken(crypto.randomBytes(32).toString('hex')),
        future
      ),
      authRepository.rotateRefreshTokenAtomic(
        hashToken(rawA1),
        hashToken(crypto.randomBytes(32).toString('hex')),
        future
      ),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual(['reuse_detected', 'rotated']);

    const familyAActive = await query<any>(
      'SELECT * FROM refresh_tokens WHERE family_id = $1 AND revoked_at IS NULL',
      [familyA]
    );
    expect(familyAActive.length).toBe(0);

    const familyAReuseRows = await query<any>(
      "SELECT * FROM refresh_tokens WHERE family_id = $1 AND revocation_reason = 'reuse_detected'",
      [familyA]
    );
    expect(familyAReuseRows.length).toBe(1);

    const familyBRow = await queryOne<any>('SELECT * FROM refresh_tokens WHERE token_id = $1', [tokenB.token_id]);
    expect(familyBRow.revoked_at).toBeNull();
  });

  it('rejects expired tokens without classifying them as reuse', async () => {
    const { userId } = await registerAndLogin('expired_user');
    const familyId = crypto.randomUUID();
    const raw = crypto.randomBytes(32).toString('hex');
    const past = new Date(Date.now() - 60 * 1000);

    await authRepository.createRefreshToken(userId, hashToken(raw), past, familyId);
    const result = await authRepository.rotateRefreshTokenAtomic(
      hashToken(raw),
      hashToken(crypto.randomBytes(32).toString('hex')),
      new Date(Date.now() + 60 * 60 * 1000)
    );

    expect(result.status).toBe('expired');
  });

  it('does not classify logout-revoked or user-revoked tokens as reuse attacks', async () => {
    const { userId } = await registerAndLogin('logout_user');
    const future = new Date(Date.now() + 60 * 60 * 1000);

    const familyLogout = crypto.randomUUID();
    const rawLogout = crypto.randomBytes(32).toString('hex');
    await authRepository.createRefreshToken(userId, hashToken(rawLogout), future, familyLogout);
    await authRepository.revokeSessionFamily(familyLogout, 'logout');

    const resLogout = await authRepository.rotateRefreshTokenAtomic(
      hashToken(rawLogout),
      hashToken(crypto.randomBytes(32).toString('hex')),
      future
    );
    expect(resLogout.status).toBe('revoked');

    const familyUserRevoked = crypto.randomUUID();
    const rawUserRevoked = crypto.randomBytes(32).toString('hex');
    const userRevokedRow = await authRepository.createRefreshToken(
      userId,
      hashToken(rawUserRevoked),
      future,
      familyUserRevoked
    );
    await authRepository.revokeRefreshTokenForUser(userRevokedRow.token_id, userId);

    const resUserRevoked = await authRepository.rotateRefreshTokenAtomic(
      hashToken(rawUserRevoked),
      hashToken(crypto.randomBytes(32).toString('hex')),
      future
    );
    expect(resUserRevoked.status).toBe('revoked');
  });

  it('cleanup retains unexpired rotated tokens while removing logout-revoked tokens', async () => {
    const { userId } = await registerAndLogin('cleanup_user');
    const future = new Date(Date.now() + 60 * 60 * 1000);

    const famRotated = crypto.randomUUID();
    const rawR1 = crypto.randomBytes(32).toString('hex');
    const rawR2 = crypto.randomBytes(32).toString('hex');
    const r1 = await authRepository.createRefreshToken(userId, hashToken(rawR1), future, famRotated);
    await authRepository.rotateRefreshTokenAtomic(hashToken(rawR1), hashToken(rawR2), future);

    const famLogout = crypto.randomUUID();
    const rawL = crypto.randomBytes(32).toString('hex');
    const l1 = await authRepository.createRefreshToken(userId, hashToken(rawL), future, famLogout);
    await authRepository.revokeSessionFamily(famLogout, 'logout');

    await authRepository.deleteExpiredRefreshTokens();

    const r1After = await queryOne<any>('SELECT * FROM refresh_tokens WHERE token_id = $1', [r1.token_id]);
    const l1After = await queryOne<any>('SELECT * FROM refresh_tokens WHERE token_id = $1', [l1.token_id]);
    expect(r1After).not.toBeNull();
    expect(l1After).toBeNull();
  });
});
