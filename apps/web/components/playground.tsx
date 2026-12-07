'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Bitcoin, Boxes, FlaskConical, Play, Wallet, Zap } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, Badge, Button, Card, CardHeader, Label, Select, Tabs, cx } from './ui';
import { DecisionPanel, ProvidersPanel, ResultPanel, RiskPanel, StepTracker, LogPanel, usePurchase, TERMINAL } from './execution';

const SCENARIO_LABELS: Record<string, string> = {
  normal: 'Normal run',
  provider_down: 'Provider unavailable before payment',
  timeout_after_payment: 'Timeout after payment (recovery)',
  invalid_output: 'Invalid output (correction)',
  malicious_output: 'Malicious provider instructions',
  budget_violation: 'Budget violation',
};

export function Playground() {
  const [presets, setPresets] = useState<any[]>([]);
  const [preset, setPreset] = useState('btc_report');
  const [budget, setBudget] = useState('1.00');
  const [opt, setOpt] = useState('best_value');
  const [scenario, setScenario] = useState('normal');
  const [mode, setMode] = useState<'sim' | 'live'>('sim');
  const [runId, setRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState('decision');
  const { data: p } = usePurchase(runId ? `/v1/playground/runs/${runId}` : null, 500);

  useEffect(() => {
    api('/v1/playground/presets').then((r) => setPresets(r.presets)).catch(() => setErr('The QCart API is not reachable. Start the server and reload.'));
  }, []);
  useEffect(() => {
    if (p && TERMINAL.includes(p.status)) api('/v1/analytics', { body: { name: 'demo_completed', props: { status: p.status } } }).catch(() => {});
  }, [p?.status]);

  const run = async () => {
    setErr(null);
    setBusy(true);
    setRunId(null);
    try {
      const r = await api('/v1/playground/run', { body: { preset, max_budget: budget, optimization: opt, scenario } });
      setRunId(r.purchase_id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const done = p && TERMINAL.includes(p.status);
  const cur = presets.find((x) => x.id === preset);

  return (
    <div className="mt-8 space-y-6">
      <div className="inline-flex rounded-xl border border-line bg-white p-1">
        <button onClick={() => setMode('sim')} className={cx('flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium', mode === 'sim' ? 'bg-violet-50 text-violet-800' : 'text-muted')}><FlaskConical className="size-4" />Simulation (no wallet)</button>
        <button onClick={() => setMode('live')} className={cx('flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium', mode === 'live' ? 'bg-brand-50 text-brand-800' : 'text-muted')}><Boxes className="size-4" />Real Aevum Testnet</button>
      </div>

      {mode === 'live' ? (
        <Card className="p-6">
          <h2 className="text-lg font-semibold">Real testnet mode</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">Real settlement moves tUSD8 on QDay Aevum Testnet, so it runs from an authorized agent with an on-chain spending mandate. Use your own wallet, or open the demo workspace, whose agent already holds a funded testnet mandate.</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link href="/setup" className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800"><Wallet className="size-4" />Connect your agent</Link>
            <Link href="/app/agents" className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-white px-4 text-sm font-semibold hover:border-brand-300">Open dashboard <ArrowRight className="size-4" /></Link>
          </div>
        </Card>
      ) : (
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
              <Button className="w-full" size="lg" onClick={run} loading={busy || Boolean(p && !done)}><Play className="size-4" />Run demo</Button>
              <p className="text-xs text-muted">Shared demo providers: running a failure scenario affects the next request to that provider.</p>
            </div>
          </Card>

          <div className="space-y-6">
            {err && <Alert tone="error">{err}</Alert>}
            {!p ? (
              <Card className="flex min-h-[320px] flex-col items-center justify-center p-8 text-center">
                <Zap className="size-8 text-brand-600" />
                <h3 className="mt-3 font-semibold">Discover → Evaluate → Select → Pay → Deliver</h3>
                <p className="mt-1 max-w-md text-sm text-muted">Pick a task and press Run demo. You will see which providers were considered, why one was chosen, why others were rejected, and what was delivered.</p>
              </Card>
            ) : (
              <>
                <div className="grid gap-6 md:grid-cols-[280px_1fr]">
                  <Card className="p-3"><StepTracker p={p} /></Card>
                  <Card className="p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2"><Badge tone="violet">Simulated payment</Badge><Badge tone={p.status === 'completed' ? 'green' : ['blocked', 'failed'].includes(p.status) ? 'red' : 'blue'}>{p.status.replace(/_/g, ' ')}</Badge></div>
                      <span className="text-xs text-muted">{p.reference}</span>
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                      <div><dt className="text-xs text-muted">Selected provider</dt><dd className="font-semibold">{p.selected_provider?.provider_name ?? '—'}</dd></div>
                      <div><dt className="text-xs text-muted">Price</dt><dd className="font-semibold">{p.selected_provider ? `${p.selected_provider.price} tUSD8` : '—'}</dd></div>
                      <div><dt className="text-xs text-muted">Budget used</dt><dd className="font-semibold">{p.amount_spent} / {p.request.max_budget}</dd></div>
                      <div><dt className="text-xs text-muted">Payment</dt><dd className="font-semibold">{p.payment.state === 'released' ? 'Simulated · settled' : p.payment.state.replace('_', ' ')}</dd></div>
                    </dl>
                    {p.status === 'blocked' && <div className="mt-4"><Alert tone="warn" title="Stopped before any payment">{p.error?.message}</Alert></div>}
                    {p.status === 'failed' && <div className="mt-4"><Alert tone="error" title="Purchase failed safely">{p.error?.message}</Alert></div>}
                    {done && p.status === 'completed' && (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand-50 p-3">
                        <span className="text-sm font-medium text-brand-900">Your agent can do this on Aevum Testnet with real tUSD8.</span>
                        <Link href="/setup" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-700 px-3 text-sm font-semibold text-white">Connect Your Agent <ArrowRight className="size-4" /></Link>
                      </div>
                    )}
                  </Card>
                </div>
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
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
