import crypto from 'node:crypto';
import { keccak256, toHex } from 'viem';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** Time-ordered, URL-safe identifier: <prefix>_<10 chars time><12 chars random>. */
export function newId(prefix: string): string {
  let t = Date.now();
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = crypto.randomBytes(12);
  let rand = '';
  for (const b of bytes) rand += ALPHABET[b % 32];
  return `${prefix}_${time}${rand}`;
}

/** Human-friendly short reference, e.g. QC-7F3K2Q */
export function shortRef(id: string): string {
  return 'QC-' + id.slice(-6).toUpperCase();
}

/** Deterministic bytes32 used as the on-chain purchase id for one payment attempt. */
export function onchainPurchaseId(chainId: number, purchaseId: string, attempt: number): `0x${string}` {
  return keccak256(toHex(`qcart:${chainId}:${purchaseId}:${attempt}`));
}
