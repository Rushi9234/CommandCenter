import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import api, { getMe } from './api';

describe('BUG-10: Axios 401 silent refresh interceptor', () => {
  const originalAdapter = api.defaults.adapter;

  beforeEach(() => {
    localStorage.setItem('token', 'expired-token');
    localStorage.setItem('user', JSON.stringify({ user_id: 'u1' }));
    document.cookie = 'csrf_token=csrf-xyz; path=/';
  });

  afterEach(() => {
    api.defaults.adapter = originalAdapter;
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('refreshes the access token on 401, updates localStorage, and retries the original request', async () => {
    const refreshPost = vi.spyOn(axios, 'post').mockResolvedValueOnce({
      data: { success: true, data: { accessToken: 'fresh-token-123', expiresIn: 900 } },
    });

    let attempt = 0;
    api.defaults.adapter = async (config) => {
      attempt += 1;
      if (attempt === 1) {
        const err: any = new Error('Unauthorized');
        err.config = config;
        err.response = { status: 401, data: { error: 'Token expired' }, config, headers: {} };
        throw err;
      }
      return {
        data: { success: true, data: { user_id: 'u1' } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    const res = await getMe();

    expect(refreshPost).toHaveBeenCalledTimes(1);
    expect(refreshPost).toHaveBeenCalledWith(
      expect.stringContaining('/auth/refresh'),
      {},
      expect.objectContaining({
        withCredentials: true,
        headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf-xyz' }),
      })
    );
    expect(localStorage.getItem('token')).toBe('fresh-token-123');
    expect(attempt).toBe(2);
    expect(res.data.data.user_id).toBe('u1');
  });

  it('deduplicates concurrent 401 responses into a single /auth/refresh call', async () => {
    const refreshPost = vi.spyOn(axios, 'post').mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve({ data: { success: true, data: { accessToken: 'dedup-token', expiresIn: 900 } } }),
            20
          )
        )
    );

    const seenTokens: string[] = [];
    api.defaults.adapter = async (config) => {
      const auth = String(config.headers?.Authorization || '');
      if (auth === 'Bearer expired-token') {
        const err: any = new Error('Unauthorized');
        err.config = config;
        err.response = { status: 401, data: {}, config, headers: {} };
        throw err;
      }
      seenTokens.push(auth);
      return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
    };

    await Promise.all([getMe(), getMe(), getMe()]);

    expect(refreshPost).toHaveBeenCalledTimes(1);
    expect(seenTokens).toEqual(['Bearer dedup-token', 'Bearer dedup-token', 'Bearer dedup-token']);
  });

  it('clears localStorage session if /auth/refresh fails', async () => {
    vi.spyOn(axios, 'post').mockRejectedValueOnce(new Error('Refresh expired'));

    api.defaults.adapter = async (config) => {
      const err: any = new Error('Unauthorized');
      err.config = config;
      err.response = { status: 401, data: {}, config, headers: {} };
      throw err;
    };

    await expect(api.get('/auth/me', { skipAuthRedirect: false })).rejects.toThrow('Unauthorized');
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
  });
});
