import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { AppError } from '../lib/errors.js';

/**
 * Outbound HTTP for the Provider Adapter, hardened against SSRF:
 *  - http/https only, no embedded credentials, no redirects followed
 *  - every resolved IP is checked AT CONNECT TIME (defeats DNS rebinding); private, loopback, link-local,
 *    metadata and reserved ranges are refused unless host:port is explicitly allow-listed (local demo providers)
 *  - hard timeout and response size cap
 */

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPrivateIp(mapped[1]);
    return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
  }
  return true;
}

export interface SafeFetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxBytes: number;
  privateAllowlist: string[];
}

export interface SafeFetchResult {
  status: number;
  headers: Record<string, string>;
  text: string;
  latencyMs: number;
}

function hostKey(url: URL) {
  return `${url.hostname}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`;
}

export function assertUrlAllowed(raw: string, privateAllowlist: string[]): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError('SSRF_BLOCKED', 'Endpoint is not a valid URL', 400);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new AppError('SSRF_BLOCKED', 'Only http(s) endpoints are allowed', 400);
  if (url.username || url.password) throw new AppError('SSRF_BLOCKED', 'Credentials in URLs are not allowed; use the credential field', 400);
  const allowPrivate = privateAllowlist.includes(hostKey(url));
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateIp(host) && !allowPrivate) {
    throw new AppError('SSRF_BLOCKED', `Endpoint resolves to a private or reserved address (${host})`, 400);
  }
  if (!allowPrivate && ['localhost', 'metadata.google.internal'].includes(host.toLowerCase())) {
    throw new AppError('SSRF_BLOCKED', `Endpoint host ${host} is not allowed`, 400);
  }
  return url;
}

export async function safeFetch(raw: string, opts: SafeFetchOptions): Promise<SafeFetchResult> {
  const url = assertUrlAllowed(raw, opts.privateAllowlist);
  const allowPrivate = opts.privateAllowlist.includes(hostKey(url));

  const dispatcher = new Agent({
    connect: {
      lookup(hostname, options, cb) {
        dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
          if (err) return cb(err, '' as any, 0);
          const list = addresses as dns.LookupAddress[];
          const bad = list.find((a) => isPrivateIp(a.address));
          if (bad && !allowPrivate) {
            return cb(Object.assign(new Error(`SSRF_BLOCKED: ${hostname} resolved to ${bad.address}`), { code: 'SSRF_BLOCKED' }), '' as any, 0);
          }
          if ((options as any).all) return cb(null, list as any);
          return cb(null, list[0].address, list[0].family);
        });
      },
    },
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  const started = Date.now();
  try {
    const res = await undiciFetch(url, {
      method: opts.method ?? 'GET',
      headers: opts.headers,
      body: opts.body,
      redirect: 'manual',
      signal: controller.signal,
      dispatcher,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new AppError('SSRF_BLOCKED', 'Upstream redirects are not followed', 502);
    }
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > opts.maxBytes) {
          controller.abort();
          throw new AppError('UPSTREAM_INVALID', `Upstream response exceeded ${opts.maxBytes} bytes`, 502);
        }
        chunks.push(value);
      }
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    return { status: res.status, headers, text: Buffer.concat(chunks).toString('utf8'), latencyMs: Date.now() - started };
  } catch (e: any) {
    if (e instanceof AppError) throw e;
    if (controller.signal.aborted) throw new AppError('UPSTREAM_TIMEOUT', `Upstream did not respond within ${opts.timeoutMs} ms`, 504);
    const msg = String(e?.cause?.message ?? e?.message ?? e);
    if (msg.includes('SSRF_BLOCKED')) throw new AppError('SSRF_BLOCKED', msg.replace('SSRF_BLOCKED: ', ''), 400);
    throw new AppError('UPSTREAM_ERROR', `Upstream unreachable: ${msg}`, 502);
  } finally {
    clearTimeout(timer);
    dispatcher.close().catch(() => {});
  }
}
