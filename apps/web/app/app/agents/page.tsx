'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Bot, Plus } from 'lucide-react';
import { api, ago } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { Alert, Badge, Button, Card, Empty, Progress, StatusBadge } from '@/components/ui';

export default function AgentsPage() {
  const [agents, setAgents] = useState<any[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api('/v1/owner/agents').then((r) => setAgents(r.agents)).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
  }, []);
  const setStatus = async (id: string, status: string) => {
    if (status === 'revoked' && !confirm('Revoke this agent? Its credentials stop working immediately and it cannot be re-enabled. To also revoke the on-chain mandate, use Revoke on the agent page.')) return;
    try {
      await api(`/v1/owner/agents/${id}/status`, { body: { status } });
      load();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <>
      <PageTitle title="My Agents" description="Agents connected to QCart, with their spending usage." action={<Link href="/setup" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 text-sm font-semibold text-white"><Plus className="size-4" />Add agent</Link>} />
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}
      <Card>
        {agents && agents.length === 0 ? (
          <Empty icon={<Bot />} title="No agents connected" description="Connect your first agent and authorize a spending budget." action={<Link href="/setup" className="text-sm font-semibold text-brand-700">Start setup →</Link>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted"><tr className="border-b border-line">{['Agent', 'Status', 'Integration', 'Spending', 'Authorized', 'On-chain mandate', 'Last activity', ''].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {(agents ?? []).map((a) => (
                  <tr key={a.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3"><Link href={`/app/agents/${a.id}`} className="font-semibold hover:underline">{a.name}</Link>{a.slug === 'playground-agent' && <div className="text-xs text-muted">public demo, real Aevum payments by the shared demo wallet</div>}</td>
                    <td className="px-4 py-3"><StatusBadge status={a.status} /></td>
                    <td className="px-4 py-3"><Badge>{a.integration_type.toUpperCase()}</Badge></td>
                    <td className="w-40 px-4 py-3"><div className="text-xs text-muted">{a.usage.used} used</div><Progress value={Number(a.usage.used)} max={Number(a.usage.authorized)} /></td>
                    <td className="px-4 py-3 tabular-nums">{a.usage.authorized} tUSD8</td>
                    <td className="px-4 py-3">{a.mandate_id ? <Badge tone="green">active</Badge> : <Badge tone="amber">not authorized</Badge>}</td>
                    <td className="px-4 py-3 text-muted">{ago(a.last_active_at)}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Link href={`/app/agents/${a.id}`} className="rounded-lg px-2 py-1 text-xs font-semibold hover:bg-black/5">View</Link>
                        <Link href={`/app/policies?agent=${a.id}`} className="rounded-lg px-2 py-1 text-xs font-semibold hover:bg-black/5">Configure</Link>
                        {a.status === 'active' && <button onClick={() => setStatus(a.id, 'paused')} className="rounded-lg px-2 py-1 text-xs font-semibold hover:bg-black/5">Pause</button>}
                        {a.status === 'paused' && <button onClick={() => setStatus(a.id, 'active')} className="rounded-lg px-2 py-1 text-xs font-semibold hover:bg-black/5">Resume</button>}
                        {a.status !== 'revoked' && <button onClick={() => setStatus(a.id, 'revoked')} className="rounded-lg px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">Revoke</button>}
                      </div>
                    </td>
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
