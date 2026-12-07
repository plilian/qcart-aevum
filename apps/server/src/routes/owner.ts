import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { parseEther, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { AppContext } from '../context.js';
import type { Orchestrator } from '../engine/orchestrator.js';
import { purchaseView, ownerOverview } from '../engine/views.js';
import { AppError, notFound } from '../lib/errors.js';
import { fromUnits } from '../lib/money.js';
import { bus, type PurchaseEvent } from '../lib/bus.js';
import { shortRef } from '../lib/ids.js';
import { LiveSettlementChain } from '../chain/chain.js';
import { OwnerActions } from '../chain/owner-actions.js';
import { clampDemoLimits, demoAuthorizationsToday, demoPayees, ensureDemoAllowance } from '../demo/demo-wallet.js';
import {
  createAgent,
  createAgentInput,
  createCredential,
  getAgent,
  getAgentRow,
  getPolicy,
  listAgents,
  listCredentials,
  policyPatch,
  revokeCredential,
  setAgentStatus,
  updatePolicy,
  SCOPES,
} from '../registry/agents.js';
import { demoOwner, createSession, endSession, issueNonce, verifyLogin } from '../registry/owners.js';
import { audit, securityEvent, track } from '../registry/audit.js';
import { parse, requireOwner, sessionToken, SESSION_COOKIE } from './http.js';

const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const txHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);

export async function ownerRoutes(app: FastifyInstance, ctx: AppContext, orch: Orchestrator) {
  const cookieOpts = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: ctx.cfg.COOKIE_SECURE ?? ctx.cfg.NODE_ENV === 'production', maxAge: 12 * 3600 };

  // ---------------------------------------------------------------- auth
  app.post('/v1/auth/nonce', async (req) => {
    const { address } = parse(z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }), req.body);
    return issueNonce(ctx, address);
  });

  app.post('/v1/auth/verify', async (req, reply) => {
    const b = parse(z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), message: z.string().max(2000), signature: z.string().regex(/^0x[0-9a-fA-F]+$/) }), req.body);
    const { owner, token, expiresAt } = await verifyLogin(ctx, b.address, b.message, b.signature as Hex);
    reply.setCookie(SESSION_COOKIE, token, cookieOpts);
    return { owner, session_token: token, expires_at: expiresAt };
  });

  app.post('/v1/auth/demo', async (_req, reply) => {
    const owner = await demoOwner(ctx);
    const { token, expiresAt } = await createSession(ctx, owner.id);
    reply.setCookie(SESSION_COOKIE, token, cookieOpts);
    await track(ctx, 'demo_workspace_opened', {});
    return { owner, session_token: token, expires_at: expiresAt, demo: true };
  });

  app.get('/v1/auth/me', async (req) => {
    const owner = await requireOwner(ctx, req);
    return { owner };
  });

  app.post('/v1/auth/logout', async (req, reply) => {
    await endSession(ctx, sessionToken(req));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // ---------------------------------------------------------------- overview & agents
  app.get('/v1/owner/overview', async (req) => {
    const owner = await requireOwner(ctx, req);
    return ownerOverview(ctx, owner.id);
  });

  app.get('/v1/owner/agents', async (req) => {
    const owner = await requireOwner(ctx, req);
    return { agents: await listAgents(ctx, owner.id) };
  });

  app.post('/v1/owner/agents', async (req, reply) => {
    const owner = await requireOwner(ctx, req);
    const input = parse(createAgentInput, req.body);
    const out = await createAgent(ctx, owner.id, input);
    await track(ctx, 'setup_agent_connected', { integration: input.integration_type });
    return reply.status(201).send({ ...out, notice: 'Store the API key and signing secret now. They are shown only once.' });
  });

  app.get<{ Params: { id: string } }>('/v1/owner/agents/:id', async (req) => {
    const owner = await requireOwner(ctx, req);
    const agent = await getAgent(ctx, owner.id, req.params.id);
    const [credentials, purchases, security] = await Promise.all([
      listCredentials(ctx, agent.id),
      ctx.db.query(
        `SELECT pu.id, pu.status, pu.mode, pu.capability, pu.amount_units, pu.payment_state, pu.created_at, s.name AS service_name
           FROM purchases pu LEFT JOIN services s ON s.id = pu.selected_service_id WHERE pu.agent_id=$1 ORDER BY pu.created_at DESC LIMIT 25`,
        [agent.id],
      ),
      ctx.db.query(`SELECT * FROM security_events WHERE agent_id=$1 ORDER BY created_at DESC LIMIT 25`, [agent.id]),
    ]);
    let mandate: unknown = null;
    if (ctx.chain && agent.mandate_id) {
      try {
        const m = await ctx.chain.getMandate(agent.mandate_id as Hex);
        const r = await ctx.chain.remaining(agent.mandate_id as Hex);
        mandate = m && {
          mandate_id: agent.mandate_id,
          owner: m.owner,
          session_key: m.sessionKey,
          revoked: m.revoked,
          expires_at: new Date(m.expiresAt * 1000).toISOString(),
          total_limit: fromUnits(m.totalLimit),
          per_tx_limit: fromUnits(m.perTxLimit),
          daily_limit: fromUnits(m.dailyLimit),
          spent: fromUnits(m.spent),
          remaining_total: fromUnits(r.total),
          remaining_today: fromUnits(r.today),
          restrict_recipients: m.restrictRecipients,
          tx_hash: agent.mandate_tx_hash,
          explorer_url: agent.mandate_tx_hash && ctx.cfg.isAevum ? `${ctx.cfg.EXPLORER_URL}/tx/${agent.mandate_tx_hash}` : null,
        };
      } catch {
        mandate = { mandate_id: agent.mandate_id, error: 'Could not read the mandate from the chain' };
      }
    }
    return {
      agent,
      credentials,
      mandate,
      purchases: purchases.map((p: any) => ({ ...p, reference: shortRef(p.id), amount: fromUnits(p.amount_units) })),
      security_events: security,
    };
  });

  app.post<{ Params: { id: string } }>('/v1/owner/agents/:id/status', async (req) => {
    const owner = await requireOwner(ctx, req);
    const { status } = parse(z.object({ status: z.enum(['active', 'paused', 'revoked']) }), req.body);
    return setAgentStatus(ctx, owner.id, req.params.id, status);
  });

  app.post<{ Params: { id: string } }>('/v1/owner/agents/:id/credentials', async (req, reply) => {
    const owner = await requireOwner(ctx, req);
    const b = parse(z.object({ scopes: z.array(z.enum(SCOPES)).min(1).default([...SCOPES]), ttl_days: z.number().int().min(1).max(90).default(30) }), req.body ?? {});
    return reply.status(201).send(await createCredential(ctx, owner.id, req.params.id, b));
  });

  app.delete<{ Params: { id: string; cid: string } }>('/v1/owner/agents/:id/credentials/:cid', async (req) => {
    const owner = await requireOwner(ctx, req);
    await revokeCredential(ctx, owner.id, req.params.id, req.params.cid);
    return { ok: true };
  });

  // ---------------------------------------------------------------- policies
  app.get<{ Params: { id: string } }>('/v1/owner/agents/:id/policy', async (req) => {
    const owner = await requireOwner(ctx, req);
    const agent = await getAgent(ctx, owner.id, req.params.id);
    return agent.policy;
  });

  app.patch<{ Params: { id: string } }>('/v1/owner/agents/:id/policy', async (req) => {
    const owner = await requireOwner(ctx, req);
    const patch = parse(policyPatch, req.body);
    return updatePolicy(ctx, owner.id, req.params.id, patch);
  });

  // ---------------------------------------------------------------- on-chain mandate (spending authorization)
  /** Everything the owner's wallet needs to create the mandate (values in base units). */
  app.get<{ Params: { id: string } }>('/v1/owner/agents/:id/mandate-params', async (req) => {
    const owner = await requireOwner(ctx, req);
    const agent = await getAgentRow(ctx, req.params.id);
    if (agent.owner_id !== owner.id) throw notFound('Agent');
    const p = await getPolicy(ctx, agent.id);
    const balance = ctx.chain ? await ctx.chain.tokenBalance(owner.wallet_address as Address).catch(() => null) : null;
    const allowance = ctx.chain ? await ctx.chain.allowance(owner.wallet_address as Address).catch(() => null) : null;
    const gas = ctx.chain ? await ctx.chain.nativeBalance(owner.wallet_address as Address).catch(() => null) : null;
    const demo = owner.is_demo && ctx.cfg.DEMO_OWNER_PRIVATE_KEY ? clampDemoLimits(ctx, p) : null;
    const demoRecipients = demo ? (await demoPayees(ctx)).map((x) => x.address) : [];
    return {
      chain_id: ctx.cfg.CHAIN_ID,
      settlement_address: ctx.cfg.SETTLEMENT_ADDRESS ?? null,
      token_address: ctx.cfg.TUSD8_ADDRESS,
      token_decimals: ctx.cfg.TUSD8_DECIMALS,
      session_key: agent.session_key_address,
      total_limit_units: demo ? demo.totalUnits.toString() : p.total_budget_units,
      per_tx_limit_units: demo ? demo.perTxUnits.toString() : p.per_tx_limit_units,
      daily_limit_units: demo ? demo.dailyUnits.toString() : p.daily_limit_units,
      expires_at: demo ? demo.expiresAt : Math.floor(new Date(p.expires_at).getTime() / 1000),
      restrict_recipients: Boolean(demo),
      recipients: demoRecipients,
      demo_wallet: demo
        ? { max_total: fromUnits(demo.totalUnits), max_per_payment: fromUnits(demo.perTxUnits), hours: 24, pays_only_demo_providers: true, earnings_recycled: ctx.cfg.DEMO_RECYCLE_EARNINGS }
        : null,
      owner_wallet: owner.wallet_address,
      wallet: { tusd8_balance: balance === null ? null : fromUnits(balance), allowance: allowance === null ? null : fromUnits(allowance), tqday_wei: gas?.toString() ?? null },
      faucet_url: 'https://faucet.qday.info/en',
      live: Boolean(ctx.chain),
    };
  });

  /** Attach a mandate the owner created from their wallet. Verified against the chain, never trusted blindly. */
  app.post<{ Params: { id: string } }>('/v1/owner/agents/:id/mandate', async (req) => {
    const owner = await requireOwner(ctx, req);
    const b = parse(z.object({ mandate_id: hex32, tx_hash: txHash.optional() }), req.body);
    const agent = await getAgentRow(ctx, req.params.id);
    if (agent.owner_id !== owner.id) throw notFound('Agent');
    if (!ctx.chain) throw new AppError('CHAIN_NOT_CONFIGURED', 'Live settlement is not configured', 503);
    const m = await ctx.chain.getMandate(b.mandate_id as Hex);
    if (!m) throw new AppError('NOT_FOUND', 'Mandate not found on-chain (wait for confirmation and retry)', 404);
    if (m.owner.toLowerCase() !== owner.wallet_address) throw new AppError('FORBIDDEN', 'Mandate belongs to a different wallet', 403);
    if (m.sessionKey.toLowerCase() !== agent.session_key_address.toLowerCase()) throw new AppError('FORBIDDEN', 'Mandate authorizes a different session key', 403);
    if (m.revoked) throw new AppError('CONFLICT', 'Mandate is revoked', 409);
    await ctx.db.query(`UPDATE agents SET mandate_id=$2, mandate_tx_hash=$3 WHERE id=$1`, [agent.id, b.mandate_id, b.tx_hash ?? null]);
    await audit(ctx, { ownerId: owner.id, actorType: 'owner', actorId: owner.id, action: 'mandate.attached', targetType: 'agent', targetId: agent.id, data: { mandate_id: b.mandate_id, tx_hash: b.tx_hash } });
    await track(ctx, 'setup_spending_authorized', {});
    return { ok: true, mandate_id: b.mandate_id };
  });

  /** Demo workspace only: the server signs the owner transactions with DEMO_OWNER_PRIVATE_KEY. */
  app.post<{ Params: { id: string } }>('/v1/owner/agents/:id/mandate/demo', { config: { rateLimit: { max: 5, timeWindow: '1 day' } } }, async (req) => {
    const owner = await requireOwner(ctx, req);
    if (!owner.is_demo || !ctx.cfg.DEMO_OWNER_PRIVATE_KEY) throw new AppError('FORBIDDEN', 'Only the demo workspace can authorize spending server-side. Use your wallet.', 403);
    if (!(ctx.chain instanceof LiveSettlementChain)) throw new AppError('CHAIN_NOT_CONFIGURED', 'Live settlement is not configured', 503);
    const agent = await getAgentRow(ctx, req.params.id);
    if (agent.owner_id !== owner.id) throw notFound('Agent');
    if ((await demoAuthorizationsToday(ctx, owner.id)) >= ctx.cfg.DEMO_WALLET_AUTHORIZATIONS_PER_DAY) {
      throw new AppError('RATE_LIMITED', 'The shared demo wallet has reached today\'s limit. Connect your own Aevum wallet, or try the playground (no wallet needed).', 429);
    }
    const payees = await demoPayees(ctx);
    if (!payees.length) throw new AppError('CONFLICT', 'The demo providers are still starting. Try again in a minute.', 503);
    if ((await ctx.chain.nativeBalance(privateKeyToAccount(ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex).address)) < parseEther('0.005')) {
      throw new AppError('RATE_LIMITED', 'The shared demo wallet is out of test gas for now. Connect your own Aevum wallet, or try the playground (no wallet needed).', 429);
    }
    const p = await getPolicy(ctx, agent.id);
    const lim = clampDemoLimits(ctx, p);
    const actions = new OwnerActions(ctx.cfg, ctx.chain, ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex);
    const approveTx = await ensureDemoAllowance(ctx, actions);
    const { hash, mandateId } = await actions.createMandate({
      sessionKey: agent.session_key_address as Address,
      totalLimit: lim.totalUnits,
      perTxLimit: lim.perTxUnits,
      dailyLimit: lim.dailyUnits,
      expiresAt: lim.expiresAt,
      restrictRecipients: true,
      recipients: payees.map((x) => x.address),
    });
    // Keep the off-chain policy equal to what the demo wallet actually authorized on-chain.
    await ctx.db.query(
      `UPDATE policies SET total_budget_units=$2, per_tx_limit_units=LEAST(per_tx_limit_units,$3), per_request_limit_units=LEAST(per_request_limit_units,$3),
         daily_limit_units=$4, expires_at=to_timestamp($5), version=version+1, updated_at=now() WHERE agent_id=$1`,
      [agent.id, lim.totalUnits.toString(), lim.perTxUnits.toString(), lim.dailyUnits.toString(), lim.expiresAt],
    );
    await ctx.db.query(`UPDATE agents SET mandate_id=$2, mandate_tx_hash=$3 WHERE id=$1`, [agent.id, mandateId, hash]);
    await audit(ctx, { ownerId: owner.id, actorType: 'owner', actorId: owner.id, action: 'mandate.created', targetType: 'agent', targetId: agent.id, data: { mandate_id: mandateId, tx_hash: hash, approve_tx: approveTx, demo_wallet: true, total: fromUnits(lim.totalUnits), recipients: payees.length } });
    await track(ctx, 'setup_spending_authorized', { demo: true });
    return {
      ok: true,
      mandate_id: mandateId,
      tx_hash: hash,
      approve_tx_hash: approveTx,
      explorer_url: ctx.cfg.isAevum ? `${ctx.cfg.EXPLORER_URL}/tx/${hash}` : null,
      limits: { total: fromUnits(lim.totalUnits), per_payment: fromUnits(lim.perTxUnits), daily: fromUnits(lim.dailyUnits), expires_at: new Date(lim.expiresAt * 1000).toISOString(), pays_only_demo_providers: true },
    };
  });

  /** Revoke: on-chain revocation (wallet, or demo key) + immediate off-chain revocation of the agent. */
  app.post<{ Params: { id: string } }>('/v1/owner/agents/:id/revoke', async (req) => {
    const owner = await requireOwner(ctx, req);
    const b = parse(z.object({ tx_hash: txHash.optional(), use_demo_key: z.boolean().default(false) }), req.body ?? {});
    const agent = await getAgentRow(ctx, req.params.id);
    if (agent.owner_id !== owner.id) throw notFound('Agent');
    let revokeTx: string | null = b.tx_hash ?? null;
    let onchain: 'revoked' | 'not_applicable' | 'pending_wallet' = 'not_applicable';
    if (ctx.chain && agent.mandate_id) {
      if (b.use_demo_key && owner.is_demo && ctx.cfg.DEMO_OWNER_PRIVATE_KEY && ctx.chain instanceof LiveSettlementChain) {
        const m = await ctx.chain.getMandate(agent.mandate_id as Hex);
        if (m && !m.revoked) revokeTx = await new OwnerActions(ctx.cfg, ctx.chain, ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex).revokeMandate(agent.mandate_id as Hex);
      }
      const m = await ctx.chain.getMandate(agent.mandate_id as Hex);
      onchain = m?.revoked ? 'revoked' : 'pending_wallet';
    }
    if (revokeTx) await ctx.db.query(`INSERT INTO chain_transactions (id, kind, tx_hash, status) VALUES ($1,'revoke',$2,'confirmed') ON CONFLICT (tx_hash) DO NOTHING`, [`ctx_${Date.now()}`, revokeTx]);
    const agentView = agent.status === 'revoked' ? await getAgent(ctx, owner.id, agent.id) : await setAgentStatus(ctx, owner.id, agent.id, 'revoked');
    await securityEvent(ctx, { ownerId: owner.id, agentId: agent.id, type: 'permission_revoked', severity: 'info', message: `Spending authorization revoked${onchain === 'revoked' ? ' on-chain' : ''}`, data: { tx_hash: revokeTx } });
    return { agent: agentView, onchain_revocation: onchain, tx_hash: revokeTx, explorer_url: revokeTx && ctx.cfg.isAevum ? `${ctx.cfg.EXPLORER_URL}/tx/${revokeTx}` : null };
  });

  // ---------------------------------------------------------------- purchases
  app.get<{ Querystring: Record<string, string | undefined> }>('/v1/owner/purchases', async (req) => {
    const owner = await requireOwner(ctx, req);
    const f = req.query;
    const rows = await ctx.db.query(
      `SELECT pu.* FROM purchases pu LEFT JOIN services s ON s.id = pu.selected_service_id
        WHERE pu.owner_id=$1
          AND ($2::text IS NULL OR pu.agent_id=$2)
          AND ($3::text IS NULL OR s.provider_id=$3)
          AND ($4::text IS NULL OR pu.status=$4)
          AND ($5::text IS NULL OR pu.payment_state=$5)
          AND ($6::date IS NULL OR pu.created_at >= $6::date)
          AND ($7::text IS NULL OR pu.mode=$7)
        ORDER BY pu.created_at DESC LIMIT 100`,
      [owner.id, f.agent || null, f.provider || null, f.status || null, f.payment_state || null, f.date || null, f.mode || null],
    );
    return { purchases: await Promise.all(rows.map((r) => purchaseView(ctx, r))) };
  });

  app.get<{ Params: { id: string } }>('/v1/owner/purchases/:id', async (req) => {
    const owner = await requireOwner(ctx, req);
    const p = await ctx.db.one(`SELECT * FROM purchases WHERE id=$1 AND owner_id=$2`, [req.params.id, owner.id]);
    if (!p) throw notFound('Purchase');
    return purchaseView(ctx, p, { events: true });
  });

  app.get<{ Params: { id: string } }>('/v1/owner/purchases/:id/stream', async (req, reply) => {
    const owner = await requireOwner(ctx, req);
    const p = await ctx.db.one(`SELECT id FROM purchases WHERE id=$1 AND owner_id=$2`, [req.params.id, owner.id]);
    if (!p) throw notFound('Purchase');
    return streamPurchase(ctx, req.params.id, reply);
  });

  app.post<{ Params: { id: string } }>('/v1/owner/purchases/:id/approve', async (req) => {
    const owner = await requireOwner(ctx, req);
    const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
    const row = await orch.approve(owner.id, req.params.id, approve);
    return purchaseView(ctx, row!, { events: true });
  });

  /** Owner-triggered test purchase from the dashboard (setup step 3 / playground live mode). */
  app.post<{ Params: { id: string } }>('/v1/owner/agents/:id/test-purchase', async (req) => {
    const owner = await requireOwner(ctx, req);
    const b = parse(
      z.object({ capability: z.string().default('market_data'), input: z.record(z.string(), z.unknown()).default({ asset: 'BTC', currency: 'USD' }), max_budget: z.string().default('1.00'), optimization: z.enum(['best_value', 'lowest_cost', 'fastest']).default('best_value'), simulate: z.boolean().default(false), wait: z.boolean().default(false) }),
      req.body ?? {},
    );
    const agent = await getAgentRow(ctx, req.params.id);
    if (agent.owner_id !== owner.id) throw notFound('Agent');
    const { purchase } = await orch.submit(
      agent,
      { capability: b.capability, input: b.input, max_budget: b.max_budget, optimization: b.optimization, idempotency_key: `dash-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, reuse_recent_result: false, wait: b.wait, simulate: b.simulate },
      { simulate: b.simulate || !ctx.chain, source: 'dashboard' },
    );
    const row = b.wait ? await orch.run(purchase.id, 75_000) : (void orch.execute(purchase.id), purchase);
    return purchaseView(ctx, row, { events: true });
  });

  // ---------------------------------------------------------------- activity
  app.get<{ Querystring: { type?: string } }>('/v1/owner/activity', async (req) => {
    const owner = await requireOwner(ctx, req);
    const [events, security, audits] = await Promise.all([
      ctx.db.query(
        `SELECT e.purchase_id, e.type, e.message, e.data, e.created_at, pu.mode, a.name AS agent_name
           FROM purchase_events e JOIN purchases pu ON pu.id = e.purchase_id JOIN agents a ON a.id = pu.agent_id
          WHERE pu.owner_id=$1 AND e.type IN ('created','payment_confirmed','settled','refunded','completed','blocked','failed','redelivery','fallback','payment_retry','idempotent_replay','cancelled','approved')
          ORDER BY e.created_at DESC LIMIT 150`,
        [owner.id],
      ),
      ctx.db.query(`SELECT type, severity, message, data, agent_id, purchase_id, created_at FROM security_events WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 50`, [owner.id]),
      ctx.db.query(`SELECT action, target_type, target_id, data, created_at FROM audit_events WHERE owner_id=$1 AND action NOT IN ('purchase.completed') ORDER BY created_at DESC LIMIT 50`, [owner.id]),
    ]);
    const kindOf = (t: string) =>
      ['payment_confirmed', 'settled'].includes(t) ? 'payment' : t === 'refunded' ? 'refund' : ['blocked', 'cancelled'].includes(t) ? 'blocked' : ['redelivery', 'fallback', 'payment_retry'].includes(t) ? 'retry' : 'purchase';
    const items = [
      ...events.map((e: any) => ({ kind: kindOf(e.type), type: e.type, message: e.message, purchase_id: e.purchase_id, reference: shortRef(e.purchase_id), agent: e.agent_name, simulated: e.mode === 'simulated', tx_hash: e.data?.tx_hash ?? null, explorer_url: e.data?.explorer_url ?? null, at: e.created_at })),
      ...security.map((s: any) => ({ kind: s.type === 'permission_revoked' ? 'permission' : 'security', type: s.type, severity: s.severity, message: s.message, purchase_id: s.purchase_id, reference: s.purchase_id ? shortRef(s.purchase_id) : null, at: s.created_at })),
      ...audits.map((a: any) => ({ kind: a.action.startsWith('policy') || a.action.startsWith('mandate') || a.action.startsWith('credential') || a.action.startsWith('agent.') ? 'permission' : 'audit', type: a.action, message: describeAudit(a.action), target: a.target_id, tx_hash: a.data?.tx_hash ?? null, at: a.created_at })),
    ]
      .filter((i) => !req.query.type || i.kind === req.query.type)
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      .slice(0, 150);
    return { items };
  });

  app.get('/v1/owner/wallet', async (req) => {
    const owner = await requireOwner(ctx, req);
    if (!ctx.chain) return { address: owner.wallet_address, live: false };
    const [bal, allowance, gas] = await Promise.all([
      ctx.chain.tokenBalance(owner.wallet_address as Address).catch(() => null),
      ctx.chain.allowance(owner.wallet_address as Address).catch(() => null),
      ctx.chain.nativeBalance(owner.wallet_address as Address).catch(() => null),
    ]);
    return { address: owner.wallet_address, live: true, tusd8: bal === null ? null : fromUnits(bal), allowance: allowance === null ? null : fromUnits(allowance), tqday_wei: gas?.toString() ?? null };
  });
}

function describeAudit(action: string) {
  const map: Record<string, string> = {
    'agent.created': 'Agent connected',
    'agent.paused': 'Agent paused',
    'agent.resumed': 'Agent resumed',
    'agent.revoked': 'Agent revoked',
    'credential.created': 'API credential created',
    'credential.revoked': 'API credential revoked',
    'policy.updated': 'Spending policy updated',
    'mandate.created': 'On-chain spending mandate created',
    'mandate.attached': 'On-chain spending mandate attached',
    'purchase.approved': 'Owner approved a purchase',
    'purchase.rejected': 'Owner declined a purchase',
    'owner.signed_in': 'Signed in with wallet',
    'provider.created': 'Provider profile created',
    'provider.payout_verified': 'Payout address verified',
    'service.created': 'Service registered',
    'service.published': 'Service published',
    'service.updated': 'Service updated',
    'service.paused': 'Service paused',
  };
  return map[action] ?? action;
}

export async function streamPurchase(ctx: AppContext, purchaseId: string, reply: FastifyReply) {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'access-control-allow-origin': ctx.cfg.WEB_ORIGIN,
    'access-control-allow-credentials': 'true',
  });
  const past = await ctx.db.query(`SELECT seq, type, stage, status, message, data, created_at AS at FROM purchase_events WHERE purchase_id=$1 ORDER BY seq`, [purchaseId]);
  for (const e of past) res.write(`id: ${e.seq}\nevent: purchase\ndata: ${JSON.stringify({ purchaseId, ...e })}\n\n`);
  const onEvent = (e: PurchaseEvent) => res.write(`id: ${e.seq}\nevent: purchase\ndata: ${JSON.stringify(e)}\n\n`);
  bus.on(`purchase:${purchaseId}`, onEvent);
  const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
  res.on('close', () => {
    clearInterval(ping);
    bus.off(`purchase:${purchaseId}`, onEvent);
  });
}
