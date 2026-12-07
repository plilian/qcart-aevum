import { z } from 'zod';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';
import type { AppContext } from '../context.js';
import type { Queryable } from '../db/db.js';
import { newId } from '../lib/ids.js';
import { decrypt, encrypt, randomToken, sha256 } from '../lib/crypto.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { fromUnits, toUnits } from '../lib/money.js';
import { CATEGORIES, CATEGORY_LABELS, type Category } from './catalog.js';
import { audit, securityEvent } from './audit.js';

export interface AgentRow {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  description: string | null;
  integration_type: 'rest' | 'mcp';
  status: 'active' | 'paused' | 'revoked';
  session_key_address: string;
  session_key_enc: string;
  mandate_id: string | null;
  mandate_tx_hash: string | null;
  connection_tested_at: string | null;
  last_active_at: string | null;
  created_at: string;
}

export interface PolicyRow {
  agent_id: string;
  total_budget_units: string;
  daily_limit_units: string;
  per_request_limit_units: string;
  per_tx_limit_units: string;
  allowed_categories: Category[];
  allowed_provider_ids: string[] | null;
  blocked_provider_ids: string[];
  max_risk: number;
  review_risk_above: number;
  manual_review_above_units: string | null;
  allow_data_retention: boolean;
  allow_third_party_sharing: boolean;
  allow_unverified_providers: boolean;
  require_request_signature: boolean;
  retry_limit: number;
  expires_at: string;
  version: number;
  updated_at: string;
}

export const SCOPES = ['purchase', 'discover', 'read'] as const;
export type Scope = (typeof SCOPES)[number];

// ---------------------------------------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------------------------------------

export const createAgentInput = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(280).optional(),
  integration_type: z.enum(['rest', 'mcp']).default('rest'),
});

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'agent';

export async function createAgent(ctx: AppContext, ownerId: string, input: z.infer<typeof createAgentInput>) {
  const sessionKey = generatePrivateKey();
  const sessionAddress = privateKeyToAccount(sessionKey).address;
  const id = newId('agt');
  let slug = slugify(input.name);
  const clash = await ctx.db.one(`SELECT 1 FROM agents WHERE owner_id=$1 AND slug=$2`, [ownerId, slug]);
  if (clash) slug = `${slug}-${id.slice(-4)}`;
  await ctx.db.tx(async (q) => {
    await q.query(
      `INSERT INTO agents (id, owner_id, name, slug, description, integration_type, session_key_address, session_key_enc)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, ownerId, input.name, slug, input.description ?? null, input.integration_type, sessionAddress, encrypt(ctx.cfg.masterKey, sessionKey)],
    );
    await insertDefaultPolicy(q, id);
  });
  const cred = await createCredential(ctx, ownerId, id, { scopes: [...SCOPES], ttl_days: 30 });
  await audit(ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: 'agent.created', targetType: 'agent', targetId: id, data: { name: input.name, integration_type: input.integration_type } });
  return { agent: await getAgent(ctx, ownerId, id), credential: cred };
}

export async function getAgentRow(ctx: AppContext | { db: Queryable }, agentId: string): Promise<AgentRow> {
  const a = await ctx.db.one<AgentRow>(`SELECT * FROM agents WHERE id = $1`, [agentId]);
  if (!a) throw notFound('Agent');
  return a;
}

export function publicAgent(a: AgentRow) {
  const { session_key_enc: _secret, ...rest } = a;
  return rest;
}

export async function getAgent(ctx: AppContext, ownerId: string, agentId: string) {
  const a = await ctx.db.one<AgentRow>(`SELECT * FROM agents WHERE id = $1 AND owner_id = $2`, [agentId, ownerId]);
  if (!a) throw notFound('Agent');
  const policy = await getPolicy(ctx, agentId);
  const usage = await budgetUsage(ctx, agentId);
  return { ...publicAgent(a), policy: policyView(policy), usage };
}

export async function listAgents(ctx: AppContext, ownerId: string) {
  const rows = await ctx.db.query<AgentRow>(`SELECT * FROM agents WHERE owner_id = $1 ORDER BY created_at DESC`, [ownerId]);
  return Promise.all(
    rows.map(async (a) => {
      const policy = await getPolicy(ctx, a.id);
      return { ...publicAgent(a), policy: policyView(policy), usage: await budgetUsage(ctx, a.id) };
    }),
  );
}

export function sessionKeyOf(ctx: AppContext, a: AgentRow): Hex {
  return decrypt(ctx.cfg.masterKey, a.session_key_enc) as Hex;
}

export async function setAgentStatus(ctx: AppContext, ownerId: string, agentId: string, status: 'active' | 'paused' | 'revoked') {
  const a = await ctx.db.one<AgentRow>(`SELECT * FROM agents WHERE id=$1 AND owner_id=$2`, [agentId, ownerId]);
  if (!a) throw notFound('Agent');
  if (a.status === 'revoked') throw new AppError('CONFLICT', 'A revoked agent cannot be changed. Create a new agent.', 409);
  await ctx.db.query(`UPDATE agents SET status=$1 WHERE id=$2`, [status, agentId]);
  if (status === 'revoked') {
    await ctx.db.query(`UPDATE agent_credentials SET revoked_at = now() WHERE agent_id=$1 AND revoked_at IS NULL`, [agentId]);
  }
  await audit(ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: `agent.${status === 'active' ? 'resumed' : status}`, targetType: 'agent', targetId: agentId });
  if (status !== 'active') {
    await securityEvent(ctx, {
      ownerId,
      agentId,
      type: status === 'revoked' ? 'permission_revoked' : 'agent_paused',
      severity: 'info',
      message: status === 'revoked' ? 'Owner revoked the agent and all of its credentials' : 'Owner paused the agent',
    });
  }
  return getAgent(ctx, ownerId, agentId);
}

export async function markConnectionTested(ctx: AppContext, agentId: string) {
  await ctx.db.query(`UPDATE agents SET connection_tested_at = now(), last_active_at = now() WHERE id=$1`, [agentId]);
}

// ---------------------------------------------------------------------------------------------------------
// Credentials (scoped API keys + HMAC request-signing secrets)
// ---------------------------------------------------------------------------------------------------------

export async function createCredential(
  ctx: AppContext,
  ownerId: string,
  agentId: string,
  opts: { scopes: Scope[]; ttl_days: number },
) {
  const a = await getAgentRow(ctx, agentId);
  if (a.owner_id !== ownerId) throw notFound('Agent');
  if (a.status === 'revoked') throw new AppError('AGENT_REVOKED', 'Agent is revoked', 409);
  const apiKey = `qc_sk_${randomToken(24)}`;
  const signingSecret = `qc_whsec_${randomToken(24)}`;
  const id = newId('crd');
  const expires = new Date(Date.now() + opts.ttl_days * 86_400_000);
  await ctx.db.query(
    `INSERT INTO agent_credentials (id, agent_id, prefix, key_hash, signing_secret_enc, scopes, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, agentId, apiKey.slice(0, 12), sha256(apiKey), encrypt(ctx.cfg.masterKey, signingSecret), opts.scopes, expires],
  );
  await audit(ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: 'credential.created', targetType: 'agent', targetId: agentId, data: { credential_id: id, scopes: opts.scopes } });
  return { id, api_key: apiKey, signing_secret: signingSecret, scopes: opts.scopes, expires_at: expires.toISOString(), prefix: apiKey.slice(0, 12) };
}

export async function listCredentials(ctx: AppContext, agentId: string) {
  return ctx.db.query(
    `SELECT id, prefix, scopes, expires_at, revoked_at, last_used_at, created_at FROM agent_credentials WHERE agent_id=$1 ORDER BY created_at DESC`,
    [agentId],
  );
}

export async function revokeCredential(ctx: AppContext, ownerId: string, agentId: string, credentialId: string) {
  const a = await getAgentRow(ctx, agentId);
  if (a.owner_id !== ownerId) throw notFound('Agent');
  await ctx.db.query(`UPDATE agent_credentials SET revoked_at = now() WHERE id=$1 AND agent_id=$2 AND revoked_at IS NULL`, [credentialId, agentId]);
  await audit(ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: 'credential.revoked', targetType: 'agent', targetId: agentId, data: { credential_id: credentialId } });
}

export interface AgentAuth {
  agent: AgentRow;
  credentialId: string;
  scopes: Scope[];
  signingSecret: string;
}

/** Validates an agent API key. Distinguishes unknown, expired and revoked credentials for clear errors. */
export async function authenticateAgentKey(ctx: AppContext, apiKey: string | undefined): Promise<AgentAuth> {
  if (!apiKey || !apiKey.startsWith('qc_sk_')) throw new AppError('UNAUTHORIZED', 'Missing or malformed agent API key', 401);
  const row = await ctx.db.one<any>(
    `SELECT c.id AS credential_id, c.scopes, c.expires_at, c.revoked_at, c.signing_secret_enc, a.*
       FROM agent_credentials c JOIN agents a ON a.id = c.agent_id WHERE c.key_hash = $1`,
    [sha256(apiKey)],
  );
  if (!row) throw new AppError('UNAUTHORIZED', 'Unknown agent API key', 401);
  if (row.revoked_at) {
    await securityEvent(ctx, { ownerId: row.owner_id, agentId: row.id, type: 'revoked_credential_used', severity: 'warning', message: 'A revoked credential was used' });
    throw new AppError('UNAUTHORIZED', 'Agent credential has been revoked', 401);
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await securityEvent(ctx, { ownerId: row.owner_id, agentId: row.id, type: 'expired_credential_used', severity: 'warning', message: 'An expired credential was used' });
    throw new AppError('UNAUTHORIZED', 'Agent credential has expired. Create a new one in the dashboard.', 401);
  }
  await ctx.db.query(`UPDATE agent_credentials SET last_used_at = now() WHERE id=$1`, [row.credential_id]);
  await ctx.db.query(`UPDATE agents SET last_active_at = now() WHERE id=$1`, [row.id]);
  const { credential_id, scopes, expires_at: _e, revoked_at: _r, signing_secret_enc, ...agent } = row;
  return { agent: agent as AgentRow, credentialId: credential_id, scopes, signingSecret: decrypt(ctx.cfg.masterKey, signing_secret_enc) };
}

// ---------------------------------------------------------------------------------------------------------
// Policies — deterministic spending and security rules (never modified by the AI)
// ---------------------------------------------------------------------------------------------------------

const DEFAULT_POLICY = {
  total: '5.00',
  daily: '2.00',
  perRequest: '1.00',
  perTx: '1.00',
  categories: ['market_data', 'blockchain_analytics', 'ai_inference', 'document_processing'] as Category[],
  maxRisk: 64,
  reviewAbove: 29,
  retryLimit: 2,
  ttlDays: 30,
};

async function insertDefaultPolicy(q: Queryable, agentId: string) {
  await q.query(
    `INSERT INTO policies (agent_id, total_budget_units, daily_limit_units, per_request_limit_units, per_tx_limit_units,
        allowed_categories, max_risk, review_risk_above, retry_limit, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + ($10 || ' days')::interval)`,
    [
      agentId,
      toUnits(DEFAULT_POLICY.total).toString(),
      toUnits(DEFAULT_POLICY.daily).toString(),
      toUnits(DEFAULT_POLICY.perRequest).toString(),
      toUnits(DEFAULT_POLICY.perTx).toString(),
      DEFAULT_POLICY.categories,
      DEFAULT_POLICY.maxRisk,
      DEFAULT_POLICY.reviewAbove,
      DEFAULT_POLICY.retryLimit,
      String(DEFAULT_POLICY.ttlDays),
    ],
  );
}

export async function getPolicy(ctx: AppContext | { db: Queryable }, agentId: string): Promise<PolicyRow> {
  const p = await ctx.db.one<PolicyRow>(`SELECT * FROM policies WHERE agent_id = $1`, [agentId]);
  if (!p) throw notFound('Policy');
  return p;
}

const amount = z.string().regex(/^\d{1,9}(\.\d{1,6})?$/, 'Use a decimal tUSD8 amount, e.g. "0.50"');

export const policyPatch = z
  .object({
    total_budget: amount,
    daily_limit: amount,
    per_request_limit: amount,
    per_tx_limit: amount,
    allowed_categories: z.array(z.enum(CATEGORIES)).min(1),
    allowed_provider_ids: z.array(z.string()).nullable(),
    blocked_provider_ids: z.array(z.string()),
    max_risk: z.number().int().min(0).max(100),
    review_risk_above: z.number().int().min(0).max(100),
    manual_review_above: amount.nullable(),
    allow_data_retention: z.boolean(),
    allow_third_party_sharing: z.boolean(),
    allow_unverified_providers: z.boolean(),
    require_request_signature: z.boolean(),
    retry_limit: z.number().int().min(0).max(5),
    expires_at: z.string().datetime(),
  })
  .partial()
  .strict();

export async function updatePolicy(ctx: AppContext, ownerId: string, agentId: string, patch: z.infer<typeof policyPatch>) {
  const a = await getAgentRow(ctx, agentId);
  if (a.owner_id !== ownerId) throw notFound('Agent');
  if (a.status === 'revoked') throw new AppError('AGENT_REVOKED', 'Agent is revoked', 409);
  const cur = await getPolicy(ctx, agentId);
  const next = {
    total: patch.total_budget ? toUnits(patch.total_budget) : BigInt(cur.total_budget_units),
    daily: patch.daily_limit ? toUnits(patch.daily_limit) : BigInt(cur.daily_limit_units),
    perReq: patch.per_request_limit ? toUnits(patch.per_request_limit) : BigInt(cur.per_request_limit_units),
    perTx: patch.per_tx_limit ? toUnits(patch.per_tx_limit) : BigInt(cur.per_tx_limit_units),
  };
  if (next.total <= 0n || next.daily <= 0n || next.perReq <= 0n || next.perTx <= 0n) throw badRequest('Limits must be greater than zero');
  if (next.perTx > next.total || next.perReq > next.total) throw badRequest('Per-request and per-transaction limits cannot exceed the total budget');
  if (next.perTx > next.daily) throw badRequest('Per-transaction limit cannot exceed the daily limit');
  const reviewAbove = patch.review_risk_above ?? cur.review_risk_above;
  const maxRisk = patch.max_risk ?? cur.max_risk;
  if (reviewAbove > maxRisk) throw badRequest('Review threshold must be at or below the maximum accepted risk');
  if (patch.expires_at && new Date(patch.expires_at).getTime() <= Date.now()) throw badRequest('Expiry must be in the future');

  await ctx.db.query(
    `UPDATE policies SET
       total_budget_units=$2, daily_limit_units=$3, per_request_limit_units=$4, per_tx_limit_units=$5,
       allowed_categories=COALESCE($6, allowed_categories),
       allowed_provider_ids=CASE WHEN $7::boolean THEN $8::text[] ELSE allowed_provider_ids END,
       blocked_provider_ids=COALESCE($9, blocked_provider_ids),
       max_risk=$10, review_risk_above=$11,
       manual_review_above_units=CASE WHEN $12::boolean THEN $13::bigint ELSE manual_review_above_units END,
       allow_data_retention=COALESCE($14, allow_data_retention),
       allow_third_party_sharing=COALESCE($15, allow_third_party_sharing),
       allow_unverified_providers=COALESCE($16, allow_unverified_providers),
       require_request_signature=COALESCE($17, require_request_signature),
       retry_limit=COALESCE($18, retry_limit),
       expires_at=COALESCE($19, expires_at),
       version = version + 1, updated_at = now()
     WHERE agent_id=$1`,
    [
      agentId,
      next.total.toString(),
      next.daily.toString(),
      next.perReq.toString(),
      next.perTx.toString(),
      patch.allowed_categories ?? null,
      patch.allowed_provider_ids !== undefined,
      patch.allowed_provider_ids ?? null,
      patch.blocked_provider_ids ?? null,
      maxRisk,
      reviewAbove,
      patch.manual_review_above !== undefined,
      patch.manual_review_above ? toUnits(patch.manual_review_above).toString() : null,
      patch.allow_data_retention ?? null,
      patch.allow_third_party_sharing ?? null,
      patch.allow_unverified_providers ?? null,
      patch.require_request_signature ?? null,
      patch.retry_limit ?? null,
      patch.expires_at ?? null,
    ],
  );
  await audit(ctx, { ownerId, actorType: 'owner', actorId: ownerId, action: 'policy.updated', targetType: 'agent', targetId: agentId, data: patch });
  return policyView(await getPolicy(ctx, agentId));
}

export function policyView(p: PolicyRow) {
  return {
    total_budget: fromUnits(p.total_budget_units),
    daily_limit: fromUnits(p.daily_limit_units),
    per_request_limit: fromUnits(p.per_request_limit_units),
    per_tx_limit: fromUnits(p.per_tx_limit_units),
    allowed_categories: p.allowed_categories,
    allowed_provider_ids: p.allowed_provider_ids,
    blocked_provider_ids: p.blocked_provider_ids,
    max_risk: p.max_risk,
    review_risk_above: p.review_risk_above,
    manual_review_above: p.manual_review_above_units ? fromUnits(p.manual_review_above_units) : null,
    allow_data_retention: p.allow_data_retention,
    allow_third_party_sharing: p.allow_third_party_sharing,
    allow_unverified_providers: p.allow_unverified_providers,
    require_request_signature: p.require_request_signature,
    retry_limit: p.retry_limit,
    expires_at: new Date(p.expires_at).toISOString(),
    version: p.version,
    currency: 'tUSD8',
    summary: summarizePolicy(p),
  };
}

/** Plain-language permission summary shown to owners. */
export function summarizePolicy(p: PolicyRow): string[] {
  const cats = p.allowed_categories.map((c) => CATEGORY_LABELS[c] ?? c).join(', ');
  const lines = [
    `Can spend up to ${fromUnits(p.total_budget_units)} tUSD8 in total and ${fromUnits(p.daily_limit_units)} tUSD8 per day.`,
    `Each purchase is capped at ${fromUnits(p.per_request_limit_units)} tUSD8 (single payment cap ${fromUnits(p.per_tx_limit_units)} tUSD8).`,
    `Only buys: ${cats}.`,
    `Blocks any purchase with a risk score above ${p.max_risk}/100${p.review_risk_above < p.max_risk ? `, and asks you to review scores above ${p.review_risk_above}` : ''}.`,
    p.allow_data_retention ? 'May use providers that retain request data.' : 'Never uses providers that retain or resell request data.',
    p.allow_unverified_providers ? 'May use providers without verified identity.' : 'Only uses providers with a verified identity and registered payout address.',
    `Authorization expires on ${new Date(p.expires_at).toUTCString().replace(' GMT', ' UTC')}.`,
  ];
  if (p.manual_review_above_units) lines.push(`Asks you to approve purchases above ${fromUnits(p.manual_review_above_units)} tUSD8.`);
  if (p.require_request_signature) lines.push('Requires every agent request to carry a valid HMAC signature.');
  return lines;
}

/** Off-chain budget usage, from atomic reservations. */
export async function budgetUsage(ctx: AppContext | { db: Queryable }, agentId: string) {
  const p = await getPolicy(ctx, agentId);
  const r = await ctx.db.one<{ total: string; today: string; committed: string }>(
    `SELECT COALESCE(SUM(amount_units) FILTER (WHERE status IN ('reserved','committed')),0)::text AS total,
            COALESCE(SUM(amount_units) FILTER (WHERE status IN ('reserved','committed') AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),0)::text AS today,
            COALESCE(SUM(amount_units) FILTER (WHERE status = 'committed'),0)::text AS committed
       FROM budget_reservations WHERE agent_id=$1`,
    [agentId],
  );
  const used = BigInt(r?.total ?? '0');
  const today = BigInt(r?.today ?? '0');
  const total = BigInt(p.total_budget_units);
  const daily = BigInt(p.daily_limit_units);
  return {
    authorized: fromUnits(total),
    used: fromUnits(used),
    spent: fromUnits(r?.committed ?? '0'),
    remaining: fromUnits(total > used ? total - used : 0n),
    used_today: fromUnits(today),
    remaining_today: fromUnits(daily > today ? daily - today : 0n),
    currency: 'tUSD8',
  };
}
