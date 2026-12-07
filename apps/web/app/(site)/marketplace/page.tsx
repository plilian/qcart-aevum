import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { serverApi } from '@/lib/server';
import { MarketplaceBrowser } from '@/components/marketplace-browser';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Marketplace — agent-ready services priced in tUSD8',
  description: 'Browse AI-agent-ready services (market data, blockchain analytics, AI inference, document processing) that agents can buy autonomously with tUSD8 on QDay Aevum Testnet.',
  alternates: { canonical: '/marketplace' },
};

export default async function MarketplacePage() {
  const data = await serverApi<any>('/v1/marketplace/services');
  return (
    <div className="mx-auto max-w-7xl px-5 py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-brand-700">Marketplace</p>
          <h1 className="mt-1 text-4xl font-bold tracking-tight">Agent-ready services</h1>
          <p className="mt-2 text-muted">Curated services AI agents can purchase with tUSD8 on Aevum. Agents discover them programmatically; browsing here is optional.</p>
        </div>
        <Link href="/provider/setup" className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-700 px-5 text-sm font-semibold text-white hover:bg-brand-800"><Plus className="size-4" /> List your service</Link>
      </div>
      <MarketplaceBrowser initial={data?.services ?? null} />
    </div>
  );
}
