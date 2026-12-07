'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Activity, Bot, LayoutDashboard, LogOut, Menu, Receipt, Settings, ShieldCheck, Store, Layers, PlusCircle, Rocket, X, ArrowLeftRight } from 'lucide-react';
import { Logo, NetworkPill } from './brand';
import { SessionProvider, SignIn, useSession } from './session';
import { Badge, cx } from './ui';

const BUYER = [
  { href: '/app', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/app/agents', label: 'My Agents', icon: Bot },
  { href: '/app/purchases', label: 'Purchases', icon: Receipt },
  { href: '/app/policies', label: 'Spending Policies', icon: ShieldCheck },
  { href: '/app/activity', label: 'Activity', icon: Activity },
  { href: '/app/settings', label: 'Settings', icon: Settings },
];
const PROVIDER = [
  { href: '/provider', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/provider/services', label: 'My Services', icon: Layers },
  { href: '/provider/setup', label: 'List a Service', icon: PlusCircle },
  { href: '/marketplace', label: 'Marketplace', icon: Store },
];

export function AppShell({ children, area }: { children: ReactNode; area: 'buyer' | 'provider' }) {
  return (
    <SessionProvider>
      <Shell area={area}>{children}</Shell>
    </SessionProvider>
  );
}

function Shell({ children, area }: { children: ReactNode; area: 'buyer' | 'provider' }) {
  const path = usePathname();
  const { owner, loading, signOut, network } = useSession();
  const [open, setOpen] = useState(false);
  const nav = area === 'buyer' ? BUYER : PROVIDER;
  const sidebar = (
    <nav className="flex h-full flex-col gap-1 p-4" aria-label="Application">
      <div className="mb-4 px-2"><Logo /></div>
      <div className="mb-3 flex gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
        <Link href="/app" className={cx('flex-1 rounded-lg px-2 py-1.5 text-center', area === 'buyer' ? 'bg-white shadow-sm' : 'text-muted')}>Agents</Link>
        <Link href="/provider" className={cx('flex-1 rounded-lg px-2 py-1.5 text-center', area === 'provider' ? 'bg-white shadow-sm' : 'text-muted')}>Provider</Link>
      </div>
      {nav.map((n) => {
        const active = n.exact ? path === n.href : path?.startsWith(n.href);
        return (
          <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className={cx('flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition', active ? 'bg-brand-50 text-brand-800' : 'text-slate-600 hover:bg-black/[0.03] hover:text-ink')}>
            <n.icon className="size-4" />
            {n.label}
          </Link>
        );
      })}
      <div className="mt-auto space-y-2 border-t border-line pt-4">
        {area === 'buyer' && <Link href="/setup" className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"><Rocket className="size-4" />Connect an agent</Link>}
        <Link href="/playground" className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-slate-600 hover:bg-black/[0.03]"><ArrowLeftRight className="size-4" />Interactive demo</Link>
      </div>
    </nav>
  );
  return (
    <div className="flex min-h-screen bg-canvas">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-line bg-white lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/30 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-64 bg-white" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-white/85 px-5 backdrop-blur">
          <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="size-5" /></button>
          <div className="flex items-center gap-2">
            <NetworkPill label={network ? (network.chainId === 44005 ? 'Aevum Testnet' : `Local chain ${network.chainId}`) : 'Aevum Testnet'} />
            {network && !network.live && <Badge tone="violet">Simulation server</Badge>}
          </div>
          {owner && (
            <div className="flex items-center gap-3 text-sm">
              {owner.is_demo && <Badge tone="amber">Demo workspace</Badge>}
              <span className="hidden font-mono text-xs text-muted sm:inline">{owner.wallet_address.slice(0, 6)}…{owner.wallet_address.slice(-4)}</span>
              <button onClick={signOut} className="inline-flex items-center gap-1 text-muted hover:text-ink" aria-label="Sign out"><LogOut className="size-4" /></button>
            </div>
          )}
        </header>
        <main className="mx-auto max-w-6xl px-5 py-8">
          {loading ? <div className="h-40" /> : owner ? children : <div className="py-10"><SignIn /></div>}
        </main>
      </div>
      {open && <button className="fixed right-4 top-4 z-[60] lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X /></button>}
    </div>
  );
}

export function PageTitle({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}
