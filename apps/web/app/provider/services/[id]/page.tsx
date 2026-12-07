'use client';
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { ExternalLink, Play } from 'lucide-react';
import { api, ago, fmtDate } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { useSession } from '@/components/session';
import { Alert, Badge, Button, Card, CardHeader, Json, KV, ModeBadge, StatusBadge } from '@/components/ui';

export default function ProviderService({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { network } = useSession();
  const [d, setD] = useState<any>(null);
  const [test, setTest] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api(`/v1/provider/services/${id}`).then(setD).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
  }, [id]);
  if (err) return <Alert tone="error">{err}</Alert>;
  if (!d) return null;
  const s = d.service;
  const m = d.metrics;
  return (
    <>
      <PageTitle title={s.name} description={<span className="flex items-center gap-2"><StatusBadge status={s.status} /><span>{s.price} tUSD8 / request</span><Link href={`/marketplace/${s.slug}`} className="text-brand-700 hover:underline">public page</Link></span>} action={<Button variant="secondary" size="sm" loading={busy} onClick={async () => { setBusy(true); try { setTest(await api(`/v1/provider/services/${id}/test`, { body: {} })); await load(); } finally { setBusy(false); } }}><Play className="size-4" />Run adapter test</Button>} />
      {test && <div className="mb-6"><Alert tone={test.ok ? 'success' : 'error'} title={test.ok ? `Adapter test passed in ${test.latency_ms} ms` : `Adapter test failed at ${test.stage}`}>{test.ok ? 'Upstream reachable, response matches the output schema.' : test.errors?.join('; ')}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Revenue & performance" description="Measured from paid Aevum Testnet deliveries" />
          <div className="px-5 py-2"><KV items={[['Confirmed earnings', `${m.confirmed_earnings} tUSD8`], ['Paid requests', m.total_requests], ['Success rate', m.success_rate === null ? '—' : `${Math.round(m.success_rate * 100)}%`], ['Average latency', m.avg_latency_ms ? `${m.avg_latency_ms} ms` : '—'], ['Validation pass rate', m.validation_rate === null ? '—' : `${Math.round(m.validation_rate * 100)}%`], ['Free redeliveries', m.redeliveries], ['Refunds', m.refunds], ['Security incidents', m.security_events]]} /></div>
        </Card>
        <Card>
          <CardHeader title="Integration status" />
          <div className="px-5 py-2"><KV items={[
            ['Upstream endpoint', <span key="u" className="font-mono text-xs">{s.private.endpoint_url}</span>],
            ['Method / auth', `${s.private.http_method} · ${s.private.auth_type}${s.private.has_upstream_secret ? ' (credential stored encrypted)' : ''}`],
            ['Adapter endpoint', <span key="a" className="font-mono text-xs">{s.adapter_endpoint}</span>],
            ['Payout address', <span key="p" className="font-mono text-xs">{d.provider.payout_address}</span>],
            ['Payout verified', d.provider.identity_status === 'verified' ? <Badge key="v" tone="green">verified by signature</Badge> : <Badge key="v" tone="amber">not verified</Badge>],
            ['Registered on-chain', d.provider.payout_registered ? (d.provider.payout_registration_tx && network?.explorerUrl ? <a key="r" href={`${network.explorerUrl}/tx/${d.provider.payout_registration_tx}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700">yes <ExternalLink className="size-3" /></a> : 'yes') : 'no'],
            ['Last adapter test', s.private.last_test ? `${s.private.last_test.ok ? 'passed' : 'failed'} · ${fmtDate(s.private.last_test.tested_at)}` : 'never'],
          ]} /></div>
        </Card>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Delivery history & error log" />
          <ul className="max-h-96 divide-y divide-line overflow-y-auto">{d.deliveries.map((x: any) => (
            <li key={x.id} className="px-5 py-2.5 text-sm"><div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2"><Badge tone={x.status === 'delivered' ? 'green' : x.status === 'test' ? 'blue' : 'red'}>{x.status}</Badge>{x.http_status && <span className="text-xs text-muted">HTTP {x.http_status}</span>}{x.latency_ms && <span className="text-xs text-muted">{x.latency_ms} ms</span>}</span><span className="text-xs text-muted">{ago(x.created_at)}</span></div>{x.error && <p className="mt-1 break-words font-mono text-xs text-red-700">{x.error}</p>}</li>
          ))}</ul>
        </Card>
        <Card>
          <CardHeader title="Recent purchases of this service" />
          <ul className="divide-y divide-line">{d.purchases.map((p: any) => <li key={p.id} className="flex items-center justify-between px-5 py-2.5 text-sm"><span>{p.agent_name} <span className="text-muted">· {ago(p.created_at)}</span></span><span className="flex items-center gap-2"><ModeBadge mode={p.mode} /><StatusBadge status={p.payment_state} /></span></li>)}</ul>
        </Card>
      </div>
      <div className="mt-6 grid gap-6 md:grid-cols-2"><Json title="Parameter mapping (service input → your API)" value={s.private.param_map} /><Json title="Response mapping (JSON pointers)" value={s.private.response_map ?? 'passthrough'} /></div>
    </>
  );
}
