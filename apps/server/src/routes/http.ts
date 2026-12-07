import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { AppContext } from '../context.js';
import { AppError, unauthorized } from '../lib/errors.js';
import { hmac, safeEqual } from '../lib/crypto.js';
import { resolveSession, type Owner } from '../registry/owners.js';
import { authenticateAgentKey, getPolicy, type AgentAuth, type Scope } from '../registry/agents.js';
import { securityEvent } from '../registry/audit.js';

export const SESSION_COOKIE = 'ar_session';

export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Request validation failed',
      400,
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return r.data;
}

export function sessionToken(req: FastifyRequest): string | undefined {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Session ')) return auth.slice(8);
  return (req.cookies as Record<string, string | undefined>)?.[SESSION_COOKIE];
}

export async function requireOwner(ctx: AppContext, req: FastifyRequest): Promise<Owner> {
  const owner = await resolveSession(ctx, sessionToken(req));
  if (!owner) throw unauthorized('Sign in with your wallet (or open the demo workspace) to continue');
  return owner;
}

/**
 * Agent authentication: scoped API key + optional HMAC request signature (required when the owner's policy says so).
 * Signature = hex(HMAC-SHA256(signing_secret, `${timestamp}.${raw_body}`)), timestamp within ±300 s.
 */
export async function requireAgent(ctx: AppContext, req: FastifyRequest, scope: Scope): Promise<AgentAuth> {
  const auth = req.headers.authorization;
  const key = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : (req.headers['x-api-key'] as string | undefined);
  const a = await authenticateAgentKey(ctx, key);
  if (!a.scopes.includes(scope)) throw new AppError('FORBIDDEN', `This credential lacks the "${scope}" scope`, 403);
  const ts = req.headers['x-qcart-timestamp'] as string | undefined;
  const sig = req.headers['x-qcart-signature'] as string | undefined;
  const policy = await getPolicy(ctx, a.agent.id);
  if (sig || policy.require_request_signature) {
    const raw = (req as any).rawBody ?? '';
    const tsNum = Number(ts);
    const fresh = Number.isFinite(tsNum) && Math.abs(Date.now() / 1000 - tsNum) <= 300;
    const valid = Boolean(sig && fresh && safeEqual(hmac(a.signingSecret, `${ts}.${raw}`), sig));
    if (!valid) {
      await securityEvent(ctx, { ownerId: a.agent.owner_id, agentId: a.agent.id, type: 'invalid_request_signature', severity: 'warning', message: 'Agent request rejected: missing, stale or invalid HMAC signature' });
      throw new AppError('UNAUTHORIZED', 'Invalid or missing request signature', 401);
    }
  }
  return a;
}

export function sendError(reply: FastifyReply, e: unknown, log: AppContext['log']) {
  if (e instanceof AppError) return reply.status(e.status).send(e.toJSON());
  const err = e as any;
  if (err?.statusCode === 429) return reply.status(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } });
  if (err?.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: { code: 'VALIDATION_ERROR', message: err.message } });
  log.error({ err }, 'unhandled error');
  return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Internal error' } });
}
