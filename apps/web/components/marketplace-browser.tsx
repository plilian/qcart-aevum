'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ArrowRight, Boxes, Search, ShieldCheck, ShieldAlert } from 'lucide-react';
import { ServiceIcon } from './service-icon';
import { Badge, Empty, Select, cx } from './ui';

const GROUPS = [
  { id: 'all', label: 'All', cats: null },
  { id: 'data', label: 'Data & APIs', cats: ['market_data', 'data_api', 'web_extraction'] },
  { id: 'chain', label: 'Blockchain analytics', cats: ['blockchain_analytics'] },
  { id: 'ai', label: 'AI models', cats: ['ai_inference', 'image_processing', 'translation', 'agent_service'] },
  { id: 'docs', label: 'Research & documents', cats: ['research', 'document_processing'] },
];

export function MarketplaceBrowser({ initial }: { initial: any[] | null }) {
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('all');
  const [maxPrice, setMaxPrice] = useState('');
  const list = useMemo(() => {
    const g = GROUPS.find((x) => x.id === group)!;
    return (initial ?? []).filter((s) => {
      if (g.cats && !g.cats.includes(s.category)) return false;
      if (maxPrice && Number(s.price) > Number(maxPrice)) return false;
      const t = `${s.name} ${s.description} ${s.provider.name} ${s.capabilities.join(' ')}`.toLowerCase();
      return !q || t.includes(q.toLowerCase());
    });
  }, [initial, q, group, maxPrice]);

  if (initial === null) return <div className="mt-10 rounded-2xl border border-line bg-white"><Empty title="Marketplace unavailable" description="The QCart API is not reachable. Start the server and reload." /></div>;

  return (
    <>
      <div className="mt-8 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search services (e.g. market data, sentiment…)" aria-label="Search services" className="h-11 w-full rounded-xl border border-line bg-white pl-9 pr-3 text-sm outline-none focus:border-brand-400 focus:ring-4 focus:ring-brand-100" />
        </div>
        <div className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-white p-1" role="tablist" aria-label="Categories">
          {GROUPS.map((g) => (
            <button key={g.id} role="tab" aria-selected={group === g.id} onClick={() => setGroup(g.id)} className={cx('whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium', group === g.id ? 'bg-brand-50 text-brand-800' : 'text-slate-600 hover:text-ink')}>
              {g.label}
            </button>
          ))}
        </div>
        <Select value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} className="lg:w-44" aria-label="Maximum price">
          <option value="">Any price</option>
          <option value="0.10">≤ 0.10 tUSD8</option>
          <option value="0.25">≤ 0.25 tUSD8</option>
          <option value="0.50">≤ 0.50 tUSD8</option>
        </Select>
      </div>
      {list.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-line bg-white"><Empty icon={<Search />} title="No services match" description="Try another category or clear the search." /></div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {list.map((s) => (
            <article key={s.id} className="flex flex-col rounded-2xl border border-line bg-white p-5 transition hover:border-brand-300 hover:shadow-lg hover:shadow-brand-900/5">
              <div className="flex items-start justify-between gap-2">
                <ServiceIcon category={s.category} />
                <div className="flex flex-wrap justify-end gap-1">
                  {s.provider.is_demo && <Badge>Demo provider</Badge>}
                  {s.availability === 'offline' && <Badge tone="red">Offline</Badge>}
                </div>
              </div>
              <h2 className="mt-4 text-lg font-semibold">{s.name}</h2>
              <p className="text-xs text-muted">by {s.provider.name} · {s.category_label}</p>
              <p className="mt-2 line-clamp-3 flex-1 text-sm text-slate-600">{s.description}</p>
              <div className="mt-4 flex flex-wrap gap-1.5">
                {s.provider.identity_status === 'verified' ? <Badge tone="green"><ShieldCheck className="size-3" />Verified payee</Badge> : <Badge tone="amber"><ShieldAlert className="size-3" />Unverified</Badge>}
                {s.data_policy.retains_data ? <Badge tone="amber">Retains data</Badge> : <Badge tone="gray">No data retention</Badge>}
                <Badge tone="gray">{s.metrics.insufficient_history ? 'New: limited history' : `${Math.round((s.metrics.success_rate ?? 0) * 100)}% success · ${s.metrics.total_requests} paid`}</Badge>
              </div>
              <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
                <div>
                  <span className="text-lg font-bold">{s.price}</span> <span className="text-sm text-muted">tUSD8 / request</span>
                  <div className="mt-0.5 flex items-center gap-1 text-xs font-medium text-violet-700"><Boxes className="size-3" />Aevum Testnet</div>
                </div>
                <Link href={`/marketplace/${s.slug}`} className="inline-flex h-9 items-center gap-1 rounded-xl border border-brand-200 bg-brand-50 px-3 text-sm font-semibold text-brand-800 hover:bg-brand-100">View service <ArrowRight className="size-4" /></Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
