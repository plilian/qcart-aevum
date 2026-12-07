/**
 * Deploy AgentRouterSettlement to QDay Aevum Testnet (or a local Anvil chain).
 *
 *   RELAYER_PRIVATE_KEY=0x... npm run deploy -w apps/server
 *
 * The deployer becomes contract admin AND operator (relayer) for the hackathon deployment. In production, use a
 * multisig admin and a separate operator key (setOperator). Writes deployments/<network>.json at the repo root.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, erc20Abi, formatEther, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { loadConfig } from '../config.js';
import { loadDotEnv } from '../lib/env.js';
loadDotEnv();
import { aevumChain } from '../chain/chain.js';
import { settlementAbi, settlementBytecode } from '../chain/artifacts.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

async function main() {
  const cfg = loadConfig();
  if (!cfg.RELAYER_PRIVATE_KEY) throw new Error('Set RELAYER_PRIVATE_KEY (funded with tQDAY for gas)');
  const chain = aevumChain(cfg);
  const account = privateKeyToAccount(cfg.RELAYER_PRIVATE_KEY as Hex);
  const pub = createPublicClient({ chain, transport: http(cfg.RPC_URL) });
  const wallet = createWalletClient({ account, chain, transport: http(cfg.RPC_URL) });

  const id = await pub.getChainId();
  if (id !== cfg.CHAIN_ID) throw new Error(`RPC chain id ${id} != CHAIN_ID ${cfg.CHAIN_ID}`);
  const decimals = await pub.readContract({ address: cfg.TUSD8_ADDRESS as Hex, abi: erc20Abi, functionName: 'decimals' });
  const symbol = await pub.readContract({ address: cfg.TUSD8_ADDRESS as Hex, abi: erc20Abi, functionName: 'symbol' });
  console.log(`Network ${chain.name} (${id}); token ${symbol} ${cfg.TUSD8_ADDRESS} (${decimals} decimals)`);
  if (decimals !== 6 && cfg.CHAIN_ID === 44005) throw new Error('Unexpected tUSD8 decimals');
  const gas = await pub.getBalance({ address: account.address });
  console.log(`Deployer ${account.address} balance ${formatEther(gas)} ${chain.nativeCurrency.symbol}`);
  if (gas === 0n) throw new Error(`Deployer has no gas. Claim tQDAY at https://faucet.qday.info/en`);

  const escrowWindow = BigInt(process.env.ESCROW_WINDOW_SECONDS ?? 3600);
  const args = [cfg.TUSD8_ADDRESS as Hex, account.address, account.address, escrowWindow] as const;
  const hash = await wallet.deployContract({ abi: settlementAbi, bytecode: settlementBytecode, args });
  console.log(`Deploy tx ${hash}`);
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== 'success' || !r.contractAddress) throw new Error('Deployment reverted');
  const out = {
    network: cfg.CHAIN_ID === 44005 ? 'aevum-testnet' : 'local',
    chainId: id,
    contract: 'AgentRouterSettlement',
    address: r.contractAddress,
    deployTx: hash,
    block: Number(r.blockNumber),
    deployer: account.address,
    admin: account.address,
    operator: account.address,
    token: cfg.TUSD8_ADDRESS,
    escrowWindowSeconds: Number(escrowWindow),
    compiler: 'solc 0.8.28, optimizer 200 runs, evm paris',
    explorer: cfg.CHAIN_ID === 44005 ? `${cfg.EXPLORER_URL}/address/${r.contractAddress}` : null,
    deployedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.join(root, 'deployments'), { recursive: true });
  const file = path.join(root, 'deployments', `${out.network}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`AgentRouterSettlement deployed at ${r.contractAddress}\nWritten ${path.relative(root, file)}\nSet SETTLEMENT_ADDRESS=${r.contractAddress} in .env`);
  if (out.explorer) console.log(`Explorer: ${out.explorer}\nVerify source: npm run verify -w apps/server`);
}

main().catch((e) => {
  console.error(e.shortMessage ?? e.message ?? e);
  process.exit(1);
});
