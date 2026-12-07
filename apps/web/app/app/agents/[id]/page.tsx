'use client';
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, Zap, Ban, Pause, Play, ExternalLink, Plus } from 'lucide-react';
import type { Hex, Address } from 'viem';
import { api, ago, fmtDate } from '@/lib/api';
import { revokeMandate, hasWallet } from '@/lib/wallet';
import { PageTitle } from '@/components/app-shell';
import { useSession } from '@/components/session';
import { Alert, Badge, Button, Card, CardHeader, CopyButton, Empty, KV, ModeBadge, StatusBadge } from '@/components/ui';

export default function AgentDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { owner, network } = useSession();
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [newCred, setNewCred] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => api(`/v1/owner/agents/${id}`).then(setD).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
  }, [id]);
  if (err) return <Alert tone="error">{err}</Alert>;
  if (!d) return null;
  const a = d.agent;
  const act = async (label: string, fn: () => Promise<any>) => {
    setErr(null);
    setBusy(label);
    try {
      await fn();
      await load();
    } catch (e: any) {
      setErr(e?.shortMessage ?? e.message);
    } finally {
      setBusy(null);
    }
  };
  const revoke = () =>
    act('revoke', async () => {
      if (!confirm('Revoke spending for this agent? The on-chain mandate is revoked and all credentials stop working. This cannot be undone.')) return;
      if (owner?.is_demo) return api(`/v1/owner/agents/${id}/revoke`, { body: { use_demo_key: true } });
      let tx: string | undefined;
      if (a.mandate_id && hasWallet() && network) tx = await revokeMandate(network, owner!.wallet_address as Address, a.mandate_id as Hex);
      return api(`/v1/owner/agents/${id}/revoke`, { body: tx ? { tx_hash: tx } : {} });
    });
  return (
    <>
      <PageTitle
        title={a.name}
        description={<span className="flex items-center gap-2"><StatusBadge status={a.status} /><Badge>{a.integration_type.toUpperCase()}</Badge><span>created {fmtDate(a.created_at)}</span></span>}
        action={
          <div className="flex flex-wrap gap-2">
            {a.status === 'active' && <Button variant="secondary" size="sm" loading={busy === 'test'} onClick={() => act('test', async () => { const r = await api(`/v1/owner/agents/${id}/test-purchase`, { body: { simulate: !network?.live || !a.mandate_id } }); window.location.href = `/app/purchases/${r.purchase_id}`; })}><Zap className="size-4" />Run test purchase</Button>}
            {a.status === 'active' && <Button variant="secondary" size="sm" onClick={() => act('pause', () => api(`/v1/owner/agents/${id}/status`, { body: { status: 'paused' } }))}><Pause className="size-4" />Pause</Button>}
            {a.status === 'paused' && <Button variant="secondary" size="sm" onClick={() => act('resume', () => api(`/v1/owner/agents/${id}/status`, { body: { status: 'active' } }))}><Play className="size-4" />Resume</Button>}
            {a.status !== 'revoked' && <Button variant="danger" size="sm" loading={busy === 'revoke'} onClick={revoke}><Ban className="size-4" />Revoke</Button>}
          </div>
        }
      />
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<ShieldCheck className="size-5" />} title="Spending policy" action={<Link href={`/app/policies?agent=${id}`} className="text-sm font-semibold text-brand-700">Edit</Link>} />
          <ul className="space-y-1.5 p-5 text-sm">{a.policy.summary.map((l: string) => <li key={l}>• {l}</li>)}</ul>
          <div className="border-t border-line px-5 py-3 text-sm text-muted">Used {a.usage.used} of {a.usage.authorized} tUSD8 · {a.usage.remaining_today} left today</div>
        </Card>
        <Card>
          <CardHeader icon={<KeyRound className="size-5" />} title="On-chain mandate" description="Enforced by the AgentRouterSettlement contract" />
          <div className="px-5 py-2">
            {!d.mandate ? (
              <div className="py-4 text-sm text-muted">Not authorized on-chain yet. <Link href="/setup" className="font-semibold text-brand-700">Authorize spending →</Link></div>
            ) : d.mandate.error ? (
              <Alert tone="warn">{d.mandate.error}</Alert>
            ) : (
              <KV
                items={[
                  ['Status', d.mandate.revoked ? <Badge tone="red">revoked</Badge> : <Badge tone="green">active</Badge>],
                  ['Remaining', `${d.mandate.remaining_total} tUSD8 (${d.mandate.remaining_today} today)`],
                  ['Limits', `${d.mandate.total_limit} total · ${d.mandate.daily_limit}/day · ${d.mandate.per_tx_limit}/payment`],
                  ['Spent on-chain', `${d.mandate.spent} tUSD8`],
                  ['Expires', fmtDate(d.mandate.expires_at)],
                  ['Session key', <span key="sk" className="font-mono text-xs">{d.mandate.session_key}</span>],
                  ['Mandate tx', d.mandate.explorer_url ? <a key="tx" href={d.mandate.explorer_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700">view <ExternalLink className="size-3" /></a> : '—'],
                ]}
              />
            )}
          </div>
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader title="Credentials" description="Scoped API keys. Only a hash is stored." action={a.status !== 'revoked' && <Button size="sm" variant="secondary" onClick={() => act('cred', async () => setNewCred(await api(`/v1/owner/agents/${id}/credentials`, { body: {} })))}><Plus className="size-4" />New key</Button>} />
        {newCred && <div className="border-b border-line p-5"><Alert tone="warn" title="Copy this key now — it is shown once"><span className="font-mono text-xs">{newCred.api_key}</span> <CopyButton value={newCred.api_key} /></Alert></div>}
        <table className="w-full text-left text-sm">
          <tbody>
            {d.credentials.map((c: any) => (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="px-5 py-3 font-mono text-xs">{c.prefix}…</td>
                <td className="px-5 py-3">{c.scopes.join(', ')}</td>
                <td className="px-5 py-3 text-muted">expires {fmtDate(c.expires_at)}</td>
                <td className="px-5 py-3 text-muted">used {ago(c.last_used_at)}</td>
                <td className="px-5 py-3 text-right">{c.revoked_at ? <Badge tone="red">revoked</Badge> : new Date(c.expires_at) < new Date() ? <Badge tone="amber">expired</Badge> : <button className="text-xs font-semibold text-red-700" onClick={() => act('rc', () => api(`/v1/owner/agents/${id}/credentials/${c.id}`, { method: 'DELETE' }))}>Revoke</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Purchase history" />
          {d.purchases.length === 0 ? <Empty title="No purchases yet" /> : (
            <ul className="divide-y divide-line">{d.purchases.map((p: any) => (
              <li key={p.id}><Link href={`/app/purchases/${p.id}`} className="flex items-center justify-between gap-2 px-5 py-3 text-sm hover:bg-canvas"><span><span className="font-medium">{p.reference}</span> <span className="text-muted">· {p.service_name ?? p.capability} · {ago(p.created_at)}</span></span><span className="flex items-center gap-2"><ModeBadge mode={p.mode} /><StatusBadge status={p.status} /></span></Link></li>
            ))}</ul>
          )}
        </Card>
        <Card>
          <CardHeader title="Security events" />
          {d.security_events.length === 0 ? <Empty title="No security events" description="Blocked purchases, revoked credentials and invalid signatures appear here." /> : (
            <ul className="divide-y divide-line">{d.security_events.map((s: any) => (
              <li key={s.id} className="px-5 py-3 text-sm"><div className="flex items-center gap-2"><Badge tone={s.severity === 'critical' ? 'red' : s.severity === 'warning' ? 'amber' : 'gray'}>{s.type.replace(/_/g, ' ')}</Badge><span className="text-xs text-muted">{ago(s.created_at)}</span></div><p className="mt-1">{s.message}</p></li>
            ))}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
