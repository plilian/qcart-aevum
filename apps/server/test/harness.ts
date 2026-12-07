import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';
import { mockTokenAbi, mockTokenBytecode, settlementAbi, settlementBytecode } from '../src/chain/artifacts.js';
import { buildApp, type BuiltApp } from '../src/app.js';
import { createDb } from '../src/db/db.js';
import { seedDemo, publishDemoServices, ensureDemoMandate } from '../src/seed.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');

// Well-known Anvil dev keys (public test keys; never use them anywhere real).
export const ANVIL_KEYS = {
  relayer: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as Hex,
  owner: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex,
  owner2: '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a' as Hex,
  stranger: '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6' as Hex,
};

export async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
}

async function waitFor(url: string, init: RequestInit = {}, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, init);
      if (r.status < 500) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timeout waiting for ${url}`);
}

export interface Harness extends BuiltApp {
  anvil: ChildProcess;
  providers: ChildProcess;
  rpcUrl: string;
  apiUrl: string;
  providersUrl: string;
  token: Address;
  settlement: Address;
  publicClient: ReturnType<typeof createPublicClient>;
  demo: { ownerId: string; researchId: string; playgroundId: string; apiKey?: string };
  stop: () => Promise<void>;
}

export async function startHarness(opts: { live?: boolean } = { live: true }): Promise<Harness> {
  const anvilPort = await freePort();
  const providersPort = await freePort();
  const apiPort = await freePort();
  const rpcUrl = `http://127.0.0.1:${anvilPort}`;

  const anvil = spawn('anvil', ['--port', String(anvilPort), '--silent', '--chain-id', '31337'], { stdio: 'ignore' });
  await waitFor(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });

  const relayer = privateKeyToAccount(ANVIL_KEYS.relayer);
  const owner = privateKeyToAccount(ANVIL_KEYS.owner);
  const chain = { ...foundry, rpcUrls: { default: { http: [rpcUrl] } } };
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
  const wallet = createWalletClient({ account: relayer, chain, transport: http(rpcUrl) });

  const tokenHash = await wallet.deployContract({ abi: mockTokenAbi, bytecode: mockTokenBytecode, args: [] });
  const token = (await publicClient.waitForTransactionReceipt({ hash: tokenHash })).contractAddress!;
  const settleHash = await wallet.deployContract({ abi: settlementAbi, bytecode: settlementBytecode, args: [token, relayer.address, relayer.address, 3600n] });
  const settlement = (await publicClient.waitForTransactionReceipt({ hash: settleHash })).contractAddress!;
  for (const to of [owner.address, privateKeyToAccount(ANVIL_KEYS.owner2).address]) {
    const h = await wallet.writeContract({ address: token, abi: mockTokenAbi, functionName: 'mint', args: [to, 1_000_000_000n] });
    await publicClient.waitForTransactionReceipt({ hash: h });
  }

  const providersUrl = `http://127.0.0.1:${providersPort}`;
  const providers = spawn(process.execPath, ['--import', 'tsx', path.join(repo, 'apps/providers/src/index.ts')], {
    env: { ...process.env, PORT: String(providersPort), HOST: '127.0.0.1', LOG_LEVEL: 'warn', DEMO_CONTROL_TOKEN: 'test-control', RPC_URL: rpcUrl, TUSD8_ADDRESS: token },
    stdio: 'ignore',
    cwd: path.join(repo, 'apps/server'),
  });
  await waitFor(`${providersUrl}/health`);

  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    PORT: String(apiPort),
    PUBLIC_API_URL: `http://127.0.0.1:${apiPort}`,
    WEB_ORIGIN: 'http://localhost:3000',
    LOG_LEVEL: 'error',
    MASTER_ENCRYPTION_KEY: '0x' + '11'.repeat(32),
    QUOTE_SIGNING_SECRET: '0x' + '22'.repeat(32),
    CHAIN_ID: '31337',
    RPC_URL: rpcUrl,
    TUSD8_ADDRESS: token,
    ...(opts.live === false ? {} : { SETTLEMENT_ADDRESS: settlement, RELAYER_PRIVATE_KEY: ANVIL_KEYS.relayer, DEMO_OWNER_PRIVATE_KEY: ANVIL_KEYS.owner }),
    TX_TIMEOUT_MS: '20000',
    DEMO_MODE: 'true',
    DEMO_PROVIDERS_URL: providersUrl,
    DEMO_CONTROL_TOKEN: 'test-control',
    UPSTREAM_PRIVATE_ALLOWLIST: `127.0.0.1:${providersPort},localhost:${providersPort}`,
    DEMO_SEED_SECRET: 'test-seed',
    // the purchase suites make many live purchases; the demo wallet's daily caps are tested on their own
    DEMO_WALLET_PURCHASES_PER_DAY: '100000',
    DEMO_WALLET_PURCHASES_PER_AGENT_PER_DAY: '100000',
    PGLITE_DATA_DIR: '/tmp/qcart-test-unused/pglite',
  };
  const db = await createDb({ pgliteDir: null });
  const built = await buildApp({ env, db, logger: false });
  await built.app.listen({ host: '127.0.0.1', port: apiPort });
  const seeded = await seedDemo(built.ctx);
  const pub = await publishDemoServices(built.ctx);
  if (pub.pending.length) throw new Error(`demo services not published: ${pub.pending.join('; ')}`);
  if (opts.live !== false) await ensureDemoMandate(built.ctx, seeded.research.id);

  return {
    ...built,
    anvil,
    providers,
    rpcUrl,
    apiUrl: `http://127.0.0.1:${apiPort}`,
    providersUrl,
    token,
    settlement,
    publicClient: publicClient as any,
    demo: { ownerId: seeded.owner.id, researchId: seeded.research.id, playgroundId: seeded.playground.id },
    stop: async () => {
      await built.app.close();
      await db.close();
      providers.kill('SIGKILL');
      anvil.kill('SIGKILL');
    },
  };
}

export async function api(h: Harness, method: string, url: string, opts: { body?: unknown; key?: string; session?: string; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${h.apiUrl}${url}`, {
    method,
    headers: {
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}),
      ...(opts.session ? { authorization: `Session ${opts.session}` } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json, headers: res.headers };
}

export async function setMode(h: Harness, provider: string, mode: string) {
  await fetch(`${h.providersUrl}/control`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-control-token': 'test-control' }, body: JSON.stringify({ provider, mode }) });
}

export async function tokenBalance(h: Harness, who: Address) {
  return (await h.publicClient.readContract({ address: h.token, abi: mockTokenAbi, functionName: 'balanceOf', args: [who] })) as bigint;
}

export { settlementAbi };
