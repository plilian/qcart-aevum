import { z } from 'zod';
import { getAddress, verifyMessage, type Address, type Hex } from 'viem';
import type { AppContext } from '../context.js';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { encrypt } from '../lib/crypto.js';
import { fromUnits, toUnits } from '../lib/money.js';
import { isValidSchema } from '../lib/schema.js';
import { assertUrlAllowed } from '../adapter/safe-fetch.js';
import { loadService, testUpstream } from '../adapter/adapter.js';
import type { ServiceRow } from '../adapter/upstream.js';
import { getMetrics, toMetrics } from '../engine/performance.js';
import { CATEGORIES, CATEGORY_LABELS, CAPABILITY_IDS } from './catalog.js';
import { audit } from './audit.js';

const amount = z.string().regex(/^\d{1,6}(\.\d{1,6})?$/, 'Use a decimal tUSD8 amount, e.g. "0.30"');
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'Must be an Aevum (EVM) address');

export const providerInput = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional(),
  website: z.string().url().optional(),
  payout_address: address,
});

export const serviceInput = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(600),
  category: z.enum(CATEGORIES),
  capabilities: z.array(z.string().regex(/^[a-z0-9_]{3,48}$/)).min(1).max(8),
  endpoint_url: z.string().url(),
  http_method: z.enum(['GET', 'POST']).default('GET'),
  auth_type: z.enum(['none', 'api_key_header', 'bearer']).default('none'),
  auth_header_name: z.string().regex(/^[A-Za-z0-9-]{1,64}$/).optional(),
  upstream_secret: z.string().min(1).max(4096).optional(),
  input_schema: z.record(z.string(), z.unknown()),
  output_schema: z.record(z.string(), z.unknown()),
  param_map: z.record(z.string(), z.string()).default({}),
  response_map: z.record(z.string(), z.string()).nullable().optional(),
  example_input: z.record(z.string(), z.unknown()),
  price: amount,
  timeout_ms: z.number().int().min(500).max(30_000).default(5000),
  freshness_seconds: z.number().int().min(0).max(86_400).default(300),
  data_policy: z.object({
    retains_data: z.boolean(),
    shares_with_third_parties: z.boolean(),
    retention_days: z.number().int().min(0).max(3650).optional(),
    summary: z.string().trim().min(5).max(300),
  }),
  retry_policy: z
    .object({ redelivery_without_charge: z.boolean(), max_redeliveries: z.number().int().min(0).max(5) })
    .default({ redelivery_without_charge: true, max_redeliveries: 3 }),
  refund_policy: z.string().trim().min(5).max(300).default('Automatic escrow refund when delivery fails or the result fails validation.'),
});

// ---------------------------------------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------------------------------------

export async function createProvider(ctx: AppContext, ownerId: string | null, input: z.infer<typeof providerInput>, opts: { isDemo?: boolean; slug?: string } = {}) {
  const id = newId('prv');
  const slug = opts.slug ?? `${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}-${id.slice(-4)}`;
  await ctx.db.query(
    `INSERT INTO providers (id, owner_id, name, slug, description, website, payout_address, is_demo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, ownerId, input.name, slug, input.description ?? null, input.website ?? null, getAddress(input.payout_address).toLowerCase(), opts.isDemo ?? false],
  );
  await audit(ctx, { ownerId, actorType: ownerId ? 'owner' : 'system', actorId: ownerId, action: 'provider.created', targetType: 'provider', targetId: id });
  return getProvider(ctx, id);
}

export async function getProvider(ctx: AppContext, id: string) {
  const p = await ctx.db.one(`SELECT * FROM providers WHERE id=$1 OR slug=$1`, [id]);
  if (!p) throw notFound('Provider');
  return p;
}

export function payoutVerificationMessage(providerId: string, payout: string) {
  return `QCart payout verification\nProvider: ${providerId}\nPayout address: ${getAddress(payout)}\nI control this address and want to receive tUSD8 for my services on QDay Aevum Testnet.`;
}

/**
 * Confirmation of payee: the provider proves control of its payout address by signing a message with it.
 * The platform then registers the address in the settlement contract, so escrow can only release to it.
 */
export async function verifyPayout(ctx: AppContext, ownerId: string | null, providerId: string, signature: Hex) {
  const p = await getProvider(ctx, providerId);
  if (ownerId && p.owner_id !== ownerId) throw forbidden();
  const ok = await verifyMessage({ address: p.payout_address as Address, message: payoutVerificationMessage(p.id, p.payout_address), signature });
  if (!ok) throw new AppError('FORBIDDEN', 'Signature does not come from the payout address', 403);
  await ctx.db.query(`UPDATE providers SET identity_status='verified' WHERE id=$1`, [p.id]);
  await audit(ctx, { ownerId, actorType: ownerId ? 'owner' : 'system', actorId: ownerId, action: 'provider.payout_verified', targetType: 'provider', targetId: p.id });
  return registerPayoutOnChain(ctx, p.id);
}

export async function registerPayoutOnChain(ctx: AppContext, providerId: string) {
  const p = await getProvider(ctx, providerId);
  if (!ctx.chain) return { ...p, registration: 'chain_not_configured' as const };
  if (await ctx.chain.isRegisteredRecipient(p.payout_address as Address)) {
    await ctx.db.query(`UPDATE providers SET payout_registered=TRUE WHERE id=$1`, [p.id]);
    return { ...(await getProvider(ctx, p.id)), registration: 'already_registered' as const };
  }
  const hash = await ctx.chain.registerRecipient(p.payout_address as Address);
  const txId = newId('ctx');
  await ctx.db.query(`INSERT INTO chain_transactions (id, kind, tx_hash, status) VALUES ($1,'register_recipient',$2,'submitted')`, [txId, hash]);
  const r = await ctx.chain.waitForReceipt(hash, ctx.cfg.TX_TIMEOUT_MS);
  await ctx.db.query(`UPDATE chain_transactions SET status=$2, block_number=$3, gas_used=$4, updated_at=now() WHERE id=$1`, [
    txId,
    r.status === 'success' ? 'confirmed' : r.status === 'reverted' ? 'reverted' : 'unknown',
    r.blockNumber?.toString() ?? null,
    r.gasUsed?.toString() ?? null,
  ]);
  if (r.status !== 'success') throw new AppError('INTERNAL', `Payout registration transaction ${r.status}`, 502, { tx_hash: hash });
  await ctx.db.query(`UPDATE providers SET payout_registered=TRUE, payout_registration_tx=$2 WHERE id=$1`, [p.id, hash]);
  return { ...(await getProvider(ctx, p.id)), registration: 'registered' as const, tx_hash: hash };
}

// ---------------------------------------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------------------------------------

export async function createService(ctx: AppContext, ownerId: string | null, providerId: string, raw: z.infer<typeof serviceInput>, opts: { slug?: string } = {}) {
  const p = await getProvider(ctx, providerId);
  if (ownerId && p.owner_id !== ownerId) throw forbidden();
  const input = serviceInput.parse(raw);
  if (!isValidSchema(input.input_schema) || !isValidSchema(input.output_schema)) throw badRequest('Input and output schemas must be valid JSON Schema');
  if (input.auth_type !== 'none' && !input.upstream_secret) throw badRequest('This authentication method needs an upstream credential');
  assertUrlAllowed(input.endpoint_url, ctx.cfg.UPSTREAM_PRIVATE_ALLOWLIST.split(',').map((s) => s.trim()));
  const unknownCaps = input.capabilities.filter((c) => !CAPABILITY_IDS.includes(c));
  const id = newId('svc');
  const slug = opts.slug ?? `${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}-${id.slice(-4)}`;
  await ctx.db.tx(async (q) => {
    await q.query(
      `INSERT INTO services (id, provider_id, name, slug, description, category, capabilities, price_units, status, endpoint_url, http_method,
          auth_type, auth_header_name, input_schema, output_schema, param_map, response_map, example_input, timeout_ms, freshness_seconds,
          data_policy, retry_policy, refund_policy)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
      [
        id, p.id, input.name, slug, input.description, input.category, input.capabilities, toUnits(input.price).toString(),
        input.endpoint_url, input.http_method, input.auth_type, input.auth_header_name ?? null, input.input_schema, input.output_schema,
        input.param_map, input.response_map ?? null, input.example_input, input.timeout_ms, input.freshness_seconds,
        input.data_policy, input.retry_policy, input.refund_policy,
      ],
    );
    if (input.upstream_secret) {
      await q.query(`INSERT INTO upstream_credentials (service_id, secret_enc) VALUES ($1,$2)`, [id, encrypt(ctx.cfg.masterKey, input.upstream_secret)]);
    }
    await q.query(`INSERT INTO service_stats (service_id) VALUES ($1)`, [id]);
  });
  await audit(ctx, { ownerId, actorType: ownerId ? 'owner' : 'system', actorId: ownerId, action: 'service.created', targetType: 'service', targetId: id });
  return { service: await getServiceDetail(ctx, id, { includePrivate: true }), warnings: unknownCaps.length ? [`New capability ids (not yet in the intent catalog): ${unknownCaps.join(', ')}`] : [] };
}

export const servicePatch = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().min(10).max(600),
    price: amount,
    endpoint_url: z.string().url(),
    timeout_ms: z.number().int().min(500).max(30_000),
    upstream_secret: z.string().min(1).max(4096),
    data_policy: serviceInput.shape.data_policy,
  })
  .partial()
  .strict();

export async function updateService(ctx: AppContext, ownerId: string, serviceId: string, patch: z.infer<typeof servicePatch>) {
  const svc = await ownedService(ctx, ownerId, serviceId);
  if (patch.endpoint_url) assertUrlAllowed(patch.endpoint_url, ctx.cfg.UPSTREAM_PRIVATE_ALLOWLIST.split(','));
  await ctx.db.query(
    `UPDATE services SET name=COALESCE($2,name), description=COALESCE($3,description), price_units=COALESCE($4,price_units),
       endpoint_url=COALESCE($5,endpoint_url), timeout_ms=COALESCE($6,timeout_ms), data_policy=COALESCE($7,data_policy),
       status = CASE WHEN $5::text IS NOT NULL AND status='published' THEN 'testing' ELSE status END, updated_at=now()
     WHERE id=$1`,
    [svc.id, patch.name ?? null, patch.description ?? null, patch.price ? toUnits(patch.price).toString() : null, patch.endpoint_url ?? null, patch.timeout_ms ?? null, patch.data_policy ?? null],
  );
  if (patch.upstream_secret) {
    await ctx.db.query(
      `INSERT INTO upstream_credentials (service_id, secret_enc) VALUES ($1,$2) ON CONFLICT (service_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc`,
      [svc.id, encrypt(ctx.cfg.masterKey, patch.upstream_secret)],
    );
  }
  await audit(ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: 'service.updated', targetType: 'service', targetId: svc.id, data: { ...patch, upstream_secret: patch.upstream_secret ? '[redacted]' : undefined } });
  return getServiceDetail(ctx, svc.id, { includePrivate: true });
}

async function ownedService(ctx: AppContext, ownerId: string | null, serviceId: string) {
  const svc = await loadService(ctx, serviceId);
  if (ownerId) {
    const p = await getProvider(ctx, svc.provider_id);
    if (p.owner_id !== ownerId) throw forbidden();
  }
  return svc;
}

export async function runServiceTest(ctx: AppContext, ownerId: string | null, serviceId: string, input?: Record<string, unknown>) {
  const svc = await ownedService(ctx, ownerId, serviceId);
  const result = await testUpstream(ctx, svc, input ?? svc.example_input ?? {});
  const record = { ...result, tested_at: new Date().toISOString() };
  await ctx.db.query(
    `UPDATE services SET last_test=$2, availability=$3, last_health_at=now(), status = CASE WHEN status='draft' THEN 'testing' ELSE status END, updated_at=now() WHERE id=$1`,
    [svc.id, record, result.ok ? 'online' : 'offline'],
  );
  return record;
}

/** Publishing requires a passing adapter test and a payout address registered on-chain (when a chain is live). */
export async function publishService(ctx: AppContext, ownerId: string | null, serviceId: string) {
  const svc = await ownedService(ctx, ownerId, serviceId);
  const checks = {
    adapter_test_passed: Boolean(svc.last_test?.ok),
    payout_registered: ctx.chain ? Boolean(svc.payout_registered) : true,
    schemas_valid: isValidSchema(svc.input_schema) && isValidSchema(svc.output_schema),
  };
  const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  if (failed.length) throw new AppError('CONFLICT', `Service cannot be published yet: ${failed.join(', ')}`, 409, checks);
  await ctx.db.query(`UPDATE services SET status='published', published_at=COALESCE(published_at, now()), updated_at=now() WHERE id=$1`, [svc.id]);
  await audit(ctx, { ownerId, actorType: ownerId ? 'owner' : 'system', actorId: ownerId, action: 'service.published', targetType: 'service', targetId: svc.id });
  return { checks, service: await getServiceDetail(ctx, svc.id, { includePrivate: true }) };
}

export async function setServiceStatus(ctx: AppContext, ownerId: string, serviceId: string, status: 'paused' | 'published') {
  const svc = await ownedService(ctx, ownerId, serviceId);
  if (status === 'published') return publishService(ctx, ownerId, serviceId);
  await ctx.db.query(`UPDATE services SET status=$2, updated_at=now() WHERE id=$1`, [svc.id, status]);
  await audit(ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: `service.${status}`, targetType: 'service', targetId: svc.id });
  return getServiceDetail(ctx, svc.id, { includePrivate: true });
}

// ---------------------------------------------------------------------------------------------------------
// Marketplace views
// ---------------------------------------------------------------------------------------------------------

function serviceSummary(row: any, metrics: ReturnType<typeof toMetrics>) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    category_label: CATEGORY_LABELS[row.category as keyof typeof CATEGORY_LABELS] ?? row.category,
    capabilities: row.capabilities,
    price: fromUnits(row.price_units),
    price_units: String(row.price_units),
    currency: 'tUSD8',
    network: 'QDay Aevum Testnet',
    status: row.status,
    availability: row.availability,
    payment_protocol: row.payment_protocol,
    provider: {
      id: row.provider_id,
      name: row.provider_name,
      slug: row.provider_slug,
      identity_status: row.identity_status,
      payout_address: row.payout_address,
      payout_registered: row.payout_registered,
      is_demo: row.is_demo,
    },
    data_policy: row.data_policy,
    metrics,
  };
}

export async function listMarketplace(
  ctx: AppContext,
  f: { q?: string; category?: string; capability?: string; max_price?: string; include_unpublished?: boolean } = {},
) {
  const rows = await ctx.db.query(
    `SELECT s.*, p.name AS provider_name, p.slug AS provider_slug, p.identity_status, p.payout_address, p.payout_registered, p.is_demo, st.*,
            s.id AS id
       FROM services s JOIN providers p ON p.id = s.provider_id LEFT JOIN service_stats st ON st.service_id = s.id
      WHERE ($1::boolean OR s.status = 'published')
        AND ($2::text IS NULL OR s.category = $2)
        AND ($3::text IS NULL OR $3 = ANY(s.capabilities))
        AND ($4::bigint IS NULL OR s.price_units <= $4)
        AND ($5::text IS NULL OR s.name ILIKE '%' || $5 || '%' OR s.description ILIKE '%' || $5 || '%' OR p.name ILIKE '%' || $5 || '%')
      ORDER BY s.category, s.price_units`,
    [Boolean(f.include_unpublished), f.category || null, f.capability || null, f.max_price ? toUnits(f.max_price).toString() : null, f.q?.trim() || null],
  );
  return rows.map((r) => serviceSummary(r, toMetrics(r)));
}

export async function getServiceDetail(ctx: AppContext, idOrSlug: string, opts: { includePrivate?: boolean } = {}) {
  const row = await ctx.db.one(
    `SELECT s.*, p.name AS provider_name, p.slug AS provider_slug, p.identity_status, p.payout_address, p.payout_registered, p.is_demo,
            p.description AS provider_description, p.website AS provider_website, p.payout_registration_tx
       FROM services s JOIN providers p ON p.id = s.provider_id WHERE s.id = $1 OR s.slug = $1`,
    [idOrSlug],
  );
  if (!row) throw notFound('Service');
  if (!opts.includePrivate && row.status !== 'published') throw notFound('Service');
  const metrics = await getMetrics(ctx, row.id);
  const base = serviceSummary(row, metrics);
  const detail = {
    ...base,
    provider: { ...base.provider, description: row.provider_description, website: row.provider_website, payout_registration_tx: row.payout_registration_tx },
    input_schema: row.input_schema,
    output_schema: row.output_schema,
    example_input: row.example_input,
    timeout_ms: row.timeout_ms,
    freshness_seconds: row.freshness_seconds,
    retry_policy: row.retry_policy,
    refund_policy: row.refund_policy,
    adapter_endpoint: `${ctx.cfg.PUBLIC_API_URL}/x402/${row.slug}`,
    published_at: row.published_at,
    last_test: row.last_test ? { ok: row.last_test.ok, stage: row.last_test.stage, latency_ms: row.last_test.latency_ms, tested_at: row.last_test.tested_at, sample: row.last_test.sample } : null,
  };
  if (!opts.includePrivate) return detail;
  return {
    ...detail,
    private: {
      endpoint_url: row.endpoint_url,
      http_method: row.http_method,
      auth_type: row.auth_type,
      auth_header_name: row.auth_header_name,
      has_upstream_secret: row.auth_type !== 'none',
      param_map: row.param_map,
      response_map: row.response_map,
      last_test: row.last_test,
    },
  };
}

export async function providerOverview(ctx: AppContext, ownerId: string) {
  const providers = await ctx.db.query(`SELECT * FROM providers WHERE owner_id=$1 ORDER BY created_at`, [ownerId]);
  const ids = providers.map((p: any) => p.id);
  if (!ids.length) return { providers: [], services: [], totals: { services: 0, confirmed_earnings: '0.00', successful_requests: 0, failed_deliveries: 0 }, recent: [] };
  const services = await ctx.db.query(
    `SELECT s.*, p.name AS provider_name, p.slug AS provider_slug, p.identity_status, p.payout_address, p.payout_registered, p.is_demo, st.*, s.id AS id
       FROM services s JOIN providers p ON p.id = s.provider_id LEFT JOIN service_stats st ON st.service_id = s.id
      WHERE s.provider_id = ANY($1) ORDER BY s.created_at`,
    [ids],
  );
  const list = services.map((r: any) => serviceSummary(r, toMetrics(r)));
  const earnings = services.reduce((a: bigint, r: any) => a + BigInt(r.confirmed_earnings_units ?? 0), 0n);
  const recent = await ctx.db.query(
    `SELECT pu.id, pu.status, pu.payment_state, pu.delivery_state, pu.amount_units, pu.created_at, pu.mode, s.name AS service_name, a.name AS agent_name
       FROM purchases pu JOIN services s ON s.id = pu.selected_service_id JOIN agents a ON a.id = pu.agent_id
      WHERE s.provider_id = ANY($1) ORDER BY pu.created_at DESC LIMIT 10`,
    [ids],
  );
  return {
    providers,
    services: list,
    totals: {
      services: list.length,
      confirmed_earnings: fromUnits(earnings),
      successful_requests: list.reduce((a, s) => a + s.metrics.successful, 0),
      failed_deliveries: list.reduce((a, s) => a + s.metrics.failed, 0),
    },
    recent: recent.map((r: any) => ({ ...r, amount: fromUnits(r.amount_units) })),
  };
}

export async function serviceDeliveries(ctx: AppContext, serviceId: string) {
  return ctx.db.query(`SELECT id, purchase_id, attempt, status, http_status, latency_ms, error, created_at FROM deliveries WHERE service_id=$1 ORDER BY created_at DESC LIMIT 50`, [serviceId]);
}
