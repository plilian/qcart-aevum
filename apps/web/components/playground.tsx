'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Bitcoin, ExternalLink, Eye, Play, Sparkles, Wallet, Zap } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, Badge, Button, Card, Label, Select, Tabs } from './ui';
import { DecisionPanel, ProvidersPanel, ResultPanel, RiskPanel, StepTracker, LogPanel, usePurchase, stepStates, STEP_COUNT, TERMINAL } from './execution';

const STEP_MS = 1600; // time per step, so each decision can be read before the next one appears

const SCENARIO_LABELS: Record<string, string> = {
  normal: 'Normal run',
  provider_down: 'Provider unavailable before payment',
  timeout_after_payment: 'Timeout after payment (recovery)',
  invalid_output: 'Invalid output (correction)',
  malicious_output: 'Malicious provider instructions',
  budget_violation: 'Budget violation',
};

const STORY: Record<string, { job: string; need: string; got: string }> = {
  btc_report: { job: 'writing a Bitcoin market report', need: 'a live Bitcoin price', got: 'the live Bitcoin price' },
  eth_price: { job: 'checking the Ethereum market', need: 'the current Ethereum price and 24h change', got: 'the Ethereum price and 24h change' },
  sentiment: { job: 'analysing customer feedback', need: 'a sentiment score for a product review', got: 'the sentiment score' },
};
const CAPABILITY: Record<string, string> = { market_data: 'crypto market data', sentiment_analysis: 'sentiment scoring', summarization: 'text summaries' };
const TX_LABEL: Record<string, string> = { lock: 'Payment locked in escrow', release: 'Payment released to the provider', refund: 'Payment refunded', register: 'Payee registered' };

function narration(step: number, p: any) {
  const cap = CAPABILITY[p?.intent?.capability ?? p?.request?.capability] ?? 'this kind of data';
  return [
    `Looking for services that sell ${cap}…`,
    'Checking every seller’s price, identity, risk and data policy against your rules…',
    'Choosing the best seller that passed every check…',
    p?.simulated ? 'Locking the payment in escrow (simulated for this run)…' : 'Locking the payment in escrow on QDay Aevum Testnet. Waiting for the transaction to confirm…',
    p?.simulated ? 'Checking the result is valid and fresh before the money is released…' : 'Checking the result is valid and fresh, then releasing the money on-chain…',
  ][Math.min(step, 4)];
}

/** One short paragraph, in plain words, of what just happened. Built only from the purchase's own data. */
function PlainSummary({ p, preset }: { p: any; preset: string }) {
  const ev = (t: string) => p.events?.some((e: any) => e.type === t);
  const lines: string[] = [];
  const sel = p.selected_provider;
  if (p.status === 'completed' && sel) {
    lines.push(`Your agent got ${STORY[preset]?.got ?? 'what it needed'} from ${sel.provider_name} for ${sel.price} tUSD8.`);
    const cheaper = (p.decision?.rejected ?? []).filter((r: any) => r.price && Number(r.price) < Number(sel.price));
    for (const r of cheaper.slice(0, 2)) {
      const why = String(r.reasons?.[0] ?? 'it broke your rules').replace(/\.$/, '');
      lines.push(`${r.provider_name} was cheaper (${r.price} tUSD8) but was rejected: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`);
    }
    if (ev('fallback') && ev('refunded')) lines.push('The first provider’s answer was unsafe, so QCart refunded that payment and switched to the next provider.');
    if (ev('redelivery')) lines.push('The answer was lost after payment, so QCart fetched it again with the same payment. There was no second charge.');
    if (ev('invalid_output')) lines.push('The first answer was broken, so QCart asked the provider to correct it before paying out.');
    lines.push(
      p.simulated
        ? 'The payment stayed locked in escrow until the result passed every check (simulated for this run).'
        : 'The tUSD8 stayed locked in escrow on QDay Aevum Testnet until the result passed every check; both transactions are linked below.',
    );
  } else if (p.status === 'blocked') {
    lines.push(`Nothing was paid. ${p.error?.message ?? 'The request broke one of your rules.'}`);
  } else if (p.status === 'failed') {
    lines.push(`The purchase failed safely: ${p.error?.message ?? 'no provider could deliver'}. Any locked payment was refunded.`);
  }
  if (!lines.length) return null;
  return (
    <div className="mt-4 rounded-xl border border-brand-200 bg-brand-50/60 p-4">
      <div className="flex items-center gap-1.5 text-sm font-semibold text-brand-900"><Sparkles className="size-4" />What happened</div>
      <p className="mt-1 text-sm leading-relaxed text-slate-800">{lines.join(' ')}</p>
    </div>
  );
}

/** Explorer links for every transaction of a real run. */
function OnChain({ p }: { p: any }) {
  const txs = (p.payment?.transactions ?? []).filter((t: any) => t.explorer_url);
  if (p.simulated || !txs.length) return null;
  return (
    <div className="mt-4 rounded-xl border border-line p-4">
      <div className="text-sm font-semibold">On-chain transactions (QDay Aevum Testnet)</div>
      <ul className="mt-2 space-y-1.5 text-sm">
        {txs.map((t: any) => (
          <li key={t.tx_hash} className="flex flex-wrap items-center justify-between gap-2">
            <span>{TX_LABEL[t.kind] ?? t.kind}</span>
            <a href={t.explorer_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-brand-700 hover:underline">
              {t.tx_hash.slice(0, 10)}…{t.tx_hash.slice(-6)} <ExternalLink className="size-3.5" />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Playground() {
  const [presets, setPresets] = useState<any[]>([]);
  const [preset, setPreset] = useState('btc_report');
  const [budget, setBudget] = useState('1.00');
  const [opt, setOpt] = useState('best_value');
  const [scenario, setScenario] = useState('normal');
  const [runId, setRunId] = useState<string | null>(null);
  const [simReason, setSimReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState('decision');
  const { data: p } = usePurchase(runId ? `/v1/playground/runs/${runId}` : null, 700);
  const [shown, setShown] = useState(0);

  useEffect(() => {
    api('/v1/playground/presets').then((r) => setPresets(r.presets)).catch(() => setErr('The QCart API is not reachable right now. Reload the page in a moment.'));
  }, []);
  useEffect(() => {
    if (!runId) return;
    setShown(0);
    const t = setInterval(() => setShown((s) => (s >= STEP_COUNT ? s : s + 1)), STEP_MS);
    return () => clearInterval(t);
  }, [runId]);
  useEffect(() => {
    if (p && TERMINAL.includes(p.status)) api('/v1/analytics', { body: { name: 'demo_completed', props: { status: p.status } } }).catch(() => {});
  }, [p?.status]);

  const run = async () => {
    setErr(null);
    setBusy(true);
    setRunId(null);
    setSimReason(null);
    setTab('decision');
    try {
      const r = await api('/v1/playground/run', { body: { preset, max_budget: budget, optimization: opt, scenario } });
      setSimReason(r.simulated ? r.simulation_reason ?? 'This run is simulated.' : null);
      setRunId(r.purchase_id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const done = p && TERMINAL.includes(p.status);
  const cur = presets.find((x) => x.id === preset);
  const states = p ? stepStates(p) : [];
  const last = states.reduce((m: number, st: string, i: number) => (st !== 'pending' ? i : m), 0);
  const finished = Boolean(done && shown > last);
  const story = STORY[preset];
  const tx = (kind: string) => p?.payment?.transactions?.find((t: any) => t.kind === kind);

  return (
    <div className="mt-8 space-y-6">
      <Card className="p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-brand-50 p-2 text-brand-700"><Eye className="size-5" /></div>
          <div className="min-w-0">
            <h2 className="font-semibold">What you’re watching</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-700">
              An AI agent {story?.job ?? 'doing a task'} needs {story?.need ?? 'data it does not have'}. Press <strong>Run demo</strong> and watch QCart find the services that sell it, reject any that break your rules, pay the best one in tUSD8 on QDay Aevum Testnet, and check the result before the money is released. Choose a <strong>Scenario</strong> to see what happens when something goes wrong.
            </p>
            <ol className="mt-3 flex flex-wrap gap-2 text-xs font-medium text-slate-700">
              {['Find sellers', 'Apply your rules', 'Pay into escrow on Aevum', 'Check, then release'].map((t, i) => (
                <li key={t} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1"><span className="flex size-4 items-center justify-center rounded-full bg-brand-700 text-[10px] font-bold text-white">{i + 1}</span>{t}</li>
              ))}
            </ol>
            <p className="mt-3 text-xs text-muted">
              Paid by QCart’s shared demo wallet, so you don’t need a wallet. It can only pay QCart’s demo providers.{' '}
              <Link href="/setup" className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline"><Wallet className="size-3.5" />Pay with your own wallet instead</Link>
            </p>
          </div>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <Card className="h-fit p-5">
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-canvas p-3">
            <div className="rounded-xl bg-amber-50 p-2 text-amber-600"><Bitcoin className="size-5" /></div>
            <div><div className="text-sm font-semibold">Example task</div><div className="text-xs text-muted">{cur?.task ?? 'Generate a Bitcoin market report'}</div></div>
          </div>
          <div className="mt-4 space-y-4">
            <div><Label htmlFor="task">Task</Label><Select id="task" value={preset} onChange={(e) => setPreset(e.target.value)}>{presets.map((x) => <option key={x.id} value={x.id}>{x.task}</option>)}</Select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="budget">Budget</Label><Select id="budget" value={budget} onChange={(e) => setBudget(e.target.value)}>{['0.25', '0.50', '1.00', '2.00'].map((b) => <option key={b} value={b}>{b} tUSD8</option>)}</Select></div>
              <div><Label htmlFor="opt">Optimization</Label><Select id="opt" value={opt} onChange={(e) => setOpt(e.target.value)}><option value="best_value">Best value</option><option value="lowest_cost">Lowest cost</option><option value="fastest">Fastest</option></Select></div>
            </div>
            <div><Label htmlFor="scenario" hint="(edge cases)">Scenario</Label><Select id="scenario" value={scenario} onChange={(e) => setScenario(e.target.value)}>{Object.entries(SCENARIO_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
            <Button className="w-full" size="lg" onClick={run} loading={busy || Boolean(p && !finished)}><Play className="size-4" />{p && !finished ? 'Running…' : 'Run demo'}</Button>
            <p className="text-xs text-muted">Shared demo providers: running a failure scenario affects the next request to that provider.</p>
          </div>
        </Card>

        <div className="space-y-6">
          {err && <Alert tone="error">{err}</Alert>}
          {simReason && <Alert tone="warn" title="This run is simulated">{simReason}</Alert>}
          {!p ? (
            <Card className="flex min-h-[320px] flex-col items-center justify-center p-8 text-center">
              <Zap className="size-8 text-brand-600" />
              <h3 className="mt-3 font-semibold">Find → Check → Choose → Pay → Deliver</h3>
              <p className="mt-1 max-w-md text-sm text-muted">Pick a task and press Run demo. You will see which providers were considered, why one was chosen, why others were rejected, the payment on the QDay explorer, and what was delivered.</p>
            </Card>
          ) : (
            <>
              <div className="grid gap-6 md:grid-cols-[280px_1fr]">
                <Card className="p-3"><StepTracker p={p} revealed={finished ? undefined : Math.min(shown, last)} /></Card>
                {!finished ? (
                  <Card className="flex min-h-[220px] flex-col justify-center p-6" aria-live="polite">
                    <div className="text-xs font-semibold uppercase tracking-wide text-brand-700">Step {Math.min(shown, last) + 1} of {STEP_COUNT}</div>
                    <p className="mt-2 text-lg font-semibold leading-snug">{narration(Math.min(shown, last), p)}</p>
                    <p className="mt-2 text-sm text-muted">The full decision, the risk checks, the transactions and the delivered result appear when the agent is done.</p>
                  </Card>
                ) : (
                  <Card className="p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {p.simulated ? <Badge tone="violet">Simulated payment</Badge> : <Badge tone="green">Real payment · {p.payment?.network ?? 'Aevum Testnet'}</Badge>}
                        <Badge tone={p.status === 'completed' ? 'green' : ['blocked', 'failed'].includes(p.status) ? 'red' : 'blue'}>{p.status.replace(/_/g, ' ')}</Badge>
                      </div>
                      <span className="text-xs text-muted">{p.reference}</span>
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                      <div><dt className="text-xs text-muted">Selected provider</dt><dd className="font-semibold">{p.selected_provider?.provider_name ?? '—'}</dd></div>
                      <div><dt className="text-xs text-muted">Price</dt><dd className="font-semibold">{p.selected_provider ? `${p.selected_provider.price} tUSD8` : '—'}</dd></div>
                      <div><dt className="text-xs text-muted">Budget used</dt><dd className="font-semibold">{p.amount_spent} / {p.request.max_budget}</dd></div>
                      <div>
                        <dt className="text-xs text-muted">Payment</dt>
                        <dd className="font-semibold">
                          {p.simulated ? (p.payment.state === 'released' ? 'Simulated · settled' : p.payment.state.replace('_', ' ')) : tx('release') ? (
                            <a href={tx('release').explorer_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">Paid on-chain <ExternalLink className="size-3.5" /></a>
                          ) : (
                            p.payment.state.replace('_', ' ')
                          )}
                        </dd>
                      </div>
                    </dl>
                    <PlainSummary p={p} preset={preset} />
                    <OnChain p={p} />
                    {p.status === 'completed' && (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand-50 p-3">
                        <span className="text-sm font-medium text-brand-900">Connect your own agent and let it buy like this.</span>
                        <Link href="/setup" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-700 px-3 text-sm font-semibold text-white hover:bg-brand-800">Connect Your Agent <ArrowRight className="size-4" /></Link>
                      </div>
                    )}
                  </Card>
                )}
              </div>
              {finished && (
                <Card>
                  <div className="px-5 pt-2"><Tabs value={tab} onChange={setTab} tabs={[{ id: 'decision', label: 'Decision' }, { id: 'risk', label: 'Risk & policy' }, { id: 'providers', label: 'Providers', count: p.candidates?.length }, { id: 'result', label: 'Result' }, { id: 'log', label: 'Execution log' }]} /></div>
                  <div className="p-5">
                    {tab === 'decision' && <DecisionPanel p={p} />}
                    {tab === 'risk' && <RiskPanel p={p} />}
                    {tab === 'providers' && <ProvidersPanel p={p} />}
                    {tab === 'result' && <ResultPanel p={p} />}
                    {tab === 'log' && <LogPanel p={p} />}
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
