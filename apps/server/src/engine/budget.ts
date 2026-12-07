import type { Queryable } from '../db/db.js';
import { AppError } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { fromUnits } from '../lib/money.js';

/**
 * Budget Manager — atomic reservations.
 * The policy row is locked (SELECT … FOR UPDATE) for the duration of the reservation transaction, so
 * concurrent purchases by the same agent are serialized and can never jointly exceed the budget.
 * On-chain mandate limits are enforced independently by the settlement contract.
 */
export async function reserveBudget(q: Queryable, agentId: string, purchaseId: string, attempt: number, amount: bigint) {
  const p = await q.one<any>(`SELECT * FROM policies WHERE agent_id = $1 FOR UPDATE`, [agentId]);
  if (!p) throw new AppError('NOT_FOUND', 'Policy not found', 404);
  const existing = await q.one<any>(`SELECT * FROM budget_reservations WHERE purchase_id=$1 AND attempt=$2`, [purchaseId, attempt]);
  if (existing) return existing; // idempotent
  const sums = await q.one<{ total: string; today: string }>(
    `SELECT COALESCE(SUM(amount_units) FILTER (WHERE status IN ('reserved','committed')),0)::text AS total,
            COALESCE(SUM(amount_units) FILTER (WHERE status IN ('reserved','committed')
                 AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),0)::text AS today
       FROM budget_reservations WHERE agent_id = $1`,
    [agentId],
  );
  const used = BigInt(sums!.total);
  const today = BigInt(sums!.today);
  if (amount > BigInt(p.per_tx_limit_units)) throw new AppError('INSUFFICIENT_BUDGET', `Amount exceeds the per-payment cap of ${fromUnits(p.per_tx_limit_units)} tUSD8`, 402);
  if (used + amount > BigInt(p.total_budget_units)) {
    throw new AppError('INSUFFICIENT_BUDGET', `Authorized budget exhausted: ${fromUnits(BigInt(p.total_budget_units) - used)} tUSD8 remaining`, 402);
  }
  if (today + amount > BigInt(p.daily_limit_units)) {
    throw new AppError('INSUFFICIENT_BUDGET', `Daily limit reached: ${fromUnits(BigInt(p.daily_limit_units) - today)} tUSD8 remaining today`, 402);
  }
  const id = newId('res');
  await q.query(
    `INSERT INTO budget_reservations (id, agent_id, purchase_id, attempt, amount_units, status) VALUES ($1,$2,$3,$4,$5,'reserved')`,
    [id, agentId, purchaseId, attempt, amount.toString()],
  );
  return { id, amount_units: amount.toString(), status: 'reserved' };
}

export async function commitReservation(q: Queryable, purchaseId: string, attempt: number) {
  await q.query(`UPDATE budget_reservations SET status='committed', updated_at=now() WHERE purchase_id=$1 AND attempt=$2 AND status='reserved'`, [purchaseId, attempt]);
}

export async function releaseReservation(q: Queryable, purchaseId: string, attempt: number) {
  await q.query(`UPDATE budget_reservations SET status='released', updated_at=now() WHERE purchase_id=$1 AND attempt=$2 AND status IN ('reserved','committed')`, [purchaseId, attempt]);
}
