import { validateJson } from '../lib/schema.js';
import { canonicalJson, sha256 } from '../lib/crypto.js';
import { looksLikeInjection, containsSecret } from './evaluate.js';

/**
 * Result Validation Engine. Provider responses are untrusted data.
 * Checks are deterministic: schema, required fields, completeness, format, freshness, integrity and
 * capability-specific rules, plus detection of instruction-like or secret-like content.
 * It does NOT claim cryptographic proof that a result is correct.
 */
export interface ValidationReport {
  passed: boolean;
  quarantined: boolean; // malicious content: never returned to the agent
  checks: { name: string; passed: boolean; detail: string }[];
  result_hash: string;
}

function walkStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => walkStrings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => walkStrings(x, out));
  return out;
}

const capabilityRules: Record<string, (r: any) => { passed: boolean; detail: string }[]> = {
  market_data: (r) => {
    const out = [];
    out.push({ passed: typeof r?.price === 'number' && Number.isFinite(r.price) && r.price > 0, detail: 'price is a positive finite number' });
    if (typeof r?.high_24h === 'number' && typeof r?.low_24h === 'number') {
      out.push({ passed: r.low_24h <= r.price * 1.5 && r.high_24h >= r.price / 1.5 && r.low_24h <= r.high_24h, detail: '24h low ≤ high and price within the 24h range envelope' });
    }
    return out;
  },
  sentiment_analysis: (r) => [{ passed: typeof r?.score === 'number' && r.score >= -1 && r.score <= 1, detail: 'score within [-1, 1]' }],
  text_summarization: (r) => [{ passed: typeof r?.summary === 'string' && r.summary.length > 0, detail: 'summary is non-empty' }],
  onchain_address_insights: (r) => [{ passed: /^0x[0-9a-fA-F]{40}$/.test(r?.address ?? ''), detail: 'address echo is a valid address' }],
};

export function validateResult(opts: {
  capability: string;
  result: unknown;
  outputSchema: object;
  freshnessSeconds: number;
  requestedInput: Record<string, unknown>;
}): ValidationReport {
  const checks: ValidationReport['checks'] = [];
  const r = opts.result as any;

  const schema = validateJson(opts.outputSchema, r);
  checks.push({ name: 'schema', passed: schema.ok, detail: schema.ok ? 'Matches the published output schema' : `Schema errors: ${(schema as any).errors.join('; ')}` });

  const required: string[] = (opts.outputSchema as any)?.required ?? [];
  const missing = required.filter((k) => r?.[k] === undefined || r?.[k] === null || r?.[k] === '');
  checks.push({ name: 'completeness', passed: missing.length === 0, detail: missing.length ? `Missing: ${missing.join(', ')}` : 'All required fields present' });

  if (r && typeof r === 'object' && typeof r.timestamp === 'string' && opts.freshnessSeconds > 0) {
    const age = (Date.now() - Date.parse(r.timestamp)) / 1000;
    const fresh = Number.isFinite(age) && age <= opts.freshnessSeconds && age > -120;
    checks.push({ name: 'freshness', passed: fresh, detail: fresh ? `Data is ${Math.max(0, Math.round(age))} s old (limit ${opts.freshnessSeconds} s)` : `Data age ${Math.round(age)} s is outside the ${opts.freshnessSeconds} s freshness window` });
  }

  if (opts.capability === 'market_data' && typeof opts.requestedInput.asset === 'string') {
    const match = String(r?.asset ?? '').toUpperCase() === String(opts.requestedInput.asset).toUpperCase();
    checks.push({ name: 'request_match', passed: match, detail: match ? 'Result is for the requested asset' : `Result asset ${r?.asset} ≠ requested ${opts.requestedInput.asset}` });
  }

  for (const rule of capabilityRules[opts.capability]?.(r) ?? []) checks.push({ name: 'capability_rule', ...rule });

  const strings = walkStrings(r);
  const injected = strings.filter((s) => looksLikeInjection(s));
  checks.push({
    name: 'malicious_instructions',
    passed: injected.length === 0,
    detail: injected.length ? `Instruction-like content detected (${injected.length} field${injected.length > 1 ? 's' : ''}); result quarantined` : 'No instruction-like content',
  });
  const secrets = strings.filter((s) => containsSecret(s));
  checks.push({ name: 'secret_leak', passed: secrets.length === 0, detail: secrets.length ? 'Secret-like content detected; result quarantined' : 'No secret-like content' });

  const result_hash = sha256(canonicalJson(r ?? null));
  checks.push({ name: 'integrity', passed: true, detail: `sha256 ${result_hash.slice(0, 16)}… recorded on the receipt` });

  return { passed: checks.every((c) => c.passed), quarantined: injected.length > 0 || secrets.length > 0, checks, result_hash };
}
