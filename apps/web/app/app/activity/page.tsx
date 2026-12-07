'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Activity, Ban, Coins, KeyRound, RefreshCcw, RotateCcw, ShieldAlert, ShoppingCart, ExternalLink } from 'lucide-react';
import { api, fmtDate } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { Badge, Card, Empty, cx } from '@/components/ui';

const KINDS = [
  { id: '', label: 'All' },
  { id: 'purchase', label: 'Purchases' },
  { id: 'payment', label: 'Payments' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'retry', label: 'Retries' },
  { id: 'refund', label: 'Refunds' },
  { id: 'permission', label: 'Permissions' },
  { id: 'security', label: 'Security' },
];
const ICON: Record<string, any> = { purchase: ShoppingCart, payment: Coins, blocked: Ban, retry: RefreshCcw, refund: RotateCcw, permission: KeyRound, security: ShieldAlert, audit: Activity };

export default function ActivityPage() {
  const [kind, setKind] = useState('');
  const [items, setItems] = useState<any[] | null>(null);
  useEffect(() => {
    api(`/v1/owner/activity${kind ? `?type=${kind}` : ''}`).then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [kind]);
  return (
    <>
      <PageTitle title="Activity" description="Chronological audit trail: purchases, payments, blocked actions, retries, refunds and permission changes." />
      <div className="mb-4 flex flex-wrap gap-1">{KINDS.map((k) => <button key={k.id} onClick={() => setKind(k.id)} className={cx('rounded-full border px-3 py-1 text-sm font-medium', kind === k.id ? 'border-brand-400 bg-brand-50 text-brand-800' : 'border-line bg-white text-muted')}>{k.label}</button>)}</div>
      <Card>
        {items && items.length === 0 ? <Empty icon={<Activity />} title="Nothing here yet" /> : (
          <ul className="divide-y divide-line">
            {(items ?? []).map((i, idx) => {
              const Icon = ICON[i.kind] ?? Activity;
              return (
                <li key={idx} className="flex items-start gap-3 px-5 py-3 text-sm">
                  <div className={cx('mt-0.5 rounded-lg p-1.5', i.kind === 'blocked' || i.kind === 'security' ? 'bg-red-50 text-red-600' : i.kind === 'refund' ? 'bg-violet-50 text-violet-600' : 'bg-brand-50 text-brand-700')}><Icon className="size-4" /></div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{i.message}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span>{fmtDate(i.at)}</span>
                      {i.agent && <span>· {i.agent}</span>}
                      {i.reference && i.purchase_id && <Link href={`/app/purchases/${i.purchase_id}`} className="text-brand-700 hover:underline">{i.reference}</Link>}
                      {i.simulated && <Badge tone="violet">simulated</Badge>}
                      {i.severity && i.severity !== 'info' && <Badge tone={i.severity === 'critical' ? 'red' : 'amber'}>{i.severity}</Badge>}
                      {i.explorer_url && <a href={i.explorer_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-700 hover:underline">tx <ExternalLink className="size-3" /></a>}
                      {i.purchase_id && ['payment', 'refund'].includes(i.kind) && <Link href={`/app/receipts/${i.purchase_id}`} className="text-brand-700 hover:underline">receipt</Link>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
