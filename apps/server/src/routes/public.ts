import type { FastifyInstance } from 'fastify';
import type { Address, Hex } from 'viem';
import { LiveSettlementChain } from '../chain/chain.js';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import type { Orchestrator } from '../engine/orchestrator.js';
import { purchaseView } from '../engine/views.js';
import { handleAdapterCall } from '../adapter/adapter.js';
import { AppError, notFound } from '../lib/errors.js';
import { fromUnits, toUnits } from '../lib/money.js';
import { getServiceDetail, listMarketplace } from '../registry/services.js';
import { CATEGORIES, CATEGORY_LABELS, CAPABILITIES } from '../registry/catalog.js';
import { getAgentRow } from '../registry/agents.js';
import { track } from '../registry/audit.js';
import { openApiSpec } from './openapi.js';
import { parse } from './http.js';
import { streamPurchase } from './owner.js';

const ANALYTICS_EVENTS = ['demo_started', 'demo_completed', 'setup_started', 'setup_step_viewed', 'provider_setup_started', 'cta_clicked'] as const;

const PRESETS: Record<string, { task: string; capability: string; input: Record<string, unknown> }> = {
  btc_report: { task: 'Generate a Bitcoin market report (needs market data)', capability: 'market_data', input: { asset: 'BTC', currency: 'USD' } },
  eth_price: { task: 'Check the current Ethereum price and 24h change', capability: 'market_data', input: { asset: 'ETH', currency: 'USD' } },
  sentiment: { task: 'Score the sentiment of a product review', capability: 'sentiment_analysis', input: { text: 'The onboarding was fast and the payment flow felt safe and reliable. Great experience overall.' } },
};

const SCENARIOS = ['normal', 'provider_down', 'timeout_after_payment', 'invalid_output', 'malicious_output', 'budget_violation'] as const;

export async function publicRoutes(app: FastifyInstance, ctx: AppContext, orch: Orchestrator) {
  app.get('/health', async () => {
    let chain: unknown = { configured: false };
    if (ctx.chain) {
      try {
        chain = { configured: true, block_timestamp: await ctx.chain.blockTimestamp() };
      } catch (e: any) {
        chain = { configured: true, error: 'RPC unreachable' };
      }
    }
    return { ok: true, service: 'qcart', db: ctx.db.kind, chain };
  });

  app.get('/v1/network', async () => {
    const info = ctx.chain ? ctx.chain.info() : ctx.sim.info();
    return {
      ...info,
      supported: { network: 'QDay Aevum Testnet', chain_id: 44005, token: 'tUSD8', token_address: '0x456569838f1d43009A91ebA4263147Afd7233483', decimals: 6 },
      faucet_url: 'https://faucet.qday.info/en',
      add_network_url: 'https://wiki.qday.info/guide/start/add-network',
      demo_mode: ctx.cfg.DEMO_MODE,
      native_integrations: {
        x402: 'HTTP 402 handshake implemented by the QCart Provider Adapter (scheme qcart-escrow). QDay’s hosted x402 facilitator endpoint is not publicly documented, so it is not used.',
        session_keys: 'Project-deployed AgentRouterSettlement mandates (EVM fallback): per-agent session key, budget, per-tx and daily caps, expiry, revocation.',
        erc4337_paymaster: 'Not used: no public bundler/paymaster endpoint for Aevum Testnet at build time. The relayer pays tQDAY gas.',
        erc8004: 'Not used: no ERC-8004 registry address published for Aevum Testnet at build time. Payee confirmation uses signed payout verification + on-chain recipient registry.',
      },
    };
  });

  app.get('/v1/marketplace/categories', async () => ({
    categories: CATEGORIES.map((c) => ({ id: c, label: CATEGORY_LABELS[c] })),
    capabilities: CAPABILITIES.map(({ id, category, label }) => ({ id, category, label })),
  }));

  app.get<{ Querystring: Record<string, string | undefined> }>('/v1/marketplace/services', async (req) => {
    const q = parse(z.object({ q: z.string().max(80).optional(), category: z.string().optional(), capability: z.string().optional(), max_price: z.string().regex(/^\d+(\.\d+)?$/).optional() }), req.query);
    const services = await listMarketplace(ctx, q);
    return { services, count: services.length, currency: 'tUSD8', network: 'QDay Aevum Testnet' };
  });

  app.get<{ Params: { id: string } }>('/v1/marketplace/services/:id', async (req) => getServiceDetail(ctx, req.params.id));

  // ---------------------------------------------------------------- Provider Adapter (HTTP 402)
  app.post<{ Params: { service: string } }>('/x402/:service', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, reply) => {
    const wantsSim = req.headers['x-qcart-simulate'] === '1';
    const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
    if (wantsSim && !loopback) throw new AppError('FORBIDDEN', 'Simulated quotes are only issued to the QCart orchestrator', 403);
    const out = await handleAdapterCall(ctx, req.params.service, req.body ?? {}, req.headers['x-payment'] as string | undefined, {
      simulatedQuote: wantsSim,
      purchaseRef: (req.headers['x-qcart-purchase'] as string) || null,
    });
    for (const [k, v] of Object.entries(out.headers)) reply.header(k, v);
    return reply.status(out.status).send(out.body);
  });

  // ---------------------------------------------------------------- Interactive demo (real Aevum transactions via the shared demo wallet; no wallet needed)
  app.get('/v1/playground/presets', async () => ({ presets: Object.entries(PRESETS).map(([id, p]) => ({ id, ...p })), scenarios: SCENARIOS }));

  app.post('/v1/playground/run', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req) => {
    const b = parse(
      z.object({
        preset: z.enum(Object.keys(PRESETS) as [string, ...string[]]).default('btc_report'),
        max_budget: z.string().regex(/^\d{1,3}(\.\d{1,6})?$/).default('1.00'),
        optimization: z.enum(['best_value', 'lowest_cost', 'fastest']).default('best_value'),
        scenario: z.enum(SCENARIOS).default('normal'),
        service_id: z.string().max(64).optional(),
        input: z.record(z.string(), z.unknown()).optional(),
      }),
      req.body ?? {},
    );
    const agentRow = await ctx.db.one(`SELECT a.* FROM agents a JOIN owners o ON o.id=a.owner_id WHERE o.is_demo=TRUE AND a.slug='playground-agent'`);
    if (!agentRow) throw new AppError('NOT_FOUND', 'Playground is not seeded on this server', 503);
    let preset = PRESETS[b.preset];
    if (b.service_id) {
      // "Test service" from the marketplace: run a simulated purchase pinned to that service with its example input.
      const svc = await ctx.db.one(`SELECT id, slug, capabilities, example_input, name FROM services WHERE (id=$1 OR slug=$1) AND status='published'`, [b.service_id]);
      if (!svc) throw notFound('Service');
      preset = { task: `Test ${svc.name}`, capability: svc.capabilities[0], input: b.input ?? svc.example_input ?? {} };
    }
    // Real on-chain run whenever the shared demo wallet can pay; otherwise a clearly labelled simulation, with the reason.
    const why = await playgroundLiveBlock(agentRow, b.service_id);
    const simulate = why !== null;
    await applyScenario(ctx, b.scenario);
    await track(ctx, 'demo_started', { scenario: b.scenario, preset: b.preset, live: !simulate });
    const maxBudget = b.scenario === 'budget_violation' ? '0.01' : b.max_budget;
    const { purchase } = await orch.submit(
      agentRow,
      { capability: preset.capability, input: preset.input, task: preset.task, service_id: b.service_id, max_budget: maxBudget, optimization: b.optimization, idempotency_key: `play-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, reuse_recent_result: false, wait: false, simulate },
      { simulate, source: 'playground' },
    );
    void orch.execute(purchase.id);
    return { purchase_id: purchase.id, stream_url: `/v1/playground/runs/${purchase.id}/stream`, simulated: simulate, simulation_reason: why };
  });

  /** Null when the playground can pay for real on Aevum right now, otherwise the reason it runs as a simulation. */
  const playgroundLiveBlock = async (agentRow: any, serviceId?: string): Promise<string | null> => {
    if (!(ctx.chain instanceof LiveSettlementChain) || !ctx.cfg.DEMO_OWNER_PRIVATE_KEY) return 'This server has no Aevum settlement configured.';
    if (!agentRow.mandate_id) return 'The shared demo wallet is still being set up on Aevum. Try again in a minute.';
    const m = await ctx.chain.getMandate(agentRow.mandate_id as Hex).catch(() => null);
    if (!m || m.revoked || m.expiresAt * 1000 < Date.now() + 60_000 || m.totalLimit - m.spent < toUnits('0.50')) {
      return 'The shared demo wallet is renewing its spending authorization on Aevum. Try again in a minute.';
    }
    if (serviceId) {
      const svc = await ctx.db.one<{ payout_address: string }>(`SELECT p.payout_address FROM services s JOIN providers p ON p.id=s.provider_id WHERE s.id=$1 OR s.slug=$1`, [serviceId]);
      if (!svc || !(await ctx.chain.isMandateRecipientAllowed(agentRow.mandate_id as Hex, svc.payout_address as Address))) {
        return "The shared demo wallet only pays QCart's demo providers, so tests of other services are simulated.";
      }
    }
    return orch.demoWalletBlock(agentRow);
  };

  const playgroundPurchase = async (id: string) => {
    const p = await ctx.db.one(
      `SELECT pu.* FROM purchases pu JOIN agents a ON a.id = pu.agent_id WHERE pu.id=$1 AND a.slug='playground-agent'`,
      [id],
    );
    if (!p) throw notFound('Playground run');
    return p;
  };

  app.get<{ Params: { id: string } }>('/v1/playground/runs/:id', async (req) => {
    const p = await playgroundPurchase(req.params.id);
    if (p.status === 'completed') await track(ctx, 'demo_completed', {});
    return purchaseView(ctx, p, { events: true });
  });

  app.get<{ Params: { id: string } }>('/v1/playground/runs/:id/stream', async (req, reply) => {
    await playgroundPurchase(req.params.id);
    return streamPurchase(ctx, req.params.id, reply);
  });

  // ---------------------------------------------------------------- analytics & metrics
  app.post('/v1/analytics', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const b = parse(z.object({ name: z.enum(ANALYTICS_EVENTS), props: z.record(z.string(), z.union([z.string().max(64), z.number(), z.boolean()])).optional() }), req.body);
    await track(ctx, b.name, b.props ?? {});
    return { ok: true };
  });

  /** Operational metrics computed from recorded data only (nothing estimated). */
  app.get('/v1/metrics', async () => {
    const r = await ctx.db.one<any>(`
      SELECT
        (SELECT COUNT(*) FROM agents)::int AS connected_agents,
        (SELECT COUNT(DISTINCT agent_id) FROM purchases WHERE status='completed' AND mode='live')::int AS activated_agents,
        (SELECT COUNT(*) FROM services WHERE status='published')::int AS published_services,
        (SELECT COUNT(*) FROM purchases WHERE status='completed' AND mode='live' AND reused_from IS NULL)::int AS confirmed_purchases,
        (SELECT COALESCE(SUM(spent_units),0)::text FROM purchases WHERE status='completed' AND mode='live') AS total_spent_units,
        (SELECT COUNT(*) FROM chain_transactions WHERE kind='lock' AND status='confirmed')::int AS payments_confirmed,
        (SELECT COUNT(*) FROM chain_transactions WHERE kind='lock' AND tx_hash IS NOT NULL)::int AS payments_submitted,
        (SELECT COUNT(*) FROM deliveries WHERE status='delivered')::int AS deliveries_ok,
        (SELECT COUNT(*) FROM deliveries WHERE status <> 'test')::int AS deliveries_total,
        (SELECT COUNT(*) FROM purchases WHERE validation_state='passed')::int AS validations_passed,
        (SELECT COUNT(*) FROM purchases WHERE validation_state IN ('passed','failed'))::int AS validations_total,
        (SELECT COUNT(*) FROM purchase_events WHERE type='idempotent_replay')::int AS duplicate_payments_prevented,
        (SELECT COUNT(*) FROM purchases WHERE status='blocked')::int AS blocked_actions,
        (SELECT COUNT(*) FROM purchase_events WHERE type IN ('redelivery','refunded','payment_reconciled','fallback'))::int AS recovery_actions,
        (SELECT COUNT(*) FROM analytics_events WHERE name='demo_started')::int AS demos_started,
        (SELECT COUNT(*) FROM analytics_events WHERE name='demo_completed')::int AS demos_completed,
        (SELECT AVG(EXTRACT(EPOCH FROM completed_at - created_at))::float FROM purchases WHERE status='completed' AND reused_from IS NULL) AS avg_execution_seconds
    `);
    const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
    return {
      ...r,
      total_spent: fromUnits(r.total_spent_units),
      payment_success_rate_pct: rate(r.payments_confirmed, r.payments_submitted),
      delivery_success_rate_pct: rate(r.deliveries_ok, r.deliveries_total),
      validation_success_rate_pct: rate(r.validations_passed, r.validations_total),
      note: 'Computed from this deployment’s database. Payment, delivery and validation success are tracked separately.',
    };
  });

  app.get('/openapi.json', async () => openApiSpec(ctx));
}

async function applyScenario(ctx: AppContext, scenario: (typeof SCENARIOS)[number]) {
  const map: Record<string, { provider: string; mode: string } | null> = {
    normal: null,
    budget_violation: null,
    provider_down: null,
    timeout_after_payment: { provider: 'meridian', mode: 'timeout_once' },
    invalid_output: { provider: 'meridian', mode: 'invalid_output_once' },
    malicious_output: { provider: 'meridian', mode: 'malicious_once' },
  };
  // "Provider unavailable before payment": the adapter refuses to quote while a service is offline.
  if (scenario === 'provider_down') {
    await ctx.db.query(`UPDATE services SET availability='offline' WHERE slug='meridian-market-data'`);
    setTimeout(() => void ctx.db.query(`UPDATE services SET availability='online' WHERE slug='meridian-market-data'`).catch(() => {}), 6000).unref();
    return;
  }
  const m = map[scenario];
  if (!m) return;
  await fetch(`${ctx.cfg.DEMO_PROVIDERS_URL}/control`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-control-token': ctx.cfg.DEMO_CONTROL_TOKEN },
    body: JSON.stringify(m),
  }).catch(() => {});
}

export { getAgentRow };
