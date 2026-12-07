import { keccak256, toHex, type Hex } from 'viem';
import type { AppContext } from '../context.js';
import { AppError } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { canonicalJson, hmac, safeEqual, sha256 } from '../lib/crypto.js';
import { fromUnits } from '../lib/money.js';
import { validateJson } from '../lib/schema.js';
import { recordDelivery, recordSecurityIncident } from '../engine/performance.js';
import { securityEvent } from '../registry/audit.js';
import { callUpstream, type ServiceRow } from './upstream.js';

/**
 * Provider Adapter — turns an existing HTTP API into a tUSD8-payable service using an HTTP 402 handshake
 * modelled on x402 (same 402 → X-PAYMENT → X-PAYMENT-RESPONSE flow and `accepts` payment-requirements shape).
 *
 * Scheme `qcart-escrow`: the payment proof is an on-chain escrow lock in AgentRouterSettlement, bound to
 * this quote (quoteHash), recipient and amount. This is QCart's own scheme; it is not QDay's official
 * x402 facilitator (whose endpoint is not publicly documented at the time of writing).
 */

export const X402_VERSION = 1;
export const QUOTE_TTL_SECONDS = 300;
export const SCHEME_LIVE = 'qcart-escrow';
export const SCHEME_SIM = 'qcart-simulated';

export interface Quote {
  v: 1;
  quote_id: string;
  service_id: string;
  amount_units: string;
  asset: string;
  decimals: number;
  recipient: string;
  chain_id: number;
  settlement_contract: string | null;
  request_hash: string;
  issued_at: string;
  expires_at: string;
  simulated: boolean;
}

export const requestHash = (input: unknown) => sha256(canonicalJson(input ?? {}));
export const quoteHashOf = (q: Quote) => keccak256(toHex(canonicalJson(q)));

export async function loadService(ctx: AppContext, idOrSlug: string): Promise<ServiceRow & { payout_address: string; payout_registered: boolean; provider_name: string; identity_status: string; is_demo: boolean }> {
  const s = await ctx.db.one(
    `SELECT s.*, p.payout_address, p.payout_registered, p.name AS provider_name, p.identity_status, p.is_demo
       FROM services s JOIN providers p ON p.id = s.provider_id WHERE s.id = $1 OR s.slug = $1`,
    [idOrSlug],
  );
  if (!s) throw new AppError('NOT_FOUND', 'Service not found', 404);
  return s;
}

export async function createQuote(ctx: AppContext, svc: Awaited<ReturnType<typeof loadService>>, input: unknown, simulated: boolean) {
  const now = new Date();
  const q: Quote = {
    v: 1,
    quote_id: newId('qte'),
    service_id: svc.id,
    amount_units: BigInt(svc.price_units).toString(),
    asset: ctx.cfg.TUSD8_ADDRESS,
    decimals: ctx.cfg.TUSD8_DECIMALS,
    recipient: svc.payout_address.toLowerCase(),
    chain_id: ctx.cfg.CHAIN_ID,
    settlement_contract: simulated ? null : ctx.cfg.SETTLEMENT_ADDRESS ?? null,
    request_hash: requestHash(input),
    issued_at: now.toISOString(),
    expires_at: new Date(now.getTime() + QUOTE_TTL_SECONDS * 1000).toISOString(),
    simulated,
  };
  const quoteHash = quoteHashOf(q);
  const signature = hmac(ctx.cfg.quoteSecret, quoteHash);
  await ctx.db.query(
    `INSERT INTO quotes (id, service_id, amount_units, recipient, request_hash, quote_hash, signature, simulated, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [q.quote_id, svc.id, q.amount_units, q.recipient, q.request_hash, quoteHash, signature, simulated, q.expires_at],
  );
  return { quote: q, quoteHash, signature };
}

/** Verifies an adapter-issued quote (integrity, signature, not tampered). Used by the buyer side too. */
export function verifyQuote(ctx: AppContext, q: Quote, quoteHash: string, signature: string): boolean {
  return quoteHashOf(q) === quoteHash && safeEqual(hmac(ctx.cfg.quoteSecret, quoteHash), signature);
}

function paymentRequirements(ctx: AppContext, svc: Awaited<ReturnType<typeof loadService>>, quote: { quote: Quote; quoteHash: string; signature: string }) {
  return {
    x402Version: X402_VERSION,
    error: 'X-PAYMENT header is required',
    accepts: [
      {
        scheme: quote.quote.simulated ? SCHEME_SIM : SCHEME_LIVE,
        network: ctx.cfg.isAevum ? 'aevum-testnet' : 'local-anvil',
        maxAmountRequired: quote.quote.amount_units,
        resource: `${ctx.cfg.PUBLIC_API_URL}/x402/${svc.slug}`,
        description: `${svc.name} — ${fromUnits(svc.price_units)} tUSD8 per request`,
        mimeType: 'application/json',
        payTo: quote.quote.recipient,
        maxTimeoutSeconds: QUOTE_TTL_SECONDS,
        asset: ctx.cfg.TUSD8_ADDRESS,
        extra: {
          chainId: ctx.cfg.CHAIN_ID,
          token: { symbol: 'tUSD8', decimals: ctx.cfg.TUSD8_DECIMALS },
          settlementContract: quote.quote.settlement_contract,
          quote: quote.quote,
          quoteHash: quote.quoteHash,
          quoteSignature: quote.signature,
          inputSchema: svc.input_schema,
          outputSchema: svc.output_schema,
        },
      },
    ],
  };
}

export interface PaymentPayload {
  x402Version: number;
  scheme: string;
  network: string;
  payload: { quoteId: string; purchaseId: Hex; txHash?: string | null };
}

export function decodePaymentHeader(h: string | undefined): PaymentPayload | null {
  if (!h) return null;
  try {
    const p = JSON.parse(Buffer.from(h, 'base64').toString('utf8'));
    if (!p?.payload?.quoteId || !/^0x[0-9a-fA-F]{64}$/.test(p?.payload?.purchaseId ?? '')) return null;
    return p;
  } catch {
    return null;
  }
}

export function encodePaymentHeader(p: PaymentPayload) {
  return Buffer.from(JSON.stringify(p)).toString('base64');
}

export interface AdapterResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Handles one call to a payment-enabled service.
 * - No payment → 402 with a signed, short-lived quote bound to this exact request.
 * - With payment → verify quote, verify on-chain escrow, prevent proof reuse, call the upstream, validate, deliver.
 * - Same proof again after a lost response → redeliver (cached result or re-execution) without a new charge.
 */
export async function handleAdapterCall(
  ctx: AppContext,
  serviceIdOrSlug: string,
  input: unknown,
  paymentHeader: string | undefined,
  opts: { simulatedQuote?: boolean; purchaseRef?: string | null } = {},
): Promise<AdapterResponse> {
  const svc = await loadService(ctx, serviceIdOrSlug);
  if (svc.status !== 'published' && svc.status !== 'testing') throw new AppError('NOT_FOUND', 'Service is not available', 404);
  const inputCheck = validateJson(svc.input_schema, input);
  if (!inputCheck.ok) throw new AppError('VALIDATION_ERROR', 'Request does not match the service input schema', 400, inputCheck.errors);

  const payment = decodePaymentHeader(paymentHeader);
  if (!payment) {
    if (paymentHeader) throw new AppError('PAYMENT_INVALID', 'X-PAYMENT header is malformed', 400);
    const simulated = Boolean(opts.simulatedQuote) || !ctx.chain;
    if (svc.availability === 'offline') throw new AppError('UPSTREAM_ERROR', 'Provider is currently unavailable; no quote issued', 503);
    if (!simulated && !svc.payout_registered) {
      throw new AppError('PAYMENT_INVALID', 'Provider payout address is not registered in the settlement contract', 409);
    }
    const quote = await createQuote(ctx, svc, input, simulated);
    return { status: 402, headers: {}, body: paymentRequirements(ctx, svc, quote) };
  }

  // ---- 1. quote integrity and binding
  const qrow = await ctx.db.one<any>(`SELECT * FROM quotes WHERE id = $1`, [payment.payload.quoteId]);
  if (!qrow || qrow.service_id !== svc.id) throw new AppError('PAYMENT_INVALID', 'Unknown quote for this service', 402);
  const simulated = qrow.simulated === true;
  if ((payment.scheme === SCHEME_SIM) !== simulated) throw new AppError('PAYMENT_INVALID', 'Payment scheme does not match the quote', 402);
  if (qrow.request_hash !== requestHash(input)) {
    throw new AppError('PAYMENT_INVALID', 'Paid request does not match the quoted request', 402);
  }
  const chain = simulated ? ctx.sim : ctx.chain;
  if (!chain) throw new AppError('CHAIN_NOT_CONFIGURED', 'Settlement chain is not configured', 503);

  // ---- 2. proof reuse protection: one on-chain purchase id ↔ one service + quote, forever
  const pid = payment.payload.purchaseId.toLowerCase();
  const existing = await ctx.db.one<any>(`SELECT * FROM payment_proofs WHERE onchain_purchase_id = $1`, [pid]);
  if (existing && (existing.service_id !== svc.id || existing.quote_id !== qrow.id)) {
    await securityEvent(ctx, { serviceId: svc.id, type: 'payment_proof_reuse', severity: 'critical', message: 'A payment proof bound to another service or quote was presented', data: { purchase_id: pid } });
    await recordSecurityIncident(ctx, svc.id);
    throw new AppError('PROOF_REUSED', 'This payment proof is already bound to a different service or quote', 409);
  }

  // ---- 3. on-chain verification of the escrow lock (source of truth)
  const escrow = await chain.getEscrow(pid as Hex);
  if (escrow.status === 'none') throw new AppError('PAYMENT_INVALID', 'No escrow lock found for this purchase id', 402);
  if (escrow.status === 'refunded') throw new AppError('PAYMENT_INVALID', 'This payment was refunded', 402);
  if (!simulated) {
    if (escrow.recipient.toLowerCase() !== qrow.recipient) throw new AppError('PAYMENT_INVALID', 'Escrow recipient does not match the quote', 402);
    if (escrow.amount < BigInt(qrow.amount_units)) throw new AppError('PAYMENT_INVALID', 'Escrowed amount is below the quoted price', 402);
    if (escrow.quoteHash.toLowerCase() !== String(qrow.quote_hash).toLowerCase()) throw new AppError('PAYMENT_INVALID', 'Escrow is bound to a different quote', 402);
    if (!existing && escrow.lockedAt * 1000 > new Date(qrow.expires_at).getTime() + 5_000) {
      throw new AppError('QUOTE_EXPIRED', 'Payment was locked after the quote expired', 402);
    }
  }

  // ---- 4. bind proof (first use) or recover (re-use of the same proof for the same purchase)
  if (!existing) {
    await ctx.db.query(
      `INSERT INTO payment_proofs (onchain_purchase_id, service_id, quote_id, tx_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [pid, svc.id, qrow.id, payment.payload.txHash ?? null],
    );
  } else if (existing.delivered && existing.cached_result) {
    return {
      status: 200,
      headers: { 'x-payment-response': encodeSettlement(ctx, true, pid, payment.payload.txHash, simulated) },
      body: { result: existing.cached_result, meta: { recovered: true, result_hash: existing.result_hash, purchase_id: pid, service_id: svc.id } },
    };
  } else if (existing.deliveries >= (svc.retry_policy?.max_redeliveries ?? 3) + 1) {
    throw new AppError('CONFLICT', 'Maximum redelivery attempts reached for this payment; request a refund', 409);
  }
  const redelivery = Boolean(existing);
  await ctx.db.query(`UPDATE payment_proofs SET deliveries = deliveries + 1 WHERE onchain_purchase_id = $1`, [pid]);
  const attempt = (existing?.deliveries ?? 0) + 1;

  // ---- 5. execute the provider's existing API
  let upstream;
  try {
    upstream = await callUpstream(ctx, svc, input as Record<string, unknown>);
  } catch (e: any) {
    const status = e?.code === 'UPSTREAM_TIMEOUT' ? 'timeout' : 'failed';
    await recordDelivery(ctx, { serviceId: svc.id, purchaseId: opts.purchaseRef, onchainPurchaseId: pid, attempt, status, error: e?.message, redelivery, simulated });
    throw e;
  }

  // ---- 6. adapter-level response validation against the published output schema
  const out = validateJson(svc.output_schema, upstream.mapped);
  if (!out.ok) {
    await recordDelivery(ctx, { serviceId: svc.id, purchaseId: opts.purchaseRef, onchainPurchaseId: pid, attempt, status: 'invalid', httpStatus: upstream.status, latencyMs: upstream.latencyMs, error: out.errors.join('; '), redelivery, simulated });
    throw new AppError('UPSTREAM_INVALID', 'Upstream response does not match the service output schema', 502, out.errors);
  }

  const resultHash = sha256(canonicalJson(upstream.mapped));
  await ctx.db.query(
    `UPDATE payment_proofs SET delivered = TRUE, cached_result = $2, result_hash = $3 WHERE onchain_purchase_id = $1`,
    [pid, upstream.mapped, resultHash],
  );
  await recordDelivery(ctx, { serviceId: svc.id, purchaseId: opts.purchaseRef, onchainPurchaseId: pid, attempt, status: 'delivered', httpStatus: upstream.status, latencyMs: upstream.latencyMs, redelivery, simulated });
  return {
    status: 200,
    headers: { 'x-payment-response': encodeSettlement(ctx, true, pid, payment.payload.txHash, simulated) },
    body: { result: upstream.mapped, meta: { recovered: false, redelivery, result_hash: resultHash, latency_ms: upstream.latencyMs, purchase_id: pid, service_id: svc.id } },
  };
}

function encodeSettlement(ctx: AppContext, success: boolean, purchaseId: string, txHash: string | null | undefined, simulated: boolean) {
  return Buffer.from(
    JSON.stringify({ success, purchaseId, transaction: simulated ? null : txHash ?? null, network: ctx.cfg.isAevum ? 'aevum-testnet' : 'local-anvil', simulated }),
  ).toString('base64');
}

/** Provider onboarding test: call the upstream with the example input, no payment, and validate the output. */
export async function testUpstream(ctx: AppContext, svc: ServiceRow, input: Record<string, unknown>) {
  const started = Date.now();
  try {
    const inputCheck = validateJson(svc.input_schema, input);
    if (!inputCheck.ok) return { ok: false, stage: 'input', errors: inputCheck.errors, latency_ms: 0 };
    const up = await callUpstream(ctx, svc, input);
    const out = validateJson(svc.output_schema, up.mapped);
    await recordDelivery(ctx, { serviceId: svc.id, attempt: 0, status: 'test', httpStatus: up.status, latencyMs: up.latencyMs, error: out.ok ? null : out.errors.join('; ') });
    return out.ok
      ? { ok: true, stage: 'complete', latency_ms: up.latencyMs, sample: up.mapped, raw_sample: up.body }
      : { ok: false, stage: 'output', errors: out.errors, latency_ms: up.latencyMs, sample: up.mapped, raw_sample: up.body };
  } catch (e: any) {
    await recordDelivery(ctx, { serviceId: svc.id, attempt: 0, status: 'test', error: e?.message });
    return { ok: false, stage: 'connection', errors: [e?.message ?? String(e)], code: e?.code, latency_ms: Date.now() - started };
  }
}
