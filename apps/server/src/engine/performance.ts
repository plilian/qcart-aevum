import type { AppContext } from '../context.js';
import type { Queryable } from '../db/db.js';
import { newId } from '../lib/ids.js';
import { fromUnits } from '../lib/money.js';

/** Performance Intelligence: measurable delivery history per service. Nothing here is estimated or seeded. */

async function ensure(q: Queryable, serviceId: string) {
  await q.query(`INSERT INTO service_stats (service_id) VALUES ($1) ON CONFLICT (service_id) DO NOTHING`, [serviceId]);
}

export async function recordDelivery(
  ctx: AppContext,
  d: {
    serviceId: string;
    purchaseId?: string | null;
    onchainPurchaseId?: string | null;
    attempt: number;
    status: 'delivered' | 'failed' | 'timeout' | 'invalid' | 'test';
    httpStatus?: number | null;
    latencyMs?: number | null;
    error?: string | null;
    redelivery?: boolean;
    /** simulated (playground) deliveries are logged but never count towards provider reputation */
    simulated?: boolean;
  },
) {
  await ctx.db.query(
    `INSERT INTO deliveries (id, purchase_id, service_id, onchain_purchase_id, attempt, status, http_status, latency_ms, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [newId('dlv'), d.purchaseId ?? null, d.serviceId, d.onchainPurchaseId ?? null, d.attempt, d.status, d.httpStatus ?? null, d.latencyMs ?? null, d.error ?? null],
  );
  if (d.status === 'test' || d.simulated) return;
  await ensure(ctx.db, d.serviceId);
  const ok = d.status === 'delivered';
  await ctx.db.query(
    `UPDATE service_stats SET total_requests = total_requests + 1,
        successful = successful + $2, failed = failed + $3,
        total_latency_ms = total_latency_ms + $4,
        redeliveries = redeliveries + $5,
        last_failure_at = CASE WHEN $3 = 1 THEN now() ELSE last_failure_at END,
        updated_at = now()
     WHERE service_id = $1`,
    [d.serviceId, ok ? 1 : 0, ok ? 0 : 1, ok ? d.latencyMs ?? 0 : 0, d.redelivery ? 1 : 0],
  );
}

export async function recordValidation(ctx: AppContext, serviceId: string, passed: boolean) {
  await ensure(ctx.db, serviceId);
  await ctx.db.query(
    `UPDATE service_stats SET validation_passed = validation_passed + $2, validation_failed = validation_failed + $3, updated_at = now() WHERE service_id=$1`,
    [serviceId, passed ? 1 : 0, passed ? 0 : 1],
  );
}

export async function recordRefund(ctx: AppContext, serviceId: string) {
  await ensure(ctx.db, serviceId);
  await ctx.db.query(`UPDATE service_stats SET refunds = refunds + 1, updated_at = now() WHERE service_id=$1`, [serviceId]);
}

export async function recordEarnings(ctx: AppContext, serviceId: string, units: bigint) {
  await ensure(ctx.db, serviceId);
  await ctx.db.query(`UPDATE service_stats SET confirmed_earnings_units = confirmed_earnings_units + $2, updated_at = now() WHERE service_id=$1`, [
    serviceId,
    units.toString(),
  ]);
}

export async function recordSecurityIncident(ctx: AppContext, serviceId: string) {
  await ensure(ctx.db, serviceId);
  await ctx.db.query(`UPDATE service_stats SET security_events = security_events + 1, updated_at = now() WHERE service_id=$1`, [serviceId]);
}

export interface ServiceMetrics {
  total_requests: number;
  successful: number;
  failed: number;
  success_rate: number | null;
  avg_latency_ms: number | null;
  redeliveries: number;
  validation_rate: number | null;
  refunds: number;
  security_events: number;
  confirmed_earnings: string;
  last_failure_at: string | null;
  /** fewer than MIN_HISTORY real deliveries: ranking treats performance as unknown */
  insufficient_history: boolean;
}

export const MIN_HISTORY = 5;

export function toMetrics(row: any | undefined): ServiceMetrics {
  const r = row ?? {};
  const total = Number(r.total_requests ?? 0);
  const ok = Number(r.successful ?? 0);
  const vp = Number(r.validation_passed ?? 0);
  const vf = Number(r.validation_failed ?? 0);
  return {
    total_requests: total,
    successful: ok,
    failed: Number(r.failed ?? 0),
    success_rate: total ? ok / total : null,
    avg_latency_ms: ok ? Math.round(Number(r.total_latency_ms ?? 0) / ok) : null,
    redeliveries: Number(r.redeliveries ?? 0),
    validation_rate: vp + vf ? vp / (vp + vf) : null,
    refunds: Number(r.refunds ?? 0),
    security_events: Number(r.security_events ?? 0),
    confirmed_earnings: fromUnits(r.confirmed_earnings_units ?? '0'),
    last_failure_at: r.last_failure_at ? new Date(r.last_failure_at).toISOString() : null,
    insufficient_history: total < MIN_HISTORY,
  };
}

export async function getMetrics(ctx: AppContext, serviceId: string): Promise<ServiceMetrics> {
  return toMetrics(await ctx.db.one(`SELECT * FROM service_stats WHERE service_id=$1`, [serviceId]));
}
