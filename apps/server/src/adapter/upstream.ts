import type { AppContext } from '../context.js';
import { AppError } from '../lib/errors.js';
import { decrypt } from '../lib/crypto.js';
import { safeFetch } from './safe-fetch.js';

export interface ServiceRow {
  id: string;
  provider_id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  capabilities: string[];
  price_units: string;
  status: 'draft' | 'testing' | 'published' | 'paused';
  endpoint_url: string;
  http_method: 'GET' | 'POST';
  auth_type: 'none' | 'api_key_header' | 'bearer';
  auth_header_name: string | null;
  input_schema: any;
  output_schema: any;
  param_map: Record<string, string>;
  response_map: Record<string, string> | null;
  example_input: any;
  timeout_ms: number;
  freshness_seconds: number;
  data_policy: { retains_data: boolean; shares_with_third_parties: boolean; retention_days?: number; summary: string };
  retry_policy: { redelivery_without_charge: boolean; max_redeliveries: number };
  refund_policy: string;
  payment_protocol: string;
  availability: string;
  last_test: any;
  created_at: string;
  published_at: string | null;
}

/** RFC 6901 JSON pointer lookup. */
export function jsonPointer(doc: unknown, pointer: string): unknown {
  if (pointer === '' || pointer === '/') return doc;
  return pointer
    .split('/')
    .slice(1)
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce<any>((acc, key) => (acc === undefined || acc === null ? undefined : acc[key]), doc);
}

/** Map an upstream response into the service's output shape. Values starting with "/" are JSON pointers, others literals. */
export function mapResponse(upstream: unknown, map: Record<string, string> | null): unknown {
  if (!map) return upstream;
  const out: Record<string, unknown> = {};
  for (const [field, src] of Object.entries(map)) {
    const v = src.startsWith('/') ? jsonPointer(upstream, src) : src === 'true' ? true : src === 'false' ? false : src;
    if (v !== undefined) out[field] = v;
  }
  return out;
}

export interface UpstreamResult {
  status: number;
  body: unknown;
  mapped: unknown;
  latencyMs: number;
}

/**
 * Calls a provider's EXISTING API exactly as it is: the adapter translates the service input into the
 * upstream's own parameter names, attaches the provider's stored credential, and normalizes the response.
 * Credentials are decrypted only here, in memory, and never logged or returned.
 */
export async function callUpstream(ctx: AppContext, svc: ServiceRow, input: Record<string, unknown>): Promise<UpstreamResult> {
  const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'QCart-ProviderAdapter/0.1' };
  if (svc.auth_type !== 'none') {
    const cred = await ctx.db.one<{ secret_enc: string }>(`SELECT secret_enc FROM upstream_credentials WHERE service_id=$1`, [svc.id]);
    if (!cred) throw new AppError('UPSTREAM_ERROR', 'Upstream credential is not configured for this service', 502);
    const secret = decrypt(ctx.cfg.masterKey, cred.secret_enc);
    if (svc.auth_type === 'bearer') headers['authorization'] = `Bearer ${secret}`;
    else headers[(svc.auth_header_name || 'x-api-key').toLowerCase()] = secret;
  }
  const mappedInput: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) mappedInput[svc.param_map?.[k] ?? k] = v;

  let url = svc.endpoint_url;
  let body: string | undefined;
  if (svc.http_method === 'GET') {
    const u = new URL(svc.endpoint_url);
    for (const [k, v] of Object.entries(mappedInput)) u.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    url = u.toString();
  } else {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(mappedInput);
  }

  const res = await safeFetch(url, {
    method: svc.http_method,
    headers,
    body,
    timeoutMs: Math.min(svc.timeout_ms, ctx.cfg.UPSTREAM_TIMEOUT_MS),
    maxBytes: ctx.cfg.UPSTREAM_MAX_BYTES,
    privateAllowlist: ctx.cfg.UPSTREAM_PRIVATE_ALLOWLIST.split(',').map((s) => s.trim()).filter(Boolean),
  });
  if (res.status >= 500) throw new AppError('UPSTREAM_ERROR', `Upstream returned HTTP ${res.status}`, 502, { http_status: res.status });
  if (res.status >= 400) throw new AppError('UPSTREAM_ERROR', `Upstream rejected the request (HTTP ${res.status})`, 502, { http_status: res.status });
  let parsed: unknown;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    throw new AppError('UPSTREAM_INVALID', 'Upstream response is not valid JSON', 502);
  }
  return { status: res.status, body: parsed, mapped: mapResponse(parsed, svc.response_map), latencyMs: res.latencyMs };
}
