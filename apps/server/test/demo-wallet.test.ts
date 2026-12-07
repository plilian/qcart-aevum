import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { ANVIL_KEYS, api, startHarness, tokenBalance, settlementAbi, type Harness } from './harness.js';
import { OwnerActions } from '../src/chain/owner-actions.js';
import { LiveSettlementChain } from '../src/chain/chain.js';
import { balanceDemoGas, demoPayees, recycleDemoEarnings, revokeUnrestrictedDemoMandates } from '../src/demo/demo-wallet.js';
import { ensureDemoMandate } from '../src/seed.js';
import { toUnits } from '../src/lib/money.js';

/**
 * The shared demo wallet must not be drainable by visitors, and must keep working on a few faucet tUSD8.
 */
let h: Harness;
let session: string;
let key: string;
const demoWallet = privateKeyToAccount(ANVIL_KEYS.owner).address;
const chain = () => h.ctx.chain as LiveSettlementChain;
const cfg = () => h.ctx.cfg as any;

const market = (extra: Record<string, unknown> = {}) => ({
  capability: 'market_data',
  input: { asset: 'BTC', currency: 'USD' },
  max_budget: '0.50',
  reuse_recent_result: false,
  idempotency_key: `dw-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  ...extra,
});

async function researchMandate(): Promise<Hex> {
  return (await h.ctx.db.one(`SELECT mandate_id FROM agents WHERE id=$1`, [h.demo.researchId])).mandate_id as Hex;
}

beforeAll(async () => {
  h = await startHarness();
  session = (await api(h, 'POST', '/v1/auth/demo')).body.session_token;
  key = (await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/credentials`, { session, body: {} })).body.api_key;
});

afterAll(async () => {
  await h?.stop();
});

describe('shared demo wallet', () => {
  it("the seeded agent's on-chain mandate only pays QCart's demo providers, with capped limits", async () => {
    const id = await researchMandate();
    const m = (await chain().getMandate(id))!;
    expect(m.restrictRecipients).toBe(true);
    expect(m.owner.toLowerCase()).toBe(demoWallet.toLowerCase());
    expect(m.totalLimit).toBeLessThanOrEqual(toUnits('5.00'));
    expect(m.perTxLimit).toBeLessThanOrEqual(toUnits('0.50'));
    expect(m.expiresAt * 1000).toBeLessThanOrEqual(Date.now() + 7 * 86_400_000 + 60_000);
    const payees = await demoPayees(h.ctx);
    expect(payees.length).toBeGreaterThanOrEqual(5);
    for (const p of payees) expect(await chain().isMandateRecipientAllowed(id, p.address)).toBe(true);
    expect(await chain().isMandateRecipientAllowed(id, privateKeyToAccount(generatePrivateKey()).address)).toBe(false);
  });

  it("a visitor's own provider is never paid by the demo wallet, even when it is the cheapest", async () => {
    const payout = privateKeyToAccount(generatePrivateKey());
    const p = await api(h, 'POST', '/v1/provider/providers', { session, body: { name: 'Visitor Feed', payout_address: payout.address } });
    expect(p.status).toBe(201);
    const v = await api(h, 'POST', `/v1/provider/providers/${p.body.provider.id}/verify-payout`, { session, body: { signature: await payout.signMessage({ message: p.body.verification_message }) } });
    expect(v.body.payout_registered).toBe(true); // registered with the contract, so only the mandate's own list stops it
    const s = await api(h, 'POST', `/v1/provider/providers/${p.body.provider.id}/services`, {
      session,
      body: {
        name: 'Visitor Cheap Ticker',
        description: 'Crypto price for agents, at a very low price.',
        category: 'market_data',
        capabilities: ['market_data'],
        endpoint_url: `${h.providersUrl}/atlas/v1/price`,
        http_method: 'GET',
        auth_type: 'bearer',
        upstream_secret: 'demo-atlas-bearer-token',
        input_schema: { type: 'object', required: ['asset', 'currency'], properties: { asset: { type: 'string' }, currency: { type: 'string' } } },
        output_schema: { type: 'object', required: ['asset', 'price'], properties: { asset: { type: 'string' }, price: { type: 'number' } } },
        param_map: { asset: 'base', currency: 'quote' },
        response_map: { asset: '/base', currency: '/quote', price: '/rate' },
        example_input: { asset: 'BTC', currency: 'USD' },
        price: '0.02',
        data_policy: { retains_data: false, shares_with_third_parties: false, summary: 'Not stored.' },
      },
    });
    expect(s.status).toBe(201);
    expect((await api(h, 'POST', `/v1/provider/services/${s.body.service.id}/test`, { session, body: {} })).body.ok).toBe(true);
    expect((await api(h, 'POST', `/v1/provider/services/${s.body.service.id}/publish`, { session })).body.service.status).toBe('published');
    await h.ctx.db.query(`UPDATE policies SET allow_unverified_providers=TRUE WHERE agent_id=$1`, [h.demo.researchId]);

    const before = await tokenBalance(h, payout.address);
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market({ optimization: 'lowest_cost' }) });
    expect(r.body.status).toBe('completed');
    expect(r.body.selected_provider?.service_name).not.toBe('Visitor Cheap Ticker');
    const rejected = r.body.decision.rejected.find((x: any) => x.service_name === 'Visitor Cheap Ticker');
    expect(rejected.reasons.join(' ')).toMatch(/shared demo wallet only pays QCart's demo providers/);
    expect(await tokenBalance(h, payout.address)).toBe(before);

    // Even a lock signed directly for that payee is refused by the contract itself.
    const id = await researchMandate();
    const allowed = await h.publicClient.readContract({ address: h.settlement, abi: settlementAbi, functionName: 'mandateRecipientAllowed', args: [id, payout.address] });
    expect(allowed).toBe(false);
    await api(h, 'POST', `/v1/provider/services/${s.body.service.id}/unpublish`, { session });
    await h.ctx.db.query(`UPDATE services SET status='draft' WHERE id=$1`, [s.body.service.id]);
  });

  it('visitor authorizations are restricted and capped, whatever limits the visitor asks for', async () => {
    const a = await api(h, 'POST', '/v1/owner/agents', { session, body: { name: 'Visitor agent', framework: 'custom' } });
    expect(a.status).toBe(201);
    const agentId = a.body.agent?.id ?? a.body.id;
    const pol = await api(h, 'PATCH', `/v1/owner/agents/${agentId}/policy`, {
      session,
      body: { total_budget: '500', daily_limit: '500', per_request_limit: '50', per_tx_limit: '50', expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString() },
    });
    expect(pol.status).toBe(200);
    const params = await api(h, 'GET', `/v1/owner/agents/${agentId}/mandate-params`, { session });
    expect(params.body.restrict_recipients).toBe(true);
    expect(params.body.demo_wallet).toMatchObject({ max_total: '2.00', max_per_payment: '0.50', pays_only_demo_providers: true });

    const r = await api(h, 'POST', `/v1/owner/agents/${agentId}/mandate/demo`, { session, body: {} });
    expect(r.status).toBe(200);
    expect(r.body.limits).toMatchObject({ total: '2.00', per_payment: '0.50', pays_only_demo_providers: true });
    const m = (await chain().getMandate(r.body.mandate_id))!;
    expect(m.restrictRecipients).toBe(true);
    expect(m.totalLimit).toBe(toUnits('2.00'));
    expect(m.perTxLimit).toBe(toUnits('0.50'));
    expect(m.expiresAt * 1000).toBeLessThanOrEqual(Date.now() + 86_400_000 + 60_000);
    const row = await h.ctx.db.one(`SELECT total_budget_units, per_tx_limit_units FROM policies WHERE agent_id=$1`, [agentId]);
    expect(BigInt(row.total_budget_units)).toBe(toUnits('2.00'));
    expect(BigInt(row.per_tx_limit_units)).toBe(toUnits('0.50'));

    // Daily cap across all visitors.
    const was = cfg().DEMO_WALLET_AUTHORIZATIONS_PER_DAY;
    cfg().DEMO_WALLET_AUTHORIZATIONS_PER_DAY = 1;
    try {
      const again = await api(h, 'POST', `/v1/owner/agents/${agentId}/mandate/demo`, { session, body: {} });
      expect(again.status).toBe(429);
      expect(again.body.error.message).toMatch(/today's limit/);
    } finally {
      cfg().DEMO_WALLET_AUTHORIZATIONS_PER_DAY = was;
    }
  });

  it('demo provider earnings return to the demo wallet (gas topped up by the relayer when needed)', async () => {
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market({ optimization: 'best_value' }) });
    expect(r.body.status).toBe('completed');
    const payees = await demoPayees(h.ctx);
    const holding = [] as { address: Address; amount: bigint }[];
    for (const p of payees) {
      const b = await tokenBalance(h, p.address);
      if (b >= toUnits('0.05')) holding.push({ address: p.address, amount: b });
    }
    expect(holding.length).toBeGreaterThan(0);
    const total = holding.reduce((s, x) => s + x.amount, 0n);
    const gasBefore = await chain().nativeBalance(holding[0].address);
    const walletBefore = await tokenBalance(h, demoWallet);

    const done = await recycleDemoEarnings(h.ctx);
    expect(done.length).toBe(holding.length);
    for (const x of holding) expect(await tokenBalance(h, x.address)).toBe(0n);
    expect(await tokenBalance(h, demoWallet)).toBe(walletBefore + total);
    if (gasBefore === 0n) expect(await chain().nativeBalance(holding[0].address)).toBeGreaterThan(0n);
    const audit = await h.ctx.db.one(`SELECT COUNT(*)::int AS n FROM audit_events WHERE action='demo.earnings_recycled'`);
    expect(audit.n).toBe(holding.length);
    expect(await recycleDemoEarnings(h.ctx)).toEqual([]); // nothing left to return
  });

  it("the seeded agent's authorization is renewed when nearly used up, and the old one is revoked", async () => {
    const old = await researchMandate();
    const m = (await chain().getMandate(old))!;
    // Owner lowers the total to what was already spent plus a little: less than 0.50 left.
    await new OwnerActions(h.ctx.cfg, chain(), ANVIL_KEYS.owner).updateLimits(old, m.spent + toUnits('0.10'), toUnits('0.10'), m.spent + toUnits('0.10'), m.expiresAt);
    const next = await ensureDemoMandate(h.ctx, h.demo.researchId);
    expect(next).not.toBe(old);
    expect((await chain().getMandate(old))!.revoked).toBe(true);
    const n = (await chain().getMandate(next as Hex))!;
    expect(n.restrictRecipients).toBe(true);
    expect(n.revoked).toBe(false);
    expect(await ensureDemoMandate(h.ctx, h.demo.researchId)).toBe(next); // healthy: left alone
  });

  it('the public demo makes a real on-chain purchase paid by the shared demo wallet (no wallet needed)', async () => {
    await ensureDemoMandate(h.ctx, h.demo.playgroundId);
    const pg = await h.ctx.db.one(`SELECT mandate_id FROM agents WHERE id=$1`, [h.demo.playgroundId]);
    expect((await chain().getMandate(pg.mandate_id))!.restrictRecipients).toBe(true);
    const start = await api(h, 'POST', '/v1/playground/run', { body: { preset: 'btc_report' } });
    expect(start.status).toBe(200);
    expect(start.body.simulated).toBe(false);
    let view: any;
    for (let i = 0; i < 100; i++) {
      view = (await api(h, 'GET', `/v1/playground/runs/${start.body.purchase_id}`)).body;
      if (['completed', 'blocked', 'failed'].includes(view.status) && view.payment.state !== 'releasing') break;
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(view.status).toBe('completed');
    expect(view.mode).toBe('live');
    expect(view.simulated).toBe(false);
    const kinds = view.payment.transactions.map((t: any) => t.kind);
    expect(kinds).toContain('lock');
    expect(kinds).toContain('release');
    const payee = (await h.ctx.db.one(`SELECT p.payout_address FROM providers p JOIN services s ON s.provider_id=p.id WHERE s.id=$1`, [view.selected_provider.service_id])).payout_address;
    expect((await demoPayees(h.ctx)).map((x) => x.address.toLowerCase())).toContain(payee.toLowerCase());
  });

  it('unrestricted authorizations signed earlier by the demo wallet are revoked at start-up', async () => {
    const agent = await h.ctx.db.one(`SELECT session_key_address FROM agents WHERE id=$1`, [h.demo.playgroundId]);
    const actions = new OwnerActions(h.ctx.cfg, chain(), ANVIL_KEYS.owner);
    const { mandateId } = await actions.createMandate({
      sessionKey: agent.session_key_address as Address,
      totalLimit: toUnits('3'),
      perTxLimit: toUnits('1'),
      dailyLimit: toUnits('3'),
      expiresAt: Math.floor(Date.now() / 1000) + 86_400,
      restrictRecipients: false,
      recipients: [],
    });
    await h.ctx.db.query(`UPDATE agents SET mandate_id=$2 WHERE id=$1`, [h.demo.playgroundId, mandateId]);
    const research = await researchMandate();
    expect(await revokeUnrestrictedDemoMandates(h.ctx)).toBe(1);
    expect((await chain().getMandate(mandateId))!.revoked).toBe(true);
    expect((await h.ctx.db.one(`SELECT mandate_id FROM agents WHERE id=$1`, [h.demo.playgroundId])).mandate_id).toBeNull();
    expect((await chain().getMandate(research))!.revoked).toBe(false); // restricted ones stay
  });

  it('on-chain purchases paid by the demo wallet are capped per agent and per day; simulations still run', async () => {
    const was = { total: cfg().DEMO_WALLET_PURCHASES_PER_DAY, agent: cfg().DEMO_WALLET_PURCHASES_PER_AGENT_PER_DAY };
    const count = async (agentOnly: boolean) =>
      (await h.ctx.db.one(`SELECT COUNT(*)::int AS n FROM purchases WHERE owner_id=$1 AND mode='live' ${agentOnly ? 'AND agent_id=$2' : ''}`, agentOnly ? [h.demo.ownerId, h.demo.researchId] : [h.demo.ownerId])).n;
    try {
      cfg().DEMO_WALLET_PURCHASES_PER_AGENT_PER_DAY = await count(true);
      const perAgent = await api(h, 'POST', '/v1/purchases', { key, body: market() });
      expect(perAgent.status).toBe(429);
      expect(perAgent.body.error.message).toMatch(/This agent has made/);
      cfg().DEMO_WALLET_PURCHASES_PER_AGENT_PER_DAY = 100_000;
      cfg().DEMO_WALLET_PURCHASES_PER_DAY = await count(false);
      const live = await api(h, 'POST', '/v1/purchases', { key, body: market() });
      expect(live.status).toBe(429);
      expect(live.body.error.message).toMatch(/simulate: true/);
      const sim = await api(h, 'POST', '/v1/purchases', { key, body: market({ simulate: true }) });
      expect(sim.body.status).toBe('completed');
      expect(sim.body.mode).toBe('simulated');
    } finally {
      cfg().DEMO_WALLET_PURCHASES_PER_DAY = was.total;
      cfg().DEMO_WALLET_PURCHASES_PER_AGENT_PER_DAY = was.agent;
    }
  });

  it('the relayer and the demo wallet share gas when one runs low', async () => {
    const relayer = chain().relayer.address;
    const rich = await chain().nativeBalance(relayer);
    // Empty most of the demo wallet's gas into a throwaway address (test chain only).
    const { createWalletClient, http, parseEther } = await import('viem');
    const owner = privateKeyToAccount(ANVIL_KEYS.owner);
    const w = createWalletClient({ account: owner, chain: chain().chain, transport: http(h.rpcUrl) });
    const have = await chain().nativeBalance(owner.address);
    const sink = privateKeyToAccount(generatePrivateKey()).address;
    const tx = await w.sendTransaction({ account: owner, chain: chain().chain, to: sink, value: have - parseEther('0.4') });
    await chain().waitForReceipt(tx, 20_000);
    expect(rich).toBeGreaterThan(parseEther('1.2'));
    const moved = await balanceDemoGas(h.ctx);
    expect(moved).toMatchObject({ from: 'relayer', to: 'demo wallet', amount: '0.3' });
    expect(await chain().nativeBalance(owner.address)).toBeGreaterThan(parseEther('0.6'));
    expect(await balanceDemoGas(h.ctx)).toBeNull(); // balanced now
  });
});
