import { createWalletClient, http, erc20Abi, parseEventLogs, type Hex, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Config } from '../config.js';
import { settlementAbi } from './artifacts.js';
import type { LiveSettlementChain } from './chain.js';

/**
 * Owner-side transactions signed with a server-held key. Used ONLY for the seeded demo workspace on testnet
 * (DEMO_OWNER_PRIVATE_KEY), scripts and automated tests. Real owners sign these from their own wallet in the
 * browser; QCart never holds a real owner's key.
 */
export class OwnerActions {
  private readonly account;
  private readonly wallet;

  constructor(private readonly cfg: Config, private readonly chain: LiveSettlementChain, ownerKey: Hex) {
    this.account = privateKeyToAccount(ownerKey);
    this.wallet = createWalletClient({ account: this.account, chain: chain.chain, transport: http(cfg.RPC_URL) });
  }

  get address(): Address {
    return this.account.address;
  }

  private async confirm(hash: Hex) {
    const r = await this.chain.publicClient.waitForTransactionReceipt({ hash, timeout: this.cfg.TX_TIMEOUT_MS });
    if (r.status !== 'success') throw new Error(`Transaction ${hash} reverted`);
    return r;
  }

  async approve(amount: bigint) {
    const hash = await this.wallet.writeContract({ address: this.chain.token, abi: erc20Abi, functionName: 'approve', args: [this.chain.settlement, amount], chain: this.chain.chain, account: this.account });
    await this.confirm(hash);
    return hash;
  }

  async createMandate(p: { sessionKey: Address; totalLimit: bigint; perTxLimit: bigint; dailyLimit: bigint; expiresAt: number; restrictRecipients: boolean; recipients: Address[] }) {
    const hash = await this.wallet.writeContract({
      address: this.chain.settlement,
      abi: settlementAbi,
      functionName: 'createMandate',
      args: [
        { sessionKey: p.sessionKey, totalLimit: p.totalLimit, perTxLimit: p.perTxLimit, dailyLimit: p.dailyLimit, expiresAt: BigInt(p.expiresAt), restrictRecipients: p.restrictRecipients },
        p.recipients,
      ],
      chain: this.chain.chain,
      account: this.account,
    });
    const r = await this.confirm(hash);
    const logs = parseEventLogs({ abi: settlementAbi, logs: r.logs, eventName: 'MandateCreated' });
    const mandateId = (logs[0] as any)?.args?.mandateId as Hex;
    if (!mandateId) throw new Error('MandateCreated event not found');
    return { hash, mandateId };
  }

  async revokeMandate(mandateId: Hex) {
    const hash = await this.wallet.writeContract({ address: this.chain.settlement, abi: settlementAbi, functionName: 'revokeMandate', args: [mandateId], chain: this.chain.chain, account: this.account });
    await this.confirm(hash);
    return hash;
  }

  async updateLimits(mandateId: Hex, totalLimit: bigint, perTxLimit: bigint, dailyLimit: bigint, expiresAt: number) {
    const hash = await this.wallet.writeContract({
      address: this.chain.settlement,
      abi: settlementAbi,
      functionName: 'updateMandateLimits',
      args: [mandateId, totalLimit, perTxLimit, dailyLimit, BigInt(expiresAt)],
      chain: this.chain.chain,
      account: this.account,
    });
    await this.confirm(hash);
    return hash;
  }
}
