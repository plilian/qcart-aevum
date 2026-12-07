import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Hex } from 'viem';
import type { AppContext } from '../context.js';
import { forbidden, notFound } from '../lib/errors.js';
import {
  createProvider,
  createService,
  getProvider,
  getServiceDetail,
  payoutVerificationMessage,
  providerInput,
  providerOverview,
  publishService,
  registerPayoutOnChain,
  runServiceTest,
  serviceDeliveries,
  serviceInput,
  servicePatch,
  setServiceStatus,
  updateService,
  verifyPayout,
} from '../registry/services.js';
import { track } from '../registry/audit.js';
import { getMetrics } from '../engine/performance.js';
import { parse, requireOwner } from './http.js';

/** Provider portal: connect an existing API → configure pricing/payment → test & publish. */
export async function providerRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/v1/provider/overview', async (req) => {
    const owner = await requireOwner(ctx, req);
    return providerOverview(ctx, owner.id);
  });

  app.post('/v1/provider/providers', async (req, reply) => {
    const owner = await requireOwner(ctx, req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.generate_demo_payout === true) {
      // Demo workspace only: a payout wallet derived from DEMO_SEED_SECRET, verified by signature and registered on-chain.
      if (!owner.is_demo || !ctx.cfg.DEMO_MODE) throw forbidden('Generated payout wallets are only available in the demo workspace');
      const { demoKey } = await import('../seed.js');
      const { privateKeyToAccount } = await import('viem/accounts');
      const label = `owner-provider:${String(body.name ?? '')}:${Date.now()}`;
      const account = privateKeyToAccount(demoKey(ctx, label));
      const input = parse(providerInput, { ...body, payout_address: account.address });
      const p = await createProvider(ctx, owner.id, input, { isDemo: true });
      const signature = await account.signMessage({ message: payoutVerificationMessage(p.id, p.payout_address) });
      const verified = await verifyPayout(ctx, owner.id, p.id, signature);
      return reply.status(201).send({ provider: verified, verification_message: null, generated_payout: true });
    }
    const input = parse(providerInput, body);
    const p = await createProvider(ctx, owner.id, input);
    return reply.status(201).send({ provider: p, verification_message: payoutVerificationMessage(p.id, p.payout_address) });
  });

  app.get('/v1/provider/providers', async (req) => {
    const owner = await requireOwner(ctx, req);
    return { providers: await ctx.db.query(`SELECT * FROM providers WHERE owner_id=$1 ORDER BY created_at DESC`, [owner.id]) };
  });

  app.get<{ Params: { id: string } }>('/v1/provider/providers/:id/verification-message', async (req) => {
    const owner = await requireOwner(ctx, req);
    const p = await getProvider(ctx, req.params.id);
    if (p.owner_id !== owner.id) throw forbidden();
    return { message: payoutVerificationMessage(p.id, p.payout_address), payout_address: p.payout_address };
  });

  /** Confirmation of payee: signature from the payout wallet, then on-chain registration by the platform. */
  app.post<{ Params: { id: string } }>('/v1/provider/providers/:id/verify-payout', async (req) => {
    const owner = await requireOwner(ctx, req);
    const { signature } = parse(z.object({ signature: z.string().regex(/^0x[0-9a-fA-F]+$/) }), req.body);
    return verifyPayout(ctx, owner.id, req.params.id, signature as Hex);
  });

  app.post<{ Params: { id: string } }>('/v1/provider/providers/:id/register-payout', async (req) => {
    const owner = await requireOwner(ctx, req);
    const p = await getProvider(ctx, req.params.id);
    if (p.owner_id !== owner.id) throw forbidden();
    if (p.identity_status !== 'verified') return { ...p, registration: 'verification_required' };
    return registerPayoutOnChain(ctx, p.id);
  });

  app.post<{ Params: { id: string } }>('/v1/provider/providers/:id/services', async (req, reply) => {
    const owner = await requireOwner(ctx, req);
    const input = parse(serviceInput, req.body);
    const out = await createService(ctx, owner.id, req.params.id, input);
    await track(ctx, 'provider_service_registered', {});
    return reply.status(201).send(out);
  });

  /** Step 1 helper: probe an endpoint before registering (SSRF-guarded, no payment, no storage). */
  app.post('/v1/provider/probe', async (req) => {
    await requireOwner(ctx, req);
    const b = parse(z.object({ endpoint_url: z.string().url(), http_method: z.enum(['GET', 'POST']).default('GET'), sample_input: z.record(z.string(), z.unknown()).default({}), param_map: z.record(z.string(), z.string()).default({}) }), req.body);
    const { safeFetch } = await import('../adapter/safe-fetch.js');
    const u = new URL(b.endpoint_url);
    const mapped: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b.sample_input)) mapped[b.param_map[k] ?? k] = v;
    if (b.http_method === 'GET') for (const [k, v] of Object.entries(mapped)) u.searchParams.set(k, String(v));
    try {
      const r = await safeFetch(u.toString(), {
        method: b.http_method,
        headers: { accept: 'application/json', ...(b.http_method === 'POST' ? { 'content-type': 'application/json' } : {}) },
        body: b.http_method === 'POST' ? JSON.stringify(mapped) : undefined,
        timeoutMs: 6000,
        maxBytes: 200_000,
        privateAllowlist: ctx.cfg.UPSTREAM_PRIVATE_ALLOWLIST.split(',').map((s) => s.trim()),
      });
      let json: unknown = null;
      try {
        json = JSON.parse(r.text);
      } catch {
        /* not json */
      }
      return { ok: r.status < 400 && json !== null, http_status: r.status, latency_ms: r.latencyMs, json, note: json === null ? 'Response is not JSON' : undefined };
    } catch (e: any) {
      return { ok: false, error: { code: e.code, message: e.message } };
    }
  });

  app.get<{ Params: { id: string } }>('/v1/provider/services/:id', async (req) => {
    const owner = await requireOwner(ctx, req);
    const s: any = await getServiceDetail(ctx, req.params.id, { includePrivate: true });
    const p = await getProvider(ctx, s.provider.id);
    if (p.owner_id !== owner.id) throw notFound('Service');
    const [deliveries, metrics, purchases] = await Promise.all([
      serviceDeliveries(ctx, s.id),
      getMetrics(ctx, s.id),
      ctx.db.query(
        `SELECT pu.id, pu.status, pu.payment_state, pu.amount_units, pu.mode, pu.created_at, a.name AS agent_name FROM purchases pu JOIN agents a ON a.id = pu.agent_id WHERE pu.selected_service_id=$1 ORDER BY pu.created_at DESC LIMIT 25`,
        [s.id],
      ),
    ]);
    return { service: s, provider: p, metrics, deliveries, purchases };
  });

  app.patch<{ Params: { id: string } }>('/v1/provider/services/:id', async (req) => {
    const owner = await requireOwner(ctx, req);
    return updateService(ctx, owner.id, req.params.id, parse(servicePatch, req.body));
  });

  app.post<{ Params: { id: string } }>('/v1/provider/services/:id/test', async (req) => {
    const owner = await requireOwner(ctx, req);
    const b = parse(z.object({ input: z.record(z.string(), z.unknown()).optional() }), req.body ?? {});
    return runServiceTest(ctx, owner.id, req.params.id, b.input);
  });

  app.post<{ Params: { id: string } }>('/v1/provider/services/:id/publish', async (req) => {
    const owner = await requireOwner(ctx, req);
    const out = await publishService(ctx, owner.id, req.params.id);
    await track(ctx, 'provider_service_published', {});
    return out;
  });

  app.post<{ Params: { id: string } }>('/v1/provider/services/:id/status', async (req) => {
    const owner = await requireOwner(ctx, req);
    const { status } = parse(z.object({ status: z.enum(['paused', 'published']) }), req.body);
    return setServiceStatus(ctx, owner.id, req.params.id, status);
  });
}
