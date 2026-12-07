#!/usr/bin/env node
/**
 * Full local stack WITHOUT testnet funds: Anvil chain + mock tUSD8 + AgentRouterSettlement + demo providers +
 * API server + web app. Every flow (including on-chain escrow, refunds and revocation) works end to end on the
 * local chain. The UI labels the network as "Local chain 31337". For real Aevum Testnet use `npm run dev`.
 *
 *   npm run demo:local          (requires Foundry's `anvil` on PATH)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RPC = 'http://127.0.0.1:8545';
// Public Anvil development keys (never use on a real network).
const RELAYER = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const OWNER = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const children = [];
const run = (name, cmd, args, env = {}, cwd = root) => {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = `[${name}]`.padEnd(11);
  p.stdout.on('data', (d) => process.stdout.write(d.toString().split('\n').filter(Boolean).map((l) => `${tag} ${l}\n`).join('')));
  p.stderr.on('data', (d) => process.stderr.write(d.toString().split('\n').filter(Boolean).map((l) => `${tag} ${l}\n`).join('')));
  children.push(p);
  return p;
};
const wait = async (url, init) => {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url, init);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timeout waiting for ${url}`);
};
process.on('SIGINT', () => {
  children.forEach((c) => c.kill('SIGTERM'));
  process.exit(0);
});

const art = (n) => JSON.parse(fs.readFileSync(path.join(root, 'contracts/out', `${n}.sol`, `${n}.json`), 'utf8'));
if (!fs.existsSync(path.join(root, 'contracts/out'))) throw new Error('Run `cd contracts && forge build` first');

run('anvil', 'anvil', ['--port', '8545', '--chain-id', '31337', '--silent']);
await wait(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });
const relayer = privateKeyToAccount(RELAYER);
const chain = { ...foundry, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC) });
const wal = createWalletClient({ account: relayer, chain, transport: http(RPC) });
const tok = art('MockTUSD8');
const set = art('AgentRouterSettlement');
const token = (await pub.waitForTransactionReceipt({ hash: await wal.deployContract({ abi: tok.abi, bytecode: tok.bytecode.object }) })).contractAddress;
const settlement = (await pub.waitForTransactionReceipt({ hash: await wal.deployContract({ abi: set.abi, bytecode: set.bytecode.object, args: [token, relayer.address, relayer.address, 3600n] }) })).contractAddress;
await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: token, abi: tok.abi, functionName: 'mint', args: [privateKeyToAccount(OWNER).address, 1_000_000_000n] }) });
console.log(`[deploy]    mock tUSD8 ${token}\n[deploy]    AgentRouterSettlement ${settlement}`);

const common = { CHAIN_ID: '31337', RPC_URL: RPC, TUSD8_ADDRESS: token, DEMO_CONTROL_TOKEN: 'local-demo-control' };
run('providers', process.execPath, ['--import', 'tsx', 'apps/providers/src/index.ts'], { ...common, PORT: '4100' });
await wait('http://127.0.0.1:4100/health');
run('server', process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  ...common,
  PORT: '4000',
  SETTLEMENT_ADDRESS: settlement,
  RELAYER_PRIVATE_KEY: RELAYER,
  DEMO_OWNER_PRIVATE_KEY: OWNER,
  PGLITE_DATA_DIR: '.data/local-demo/pglite',
  DEMO_PROVIDERS_URL: 'http://127.0.0.1:4100',
  UPSTREAM_PRIVATE_ALLOWLIST: '127.0.0.1:4100,localhost:4100',
  TX_TIMEOUT_MS: '20000',
}, path.join(root, 'apps/server'));
await wait('http://127.0.0.1:4000/health');
const web = fs.existsSync(path.join(root, 'apps/web/.next/BUILD_ID')) && !process.argv.includes('--dev') ? ['start', '-p', '3000'] : ['dev', '-p', '3000'];
run('web', process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), ...web], { API_URL: 'http://127.0.0.1:4000', NEXT_TELEMETRY_DISABLED: '1' }, path.join(root, 'apps/web'));
console.log('\n  QCart local demo: http://localhost:3000   API: http://localhost:4000   (Ctrl+C to stop)\n');
