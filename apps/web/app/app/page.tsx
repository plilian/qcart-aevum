'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Bot, Check, Circle, Coins, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { api, ago } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { Alert, Card, CardHeader, Empty, ModeBadge, Progress, Stat, StatusBadge } from '@/components/ui';

export default function Overview() {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api('/v1/owner/overview').then(setD).catch((e) => setErr(e.message));
  }, []);
  if (err) return <Alert tone="error">{err}</Alert>;
  if (!d) return null;
  const o = d.onboarding;
  const steps = [
    { done: o.agent_connected, t: 'Connect an agent', href: '/setup' },
    { done: o.connection_tested, t: 'Test the connection', href: '/setup' },
    { done: o.spending_authorized, t: 'Authorize spending on-chain', href: '/setup' },
    { done: o.first_live_purchase, t: 'First paid purchase on Aevum', href: '/setup' },
  ];
  const isNew = !o.first_live_purchase;
  return (
    <>
      <PageTitle title="Overview" description="Your autonomous purchasing at a glance. All amounts in tUSD8 on Aevum Testnet." action={<Link href="/setup" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 text-sm font-semibold text-white">Connect agent</Link>} />
      {isNew && (
        <Card className="mb-6">
          <CardHeader title="Get your first agent purchase done" description="Activation = a delivered, paid service bought by your authorized agent." />
          <ol className="grid gap-2 p-5 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((s) => (
              <li key={s.t}>
                <Link href={s.href} className="flex items-center gap-2 rounded-xl border border-line p-3 text-sm font-medium hover:border-brand-300">
                  {s.done ? <CheckCircle2 className="size-5 text-brand-500" /> : <Circle className="size-5 text-slate-300" />}{s.t}
                </Link>
              </li>
            ))}
          </ol>
        </Card>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Active agents" value={d.active_agents} sub={`${d.total_agents} total`} icon={<Bot className="size-4" />} />
        <Stat label="Total spent" value={<>{d.total_spent} <span className="text-base font-medium text-muted">tUSD8</span></>} sub={Number(d.total_spent_simulated) > 0 ? `+ ${d.total_spent_simulated} simulated` : 'settled on Aevum Testnet'} icon={<Coins className="size-4" />} />
        <Stat label="Successful purchases" value={d.successful_purchases} sub={`${d.successful_live_purchases} on-chain`} icon={<Check className="size-4" />} />
        <Stat label="Blocked risky actions" value={d.blocked_risky_actions} sub={`${d.blocked_purchases} purchases stopped before payment`} icon={<ShieldAlert className="size-4" />} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <Card>
          <CardHeader title="Remaining authorized budgets" />
          <div className="space-y-4 p-5">
            {d.budgets.filter((b: any) => b.name !== 'Playground agent').length === 0 && <p className="text-sm text-muted">No agents yet.</p>}
            {d.budgets.filter((b: any) => b.name !== 'Playground agent').map((b: any) => (
              <div key={b.agent_id}>
                <div className="flex items-center justify-between text-sm"><Link href={`/app/agents/${b.agent_id}`} className="font-medium hover:underline">{b.name}</Link><span className="text-muted">{b.remaining} of {b.authorized} left</span></div>
                <div className="mt-1.5"><Progress value={Number(b.used)} max={Number(b.authorized)} tone={Number(b.remaining) / Number(b.authorized) < 0.2 ? 'amber' : 'green'} /></div>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Recent activity" action={<Link href="/app/purchases" className="text-sm font-semibold text-brand-700">View all</Link>} />
          {d.recent.length === 0 ? (
            <Empty title="No purchases yet" description="Run your agent, or try the interactive demo." action={<Link href="/playground" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700">Open demo <ArrowRight className="size-4" /></Link>} />
          ) : (
            <ul className="divide-y divide-line">
              {d.recent.map((r: any) => (
                <li key={r.id}>
                  <Link href={`/app/purchases/${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-canvas">
                    <div className="min-w-0"><div className="truncate font-medium">{r.agent_name} · {r.capability ?? 'purchase'}</div><div className="text-xs text-muted">{r.reference} · {r.service_name ?? 'no provider'} · {ago(r.created_at)}</div></div>
                    <div className="flex shrink-0 items-center gap-2"><span className="text-xs tabular-nums text-muted">{r.amount} tUSD8</span><ModeBadge mode={r.mode} /><StatusBadge status={r.status} /></div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
