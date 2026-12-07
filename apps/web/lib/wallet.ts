'use client';
import { createPublicClient, createWalletClient, custom, defineChain, erc20Abi, http, parseEventLogs, type Address, type Hex, type Chain } from 'viem';
import { settlementAbi } from './settlement-abi';

/**
 * Browser wallet (EIP-1193, e.g. MetaMask) helpers. The OWNER signs every authorization from their own wallet;
 * QCart never receives the owner's key.
 */
declare global {
  interface Window {
    ethereum?: any;
  }
}

export interface NetworkInfo {
  chainId: number;
  name: string;
  rpcUrl: string;
  explorerUrl: string | null;
  nativeSymbol: string;
  settlementAddress: string | null;
  token: { address: string; decimals: number };
  live: boolean;
  network: string;
}

export const hasWallet = () => typeof window !== 'undefined' && Boolean(window.ethereum);

export function chainOf(n: NetworkInfo): Chain {
  return defineChain({
    id: n.chainId,
    name: n.chainId === 44005 ? 'QDay Aevum Testnet' : n.name,
    nativeCurrency: { name: n.nativeSymbol, symbol: n.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: [n.rpcUrl] } },
    blockExplorers: n.explorerUrl ? { default: { name: 'QDay Explorer', url: n.explorerUrl } } : undefined,
    testnet: true,
  });
}

export async function connectWallet(): Promise<Address> {
  if (!hasWallet()) throw new Error('No browser wallet found. Install MetaMask (or another EIP-1193 wallet) and reload.');
  const [addr] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  return addr as Address;
}

export async function ensureNetwork(n: NetworkInfo) {
  const hexId = '0x' + n.chainId.toString(16);
  const current = await window.ethereum.request({ method: 'eth_chainId' });
  if (current?.toLowerCase() === hexId) return;
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] });
  } catch (e: any) {
    if (e?.code !== 4902 && !/Unrecognized|not been added/i.test(e?.message ?? '')) throw e;
    await window.ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [{ chainId: hexId, chainName: 'QDay Aevum Testnet', nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 }, rpcUrls: [n.rpcUrl], blockExplorerUrls: n.explorerUrl ? [n.explorerUrl] : [] }],
    });
  }
}

/** The wallet must have the signed-in account selected, or it refuses the transaction with an unclear error. */
async function ensureAccount(expected: Address) {
  const accounts: string[] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  if (accounts[0]?.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(`Your wallet has ${accounts[0] ? `${accounts[0].slice(0, 6)}…${accounts[0].slice(-4)}` : 'no account'} selected, but you signed in as ${expected.slice(0, 6)}…${expected.slice(-4)}. Switch to that account in your wallet and try again.`);
  }
}

function clients(n: NetworkInfo, account: Address) {
  const chain = chainOf(n);
  return {
    chain,
    wallet: createWalletClient({ account, chain, transport: custom(window.ethereum) }),
    pub: createPublicClient({ chain, transport: http(n.rpcUrl) }),
  };
}

export async function signText(account: Address, message: string): Promise<Hex> {
  const wallet = createWalletClient({ account, transport: custom(window.ethereum) });
  return wallet.signMessage({ account, message });
}

export async function tokenBalance(n: NetworkInfo, who: Address) {
  const { pub } = clients(n, who);
  return pub.readContract({ address: n.token.address as Address, abi: erc20Abi, functionName: 'balanceOf', args: [who] });
}

/** Approve tUSD8 for the settlement contract (if needed) and create the agent's on-chain spending mandate. */
export async function authorizeSpending(
  n: NetworkInfo,
  account: Address,
  p: { sessionKey: Address; totalLimit: bigint; perTxLimit: bigint; dailyLimit: bigint; expiresAt: number },
  onStep: (s: string) => void,
) {
  if (!n.settlementAddress) throw new Error('Settlement contract is not configured on this server');
  await ensureAccount(account);
  await ensureNetwork(n);
  const { wallet, pub, chain } = clients(n, account);
  const settlement = n.settlementAddress as Address;
  const allowance = await pub.readContract({ address: n.token.address as Address, abi: erc20Abi, functionName: 'allowance', args: [account, settlement] });
  let approveTx: Hex | null = null;
  if (allowance < p.totalLimit) {
    onStep('Approve tUSD8 spending in your wallet…');
    approveTx = await wallet.writeContract({ address: n.token.address as Address, abi: erc20Abi, functionName: 'approve', args: [settlement, p.totalLimit], chain, account });
    onStep('Waiting for approval confirmation…');
    await pub.waitForTransactionReceipt({ hash: approveTx });
  }
  onStep('Confirm the spending mandate in your wallet…');
  const hash = await wallet.writeContract({
    address: settlement,
    abi: settlementAbi,
    functionName: 'createMandate',
    args: [{ sessionKey: p.sessionKey, totalLimit: p.totalLimit, perTxLimit: p.perTxLimit, dailyLimit: p.dailyLimit, expiresAt: BigInt(p.expiresAt), restrictRecipients: false }, []],
    chain,
    account,
  });
  onStep('Waiting for the mandate transaction…');
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error('Mandate transaction reverted');
  const logs = parseEventLogs({ abi: settlementAbi, logs: r.logs, eventName: 'MandateCreated' });
  const mandateId = (logs[0] as any)?.args?.mandateId as Hex;
  return { mandateId, hash, approveTx };
}

export async function revokeMandate(n: NetworkInfo, account: Address, mandateId: Hex) {
  await ensureAccount(account);
  await ensureNetwork(n);
  const { wallet, pub, chain } = clients(n, account);
  const hash = await wallet.writeContract({ address: n.settlementAddress as Address, abi: settlementAbi, functionName: 'revokeMandate', args: [mandateId], chain, account });
  await pub.waitForTransactionReceipt({ hash });
  return hash;
}
