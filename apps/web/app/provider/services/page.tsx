'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Plus, Layers } from 'lucide-react';
import { api } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { Alert, Button, Card, Empty, Input, StatusBadge } from '@/components/ui';

export default function MyServices() {
  const [d, setD] = useState<any>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = () => api('/v1/provider/overview').then(setD).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
  }, []);
  const run = async (fn: () => Promise<any>) => {
    setErr(null);
    try {
      await fn();
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <>
      <PageTitle title="My Services" description="Edit pricing, pause or resume, and inspect performance." action={<Link href="/provider/setup" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 text-sm font-semibold text-white"><Plus className="size-4" />Add service</Link>} />
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}
      <Card>
        {d && d.services.length === 0 ? <Empty icon={<Layers />} title="No services yet" action={<Link href="/provider/setup" className="text-sm font-semibold text-brand-700">List your first service →</Link>} /> : (
          <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead className="text-xs text-muted"><tr className="border-b border-line">{['Service', 'Price (tUSD8)', 'Paid requests', 'Avg latency', 'Earnings', 'Status', ''].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
            <tbody>{(d?.services ?? []).map((s: any) => (
              <tr key={s.id} className="border-b border-line last:border-0">
                <td className="px-4 py-3"><Link href={`/provider/services/${s.id}`} className="font-medium hover:underline">{s.name}</Link><div className="text-xs text-muted">{s.capabilities.join(', ')}</div></td>
                <td className="px-4 py-3"><div className="flex items-center gap-1.5"><Input className="h-8 w-20" value={edit[s.id] ?? s.price} onChange={(e) => setEdit({ ...edit, [s.id]: e.target.value })} aria-label="Price" />{edit[s.id] && edit[s.id] !== s.price && <Button size="sm" variant="subtle" onClick={() => run(() => api(`/v1/provider/services/${s.id}`, { method: 'PATCH', body: { price: edit[s.id] } }))}>Save</Button>}</div></td>
                <td className="px-4 py-3 tabular-nums">{s.metrics.total_requests}</td>
                <td className="px-4 py-3 tabular-nums">{s.metrics.avg_latency_ms ?? '—'} ms</td>
                <td className="px-4 py-3 tabular-nums">{s.metrics.confirmed_earnings}</td>
                <td className="px-4 py-3"><StatusBadge status={s.status} /></td>
                <td className="px-4 py-3 text-right">{s.status === 'published' ? <Button size="sm" variant="ghost" onClick={() => run(() => api(`/v1/provider/services/${s.id}/status`, { body: { status: 'paused' } }))}>Pause</Button> : <Button size="sm" variant="ghost" onClick={() => run(() => api(`/v1/provider/services/${s.id}/status`, { body: { status: 'published' } }))}>Publish</Button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
