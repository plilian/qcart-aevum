'use client';
import { clsx } from 'clsx';
import Link from 'next/link';
import { useState, type ReactNode, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Check, Copy, Loader2, AlertTriangle, Info, CheckCircle2, XCircle, ExternalLink } from 'lucide-react';

export const cx = clsx;

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
const btn: Record<BtnVariant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 shadow-sm shadow-brand-900/10',
  secondary: 'bg-white text-ink border border-line hover:border-brand-300 hover:bg-brand-50/40',
  ghost: 'text-ink hover:bg-black/[0.04]',
  danger: 'bg-white text-red-700 border border-red-200 hover:bg-red-50',
  subtle: 'bg-brand-50 text-brand-800 hover:bg-brand-100',
};
const sizes = { sm: 'h-8 px-3 text-[13px] gap-1.5', md: 'h-10 px-4 text-sm gap-2', lg: 'h-12 px-6 text-[15px] gap-2' };

export function Button({ variant = 'primary', size = 'md', loading, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: keyof typeof sizes; loading?: boolean }) {
  return (
    <button {...p} disabled={p.disabled || loading} className={cx('inline-flex items-center justify-center rounded-xl font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed', btn[variant], sizes[size], className)}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function ButtonLink({ href, variant = 'primary', size = 'md', className, children, external }: { href: string; variant?: BtnVariant; size?: keyof typeof sizes; className?: string; children: ReactNode; external?: boolean }) {
  const cls = cx('inline-flex items-center justify-center rounded-xl font-semibold transition-colors', btn[variant], sizes[size], className);
  if (external) return <a href={href} target="_blank" rel="noreferrer" className={cls}>{children}</a>;
  return <Link href={href} className={cls}>{children}</Link>;
}

export function Card({ className, children, as: As = 'div' }: { className?: string; children: ReactNode; as?: any }) {
  return <As className={cx('rounded-2xl border border-line bg-white', className)}>{children}</As>;
}

export function CardHeader({ title, description, action, icon }: { title: ReactNode; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
      <div className="flex items-start gap-3">
        {icon && <div className="mt-0.5 text-brand-700">{icon}</div>}
        <div>
          <h3 className="text-[15px] font-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

type Tone = 'green' | 'gray' | 'amber' | 'red' | 'blue' | 'violet';
const tones: Record<Tone, string> = {
  green: 'bg-brand-50 text-brand-800 ring-brand-200',
  gray: 'bg-slate-50 text-slate-700 ring-slate-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
};
export function Badge({ tone = 'gray', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone], className)}>{children}</span>;
}

const STATUS: Record<string, { tone: Tone; label: string }> = {
  completed: { tone: 'green', label: 'Completed' },
  blocked: { tone: 'red', label: 'Blocked' },
  failed: { tone: 'red', label: 'Failed' },
  cancelled: { tone: 'gray', label: 'Cancelled' },
  awaiting_authorization: { tone: 'amber', label: 'Needs approval' },
  recovering: { tone: 'amber', label: 'Recovering' },
  active: { tone: 'green', label: 'Active' },
  paused: { tone: 'amber', label: 'Paused' },
  revoked: { tone: 'red', label: 'Revoked' },
  published: { tone: 'green', label: 'Published' },
  draft: { tone: 'gray', label: 'Draft' },
  testing: { tone: 'blue', label: 'Testing' },
  released: { tone: 'green', label: 'Settled' },
  locked: { tone: 'blue', label: 'In escrow' },
  refunded: { tone: 'violet', label: 'Refunded' },
  not_required: { tone: 'gray', label: 'Not required' },
  none: { tone: 'gray', label: 'None' },
  confirmed: { tone: 'green', label: 'Confirmed' },
  reverted: { tone: 'red', label: 'Reverted' },
  unknown: { tone: 'amber', label: 'Unknown' },
};
export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { tone: 'blue' as Tone, label: status.replace(/_/g, ' ') };
  return <Badge tone={s.tone}>{['completed', 'active', 'published', 'released', 'confirmed'].includes(status) ? <span className="size-1.5 rounded-full bg-brand-500" /> : null}{s.label}</Badge>;
}

export function ModeBadge({ mode }: { mode: string }) {
  return mode === 'simulated' ? <Badge tone="violet">Simulated</Badge> : <Badge tone="green">On-chain</Badge>;
}

export function Label({ children, hint, htmlFor }: { children: ReactNode; hint?: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium">
      {children}
      {hint && <span className="ml-1.5 font-normal text-muted">{hint}</span>}
    </label>
  );
}

const field = 'w-full rounded-xl border border-line bg-white px-3 text-sm outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-100 disabled:bg-slate-50';
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(field, 'h-10', className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(field, 'py-2 font-mono text-[12.5px] leading-5', className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={cx(field, 'h-10 pr-8', className)}>
    {children}
  </select>
);

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-2">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {description && <span className="block text-xs text-muted">{description}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={cx('relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition', checked ? 'bg-brand-600' : 'bg-slate-300')}>
        <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition', checked ? 'left-[22px]' : 'left-0.5')} />
      </button>
    </label>
  );
}

export function CopyButton({ value, label = 'Copy', className }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className={cx('inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-black/5 hover:text-ink', className)}
      aria-label={label}
    >
      {done ? <Check className="size-3.5 text-brand-600" /> : <Copy className="size-3.5" />}
      {done ? 'Copied' : label}
    </button>
  );
}

export function Code({ children, title, lang }: { children: string; title?: string; lang?: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0d1512]">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5">
        <span className="text-xs font-medium text-slate-400">{title ?? lang ?? 'code'}</span>
        <CopyButton value={children} className="text-slate-400 hover:bg-white/10 hover:text-white" />
      </div>
      <pre className="code p-4 font-mono text-[12.5px] leading-5 text-slate-200">{children}</pre>
    </div>
  );
}

export function Json({ value, title, maxHeight = 360 }: { value: unknown; title?: string; maxHeight?: number }) {
  const s = JSON.stringify(value, null, 2);
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-slate-50">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="text-xs font-medium text-muted">{title ?? 'JSON'}</span>
        <CopyButton value={s} />
      </div>
      <pre className="code p-3 font-mono text-[12px] leading-5 text-slate-800" style={{ maxHeight, overflowY: 'auto' }}>{s}</pre>
    </div>
  );
}

export function Stat({ label, value, sub, icon }: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between text-xs font-medium text-muted">
        {label}
        {icon && <span className="text-brand-600">{icon}</span>}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </Card>
  );
}

export function Empty({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon && <div className="mb-3 rounded-2xl bg-brand-50 p-3 text-brand-700">{icon}</div>}
      <h3 className="font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Alert({ tone = 'info', title, children }: { tone?: 'info' | 'warn' | 'error' | 'success'; title?: ReactNode; children?: ReactNode }) {
  const map = {
    info: { cls: 'border-blue-200 bg-blue-50/70 text-blue-900', Icon: Info },
    warn: { cls: 'border-amber-200 bg-amber-50/70 text-amber-900', Icon: AlertTriangle },
    error: { cls: 'border-red-200 bg-red-50/70 text-red-900', Icon: XCircle },
    success: { cls: 'border-brand-200 bg-brand-50/70 text-brand-900', Icon: CheckCircle2 },
  }[tone];
  return (
    <div className={cx('flex gap-3 rounded-xl border p-3 text-sm', map.cls)} role={tone === 'error' ? 'alert' : 'status'}>
      <map.Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={cx(title && 'mt-0.5', 'break-words opacity-90')}>{children}</div>}
      </div>
    </div>
  );
}

export function Progress({ value, max, tone = 'green' }: { value: number; max: number; tone?: 'green' | 'amber' | 'red' }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
      <div className={cx('h-full rounded-full transition-all', tone === 'green' ? 'bg-brand-500' : tone === 'amber' ? 'bg-amber-500' : 'bg-red-500')} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function KV({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="divide-y divide-line">
      {items.map(([k, v], i) => (
        <div key={i} className="flex items-start justify-between gap-4 py-2.5 text-sm">
          <dt className="shrink-0 text-muted">{k}</dt>
          <dd className="min-w-0 break-all text-right font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function TxLink({ hash, url }: { hash?: string | null; url?: string | null }) {
  if (!hash) return <span className="text-muted">—</span>;
  const label = `${hash.slice(0, 10)}…${hash.slice(-6)}`;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[12.5px] text-brand-700 hover:underline">
      {label}
      <ExternalLink className="size-3" />
    </a>
  ) : (
    <span className="font-mono text-[12.5px]">{label}</span>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: ReactNode; count?: number }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition', value === t.id ? 'border-brand-600 text-brand-800' : 'border-transparent text-muted hover:text-ink')}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-4 animate-spin text-brand-600', className)} />;
}

export function Money({ value, className }: { value?: string | null; className?: string }) {
  return (
    <span className={cx('whitespace-nowrap font-semibold tabular-nums', className)}>
      {value ?? '0.00'} <span className="font-medium text-muted">tUSD8</span>
    </span>
  );
}
