import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  erc20Abi,
  BaseError,
  ContractFunctionRevertedError,
  type Hex,
  type Address,
  type PublicClient,
  type WalletClient,
  type Chain,
  type Account,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { settlementAbi } from './artifacts.js';
import { Mutex } from '../lib/mutex.js';
import type { Config } from '../config.js';

export type EscrowStatus = 'none' | 'locked' | 'released' | 'refunded';
export interface PurchaseAuthorization {
  mandateId: Hex;
  purchaseId: Hex;
  recipient: Address;
  amount: bigint;
  quoteHash: Hex;
  deadline: bigint;
}
export interface EscrowState {
  status: EscrowStatus;
  mandateId: Hex;
  payer: Address;
  recipient: Address;
  amount: bigint;
  quoteHash: Hex;
  lockedAt: number;
}
export interface MandateState {
  owner: Address;
  sessionKey: Address;
  expiresAt: number;
  revoked: boolean;
  restrictRecipients: boolean;
  totalLimit: bigint;
  spent: bigint;
  perTxLimit: bigint;
  dailyLimit: bigint;
  spentToday: bigint;
}
export interface ReceiptResult {
  status: 'success' | 'reverted' | 'timeout';
  blockNumber?: bigint;
  gasUsed?: bigint;
}
export interface NetworkInfo {
  network: 'aevum-testnet' | 'local-anvil';
  name: string;
  chainId: number;
  rpcUrl: string;
  explorerUrl: string | null;
  nativeSymbol: string;
  token: { symbol: 'tUSD8'; address: string; decimals: number };
  settlementAddress: string | null;
  relayerAddress: string | null;
  live: boolean;
}

export const ESCROW_STATUS: EscrowStatus[] = ['none', 'locked', 'released', 'refunded'];

export function aevumChain(cfg: Pick<Config, 'CHAIN_ID' | 'RPC_URL' | 'EXPLORER_URL'>): Chain {
  if (cfg.CHAIN_ID === 44005) {
    return defineChain({
      id: 44005,
      name: 'QDay Aevum Testnet',
      nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
      rpcUrls: { default: { http: [cfg.RPC_URL], webSocket: ['wss://rpc-test.qday.info'] } },
      blockExplorers: { default: { name: 'QDay Explorer', url: cfg.EXPLORER_URL } },
      testnet: true,
    });
  }
  return defineChain({
    id: cfg.CHAIN_ID,
    name: 'Local development chain (Anvil)',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [cfg.RPC_URL] } },
    testnet: true,
  });
}

/** Contract custom-error name for a failed call/transaction, if any. */
export function revertReason(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((err) => err instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      return revert.data?.errorName ?? revert.reason ?? 'Reverted';
    }
    return e.shortMessage || e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Permanent contract errors: retrying the same payment can never succeed. */
export const PERMANENT_REVERTS = new Set([
  'MandateNotFound',
  'MandateIsRevoked',
  'MandateExpired',
  'InvalidSignature',
  'DuplicatePurchase',
  'PerTxLimitExceeded',
  'TotalLimitExceeded',
  'DailyLimitExceeded',
  'RecipientNotAllowed',
  'ZeroAmount',
  'NotOperator',
]);

export interface SettlementChain {
  readonly mode: 'live' | 'simulated';
  info(): NetworkInfo;
  explorerTx(hash: string): string | null;
  signAuthorization(sessionKey: Hex, auth: PurchaseAuthorization): Promise<Hex>;
  simulateLock(auth: PurchaseAuthorization, signature: Hex): Promise<void>;
  lock(auth: PurchaseAuthorization, signature: Hex): Promise<Hex>;
  release(purchaseId: Hex): Promise<Hex>;
  refund(purchaseId: Hex, reason: string): Promise<Hex>;
  waitForReceipt(hash: Hex, timeoutMs: number): Promise<ReceiptResult>;
  getEscrow(purchaseId: Hex): Promise<EscrowState>;
  getMandate(mandateId: Hex): Promise<MandateState | null>;
  remaining(mandateId: Hex): Promise<{ total: bigint; today: bigint; perTx: bigint }>;
  tokenBalance(address: Address): Promise<bigint>;
  allowance(owner: Address): Promise<bigint>;
  nativeBalance(address: Address): Promise<bigint>;
  isRegisteredRecipient(address: Address): Promise<boolean>;
  /** True when the mandate may pay this recipient (always true for mandates without a recipient allowlist). */
  isMandateRecipientAllowed(mandateId: Hex, recipient: Address): Promise<boolean>;
  registerRecipient(address: Address): Promise<Hex>;
  blockTimestamp(): Promise<number>;
}

// ------------------------------------------------------------------------------------------------------------
// Live implementation (Aevum Testnet or local Anvil)
// ------------------------------------------------------------------------------------------------------------

export class LiveSettlementChain implements SettlementChain {
  readonly mode = 'live' as const;
  readonly chain: Chain;
  readonly publicClient: PublicClient;
  readonly wallet: WalletClient;
  readonly relayer: Account;
  readonly settlement: Address;
  readonly token: Address;
  private readonly sendLock = new Mutex();

  constructor(private readonly cfg: Config) {
    if (!cfg.SETTLEMENT_ADDRESS || !cfg.RELAYER_PRIVATE_KEY) throw new Error('Chain not configured');
    this.chain = aevumChain(cfg);
    this.publicClient = createPublicClient({ chain: this.chain, transport: http(cfg.RPC_URL, { timeout: 20_000, retryCount: 2 }) }) as PublicClient;
    this.relayer = privateKeyToAccount(cfg.RELAYER_PRIVATE_KEY as Hex);
    this.wallet = createWalletClient({ account: this.relayer, chain: this.chain, transport: http(cfg.RPC_URL, { timeout: 20_000 }) });
    this.settlement = cfg.SETTLEMENT_ADDRESS as Address;
    this.token = cfg.TUSD8_ADDRESS as Address;
  }

  info(): NetworkInfo {
    return {
      network: this.cfg.isAevum ? 'aevum-testnet' : 'local-anvil',
      name: this.chain.name,
      chainId: this.chain.id,
      rpcUrl: this.cfg.RPC_URL,
      explorerUrl: this.cfg.isAevum ? this.cfg.EXPLORER_URL : null,
      nativeSymbol: this.cfg.isAevum ? 'tQDAY' : 'ETH',
      token: { symbol: 'tUSD8', address: this.token, decimals: this.cfg.TUSD8_DECIMALS },
      settlementAddress: this.settlement,
      relayerAddress: this.relayer.address,
      live: true,
    };
  }

  explorerTx(hash: string) {
    return this.cfg.isAevum ? `${this.cfg.EXPLORER_URL}/tx/${hash}` : null;
  }

  private domain() {
    return { name: 'AgentRouterSettlement', version: '1', chainId: this.chain.id, verifyingContract: this.settlement } as const;
  }

  async signAuthorization(sessionKey: Hex, auth: PurchaseAuthorization): Promise<Hex> {
    const account = privateKeyToAccount(sessionKey);
    return account.signTypedData({
      domain: this.domain(),
      types: {
        PurchaseAuthorization: [
          { name: 'mandateId', type: 'bytes32' },
          { name: 'purchaseId', type: 'bytes32' },
          { name: 'recipient', type: 'address' },
          { name: 'amount', type: 'uint256' },
          { name: 'quoteHash', type: 'bytes32' },
          { name: 'deadline', type: 'uint256' },
        ],
      },
      primaryType: 'PurchaseAuthorization',
      message: auth,
    });
  }

  async simulateLock(auth: PurchaseAuthorization, signature: Hex) {
    await this.publicClient.simulateContract({
      address: this.settlement,
      abi: settlementAbi,
      functionName: 'lockPayment',
      args: [auth, signature],
      account: this.relayer,
    });
  }

  private async send(functionName: 'lockPayment' | 'releasePayment' | 'refundPayment' | 'setRecipient', args: readonly unknown[]): Promise<Hex> {
    return this.sendLock.run(async () => {
      const { request } = await this.publicClient.simulateContract({
        address: this.settlement,
        abi: settlementAbi,
        functionName,
        args: args as any,
        account: this.relayer,
      });
      // Sends are serialized, so the pending nonce is authoritative for the single relayer account.
      const nonce = await this.publicClient.getTransactionCount({ address: this.relayer.address, blockTag: 'pending' });
      return this.wallet.writeContract({ ...(request as any), nonce });
    });
  }

  lock(auth: PurchaseAuthorization, signature: Hex) {
    return this.send('lockPayment', [auth, signature]);
  }
  release(purchaseId: Hex) {
    return this.send('releasePayment', [purchaseId]);
  }
  refund(purchaseId: Hex, reason: string) {
    const r = ('0x' + Buffer.from(reason.slice(0, 31), 'utf8').toString('hex').padEnd(64, '0')) as Hex;
    return this.send('refundPayment', [purchaseId, r]);
  }
  registerRecipient(address: Address) {
    return this.send('setRecipient', [address, true]);
  }

  async waitForReceipt(hash: Hex, timeoutMs: number): Promise<ReceiptResult> {
    try {
      const r = await this.publicClient.waitForTransactionReceipt({
        hash,
        timeout: timeoutMs,
        confirmations: this.cfg.CONFIRMATIONS,
        pollingInterval: this.cfg.isAevum ? 1500 : 250,
      });
      return { status: r.status, blockNumber: r.blockNumber, gasUsed: r.gasUsed };
    } catch {
      // Timeout or RPC failure: we do not know. Callers reconcile against on-chain escrow state.
      return { status: 'timeout' };
    }
  }

  async getEscrow(purchaseId: Hex): Promise<EscrowState> {
    const e = (await this.publicClient.readContract({
      address: this.settlement,
      abi: settlementAbi,
      functionName: 'getEscrow',
      args: [purchaseId],
    })) as any;
    return {
      status: ESCROW_STATUS[Number(e.status)] ?? 'none',
      mandateId: e.mandateId,
      payer: e.payer,
      recipient: e.recipient,
      amount: BigInt(e.amount),
      quoteHash: e.quoteHash,
      lockedAt: Number(e.lockedAt),
    };
  }

  async getMandate(mandateId: Hex): Promise<MandateState | null> {
    const m = (await this.publicClient.readContract({
      address: this.settlement,
      abi: settlementAbi,
      functionName: 'getMandate',
      args: [mandateId],
    })) as any;
    if (!m || m.owner === '0x0000000000000000000000000000000000000000') return null;
    return {
      owner: m.owner,
      sessionKey: m.sessionKey,
      expiresAt: Number(m.expiresAt),
      revoked: m.revoked,
      restrictRecipients: m.restrictRecipients,
      totalLimit: BigInt(m.totalLimit),
      spent: BigInt(m.spent),
      perTxLimit: BigInt(m.perTxLimit),
      dailyLimit: BigInt(m.dailyLimit),
      spentToday: BigInt(m.spentToday),
    };
  }

  async remaining(mandateId: Hex) {
    const [total, today, perTx] = (await this.publicClient.readContract({
      address: this.settlement,
      abi: settlementAbi,
      functionName: 'remaining',
      args: [mandateId],
    })) as readonly [bigint, bigint, bigint];
    return { total, today, perTx };
  }

  tokenBalance(address: Address) {
    return this.publicClient.readContract({ address: this.token, abi: erc20Abi, functionName: 'balanceOf', args: [address] });
  }
  allowance(owner: Address) {
    return this.publicClient.readContract({ address: this.token, abi: erc20Abi, functionName: 'allowance', args: [owner, this.settlement] });
  }
  nativeBalance(address: Address) {
    return this.publicClient.getBalance({ address });
  }
  async isRegisteredRecipient(address: Address) {
    return (await this.publicClient.readContract({
      address: this.settlement,
      abi: settlementAbi,
      functionName: 'isRegisteredRecipient',
      args: [address],
    })) as boolean;
  }
  async isMandateRecipientAllowed(mandateId: Hex, recipient: Address) {
    const m = await this.getMandate(mandateId);
    if (!m || !m.restrictRecipients) return true;
    return (await this.publicClient.readContract({
      address: this.settlement,
      abi: settlementAbi,
      functionName: 'mandateRecipientAllowed',
      args: [mandateId, recipient],
    })) as boolean;
  }
  /** Relayer sends native gas (tQDAY) to an address; serialized with the relayer's other transactions. */
  sendNative(to: Address, value: bigint): Promise<Hex> {
    return this.sendLock.run(async () => {
      const nonce = await this.publicClient.getTransactionCount({ address: this.relayer.address, blockTag: 'pending' });
      return this.wallet.sendTransaction({ account: this.relayer, chain: this.chain, to, value, nonce });
    });
  }
  async blockTimestamp() {
    const b = await this.publicClient.getBlock();
    return Number(b.timestamp);
  }
}

// ------------------------------------------------------------------------------------------------------------
// Simulated implementation — used ONLY for the public playground's simulation mode and when no chain is
// configured. It mirrors the contract's rules in memory and never produces transaction hashes.
// ------------------------------------------------------------------------------------------------------------

export class SimulatedSettlementChain implements SettlementChain {
  readonly mode = 'simulated' as const;
  private escrows = new Map<string, EscrowState>();
  constructor(private readonly cfg: Config) {}

  info(): NetworkInfo {
    return {
      network: this.cfg.isAevum ? 'aevum-testnet' : 'local-anvil',
      name: 'Simulation (no blockchain transaction)',
      chainId: this.cfg.CHAIN_ID,
      rpcUrl: this.cfg.RPC_URL,
      explorerUrl: null,
      nativeSymbol: 'tQDAY',
      token: { symbol: 'tUSD8', address: this.cfg.TUSD8_ADDRESS, decimals: this.cfg.TUSD8_DECIMALS },
      settlementAddress: null,
      relayerAddress: null,
      live: false,
    };
  }
  explorerTx() {
    return null;
  }
  async signAuthorization(sessionKey: Hex, auth: PurchaseAuthorization): Promise<Hex> {
    const account = privateKeyToAccount(sessionKey);
    return account.signMessage({ message: `simulated:${auth.purchaseId}:${auth.amount}` });
  }
  async simulateLock(auth: PurchaseAuthorization) {
    if (this.escrows.has(auth.purchaseId)) throw new Error('DuplicatePurchase');
  }
  async lock(auth: PurchaseAuthorization): Promise<Hex> {
    await this.simulateLock(auth);
    this.escrows.set(auth.purchaseId, {
      status: 'locked',
      mandateId: auth.mandateId,
      payer: '0x0000000000000000000000000000000000000000',
      recipient: auth.recipient,
      amount: auth.amount,
      quoteHash: auth.quoteHash,
      lockedAt: Math.floor(Date.now() / 1000),
    });
    return ('0x' + 'ee'.repeat(32)) as Hex; // sentinel, never shown as a transaction
  }
  async release(purchaseId: Hex): Promise<Hex> {
    const e = this.escrows.get(purchaseId);
    if (e) e.status = 'released';
    return ('0x' + 'ee'.repeat(32)) as Hex;
  }
  async refund(purchaseId: Hex): Promise<Hex> {
    const e = this.escrows.get(purchaseId);
    if (e) e.status = 'refunded';
    return ('0x' + 'ee'.repeat(32)) as Hex;
  }
  async waitForReceipt(): Promise<ReceiptResult> {
    return { status: 'success' };
  }
  async getEscrow(purchaseId: Hex): Promise<EscrowState> {
    return (
      this.escrows.get(purchaseId) ?? {
        status: 'none',
        mandateId: '0x',
        payer: '0x0000000000000000000000000000000000000000',
        recipient: '0x0000000000000000000000000000000000000000',
        amount: 0n,
        quoteHash: '0x',
        lockedAt: 0,
      }
    );
  }
  async getMandate() {
    return null;
  }
  async remaining() {
    return { total: 0n, today: 0n, perTx: 0n };
  }
  async tokenBalance() {
    return 0n;
  }
  async allowance() {
    return 0n;
  }
  async nativeBalance() {
    return 0n;
  }
  async isRegisteredRecipient() {
    return true;
  }
  async isMandateRecipientAllowed() {
    return true;
  }
  async registerRecipient(): Promise<Hex> {
    return ('0x' + 'ee'.repeat(32)) as Hex;
  }
  async blockTimestamp() {
    return Math.floor(Date.now() / 1000);
  }
}

export const SIMULATED_TX = ('0x' + 'ee'.repeat(32)) as Hex;
