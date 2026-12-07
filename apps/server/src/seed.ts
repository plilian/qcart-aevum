import fs from 'node:fs';
import path from 'node:path';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { AppContext } from './context.js';
import { getOrCreateOwner } from './registry/owners.js';
import { createAgent, getAgentRow, getPolicy, updatePolicy } from './registry/agents.js';
import { createProvider, createService, payoutVerificationMessage, publishService, runServiceTest, verifyPayout } from './registry/services.js';
import { MARKET_DATA_INPUT_SCHEMA, MARKET_DATA_OUTPUT_SCHEMA } from './registry/catalog.js';
import { LiveSettlementChain } from './chain/chain.js';
import { OwnerActions } from './chain/owner-actions.js';
import { clampDemoLimits, demoKey, demoPayees, ensureDemoAllowance } from './demo/demo-wallet.js';
import { fromUnits, toUnits } from './lib/money.js';

/**
 * Demonstration providers. They are self-hosted by this project (apps/providers), clearly flagged `is_demo`,
 * and registered through the same Provider Adapter path a real provider uses: create → verify payout by signature
 * → register payout on-chain → adapter test → publish. Market data comes from labelled fixtures unless the
 * provider app runs with MARKET_DATA_LIVE=true.
 */
export { demoKey };

const marketOut = MARKET_DATA_OUTPUT_SCHEMA as unknown as Record<string, unknown>;
const marketIn = MARKET_DATA_INPUT_SCHEMA as unknown as Record<string, unknown>;

export function demoCatalog(base: string) {
  return [
    {
      provider: { slug: 'quickquote', name: 'QuickQuote Feed', description: 'Low-cost crypto ticker feed. Demo provider operated by the QCart project.', website: 'https://example.com/quickquote' },
      service: {
        slug: 'quickquote-ticker',
        name: 'QuickQuote Ticker',
        description: 'Cheapest crypto price ticker. Its data policy says it stores request metadata and shares it with analytics partners.',
        category: 'market_data' as const,
        capabilities: ['market_data'],
        endpoint_url: `${base}/quickquote/v1/ticker`,
        http_method: 'GET' as const,
        auth_type: 'none' as const,
        input_schema: marketIn,
        output_schema: marketOut,
        param_map: { asset: 'symbol', currency: 'fiat' },
        response_map: { asset: '/sym', currency: '/fiat', price: '/last', change_24h_pct: '/chg24h', volume_24h: '/vol', timestamp: '/ts', source: '/src', is_live_market_data: '/live' },
        example_input: { asset: 'BTC', currency: 'USD' },
        price: '0.05',
        timeout_ms: 4000,
        freshness_seconds: 300,
        data_policy: { retains_data: true, shares_with_third_parties: true, retention_days: 365, summary: 'Stores request metadata for 12 months and shares it with analytics partners.' },
        retry_policy: { redelivery_without_charge: true, max_redeliveries: 2 },
        refund_policy: 'Escrow refund if delivery fails or the result fails validation.',
      },
    },
    {
      provider: { slug: 'meridian', name: 'Meridian Data', description: 'Market data provider. Demo provider operated by the QCart project.', website: 'https://example.com/meridian' },
      service: {
        slug: 'meridian-market-data',
        name: 'Meridian Market Data API',
        description: 'Crypto price, 24h change, volume and range for major assets, as structured JSON for AI agents.',
        category: 'market_data' as const,
        capabilities: ['market_data'],
        endpoint_url: `${base}/meridian/v1/market`,
        http_method: 'GET' as const,
        auth_type: 'api_key_header' as const,
        auth_header_name: 'x-meridian-key',
        upstream_secret: 'demo-meridian-upstream-key',
        input_schema: marketIn,
        output_schema: marketOut,
        param_map: { asset: 'symbol', currency: 'convert' },
        response_map: {
          asset: '/data/symbol',
          currency: '/data/currency',
          price: '/data/price',
          change_24h_pct: '/data/percent_change_24h',
          volume_24h: '/data/volume_24h',
          high_24h: '/data/high_24h',
          low_24h: '/data/low_24h',
          timestamp: '/data/last_updated',
          source: '/meta/source',
          is_live_market_data: '/meta/live',
        },
        example_input: { asset: 'BTC', currency: 'USD' },
        price: '0.30',
        timeout_ms: 5000,
        freshness_seconds: 300,
        data_policy: { retains_data: false, shares_with_third_parties: false, retention_days: 0, summary: 'Requests are processed in memory and not stored.' },
        retry_policy: { redelivery_without_charge: true, max_redeliveries: 3 },
        refund_policy: 'Escrow refund if delivery fails or the result fails validation.',
      },
    },
    {
      provider: { slug: 'atlas', name: 'Atlas Oracle', description: 'Aggregated reference rates. Demo provider operated by the QCart project.', website: 'https://example.com/atlas' },
      service: {
        slug: 'atlas-price-oracle',
        name: 'Atlas Price Oracle',
        description: 'Aggregated reference price and 24h change for major crypto pairs. Higher price, slower responses.',
        category: 'market_data' as const,
        capabilities: ['market_data'],
        endpoint_url: `${base}/atlas/v1/price`,
        http_method: 'GET' as const,
        auth_type: 'bearer' as const,
        upstream_secret: 'demo-atlas-bearer-token',
        input_schema: marketIn,
        output_schema: marketOut,
        param_map: { asset: 'base', currency: 'quote' },
        response_map: { asset: '/base', currency: '/quote', price: '/rate', change_24h_pct: '/change_pct_24h', timestamp: '/observed_at', source: '/provenance', is_live_market_data: '/live' },
        example_input: { asset: 'BTC', currency: 'USD' },
        price: '0.45',
        timeout_ms: 6000,
        freshness_seconds: 300,
        data_policy: { retains_data: false, shares_with_third_parties: false, retention_days: 0, summary: 'No request data retained.' },
        retry_policy: { redelivery_without_charge: true, max_redeliveries: 2 },
        refund_policy: 'Escrow refund if delivery fails or the result fails validation.',
      },
    },
    {
      provider: { slug: 'lexicon-labs', name: 'Lexicon Labs', description: 'Text analytics. Demo provider operated by the QCart project.' },
      service: {
        slug: 'lexicon-sentiment',
        name: 'Lexicon Sentiment',
        description: 'Lexicon-based sentiment score (−1 to 1) with the positive and negative terms that drove it.',
        category: 'ai_inference' as const,
        capabilities: ['sentiment_analysis'],
        endpoint_url: `${base}/lexicon/v1/analyze`,
        http_method: 'POST' as const,
        auth_type: 'none' as const,
        input_schema: { type: 'object', required: ['text'], properties: { text: { type: 'string', minLength: 3, maxLength: 5000 } }, additionalProperties: false },
        output_schema: {
          type: 'object',
          required: ['score', 'label', 'method'],
          properties: { score: { type: 'number', minimum: -1, maximum: 1 }, label: { type: 'string', enum: ['positive', 'neutral', 'negative'] }, positive_terms: { type: 'array', items: { type: 'string' } }, negative_terms: { type: 'array', items: { type: 'string' } }, tokens: { type: 'integer' }, method: { type: 'string' } },
          additionalProperties: false,
        },
        param_map: {},
        response_map: null,
        example_input: { text: 'Fast setup and reliable payments. Great product.' },
        price: '0.10',
        timeout_ms: 4000,
        freshness_seconds: 0,
        data_policy: { retains_data: false, shares_with_third_parties: false, retention_days: 0, summary: 'Text is analysed in memory and discarded.' },
        retry_policy: { redelivery_without_charge: true, max_redeliveries: 2 },
        refund_policy: 'Escrow refund if delivery fails or the result fails validation.',
      },
    },
    {
      provider: { slug: 'brevity', name: 'Brevity', description: 'Document processing. Demo provider operated by the QCart project.' },
      service: {
        slug: 'brevity-summarizer',
        name: 'Brevity Extractive Summarizer',
        description: 'Extractive summary of a text: picks the most informative sentences using word-frequency scoring.',
        category: 'document_processing' as const,
        capabilities: ['text_summarization'],
        endpoint_url: `${base}/brevity/v1/summarize`,
        http_method: 'POST' as const,
        auth_type: 'none' as const,
        input_schema: { type: 'object', required: ['text'], properties: { text: { type: 'string', minLength: 20, maxLength: 20000 }, max_sentences: { type: 'integer', minimum: 1, maximum: 10 } }, additionalProperties: false },
        output_schema: { type: 'object', required: ['summary', 'method'], properties: { summary: { type: 'string' }, sentences: { type: 'array', items: { type: 'string' } }, compression_ratio: { type: 'number' }, method: { type: 'string' } }, additionalProperties: false },
        param_map: {},
        response_map: null,
        example_input: { text: 'QCart lets AI agents buy services. Agents pay in tUSD8 on Aevum. Owners keep control with spending rules. Providers keep their existing APIs.', max_sentences: 2 },
        price: '0.15',
        timeout_ms: 4000,
        freshness_seconds: 0,
        data_policy: { retains_data: false, shares_with_third_parties: false, retention_days: 0, summary: 'Text is processed in memory and discarded.' },
        retry_policy: { redelivery_without_charge: true, max_redeliveries: 2 },
        refund_policy: 'Escrow refund if delivery fails or the result fails validation.',
      },
    },
    {
      provider: { slug: 'aevum-insights', name: 'Aevum Insights', description: 'On-chain analytics for QDay Aevum. Demo provider operated by the QCart project.' },
      service: {
        slug: 'aevum-address-insights',
        name: 'Aevum Address Insights',
        description: 'Live tQDAY and tUSD8 balances, transaction count and contract detection for any Aevum Testnet address (read from the Aevum RPC).',
        category: 'blockchain_analytics' as const,
        capabilities: ['onchain_address_insights'],
        endpoint_url: `${base}/aevum-insights/v1/address`,
        http_method: 'GET' as const,
        auth_type: 'none' as const,
        input_schema: { type: 'object', required: ['address'], properties: { address: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' } }, additionalProperties: false },
        output_schema: {
          type: 'object',
          required: ['address', 'chain_id', 'tqday_balance', 'tusd8_balance', 'tx_count', 'queried_at', 'source'],
          properties: { address: { type: 'string' }, chain_id: { type: 'integer' }, tqday_balance: { type: 'string' }, tusd8_balance: { type: 'string' }, tx_count: { type: 'integer' }, is_contract: { type: 'boolean' }, queried_at: { type: 'string', format: 'date-time' }, source: { type: 'string' } },
          additionalProperties: false,
        },
        param_map: {},
        response_map: null,
        example_input: { address: '0x456569838f1d43009A91ebA4263147Afd7233483' },
        price: '0.20',
        timeout_ms: 8000,
        freshness_seconds: 120,
        data_policy: { retains_data: false, shares_with_third_parties: false, retention_days: 0, summary: 'Reads public chain data; requests are not stored.' },
        retry_policy: { redelivery_without_charge: true, max_redeliveries: 2 },
        refund_policy: 'Escrow refund if delivery fails or the result fails validation.',
      },
    },
  ];
}

export async function seedDemo(ctx: AppContext) {
  const ownerAddress = ctx.cfg.DEMO_OWNER_PRIVATE_KEY
    ? privateKeyToAccount(ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex).address
    : privateKeyToAccount(demoKey(ctx, 'demo-owner')).address;
  const owner = await getOrCreateOwner(ctx, ownerAddress, { isDemo: true, name: 'Demo workspace' });
  await ctx.db.query(`UPDATE owners SET is_demo=TRUE, display_name='Demo workspace' WHERE id=$1`, [owner.id]);

  // Providers + services (through the real registry / adapter path)
  for (const entry of demoCatalog(ctx.cfg.DEMO_PROVIDERS_URL)) {
    let provider = await ctx.db.one(`SELECT * FROM providers WHERE slug=$1`, [entry.provider.slug]);
    const key = demoKey(ctx, `provider:${entry.provider.slug}`);
    const payout = privateKeyToAccount(key).address;
    if (!provider) {
      provider = await createProvider(ctx, owner.id, { ...entry.provider, payout_address: payout }, { isDemo: true, slug: entry.provider.slug });
    }
    const svc = await ctx.db.one(`SELECT id FROM services WHERE slug=$1`, [entry.service.slug]);
    if (!svc) await createService(ctx, owner.id, provider.id, entry.service as any, { slug: entry.service.slug });
  }

  // Agents
  let research = await ctx.db.one(`SELECT * FROM agents WHERE owner_id=$1 AND slug='research-agent'`, [owner.id]);
  if (!research) {
    const out = await createAgent(ctx, owner.id, { name: 'Research Agent', description: 'Example external research agent that buys market data when its task needs it.', integration_type: 'rest' });
    await ctx.db.query(`UPDATE agents SET slug='research-agent' WHERE id=$1`, [out.agent.id]);
    writeDemoCredential(ctx, out.credential.api_key, out.credential.signing_secret, out.agent.id);
    research = await getAgentRow(ctx, out.agent.id);
  }
  let playground = await ctx.db.one(`SELECT * FROM agents WHERE owner_id=$1 AND slug='playground-agent'`, [owner.id]);
  if (!playground) {
    const out = await createAgent(ctx, owner.id, { name: 'Playground agent', description: 'Runs the public interactive demo: real Aevum purchases paid by the shared demo wallet (demo providers only).', integration_type: 'rest' });
    await ctx.db.query(`UPDATE agents SET slug='playground-agent' WHERE id=$1`, [out.agent.id]);
    await updatePolicy(ctx, owner.id, out.agent.id, { total_budget: '100000', daily_limit: '100000', per_request_limit: '5.00', per_tx_limit: '5.00', review_risk_above: 64 });
    playground = await getAgentRow(ctx, out.agent.id);
  }
  await ctx.db.query(`UPDATE agents SET description=$2 WHERE id=$1 AND description LIKE '%simulation mode only%'`, [playground.id, 'Runs the public interactive demo: real Aevum purchases paid by the shared demo wallet (demo providers only).']);
  return { owner, research, playground };
}

function writeDemoCredential(ctx: AppContext, apiKey: string, signingSecret: string, agentId: string) {
  const file = path.resolve(path.dirname(ctx.cfg.PGLITE_DATA_DIR), 'demo-agent.json');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ agent_id: agentId, api_key: apiKey, signing_secret: signingSecret, api_url: ctx.cfg.PUBLIC_API_URL }, null, 2), { mode: 0o600 });
    ctx.log.info(`Demo research-agent credential written to ${file} (local development only)`);
  } catch (e) {
    ctx.log.warn({ err: e }, 'could not write demo credential file');
  }
}

/** Verify payouts, register them on-chain, run adapter tests and publish. Retries until providers are reachable. */
export async function publishDemoServices(ctx: AppContext): Promise<{ published: number; pending: string[] }> {
  const services = await ctx.db.query(`SELECT s.id, s.slug, s.status, p.id AS provider_id, p.slug AS provider_slug, p.identity_status, p.payout_registered FROM services s JOIN providers p ON p.id=s.provider_id WHERE p.is_demo=TRUE`);
  const pending: string[] = [];
  for (const s of services) {
    try {
      if (s.identity_status !== 'verified' || (ctx.chain && !s.payout_registered)) {
        const prov = await ctx.db.one(`SELECT * FROM providers WHERE id=$1`, [s.provider_id]);
        const account = privateKeyToAccount(demoKey(ctx, `provider:${s.provider_slug}`));
        const signature = await account.signMessage({ message: payoutVerificationMessage(prov.id, prov.payout_address) });
        await verifyPayout(ctx, null, prov.id, signature);
      }
      if (s.status !== 'published') {
        const t = await runServiceTest(ctx, null, s.id);
        if (!t.ok) {
          pending.push(`${s.slug}: ${('errors' in t && t.errors?.[0]) || 'test failed'}`);
          continue;
        }
        await publishService(ctx, null, s.id);
      }
    } catch (e: any) {
      pending.push(`${s.slug}: ${e?.message ?? e}`);
    }
  }
  const published = (await ctx.db.one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM services s JOIN providers p ON p.id=s.provider_id WHERE p.is_demo=TRUE AND s.status='published'`))!.n;
  return { published, pending };
}

/**
 * Testnet demo workspace: keep the research agent's on-chain mandate usable. It is signed by the shared demo
 * wallet, so it may only pay QCart's demo providers, holds at most 5.00 tUSD8 and lasts at most 7 days; it is
 * renewed when revoked, expired, nearly used up, or created before recipient restriction existed.
 */
export async function ensureDemoMandate(ctx: AppContext, agentId: string) {
  if (!(ctx.chain instanceof LiveSettlementChain) || !ctx.cfg.DEMO_OWNER_PRIVATE_KEY) return null;
  const agent = await getAgentRow(ctx, agentId);
  const actions = new OwnerActions(ctx.cfg, ctx.chain, ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex);
  if (agent.mandate_id) {
    const m = await ctx.chain.getMandate(agent.mandate_id as Hex).catch(() => null);
    if (m && !m.revoked && m.expiresAt * 1000 > Date.now() + 3_600_000) {
      const left = m.totalLimit - m.spent;
      if (m.restrictRecipients && left >= toUnits('0.50')) return agent.mandate_id;
      // Renewing: retire the old authorization first so only one stays active.
      await actions.revokeMandate(agent.mandate_id as Hex);
    }
  }
  const payees = await demoPayees(ctx);
  if (!payees.length) {
    ctx.log.warn('Demo mandate not created yet: no demo provider has a registered payout wallet');
    return null;
  }
  const p = await getPolicy(ctx, agentId);
  const lim = clampDemoLimits(ctx, p, { maxTotal: '5.00', hours: 168 });
  const balance = await ctx.chain.tokenBalance(actions.address);
  if (balance === 0n) ctx.log.warn(`Demo owner ${actions.address} has no tUSD8. Fund it at https://faucet.qday.info/en`);
  await ensureDemoAllowance(ctx, actions);
  const { mandateId, hash } = await actions.createMandate({
    sessionKey: agent.session_key_address as Address,
    totalLimit: lim.totalUnits,
    perTxLimit: lim.perTxUnits,
    dailyLimit: lim.dailyUnits,
    expiresAt: lim.expiresAt,
    restrictRecipients: true,
    recipients: payees.map((x) => x.address),
  });
  await ctx.db.query(`UPDATE agents SET mandate_id=$2, mandate_tx_hash=$3 WHERE id=$1`, [agentId, mandateId, hash]);
  await ctx.db.query(
    `UPDATE policies SET per_tx_limit_units=LEAST(per_tx_limit_units,$2), per_request_limit_units=LEAST(per_request_limit_units,$2), updated_at=now() WHERE agent_id=$1`,
    [agentId, lim.perTxUnits.toString()],
  );
  ctx.log.info(`Demo agent ${agent.name}: mandate ${mandateId} created: ${fromUnits(lim.totalUnits)} tUSD8, ${payees.length} demo payees only (tx ${hash})`);
  return mandateId;
}
