import { describe, it, expect } from 'vitest';
import vercelConfig from '../../vercel.json';
import { getApiBaseUrl } from './api';

describe('Same-origin /api proxy configuration', () => {
  it('resolves getApiBaseUrl to /api for default, /api, and /api/', () => {
    expect(getApiBaseUrl(undefined)).toBe('/api');
    expect(getApiBaseUrl('')).toBe('/api');
    expect(getApiBaseUrl('/api')).toBe('/api');
    expect(getApiBaseUrl('/api/')).toBe('/api');
  });

  it('still supports explicit external VITE_API_URL overrides with normalization', () => {
    expect(getApiBaseUrl('https://api.example.com')).toBe('https://api.example.com/api');
    expect(getApiBaseUrl('https://api.example.com/')).toBe('https://api.example.com/api');
    expect(getApiBaseUrl('https://api.example.com/api/')).toBe('https://api.example.com/api');
  });

  it('configures /api/:path* rewrite before the SPA fallback rewrite in vercel.json', () => {
    const rewrites = vercelConfig.rewrites;
    expect(Array.isArray(rewrites)).toBe(true);

    const apiIndex = rewrites.findIndex(
      (r) =>
        r.source === '/api/:path*' &&
        r.destination === 'https://commandcenter-backend.vercel.app/api/:path*'
    );
    const spaIndex = rewrites.findIndex(
      (r) => r.source === '/(.*)' && r.destination === '/index.html'
    );

    expect(apiIndex).toBeGreaterThanOrEqual(0);
    expect(spaIndex).toBeGreaterThan(apiIndex);
  });
});
