'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Receipt } from 'lucide-react';
import { api, fmtDate } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { Card, Empty, Input, ModeBadge, Select, StatusBadge } from '@/components/ui';

export default function PurchasesPage() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [agents, setAgents] = useState<any[]>([]);
  const [f, setF] = useState({ agent: '', status: '', payment_state: '', mode: '', date: '' });
  useEffect(() => {
    api('/v1/owner/agents').then((r) => setAgents(r.agents)).catch(() => {});
  }, []);
  useEffect(() => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    api(`/v1/owner/purchases?${q}`).then((r) => setRows(r.purchases)).catch(() => setRows([]));
  }, [f]);
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <PageTitle title="Purchases" description="Every autonomous purchase, with its decision, payment and delivery." />
      <div className="mb-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <Select value={f.agent} onChange={set('agent')} aria-label="Agent"><option value="">All agents</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
        <Select value={f.status} onChange={set('status')} aria-label="Status"><option value="">Any status</option>{['completed', 'blocked', 'failed', 'awaiting_authorization', 'cancelled', 'recovering'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</Select>
        <Select value={f.payment_state} onChange={set('payment_state')} aria-label="Payment state"><option value="">Any payment</option>{['released', 'locked', 'refunded', 'not_required', 'none', 'unknown'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</Select>
        <Select value={f.mode} onChange={set('mode')} aria-label="Mode"><option value="">Live + simulated</option><option value="live">Aevum Testnet</option><option value="simulated">Simulated</option></Select>
        <Input type="date" value={f.date} onChange={set('date')} aria-label="Since date" />
      </div>
      <Card>
        {rows && rows.length === 0 ? <Empty icon={<Receipt />} title="No purchases match" description="Purchases appear here as soon as an agent calls QCart." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted"><tr className="border-b border-line">{['Purchase', 'Agent', 'Provider', 'Amount', 'Status', 'Payment', 'Mode', 'Created'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {(rows ?? []).map((p) => (
                  <tr key={p.purchase_id} className="border-b border-line last:border-0 hover:bg-canvas">
                    <td className="px-4 py-3"><Link href={`/app/purchases/${p.purchase_id}`} className="font-semibold hover:underline">{p.reference}</Link><div className="text-xs text-muted">{p.request.capability ?? p.intent?.capability}</div></td>
                    <td className="px-4 py-3">{p.agent?.name}</td>
                    <td className="px-4 py-3">{p.selected_provider?.provider_name ?? '—'}</td>
                    <td className="px-4 py-3 tabular-nums">{p.amount_spent} tUSD8</td>
                    <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                    <td className="px-4 py-3"><StatusBadge status={p.payment.state} /></td>
                    <td className="px-4 py-3"><ModeBadge mode={p.mode} /></td>
                    <td className="px-4 py-3 text-muted">{fmtDate(p.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
