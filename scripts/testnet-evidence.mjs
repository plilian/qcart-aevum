#!/usr/bin/env node
/**
 * Aevum Testnet evidence run, signed OFFLINE.
 *
 * Builds and signs (without network access) the full on-chain lifecycle of AgentRouterSettlement on QDay Aevum
 * Testnet, so it can be broadcast from any machine that can reach https://rpc-test.qday.info (air-gapped signing).
 * Nonces are deterministic for fresh wallets, so the contract address and mandate id are known in advance.
 *
 *   node scripts/testnet-evidence.mjs plan      → .evidence/plan.json (signed raw transactions, in order)
 *
 * Scenario:
 *   0 owner forwards gas to the relayer           (only one wallet needs a faucet claim; RELAYER_GAS_TOPUP=0 skips it)
 *   1 deploy AgentRouterSettlement               (relayer = admin = operator)
 *   2 register demo provider payout addresses     (confirmation of payee: Meridian, Atlas, QuickQuote)
 *   3 owner approves tUSD8 + creates mandate      (session key, 2.00 total, 0.50 per tx, 2.00 per day, 30 days)
 *   4 purchase A: lock 0.30 → Meridian, release   (Scenario B: autonomous purchase + settlement)
 *   5 purchase B: lock 0.30 → Meridian, refund    (Scenario C: invalid output → escrow refund)
 *   6 over-limit lock 0.60 (> 0.50 per tx)        (Scenario D: reverts PerTxLimitExceeded)
 *   7 duplicate lock of purchase A's id           (reverts DuplicatePurchase)
 *   8 owner revokes the mandate                   (Scenario D)
 *   9 lock after revocation                       (reverts MandateIsRevoked)
 *
 * Reads keys from .env.testnet.local (never committed). Uses the same EIP-712 PurchaseAuthorization, purchase-id
 * derivation and quote hashing as the QCart server.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeAbiParameters, encodeDeployData, encodeFunctionData, erc20Abi, getContractAddress, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  fs.readFileSync(path.join(root, '.env.testnet.local'), 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]),
);
const CHAIN_ID = 44005;
const TUSD8 = '0x456569838f1d43009A91ebA4263147Afd7233483';
const art = JSON.parse(fs.readFileSync(path.join(root, 'contracts/out/AgentRouterSettlement.sol/AgentRouterSettlement.json'), 'utf8'));
const abi = art.abi;
const relayer = privateKeyToAccount(env.RELAYER_PRIVATE_KEY);
const owner = privateKeyToAccount(env.DEMO_OWNER_PRIVATE_KEY);
const demoKey = (label) => keccak256(toHex(`${env.DEMO_SEED_SECRET}:${label}`));
const session = privateKeyToAccount(demoKey('evidence-session-key'));
const payout = (slug) => privateKeyToAccount(demoKey(`provider:${slug}`)).address;
const settlement = getContractAddress({ from: relayer.address, nonce: 0n });
const U = (s) => BigInt(Math.round(Number(s) * 1e6));
// Aevum (Dec 2026): base fee ≈ 7 wei, eth_maxPriorityFeePerGas ≈ 1.25 gwei. The whole run uses < 0.02 tQDAY.
const fees = { maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 2_000_000_000n };
// One faucet claim is enough: fund only the owner wallet (≥ 0.3 tQDAY + ≥ 0.6 tUSD8, e.g. the Discord /faucet drip of
// 1 tQDAY + 5 tUSD8) and step 0 forwards gas to the relayer. Set RELAYER_GAS_TOPUP=0 if the relayer is funded itself.
const RELAYER_GAS_TOPUP = BigInt(Math.round(Number(process.env.RELAYER_GAS_TOPUP ?? '0.25') * 1e6)) * 10n ** 12n;

const canonical = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v ?? null) : Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`);
const pid = (id) => keccak256(toHex(`qcart:${CHAIN_ID}:${id}:1`));
const quoteHash = (id, recipient, amount) =>
  keccak256(toHex(canonical({ v: 1, quote_id: `qte_evidence_${id}`, service_id: 'meridian-market-data', amount_units: amount.toString(), asset: TUSD8, decimals: 6, recipient: recipient.toLowerCase(), chain_id: CHAIN_ID, settlement_contract: settlement, request_hash: 'evidence', issued_at: '2026-12-05T00:00:00.000Z', expires_at: '2026-12-31T00:00:00.000Z', simulated: false })));

const mandateId = keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }], [BigInt(CHAIN_ID), settlement, owner.address, session.address, 0n]));
const deadline = BigInt(Math.floor(Date.now() / 1000) + 6 * 3600); // signatures valid for 6 hours

async function authSig(a) {
  return session.signTypedData({
    domain: { name: 'AgentRouterSettlement', version: '1', chainId: CHAIN_ID, verifyingContract: settlement },
    types: { PurchaseAuthorization: [{ name: 'mandateId', type: 'bytes32' }, { name: 'purchaseId', type: 'bytes32' }, { name: 'recipient', type: 'address' }, { name: 'amount', type: 'uint256' }, { name: 'quoteHash', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] },
    primaryType: 'PurchaseAuthorization',
    message: a,
  });
}

const txs = [];
const nonces = { relayer: 0, owner: 0 };
async function add(who, label, to, data, gas, expect = 'success', scenario = '', value = 0n) {
  const acct = who === 'relayer' ? relayer : owner;
  const nonce = nonces[who]++;
  const raw = await acct.signTransaction({ chainId: CHAIN_ID, type: 'eip1559', nonce, to: to ?? undefined, data, gas, value, ...fees });
  txs.push({ step: txs.length + 1, label, scenario, from: acct.address, nonce, raw, hash: keccak256(raw), expect });
}
const call = (functionName, args) => encodeFunctionData({ abi, functionName, args });

async function plan() {
  const meridian = payout('meridian');
  if (RELAYER_GAS_TOPUP > 0n) await add('owner', `Owner forwards ${Number(RELAYER_GAS_TOPUP) / 1e18} tQDAY gas to the relayer`, relayer.address, '0x', 21_000n, 'success', 'setup', RELAYER_GAS_TOPUP);
  await add('relayer', 'Deploy AgentRouterSettlement', null, encodeDeployData({ abi, bytecode: art.bytecode.object, args: [TUSD8, relayer.address, relayer.address, 3600n] }), 4_000_000n, 'success', 'setup');
  for (const slug of ['meridian', 'atlas', 'quickquote']) await add('relayer', `Register payee ${slug}`, settlement, call('setRecipient', [payout(slug), true]), 120_000n, 'success', 'A · confirmation of payee');
  await add('owner', 'Owner approves 2.00 tUSD8 to settlement', TUSD8, encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [settlement, U('2.00')] }), 100_000n, 'success', 'B · authorization');
  await add('owner', 'Owner creates mandate (2.00 total, 0.50/tx, 2.00/day, 30 days)', settlement, call('createMandate', [{ sessionKey: session.address, totalLimit: U('2.00'), perTxLimit: U('0.50'), dailyLimit: U('2.00'), expiresAt: BigInt(Math.floor(Date.now() / 1000) + 30 * 86400), restrictRecipients: false }, []]), 250_000n, 'success', 'B · authorization');

  const mk = async (id, amount, recipient = meridian) => {
    const a = { mandateId, purchaseId: pid(id), recipient, amount, quoteHash: quoteHash(id, recipient, amount), deadline };
    return [a, await authSig(a)];
  };
  const [aA, sA] = await mk('pur_evidence_A', U('0.30'));
  await add('relayer', 'Purchase A: lock 0.30 tUSD8 in escrow (Meridian)', settlement, call('lockPayment', [aA, sA]), 300_000n, 'success', 'B · autonomous purchase');
  await add('relayer', 'Purchase A: release escrow to Meridian after validation', settlement, call('releasePayment', [aA.purchaseId]), 120_000n, 'success', 'B · settlement');
  const [aB, sB] = await mk('pur_evidence_B', U('0.30'));
  await add('relayer', 'Purchase B: lock 0.30 tUSD8 in escrow (Meridian)', settlement, call('lockPayment', [aB, sB]), 300_000n, 'success', 'C · recovery');
  await add('relayer', 'Purchase B: invalid output → refund escrow to owner', settlement, call('refundPayment', [aB.purchaseId, toHex('INVALID_OUTPUT', { size: 32 })]), 150_000n, 'success', 'C · refund');
  const [aC, sC] = await mk('pur_evidence_C', U('0.60'));
  await add('relayer', 'Over-limit attempt: 0.60 > 0.50 per-tx cap', settlement, call('lockPayment', [aC, sC]), 300_000n, 'revert:PerTxLimitExceeded', 'D · spending cap');
  await add('relayer', 'Duplicate settlement attempt: re-lock purchase A id', settlement, call('lockPayment', [aA, sA]), 300_000n, 'revert:DuplicatePurchase', 'D · duplicate protection');
  await add('owner', 'Owner revokes the mandate', settlement, call('revokeMandate', [mandateId]), 100_000n, 'success', 'D · revocation');
  const [aD, sD] = await mk('pur_evidence_D', U('0.10'));
  await add('relayer', 'Lock after revocation (valid signature, valid amount)', settlement, call('lockPayment', [aD, sD]), 300_000n, 'revert:MandateIsRevoked', 'D · revocation enforced on-chain');

  fs.mkdirSync(path.join(root, '.evidence'), { recursive: true });
  const out = { chainId: CHAIN_ID, settlement, relayer: relayer.address, owner: owner.address, sessionKey: session.address, mandateId, payees: { meridian, atlas: payout('atlas'), quickquote: payout('quickquote') }, txs };
  fs.writeFileSync(path.join(root, '.evidence/plan.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ settlement, mandateId, sessionKey: session.address, txs: txs.map((t) => `${t.step}. [${t.from.slice(0, 6)}#${t.nonce}] ${t.label} (${t.expect})`) }, null, 2));
}

if (process.argv[2] === 'plan') await plan();
else console.log('usage: node scripts/testnet-evidence.mjs plan');
