'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Check, CheckCircle2, ExternalLink, Plug, Rocket, Tag, Wallet, XCircle } from 'lucide-react';
import type { Address } from 'viem';
import { api } from '@/lib/api';
import { connectWallet, hasWallet, signText } from '@/lib/wallet';
import { PageTitle } from '@/components/app-shell';
import { useSession } from '@/components/session';
import { Alert, Button, Card, Input, Json, Label, Select, Textarea, Toggle, cx } from '@/components/ui';

const TEMPLATES: Record<string, { input: object; output: object; sample: object; capability: string; category: string }> = {
  market: {
    capability: 'market_data',
    category: 'market_data',
    input: { type: 'object', required: ['asset'], properties: { asset: { type: 'string', pattern: '^[A-Z]{2,10}$' }, currency: { type: 'string', enum: ['USD', 'EUR'] } }, additionalProperties: false },
    output: { type: 'object', required: ['asset', 'currency', 'price', 'change_24h_pct', 'timestamp', 'source'], properties: { asset: { type: 'string' }, currency: { type: 'string' }, price: { type: 'number', exclusiveMinimum: 0 }, change_24h_pct: { type: 'number' }, timestamp: { type: 'string', format: 'date-time' }, source: { type: 'string' } } },
    sample: { asset: 'BTC', currency: 'USD' },
  },
  text: {
    capability: 'sentiment_analysis',
    category: 'ai_inference',
    input: { type: 'object', required: ['text'], properties: { text: { type: 'string', minLength: 3 } }, additionalProperties: false },
    output: { type: 'object', required: ['score', 'label'], properties: { score: { type: 'number', minimum: -1, maximum: 1 }, label: { type: 'string' } } },
    sample: { text: 'Fast, reliable and easy to use.' },
  },
  custom: { capability: 'my_capability', category: 'data_api', input: { type: 'object' }, output: { type: 'object' }, sample: {} },
};

const j = (s: string) => {
  try {
    return { ok: true as const, v: JSON.parse(s) };
  } catch (e: any) {
    return { ok: false as const, e: e.message };
  }
};

export default function ProviderSetup() {
  const { owner, network } = useSession();
  const [step, setStep] = useState(1);
  const [providers, setProviders] = useState<any[]>([]);
  // step 1
  const [providerId, setProviderId] = useState('');
  const [pName, setPName] = useState('');
  const [tpl, setTpl] = useState('text');
  const [f, setF] = useState({ name: '', description: '', endpoint_url: '', http_method: 'POST', auth_type: 'none', auth_header_name: 'x-api-key', upstream_secret: '' });
  const [inSchema, setInSchema] = useState(JSON.stringify(TEMPLATES.text.input, null, 2));
  const [outSchema, setOutSchema] = useState(JSON.stringify(TEMPLATES.text.output, null, 2));
  const [sample, setSample] = useState(JSON.stringify(TEMPLATES.text.sample, null, 2));
  const [paramMap, setParamMap] = useState('{}');
  const [respMap, setRespMap] = useState('');
  const [probe, setProbe] = useState<any>(null);
  // step 2
  const [price, setPrice] = useState('0.10');
  const [category, setCategory] = useState(TEMPLATES.text.category);
  const [caps, setCaps] = useState(TEMPLATES.text.capability);
  const [timeout, setTimeoutMs] = useState('5000');
  const [retains, setRetains] = useState(false);
  const [shares, setShares] = useState(false);
  const [dataSummary, setDataSummary] = useState('Requests are processed in memory and not stored.');
  const [redeliveries, setRedeliveries] = useState('2');
  const [payout, setPayout] = useState('');
  // step 3
  const [service, setService] = useState<any>(null);
  const [test, setTest] = useState<any>(null);
  const [published, setPublished] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api('/v1/provider/providers').then((r) => setProviders(r.providers)).catch(() => {});
    api('/v1/analytics', { body: { name: 'provider_setup_started' } }).catch(() => {});
  }, []);
  const provider = providers.find((p) => p.id === providerId);
  const pickTemplate = (t: string) => {
    setTpl(t);
    setInSchema(JSON.stringify(TEMPLATES[t].input, null, 2));
    setOutSchema(JSON.stringify(TEMPLATES[t].output, null, 2));
    setSample(JSON.stringify(TEMPLATES[t].sample, null, 2));
    setCategory(TEMPLATES[t].category);
    setCaps(TEMPLATES[t].capability);
    setF({ ...f, http_method: t === 'market' ? 'GET' : 'POST' });
  };
  const wrap = async (label: string, fn: () => Promise<void>) => {
    setErr(null);
    setBusy(label);
    try {
      await fn();
    } catch (e: any) {
      setErr(e.details ? `${e.message}: ${JSON.stringify(e.details)}` : e?.shortMessage ?? e.message);
    } finally {
      setBusy(null);
    }
  };
  const runProbe = () =>
    wrap('probe', async () => {
      const s = j(sample);
      const pm = j(paramMap);
      if (!s.ok || !pm.ok) throw new Error('Sample input and parameter map must be valid JSON');
      setProbe(await api('/v1/provider/probe', { body: { endpoint_url: f.endpoint_url, http_method: f.http_method, sample_input: s.v, param_map: pm.v } }));
    });

  const ensurePayout = () =>
    wrap('payout', async () => {
      if (provider) {
        if (provider.identity_status === 'verified' && (provider.payout_registered || !network?.live)) return;
        const { message } = await api(`/v1/provider/providers/${provider.id}/verification-message`);
        const addr = await connectWallet();
        if (addr.toLowerCase() !== provider.payout_address.toLowerCase()) throw new Error(`Connect the payout wallet ${provider.payout_address} to sign`);
        const signature = await signText(addr, message);
        const p = await api(`/v1/provider/providers/${provider.id}/verify-payout`, { body: { signature } });
        setProviders([p, ...providers.filter((x) => x.id !== p.id)]);
        return;
      }
      if (!pName) throw new Error('Enter a provider name');
      if (payout === 'demo') {
        const r = await api('/v1/provider/providers', { body: { name: pName, generate_demo_payout: true } });
        setProviders([r.provider, ...providers]);
        setProviderId(r.provider.id);
        return;
      }
      const addr = payout || (await connectWallet());
      const r = await api('/v1/provider/providers', { body: { name: pName, payout_address: addr } });
      setProviders([r.provider, ...providers]);
      setProviderId(r.provider.id);
      const signer = await connectWallet();
      if (signer.toLowerCase() !== addr.toLowerCase()) throw new Error('Provider created. Connect the payout wallet to sign the verification.');
      const signature = await signText(signer as Address, r.verification_message);
      const v = await api(`/v1/provider/providers/${r.provider.id}/verify-payout`, { body: { signature } });
      setProviders([v, ...providers.filter((x) => x.id !== v.id)]);
    });

  const createAndTest = () =>
    wrap('create', async () => {
      const ins = j(inSchema), outs = j(outSchema), smp = j(sample), pm = j(paramMap), rm = respMap.trim() ? j(respMap) : { ok: true as const, v: null };
      if (!ins.ok || !outs.ok || !smp.ok || !pm.ok || !rm.ok) throw new Error('Schemas, sample and maps must be valid JSON');
      let svc = service;
      if (!svc) {
        const r = await api(`/v1/provider/providers/${providerId}/services`, {
          body: {
            name: f.name, description: f.description, category, capabilities: caps.split(',').map((c) => c.trim()).filter(Boolean), endpoint_url: f.endpoint_url, http_method: f.http_method,
            auth_type: f.auth_type, ...(f.auth_type === 'api_key_header' ? { auth_header_name: f.auth_header_name } : {}), ...(f.auth_type !== 'none' ? { upstream_secret: f.upstream_secret } : {}),
            input_schema: ins.v, output_schema: outs.v, param_map: pm.v, response_map: rm.v, example_input: smp.v, price, timeout_ms: Number(timeout),
            data_policy: { retains_data: retains, shares_with_third_parties: shares, summary: dataSummary },
            retry_policy: { redelivery_without_charge: true, max_redeliveries: Number(redeliveries) },
          },
        });
        svc = r.service;
        setService(svc);
      }
      setTest(await api(`/v1/provider/services/${svc.id}/test`, { body: {} }));
    });

  const publish = () => wrap('publish', async () => setPublished(await api(`/v1/provider/services/${service.id}/publish`, { body: {} })));

  const stepper = [
    { n: 1, t: 'Connect API', icon: Plug },
    { n: 2, t: 'Pricing & payment', icon: Tag },
    { n: 3, t: 'Test & publish', icon: Rocket },
  ];
  const step1ok = (providerId || pName) && f.name.length > 1 && f.description.length >= 10 && f.endpoint_url;
  return (
    <>
      <PageTitle title="List a service" description="Connect an existing API → configure pricing and payment → test and publish. Your API does not change." />
      <ol className="mb-6 grid gap-3 sm:grid-cols-3">{stepper.map((s) => <li key={s.n} className={cx('flex items-center gap-3 rounded-2xl border p-3', step === s.n ? 'border-brand-300 bg-white' : step > s.n ? 'border-brand-200 bg-brand-50/50' : 'border-line bg-white/60')}><span className={cx('flex size-7 items-center justify-center rounded-full text-xs font-bold', step >= s.n ? 'bg-brand-700 text-white' : 'bg-slate-100 text-muted')}>{step > s.n ? <Check className="size-4" /> : s.n}</span><span className="font-semibold">{s.t}</span></li>)}</ol>
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}

      {step === 1 && (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <Card className="space-y-4 p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="prov">Provider</Label><Select id="prov" value={providerId} onChange={(e) => setProviderId(e.target.value)}><option value="">— new provider profile —</option>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></div>
              {!providerId && <div><Label htmlFor="pn">Provider name</Label><Input id="pn" value={pName} onChange={(e) => setPName(e.target.value)} placeholder="Acme Data Inc." /></div>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="sn">Service name</Label><Input id="sn" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Acme Sentiment API" /></div>
              <div><Label htmlFor="tp">Template</Label><Select id="tp" value={tpl} onChange={(e) => pickTemplate(e.target.value)}><option value="text">Text in → JSON out (e.g. sentiment)</option><option value="market">Market data (asset, currency)</option><option value="custom">Custom</option></Select></div>
            </div>
            <div><Label htmlFor="ds">Description</Label><Input id="ds" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What agents get from this service" /></div>
            <div className="grid gap-4 sm:grid-cols-[1fr_110px]">
              <div><Label htmlFor="ep" hint="(your existing API)">Endpoint URL</Label><Input id="ep" value={f.endpoint_url} onChange={(e) => setF({ ...f, endpoint_url: e.target.value })} placeholder="https://api.example.com/v1/analyze" /></div>
              <div><Label htmlFor="m">Method</Label><Select id="m" value={f.http_method} onChange={(e) => setF({ ...f, http_method: e.target.value })}><option>GET</option><option>POST</option></Select></div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div><Label htmlFor="au">Authentication</Label><Select id="au" value={f.auth_type} onChange={(e) => setF({ ...f, auth_type: e.target.value })}><option value="none">None</option><option value="api_key_header">API key header</option><option value="bearer">Bearer token</option></Select></div>
              {f.auth_type === 'api_key_header' && <div><Label htmlFor="hn">Header name</Label><Input id="hn" value={f.auth_header_name} onChange={(e) => setF({ ...f, auth_header_name: e.target.value })} /></div>}
              {f.auth_type !== 'none' && <div><Label htmlFor="sc" hint="(encrypted)">Secret</Label><Input id="sc" type="password" value={f.upstream_secret} onChange={(e) => setF({ ...f, upstream_secret: e.target.value })} /></div>}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div><Label>Input schema (JSON Schema)</Label><Textarea rows={8} value={inSchema} onChange={(e) => setInSchema(e.target.value)} /></div>
              <div><Label>Output schema (JSON Schema)</Label><Textarea rows={8} value={outSchema} onChange={(e) => setOutSchema(e.target.value)} /></div>
              <div><Label hint="(service field → your parameter)">Parameter map</Label><Textarea rows={3} value={paramMap} onChange={(e) => setParamMap(e.target.value)} /></div>
              <div><Label hint="(optional: field → JSON pointer)">Response map</Label><Textarea rows={3} value={respMap} onChange={(e) => setRespMap(e.target.value)} placeholder='{"price": "/data/last"}' /></div>
            </div>
            <div className="flex justify-between gap-3"><Button variant="secondary" onClick={runProbe} loading={busy === 'probe'} disabled={!f.endpoint_url}><Plug className="size-4" />Test connection</Button><Button onClick={() => setStep(2)} disabled={!step1ok}>Continue <ArrowRight className="size-4" /></Button></div>
          </Card>
          <div className="space-y-4">
            <Card className="p-5"><Label>Sample input</Label><Textarea rows={5} value={sample} onChange={(e) => setSample(e.target.value)} /></Card>
            {probe && (probe.ok ? <Alert tone="success" title={`Reachable · HTTP ${probe.http_status} · ${probe.latency_ms} ms`}>Use the response below to set your output schema or response map.</Alert> : <Alert tone="error" title="Connection test failed">{probe.error?.message ?? probe.note ?? `HTTP ${probe.http_status}`}</Alert>)}
            {probe?.json && <Json title="Upstream response" value={probe.json} maxHeight={280} />}
            <p className="text-xs text-muted">Outbound calls are SSRF-protected: private, loopback and metadata addresses are refused; redirects are not followed; responses are size-capped.</p>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <Card className="space-y-4 p-6">
            <div className="grid gap-4 sm:grid-cols-3">
              <div><Label htmlFor="pr">Price per request</Label><Input id="pr" value={price} onChange={(e) => setPrice(e.target.value)} /><p className="mt-1 text-xs text-muted">tUSD8</p></div>
              <div><Label htmlFor="ct">Category</Label><Select id="ct" value={category} onChange={(e) => setCategory(e.target.value)}>{['market_data', 'blockchain_analytics', 'ai_inference', 'research', 'translation', 'document_processing', 'web_extraction', 'image_processing', 'data_api', 'agent_service'].map((c) => <option key={c} value={c}>{c.replace('_', ' ')}</option>)}</Select></div>
              <div><Label htmlFor="to">Timeout (ms)</Label><Input id="to" value={timeout} onChange={(e) => setTimeoutMs(e.target.value)} /></div>
            </div>
            <div><Label htmlFor="cp" hint="(comma-separated)">Capabilities agents can request</Label><Input id="cp" value={caps} onChange={(e) => setCaps(e.target.value)} /></div>
            <div className="divide-y divide-line rounded-xl border border-line px-4">
              <Toggle checked={retains} onChange={setRetains} label="We retain request data" description="Agents whose owners forbid data retention will not buy from you." />
              <Toggle checked={shares} onChange={setShares} label="We share data with third parties" />
            </div>
            <div><Label htmlFor="dp">Data handling policy (shown to agents)</Label><Input id="dp" value={dataSummary} onChange={(e) => setDataSummary(e.target.value)} /></div>
            <div><Label htmlFor="rd">Free redeliveries after payment</Label><Select id="rd" value={redeliveries} onChange={(e) => setRedeliveries(e.target.value)}>{['0', '1', '2', '3'].map((n) => <option key={n}>{n}</option>)}</Select><p className="mt-1 text-xs text-muted">If delivery fails after redeliveries, or the result fails validation, the escrow is refunded to the buyer automatically.</p></div>
            <div className="flex justify-between"><Button variant="ghost" onClick={() => setStep(1)}>Back</Button><Button onClick={() => setStep(3)} disabled={!(provider?.identity_status === 'verified')}>Continue <ArrowRight className="size-4" /></Button></div>
          </Card>
          <Card className="h-fit p-6">
            <h3 className="flex items-center gap-2 font-semibold"><Wallet className="size-5 text-brand-700" />Receiving wallet on Aevum</h3>
            {provider ? (
              <div className="mt-3 space-y-3 text-sm">
                <div className="break-all rounded-xl bg-canvas p-3 font-mono text-xs">{provider.payout_address}</div>
                {provider.identity_status === 'verified' ? <Alert tone="success" title="Payout verified">{provider.payout_registered ? 'Registered in the settlement contract — escrow can only release to this address.' : 'Registration on-chain pending (no chain configured).'}{provider.payout_registration_tx && network?.explorerUrl && <a className="mt-1 flex items-center gap-1 font-semibold underline" href={`${network.explorerUrl}/tx/${provider.payout_registration_tx}`} target="_blank" rel="noreferrer">Registration tx <ExternalLink className="size-3" /></a>}</Alert> : <Button className="w-full" onClick={ensurePayout} loading={busy === 'payout'}><Wallet className="size-4" />Sign with payout wallet</Button>}
              </div>
            ) : (
              <div className="mt-3 space-y-3 text-sm">
                <Label htmlFor="pa" hint="(blank = connected wallet)">Payout address</Label>
                <Select id="pa" value={payout === 'demo' ? 'demo' : 'own'} onChange={(e) => setPayout(e.target.value === 'demo' ? 'demo' : '')}>
                  <option value="own">My wallet (sign to verify)</option>
                  {owner?.is_demo && <option value="demo">Generate a demo payout wallet</option>}
                </Select>
                {payout !== 'demo' && <Input value={payout} onChange={(e) => setPayout(e.target.value)} placeholder="0x… (optional)" />}
                <Button className="w-full" onClick={ensurePayout} loading={busy === 'payout'} disabled={payout !== 'demo' && !hasWallet()}>Create provider & verify payout</Button>
                <p className="text-xs text-muted">Confirmation of payee: you sign a message with the payout wallet; QCart then registers it in the settlement contract.</p>
              </div>
            )}
          </Card>
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <Card className="space-y-4 p-6">
            <h2 className="text-lg font-semibold">Test and publish “{f.name}”</h2>
            <ul className="space-y-2 text-sm">
              {[
                ['Service configuration saved', Boolean(service)],
                ['Adapter test: upstream reachable, output matches schema', Boolean(test?.ok)],
                ['Payout verified by signature', provider?.identity_status === 'verified'],
                ['Payout registered in the settlement contract', network?.live ? Boolean(provider?.payout_registered) : true],
              ].map(([t, ok]) => <li key={t as string} className="flex items-center gap-2">{ok ? <CheckCircle2 className="size-4 text-brand-600" /> : <XCircle className="size-4 text-slate-300" />}{t}</li>)}
            </ul>
            {test && !test.ok && <Alert tone="error" title={`Test failed at ${test.stage}`}>{test.errors?.join('; ')}</Alert>}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={createAndTest} loading={busy === 'create'}>{service ? 'Re-run test' : 'Save & run test request'}</Button>
              <Button onClick={publish} loading={busy === 'publish'} disabled={!test?.ok || Boolean(published)}><Rocket className="size-4" />Publish to marketplace</Button>
            </div>
            {published && <Alert tone="success" title="Published">Agents can now discover and buy “{published.service.name}” with tUSD8. <Link className="font-semibold underline" href={`/marketplace/${published.service.slug}`}>View it in the marketplace</Link></Alert>}
            <div><Button variant="ghost" onClick={() => setStep(2)}>Back</Button></div>
          </Card>
          <div className="space-y-4">{test?.sample && <Json title="Normalized test response" value={test.sample} />}{test?.raw_sample && <Json title="Raw upstream response" value={test.raw_sample} maxHeight={220} />}</div>
        </div>
      )}
    </>
  );
}
