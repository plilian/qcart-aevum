'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Menu, PlayCircle, X } from 'lucide-react';
import { Logo, NetworkPill } from './brand';
import { cx } from './ui';

const NAV = [
  { href: '/marketplace', label: 'Marketplace' },
  { href: '/providers', label: 'For Providers' },
  { href: '/developers', label: 'Developers' },
  { href: '/docs', label: 'Docs' },
];

export function SiteHeader() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-5">
        <Logo />
        <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={cx('rounded-lg px-3 py-2 text-sm font-medium transition', path?.startsWith(n.href) ? 'bg-brand-50 text-brand-800' : 'text-slate-700 hover:text-ink')}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="hidden items-center gap-3 md:flex">
          <span className="hidden xl:inline-flex"><NetworkPill /></span>
          <Link href="/app" className="text-sm font-medium text-slate-700 hover:text-ink">Dashboard</Link>
          <Link href="/playground" className={cx('inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-semibold transition', path?.startsWith('/playground') ? 'border-brand-300 bg-brand-50 text-brand-800' : 'border-line bg-white text-ink hover:border-brand-300')}>
            <PlayCircle className="size-4 text-brand-700" />Try demo
          </Link>
          <Link href="/setup" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
            Get Started <ArrowRight className="size-4" />
          </Link>
        </div>
        <button className="md:hidden" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}>
          {open ? <X /> : <Menu />}
        </button>
      </div>
      {open && (
        <div className="border-t border-line bg-white px-5 py-3 md:hidden">
          {[{ href: '/playground', label: 'Try demo' }, ...NAV, { href: '/app', label: 'Dashboard' }, { href: '/setup', label: 'Get Started' }].map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className="block rounded-lg px-2 py-2.5 text-sm font-medium">
              {n.label}
            </Link>
          ))}
          <div className="pt-2"><NetworkPill /></div>
        </div>
      )}
    </header>
  );
}
