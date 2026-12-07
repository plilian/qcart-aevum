'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, Loader2, XCircle, ShieldCheck, ShieldX, AlertTriangle, Receipt, FileJson, Clock, PauseCircle } from 'lucide-react';
import { api, fmtTime } from '@/lib/api';
import { Badge, Card, CardHeader, Json, KV, ModeBadge, StatusBadge, TxLink, cx } from './ui';

export const TERMINAL = ['completed', 'blocked', 'failed', 'cancelled'];
const STEPS = [
  { id: 'discover', label: 'Discover providers' },
  { id: 'evaluate', label: 'Evaluate risk & policy' },
  { id: 'select', label: 'Select best provider' },
  { id: 'pay', label: 'Pay in tUSD8' },
  { id: 'deliver', label: 'Deliver & validate' },
] as const;

/** Polls a purchase endpoint until it reaches a terminal (or waiting) state. */
export function usePurchase(path: string | null, intervalMs = 700) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<any>(null);
  useEffect(() => {
    if (!path) return;
    let stop = false;
    const tick = async () => {
      try {
        const d = await api(path);
        if (stop) return;
        setData(d);
        if (!TERMINAL.includes(d.status) && d.status !== 'awaiting_authorization') timer.current = setTimeout(tick, intervalMs);
        else if (d.payment?.state === 'releasing') timer.current = setTimeout(tick, 2000);
      } catch (e: any) {
        if (!stop) setError(e.message);
      }
    };
    tick();
    return () => {
      stop = true;
      clearTimeout(timer.current);
    };
  }, [path, intervalMs]);
  return { data, error, refresh: () => path && api(path).then(setData) };
}

function stepState(p: any, id: string): 'done' | 'active' | 'pending' | 'failed' | 'waiting' {
  const order = STEPS.map((s) => s.id);
  const cur = p.step === 'done' ? 'deliver' : p.step;
  const ci = order.indexOf(cur);
  const i = order.indexOf(id as any);
  if (p.status === 'completed') return 'done';
  if (['blocked', 'failed', 'cancelled'].includes(p.status)) return i < ci ? 'done' : i === ci ? 'failed' : 'pending';
  if (p.status === 'awaiting_authorization') return i < ci ? 'done' : i === ci ? 'waiting' : 'pending';
  return i < ci ? 'done' : i === ci ? 'active' : 'pending';
}

function stepDetail(p: any, id: string): string | null {
  const ev = (t: string) => p.events?.find((e: any) => e.type === t);
  switch (id) {
    case 'discover': {
      const d = ev('discovered');
      return d ? d.message : p.intent ? `Needs ${p.intent.capability}` : null;
    }
    case 'evaluate':
      return p.candidates?.length ? `${p.candidates.length} quoted · ${p.decision?.rejected?.length ?? 0} rejected` : null;
    case 'select':
      return p.selected_provider ? `${p.selected_provider.provider_name} · ${p.selected_provider.price} tUSD8` : null;
    case 'pay':
      return p.payment?.state && p.payment.state !== 'none' ? (p.simulated ? `Simulated · ${p.payment.state.replace('_', ' ')}` : p.payment.state.replace('_', ' ')) : null;
    case 'deliver':
      return p.validation_state !== 'pending' ? `Validation ${p.validation_state}` : p.delivery_state !== 'pending' ? `Delivery ${p.delivery_state}` : null;
  }
  return null;
}

/** Real state of every step, in order (used to pace the demo without ever running ahead of the purchase). */
export function stepStates(p: any) {
  return STEPS.map((s) => stepState(p, s.id));
}
export const STEP_COUNT = STEPS.length;

/** `revealed` (demo pacing): steps after it are shown as not started yet, the step at it as in progress. */
export function StepTracker({ p, compact, revealed }: { p: any; compact?: boolean; revealed?: number }) {
  return (
    <ol className={cx('space-y-1', compact && 'space-y-0.5')}>
      {STEPS.map((s, i) => {
        let st = stepState(p, s.id);
        let detail = stepDetail(p, s.id);
        if (revealed !== undefined && i >= revealed) {
          if (i > revealed) {
            st = 'pending';
            detail = null;
          } else if (st === 'done' || st === 'failed') {
            st = 'active';
            detail = null;
          }
        }
        return (
          <li key={s.id} className="flex items-start gap-3 rounded-xl px-2 py-2">
            {st === 'done' && <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-brand-500" />}
            {st === 'active' && <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-brand-600" />}
            {st === 'pending' && <Circle className="mt-0.5 size-5 shrink-0 text-slate-300" />}
            {st === 'failed' && <XCircle className="mt-0.5 size-5 shrink-0 text-red-500" />}
            {st === 'waiting' && <PauseCircle className="mt-0.5 size-5 shrink-0 text-amber-500" />}
            <div className="min-w-0">
              <div className={cx('text-sm font-medium', st === 'pending' && 'text-muted')}>{s.label}</div>
              {detail && <div className="truncate text-xs text-muted">{detail}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function RiskRing({ score }: { score: number }) {
  const level = score >= 65 ? 'High risk' : score >= 30 ? 'Restricted' : 'Low risk';
  const color = score >= 65 ? '#dc2626' : score >= 30 ? '#d97706' : '#1ea25c';
  const c = 2 * Math.PI * 34;
  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 80 80" className="size-24" role="img" aria-label={`Risk score ${score} of 100`}>
        <circle cx="40" cy="40" r="34" fill="none" stroke="#eef1ef" strokeWidth="8" />
        <circle cx="40" cy="40" r="34" fill="none" stroke={color} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(Math.max(score, 2) / 100) * c} ${c}`} transform="rotate(-90 40 40)" />
        <text x="40" y="38" textAnchor="middle" className="fill-ink text-[15px] font-bold">{score}</text>
        <text x="40" y="52" textAnchor="middle" className="fill-slate-500 text-[9px]">/100</text>
      </svg>
      <span className="text-sm font-semibold" style={{ color }}>{level}</span>
    </div>
  );
}

export function DecisionPanel({ p }: { p: any }) {
  const d = p.decision;
  if (!d) return <p className="text-sm text-muted">The decision appears after providers are evaluated.</p>;
  return (
    <div className="space-y-5">
      {d.selected ? (
        <div className="rounded-2xl border border-brand-200 bg-brand-50/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">Selected</div>
              <div className="text-lg font-semibold">{d.selected.service_name}</div>
              <div className="text-sm text-muted">{d.selected.provider_name} · {d.selected.price} tUSD8 · score {d.selected.total_score}/100</div>
            </div>
            {d.approved_by_owner && <Badge tone="amber">Approved by owner</Badge>}
          </div>
          <ul className="mt-3 space-y-1.5 text-sm">
            {d.reasons.map((r: string) => <li key={r} className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-brand-600" />{r}</li>)}
          </ul>
        </div>
      ) : (
        <div className="rounded-2xl border border-red-200 bg-red-50/60 p-4 text-sm text-red-900"><strong>No eligible provider.</strong> {d.reasons?.[0]}</div>
      )}
      {d.alternatives?.length > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-semibold">Eligible alternatives</h4>
          <div className="space-y-2">
            {d.alternatives.map((a: any) => (
              <div key={a.service_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
                <span className="font-medium">{a.service_name} <span className="text-muted">· {a.provider_name}</span></span>
                <span className="text-muted">{a.price} tUSD8 · score {a.total_score} · risk {a.risk_score}{a.latency_ms ? ` · ${a.latency_ms} ms` : ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {d.rejected?.length > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-semibold">Rejected before payment</h4>
          <div className="space-y-2">
            {d.rejected.map((r: any) => (
              <div key={r.service_id} className="rounded-xl border border-red-100 bg-red-50/40 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-1.5 font-medium"><ShieldX className="size-4 text-red-500" />{r.service_name} <span className="font-normal text-muted">· {r.provider_name}</span></span><span className="text-muted">{r.price} tUSD8</span></div>
                <ul className="mt-1.5 list-disc pl-6 text-red-900/80">{r.reasons.map((x: string) => <li key={x}>{x}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="text-xs text-muted">Ranking weights ({d.strategy.replace('_', ' ')}): {['capability', 'trust', 'price', 'risk', 'latency'].map((k) => `${k} ${d.weights[k]}%`).join(' · ')}. Hard security and policy checks run before ranking; a cheaper provider never bypasses them.</p>
    </div>
  );
}

export function RiskPanel({ p }: { p: any }) {
  if (!p.risk) return <p className="text-sm text-muted">No provider was selected, so no payment risk was taken. See rejected providers for reasons.</p>;
  return (
    <div className="grid gap-6 md:grid-cols-[140px_1fr]">
      <RiskRing score={p.risk.score} />
      <div className="space-y-4">
        <div>
          <h4 className="mb-2 text-sm font-semibold">Risk factors</h4>
          {p.risk.factors.length ? (
            <ul className="space-y-1.5 text-sm">{p.risk.factors.map((f: any) => <li key={f.key} className="flex justify-between gap-3"><span><AlertTriangle className="mr-1.5 inline size-3.5 text-amber-500" />{f.label}: <span className="text-muted">{f.detail}</span></span><span className="font-mono text-xs">+{f.points}</span></li>)}</ul>
          ) : <p className="text-sm text-muted">No risk factors.</p>}
        </div>
        <div>
          <h4 className="mb-2 text-sm font-semibold">Policy checks</h4>
          <ul className="grid gap-1.5 text-sm sm:grid-cols-2">{p.risk.policy_checks.map((c: any) => <li key={c.rule} className="flex gap-1.5">{c.passed ? <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-600" /> : <ShieldX className="mt-0.5 size-4 shrink-0 text-red-500" />}<span>{c.detail}</span></li>)}</ul>
        </div>
        <p className="text-xs text-muted">Thresholds: 0–29 low, 30–64 restricted (review per policy), 65–100 blocked by default. These are product rules, not validated probabilities.</p>
      </div>
    </div>
  );
}

export function ProvidersPanel({ p }: { p: any }) {
  if (!p.candidates?.length) return <p className="text-sm text-muted">No providers evaluated yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted"><tr className="border-b border-line">{['Provider', 'Price', 'Quote', 'Identity', 'Data policy', 'Trust', 'Risk', 'History'].map((h) => <th key={h} className="px-2 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>
          {p.candidates.map((c: any) => (
            <tr key={c.service_id} className="border-b border-line last:border-0">
              <td className="px-2 py-2.5"><div className="font-medium">{c.service_name}</div><div className="text-xs text-muted">{c.provider_name}{c.is_demo ? ' · demo' : ''}</div></td>
              <td className="px-2 py-2.5 tabular-nums">{c.price}</td>
              <td className="px-2 py-2.5">{c.quote_ok ? <Badge tone="green">valid</Badge> : <Badge tone="red" className="max-w-[160px] truncate">{c.quote_error ?? 'failed'}</Badge>}</td>
              <td className="px-2 py-2.5">{c.identity_status === 'verified' ? <Badge tone="green">verified</Badge> : <Badge tone="amber">unverified</Badge>}</td>
              <td className="px-2 py-2.5">{c.data_policy.retains_data ? <Badge tone="amber">retains data</Badge> : <Badge>no retention</Badge>}</td>
              <td className="px-2 py-2.5 tabular-nums">{c.trust.score}</td>
              <td className="px-2 py-2.5 tabular-nums">{c.risk.score}{c.risk.hard_blocks.length ? <span className="ml-1 text-xs text-red-600">blocked</span> : null}</td>
              <td className="px-2 py-2.5 text-xs text-muted">{c.metrics.insufficient_history ? `limited (${c.metrics.total_requests})` : `${Math.round(c.metrics.success_rate * 100)}% of ${c.metrics.total_requests}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ResultPanel({ p }: { p: any }) {
  return (
    <div className="space-y-4">
      {p.result ? <Json value={p.result} title="Purchased result (untrusted provider data, validated)" /> : <p className="text-sm text-muted">{p.status === 'completed' ? 'No result.' : p.validation?.checks?.some((c: any) => c.name === 'malicious_instructions' && !c.passed) ? 'The provider output was quarantined and never returned to the agent.' : 'The result appears once delivery and validation finish.'}</p>}
      {p.validation?.checks && (
        <div>
          <h4 className="mb-2 text-sm font-semibold">Validation</h4>
          <ul className="grid gap-1.5 text-sm sm:grid-cols-2">{p.validation.checks.map((c: any, i: number) => <li key={i} className="flex gap-1.5">{c.passed ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-brand-600" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-red-500" />}<span><span className="font-medium">{c.name.replace('_', ' ')}</span> <span className="text-muted">— {c.detail}</span></span></li>)}</ul>
          <p className="mt-2 text-xs text-muted">Deterministic checks on untrusted data. This is not a cryptographic proof that the data is correct.</p>
        </div>
      )}
      {p.result_hash && <div className="text-xs text-muted">Result hash (sha256): <span className="font-mono">{p.result_hash}</span></div>}
    </div>
  );
}

export function TransactionsPanel({ p }: { p: any }) {
  if (p.simulated) return <p className="text-sm text-muted">Simulation mode: no blockchain transaction was made. Run the same flow from the dashboard to settle on Aevum Testnet.</p>;
  if (!p.payment.transactions.length) return <p className="text-sm text-muted">No transactions. {['blocked', 'cancelled'].includes(p.status) ? 'The purchase stopped before any payment.' : ''}</p>;
  return (
    <div className="space-y-2">
      {p.payment.transactions.map((t: any) => (
        <div key={t.tx_hash} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
          <span className="flex items-center gap-2"><Badge tone={t.kind === 'refund' ? 'violet' : t.kind === 'release' ? 'green' : 'blue'}>{t.kind === 'lock' ? 'Escrow lock' : t.kind === 'release' ? 'Release to provider' : t.kind === 'refund' ? 'Refund to owner' : t.kind}</Badge><StatusBadge status={t.status} /></span>
          <span className="flex items-center gap-3"><span className="text-xs text-muted">block {t.block_number ?? '—'}</span><TxLink hash={t.tx_hash} url={t.explorer_url} /></span>
        </div>
      ))}
      <p className="text-xs text-muted">On-chain purchase id: <span className="font-mono">{p.payment.onchain_purchase_id}</span></p>
    </div>
  );
}

export function LogPanel({ p }: { p: any }) {
  return (
    <ol className="relative space-y-3 border-l border-line pl-5">
      {(p.events ?? []).map((e: any) => (
        <li key={e.seq} className="text-sm">
          <span className={cx('absolute -left-[5px] mt-1.5 size-2.5 rounded-full', ['blocked', 'failed', 'provider_rejected', 'refunded', 'delivery_interrupted', 'invalid_output'].includes(e.type) ? 'bg-amber-500' : 'bg-brand-500')} />
          <div className="flex flex-wrap items-baseline gap-x-2"><span className="font-mono text-xs text-muted">{fmtTime(e.created_at)}</span><span className="font-medium">{e.message}</span></div>
          {e.data?.explorer_url && <a className="text-xs text-brand-700 hover:underline" href={e.data.explorer_url} target="_blank" rel="noreferrer">View transaction on QDay explorer ↗</a>}
        </li>
      ))}
    </ol>
  );
}

export function ReceiptCard({ r, link }: { r: any; link?: boolean }) {
  if (!r) return null;
  return (
    <Card>
      <CardHeader icon={<Receipt className="size-5" />} title="Transaction receipt" description={r.simulated ? 'Simulated — no blockchain transaction' : 'Verifiable on Aevum Testnet'} action={link ? <Link href={`/app/receipts/${r.purchase_id}`} className="text-sm font-semibold text-brand-700 hover:underline">Open</Link> : undefined} />
      <div className="px-5 py-2">
        <KV
          items={[
            ['Purchase', r.reference],
            ['Buyer agent', r.buyer_agent],
            ['Provider', `${r.provider} · ${r.service}`],
            ['Amount', `${r.amount} ${r.currency}`],
            ['Network', `${r.network}${r.simulated ? '' : ` (chain ${r.chain_id})`}`],
            ['Escrow lock', r.simulated ? 'simulated' : <TxLink hash={r.lock_tx_hash} url={r.lock_explorer_url} />],
            ['Settlement', r.simulated ? 'simulated' : r.settlement_tx_hash ? <span className="inline-flex items-center gap-2">{r.settlement_kind}<TxLink hash={r.settlement_tx_hash} url={r.settlement_explorer_url} /></span> : r.payment_state],
            ['Confirmation', r.confirmation_status],
            ['Delivery', `${r.delivery_status} · validation ${r.validation_status}`],
            ['Time', r.timestamp ? new Date(r.timestamp).toLocaleString() : '—'],
          ]}
        />
      </div>
    </Card>
  );
}

export function PurchaseHeader({ p }: { p: any }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <StatusBadge status={p.status} />
      <ModeBadge mode={p.mode} />
      {p.payment?.state && p.payment.state !== 'none' && <Badge tone="gray"><Clock className="size-3" />payment: {p.payment.state.replace('_', ' ')}</Badge>}
      {p.reused_from && <Badge tone="blue"><FileJson className="size-3" />reused result</Badge>}
    </div>
  );
}
