import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Runtime configuration. Every value comes from the environment (see `.env.example`).
 * QCart targets exactly one network: QDay Aevum Testnet (chain 44005) with tUSD8.
 * A local Anvil chain (31337) is accepted for development and automated tests only, and the UI labels it.
 */
const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const hexKey = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, 'must be a 0x-prefixed 32-byte hex string')
  .optional()
  .or(z.literal('').transform(() => undefined));

const addr = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 0x-prefixed address')
  .optional()
  .or(z.literal('').transform(() => undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(4000),
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  /** URL the orchestrator uses to reach the Provider Adapter (defaults to this server). */
  ADAPTER_BASE_URL: z.string().url().optional(),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  /** Session cookie Secure flag. Empty = on in production. Set false only to test over plain HTTP. */
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()))),
  LOG_LEVEL: z.string().default('info'),

  DATABASE_URL: z.string().optional().or(z.literal('').transform(() => undefined)),
  PGLITE_DATA_DIR: z.string().default('.data/pglite'),

  MASTER_ENCRYPTION_KEY: hexKey,
  QUOTE_SIGNING_SECRET: hexKey,

  // ---- Aevum ------------------------------------------------------------------------------------------
  CHAIN_ID: z.coerce.number().int().default(44005),
  RPC_URL: z.string().url().default('https://rpc-test.qday.info'),
  EXPLORER_URL: z.string().url().default('https://explorer-test.qday.info'),
  TUSD8_ADDRESS: z.string().regex(/^0x[0-9a-fA-F]{40}$/).default('0x456569838f1d43009A91ebA4263147Afd7233483'),
  TUSD8_DECIMALS: z.coerce.number().int().default(6),
  SETTLEMENT_ADDRESS: addr,
  /** Relayer/operator key. Submits lock/release/refund transactions and pays tQDAY gas. */
  RELAYER_PRIVATE_KEY: hexKey,
  CONFIRMATIONS: z.coerce.number().int().min(1).default(1),
  TX_TIMEOUT_MS: z.coerce.number().int().default(90_000),

  // ---- Demo -------------------------------------------------------------------------------------------
  DEMO_MODE: bool(true),
  SEED_DEMO_DATA: bool(true),
  /** Owner wallet of the seeded demo workspace (testnet only). Used to create the demo agent's mandate. */
  DEMO_OWNER_PRIVATE_KEY: hexKey,
  /** Secret used to derive deterministic demo provider payout addresses. */
  DEMO_SEED_SECRET: z.string().default('agentrouter-demo-providers-v1'),
  DEMO_PROVIDERS_URL: z.string().url().default('http://localhost:4100'),
  DEMO_CONTROL_TOKEN: z.string().default('local-demo-control'),
  /** Shared demo wallet: most it may authorize for one visitor's agent (tUSD8), and per payment. */
  DEMO_WALLET_MAX_TOTAL: z.string().default('2.00'),
  DEMO_WALLET_MAX_PER_TX: z.string().default('0.50'),
  /** Shared demo wallet: how many new spending authorizations it signs per day, across all visitors. */
  DEMO_WALLET_AUTHORIZATIONS_PER_DAY: z.coerce.number().int().min(1).default(50),
  /** Shared demo wallet: on-chain purchases per day across all visitors (each costs the relayer about 0.0006 tQDAY gas). */
  DEMO_WALLET_PURCHASES_PER_DAY: z.coerce.number().int().min(1).default(100),
  /** Shared demo wallet: on-chain purchases per day for one agent, so one visitor cannot use up everyone's share. */
  DEMO_WALLET_PURCHASES_PER_AGENT_PER_DAY: z.coerce.number().int().min(1).default(20),
  /** The public interactive demo runs real Aevum purchases with the shared demo wallet, up to this many a day. */
  DEMO_PLAYGROUND_LIVE_PER_DAY: z.coerce.number().int().min(0).default(60),
  /** tQDAY the relayer always keeps for finishing payments already in escrow (release or refund). */
  DEMO_GAS_RESERVE: z.string().default('0.1'),
  /** Return the testnet earnings of QCart's own demo providers to the demo wallet, so the public demo stays funded. */
  DEMO_RECYCLE_EARNINGS: bool(true),
  DEMO_RECYCLE_INTERVAL_SEC: z.coerce.number().int().min(15).default(30),

  // ---- Provider Adapter outbound safety -----------------------------------------------------------------
  /** Comma-separated host:port pairs allowed even though they resolve to private addresses (dev demo providers). */
  UPSTREAM_PRIVATE_ALLOWLIST: z.string().default('localhost:4100,127.0.0.1:4100,providers:4100'),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().default(6000),
  UPSTREAM_MAX_BYTES: z.coerce.number().int().default(1_000_000),

  // ---- Optional LLM (provider-agnostic) -------------------------------------------------------------
  LLM_PROVIDER: z.enum(['none', 'openai', 'anthropic']).default('none'),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_BASE_URL: z.string().optional(),
});

export type Config = z.infer<typeof schema> & {
  masterKey: Buffer;
  quoteSecret: Buffer;
  adapterBaseUrl: string;
  isAevum: boolean;
  chainLive: boolean;
};

function devSecret(dir: string, name: string): Buffer {
  const file = path.join(dir, `${name}.key`);
  try {
    return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
  } catch {
    const key = crypto.randomBytes(32);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, key.toString('hex'), { mode: 0o600 });
    return key;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
    throw new Error(`Invalid configuration:\n  ${issues}`);
  }
  const c = parsed.data;
  if (c.CHAIN_ID !== 44005 && c.CHAIN_ID !== 31337) {
    throw new Error('QCart only supports QDay Aevum Testnet (CHAIN_ID=44005). 31337 is allowed for local development.');
  }
  if (c.NODE_ENV === 'production' && (!c.MASTER_ENCRYPTION_KEY || !c.QUOTE_SIGNING_SECRET)) {
    throw new Error('MASTER_ENCRYPTION_KEY and QUOTE_SIGNING_SECRET are required in production.');
  }
  const secretDir = path.resolve(path.dirname(c.PGLITE_DATA_DIR));
  const masterKey = c.MASTER_ENCRYPTION_KEY
    ? Buffer.from(c.MASTER_ENCRYPTION_KEY.slice(2), 'hex')
    : devSecret(secretDir, 'master');
  const quoteSecret = c.QUOTE_SIGNING_SECRET
    ? Buffer.from(c.QUOTE_SIGNING_SECRET.slice(2), 'hex')
    : devSecret(secretDir, 'quote');
  return {
    ...c,
    masterKey,
    quoteSecret,
    adapterBaseUrl: c.ADAPTER_BASE_URL ?? `http://127.0.0.1:${c.PORT}`,
    isAevum: c.CHAIN_ID === 44005,
    chainLive: Boolean(c.SETTLEMENT_ADDRESS && c.RELAYER_PRIVATE_KEY),
  };
}
