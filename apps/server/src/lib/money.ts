/**
 * tUSD8 amounts. On Aevum Testnet tUSD8 has 6 decimals (verified on-chain: decimals() == 6).
 * All settlement math uses bigint base units. Decimal strings are only for display and API input.
 */
export const TOKEN_SYMBOL = 'tUSD8';
export let TOKEN_DECIMALS = 6;
export function setTokenDecimals(d: number) {
  TOKEN_DECIMALS = d;
}

const AMOUNT_RE = /^(0|[1-9]\d{0,11})(\.\d{1,18})?$/;

/** Parse a decimal string ("0.30") into base units (300000n). Rejects floats with more precision than the token. */
export function toUnits(amount: string | number): bigint {
  const s = typeof amount === 'number' ? amount.toString() : amount.trim();
  if (!AMOUNT_RE.test(s)) throw new Error(`Invalid ${TOKEN_SYMBOL} amount: ${s}`);
  const [whole, frac = ''] = s.split('.');
  if (frac.length > TOKEN_DECIMALS) throw new Error(`${TOKEN_SYMBOL} supports at most ${TOKEN_DECIMALS} decimals`);
  return BigInt(whole) * 10n ** BigInt(TOKEN_DECIMALS) + BigInt(frac.padEnd(TOKEN_DECIMALS, '0') || '0');
}

/** Format base units as a decimal string with at least 2 decimals ("0.30"). */
export function fromUnits(units: bigint | string | number | null | undefined): string {
  if (units === null || units === undefined) return '0.00';
  const u = BigInt(units);
  const neg = u < 0n;
  const abs = neg ? -u : u;
  const base = 10n ** BigInt(TOKEN_DECIMALS);
  const whole = abs / base;
  let frac = (abs % base).toString().padStart(TOKEN_DECIMALS, '0').replace(/0+$/, '');
  if (frac.length < 2) frac = frac.padEnd(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

export const minUnits = (...xs: bigint[]) => xs.reduce((a, b) => (b < a ? b : a));
export const maxUnits = (...xs: bigint[]) => xs.reduce((a, b) => (b > a ? b : a));
