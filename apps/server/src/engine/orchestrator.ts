import { parseEther, type Hex, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { AppContext } from '../context.js';
import { AppError } from '../lib/errors.js';
import { newId, onchainPurchaseId, shortRef } from '../lib/ids.js';
import { canonicalJson, sha256 } from '../lib/crypto.js';
import { fromUnits, toUnits, minUnits } from '../lib/money.js';
import { bus, type PurchaseEvent } from '../lib/bus.js';
import { sleep } from '../lib/mutex.js';
import { LiveSettlementChain, revertReason, PERMANENT_REVERTS, SIMULATED_TX, type SettlementChain } from '../chain/chain.js';
import { encodePaymentHeader, verifyQuote, SCHEME_LIVE, SCHEME_SIM, type Quote } from '../adapter/adapter.js';
import { getAgentRow, getPolicy, sessionKeyOf, type AgentRow, type PolicyRow } from '../registry/agents.js';
import { audit, securityEvent, track } from '../registry/audit.js';
import { parseIntent, type PurchaseRequest, type Intent } from './intent.js';
import { assessRisk, assessTrust, checkCandidatePolicy, decide, type Candidate, type Evaluated, type Decision, type RecipientRule } from './evaluate.js';
import { reserveBudget, commitReservation, releaseReservation } from './budget.js';
import { validateResult } from './validation.js';
import { getMetrics, recordEarnings, recordRefund, recordSecurityIncident, recordValidation } from './performance.js';

/**
 * Execution Orchestrator — persistent purchase state machine.
 *
 *  created → planning → discovering → evaluating → provider_selected → [awaiting_authorization] →
 *  budget_reserved → payment_submitted → payment_pending → payment_confirmed → service_executing →
 *  result_validating → completed
 *  (+ recovering, blocked, failed, cancelled)
 *
 * Every transition is persisted before side effects, so a restart resumes safely. Payment status is always
 * reconciled against the on-chain escrow (keyed by a deterministic purchase id) before any new payment.
 */

export const TERMINAL = new Set(['completed', 'blocked', 'failed', 'cancelled']);
const STAGE_STEP: Record<string, 'discover' | 'evaluate' | 'select' | 'pay' | 'deliver' | 'done'> = {
  created: 'discover',
  planning: 'discover',
  discovering: 'discover',
  evaluating: 'evaluate',
  provider_selected: 'select',
  awaiting_authorization: 'select',
  budget_reserved: 'pay',
  payment_submitted: 'pay',
  payment_pending: 'pay',
  payment_confirmed: 'pay',
  service_executing: 'deliver',
  recovering: 'deliver',
  result_validating: 'deliver',
  completed: 'done',
  blocked: 'done',
  failed: 'done',
  cancelled: 'done',
};

interface CandidateQuote {
  quote: Quote;
  quoteHash: string;
  signature: string;
}

type Row = Record<string, any>;

export class Orchestrator {
  private running = new Map<string, Promise<void>>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly ctx: AppContext) {}

  // ---------------------------------------------------------------------------------------------------------
  // Submission (idempotent)
  // ---------------------------------------------------------------------------------------------------------

  async submit(agent: AgentRow, req: PurchaseRequest, opts: { simulate?: boolean; source?: string } = {}) {
    const simulate = Boolean(opts.simulate || req.simulate || !this.ctx.chain);
    const { wait: _w, idempotency_key, ...hashable } = req;
    const requestHash = sha256(canonicalJson({ ...hashable, simulate }));
    const existing = await this.ctx.db.one<Row>(`SELECT * FROM purchases WHERE agent_id=$1 AND idempotency_key=$2`, [agent.id, idempotency_key]);
    if (existing) {
      if (existing.request_hash !== requestHash) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'This idempotency_key was already used with a different request', 409, { purchase_id: existing.id });
      }
      await this.emit(existing.id, 'idempotent_replay', existing.stage, existing.status, 'Duplicate request detected: returning the original purchase (no new payment)');
      await track(this.ctx, 'duplicate_request_prevented', {});
      return { purchase: existing, replay: true };
    }
    let maxBudget: bigint;
    try {
      maxBudget = toUnits(req.max_budget);
    } catch {
      throw new AppError('VALIDATION_ERROR', 'max_budget must be a decimal tUSD8 amount', 400);
    }
    if (!simulate) await this.checkDemoWalletQuota(agent);
    const id = newId('pur');
    await this.ctx.db.query(
      `INSERT INTO purchases (id, agent_id, owner_id, idempotency_key, request_hash, request, task, capability, max_budget_units, optimization, mode, status, stage)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'created','created')`,
      [id, agent.id, agent.owner_id, idempotency_key, requestHash, req, req.task ?? null, req.capability ?? null, maxBudget.toString(), req.optimization, simulate ? 'simulated' : 'live'],
    );
    await this.emit(id, 'created', 'created', 'created', `Purchase ${shortRef(id)} received from agent "${agent.name}"${simulate ? ' (simulation mode)' : ''}`, { source: opts.source ?? 'rest' });
    await track(this.ctx, 'purchase_requested', { mode: simulate ? 'simulated' : 'live', source: opts.source ?? 'rest' });
    return { purchase: (await this.get(id))!, replay: false };
  }

  /**
   * The shared demo wallet pays for a limited number of on-chain purchases per day, per agent and in total, so its
   * testnet gas lasts and one visitor cannot use up everyone's share. Simulations are never limited.
   */
  private async checkDemoWalletQuota(agent: AgentRow) {
    const reason = await this.demoWalletBlock(agent);
    if (reason) throw new AppError('RATE_LIMITED', reason, 429);
  }

  /** Why the shared demo wallet cannot pay for this agent right now, or null when it can. */
  async demoWalletBlock(agent: AgentRow): Promise<string | null> {
    const o = await this.ctx.db.one<{ is_demo: boolean }>(`SELECT is_demo FROM owners WHERE id=$1`, [agent.owner_id]);
    if (!o?.is_demo) return null;
    const cfg = this.ctx.cfg;
    const r = await this.ctx.db.one<{ total: number; mine: number }>(
      `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE agent_id=$2)::int AS mine
         FROM purchases WHERE owner_id=$1 AND mode='live' AND created_at > now() - interval '1 day'`,
      [agent.owner_id, agent.id],
    );
    const simulate = 'Run it as a simulation (simulate: true) to see the same flow without an on-chain payment.';
    const perAgent = (agent as any).slug === 'playground-agent' ? cfg.DEMO_PLAYGROUND_LIVE_PER_DAY : cfg.DEMO_WALLET_PURCHASES_PER_AGENT_PER_DAY;
    if (Number(r?.mine ?? 0) >= perAgent) {
      return `This agent has made ${perAgent} on-chain purchases with the shared demo wallet today. ${simulate}`;
    }
    if (Number(r?.total ?? 0) >= cfg.DEMO_WALLET_PURCHASES_PER_DAY) {
      return `The shared demo wallet has reached today's on-chain purchase limit. ${simulate}`;
    }
    const chain = this.ctx.chain;
    if (chain instanceof LiveSettlementChain && cfg.DEMO_OWNER_PRIVATE_KEY) {
      const [gas, funds] = await Promise.all([
        chain.nativeBalance(chain.relayer.address).catch(() => null),
        chain.tokenBalance(privateKeyToAccount(cfg.DEMO_OWNER_PRIVATE_KEY as Hex).address).catch(() => null),
      ]);
      if (gas !== null && gas < parseEther(cfg.DEMO_GAS_RESERVE)) return `The shared demo wallet is out of test gas for now. ${simulate}`;
      if (funds !== null && funds < toUnits('0.50')) {
        return `The shared demo wallet is refilling: demo earnings return to it every few seconds. Try again in a minute, or ${simulate.charAt(0).toLowerCase()}${simulate.slice(1)}`;
      }
    }
    return null;
  }

  /** Runs (or joins) execution; resolves when the purchase reaches a terminal or waiting state, or on timeout. */
  async run(id: string, waitMs: number): Promise<Row> {
    const p = this.execute(id);
    await Promise.race([p, sleep(waitMs)]);
    return (await this.get(id))!;
  }

  execute(id: string): Promise<void> {
    const current = this.running.get(id);
    if (current) return current;
    const p = this.executeInner(id)
      .catch(async (e) => {
        this.ctx.log.error({ err: e, purchase: id }, 'purchase execution crashed');
        const row = await this.get(id);
        // Never mark a purchase with an uncertain payment as failed: leave it for reconciliation.
        if (row && !TERMINAL.has(row.status) && !['submitted', 'pending', 'unknown', 'locked'].includes(row.payment_state)) {
          await this.finish(id, 'failed', 'Internal error: purchase stopped safely without payment', { code: 'INTERNAL', message: String(e?.message ?? e) });
        }
      })
      .finally(() => this.running.delete(id));
    this.running.set(id, p);
    return p;
  }

  async get(id: string) {
    return this.ctx.db.one<Row>(`SELECT * FROM purchases WHERE id=$1`, [id]);
  }

  // ---------------------------------------------------------------------------------------------------------
  // Events / state
  // ---------------------------------------------------------------------------------------------------------

  async emit(purchaseId: string, type: string, stage: string, status: string, message: string, data?: unknown) {
    const row = await this.ctx.db.one<{ seq: number }>(
      `INSERT INTO purchase_events (purchase_id, seq, type, stage, status, message, data)
       VALUES ($1, COALESCE((SELECT MAX(seq) FROM purchase_events WHERE purchase_id=$1),0)+1, $2,$3,$4,$5,$6) RETURNING seq`,
      [purchaseId, type, stage, status, message, data ?? null],
    );
    const ev: PurchaseEvent = { purchaseId, seq: row!.seq, type, stage, status, message, data, at: new Date().toISOString() };
    bus.emit(`purchase:${purchaseId}`, ev);
    bus.emit('purchase', ev);
  }

  private async setStage(id: string, stage: string, fields: Record<string, unknown> = {}) {
    const keys = Object.keys(fields);
    const sets = keys.map((k, i) => `${k} = $${i + 3}`).join(', ');
    await this.ctx.db.query(
      `UPDATE purchases SET stage=$2, status=$2, updated_at=now(), lease_until = CASE WHEN locked_by IS NOT NULL THEN now() + interval '3 minutes' ELSE lease_until END${sets ? ', ' + sets : ''} WHERE id=$1`,
      [id, stage, ...keys.map((k) => fields[k])],
    );
  }

  private async update(id: string, fields: Record<string, unknown>) {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    await this.ctx.db.query(`UPDATE purchases SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [id, ...keys.map((k) => fields[k])]);
  }

  private async finish(id: string, status: 'completed' | 'blocked' | 'failed' | 'cancelled', message: string, error?: { code: string; message: string; details?: unknown }) {
    await this.ctx.db.query(`UPDATE purchases SET status=$2, stage=$2, error=$3, completed_at=now(), updated_at=now(), locked_by=NULL, lease_until=NULL WHERE id=$1`, [
      id,
      status,
      error ?? null,
    ]);
    await this.emit(id, status, status, status, message, error);
    await track(this.ctx, `purchase_${status}`, {});
  }

  private chainFor(p: Row): SettlementChain {
    if (p.mode === 'simulated') return this.ctx.sim;
    if (!this.ctx.chain) throw new AppError('CHAIN_NOT_CONFIGURED', 'Live settlement is not configured on this server', 503);
    return this.ctx.chain;
  }

  // ---------------------------------------------------------------------------------------------------------
  // State machine
  // ---------------------------------------------------------------------------------------------------------

  private async claim(id: string): Promise<boolean> {
    const r = await this.ctx.db.one(
      `UPDATE purchases SET locked_by=$2, lease_until=now() + interval '3 minutes'
        WHERE id=$1 AND (lease_until IS NULL OR lease_until < now() OR locked_by=$2) RETURNING id`,
      [id, this.ctx.instanceId],
    );
    return Boolean(r);
  }

  private async executeInner(id: string) {
    if (!(await this.claim(id))) return;
    for (let guard = 0; guard < 40; guard++) {
      const p = await this.get(id);
      if (!p || TERMINAL.has(p.status) || p.status === 'awaiting_authorization') break;
      const next = await this.step(p);
      if (next === 'stop') break;
    }
    await this.ctx.db.query(`UPDATE purchases SET locked_by=NULL, lease_until=NULL WHERE id=$1 AND locked_by=$2`, [id, this.ctx.instanceId]);
  }

  private async step(p: Row): Promise<'continue' | 'stop'> {
    switch (p.stage) {
      case 'created':
        return this.stagePlan(p);
      case 'planning':
      case 'discovering':
      case 'evaluating':
        return this.stageEvaluate(p);
      case 'provider_selected':
        return this.stageAuthorize(p);
      case 'budget_reserved':
        return this.stagePay(p);
      case 'payment_submitted':
      case 'payment_pending':
      case 'recovering':
        return this.stageReconcile(p);
      case 'payment_confirmed':
      case 'service_executing':
        return this.stageDeliver(p);
      case 'result_validating':
        return this.stageValidate(p);
      default:
        return 'stop';
    }
  }

  // ---- 1-2: validate agent, understand intent, plan, reuse
  private async stagePlan(p: Row): Promise<'continue' | 'stop'> {
    await this.setStage(p.id, 'planning');
    const agent = await getAgentRow(this.ctx, p.agent_id);
    const blocked = await this.agentHardBlocks(agent, p);
    if (blocked.length) {
      await securityEvent(this.ctx, { ownerId: p.owner_id, agentId: p.agent_id, purchaseId: p.id, type: 'purchase_blocked', severity: 'warning', message: blocked[0], data: { reasons: blocked } });
      await this.finish(p.id, 'blocked', `Blocked before discovery: ${blocked[0]}`, { code: 'POLICY_BLOCKED', message: blocked[0], details: { reasons: blocked } });
      return 'stop';
    }
    let intent: Intent;
    try {
      intent = await parseIntent(this.ctx.cfg, p.request as PurchaseRequest);
    } catch (e: any) {
      await this.finish(p.id, 'failed', e.message, { code: e.code ?? 'VALIDATION_ERROR', message: e.message, details: e.details });
      return 'stop';
    }
    const inputHash = sha256(canonicalJson(intent.input));
    const plan = {
      steps: [{ id: 'step_1', capability: intent.capability, input: intent.input, depends_on: [] as string[], estimated_cost: null as string | null }],
      concurrency: 'single step',
      reuse_checked: Boolean((p.request as PurchaseRequest).reuse_recent_result),
    };
    await this.update(p.id, { intent, plan, capability: intent.capability, input: intent.input, input_hash: inputHash });
    await this.emit(p.id, 'intent_parsed', 'planning', 'planning', `Needs capability "${intent.capability}" (${intent.parsed_by === 'structured' ? 'structured request' : `parsed by ${intent.parsed_by}`})`, {
      capability: intent.capability,
      input: intent.input,
      optimization: intent.optimization,
    });

    // Reuse a fresh, validated result this agent already paid for (avoid unnecessary purchases).
    if ((p.request as PurchaseRequest).reuse_recent_result !== false) {
      const prior = await this.ctx.db.one<Row>(
        `SELECT pu.id, pu.result, pu.result_hash, pu.completed_at, s.freshness_seconds, s.name AS service_name
           FROM purchases pu JOIN services s ON s.id = pu.selected_service_id
          WHERE pu.agent_id=$1 AND pu.capability=$2 AND pu.input_hash=$3 AND pu.status='completed' AND pu.mode=$4
            AND pu.reused_from IS NULL AND pu.result IS NOT NULL AND pu.id <> $5
            AND pu.completed_at > now() - make_interval(secs => LEAST(s.freshness_seconds, 120))
          ORDER BY pu.completed_at DESC LIMIT 1`,
        [p.agent_id, intent.capability, inputHash, p.mode, p.id],
      );
      if (prior) {
        await this.update(p.id, { result: prior.result, result_hash: prior.result_hash, reused_from: prior.id, payment_state: 'not_required', delivery_state: 'delivered', validation_state: 'passed' });
        await this.finish(p.id, 'completed', `Reused a fresh result from purchase ${shortRef(prior.id)} (${prior.service_name}); no new payment needed`);
        return 'stop';
      }
    }
    await this.setStage(p.id, 'discovering');
    return 'continue';
  }

  private async agentHardBlocks(agent: AgentRow, p: Row): Promise<string[]> {
    const reasons: string[] = [];
    if (agent.status === 'revoked') reasons.push('Agent permission has been revoked by its owner');
    if (agent.status === 'paused') reasons.push('Agent is paused by its owner');
    const policy = await getPolicy(this.ctx, agent.id);
    if (new Date(policy.expires_at).getTime() < Date.now()) reasons.push('Spending authorization has expired; the owner must renew it');
    if (p.mode === 'live') {
      if (!agent.mandate_id) reasons.push('No on-chain spending mandate: the owner must authorize spending first');
      else {
        const m = await this.chainFor(p).getMandate(agent.mandate_id as Hex);
        if (!m) reasons.push('On-chain mandate not found');
        else {
          if (m.revoked) reasons.push('On-chain spending mandate was revoked');
          if (m.expiresAt * 1000 < Date.now()) reasons.push('On-chain spending mandate has expired');
          if (m.sessionKey.toLowerCase() !== agent.session_key_address.toLowerCase()) reasons.push('On-chain mandate is bound to a different session key');
        }
      }
    }
    return reasons;
  }

  // ---- 3-9: discover, quote, trust, risk, policy, rank, select
  private async stageEvaluate(p: Row): Promise<'continue' | 'stop'> {
    const intent = p.intent as Intent;
    const agent = await getAgentRow(this.ctx, p.agent_id);
    const policy = await getPolicy(this.ctx, p.agent_id);
    // A mandate with a recipient allowlist (always the case for the shared demo wallet) can only pay listed payees:
    // providers outside the list are excluded before payment instead of failing at the on-chain lock.
    let restricted: { mandateId: Hex; demo: boolean } | null = null;
    if (p.mode === 'live' && agent.mandate_id) {
      const m = await this.chainFor(p).getMandate(agent.mandate_id as Hex).catch(() => null);
      if (m?.restrictRecipients) {
        const o = await this.ctx.db.one<{ is_demo: boolean }>(`SELECT is_demo FROM owners WHERE id=$1`, [agent.owner_id]);
        restricted = { mandateId: agent.mandate_id as Hex, demo: Boolean(o?.is_demo) };
      }
    }
    const excluded: string[] = (p.evaluation?.excluded_service_ids as string[]) ?? [];

    const services = await this.ctx.db.query<Row>(
      `SELECT s.*, p.name AS provider_name, p.identity_status, p.payout_address, p.payout_registered, p.is_demo
         FROM services s JOIN providers p ON p.id = s.provider_id
        WHERE s.status='published' AND $1 = ANY(s.capabilities)`,
      [intent.capability],
    );
    const pool = services.filter((s) => !excluded.includes(s.id) && (!intent.service_id || s.id === intent.service_id || s.slug === intent.service_id));
    await this.emit(p.id, 'discovered', 'discovering', 'discovering', `Found ${pool.length} compatible provider${pool.length === 1 ? '' : 's'} for "${intent.capability}"`, {
      services: pool.map((s) => ({ id: s.id, name: s.name, provider: s.provider_name, price: fromUnits(s.price_units) })),
    });
    if (!pool.length) {
      await this.finish(p.id, 'blocked', 'No compatible provider is available; no payment was made', { code: 'NO_ELIGIBLE_PROVIDER', message: `No published service offers "${intent.capability}"` });
      return 'stop';
    }
    await this.setStage(p.id, 'evaluating');

    // Request live quotes in parallel (pricing validation + availability check before any payment).
    const quotes = await Promise.all(pool.map((s) => this.requestQuote(p, s, intent.input)));
    const usage = await this.remaining(p, agent, policy);
    const pending = await this.ctx.db.one<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM purchases WHERE agent_id=$1 AND id<>$2 AND payment_state IN ('submitted','pending','unknown')`,
      [p.agent_id, p.id],
    );
    const dup = await this.ctx.db.one(
      `SELECT 1 FROM purchases WHERE agent_id=$1 AND id<>$2 AND input_hash=$3 AND capability=$4 AND created_at > now() - interval '60 seconds' AND payment_state IN ('locked','released','submitted','pending')`,
      [p.agent_id, p.id, p.input_hash, intent.capability],
    );
    const prices = pool.map((s) => BigInt(s.price_units)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const median = prices[Math.floor(prices.length / 2)] ?? 0n;

    // Confirmation of payee, checked on-chain (not just the cached DB flag) for every quoted recipient.
    const onchainRegistered = await Promise.all(
      pool.map(async (s, i) => {
        if (p.mode === 'simulated') return true;
        const q = quotes[i];
        const addr = (q.ok ? q.q.quote.recipient : s.payout_address) as Address;
        return this.chainFor(p).isRegisteredRecipient(addr).catch(() => false);
      }),
    );

    const evals: Evaluated[] = [];
    for (let i = 0; i < pool.length; i++) {
      const s = pool[i];
      const q = quotes[i];
      const metrics = await getMetrics(this.ctx, s.id);
      const c: Candidate = {
        service_id: s.id,
        service_name: s.name,
        provider_id: s.provider_id,
        provider_name: s.provider_name,
        category: s.category,
        capabilities: s.capabilities,
        listed_price_units: BigInt(s.price_units),
        quoted_price_units: q.ok ? BigInt(q.q.quote.amount_units) : null,
        recipient: q.ok ? q.q.quote.recipient : s.payout_address,
        payout_address: s.payout_address,
        payout_registered: Boolean(s.payout_registered) && onchainRegistered[i],
        identity_status: s.identity_status,
        is_demo: s.is_demo,
        availability: q.ok ? 'online' : 'offline',
        data_policy: s.data_policy,
        metrics,
        last_test_latency_ms: s.last_test?.latency_ms ?? null,
        description: s.description,
        quote_ok: q.ok,
        quote_error: q.ok ? null : q.error,
        quote_chain_id: q.ok ? q.q.quote.chain_id : null,
        quote_asset: q.ok ? q.q.quote.asset : null,
      };
      const trust = assessTrust(c);
      const risk = assessRisk(c, trust, {
        inputText: JSON.stringify(intent.input),
        maxBudgetUnits: BigInt(p.max_budget_units),
        remainingUnits: usage.remaining,
        remainingTodayUnits: usage.remainingToday,
        medianPriceUnits: median,
        configuredChainId: this.ctx.cfg.CHAIN_ID,
        tokenAddress: this.ctx.cfg.TUSD8_ADDRESS,
        pendingUncertainPayments: Number(pending?.n ?? 0),
        recentDuplicate: Boolean(dup),
      });
      let recipientRule: RecipientRule | undefined;
      if (restricted) {
        const ok = await this.chainFor(p).isMandateRecipientAllowed(restricted.mandateId, c.payout_address as Address).catch(() => false);
        recipientRule = {
          allowed: ok,
          detail: ok
            ? 'Payee is allowed by the on-chain spending authorization'
            : restricted.demo
              ? "The shared demo wallet only pays QCart's demo providers"
              : "Payee is not on this agent's on-chain recipient list",
        };
      }
      const pol = checkCandidatePolicy(policy, c, risk, intent.privacy.allow_data_retention || policy.allow_data_retention, recipientRule);
      evals.push({ candidate: c, trust, risk, policy: pol, capability_match: 1 });
    }
    const decision = decide(evals, intent.optimization, intent.max_latency_ms);
    const evaluation = {
      excluded_service_ids: excluded,
      candidates: evals.map((e) => ({
        service_id: e.candidate.service_id,
        service_name: e.candidate.service_name,
        provider_id: e.candidate.provider_id,
        provider_name: e.candidate.provider_name,
        is_demo: e.candidate.is_demo,
        price: fromUnits(e.candidate.quoted_price_units ?? e.candidate.listed_price_units),
        identity_status: e.candidate.identity_status,
        data_policy: e.candidate.data_policy,
        quote_ok: e.candidate.quote_ok,
        quote_error: e.candidate.quote_error,
        trust: e.trust,
        risk: e.risk,
        policy_checks: e.policy.checks,
        needs_review: e.policy.needsReview,
        latency_ms: e.candidate.metrics.avg_latency_ms ?? e.candidate.last_test_latency_ms,
        metrics: e.candidate.metrics,
      })),
      decision,
      budget: { remaining: fromUnits(usage.remaining), remaining_today: fromUnits(usage.remainingToday), source: usage.source },
      evaluated_at: new Date().toISOString(),
    };
    const quotesById = Object.fromEntries(pool.map((s, i) => [s.id, quotes[i].ok ? quotes[i].q : null]));
    for (const r of decision.rejected) {
      await this.emit(p.id, 'provider_rejected', 'evaluating', 'evaluating', `Rejected ${r.provider_name}: ${r.reasons[0]}`, r);
    }
    if (!decision.selected) {
      await this.update(p.id, { evaluation });
      await securityEvent(this.ctx, { ownerId: p.owner_id, agentId: p.agent_id, purchaseId: p.id, type: 'purchase_blocked', severity: 'info', message: 'No eligible provider; purchase stopped before payment', data: { rejected: decision.rejected.length } });
      await this.finish(p.id, 'blocked', 'No provider passed every security and policy check. No payment was made.', { code: 'NO_ELIGIBLE_PROVIDER', message: 'No eligible provider', details: { rejected: decision.rejected } });
      return 'stop';
    }
    const sel = decision.selected;
    const selQuote = quotesById[sel.service_id]!;
    await this.update(p.id, {
      evaluation,
      selected_service_id: sel.service_id,
      quote: selQuote,
      amount_units: selQuote.quote.amount_units,
    });
    await this.emit(p.id, 'provider_selected', 'provider_selected', 'provider_selected', `Selected ${sel.provider_name} at ${sel.price} tUSD8 (score ${sel.total_score}, risk ${sel.risk_score}/100)`, {
      selected: sel,
      reasons: decision.reasons,
      alternatives: decision.alternatives.map((a) => a.provider_name),
    });
    await this.setStage(p.id, 'provider_selected');
    return 'continue';
  }

  private async requestQuote(p: Row, s: Row, input: Record<string, unknown>): Promise<{ ok: true; q: CandidateQuote } | { ok: false; error: string }> {
    try {
      const res = await fetch(`${this.ctx.cfg.adapterBaseUrl}/x402/${s.slug}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(p.mode === 'simulated' ? { 'x-qcart-simulate': '1' } : {}) },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(Math.min(8000, (s.timeout_ms ?? 5000) + 2000)),
      });
      if (res.status !== 402) {
        const body: any = await res.json().catch(() => ({}));
        return { ok: false, error: body?.error?.message ?? `Adapter returned HTTP ${res.status}` };
      }
      const body: any = await res.json();
      const acc = body?.accepts?.[0];
      const quote = acc?.extra?.quote as Quote | undefined;
      if (!quote || !verifyQuote(this.ctx, quote, acc.extra.quoteHash, acc.extra.quoteSignature)) return { ok: false, error: 'Quote failed integrity verification' };
      if (Date.parse(quote.expires_at) < Date.now() + 30_000) return { ok: false, error: 'Quote expires too soon' };
      if (quote.service_id !== s.id) return { ok: false, error: 'Quote is for a different service' };
      return { ok: true, q: { quote, quoteHash: acc.extra.quoteHash, signature: acc.extra.quoteSignature } };
    } catch (e: any) {
      return { ok: false, error: e?.name === 'TimeoutError' ? 'Provider did not respond to the quote request in time' : `Provider unavailable: ${e?.message ?? e}` };
    }
  }

  /** Effective remaining budget = min(off-chain policy budget, on-chain mandate remaining). */
  private async remaining(p: Row, agent: AgentRow, policy: PolicyRow) {
    const sums = await this.ctx.db.one<{ total: string; today: string }>(
      `SELECT COALESCE(SUM(amount_units) FILTER (WHERE status IN ('reserved','committed')),0)::text AS total,
              COALESCE(SUM(amount_units) FILTER (WHERE status IN ('reserved','committed') AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),0)::text AS today
         FROM budget_reservations WHERE agent_id=$1`,
      [agent.id],
    );
    const offTotal = BigInt(policy.total_budget_units) - BigInt(sums!.total);
    const offToday = BigInt(policy.daily_limit_units) - BigInt(sums!.today);
    let remaining = offTotal < 0n ? 0n : offTotal;
    let remainingToday = offToday < 0n ? 0n : offToday;
    let source = 'policy';
    if (p.mode === 'live' && agent.mandate_id) {
      try {
        const onchain = await this.chainFor(p).remaining(agent.mandate_id as Hex);
        remaining = minUnits(remaining, onchain.total);
        remainingToday = minUnits(remainingToday, onchain.today);
        source = 'min(policy, on-chain mandate)';
      } catch {
        source = 'policy (on-chain read failed)';
      }
    }
    return { remaining, remainingToday, source };
  }

  // ---- 10-11: authorization check + atomic budget reservation
  private async stageAuthorize(p: Row): Promise<'continue' | 'stop'> {
    const selected = (p.evaluation?.decision as Decision)?.selected;
    if (selected?.needs_review && !p.evaluation?.approved_by) {
      await this.ctx.db.query(`UPDATE purchases SET status='awaiting_authorization', stage='provider_selected', updated_at=now() WHERE id=$1`, [p.id]);
      await this.emit(p.id, 'awaiting_authorization', 'awaiting_authorization', 'awaiting_authorization', 'Owner approval required by policy before payment (risk or amount above the review threshold)');
      return 'stop';
    }
    const attempt = Number(p.attempt) + 1;
    const amount = BigInt(p.amount_units);
    try {
      await this.ctx.db.tx((q) => reserveBudget(q, p.agent_id, p.id, attempt, amount));
    } catch (e: any) {
      await securityEvent(this.ctx, { ownerId: p.owner_id, agentId: p.agent_id, purchaseId: p.id, type: 'budget_exceeded', severity: 'warning', message: e.message });
      await this.finish(p.id, 'blocked', `Blocked: ${e.message}. No payment was made.`, { code: e.code ?? 'INSUFFICIENT_BUDGET', message: e.message });
      return 'stop';
    }
    const pid = onchainPurchaseId(this.ctx.cfg.CHAIN_ID, p.id, attempt);
    await this.setStage(p.id, 'budget_reserved', { attempt, onchain_purchase_id: pid });
    await this.emit(p.id, 'budget_reserved', 'budget_reserved', 'budget_reserved', `Reserved ${fromUnits(amount)} tUSD8 from the agent’s budget`, { amount: fromUnits(amount), attempt });
    return 'continue';
  }

  // ---- 12: execute payment (escrow lock) with the agent's scoped session key
  private async stagePay(p: Row): Promise<'continue' | 'stop'> {
    const chain = this.chainFor(p);
    const agent = await getAgentRow(this.ctx, p.agent_id);
    const q = p.quote as CandidateQuote;
    const pid = p.onchain_purchase_id as Hex;

    // Reconcile first: a previous run may already have paid for this exact attempt.
    const before = await chain.getEscrow(pid);
    if (before.status !== 'none') return this.onLocked(p, null);

    const existingTx = await this.ctx.db.one<Row>(`SELECT * FROM chain_transactions WHERE onchain_purchase_id=$1 AND kind='lock' AND tx_hash IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [pid]);
    if (existingTx) {
      await this.setStage(p.id, 'payment_pending', { payment_state: 'pending' });
      return 'continue';
    }
    const auth = {
      mandateId: (p.mode === 'simulated' ? '0x' + '00'.repeat(32) : agent.mandate_id) as Hex,
      purchaseId: pid,
      recipient: q.quote.recipient as Address,
      amount: BigInt(q.quote.amount_units),
      quoteHash: q.quoteHash as Hex,
      deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
    };
    const signature = await chain.signAuthorization(sessionKeyOf(this.ctx, agent), auth);
    const txRowId = newId('ctx');
    await this.ctx.db.query(`INSERT INTO chain_transactions (id, purchase_id, kind, onchain_purchase_id, status) VALUES ($1,$2,'lock',$3,'preparing')`, [txRowId, p.id, pid]);
    await this.emit(p.id, 'payment_authorized', 'budget_reserved', 'budget_reserved', 'Session key signed a purchase authorization bound to this provider, amount and quote', {
      purchase_id_onchain: pid,
      recipient: auth.recipient,
      amount: fromUnits(auth.amount),
      quote_hash: auth.quoteHash,
    });
    let hash: Hex;
    try {
      hash = await chain.lock(auth, signature);
    } catch (e) {
      const reason = revertReason(e);
      await this.ctx.db.query(`UPDATE chain_transactions SET status='failed', error=$2, updated_at=now() WHERE id=$1`, [txRowId, reason]);
      // The relayer could have broadcast before failing (network error): check the escrow before deciding.
      const after = await chain.getEscrow(pid).catch(() => null);
      if (after && after.status !== 'none') return this.onLocked(p, null);
      return this.onPaymentFailure(p, reason, !after);
    }
    await this.ctx.db.query(`UPDATE chain_transactions SET tx_hash=$2, status='submitted', updated_at=now() WHERE id=$1`, [txRowId, p.mode === 'simulated' ? null : hash]);
    await this.setStage(p.id, 'payment_submitted', { payment_state: 'submitted' });
    await this.emit(p.id, 'payment_submitted', 'payment_submitted', 'payment_submitted', p.mode === 'simulated' ? 'Simulated escrow lock (no blockchain transaction)' : `Escrow lock submitted to ${chain.info().name}`, {
      tx_hash: p.mode === 'simulated' ? null : hash,
      explorer_url: p.mode === 'simulated' ? null : chain.explorerTx(hash),
    });
    return 'continue';
  }

  private async onPaymentFailure(p: Row, reason: string, uncertain: boolean): Promise<'continue' | 'stop'> {
    if (uncertain) {
      await this.setStage(p.id, 'recovering', { payment_state: 'unknown' });
      await this.emit(p.id, 'payment_uncertain', 'recovering', 'recovering', 'Payment status is uncertain; reconciling with the chain before doing anything else');
      return 'stop';
    }
    await this.ctx.db.tx((q) => releaseReservation(q, p.id, Number(p.attempt)));
    const policy = await getPolicy(this.ctx, p.agent_id);
    const permanent = PERMANENT_REVERTS.has(reason);
    if (permanent) {
      const pretty = reason === 'MandateIsRevoked' ? 'On-chain mandate was revoked' : reason === 'TotalLimitExceeded' || reason === 'DailyLimitExceeded' || reason === 'PerTxLimitExceeded' ? `On-chain spending limit reached (${reason})` : reason;
      await securityEvent(this.ctx, { ownerId: p.owner_id, agentId: p.agent_id, purchaseId: p.id, type: 'settlement_rejected_onchain', severity: 'warning', message: `Settlement contract rejected the payment: ${reason}` });
      await this.finish(p.id, 'blocked', `Settlement contract rejected the payment: ${pretty}. No funds moved.`, { code: 'POLICY_BLOCKED', message: pretty, details: { revert: reason } });
      return 'stop';
    }
    if (Number(p.attempt) <= policy.retry_limit) {
      await this.emit(p.id, 'payment_retry', 'provider_selected', 'provider_selected', `Payment reverted (${reason}); retrying within the policy’s retry limit`, { attempt: Number(p.attempt) });
      await this.setStage(p.id, 'provider_selected', { payment_state: 'reverted' });
      await sleep(1500);
      return 'continue';
    }
    await this.finish(p.id, 'failed', `Payment failed after ${p.attempt} attempts (${reason}). No funds moved.`, { code: 'PAYMENT_INVALID', message: reason });
    return 'stop';
  }

  // ---- payment confirmation / reconciliation (never pays twice while uncertain)
  private async stageReconcile(p: Row): Promise<'continue' | 'stop'> {
    const chain = this.chainFor(p);
    const pid = p.onchain_purchase_id as Hex;
    const txRow = await this.ctx.db.one<Row>(`SELECT * FROM chain_transactions WHERE onchain_purchase_id=$1 AND kind='lock' ORDER BY created_at DESC LIMIT 1`, [pid]);
    if (txRow?.tx_hash && p.stage !== 'recovering') {
      await this.setStage(p.id, 'payment_pending', { payment_state: 'pending' });
      const r = await chain.waitForReceipt(txRow.tx_hash, this.ctx.cfg.TX_TIMEOUT_MS);
      if (r.status === 'success') {
        await this.ctx.db.query(`UPDATE chain_transactions SET status='confirmed', block_number=$2, gas_used=$3, updated_at=now() WHERE id=$1`, [txRow.id, r.blockNumber?.toString() ?? null, r.gasUsed?.toString() ?? null]);
        return this.onLocked(p, txRow.tx_hash);
      }
      if (r.status === 'reverted') {
        await this.ctx.db.query(`UPDATE chain_transactions SET status='reverted', block_number=$2, updated_at=now() WHERE id=$1`, [txRow.id, r.blockNumber?.toString() ?? null]);
        await this.emit(p.id, 'payment_reverted', 'payment_pending', 'payment_pending', 'Escrow lock transaction reverted on-chain; no funds moved', { tx_hash: txRow.tx_hash });
        return this.onPaymentFailure(p, 'Reverted', false);
      }
    }
    // Timeout / unknown / restarted: the escrow keyed by the deterministic purchase id is the source of truth.
    for (let i = 0; i < 10; i++) {
      const e = await chain.getEscrow(pid).catch(() => null);
      if (e && e.status !== 'none') {
        await this.emit(p.id, 'payment_reconciled', 'recovering', 'recovering', `Reconciled: escrow is ${e.status} on-chain`, { escrow_status: e.status });
        return this.onLocked(p, txRow?.tx_hash ?? null);
      }
      if (txRow?.tx_hash) {
        const r = await chain.waitForReceipt(txRow.tx_hash, 3000);
        if (r.status === 'reverted') return this.onPaymentFailure(p, 'Reverted', false);
      } else if (!txRow || txRow.status === 'failed' || txRow.status === 'preparing') {
        // Nothing was broadcast for this attempt: safe to (re)submit the SAME purchase id.
        await this.setStage(p.id, 'budget_reserved', { payment_state: 'none' });
        return 'continue';
      }
      await sleep(3000);
    }
    await this.setStage(p.id, 'recovering', { payment_state: 'unknown' });
    await this.emit(p.id, 'payment_uncertain', 'recovering', 'recovering', 'Payment still unconfirmed; will reconcile again before any new payment');
    return 'stop';
  }

  private async onLocked(p: Row, txHash: string | null): Promise<'continue' | 'stop'> {
    const chain = this.chainFor(p);
    const escrow = await chain.getEscrow(p.onchain_purchase_id as Hex);
    if (escrow.status === 'refunded') {
      await this.ctx.db.tx((q) => releaseReservation(q, p.id, Number(p.attempt)));
      await this.setStage(p.id, 'service_executing', { payment_state: 'refunded' });
      return this.fallbackOrFail(p, 'Escrow was refunded');
    }
    const amount = escrow.amount || BigInt(p.amount_units);
    await this.setStage(p.id, 'payment_confirmed', { payment_state: escrow.status === 'released' ? 'released' : 'locked', spent_units: amount.toString() });
    const tx = txHash ?? (await this.ctx.db.one<Row>(`SELECT tx_hash FROM chain_transactions WHERE onchain_purchase_id=$1 AND kind='lock' AND tx_hash IS NOT NULL LIMIT 1`, [p.onchain_purchase_id]))?.tx_hash;
    await this.emit(p.id, 'payment_confirmed', 'payment_confirmed', 'payment_confirmed', p.mode === 'simulated' ? `Simulated payment of ${fromUnits(amount)} tUSD8 locked` : `${fromUnits(amount)} tUSD8 locked in escrow on-chain`, {
      tx_hash: p.mode === 'simulated' ? null : tx,
      explorer_url: p.mode === 'simulated' || !tx ? null : chain.explorerTx(tx),
      amount: fromUnits(amount),
    });
    return 'continue';
  }

  // ---- 13-14: retrieve the service (with redelivery without additional charge)
  private async stageDeliver(p: Row): Promise<'continue' | 'stop'> {
    await this.setStage(p.id, 'service_executing', { delivery_state: 'executing' });
    const svc = await this.ctx.db.one<Row>(`SELECT * FROM services WHERE id=$1`, [p.selected_service_id]);
    const q = p.quote as CandidateQuote;
    const lockTx = await this.ctx.db.one<Row>(`SELECT tx_hash FROM chain_transactions WHERE onchain_purchase_id=$1 AND kind='lock' AND tx_hash IS NOT NULL LIMIT 1`, [p.onchain_purchase_id]);
    const header = encodePaymentHeader({
      x402Version: 1,
      scheme: p.mode === 'simulated' ? SCHEME_SIM : SCHEME_LIVE,
      network: this.ctx.cfg.isAevum ? 'aevum-testnet' : 'local-anvil',
      payload: { quoteId: q.quote.quote_id, purchaseId: p.onchain_purchase_id, txHash: lockTx?.tx_hash ?? null },
    });
    const maxRedeliveries = Math.min(svc?.retry_policy?.max_redeliveries ?? 2, 3);
    let lastErr: any = null;
    let invalidSeen = 0;
    for (let attempt = 0; attempt <= maxRedeliveries; attempt++) {
      if (attempt > 0) {
        await this.emit(p.id, 'redelivery', 'recovering', 'recovering', `Retrying delivery with the same payment proof (attempt ${attempt + 1}); no additional charge`, { reason: lastErr?.message });
        await sleep(Math.min(4000, 600 * 2 ** (attempt - 1)));
      }
      try {
        const res = await fetch(`${this.ctx.cfg.adapterBaseUrl}/x402/${svc!.slug}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-payment': header, 'x-qcart-purchase': p.id },
          body: JSON.stringify(p.input),
          signal: AbortSignal.timeout((svc!.timeout_ms ?? 5000) + 4000),
        });
        const body: any = await res.json().catch(() => ({}));
        if (res.ok) {
          await this.update(p.id, { result: body.result, delivery_state: 'delivered' });
          await this.emit(p.id, 'delivered', 'service_executing', 'service_executing', body.meta?.recovered ? 'Result recovered from the original paid delivery (no new charge)' : `Service delivered${body.meta?.latency_ms ? ` in ${body.meta.latency_ms} ms` : ''}`, {
            recovered: Boolean(body.meta?.recovered),
            redelivery: Boolean(body.meta?.redelivery),
          });
          await this.setStage(p.id, 'result_validating');
          return 'continue';
        }
        lastErr = { code: body?.error?.code ?? `HTTP_${res.status}`, message: body?.error?.message ?? `Adapter returned HTTP ${res.status}` };
        if (lastErr.code === 'UPSTREAM_INVALID') {
          invalidSeen++;
          await this.emit(p.id, 'invalid_output', 'service_executing', 'service_executing', 'Provider returned output that does not match its schema; requesting a corrected delivery', lastErr);
          if (invalidSeen >= 2) break;
        }
        if (['PAYMENT_INVALID', 'PROOF_REUSED', 'QUOTE_EXPIRED', 'VALIDATION_ERROR'].includes(lastErr.code)) break;
      } catch (e: any) {
        lastErr = { code: e?.name === 'TimeoutError' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_ERROR', message: e?.name === 'TimeoutError' ? 'Delivery timed out' : String(e?.message ?? e) };
        await this.emit(p.id, 'delivery_interrupted', 'service_executing', 'service_executing', `Delivery interrupted after payment: ${lastErr.message}`, lastErr);
      }
    }
    await this.update(p.id, { delivery_state: 'failed' });
    return this.refundAndFallback(p, invalidSeen ? 'INVALID_OUTPUT' : 'DELIVERY_FAILED', invalidSeen ? 'Provider kept returning invalid output' : `Delivery failed: ${lastErr?.message ?? 'unknown error'}`);
  }

  // ---- 15: validate the result, then settle (release escrow)
  private async stageValidate(p: Row): Promise<'continue' | 'stop'> {
    const svc = await this.ctx.db.one<Row>(`SELECT * FROM services WHERE id=$1`, [p.selected_service_id]);
    const report = validateResult({
      capability: p.capability,
      result: p.result,
      outputSchema: svc!.output_schema,
      freshnessSeconds: svc!.freshness_seconds,
      requestedInput: p.input ?? {},
    });
    if (p.mode === 'live') await recordValidation(this.ctx, svc!.id, report.passed);
    await this.update(p.id, { validation: report, validation_state: report.passed ? 'passed' : 'failed', result_hash: report.result_hash });
    await this.emit(p.id, 'validated', 'result_validating', 'result_validating', report.passed ? `Result passed ${report.checks.length} validation checks` : `Result failed validation: ${report.checks.find((c) => !c.passed)?.detail}`, {
      checks: report.checks,
    });
    if (!report.passed) {
      if (report.quarantined) {
        await this.update(p.id, { result: null });
        if (p.mode === 'live') await recordSecurityIncident(this.ctx, svc!.id);
        await securityEvent(this.ctx, { ownerId: p.owner_id, agentId: p.agent_id, purchaseId: p.id, serviceId: svc!.id, type: 'malicious_provider_output', severity: 'critical', message: 'Provider response contained instruction-like or secret-like content; it was quarantined and never returned to the agent' });
      }
      return this.refundAndFallback(p, report.quarantined ? 'MALICIOUS_OUTPUT' : 'VALIDATION_FAILED', report.quarantined ? 'Result quarantined (malicious instructions detected)' : 'Result failed validation');
    }

    // Settle: release escrow to the provider.
    const chain = this.chainFor(p);
    const pid = p.onchain_purchase_id as Hex;
    const escrow = await chain.getEscrow(pid);
    let releaseHash: string | null = null;
    if (escrow.status === 'locked') {
      try {
        const h = await chain.release(pid);
        releaseHash = p.mode === 'simulated' ? null : h;
        const txId = newId('ctx');
        await this.ctx.db.query(`INSERT INTO chain_transactions (id, purchase_id, kind, onchain_purchase_id, tx_hash, status) VALUES ($1,$2,'release',$3,$4,'submitted')`, [txId, p.id, pid, releaseHash]);
        const r = await chain.waitForReceipt(h, this.ctx.cfg.TX_TIMEOUT_MS);
        await this.ctx.db.query(`UPDATE chain_transactions SET status=$2, block_number=$3, gas_used=$4, updated_at=now() WHERE id=$1`, [
          txId,
          r.status === 'success' ? 'confirmed' : r.status === 'reverted' ? 'reverted' : 'unknown',
          r.blockNumber?.toString() ?? null,
          r.gasUsed?.toString() ?? null,
        ]);
        if (r.status === 'reverted') return this.refundAndFallback(p, 'RELEASE_REJECTED', 'Release was rejected on-chain (recipient no longer registered)');
        if (r.status === 'timeout') {
          await this.update(p.id, { payment_state: 'releasing' });
          await this.emit(p.id, 'release_pending', 'result_validating', 'result_validating', 'Release submitted; confirmation pending (will be reconciled)', { tx_hash: releaseHash });
        }
      } catch (e) {
        const reason = revertReason(e);
        if (reason === 'RecipientNotAllowed') return this.refundAndFallback(p, 'RELEASE_REJECTED', 'Provider payout address is no longer registered');
        await this.update(p.id, { payment_state: 'releasing' });
        await this.emit(p.id, 'release_pending', 'result_validating', 'result_validating', `Release could not be confirmed yet (${reason}); result delivered, settlement will be reconciled`);
      }
    }
    const fresh = await this.get(p.id);
    if (fresh!.payment_state !== 'releasing') await this.update(p.id, { payment_state: 'released' });
    await this.ctx.db.tx((q) => commitReservation(q, p.id, Number(p.attempt)));
    if (p.mode === 'live') await recordEarnings(this.ctx, svc!.id, BigInt(p.amount_units));
    await this.emit(p.id, 'settled', 'completed', 'completed', p.mode === 'simulated' ? 'Simulated settlement completed' : `Escrow released to the provider${releaseHash ? '' : ''}`, {
      tx_hash: releaseHash,
      explorer_url: releaseHash ? chain.explorerTx(releaseHash) : null,
    });
    await audit(this.ctx, { ownerId: p.owner_id, actorType: 'agent', actorId: p.agent_id, action: 'purchase.completed', targetType: 'purchase', targetId: p.id, data: { amount: fromUnits(p.amount_units), service_id: svc!.id, mode: p.mode } });
    await this.finish(p.id, 'completed', `Delivered and settled: ${fromUnits(p.amount_units)} tUSD8 paid to ${svc!.name}`);
    return 'stop';
  }

  // ---- recovery: refund escrow, then fall back to the next eligible provider (accounting for charges)
  private async refundAndFallback(p: Row, code: string, message: string): Promise<'continue' | 'stop'> {
    const chain = this.chainFor(p);
    const pid = p.onchain_purchase_id as Hex;
    const escrow = await chain.getEscrow(pid);
    if (escrow.status === 'locked') {
      try {
        const h = await chain.refund(pid, code);
        const hash = p.mode === 'simulated' ? null : h;
        const txId = newId('ctx');
        await this.ctx.db.query(`INSERT INTO chain_transactions (id, purchase_id, kind, onchain_purchase_id, tx_hash, status) VALUES ($1,$2,'refund',$3,$4,'submitted')`, [txId, p.id, pid, hash]);
        const r = await chain.waitForReceipt(h, this.ctx.cfg.TX_TIMEOUT_MS);
        await this.ctx.db.query(`UPDATE chain_transactions SET status=$2, block_number=$3, updated_at=now() WHERE id=$1`, [txId, r.status === 'success' ? 'confirmed' : r.status === 'reverted' ? 'reverted' : 'unknown', r.blockNumber?.toString() ?? null]);
        if (r.status !== 'success') throw new Error(`refund ${r.status}`);
        if (p.mode === 'live') await recordRefund(this.ctx, p.selected_service_id);
        await this.ctx.db.tx((q) => releaseReservation(q, p.id, Number(p.attempt)));
        await this.update(p.id, { payment_state: 'refunded', spent_units: '0' });
        await this.emit(p.id, 'refunded', 'recovering', 'recovering', `${message}. Escrow of ${fromUnits(escrow.amount)} tUSD8 refunded to the owner`, { tx_hash: hash, explorer_url: hash ? chain.explorerTx(hash) : null, reason: code });
      } catch (e) {
        // Refund could not be confirmed: funds remain safely in escrow (only payer or provider can receive them).
        await this.update(p.id, { payment_state: 'refund_pending' });
        await this.finish(p.id, 'failed', `${message}. Refund is pending reconciliation; the owner can also reclaim the escrow after the window.`, { code, message: revertReason(e) });
        return 'stop';
      }
    } else if (escrow.status === 'released') {
      // Already paid to the provider: account for the charge, do not buy again.
      await this.finish(p.id, 'failed', `${message}. Payment had already been released; no fallback purchase was made.`, { code, message });
      return 'stop';
    }
    return this.fallbackOrFail(p, message);
  }

  private async fallbackOrFail(p: Row, message: string): Promise<'continue' | 'stop'> {
    const policy = await getPolicy(this.ctx, p.agent_id);
    const excluded = [...((p.evaluation?.excluded_service_ids as string[]) ?? []), p.selected_service_id];
    const alternatives = ((p.evaluation?.decision as Decision)?.alternatives ?? []).filter((a) => !excluded.includes(a.service_id));
    if (alternatives.length && Number(p.attempt) <= policy.retry_limit) {
      await this.emit(p.id, 'fallback', 'evaluating', 'evaluating', `Falling back to the next eligible provider (${alternatives[0].provider_name}); the refunded charge is not counted`, { excluded });
      await this.update(p.id, { evaluation: { ...p.evaluation, excluded_service_ids: excluded }, result: null, delivery_state: 'pending', validation_state: 'pending', validation: null });
      await this.setStage(p.id, 'evaluating');
      return 'continue';
    }
    await this.finish(p.id, 'failed', `${message}. No further eligible provider within policy; stopped safely.`, { code: 'DELIVERY_FAILED', message });
    return 'stop';
  }

  // ---------------------------------------------------------------------------------------------------------
  // Owner actions + recovery worker
  // ---------------------------------------------------------------------------------------------------------

  async approve(ownerId: string, id: string, approve: boolean) {
    const p = await this.get(id);
    if (!p || p.owner_id !== ownerId) throw new AppError('NOT_FOUND', 'Purchase not found', 404);
    if (p.status !== 'awaiting_authorization') throw new AppError('CONFLICT', 'Purchase is not awaiting approval', 409);
    if (!approve) {
      await audit(this.ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: 'purchase.rejected', targetType: 'purchase', targetId: id });
      await this.finish(id, 'cancelled', 'Owner declined the purchase. No payment was made.');
      return this.get(id);
    }
    await this.ctx.db.query(`UPDATE purchases SET evaluation = evaluation || $2::jsonb, status='provider_selected', updated_at=now() WHERE id=$1`, [id, JSON.stringify({ approved_by: ownerId, approved_at: new Date().toISOString() })]);
    await audit(this.ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: 'purchase.approved', targetType: 'purchase', targetId: id });
    await this.emit(id, 'approved', 'provider_selected', 'provider_selected', 'Owner approved the purchase');
    return this.run(id, 60_000);
  }

  /** Resume every non-terminal purchase (after restarts) and finish pending releases/refunds. */
  async recoverAll() {
    const rows = await this.ctx.db.query<Row>(
      `SELECT id FROM purchases WHERE status NOT IN ('completed','blocked','failed','cancelled','awaiting_authorization')
         AND (lease_until IS NULL OR lease_until < now()) AND updated_at < now() - interval '5 seconds' ORDER BY created_at LIMIT 20`,
    );
    for (const r of rows) if (!this.running.has(r.id)) void this.execute(r.id);
    const releasing = await this.ctx.db.query<Row>(`SELECT * FROM purchases WHERE payment_state IN ('releasing','refund_pending') AND mode='live' LIMIT 20`);
    for (const p of releasing) {
      try {
        const e = await this.chainFor(p).getEscrow(p.onchain_purchase_id);
        if (e.status === 'released') await this.update(p.id, { payment_state: 'released' });
        else if (e.status === 'refunded') {
          await this.ctx.db.tx((q) => releaseReservation(q, p.id, Number(p.attempt)));
          await this.update(p.id, { payment_state: 'refunded', spent_units: '0' });
        }
      } catch {
        /* retry next tick */
      }
    }
    return rows.length;
  }

  startRecoveryLoop(intervalMs = 15_000) {
    this.timer = setInterval(() => void this.recoverAll().catch((e) => this.ctx.log.warn({ err: e }, 'recovery tick failed')), intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}

export function stepOf(stage: string) {
  return STAGE_STEP[stage] ?? 'discover';
}
