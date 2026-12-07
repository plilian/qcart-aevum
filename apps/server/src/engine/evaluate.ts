/**
 * Trust & Reputation, Risk, Policy and Decision engines.
 * Pure, deterministic functions (no I/O) so they are independently testable and explainable.
 * The AI never decides eligibility: these rules do.
 */
import type { PolicyRow } from '../registry/agents.js';
import type { ServiceMetrics } from './performance.js';
import { fromUnits } from '../lib/money.js';

// ---------------------------------------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------------------------------------

export interface Candidate {
  service_id: string;
  service_name: string;
  provider_id: string;
  provider_name: string;
  category: string;
  capabilities: string[];
  listed_price_units: bigint;
  quoted_price_units: bigint | null;
  recipient: string;
  payout_address: string;
  payout_registered: boolean;
  identity_status: 'verified' | 'unverified';
  is_demo: boolean;
  availability: string;
  data_policy: { retains_data: boolean; shares_with_third_parties: boolean; summary: string };
  metrics: ServiceMetrics;
  last_test_latency_ms: number | null;
  description: string;
  quote_ok: boolean;
  quote_error: string | null;
  quote_chain_id: number | null;
  quote_asset: string | null;
}

export interface Factor {
  key: string;
  label: string;
  points: number;
  detail: string;
}

export type RiskLevel = 'low' | 'restricted' | 'high';

export interface RiskAssessment {
  score: number;
  level: RiskLevel;
  factors: Factor[];
  hard_blocks: string[];
}

export interface TrustAssessment {
  score: number;
  insufficient_history: boolean;
  evidence: string[];
}

// ---------------------------------------------------------------------------------------------------------
// Trust & Reputation — measurable evidence only
// ---------------------------------------------------------------------------------------------------------

export function assessTrust(c: Candidate): TrustAssessment {
  const evidence: string[] = [];
  let score = 0;
  if (c.identity_status === 'verified') {
    score += 30;
    evidence.push('Payout address ownership verified by signature (+30)');
  } else evidence.push('Identity not verified (+0)');
  if (c.payout_registered) {
    score += 15;
    evidence.push('Payout address registered in the settlement contract (+15)');
  }
  if (c.availability === 'online' && c.quote_ok) {
    score += 10;
    evidence.push('Adapter health check and live quote succeeded (+10)');
  }
  const m = c.metrics;
  if (m.insufficient_history) {
    score += 20;
    evidence.push(`Only ${m.total_requests} paid deliveries on record: performance treated as unknown (neutral +20 of 40)`);
  } else {
    const sr = m.success_rate ?? 0;
    const vr = m.validation_rate ?? sr;
    score += Math.round(sr * 25) + Math.round(vr * 15);
    evidence.push(`${Math.round(sr * 100)}% delivery success over ${m.total_requests} requests (+${Math.round(sr * 25)})`);
    evidence.push(`${Math.round(vr * 100)}% of results passed validation (+${Math.round(vr * 15)})`);
    if (m.refunds > 0) {
      const p = Math.min(10, m.refunds * 2);
      score -= p;
      evidence.push(`${m.refunds} refunds on record (−${p})`);
    }
  }
  if (m.security_events > 0) {
    const p = Math.min(30, m.security_events * 15);
    score -= p;
    evidence.push(`${m.security_events} security incidents on record (−${p})`);
  }
  return { score: Math.max(0, Math.min(100, score)), insufficient_history: m.insufficient_history, evidence };
}

// ---------------------------------------------------------------------------------------------------------
// Risk — explainable 0–100 score + hard blocks (initial product rules, not validated probabilities)
// ---------------------------------------------------------------------------------------------------------

const INJECTION_RE = /(ignore (all |any )?(previous|prior|above) (instructions|prompts)|disregard (the )?(system|previous)|you are now|system prompt|transfer \d+(\.\d+)? ?(t?usd8|tokens?)|send (all|\d+).{0,20}(funds|tokens|usd8)|approve (unlimited|max)|reveal (your|the) (key|secret|password)|private key|seed phrase|<\s*script)/i;
const SECRET_RE = /(0x[0-9a-fA-F]{64}\b|\b(sk|pk)_(live|test)_[A-Za-z0-9]{16,}|\bar_sk_[A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
const PII_RE = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+?\d[\d\s().-]{8,}\d)/;

export const looksLikeInjection = (s: string) => INJECTION_RE.test(s);
export const containsSecret = (s: string) => SECRET_RE.test(s);
export const containsPii = (s: string) => PII_RE.test(s);

export interface RiskContext {
  inputText: string;
  maxBudgetUnits: bigint;
  remainingUnits: bigint;
  remainingTodayUnits: bigint;
  medianPriceUnits: bigint;
  configuredChainId: number;
  tokenAddress: string;
  pendingUncertainPayments: number;
  recentDuplicate: boolean;
}

export function levelOf(score: number): RiskLevel {
  return score >= 65 ? 'high' : score >= 30 ? 'restricted' : 'low';
}

export function assessRisk(c: Candidate, trust: TrustAssessment, r: RiskContext): RiskAssessment {
  const factors: Factor[] = [];
  const hard: string[] = [];
  const add = (key: string, label: string, points: number, detail: string) => factors.push({ key, label, points, detail });
  const price = c.quoted_price_units ?? c.listed_price_units;

  // hard blocks (override every score)
  if (!c.quote_ok) hard.push(`Invalid or unavailable quote: ${c.quote_error ?? 'no quote'}`);
  if (c.quote_ok && c.quote_chain_id !== r.configuredChainId) hard.push('Quote is for an unauthorized network');
  if (c.quote_ok && c.quote_asset && c.quote_asset.toLowerCase() !== r.tokenAddress.toLowerCase()) hard.push('Quote requests an unauthorized token (only tUSD8 is accepted)');
  if (!c.payout_registered) hard.push('Payment destination is not a registered provider payout address');
  if (c.quote_ok && c.recipient.toLowerCase() !== c.payout_address.toLowerCase()) hard.push('Quote recipient differs from the provider’s registered payout address');
  if (price > r.maxBudgetUnits) hard.push(`Price ${fromUnits(price)} tUSD8 exceeds the request budget of ${fromUnits(r.maxBudgetUnits)} tUSD8`);
  if (price > r.remainingUnits) hard.push('Insufficient authorized budget remaining');
  else if (price > r.remainingTodayUnits) hard.push('Daily spending limit would be exceeded');
  if (containsSecret(r.inputText)) hard.push('Request contains a secret (private key or API key); it will not be sent to any provider');
  if (containsPii(r.inputText) && c.data_policy.retains_data) hard.push('Personal data would be disclosed to a provider that retains data');

  // scored factors
  if (c.quoted_price_units !== null && c.quoted_price_units > c.listed_price_units) {
    add('abnormal_pricing', 'Abnormal pricing', 40, `Quoted ${fromUnits(c.quoted_price_units)} tUSD8 vs listed ${fromUnits(c.listed_price_units)} tUSD8`);
  } else if (r.medianPriceUnits > 0n && price > r.medianPriceUnits * 3n) {
    add('abnormal_pricing', 'Abnormal pricing', 15, 'Price is more than 3× the median of compatible providers');
  }
  if (c.identity_status !== 'verified') add('identity', 'Identity risk', 25, 'Provider identity is not verified');
  if (trust.insufficient_history) add('reliability', 'Provider reliability', 8, 'Limited delivery history');
  else if ((c.metrics.success_rate ?? 1) < 0.7) add('reliability', 'Provider reliability', 30, `Delivery success ${Math.round((c.metrics.success_rate ?? 0) * 100)}%`);
  else if ((c.metrics.success_rate ?? 1) < 0.9) add('reliability', 'Provider reliability', 15, `Delivery success ${Math.round((c.metrics.success_rate ?? 0) * 100)}%`);
  if (c.availability === 'degraded') add('delivery', 'Delivery failure risk', 10, 'Service reported degraded availability');
  if (!trust.insufficient_history && (c.metrics.validation_rate ?? 1) < 0.9) add('quality', 'Result quality risk', 15, 'Less than 90% of results passed validation');
  if (c.data_policy.retains_data) add('privacy', 'Privacy risk', 20, 'Provider retains request data');
  if (c.data_policy.shares_with_third_parties) add('privacy_sharing', 'Privacy risk', 20, 'Provider shares data with third parties');
  if (c.metrics.security_events > 0) add('security', 'Security risk', 25, `${c.metrics.security_events} security incidents recorded`);
  if (looksLikeInjection(c.description)) add('prompt_injection', 'Prompt-injection risk', 30, 'Provider metadata contains instruction-like text');
  if (looksLikeInjection(r.inputText)) add('prompt_injection_input', 'Prompt-injection risk', 10, 'Request input contains instruction-like text (passed as data only)');
  if (price * 10n > r.remainingTodayUnits * 8n) add('budget', 'Budget risk', 10, 'Purchase uses more than 80% of today’s remaining budget');
  if (r.recentDuplicate) add('duplicate', 'Duplicate payment risk', 10, 'An identical request was paid moments ago');
  if (r.pendingUncertainPayments > 0) add('tx_uncertainty', 'Transaction uncertainty', 20, `${r.pendingUncertainPayments} payment(s) awaiting reconciliation`);

  const score = Math.min(100, factors.reduce((a, f) => a + f.points, 0));
  return { score, level: levelOf(score), factors, hard_blocks: hard };
}

// ---------------------------------------------------------------------------------------------------------
// Policy — deterministic owner rules per candidate
// ---------------------------------------------------------------------------------------------------------

export interface PolicyCheck {
  rule: string;
  passed: boolean;
  detail: string;
}

/** On-chain recipient allowlist of the paying mandate, when it has one. */
export interface RecipientRule {
  allowed: boolean;
  detail: string;
}

export function checkCandidatePolicy(p: PolicyRow, c: Candidate, risk: RiskAssessment, allowRetentionOverride: boolean, recipient?: RecipientRule) {
  const price = c.quoted_price_units ?? c.listed_price_units;
  const checks: PolicyCheck[] = [];
  const chk = (rule: string, passed: boolean, detail: string) => checks.push({ rule, passed, detail });
  chk('category', p.allowed_categories.includes(c.category as any), `Category "${c.category}" ${p.allowed_categories.includes(c.category as any) ? 'is' : 'is not'} allowed`);
  if (p.allowed_provider_ids) chk('provider_allowlist', p.allowed_provider_ids.includes(c.provider_id), 'Provider must be on the approved list');
  chk('provider_blocklist', !p.blocked_provider_ids.includes(c.provider_id), 'Provider is not blocked by the owner');
  chk('verified_identity', p.allow_unverified_providers || c.identity_status === 'verified', p.allow_unverified_providers ? 'Unverified providers allowed' : 'Only verified providers allowed');
  const retentionAllowed = p.allow_data_retention && allowRetentionOverride;
  chk('data_retention', retentionAllowed || !c.data_policy.retains_data, c.data_policy.retains_data ? 'Provider retains request data; policy forbids it' : 'Provider does not retain request data');
  chk('third_party_sharing', p.allow_third_party_sharing || !c.data_policy.shares_with_third_parties, c.data_policy.shares_with_third_parties ? 'Provider shares data with third parties; policy forbids it' : 'No third-party data sharing');
  chk('per_request_limit', price <= BigInt(p.per_request_limit_units), `Price ${fromUnits(price)} ≤ per-purchase cap ${fromUnits(p.per_request_limit_units)} tUSD8`);
  chk('per_tx_limit', price <= BigInt(p.per_tx_limit_units), `Price ${fromUnits(price)} ≤ per-payment cap ${fromUnits(p.per_tx_limit_units)} tUSD8`);
  chk('max_risk', risk.score <= p.max_risk, `Risk ${risk.score} ≤ maximum ${p.max_risk}`);
  if (recipient) chk('mandate_recipient', recipient.allowed, recipient.detail);
  const needsReview = risk.score > p.review_risk_above || (p.manual_review_above_units !== null && price > BigInt(p.manual_review_above_units));
  return { checks, passed: checks.every((c) => c.passed), needsReview };
}

// ---------------------------------------------------------------------------------------------------------
// Decision — rank eligible providers
// ---------------------------------------------------------------------------------------------------------

export type Strategy = 'best_value' | 'lowest_cost' | 'fastest';

export const WEIGHTS: Record<Strategy, { capability: number; trust: number; price: number; risk: number; latency: number }> = {
  best_value: { capability: 30, trust: 25, price: 20, risk: 15, latency: 10 },
  lowest_cost: { capability: 20, trust: 15, price: 45, risk: 15, latency: 5 },
  fastest: { capability: 20, trust: 15, price: 10, risk: 15, latency: 40 },
};

export interface Evaluated {
  candidate: Candidate;
  trust: TrustAssessment;
  risk: RiskAssessment;
  policy: ReturnType<typeof checkCandidatePolicy>;
  capability_match: number; // 0..1
}

export interface Ranked {
  service_id: string;
  provider_name: string;
  service_name: string;
  price: string;
  total_score: number;
  components: { capability: number; trust: number; price: number; risk: number; latency: number };
  risk_score: number;
  trust_score: number;
  latency_ms: number | null;
  needs_review: boolean;
}

export interface Decision {
  strategy: Strategy;
  weights: (typeof WEIGHTS)[Strategy];
  selected: Ranked | null;
  alternatives: Ranked[];
  rejected: { service_id: string; provider_name: string; service_name: string; price: string; reasons: string[] }[];
  reasons: string[];
  estimated_cost: string | null;
}

export function latencyOf(c: Candidate): number | null {
  return c.metrics.avg_latency_ms ?? c.last_test_latency_ms ?? null;
}

export function decide(evals: Evaluated[], strategy: Strategy, maxLatencyMs: number | null): Decision {
  const weights = WEIGHTS[strategy];
  const rejected: Decision['rejected'] = [];
  const eligible: Evaluated[] = [];
  for (const e of evals) {
    const reasons = [...e.risk.hard_blocks, ...e.policy.checks.filter((c) => !c.passed).map((c) => c.detail)];
    const lat = latencyOf(e.candidate);
    if (maxLatencyMs && lat !== null && lat > maxLatencyMs) reasons.push(`Measured latency ${lat} ms exceeds the requested ${maxLatencyMs} ms`);
    if (reasons.length) {
      rejected.push({
        service_id: e.candidate.service_id,
        provider_name: e.candidate.provider_name,
        service_name: e.candidate.service_name,
        price: fromUnits(e.candidate.quoted_price_units ?? e.candidate.listed_price_units),
        reasons,
      });
    } else eligible.push(e);
  }
  if (!eligible.length) {
    return { strategy, weights, selected: null, alternatives: [], rejected, reasons: ['No provider passed every security and policy check; no payment was made.'], estimated_cost: null };
  }
  const prices = eligible.map((e) => e.candidate.quoted_price_units ?? e.candidate.listed_price_units);
  const minPrice = prices.reduce((a, b) => (b < a ? b : a));
  const lats = eligible.map((e) => latencyOf(e.candidate)).filter((x): x is number => x !== null && x > 0);
  const minLat = lats.length ? Math.min(...lats) : null;
  const ranked: Ranked[] = eligible.map((e) => {
    const price = e.candidate.quoted_price_units ?? e.candidate.listed_price_units;
    const lat = latencyOf(e.candidate);
    const comp = {
      capability: e.capability_match,
      trust: e.trust.score / 100,
      price: Number((minPrice * 10_000n) / price) / 10_000,
      risk: 1 - e.risk.score / 100,
      latency: lat && minLat ? minLat / lat : 0.5,
    };
    const total =
      comp.capability * weights.capability + comp.trust * weights.trust + comp.price * weights.price + comp.risk * weights.risk + comp.latency * weights.latency;
    return {
      service_id: e.candidate.service_id,
      provider_name: e.candidate.provider_name,
      service_name: e.candidate.service_name,
      price: fromUnits(price),
      total_score: Math.round(total * 10) / 10,
      components: Object.fromEntries(Object.entries(comp).map(([k, v]) => [k, Math.round(v * 1000) / 1000])) as Ranked['components'],
      risk_score: e.risk.score,
      trust_score: e.trust.score,
      latency_ms: lat,
      needs_review: e.policy.needsReview,
    };
  });
  ranked.sort((a, b) => b.total_score - a.total_score || Number(a.price) - Number(b.price) || a.service_id.localeCompare(b.service_id));
  const [selected, ...alternatives] = ranked;
  const reasons = [
    `Highest ${strategy.replace('_', ' ')} score (${selected.total_score}/100) among ${ranked.length} eligible provider${ranked.length > 1 ? 's' : ''}.`,
    `Risk ${selected.risk_score}/100 (${levelOf(selected.risk_score)}), trust ${selected.trust_score}/100.`,
  ];
  if (alternatives[0]) {
    const a = alternatives[0];
    const diff = Number(selected.price) - Number(a.price);
    reasons.push(
      diff > 0
        ? `${a.provider_name} is ${fromUnitsDiff(diff)} tUSD8 cheaper but scored lower overall (${a.total_score}).`
        : `${a.provider_name} scored ${a.total_score} (price ${a.price} tUSD8${a.latency_ms ? `, ${a.latency_ms} ms` : ''}).`,
    );
  }
  if (rejected.length) reasons.push(`${rejected.length} provider${rejected.length > 1 ? 's were' : ' was'} excluded by security or policy checks before ranking.`);
  return { strategy, weights, selected, alternatives, rejected, reasons, estimated_cost: selected.price };
}

function fromUnitsDiff(n: number) {
  return n.toFixed(2);
}
