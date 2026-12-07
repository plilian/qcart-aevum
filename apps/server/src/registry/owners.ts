import { verifyMessage, getAddress, type Hex } from 'viem';
import type { AppContext } from '../context.js';
import { newId } from '../lib/ids.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { AppError, unauthorized } from '../lib/errors.js';
import { audit } from './audit.js';

export interface Owner {
  id: string;
  wallet_address: string;
  display_name: string | null;
  is_demo: boolean;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export async function getOrCreateOwner(ctx: AppContext, address: string, opts: { isDemo?: boolean; name?: string } = {}): Promise<Owner> {
  const a = address.toLowerCase();
  const existing = await ctx.db.one<Owner>(`SELECT * FROM owners WHERE wallet_address = $1`, [a]);
  if (existing) return existing;
  const id = newId('own');
  await ctx.db.query(
    `INSERT INTO owners (id, wallet_address, display_name, is_demo) VALUES ($1,$2,$3,$4) ON CONFLICT (wallet_address) DO NOTHING`,
    [id, a, opts.name ?? null, opts.isDemo ?? false],
  );
  return (await ctx.db.one<Owner>(`SELECT * FROM owners WHERE wallet_address = $1`, [a]))!;
}

/** Sign-in-with-wallet message (EIP-4361 style, human readable). */
export function loginMessage(ctx: AppContext, address: string, nonce: string, issuedAt: string) {
  const domain = new URL(ctx.cfg.WEB_ORIGIN).host;
  return [
    `${domain} wants you to sign in with your Aevum account:`,
    getAddress(address),
    '',
    'Sign in to QCart. This signature does not authorize any payment or transaction.',
    '',
    `URI: ${ctx.cfg.WEB_ORIGIN}`,
    'Version: 1',
    `Chain ID: ${ctx.cfg.CHAIN_ID}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join('\n');
}

export async function issueNonce(ctx: AppContext, address: string) {
  const nonce = randomToken(12);
  const issuedAt = new Date().toISOString();
  await ctx.db.query(`INSERT INTO auth_nonces (nonce, address, expires_at) VALUES ($1,$2, now() + interval '10 minutes')`, [
    nonce,
    address.toLowerCase(),
  ]);
  return { nonce, message: loginMessage(ctx, address, nonce, issuedAt) };
}

export async function verifyLogin(ctx: AppContext, address: string, message: string, signature: Hex) {
  const nonceMatch = /Nonce: (\S+)/.exec(message);
  if (!nonceMatch) throw unauthorized('Malformed sign-in message');
  const nonce = nonceMatch[1];
  const row = await ctx.db.one(
    `UPDATE auth_nonces SET used = TRUE WHERE nonce = $1 AND address = $2 AND used = FALSE AND expires_at > now() RETURNING nonce`,
    [nonce, address.toLowerCase()],
  );
  if (!row) throw unauthorized('Sign-in nonce is invalid, used or expired');
  if (!message.includes(getAddress(address)) || !message.includes(`Chain ID: ${ctx.cfg.CHAIN_ID}`)) {
    throw unauthorized('Sign-in message does not match this account or network');
  }
  const ok = await verifyMessage({ address: address as Hex, message, signature });
  if (!ok) throw unauthorized('Signature verification failed');
  const owner = await getOrCreateOwner(ctx, address);
  await audit(ctx, { ownerId: owner.id, actorType: 'owner', actorId: owner.id, action: 'owner.signed_in' });
  return { owner, ...(await createSession(ctx, owner.id)) };
}

export async function createSession(ctx: AppContext, ownerId: string) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_TTL_MS);
  await ctx.db.query(`INSERT INTO owner_sessions (token_hash, owner_id, expires_at) VALUES ($1,$2,$3)`, [sha256(token), ownerId, expires]);
  return { token, expiresAt: expires.toISOString() };
}

export async function resolveSession(ctx: AppContext, token: string | undefined): Promise<Owner | null> {
  if (!token) return null;
  const row = await ctx.db.one<Owner>(
    `SELECT o.* FROM owner_sessions s JOIN owners o ON o.id = s.owner_id WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
  return row ?? null;
}

export async function endSession(ctx: AppContext, token: string | undefined) {
  if (token) await ctx.db.query(`DELETE FROM owner_sessions WHERE token_hash = $1`, [sha256(token)]);
}

export async function demoOwner(ctx: AppContext): Promise<Owner> {
  if (!ctx.cfg.DEMO_MODE) throw new AppError('FORBIDDEN', 'Demo workspace is disabled', 403);
  const owner = await ctx.db.one<Owner>(`SELECT * FROM owners WHERE is_demo = TRUE ORDER BY created_at LIMIT 1`);
  if (!owner) throw new AppError('NOT_FOUND', 'Demo workspace has not been seeded', 404);
  return owner;
}
