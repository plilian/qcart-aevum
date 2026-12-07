'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, ChevronDown, Pause, Ban } from 'lucide-react';
import { api } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { Alert, Button, Card, CardHeader, Input, Label, Select, Toggle, cx } from '@/components/ui';

const CATS = [['market_data', 'Market data'], ['blockchain_analytics', 'Blockchain analytics'], ['ai_inference', 'AI inference'], ['document_processing', 'Document processing'], ['research', 'Research'], ['data_api', 'Data APIs'], ['web_extraction', 'Web extraction'], ['translation', 'Translation']];

export default function PoliciesPage() {
  return <Suspense><Policies /></Suspense>;
}

function Policies() {
  const sp = useSearchParams();
  const [agents, setAgents] = useState<any[]>([]);
  const [agentId, setAgentId] = useState<string>(sp.get('agent') ?? '');
  const [p, setP] = useState<any>(null);
  const [providers, setProviders] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [adv, setAdv] = useState(false);

  useEffect(() => {
    api('/v1/owner/agents').then((r) => {
      const list = r.agents.filter((a: any) => a.slug !== 'playground-agent');
      setAgents(list);
      if (!agentId && list[0]) setAgentId(list[0].id);
    });
    api('/v1/marketplace/services').then((r) => setProviders(Array.from(new Map(r.services.map((s: any) => [s.provider.id, s.provider])).values())));
  }, []);
  useEffect(() => {
    if (agentId) api(`/v1/owner/agents/${agentId}/policy`).then(setP);
  }, [agentId]);
  const agent = agents.find((a) => a.id === agentId);
  if (!agents.length) return <><PageTitle title="Spending Policies" /><Card className="p-6 text-sm text-muted">Connect an agent first.</Card></>;
  if (!p) return null;
  const upd = (k: string, v: any) => setP({ ...p, [k]: v });
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const body = {
        total_budget: p.total_budget, daily_limit: p.daily_limit, per_request_limit: p.per_request_limit, per_tx_limit: p.per_tx_limit,
        allowed_categories: p.allowed_categories, max_risk: Number(p.max_risk), review_risk_above: Number(p.review_risk_above),
        manual_review_above: p.manual_review_above || null, allow_data_retention: p.allow_data_retention, allow_third_party_sharing: p.allow_third_party_sharing,
        allow_unverified_providers: p.allow_unverified_providers, require_request_signature: p.require_request_signature, retry_limit: Number(p.retry_limit),
        allowed_provider_ids: p.allowed_provider_ids, blocked_provider_ids: p.blocked_provider_ids, expires_at: p.expires_at,
      };
      setP(await api(`/v1/owner/agents/${agentId}/policy`, { method: 'PATCH', body }));
      setMsg({ tone: 'success', text: 'Policy saved. It applies to the next purchase.' });
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.details?.map((d: any) => `${d.path}: ${d.message}`).join('; ') || e.message });
    } finally {
      setBusy(false);
    }
  };
  const status = async (s: string) => {
    if (s === 'revoked' && !confirm('Revoke this agent and all of its credentials?')) return;
    await api(`/v1/owner/agents/${agentId}/status`, { body: { status: s } });
    setAgents((await api('/v1/owner/agents')).agents.filter((a: any) => a.slug !== 'playground-agent'));
  };
  return (
    <>
      <PageTitle title="Spending Policies" description="Deterministic rules the AI can never change. Limits are also enforced on-chain by each agent’s mandate." action={<Select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="w-56" aria-label="Agent">{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Basic controls" />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <div><Label htmlFor="tb">Spending budget (total)</Label><Input id="tb" value={p.total_budget} onChange={(e) => upd('total_budget', e.target.value)} /></div>
              <div><Label htmlFor="dl">Daily limit</Label><Input id="dl" value={p.daily_limit} onChange={(e) => upd('daily_limit', e.target.value)} /></div>
              <div><Label htmlFor="pr">Maximum purchase amount</Label><Input id="pr" value={p.per_request_limit} onChange={(e) => { upd('per_request_limit', e.target.value); }} /></div>
              <div><Label htmlFor="pt">Maximum single payment</Label><Input id="pt" value={p.per_tx_limit} onChange={(e) => upd('per_tx_limit', e.target.value)} /></div>
              <div className="sm:col-span-2">
                <Label>Allowed service categories</Label>
                <div className="flex flex-wrap gap-2">{CATS.map(([id, label]) => (
                  <button key={id} type="button" onClick={() => upd('allowed_categories', p.allowed_categories.includes(id) ? p.allowed_categories.filter((c: string) => c !== id) : [...p.allowed_categories, id])} className={cx('rounded-full border px-3 py-1.5 text-sm font-medium', p.allowed_categories.includes(id) ? 'border-brand-400 bg-brand-50 text-brand-800' : 'border-line text-muted')}>{p.allowed_categories.includes(id) && <Check className="mr-1 inline size-3.5" />}{label}</button>
                ))}</div>
              </div>
              <div><Label htmlFor="ex">Authorization expiration</Label><Input id="ex" type="datetime-local" value={p.expires_at.slice(0, 16)} onChange={(e) => upd('expires_at', new Date(e.target.value).toISOString())} /></div>
            </div>
          </Card>
          <Card>
            <button className="flex w-full items-center justify-between px-5 py-4 text-left" onClick={() => setAdv(!adv)} aria-expanded={adv}><span className="font-semibold">Advanced controls</span><ChevronDown className={cx('size-4 transition', adv && 'rotate-180')} /></button>
            {adv && (
              <div className="grid gap-4 border-t border-line p-5 sm:grid-cols-2">
                <div><Label htmlFor="mr" hint="(blocked above)">Maximum risk score</Label><Input id="mr" type="number" min={0} max={100} value={p.max_risk} onChange={(e) => upd('max_risk', e.target.value)} /></div>
                <div><Label htmlFor="rr" hint="(owner review above)">Review risk threshold</Label><Input id="rr" type="number" min={0} max={100} value={p.review_risk_above} onChange={(e) => upd('review_risk_above', e.target.value)} /></div>
                <div><Label htmlFor="ma" hint="(blank = never)">Manual review above (tUSD8)</Label><Input id="ma" value={p.manual_review_above ?? ''} onChange={(e) => upd('manual_review_above', e.target.value || null)} /></div>
                <div><Label htmlFor="rl">Retry limit</Label><Input id="rl" type="number" min={0} max={5} value={p.retry_limit} onChange={(e) => upd('retry_limit', e.target.value)} /></div>
                <div className="sm:col-span-2">
                  <Label>Approved providers</Label>
                  <Select value={p.allowed_provider_ids ? 'list' : 'any'} onChange={(e) => upd('allowed_provider_ids', e.target.value === 'any' ? null : [])}><option value="any">Any verified provider that passes the checks</option><option value="list">Only providers I select</option></Select>
                  {p.allowed_provider_ids && <div className="mt-2 flex flex-wrap gap-2">{providers.map((pr: any) => <button key={pr.id} type="button" onClick={() => upd('allowed_provider_ids', p.allowed_provider_ids.includes(pr.id) ? p.allowed_provider_ids.filter((x: string) => x !== pr.id) : [...p.allowed_provider_ids, pr.id])} className={cx('rounded-full border px-3 py-1 text-sm', p.allowed_provider_ids.includes(pr.id) ? 'border-brand-400 bg-brand-50' : 'border-line text-muted')}>{pr.name}</button>)}</div>}
                </div>
                <div className="sm:col-span-2 divide-y divide-line">
                  <Toggle checked={p.allow_data_retention} onChange={(v) => upd('allow_data_retention', v)} label="Allow providers that retain request data" description="Off by default (data minimization)." />
                  <Toggle checked={p.allow_third_party_sharing} onChange={(v) => upd('allow_third_party_sharing', v)} label="Allow providers that share data with third parties" />
                  <Toggle checked={p.allow_unverified_providers} onChange={(v) => upd('allow_unverified_providers', v)} label="Allow providers without verified identity" />
                  <Toggle checked={p.require_request_signature} onChange={(v) => upd('require_request_signature', v)} label="Require HMAC-signed agent requests" description="Rejects any request without a valid X-QCart-Signature." />
                </div>
              </div>
            )}
          </Card>
          {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
          <div className="flex justify-end"><Button onClick={save} loading={busy}>Save policy</Button></div>
        </div>
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="font-semibold">In plain language</h3>
            <ul className="mt-3 space-y-2 text-sm">{p.summary.map((l: string) => <li key={l} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-brand-600" />{l}</li>)}</ul>
            <p className="mt-3 text-xs text-muted">Version {p.version}. On-chain mandate limits still apply; raising limits here does not raise them on-chain.</p>
          </Card>
          <Card className="p-5">
            <h3 className="font-semibold">Pause or revoke</h3>
            <p className="mt-1 text-sm text-muted">Pausing stops new purchases immediately. Revoking also disables every credential; use the agent page to revoke the on-chain mandate.</p>
            <div className="mt-3 flex gap-2">
              {agent?.status === 'active' ? <Button size="sm" variant="secondary" onClick={() => status('paused')}><Pause className="size-4" />Pause</Button> : agent?.status === 'paused' ? <Button size="sm" variant="secondary" onClick={() => status('active')}>Resume</Button> : null}
              {agent?.status !== 'revoked' && <Button size="sm" variant="danger" onClick={() => status('revoked')}><Ban className="size-4" />Revoke</Button>}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
