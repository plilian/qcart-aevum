import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Boxes, Check, Clock, Coins, Link2, Lock, RefreshCcw, ShieldCheck, Code2, Layers } from 'lucide-react';
import { serverApi } from '@/lib/server';
import { ServiceIcon } from '@/components/service-icon';
import { TestService } from '@/components/test-service';
import { Code } from '@/components/ui';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const s = await serverApi<any>(`/v1/marketplace/services/${id}`);
  if (!s) return { title: 'Service not found' };
  return { title: `${s.name} — ${s.price} tUSD8 per request`, description: s.description, alternates: { canonical: `/marketplace/${s.slug}` } };
}

export default async function ServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await serverApi<any>(`/v1/marketplace/services/${id}`);
  if (!s) notFound();
  const m = s.metrics;
  const curl = `curl -X POST $QCART_URL/v1/purchases \\
  -H "Authorization: Bearer $QCART_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({ capability: s.capabilities[0], input: s.example_input, max_budget: (Number(s.price) * 2).toFixed(2), service_id: s.slug, idempotency_key: 'order-123' })}'`;
  return (
    <div className="mx-auto max-w-7xl px-5 py-10">
      <Link href="/marketplace" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" /> Back to Marketplace</Link>
      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0">
          <div className="flex items-start gap-4">
            <ServiceIcon category={s.category} size="lg" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-3xl font-bold tracking-tight">{s.name}</h1>
                {s.provider.is_demo && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Demo provider</span>}
              </div>
              <p className="mt-1 text-muted">{s.description}</p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white p-3">
            <div className="flex items-center gap-2 px-2"><Coins className="size-5 text-brand-700" /><span className="text-2xl font-bold text-brand-800">{s.price} tUSD8</span><span className="text-sm text-muted">/ request</span></div>
            <span className="h-6 w-px bg-line" />
            <span className="flex items-center gap-1.5 px-2 text-sm"><Boxes className="size-4 text-violet-600" />Aevum Testnet</span>
            <div className="ml-auto"><TestService serviceSlug={s.slug} /></div>
          </div>

          <section className="mt-8">
            <h2 className="text-lg font-semibold">Capabilities</h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {s.capabilities.map((c: string) => <li key={c} className="flex items-center gap-2 text-sm"><Check className="size-4 text-brand-600" /><code className="rounded bg-slate-100 px-1.5 py-0.5 text-[13px]">{c}</code></li>)}
              <li className="flex items-center gap-2 text-sm"><Check className="size-4 text-brand-600" />Structured JSON output, schema-validated</li>
              <li className="flex items-center gap-2 text-sm"><Check className="size-4 text-brand-600" />Payment protocol: {s.payment_protocol}</li>
            </ul>
          </section>

          <section className="mt-8 grid gap-4 md:grid-cols-2">
            <div><h3 className="mb-2 text-sm font-semibold">Input (request)</h3><Code title="example input">{JSON.stringify(s.example_input, null, 2)}</Code></div>
            <div><h3 className="mb-2 text-sm font-semibold">Output (response)</h3><Code title={s.last_test?.sample ? 'sample from the last adapter test' : 'output schema'}>{JSON.stringify(s.last_test?.sample ?? s.output_schema, null, 2)}</Code></div>
          </section>

          <section className="mt-8">
            <h2 className="text-lg font-semibold">Buy it from your agent</h2>
            <p className="mt-1 text-sm text-muted">Agents normally let QCart choose among compatible providers. Pinning <code>service_id</code> restricts the choice to this service; every policy and risk check still applies.</p>
            <div className="mt-3"><Code title="curl">{curl}</Code></div>
          </section>

          <section className="mt-8">
            <h2 className="text-lg font-semibold">Input and output schemas</h2>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <Code title="input_schema (JSON Schema)">{JSON.stringify(s.input_schema, null, 2)}</Code>
              <Code title="output_schema (JSON Schema)">{JSON.stringify(s.output_schema, null, 2)}</Code>
            </div>
          </section>
        </div>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-line bg-white p-5">
            {[
              [Layers, 'Category', s.category_label],
              [Coins, 'Payment', 'tUSD8 · QDay Aevum Testnet'],
              [Link2, 'Adapter endpoint', s.adapter_endpoint],
              [Code2, 'Usage', 'HTTP API (JSON) · REST or MCP via QCart'],
              [Clock, 'Timeout / freshness', `${s.timeout_ms} ms · ${s.freshness_seconds ? `${s.freshness_seconds}s` : 'n/a'}`],
              [RefreshCcw, 'Retries & refunds', `${s.retry_policy?.max_redeliveries ?? 0} free redeliveries. ${s.refund_policy}`],
              [Lock, 'Data handling', s.data_policy.summary],
            ].map(([Icon, k, v]: any) => (
              <div key={k} className="flex gap-3 border-b border-line py-3 first:pt-0 last:border-0 last:pb-0">
                <Icon className="mt-0.5 size-4 shrink-0 text-muted" />
                <div className="min-w-0"><div className="text-xs text-muted">{k}</div><div className="break-words text-sm font-medium">{v}</div></div>
              </div>
            ))}
          </div>
          <div className="rounded-2xl border border-line bg-white p-5">
            <h3 className="font-semibold">About this provider</h3>
            <p className="mt-1 text-sm text-muted">{s.provider.description ?? s.provider.name}</p>
            {s.provider.is_demo && <p className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">A demonstration provider operated by the QCart project for the hackathon. Not a production service. Market data comes from labelled fixtures unless live mode is enabled.</p>}
            <div className="mt-3 space-y-1.5 text-sm">
              <div className="flex items-center gap-1.5">{s.provider.identity_status === 'verified' ? <ShieldCheck className="size-4 text-brand-600" /> : <Lock className="size-4 text-amber-600" />}{s.provider.identity_status === 'verified' ? 'Payout address verified by signature' : 'Identity not verified'}</div>
              <div className="flex items-center gap-1.5"><Check className={`size-4 ${s.provider.payout_registered ? 'text-brand-600' : 'text-slate-300'}`} />{s.provider.payout_registered ? 'Payout registered in the settlement contract' : 'Payout not registered on-chain'}</div>
              <div className="break-all font-mono text-xs text-muted">{s.provider.payout_address}</div>
            </div>
          </div>
          <div className="rounded-2xl border border-line bg-white p-5">
            <h3 className="font-semibold">Measured performance</h3>
            {m.insufficient_history ? (
              <p className="mt-1 text-sm text-muted">Insufficient history: {m.total_requests} paid deliveries recorded so far. Ranking treats its reliability as unknown.</p>
            ) : (
              <dl className="mt-2 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-muted">Success rate</dt><dd className="font-semibold">{Math.round(m.success_rate * 100)}%</dd></div>
                <div><dt className="text-xs text-muted">Avg latency</dt><dd className="font-semibold">{m.avg_latency_ms ?? '—'} ms</dd></div>
                <div><dt className="text-xs text-muted">Paid requests</dt><dd className="font-semibold">{m.total_requests}</dd></div>
                <div><dt className="text-xs text-muted">Refunds</dt><dd className="font-semibold">{m.refunds}</dd></div>
              </dl>
            )}
            <p className="mt-2 text-xs text-muted">Only paid Aevum Testnet deliveries count. Nothing here is estimated.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
