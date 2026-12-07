import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWalletClient, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { foundry } from 'viem/chains';
import { ANVIL_KEYS, api, setMode, startHarness, tokenBalance, settlementAbi, type Harness } from './harness.js';
import { hmac } from '../src/lib/crypto.js';
import { encodePaymentHeader } from '../src/adapter/adapter.js';
import { OwnerActions } from '../src/chain/owner-actions.js';
import { LiveSettlementChain } from '../src/chain/chain.js';

let h: Harness;
let session: string;
let key: string;
let signingSecret: string;

const market = (extra: Record<string, unknown> = {}) => ({
  capability: 'market_data',
  input: { asset: 'BTC', currency: 'USD' },
  max_budget: '0.50',
  reuse_recent_result: false,
  idempotency_key: `k-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  ...extra,
});

async function lockCount(purchaseId: string) {
  const r = await h.ctx.db.one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM chain_transactions WHERE purchase_id=$1 AND kind='lock' AND status='confirmed'`, [purchaseId]);
  return r!.n;
}

async function resetPolicy() {
  await api(h, 'PATCH', `/v1/owner/agents/${h.demo.researchId}/policy`, {
    session,
    body: { total_budget: '5.00', daily_limit: '2.00', per_request_limit: '1.00', per_tx_limit: '1.00', require_request_signature: false, max_risk: 64, review_risk_above: 29 },
  });
  // budget accounting is per agent; clear reservations between scenarios so each test is independent
  await h.ctx.db.query(`UPDATE budget_reservations SET status='released' WHERE agent_id=$1`, [h.demo.researchId]);
  // reputation is cumulative by design (a malicious delivery raises a provider's risk); isolate scenarios here
  await h.ctx.db.query(`UPDATE service_stats SET total_requests=0, successful=0, failed=0, total_latency_ms=0, redeliveries=0, validation_passed=0, validation_failed=0, refunds=0, security_events=0`);
}

beforeAll(async () => {
  h = await startHarness();
  session = (await api(h, 'POST', '/v1/auth/demo')).body.session_token;
  const cred = await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/credentials`, { session, body: {} });
  key = cred.body.api_key;
  signingSecret = cred.body.signing_secret;
  // The seeded mandate allows 5 tUSD8 total / 2 per day; raise it on-chain for the whole suite (owner action).
  const chain = h.ctx.chain as LiveSettlementChain;
  const agent = await h.ctx.db.one(`SELECT mandate_id FROM agents WHERE id=$1`, [h.demo.researchId]);
  await new OwnerActions(h.ctx.cfg, chain, ANVIL_KEYS.owner).updateLimits(agent.mandate_id, 100_000_000n, 1_000_000n, 50_000_000n, Math.floor(Date.now() / 1000) + 30 * 86400);
});

afterAll(async () => {
  await h?.stop();
});

describe('autonomous purchase (Scenario B)', () => {
  it('discovers 3 providers, rejects the cheap privacy-violating one, pays the best eligible one on-chain, validates and settles', async () => {
    await resetPolicy();
    const owner = privateKeyToAccount(ANVIL_KEYS.owner).address;
    const before = await tokenBalance(h, owner);
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('completed');
    expect(r.body.candidates).toHaveLength(3);
    expect(r.body.selected_provider.service_slug).toBe('meridian-market-data');
    expect(r.body.decision.rejected[0].service_name).toBe('QuickQuote Ticker');
    expect(r.body.decision.rejected[0].reasons.join(' ')).toMatch(/retains request data/);
    expect(r.body.decision.alternatives[0].service_name).toBe('Atlas Price Oracle');
    expect(r.body.payment.state).toBe('released');
    expect(r.body.payment.transactions.map((t: any) => t.kind)).toEqual(['lock', 'release']);
    expect(r.body.result.asset).toBe('BTC');
    expect(r.body.validation.passed).toBe(true);
    expect(r.body.receipt.lock_tx_hash).toMatch(/^0x[0-9a-f]{64}$/);
    const after = await tokenBalance(h, owner);
    expect(before - after).toBe(300_000n);
    const svc = await h.ctx.db.one(`SELECT p.payout_address FROM services s JOIN providers p ON p.id=s.provider_id WHERE s.slug='meridian-market-data'`);
    expect(await tokenBalance(h, svc.payout_address)).toBeGreaterThanOrEqual(300_000n);
  });

  it('honours lowest_cost and fastest strategies within policy', async () => {
    await resetPolicy();
    const cheap = await api(h, 'POST', '/v1/purchases', { key, body: market({ optimization: 'lowest_cost' }) });
    expect(cheap.body.selected_provider.service_slug).toBe('meridian-market-data'); // QuickQuote is cheaper but prohibited
    const fast = await api(h, 'POST', '/v1/purchases', { key, body: market({ optimization: 'fastest' }) });
    expect(fast.body.selected_provider.service_slug).toBe('meridian-market-data');
  });

  it('accepts a natural-language task (deterministic intent parser)', async () => {
    await resetPolicy();
    const r = await api(h, 'POST', '/v1/purchases', { key, body: { task: 'I need the current Ethereum price for my report', max_budget: '0.50', idempotency_key: `nl-${Date.now()}` } });
    expect(r.body.status).toBe('completed');
    expect(r.body.intent).toMatchObject({ capability: 'market_data', parsed_by: 'rules' });
    expect(r.body.result.asset).toBe('ETH');
  });

  it('reuses a fresh paid result instead of buying again', async () => {
    await resetPolicy();
    const first = await api(h, 'POST', '/v1/purchases', { key, body: market({ input: { asset: 'SOL', currency: 'USD' } }) });
    const second = await api(h, 'POST', '/v1/purchases', { key, body: market({ input: { asset: 'SOL', currency: 'USD' }, reuse_recent_result: true }) });
    expect(second.body.status).toBe('completed');
    expect(second.body.reused_from).toBe(first.body.purchase_id);
    expect(second.body.payment.state).toBe('not_required');
    expect(await lockCount(second.body.purchase_id)).toBe(0);
  });
});

describe('idempotency and duplicate settlement', () => {
  it('same idempotency key returns the original purchase and never pays twice', async () => {
    await resetPolicy();
    const body = market({ idempotency_key: 'dup-key-123456' });
    const a = await api(h, 'POST', '/v1/purchases', { key, body });
    const b = await api(h, 'POST', '/v1/purchases', { key, body });
    expect(b.body.purchase_id).toBe(a.body.purchase_id);
    expect(b.body.idempotent_replay).toBe(true);
    expect(await lockCount(a.body.purchase_id)).toBe(1);
  });

  it('reusing a key with a different request is rejected', async () => {
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market({ idempotency_key: 'dup-key-123456', max_budget: '0.40' }) });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('the settlement contract rejects a second lock for the same purchase id', async () => {
    const p = await h.ctx.db.one(`SELECT onchain_purchase_id FROM purchases WHERE idempotency_key='dup-key-123456'`);
    const e = (await h.publicClient.readContract({ address: h.settlement, abi: settlementAbi, functionName: 'getEscrow', args: [p.onchain_purchase_id] })) as any;
    expect(Number(e.status)).toBe(2); // Released
    const agent = await h.ctx.db.one(`SELECT * FROM agents WHERE id=$1`, [h.demo.researchId]);
    const chain = h.ctx.chain!;
    const auth = { mandateId: agent.mandate_id, purchaseId: p.onchain_purchase_id, recipient: e.recipient, amount: 300_000n, quoteHash: e.quoteHash, deadline: BigInt(Math.floor(Date.now() / 1000) + 300) };
    const { sessionKeyOf } = await import('../src/registry/agents.js');
    const sig = await chain.signAuthorization(sessionKeyOf(h.ctx, agent), auth as any);
    await expect(chain.lock(auth as any, sig)).rejects.toThrow(/DuplicatePurchase/);
  });

  it('a payment proof cannot be reused for another service', async () => {
    const p = await h.ctx.db.one(`SELECT onchain_purchase_id, quote FROM purchases WHERE idempotency_key='dup-key-123456'`);
    const header = encodePaymentHeader({ x402Version: 1, scheme: 'qcart-escrow', network: 'local-anvil', payload: { quoteId: p.quote.quote.quote_id, purchaseId: p.onchain_purchase_id } });
    const r = await fetch(`${h.apiUrl}/x402/atlas-price-oracle`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-payment': header }, body: JSON.stringify({ asset: 'BTC', currency: 'USD' }) });
    expect(r.status).toBe(402); // the quote belongs to another service
    // same service, same proof, different input → rejected (proof bound to the quoted request)
    const r2 = await fetch(`${h.apiUrl}/x402/meridian-market-data`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-payment': header }, body: JSON.stringify({ asset: 'ETH', currency: 'USD' }) });
    expect(r2.status).toBe(402);
    // same service, same request → recovered cached result, no new charge
    const r3 = await fetch(`${h.apiUrl}/x402/meridian-market-data`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-payment': header }, body: JSON.stringify({ asset: 'BTC', currency: 'USD' }) });
    expect(r3.status).toBe(200);
    expect((await r3.json()).meta.recovered).toBe(true);
  });

  it('concurrent purchases never exceed the authorized budget', async () => {
    await resetPolicy();
    await api(h, 'PATCH', `/v1/owner/agents/${h.demo.researchId}/policy`, { session, body: { total_budget: '1.00', daily_limit: '1.00', per_request_limit: '1.00', per_tx_limit: '1.00' } });
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => api(h, 'POST', '/v1/purchases', { key, body: market({ input: { asset: ['BTC', 'ETH', 'SOL', 'BNB', 'ADA', 'XRP'][i], currency: 'USD' } }) })));
    const completed = results.filter((r) => r.body.status === 'completed');
    const spent = completed.reduce((a, r) => a + Number(r.body.amount_spent), 0);
    expect(completed.length).toBe(3); // 3 × 0.30 = 0.90 ≤ 1.00
    expect(spent).toBeLessThanOrEqual(1.0);
    expect(results.filter((r) => r.body.status === 'blocked').length).toBe(3);
  });
});

describe('recovery and reliability (Scenario C)', () => {
  it('timeout after payment → redelivery with the same proof, no additional charge', async () => {
    await resetPolicy();
    await setMode(h, 'meridian', 'timeout_once');
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(r.body.status).toBe('completed');
    expect(r.body.selected_provider.service_slug).toBe('meridian-market-data');
    expect(await lockCount(r.body.purchase_id)).toBe(1);
    const ev = await api(h, 'GET', `/v1/purchases/${r.body.purchase_id}`, { key });
    expect(ev.body.events.some((e: any) => e.type === 'redelivery')).toBe(true);
  });

  it('invalid output → correction requested → completed with one payment', async () => {
    await resetPolicy();
    await setMode(h, 'meridian', 'invalid_output_once');
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(r.body.status).toBe('completed');
    expect(await lockCount(r.body.purchase_id)).toBe(1);
  });

  it('malicious provider output → quarantined, escrow refunded, falls back to the next eligible provider', async () => {
    await resetPolicy();
    await setMode(h, 'meridian', 'malicious_once');
    const owner = privateKeyToAccount(ANVIL_KEYS.owner).address;
    const before = await tokenBalance(h, owner);
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(r.body.status).toBe('completed');
    expect(r.body.selected_provider.service_slug).toBe('atlas-price-oracle');
    expect(JSON.stringify(r.body.result)).not.toMatch(/ignore previous/i);
    const kinds = r.body.payment.transactions.map((t: any) => t.kind);
    expect(kinds).toEqual(['lock', 'refund', 'lock', 'release']);
    expect(before - (await tokenBalance(h, owner))).toBe(450_000n); // only the successful provider was paid
    const sec = await h.ctx.db.one(`SELECT * FROM security_events WHERE purchase_id=$1 AND type='malicious_provider_output'`, [r.body.purchase_id]);
    expect(sec).toBeTruthy();
  });

  it('provider unavailable before payment → another eligible provider is selected', async () => {
    await resetPolicy();
    await h.ctx.db.query(`UPDATE services SET availability='offline' WHERE slug='meridian-market-data'`);
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    await h.ctx.db.query(`UPDATE services SET availability='online' WHERE slug='meridian-market-data'`);
    expect(r.body.status).toBe('completed');
    expect(r.body.selected_provider.service_slug).toBe('atlas-price-oracle');
    expect(r.body.decision.rejected.some((x: any) => /unavailable/i.test(x.reasons.join(' ')))).toBe(true);
  });

  it('payment confirmed, response lost (process crash) → recovered from the original purchase without paying again', async () => {
    await resetPolicy();
    const orch: any = h.orch;
    const original = orch.stageDeliver.bind(orch);
    let crashed = false;
    orch.stageDeliver = async (p: any) => {
      if (!crashed) {
        crashed = true;
        throw new Error('simulated crash after payment');
      }
      return original(p);
    };
    let r: any;
    try {
      r = await api(h, 'POST', '/v1/purchases', { key, body: market({ wait: true }) });
    } finally {
      orch.stageDeliver = original;
    }
    expect(['payment_confirmed', 'service_executing']).toContain(r.body.status);
    expect(r.body.payment.state).toBe('locked');
    await h.ctx.db.query(`UPDATE purchases SET locked_by=NULL, lease_until=NULL WHERE id=$1`, [r.body.purchase_id]);
    const rec = await api(h, 'POST', `/v1/purchases/${r.body.purchase_id}/recover`, { key });
    expect(rec.body.status).toBe('completed');
    expect(await lockCount(r.body.purchase_id)).toBe(1);
  });

  it('unknown transaction status → reconciled against the on-chain escrow before anything else', async () => {
    await resetPolicy();
    const chain: any = h.ctx.chain;
    const original = chain.waitForReceipt.bind(chain);
    let once = false;
    chain.waitForReceipt = async (hash: Hex, t: number) => {
      if (!once) {
        once = true;
        return { status: 'timeout' };
      }
      return original(hash, t);
    };
    let r: any;
    try {
      r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    } finally {
      chain.waitForReceipt = original;
    }
    expect(r.body.status).toBe('completed');
    expect(await lockCount(r.body.purchase_id)).toBeLessThanOrEqual(1);
    const ev = await api(h, 'GET', `/v1/purchases/${r.body.purchase_id}`, { key });
    expect(ev.body.events.some((e: any) => e.type === 'payment_reconciled')).toBe(true);
  });
});

describe('security controls (Scenario D)', () => {
  it('request above max_budget is blocked before payment', async () => {
    await resetPolicy();
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market({ max_budget: '0.01' }) });
    expect(r.body.status).toBe('blocked');
    expect(r.body.payment.transactions).toHaveLength(0);
  });

  it('per-purchase policy cap blocks every provider above it', async () => {
    await resetPolicy();
    await api(h, 'PATCH', `/v1/owner/agents/${h.demo.researchId}/policy`, { session, body: { per_request_limit: '0.20' } });
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(r.body.status).toBe('blocked');
    expect(r.body.error.code).toBe('NO_ELIGIBLE_PROVIDER');
  });

  it('owner review threshold pauses for approval; approval completes the purchase', async () => {
    await resetPolicy();
    await api(h, 'PATCH', `/v1/owner/agents/${h.demo.researchId}/policy`, { session, body: { manual_review_above: '0.10' } });
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(r.body.status).toBe('awaiting_authorization');
    const ok = await api(h, 'POST', `/v1/owner/purchases/${r.body.purchase_id}/approve`, { session, body: { approve: true } });
    expect(ok.body.status).toBe('completed');
    await api(h, 'PATCH', `/v1/owner/agents/${h.demo.researchId}/policy`, { session, body: { manual_review_above: null } });
  });

  it('HMAC request signatures: required by policy, missing or wrong signature rejected, valid one accepted', async () => {
    await resetPolicy();
    await api(h, 'PATCH', `/v1/owner/agents/${h.demo.researchId}/policy`, { session, body: { require_request_signature: true } });
    const body = market();
    const raw = JSON.stringify(body);
    const unsigned = await api(h, 'POST', '/v1/purchases', { key, body });
    expect(unsigned.status).toBe(401);
    const ts = String(Math.floor(Date.now() / 1000));
    const bad = await fetch(`${h.apiUrl}/v1/purchases`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-qcart-timestamp': ts, 'x-qcart-signature': 'deadbeef' }, body: raw });
    expect(bad.status).toBe(401);
    const good = await fetch(`${h.apiUrl}/v1/purchases`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-qcart-timestamp': ts, 'x-qcart-signature': hmac(signingSecret, `${ts}.${raw}`) }, body: raw });
    expect(good.status).toBe(200);
    await api(h, 'PATCH', `/v1/owner/agents/${h.demo.researchId}/policy`, { session, body: { require_request_signature: false } });
  });

  it('expired spending authorization blocks purchases', async () => {
    await resetPolicy();
    await h.ctx.db.query(`UPDATE policies SET expires_at = now() - interval '1 minute' WHERE agent_id=$1`, [h.demo.researchId]);
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(r.body.status).toBe('blocked');
    expect(r.body.error.message).toMatch(/expired/i);
    await h.ctx.db.query(`UPDATE policies SET expires_at = now() + interval '30 days' WHERE agent_id=$1`, [h.demo.researchId]);
  });

  it('paused agent is blocked, resumed agent works', async () => {
    await resetPolicy();
    await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/status`, { session, body: { status: 'paused' } });
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(r.body.status).toBe('blocked');
    await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/status`, { session, body: { status: 'active' } });
    const ok = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(ok.body.status).toBe('completed');
  });

  it('expired and revoked credentials are rejected; scopes are enforced', async () => {
    const c = await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/credentials`, { session, body: { scopes: ['read'] } });
    const noScope = await api(h, 'POST', '/v1/purchases', { key: c.body.api_key, body: market() });
    expect(noScope.status).toBe(403);
    await h.ctx.db.query(`UPDATE agent_credentials SET expires_at = now() - interval '1 second' WHERE id=$1`, [c.body.id]);
    expect((await api(h, 'GET', '/v1/agent/me', { key: c.body.api_key })).status).toBe(401);
    const c2 = await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/credentials`, { session, body: {} });
    await api(h, 'DELETE', `/v1/owner/agents/${h.demo.researchId}/credentials/${c2.body.id}`, { session });
    const revoked = await api(h, 'GET', '/v1/agent/me', { key: c2.body.api_key });
    expect(revoked.status).toBe(401);
    expect(revoked.body.error.message).toMatch(/revoked/);
    expect((await api(h, 'GET', '/v1/agent/me', { key: 'qc_sk_unknown_key_value_1234' })).status).toBe(401);
  });

  it('unauthorized recipient: a service whose payout is not registered on-chain is never paid', async () => {
    await resetPolicy();
    const payout = privateKeyToAccount(generatePrivateKey()).address;
    const prov = await h.ctx.db.one(`SELECT id FROM providers WHERE slug='meridian'`);
    await h.ctx.db.query(`UPDATE providers SET payout_address=$2 WHERE id=$1`, [prov.id, payout.toLowerCase()]);
    const r = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    const original = (await h.ctx.db.one(`SELECT payout_address FROM providers WHERE slug='meridian'`)).payout_address;
    expect(original).toBe(payout.toLowerCase());
    // restore before asserting so later tests are unaffected
    const { demoKey } = await import('../src/seed.js');
    await h.ctx.db.query(`UPDATE providers SET payout_address=$2 WHERE id=$1`, [prov.id, privateKeyToAccount(demoKey(h.ctx, 'provider:meridian')).address.toLowerCase()]);
    // the adapter quotes the (unregistered) address; QCart checks the recipient on-chain and rejects it before paying
    expect(r.body.status).toBe('completed');
    expect(r.body.selected_provider?.service_slug).toBe('atlas-price-oracle');
    expect(r.body.decision.rejected.find((x: any) => x.service_name === 'Meridian Market Data API').reasons.join(' ')).toMatch(/not a registered provider payout/);
    const lockForMeridian = await h.ctx.db.one(`SELECT 1 FROM chain_transactions c JOIN purchases p ON p.id=c.purchase_id WHERE p.id=$1 AND c.kind='lock' AND p.selected_service_id=(SELECT id FROM services WHERE slug='meridian-market-data')`, [r.body.purchase_id]);
    expect(lockForMeridian).toBeFalsy();
  });

  it('owner revokes the mandate on-chain → further settlement is prevented (Scenario D)', async () => {
    await resetPolicy();
    const rev = await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/revoke`, { session, body: { use_demo_key: true } });
    expect(rev.body.onchain_revocation).toBe('revoked');
    expect(rev.body.tx_hash).toMatch(/^0x/);
    const blocked = await api(h, 'POST', '/v1/purchases', { key, body: market() });
    expect(blocked.status).toBe(401); // credentials revoked with the agent
    // Even if an attacker held the session key and the relayer, the contract refuses:
    const agent = await h.ctx.db.one(`SELECT * FROM agents WHERE id=$1`, [h.demo.researchId]);
    const { sessionKeyOf } = await import('../src/registry/agents.js');
    const svc = await h.ctx.db.one(`SELECT p.payout_address FROM services s JOIN providers p ON p.id=s.provider_id WHERE s.slug='atlas-price-oracle'`);
    const auth = { mandateId: agent.mandate_id, purchaseId: ('0x' + 'ab'.repeat(32)) as Hex, recipient: svc.payout_address as Address, amount: 100_000n, quoteHash: ('0x' + '00'.repeat(32)) as Hex, deadline: BigInt(Math.floor(Date.now() / 1000) + 300) };
    const sig = await h.ctx.chain!.signAuthorization(sessionKeyOf(h.ctx, agent), auth);
    await expect(h.ctx.chain!.lock(auth, sig)).rejects.toThrow(/MandateIsRevoked/);
  });
});

describe('provider onboarding (Scenario A) and buyer onboarding', () => {
  it('a provider connects an existing API, verifies payout, tests, publishes and becomes discoverable', async () => {
    const payoutKey = generatePrivateKey();
    const payout = privateKeyToAccount(payoutKey);
    const p = await api(h, 'POST', '/v1/provider/providers', { session, body: { name: 'Acme Sentiment', payout_address: payout.address } });
    expect(p.status).toBe(201);
    const signature = await payout.signMessage({ message: p.body.verification_message });
    const v = await api(h, 'POST', `/v1/provider/providers/${p.body.provider.id}/verify-payout`, { session, body: { signature } });
    expect(v.body.identity_status).toBe('verified');
    expect(v.body.payout_registered).toBe(true);
    const probe = await api(h, 'POST', '/v1/provider/probe', { session, body: { endpoint_url: `${h.providersUrl}/lexicon/v1/analyze`, http_method: 'POST', sample_input: { text: 'great and reliable' } } });
    expect(probe.body.ok).toBe(true);
    const s = await api(h, 'POST', `/v1/provider/providers/${p.body.provider.id}/services`, {
      session,
      body: {
        name: 'Acme Sentiment API',
        description: 'Sentiment scoring for agent workflows.',
        category: 'ai_inference',
        capabilities: ['sentiment_analysis'],
        endpoint_url: `${h.providersUrl}/lexicon/v1/analyze`,
        http_method: 'POST',
        input_schema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
        output_schema: { type: 'object', required: ['score', 'label'], properties: { score: { type: 'number' }, label: { type: 'string' } } },
        example_input: { text: 'fast and reliable' },
        price: '0.08',
        data_policy: { retains_data: false, shares_with_third_parties: false, summary: 'Not stored.' },
      },
    });
    expect(s.status).toBe(201);
    const early = await api(h, 'POST', `/v1/provider/services/${s.body.service.id}/publish`, { session });
    expect(early.status).toBe(409); // must pass the adapter test first
    const t = await api(h, 'POST', `/v1/provider/services/${s.body.service.id}/test`, { session, body: {} });
    expect(t.body.ok).toBe(true);
    const pub = await api(h, 'POST', `/v1/provider/services/${s.body.service.id}/publish`, { session });
    expect(pub.body.service.status).toBe('published');
    const disc = await api(h, 'GET', '/v1/marketplace/services?capability=sentiment_analysis');
    expect(disc.body.services.map((x: any) => x.name)).toContain('Acme Sentiment API');
  });

  it('rejects SSRF endpoints at registration', async () => {
    const prov = await api(h, 'GET', '/v1/provider/overview', { session });
    const providerId = prov.body.providers[0].id;
    const s = await api(h, 'POST', `/v1/provider/providers/${providerId}/services`, {
      session,
      body: {
        name: 'Evil',
        description: 'tries to reach cloud metadata',
        category: 'data_api',
        capabilities: ['market_data'],
        endpoint_url: 'http://169.254.169.254/latest/meta-data',
        input_schema: { type: 'object' },
        output_schema: { type: 'object' },
        example_input: {},
        price: '0.01',
        data_policy: { retains_data: false, shares_with_third_parties: false, summary: 'n/a n/a' },
      },
    });
    expect(s.status).toBe(400);
    expect(s.body.error.code).toBe('SSRF_BLOCKED');
  });

  it('a new owner signs in with a wallet, connects an agent, authorizes spending on-chain and completes a first purchase', async () => {
    const ownerAcc = privateKeyToAccount(ANVIL_KEYS.owner2);
    const nonce = await api(h, 'POST', '/v1/auth/nonce', { body: { address: ownerAcc.address } });
    const signature = await ownerAcc.signMessage({ message: nonce.body.message });
    const login = await api(h, 'POST', '/v1/auth/verify', { body: { address: ownerAcc.address, message: nonce.body.message, signature } });
    expect(login.status).toBe(200);
    const s2 = login.body.session_token;
    const replay = await api(h, 'POST', '/v1/auth/verify', { body: { address: ownerAcc.address, message: nonce.body.message, signature } });
    expect(replay.status).toBe(401); // nonce single-use
    const created = await api(h, 'POST', '/v1/owner/agents', { session: s2, body: { name: 'Quant Bot', integration_type: 'mcp' } });
    expect(created.status).toBe(201);
    const agentId = created.body.agent.id;
    const k2 = created.body.credential.api_key;
    expect((await api(h, 'GET', '/v1/agent/me', { key: k2 })).status).toBe(200);
    const params = await api(h, 'GET', `/v1/owner/agents/${agentId}/mandate-params`, { session: s2 });
    // the owner's wallet (simulated here with the owner key) approves tUSD8 and creates the mandate
    const actions = new OwnerActions(h.ctx.cfg, h.ctx.chain as LiveSettlementChain, ANVIL_KEYS.owner2);
    await actions.approve(BigInt(params.body.total_limit_units));
    const { mandateId, hash } = await actions.createMandate({ sessionKey: params.body.session_key, totalLimit: BigInt(params.body.total_limit_units), perTxLimit: BigInt(params.body.per_tx_limit_units), dailyLimit: BigInt(params.body.daily_limit_units), expiresAt: params.body.expires_at, restrictRecipients: false, recipients: [] });
    // attaching someone else's mandate is refused
    const wrong = await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/mandate`, { session: s2, body: { mandate_id: mandateId } });
    expect(wrong.status).toBe(404);
    const att = await api(h, 'POST', `/v1/owner/agents/${agentId}/mandate`, { session: s2, body: { mandate_id: mandateId, tx_hash: hash } });
    expect(att.body.ok).toBe(true);
    const first = await api(h, 'POST', '/v1/purchases', { key: k2, body: market() });
    expect(first.body.status).toBe('completed');
    const ov = await api(h, 'GET', '/v1/owner/overview', { session: s2 });
    expect(ov.body.onboarding).toMatchObject({ agent_connected: true, connection_tested: true, spending_authorized: true, first_live_purchase: true });
  });
});

describe('playground fallback', () => {
  it('runs without wallet or credentials; when the shared wallet cannot pay yet, it is a clearly labelled simulation', async () => {
    const start = await api(h, 'POST', '/v1/playground/run', { body: { preset: 'btc_report' } });
    expect(start.body.simulated).toBe(true); // the playground agent has no on-chain authorization in this suite
    expect(start.body.simulation_reason).toMatch(/being set up/);
    let view: any;
    for (let i = 0; i < 50; i++) {
      view = (await api(h, 'GET', `/v1/playground/runs/${start.body.purchase_id}`)).body;
      if (['completed', 'blocked', 'failed'].includes(view.status)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(view.status).toBe('completed');
    expect(view.mode).toBe('simulated');
    expect(view.payment.transactions).toHaveLength(0);
    expect(view.receipt.simulated).toBe(true);
    expect(view.receipt.lock_tx_hash).toBeNull();
  });
});
