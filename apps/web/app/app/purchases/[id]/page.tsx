'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { ArrowLeft, Check, X } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, Button, Card, Json, KV, Tabs } from '@/components/ui';
import { DecisionPanel, LogPanel, ProvidersPanel, PurchaseHeader, ReceiptCard, ResultPanel, RiskPanel, StepTracker, TransactionsPanel, usePurchase } from '@/components/execution';

export default function LiveExecution({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: p, error, refresh } = usePurchase(`/v1/owner/purchases/${id}`, 800);
  const [tab, setTab] = useState('overview');
  const [busy, setBusy] = useState(false);
  if (error) return <Alert tone="error">{error}</Alert>;
  if (!p) return null;
  const decide = async (approve: boolean) => {
    setBusy(true);
    try {
      await api(`/v1/owner/purchases/${id}/approve`, { body: { approve } });
      await refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Link href="/app/purchases" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Purchases</Link>
      <div className="mb-6 mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Purchase {p.reference}</h1>
          <p className="mt-1 text-sm text-muted">{p.agent?.name} requested <code className="rounded bg-slate-100 px-1">{p.intent?.capability ?? p.request.capability}</code> {p.request.input ? <code className="rounded bg-slate-100 px-1 text-xs">{JSON.stringify(p.request.input).slice(0, 80)}</code> : null} · budget {p.request.max_budget} tUSD8 · {p.request.optimization.replace('_', ' ')}</p>
        </div>
        <PurchaseHeader p={p} />
      </div>
      {p.status === 'awaiting_authorization' && (
        <div className="mb-6"><Alert tone="warn" title="Your approval is required">This purchase is above the review threshold in the agent’s policy. Review the decision and risk below.<div className="mt-3 flex gap-2"><Button size="sm" onClick={() => decide(true)} loading={busy}><Check className="size-4" />Approve and pay</Button><Button size="sm" variant="secondary" onClick={() => decide(false)}><X className="size-4" />Decline</Button></div></Alert></div>
      )}
      {p.status === 'blocked' && <div className="mb-6"><Alert tone="warn" title="Blocked — no payment was made">{p.error?.message}</Alert></div>}
      {p.status === 'failed' && <div className="mb-6"><Alert tone="error" title="Failed safely">{p.error?.message}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <div className="space-y-4">
          <Card className="p-3"><StepTracker p={p} /></Card>
          <Card className="p-4">
            <KV items={[['Selected', p.selected_provider?.provider_name ?? '—'], ['Price', p.selected_provider ? `${p.selected_provider.price} tUSD8` : '—'], ['Spent', `${p.amount_spent} tUSD8`], ['Budget left', `${p.remaining_budget} tUSD8`], ['Payment', p.payment.state.replace('_', ' ')], ['Delivery', p.delivery_state], ['Validation', p.validation_state]]} />
          </Card>
        </div>
        <Card>
          <div className="px-5 pt-2">
            <Tabs value={tab} onChange={setTab} tabs={[{ id: 'overview', label: 'Overview' }, { id: 'decision', label: 'Decision & risk' }, { id: 'providers', label: 'Providers', count: p.candidates.length }, { id: 'result', label: 'Result' }, { id: 'tx', label: 'Transactions', count: p.payment.transactions.length }, { id: 'logs', label: 'Execution log' }]} />
          </div>
          <div className="p-5">
            {tab === 'overview' && (
              <div className="space-y-5">
                {p.decision?.reasons && <ul className="space-y-1 text-sm">{p.decision.reasons.map((r: string) => <li key={r}>• {r}</li>)}</ul>}
                {p.receipt && <ReceiptCard r={p.receipt} link />}
                {!p.receipt && <LogPanel p={p} />}
              </div>
            )}
            {tab === 'decision' && <div className="space-y-8"><DecisionPanel p={p} /><div className="border-t border-line pt-6"><RiskPanel p={p} /></div></div>}
            {tab === 'providers' && <ProvidersPanel p={p} />}
            {tab === 'result' && <ResultPanel p={p} />}
            {tab === 'tx' && <TransactionsPanel p={p} />}
            {tab === 'logs' && <div className="space-y-5"><LogPanel p={p} /><Json value={{ request: p.request, intent: p.intent, error: p.error }} title="Request & intent" /></div>}
          </div>
        </Card>
      </div>
    </>
  );
}
