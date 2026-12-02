import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import { translatePgError } from '../src/common/middleware/errorHandler';

jest.setTimeout(120000);

describe('DATA-06: FK Violations and Date Validation Hardening', () => {
  let user: { token: string; userId: string };

  beforeEach(async () => {
    await resetDatabase();
    user = await registerAndLogin('fk_test_user');
  });

  afterAll(async () => {
    await closeTestPool();
    await pgPool.end();
  });

  describe('translatePgError mapping', () => {
    it('translates 23503 missing parent into NotFoundError (404)', () => {
      const err = {
        code: '23503',
        detail: 'Key (team_id)=(1234) is not present in table "teams".',
      };
      const translated = translatePgError(err);
      expect(translated).not.toBeNull();
      expect(translated!.status).toBe(404);
      expect(translated!.message).toBe('Referenced team does not exist');
    });

    it('translates 23503 still referenced into ConflictError (409)', () => {
      const err = {
        code: '23503',
        detail: 'Key (project_id)=(1234) is still referenced from table "tasks".',
      };
      const translated = translatePgError(err);
      expect(translated).not.toBeNull();
      expect(translated!.status).toBe(409);
      expect(translated!.message).toBe('This action cannot be completed because related tasks still exist');
    });

    it('translates 22007 and 22008 datetime format errors into BadRequestError (400)', () => {
      const err1 = { code: '22007' };
      const err2 = { code: '22008' };
      expect(translatePgError(err1)?.status).toBe(400);
      expect(translatePgError(err2)?.status).toBe(400);
      expect(translatePgError(err1)?.message).toBe('One or more date values in this request are invalid');
    });

    it('translates 22P02 invalid identifier into BadRequestError (400)', () => {
      const err = { code: '22P02' };
      const translated = translatePgError(err);
      expect(translated?.status).toBe(400);
      expect(translated?.message).toBe('One or more identifiers in this request are invalid');
    });

    it('translates 23505 duplicate key into ConflictError (409)', () => {
      const err = { code: '23505' };
      const translated = translatePgError(err);
      expect(translated?.status).toBe(409);
      expect(translated?.message).toBe('This request conflicts with an existing record');
    });
  });

  describe('HTTP Date validation', () => {
    it('rejects invalid date format in project creation with 400 Bad Request', async () => {
      const res = await request(app)
        .post('/api/projects')
        .set(authHeader(user.token))
        .send({
          projectName: 'Invalid Date Project',
          deadline: 'not-a-valid-date',
        })
        .expect(400);

      expect(res.body.error).toMatch(/Invalid date format/i);
    });

    it('rejects invalid targetDate in goal creation with 400 Bad Request', async () => {
      const res = await request(app)
        .post('/api/goals')
        .set(authHeader(user.token))
        .send({
          title: 'Goal with bad date',
          goalType: 'milestone',
          targetDate: 'not-a-date',
        })
        .expect(400);

      expect(res.body.error).toMatch(/Invalid date format/i);
    });

    it('accepts valid ISO date strings in project creation', async () => {
      const res = await request(app)
        .post('/api/projects')
        .set(authHeader(user.token))
        .send({
          projectName: 'Valid Date Project',
          deadline: '2026-12-31T23:59:59.000Z',
        })
        .expect(201);

      expect(res.body.data).toBeDefined();
      expect(res.body.data.project_name).toBe('Valid Date Project');
    });
  });
});
