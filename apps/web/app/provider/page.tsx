'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Coins, Layers, Plus, XCircle, CheckCircle2 } from 'lucide-react';
import { api, ago } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { Card, CardHeader, Empty, ModeBadge, Stat, StatusBadge } from '@/components/ui';

export default function ProviderOverview() {
  const [d, setD] = useState<any>(null);
  useEffect(() => {
    api('/v1/provider/overview').then(setD).catch(() => setD({ services: [], totals: {}, recent: [], providers: [] }));
  }, []);
  if (!d) return null;
  const cta = <Link href="/provider/setup" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 text-sm font-semibold text-white"><Plus className="size-4" />List a service</Link>;
  if (!d.services.length) return <><PageTitle title="Provider portal" />  <Card><Empty icon={<Layers />} title="Make your API purchasable by AI agents" description="Connect an existing HTTP API, set a price in tUSD8, verify your payout wallet, test and publish. No changes to your API." action={cta} /></Card></>;
  return (
    <>
      <PageTitle title="Provider portal" description="Your services, confirmed earnings and deliveries on Aevum Testnet." action={cta} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Registered services" value={d.totals.services} icon={<Layers className="size-4" />} />
        <Stat label="Confirmed earnings" value={<>{d.totals.confirmed_earnings} <span className="text-base font-medium text-muted">tUSD8</span></>} sub="released from escrow on-chain" icon={<Coins className="size-4" />} />
        <Stat label="Successful requests" value={d.totals.successful_requests} sub="paid deliveries" icon={<CheckCircle2 className="size-4" />} />
        <Stat label="Failed deliveries" value={d.totals.failed_deliveries} icon={<XCircle className="size-4" />} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader title="Services" action={<Link href="/provider/services" className="text-sm font-semibold text-brand-700">Manage</Link>} />
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted"><tr className="border-b border-line">{['Service', 'Price', 'Requests', 'Success', 'Status'].map((h) => <th key={h} className="px-5 py-2.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{d.services.map((s: any) => (
              <tr key={s.id} className="border-b border-line last:border-0"><td className="px-5 py-3"><Link href={`/provider/services/${s.id}`} className="font-medium hover:underline">{s.name}</Link><div className="text-xs text-muted">{s.provider.name}</div></td><td className="px-5 py-3 tabular-nums">{s.price}</td><td className="px-5 py-3 tabular-nums">{s.metrics.total_requests}</td><td className="px-5 py-3 tabular-nums">{s.metrics.success_rate === null ? '—' : `${Math.round(s.metrics.success_rate * 100)}%`}</td><td className="px-5 py-3"><StatusBadge status={s.status} /></td></tr>
            ))}</tbody>
          </table>
        </Card>
        <Card>
          <CardHeader title="Recent purchases" />
          {d.recent.length === 0 ? <Empty title="No purchases yet" /> : <ul className="divide-y divide-line">{d.recent.map((r: any) => <li key={r.id} className="flex items-center justify-between gap-2 px-5 py-3 text-sm"><span><span className="font-medium">{r.service_name}</span> <span className="text-muted">· {r.agent_name} · {ago(r.created_at)}</span></span><span className="flex items-center gap-2"><span className="tabular-nums">{r.amount}</span><ModeBadge mode={r.mode} /><StatusBadge status={r.payment_state} /></span></li>)}</ul>}
        </Card>
      </div>
    </>
  );
}
