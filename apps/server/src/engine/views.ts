import type { AppContext } from '../context.js';
import { fromUnits } from '../lib/money.js';
import { shortRef } from '../lib/ids.js';
import { budgetUsage } from '../registry/agents.js';
import { stepOf } from './orchestrator.js';

type Row = Record<string, any>;

function explorer(ctx: AppContext, hash: string | null) {
  return hash && ctx.cfg.isAevum ? `${ctx.cfg.EXPLORER_URL}/tx/${hash}` : null;
}

export async function purchaseView(ctx: AppContext, p: Row, opts: { events?: boolean } = {}) {
  const [agent, svc, txs, usage] = await Promise.all([
    ctx.db.one<Row>(`SELECT id, name, slug FROM agents WHERE id=$1`, [p.agent_id]),
    p.selected_service_id
      ? ctx.db.one<Row>(`SELECT s.id, s.name, s.slug, s.category, p.name AS provider_name, p.id AS provider_id, p.is_demo, p.payout_address FROM services s JOIN providers p ON p.id=s.provider_id WHERE s.id=$1`, [p.selected_service_id])
      : null,
    ctx.db.query<Row>(`SELECT kind, tx_hash, status, block_number, gas_used, onchain_purchase_id, error, created_at FROM chain_transactions WHERE purchase_id=$1 ORDER BY created_at`, [p.id]),
    budgetUsage(ctx, p.agent_id),
  ]);
  const decision = p.evaluation?.decision ?? null;
  const selectedEval = p.evaluation?.candidates?.find((c: Row) => c.service_id === p.selected_service_id) ?? null;
  const view: Row = {
    purchase_id: p.id,
    reference: shortRef(p.id),
    status: p.status,
    stage: p.stage,
    step: stepOf(p.stage),
    mode: p.mode,
    simulated: p.mode === 'simulated',
    agent: agent ? { id: agent.id, name: agent.name } : null,
    request: {
      capability: p.capability,
      task: p.task,
      input: p.input ?? p.request?.input ?? null,
      max_budget: fromUnits(p.max_budget_units),
      optimization: p.optimization,
      idempotency_key: p.idempotency_key,
    },
    intent: p.intent ? { capability: p.intent.capability, parsed_by: p.intent.parsed_by, input: p.intent.input } : null,
    selected_provider: svc
      ? { service_id: svc.id, service_name: svc.name, service_slug: svc.slug, provider_id: svc.provider_id, provider_name: svc.provider_name, is_demo: svc.is_demo, price: fromUnits(p.amount_units) }
      : null,
    decision: decision
      ? {
          strategy: decision.strategy,
          weights: decision.weights,
          selected: decision.selected,
          alternatives: decision.alternatives,
          rejected: decision.rejected,
          reasons: decision.reasons,
          approved_by_owner: Boolean(p.evaluation?.approved_by),
        }
      : null,
    candidates: p.evaluation?.candidates ?? [],
    risk: selectedEval ? { score: selectedEval.risk.score, level: selectedEval.risk.level, factors: selectedEval.risk.factors, policy_checks: selectedEval.policy_checks } : null,
    payment: {
      state: p.payment_state,
      amount: fromUnits(p.amount_units),
      spent: fromUnits(p.spent_units),
      currency: 'tUSD8',
      network: p.mode === 'simulated' ? 'Simulation (no blockchain transaction)' : ctx.cfg.isAevum ? 'QDay Aevum Testnet' : 'Local development chain',
      chain_id: ctx.cfg.CHAIN_ID,
      onchain_purchase_id: p.onchain_purchase_id,
      attempt: p.attempt,
      transactions: txs
        .filter((t) => p.mode !== 'simulated' && t.tx_hash)
        .map((t) => ({ kind: t.kind, tx_hash: t.tx_hash, status: t.status, block_number: t.block_number, explorer_url: explorer(ctx, t.tx_hash), error: t.error })),
    },
    delivery_state: p.delivery_state,
    validation_state: p.validation_state,
    validation: p.validation,
    amount_spent: fromUnits(p.status === 'completed' ? p.spent_units : 0),
    remaining_budget: usage.remaining,
    result: p.status === 'completed' ? p.result : null,
    result_hash: p.result_hash,
    reused_from: p.reused_from,
    error: p.error,
    created_at: p.created_at,
    completed_at: p.completed_at,
  };
  view.receipt = receiptOf(ctx, p, view, txs, svc ?? null);
  if (opts.events) {
    view.events = await ctx.db.query(`SELECT seq, type, stage, status, message, data, created_at FROM purchase_events WHERE purchase_id=$1 ORDER BY seq`, [p.id]);
  }
  return view;
}

function receiptOf(ctx: AppContext, p: Row, view: Row, txs: Row[], svc: Row | null) {
  if (!['locked', 'released', 'releasing', 'refunded', 'refund_pending'].includes(p.payment_state) && !p.reused_from) return null;
  const lock = txs.find((t) => t.kind === 'lock' && t.tx_hash);
  const settle = txs.filter((t) => (t.kind === 'release' || t.kind === 'refund') && t.tx_hash).pop();
  return {
    receipt_id: `rcpt_${p.id.slice(4)}`,
    purchase_id: p.id,
    reference: view.reference,
    buyer_agent: view.agent?.name ?? null,
    provider: svc?.provider_name ?? null,
    service: svc?.name ?? null,
    recipient: svc?.payout_address ?? null,
    amount: fromUnits(p.amount_units),
    currency: 'tUSD8',
    network: view.payment.network,
    chain_id: ctx.cfg.CHAIN_ID,
    simulated: p.mode === 'simulated',
    settlement_contract: p.mode === 'simulated' ? null : ctx.cfg.SETTLEMENT_ADDRESS ?? null,
    onchain_purchase_id: p.onchain_purchase_id,
    lock_tx_hash: p.mode === 'simulated' ? null : lock?.tx_hash ?? null,
    lock_explorer_url: p.mode === 'simulated' ? null : explorer(ctx, lock?.tx_hash ?? null),
    settlement_tx_hash: p.mode === 'simulated' ? null : settle?.tx_hash ?? null,
    settlement_kind: settle?.kind ?? null,
    settlement_explorer_url: p.mode === 'simulated' ? null : explorer(ctx, settle?.tx_hash ?? null),
    confirmation_status: p.mode === 'simulated' ? 'simulated' : lock?.status ?? 'unknown',
    block_number: lock?.block_number ?? null,
    payment_state: p.payment_state,
    delivery_status: p.delivery_state,
    validation_status: p.validation_state,
    result_hash: p.result_hash,
    quote_hash: p.quote?.quoteHash ?? null,
    timestamp: p.completed_at ?? p.updated_at,
  };
}

export async function ownerOverview(ctx: AppContext, ownerId: string) {
  const [agents, stats, recent, blocked] = await Promise.all([
    ctx.db.query<Row>(`SELECT id, name, status, mandate_id, connection_tested_at FROM agents WHERE owner_id=$1`, [ownerId]),
    ctx.db.one<Row>(
      `SELECT COUNT(*) FILTER (WHERE status='completed' AND reused_from IS NULL)::int AS successful,
              COUNT(*) FILTER (WHERE status='completed' AND mode='live' AND reused_from IS NULL)::int AS successful_live,
              COUNT(*) FILTER (WHERE status='blocked')::int AS blocked,
              COUNT(*) FILTER (WHERE status='failed')::int AS failed,
              COALESCE(SUM(spent_units) FILTER (WHERE status='completed' AND mode='live'),0)::text AS spent_live,
              COALESCE(SUM(spent_units) FILTER (WHERE status='completed' AND mode='simulated'),0)::text AS spent_sim
         FROM purchases WHERE owner_id=$1`,
      [ownerId],
    ),
    ctx.db.query<Row>(
      `SELECT pu.id, pu.status, pu.mode, pu.capability, pu.amount_units, pu.payment_state, pu.created_at, a.name AS agent_name, s.name AS service_name
         FROM purchases pu JOIN agents a ON a.id = pu.agent_id LEFT JOIN services s ON s.id = pu.selected_service_id
        WHERE pu.owner_id=$1 ORDER BY pu.created_at DESC LIMIT 8`,
      [ownerId],
    ),
    ctx.db.one<Row>(`SELECT COUNT(*)::int AS n FROM security_events WHERE owner_id=$1 AND type IN ('purchase_blocked','budget_exceeded','settlement_rejected_onchain','malicious_provider_output','revoked_credential_used','expired_credential_used','invalid_request_signature')`, [ownerId]),
  ]);
  const budgets = await Promise.all(agents.map(async (a) => ({ agent_id: a.id, name: a.name, status: a.status, ...(await budgetUsage(ctx, a.id)) })));
  return {
    active_agents: agents.filter((a) => a.status === 'active').length,
    total_agents: agents.length,
    total_spent: fromUnits(stats?.spent_live ?? '0'),
    total_spent_simulated: fromUnits(stats?.spent_sim ?? '0'),
    successful_purchases: stats?.successful ?? 0,
    successful_live_purchases: stats?.successful_live ?? 0,
    blocked_purchases: stats?.blocked ?? 0,
    failed_purchases: stats?.failed ?? 0,
    blocked_risky_actions: blocked?.n ?? 0,
    budgets,
    recent: recent.map((r) => ({ ...r, reference: shortRef(r.id), amount: fromUnits(r.amount_units) })),
    onboarding: {
      agent_connected: agents.length > 0,
      connection_tested: agents.some((a) => a.connection_tested_at),
      spending_authorized: agents.some((a) => a.mandate_id),
      first_purchase: (stats?.successful ?? 0) > 0,
      first_live_purchase: (stats?.successful_live ?? 0) > 0,
    },
    currency: 'tUSD8',
  };
}
