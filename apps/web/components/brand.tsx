import Link from 'next/link';
import { Boxes } from 'lucide-react';

export function Logo({ className = '' }: { className?: string }) {
  return (
    <Link href="/" className={`flex items-center gap-2 font-semibold tracking-tight ${className}`} aria-label="QCart home">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <defs>
          <linearGradient id="qcg" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#3fbd77" />
            <stop offset="1" stopColor="#0f6b3e" />
          </linearGradient>
        </defs>
        <path d="M2.6 4.6h3.9l1.9 4.4" fill="none" stroke="url(#qcg)" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="8.4" y="8.6" width="17" height="13.8" rx="6.9" fill="none" stroke="url(#qcg)" strokeWidth="4" />
        <path d="M20.3 17.6 28.4 25.4" stroke="url(#qcg)" strokeWidth="4" strokeLinecap="round" />
        <circle cx="12.6" cy="28.6" r="2.35" fill="#0f6b3e" />
        <circle cx="21" cy="28.6" r="2.35" fill="#0f6b3e" />
      </svg>
      <span className="text-[19px]"><span className="text-brand-700">Q</span>Cart</span>
    </Link>
  );
}

export function NetworkPill({ label = 'Aevum Testnet' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700">
      <Boxes className="size-3.5" />
      {label}
    </span>
  );
}
