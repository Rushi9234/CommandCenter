/**
 * Outbound-request guard for real-database runs. Anything that is not loopback is BLOCKED (throws) and LOGGED to
 * CC_IT_NETWORK_LOG (one JSON line per attempt) so the report can state whether anything tried to leave the machine.
 */
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';

const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);
let installed = false;

export function isLocalHost(host: unknown): boolean {
  if (typeof host !== 'string' || !host) return true; // no host => unix socket / defaults to localhost
  return LOCAL.has(host.toLowerCase());
}

function record(kind: string, target: string) {
  const line = JSON.stringify({ at: new Date().toISOString(), kind, target });
  const file = process.env.CC_IT_NETWORK_LOG;
  if (file) {
    try {
      fs.appendFileSync(file, line + '\n');
    } catch {
      /* logging must never break a run */
    }
  }
}

export function installNetworkGuard(): void {
  if (installed) return;
  installed = true;

  const origConnect = net.Socket.prototype.connect as any;
  (net.Socket.prototype as any).connect = function (...args: any[]) {
    const first = args[0];
    const host = typeof first === 'object' && first ? first.host : typeof args[1] === 'string' ? args[1] : undefined;
    const isPath = typeof first === 'object' && first && first.path;
    if (!isPath && !isLocalHost(host)) {
      record('net.connect', String(host));
      throw new Error(`NETWORK GUARD: blocked outbound connection to non-local host "${host}"`);
    }
    return origConnect.apply(this, args);
  };

  for (const mod of [http, https] as any[]) {
    for (const fn of ['request', 'get']) {
      const orig = mod[fn];
      mod[fn] = function (...args: any[]) {
        const a = args[0];
        let host: string | undefined;
        if (typeof a === 'string') {
          try {
            host = new URL(a).hostname;
          } catch {
            host = undefined;
          }
        } else if (a instanceof URL) host = a.hostname;
        else if (a && typeof a === 'object') host = a.hostname || (typeof a.host === 'string' ? a.host.split(':')[0] : undefined);
        if (!isLocalHost(host)) {
          record(`${mod === https ? 'https' : 'http'}.${fn}`, String(host));
          throw new Error(`NETWORK GUARD: blocked outbound ${fn} to non-local host "${host}"`);
        }
        return orig.apply(this, args);
      };
    }
  }

  const origFetch = (globalThis as any).fetch;
  if (typeof origFetch === 'function') {
    (globalThis as any).fetch = async (input: any, init?: any) => {
      let host: string | undefined;
      try {
        host = new URL(typeof input === 'string' ? input : input?.url ?? String(input)).hostname;
      } catch {
        host = undefined;
      }
      if (!isLocalHost(host)) {
        record('fetch', String(host));
        throw new Error(`NETWORK GUARD: blocked outbound fetch to non-local host "${host}"`);
      }
      return origFetch(input, init);
    };
  }
}
