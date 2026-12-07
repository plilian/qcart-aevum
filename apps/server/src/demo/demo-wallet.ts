import { createWalletClient, erc20Abi, formatEther, http, keccak256, maxUint256, parseEther, toHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { AppContext } from '../context.js';
import { LiveSettlementChain } from '../chain/chain.js';
import { OwnerActions } from '../chain/owner-actions.js';
import { fromUnits, minUnits, toUnits } from '../lib/money.js';
import { Mutex } from '../lib/mutex.js';
import { audit } from '../registry/audit.js';

/**
 * The shared demo wallet (DEMO_OWNER_PRIVATE_KEY) lets visitors try real on-chain purchases without a wallet.
 * Three rules keep it from being drained:
 *   1. Every spending authorization it signs is restricted on-chain to QCart's own demo providers, so the
 *      contract refuses to pay any other wallet (for example one a visitor registers as a provider).
 *   2. Each authorization is capped (DEMO_WALLET_MAX_TOTAL / DEMO_WALLET_MAX_PER_TX, at most 24 hours), and
 *      only DEMO_WALLET_AUTHORIZATIONS_PER_DAY are signed per day.
 *   3. The demo providers' payout keys derive from DEMO_SEED_SECRET, so their testnet earnings are returned
 *      to the demo wallet every few minutes: the demo keeps running on the same few tUSD8.
 */

const GAS_FLOOR_WEI = 300_000_000_000_000n; // 0.0003 tQDAY: below this a payout wallet gets a gas top-up
const GAS_TOPUP_WEI = 1_000_000_000_000_000n; // 0.001 tQDAY, enough for several returns
const MIN_RETURN_UNITS = toUnits('0.05');
const HOUR_MS = 3_600_000;

/** Deterministic testnet key for a demo identity (demo owner, demo provider payout wallets). */
export function demoKey(ctx: AppContext, label: string): Hex {
  return keccak256(toHex(`${ctx.cfg.DEMO_SEED_SECRET}:${label}`));
}

export interface DemoPayee {
  slug: string;
  address: Address;
  key: Hex;
}

/** QCart's own demo providers whose payout wallet derives from DEMO_SEED_SECRET (and so can be recycled). */
export async function demoPayees(ctx: AppContext): Promise<DemoPayee[]> {
  const rows = await ctx.db.query<{ slug: string; payout_address: string }>(
    `SELECT slug, payout_address FROM providers WHERE is_demo = TRUE AND payout_registered = TRUE ORDER BY slug`,
  );
  const out: DemoPayee[] = [];
  for (const r of rows) {
    const key = demoKey(ctx, `provider:${r.slug}`);
    const address = privateKeyToAccount(key).address;
    if (address.toLowerCase() === r.payout_address.toLowerCase()) out.push({ slug: r.slug, address, key });
  }
  return out;
}

export interface DemoLimits {
  totalUnits: bigint;
  perTxUnits: bigint;
  dailyUnits: bigint;
  expiresAt: number; // unix seconds
}

/** Limits for one authorization signed by the shared demo wallet: the policy's values, capped. */
export function clampDemoLimits(
  ctx: AppContext,
  p: { total_budget_units: string | number | bigint; per_tx_limit_units: string | number | bigint; daily_limit_units: string | number | bigint; expires_at: string | Date },
  opts: { maxTotal?: string; hours?: number } = {},
): DemoLimits {
  const totalUnits = minUnits(BigInt(p.total_budget_units), toUnits(opts.maxTotal ?? ctx.cfg.DEMO_WALLET_MAX_TOTAL));
  const perTxUnits = minUnits(BigInt(p.per_tx_limit_units), toUnits(ctx.cfg.DEMO_WALLET_MAX_PER_TX), totalUnits);
  const dailyUnits = minUnits(BigInt(p.daily_limit_units), totalUnits);
  const expiresAt = Math.floor(Math.min(new Date(p.expires_at).getTime(), Date.now() + (opts.hours ?? 24) * HOUR_MS) / 1000);
  return { totalUnits, perTxUnits, dailyUnits, expiresAt };
}

/**
 * Revoke spending authorizations the demo wallet signed before recipient restriction existed: an unrestricted
 * mandate could pay any registered wallet. Runs at start-up; revoking is the demo wallet's own action.
 */
export async function revokeUnrestrictedDemoMandates(ctx: AppContext): Promise<number> {
  const chain = ctx.chain;
  if (!(chain instanceof LiveSettlementChain) || !ctx.cfg.DEMO_OWNER_PRIVATE_KEY) return 0;
  const actions = new OwnerActions(ctx.cfg, chain, ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex);
  const rows = await ctx.db.query<{ id: string; mandate_id: string }>(
    `SELECT a.id, a.mandate_id FROM agents a JOIN owners o ON o.id=a.owner_id WHERE o.is_demo=TRUE AND a.mandate_id IS NOT NULL`,
  );
  let n = 0;
  for (const r of rows) {
    const m = await chain.getMandate(r.mandate_id as Hex).catch(() => null);
    if (!m || m.revoked || m.restrictRecipients || m.owner.toLowerCase() !== actions.address.toLowerCase()) continue;
    if (m.expiresAt * 1000 <= Date.now()) continue;
    const hash = await actions.revokeMandate(r.mandate_id as Hex);
    await ctx.db.query(`UPDATE agents SET mandate_id=NULL, mandate_tx_hash=NULL WHERE id=$1`, [r.id]);
    await audit(ctx, { actorType: 'system', action: 'demo.unrestricted_mandate_revoked', targetType: 'agent', targetId: r.id, data: { mandate_id: r.mandate_id, tx_hash: hash } });
    n++;
  }
  if (n) ctx.log.info(`Demo wallet: revoked ${n} unrestricted spending authorization(s)`);
  return n;
}

/** The demo wallet approves the settlement contract once; payments still only go to the restricted payees. */
export async function ensureDemoAllowance(ctx: AppContext, actions: OwnerActions) {
  const chain = ctx.chain as LiveSettlementChain;
  if ((await chain.allowance(actions.address)) < toUnits('1000')) return actions.approve(maxUint256);
  return null;
}

/** How many spending authorizations the demo wallet signed for visitors in the last 24 hours. */
export async function demoAuthorizationsToday(ctx: AppContext, ownerId: string): Promise<number> {
  const r = await ctx.db.one<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM audit_events WHERE owner_id=$1 AND action='mandate.created' AND created_at > now() - interval '1 day'`,
    [ownerId],
  );
  return Number(r?.n ?? 0);
}

const recycleLock = new Mutex();

/** Return the demo providers' tUSD8 to the demo wallet. Moves funds only between wallets QCart controls. */
export function recycleDemoEarnings(ctx: AppContext): Promise<{ slug: string; amount: string; tx_hash: Hex }[]> {
  return recycleLock.run(async () => {
    const chain = ctx.chain;
    if (!(chain instanceof LiveSettlementChain) || !ctx.cfg.DEMO_OWNER_PRIVATE_KEY) return [];
    const to = privateKeyToAccount(ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex).address;
    const done: { slug: string; amount: string; tx_hash: Hex }[] = [];
    for (const payee of await demoPayees(ctx)) {
      const balance = await chain.tokenBalance(payee.address);
      if (balance < MIN_RETURN_UNITS) continue;
      if ((await chain.nativeBalance(payee.address)) < GAS_FLOOR_WEI) {
        const topUp = await chain.sendNative(payee.address, GAS_TOPUP_WEI);
        const r = await chain.waitForReceipt(topUp, ctx.cfg.TX_TIMEOUT_MS);
        if (r.status !== 'success') throw new Error(`Gas top-up for ${payee.slug} did not confirm (${topUp})`);
      }
      const account = privateKeyToAccount(payee.key);
      const wallet = createWalletClient({ account, chain: chain.chain, transport: http(ctx.cfg.RPC_URL, { timeout: 20_000 }) });
      const hash = await wallet.writeContract({ address: chain.token, abi: erc20Abi, functionName: 'transfer', args: [to, balance], chain: chain.chain, account });
      const r = await chain.waitForReceipt(hash, ctx.cfg.TX_TIMEOUT_MS);
      if (r.status !== 'success') throw new Error(`Returning ${payee.slug} earnings did not confirm (${hash})`);
      done.push({ slug: payee.slug, amount: fromUnits(balance), tx_hash: hash });
      await audit(ctx, { actorType: 'system', action: 'demo.earnings_recycled', targetType: 'provider', targetId: payee.slug, data: { amount: fromUnits(balance), tx_hash: hash, to } });
    }
    if (done.length) ctx.log.info(`Demo wallet: returned ${done.map((d) => `${d.amount} tUSD8 from ${d.slug}`).join(', ')}`);
    return done;
  });
}

/**
 * The relayer (gas for payments) and the demo wallet (gas for visitors' authorizations) both hold testnet tQDAY.
 * When one runs low and the other has plenty, move a little across, so neither stops while the other has gas.
 */
export async function balanceDemoGas(ctx: AppContext): Promise<{ from: string; to: string; amount: string; tx_hash: Hex } | null> {
  const chain = ctx.chain;
  if (!(chain instanceof LiveSettlementChain) || !ctx.cfg.DEMO_OWNER_PRIVATE_KEY) return null;
  const owner = privateKeyToAccount(ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex);
  const [r, o] = await Promise.all([chain.nativeBalance(chain.relayer.address), chain.nativeBalance(owner.address)]);
  const LOW = parseEther('0.6');
  const PLENTY = parseEther('1.2');
  const SHARE = parseEther('0.3');
  let hash: Hex | null = null;
  let from = '';
  let to = '';
  if (r < LOW && o > PLENTY) {
    const wallet = createWalletClient({ account: owner, chain: chain.chain, transport: http(ctx.cfg.RPC_URL, { timeout: 20_000 }) });
    hash = await wallet.sendTransaction({ account: owner, chain: chain.chain, to: chain.relayer.address, value: SHARE });
    [from, to] = ['demo wallet', 'relayer'];
  } else if (o < LOW && r > PLENTY) {
    hash = await chain.sendNative(owner.address, SHARE);
    [from, to] = ['relayer', 'demo wallet'];
  }
  if (!hash) return null;
  const rec = await chain.waitForReceipt(hash, ctx.cfg.TX_TIMEOUT_MS);
  if (rec.status !== 'success') throw new Error(`Gas transfer ${from} → ${to} did not confirm (${hash})`);
  await audit(ctx, { actorType: 'system', action: 'demo.gas_shared', data: { from, to, amount: formatEther(SHARE), tx_hash: hash } });
  ctx.log.info(`Demo gas: moved ${formatEther(SHARE)} tQDAY from the ${from} to the ${to}`);
  return { from, to, amount: formatEther(SHARE), tx_hash: hash };
}

/** Background loop: return demo earnings and warn when the demo wallet runs low. */
export function startDemoRecycler(ctx: AppContext, afterRound?: () => Promise<void>): (() => void) | null {
  if (!ctx.cfg.DEMO_MODE || !ctx.cfg.DEMO_RECYCLE_EARNINGS || !(ctx.chain instanceof LiveSettlementChain) || !ctx.cfg.DEMO_OWNER_PRIVATE_KEY) return null;
  const owner = privateKeyToAccount(ctx.cfg.DEMO_OWNER_PRIVATE_KEY as Hex).address;
  const tick = async () => {
    try {
      await recycleDemoEarnings(ctx);
      await balanceDemoGas(ctx);
      if (afterRound) await afterRound();
      const left = await (ctx.chain as LiveSettlementChain).tokenBalance(owner);
      if (left < toUnits('0.5')) ctx.log.warn(`Demo wallet ${owner} holds ${fromUnits(left)} tUSD8 right now (demo earnings return every round)`);
    } catch (e) {
      ctx.log.warn({ err: e }, 'Demo earnings could not be returned this round; retrying next round');
    }
  };
  const first = setTimeout(tick, 30_000);
  const every = setInterval(tick, ctx.cfg.DEMO_RECYCLE_INTERVAL_SEC * 1000);
  first.unref?.();
  every.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
