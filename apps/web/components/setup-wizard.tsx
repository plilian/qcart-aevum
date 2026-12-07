'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Check, Code2, Plug, ShieldCheck, Zap, Wallet, ExternalLink, Coins } from 'lucide-react';
import type { Address } from 'viem';
import { api } from '@/lib/api';
import { authorizeSpending, hasWallet } from '@/lib/wallet';
import { useSession, SignIn } from './session';
import { Alert, Badge, Button, Card, Code, CopyButton, Input, Label, Select, cx } from './ui';
import { StepTracker, ReceiptCard, usePurchase, TERMINAL, DecisionPanel } from './execution';

const CATS = [
  ['market_data', 'Market data'],
  ['blockchain_analytics', 'Blockchain analytics'],
  ['ai_inference', 'AI inference'],
  ['document_processing', 'Document processing'],
  ['research', 'Research'],
  ['data_api', 'Data APIs'],
] as const;

export function SetupWizard() {
  const { owner, loading, network } = useSession();
  const [step, setStep] = useState(1);
  const [agents, setAgents] = useState<any[]>([]);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [cred, setCred] = useState<any>(null);

  useEffect(() => {
    if (owner) api('/v1/owner/agents').then((r) => setAgents(r.agents)).catch(() => {});
  }, [owner]);
  useEffect(() => {
    api('/v1/analytics', { body: { name: 'setup_started' } }).catch(() => {});
  }, []);

  const agent = agents.find((a) => a.id === agentId);
  const steps = [
    { n: 1, t: 'Connect Agent', icon: Plug },
    { n: 2, t: 'Set Spending Rules', icon: ShieldCheck },
    { n: 3, t: 'First Purchase', icon: Zap },
  ];

  return (
    <div className="mt-8">
      <ol className="mb-8 grid gap-3 sm:grid-cols-3">
        {steps.map((s) => (
          <li key={s.n} className={cx('flex items-center gap-3 rounded-2xl border p-4', step === s.n ? 'border-brand-300 bg-white shadow-sm' : step > s.n ? 'border-brand-200 bg-brand-50/50' : 'border-line bg-white/60')}>
            <span className={cx('flex size-8 items-center justify-center rounded-full text-sm font-bold', step > s.n ? 'bg-brand-600 text-white' : step === s.n ? 'bg-brand-700 text-white' : 'bg-slate-100 text-muted')}>{step > s.n ? <Check className="size-4" /> : s.n}</span>
            <div><div className="text-xs text-muted">Step {s.n}</div><div className="font-semibold">{s.t}</div></div>
          </li>
        ))}
      </ol>
      {loading ? null : !owner ? (
        <SignIn title="Step 1 · Sign in" description="Use your own Aevum wallet (you sign and pay with your own test tUSD8), or the shared demo wallet (no wallet needed)." />
      ) : step === 1 ? (
        <StepConnect agents={agents} onDone={async (id, c) => { setAgentId(id); setCred(c); setAgents((await api('/v1/owner/agents')).agents); setStep(2); }} />
      ) : step === 2 && agent ? (
        <StepRules agent={agent} network={network} isDemo={owner.is_demo} wallet={owner.wallet_address as Address} onDone={async () => { setAgents((await api('/v1/owner/agents')).agents); setStep(3); }} />
      ) : step === 3 && agent ? (
        <StepFirstPurchase agent={agent} live={Boolean(network?.live)} cred={cred} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------- step 1
function StepConnect({ agents, onDone }: { agents: any[]; onDone: (id: string, cred: any) => void }) {
  const [name, setName] = useState('Research Agent');
  const [type, setType] = useState<'rest' | 'mcp'>('rest');
  const [existing, setExisting] = useState('');
  const [created, setCreated] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [test, setTest] = useState<'idle' | 'ok' | 'fail'>('idle');

  const create = async () => {
    setErr(null);
    setBusy(true);
    try {
      if (existing) {
        const c = await api(`/v1/owner/agents/${existing}/credentials`, { body: { scopes: ['purchase', 'discover', 'read'], ttl_days: 30 } });
        const a = agents.find((x) => x.id === existing);
        setCreated({ agent: a, credential: c });
        setType(a.integration_type);
      } else setCreated(await api('/v1/owner/agents', { body: { name, integration_type: type } }));
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const testConn = async () => {
    try {
      await api('/v1/agent/me', { key: created.credential.api_key });
      setTest('ok');
    } catch {
      setTest('fail');
    }
  };
  const apiUrl = typeof window !== 'undefined' ? `${window.location.origin}/api` : 'http://localhost:4000';
  if (created) {
    const key = created.credential.api_key;
    return (
      <Card className="p-6">
        <div className="flex items-center gap-2"><Check className="size-5 text-brand-600" /><h2 className="text-lg font-semibold">“{created.agent.name}” is connected</h2></div>
        <Alert tone="warn" title="Copy your credentials now">They are shown once. QCart stores only a hash of the API key.</Alert>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div><Label>API key</Label><div className="flex items-center gap-2 rounded-xl border border-line bg-slate-50 px-3 py-2 font-mono text-xs"><span className="truncate">{key}</span><CopyButton value={key} /></div></div>
          <div><Label hint="(optional HMAC request signing)">Signing secret</Label><div className="flex items-center gap-2 rounded-xl border border-line bg-slate-50 px-3 py-2 font-mono text-xs"><span className="truncate">{created.credential.signing_secret}</span><CopyButton value={created.credential.signing_secret} /></div></div>
        </div>
        <div className="mt-5">
          {type === 'rest' ? (
            <Code title="Your agent calls this when it needs a capability">{`curl -X POST ${apiUrl}/v1/purchases \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{"capability":"market_data","input":{"asset":"BTC","currency":"USD"},"max_budget":"0.50","idempotency_key":"task-42-btc"}'`}</Code>
          ) : (
            <Code title="MCP client configuration (e.g. Claude Desktop → claude_desktop_config.json)">{JSON.stringify({ mcpServers: { qcart: { command: 'npx', args: ['tsx', '<repo>/packages/mcp/src/index.ts'], env: { QCART_API_URL: apiUrl, QCART_API_KEY: key } } } }, null, 2)}</Code>
          )}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={testConn}><Plug className="size-4" />Test connection</Button>
          {test === 'ok' && <Badge tone="green"><Check className="size-3" />Connection OK</Badge>}
          {test === 'fail' && <Badge tone="red">Connection failed</Badge>}
          <Button className="ml-auto" onClick={() => onDone(created.agent.id, created.credential)} disabled={test !== 'ok'}>Continue <ArrowRight className="size-4" /></Button>
        </div>
      </Card>
    );
  }
  return (
    <Card className="p-6">
      <h2 className="text-lg font-semibold">Connect your agent</h2>
      <p className="mt-1 text-sm text-muted">Give it a name and choose how it will call QCart. You get a scoped API key (purchase, discover, read) that expires in 30 days.</p>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div><Label htmlFor="n">Agent name</Label><Input id="n" value={name} onChange={(e) => setName(e.target.value)} disabled={Boolean(existing)} /></div>
        <div>
          <Label>Integration</Label>
          <div className="grid grid-cols-2 gap-2">
            {(['rest', 'mcp'] as const).map((t) => (
              <button key={t} type="button" disabled={Boolean(existing)} onClick={() => setType(t)} className={cx('flex h-10 items-center justify-center gap-2 rounded-xl border text-sm font-semibold', type === t ? 'border-brand-400 bg-brand-50 text-brand-800' : 'border-line')}>
                {t === 'rest' ? <Code2 className="size-4" /> : <Plug className="size-4" />}{t === 'rest' ? 'REST API' : 'MCP'}
              </button>
            ))}
          </div>
        </div>
      </div>
      {agents.length > 0 && (
        <div className="mt-4"><Label htmlFor="ex" hint="(issues a new credential)">Or use an existing agent</Label><Select id="ex" value={existing} onChange={(e) => setExisting(e.target.value)}><option value="">— create a new agent —</option>{agents.filter((a) => a.status !== 'revoked' && a.slug !== 'playground-agent').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></div>
      )}
      {err && <div className="mt-4"><Alert tone="error">{err}</Alert></div>}
      <div className="mt-6 flex justify-end"><Button onClick={create} loading={busy}>Generate credentials <ArrowRight className="size-4" /></Button></div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------- step 2
function StepRules({ agent, network, isDemo, wallet, onDone }: { agent: any; network: any; isDemo: boolean; wallet: Address; onDone: () => void }) {
  const p = agent.policy;
  const [total, setTotal] = useState(p.total_budget);
  const [daily, setDaily] = useState(p.daily_limit);
  const [perReq, setPerReq] = useState(p.per_request_limit);
  const [cats, setCats] = useState<string[]>(p.allowed_categories);
  const [days, setDays] = useState('30');
  const [saved, setSaved] = useState<any>(null);
  const [params, setParams] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mandate, setMandate] = useState<any>(agent.mandate_id ? { mandate_id: agent.mandate_id, tx_hash: agent.mandate_tx_hash } : null);

  const save = async () => {
    setErr(null);
    setBusy(true);
    try {
      const expires = new Date(Date.now() + Number(days) * 86400_000).toISOString();
      const pol = await api(`/v1/owner/agents/${agent.id}/policy`, { method: 'PATCH', body: { total_budget: total, daily_limit: daily, per_request_limit: perReq, per_tx_limit: perReq, allowed_categories: cats, expires_at: expires } });
      setSaved(pol);
      setParams(await api(`/v1/owner/agents/${agent.id}/mandate-params`));
      setMandate(null);
    } catch (e: any) {
      setErr(e.details?.[0]?.message ?? e.message);
    } finally {
      setBusy(false);
    }
  };
  const authorizeDemo = async () => {
    setErr(null);
    setBusy(true);
    setProgress('Demo wallet is signing approve + createMandate on Aevum Testnet…');
    try {
      setMandate(await api(`/v1/owner/agents/${agent.id}/mandate/demo`, { body: {} }));
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  const authorizeWallet = async () => {
    setErr(null);
    setBusy(true);
    try {
      const r = await authorizeSpending(network, wallet, { sessionKey: params.session_key, totalLimit: BigInt(params.total_limit_units), perTxLimit: BigInt(params.per_tx_limit_units), dailyLimit: BigInt(params.daily_limit_units), expiresAt: params.expires_at }, setProgress);
      setProgress('Verifying the mandate on-chain…');
      await api(`/v1/owner/agents/${agent.id}/mandate`, { body: { mandate_id: r.mandateId, tx_hash: r.hash } });
      setMandate({ mandate_id: r.mandateId, tx_hash: r.hash, explorer_url: network.explorerUrl ? `${network.explorerUrl}/tx/${r.hash}` : null });
    } catch (e: any) {
      setErr(e?.shortMessage ?? e.message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <Card className="p-6">
        <h2 className="text-lg font-semibold">Set spending rules for “{agent.name}”</h2>
        <p className="mt-1 text-sm text-muted">Restrictive by default. These rules are enforced by QCart’s policy engine; the budget, caps and expiry are also enforced on-chain by your mandate.</p>
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <div><Label htmlFor="t">Total budget</Label><Input id="t" value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" /><p className="mt-1 text-xs text-muted">tUSD8</p></div>
          <div><Label htmlFor="d">Daily limit</Label><Input id="d" value={daily} onChange={(e) => setDaily(e.target.value)} inputMode="decimal" /><p className="mt-1 text-xs text-muted">tUSD8 per UTC day</p></div>
          <div><Label htmlFor="r">Max per purchase</Label><Input id="r" value={perReq} onChange={(e) => setPerReq(e.target.value)} inputMode="decimal" /><p className="mt-1 text-xs text-muted">tUSD8</p></div>
        </div>
        <div className="mt-4">
          <Label>Allowed service categories</Label>
          <div className="flex flex-wrap gap-2">
            {CATS.map(([id, label]) => (
              <button key={id} type="button" onClick={() => setCats(cats.includes(id) ? cats.filter((c) => c !== id) : [...cats, id])} className={cx('rounded-full border px-3 py-1.5 text-sm font-medium', cats.includes(id) ? 'border-brand-400 bg-brand-50 text-brand-800' : 'border-line text-muted')}>
                {cats.includes(id) && <Check className="mr-1 inline size-3.5" />}{label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-4 max-w-xs"><Label htmlFor="e">Authorization expires in</Label><Select id="e" value={days} onChange={(e) => setDays(e.target.value)}>{['1', '7', '30', '90'].map((d) => <option key={d} value={d}>{d} day{d === '1' ? '' : 's'}</option>)}</Select></div>
        {err && <div className="mt-4"><Alert tone="error">{err}</Alert></div>}
        <div className="mt-6 flex justify-end"><Button variant="secondary" onClick={save} loading={busy && !params}>Save rules</Button></div>
        {saved && (
          <div className="mt-5 rounded-xl border border-line bg-canvas p-4">
            <div className="text-sm font-semibold">In plain language</div>
            <ul className="mt-2 space-y-1 text-sm text-slate-700">{saved.summary.map((l: string) => <li key={l} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-brand-600" />{l}</li>)}</ul>
          </div>
        )}
      </Card>
      <Card className="h-fit p-6">
        <h3 className="flex items-center gap-2 font-semibold"><Wallet className="size-5 text-brand-700" />Authorize spending</h3>
        {!network?.live ? (
          <>
            <p className="mt-2 text-sm text-muted">This server has no settlement contract configured, so purchases run in clearly labelled simulation mode.</p>
            <Button className="mt-4 w-full" onClick={onDone} disabled={!saved}>Continue in simulation <ArrowRight className="size-4" /></Button>
          </>
        ) : !saved ? (
          <p className="mt-2 text-sm text-muted">Save your rules first. Then you sign one transaction that creates the on-chain mandate for this agent’s session key.</p>
        ) : mandate ? (
          <div className="mt-3 space-y-3">
            <Alert tone="success" title="Spending authorized on-chain">Mandate <span className="font-mono text-xs">{mandate.mandate_id.slice(0, 18)}…</span></Alert>
            {(mandate.explorer_url || (mandate.tx_hash && network.explorerUrl)) && <a href={mandate.explorer_url ?? `${network.explorerUrl}/tx/${mandate.tx_hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">View transaction <ExternalLink className="size-3.5" /></a>}
            <Button className="w-full" onClick={onDone}>Continue <ArrowRight className="size-4" /></Button>
          </div>
        ) : (
          <div className="mt-3 space-y-3 text-sm">
            <div className="rounded-xl bg-canvas p-3">
              <div className="flex justify-between"><span className="text-muted">Owner wallet</span><span className="font-mono text-xs">{wallet.slice(0, 8)}…{wallet.slice(-4)}</span></div>
              <div className="flex justify-between"><span className="text-muted">tUSD8 balance</span><span className="font-semibold">{params?.wallet?.tusd8_balance ?? '—'}</span></div>
              <div className="flex justify-between"><span className="text-muted">Agent session key</span><span className="font-mono text-xs">{params?.session_key?.slice(0, 8)}…</span></div>
            </div>
            {params?.wallet?.tusd8_balance === '0.00' && <Alert tone="warn" title="No tUSD8 yet">Claim test tUSD8 and tQDAY (for gas) at <a className="font-semibold underline" href="https://faucet.qday.info/en" target="_blank" rel="noreferrer">faucet.qday.info</a>, then return here.</Alert>}
            {isDemo && params?.demo_wallet && (
              <Alert tone="info" title="Shared demo wallet">
                It authorizes up to {params.demo_wallet.max_total} tUSD8 for this agent ({params.demo_wallet.max_per_payment} per payment, {params.demo_wallet.hours} hours) and can only pay QCart&apos;s demo providers: the contract refuses any other payee.
                {params.demo_wallet.earnings_recycled ? ' Their testnet earnings flow back to the demo wallet, so the demo stays funded for the next visitor.' : ''}
              </Alert>
            )}
            {isDemo ? (
              <Button className="w-full" onClick={authorizeDemo} loading={busy}><Coins className="size-4" />Authorize with the demo wallet</Button>
            ) : (
              <Button className="w-full" onClick={authorizeWallet} loading={busy} disabled={!hasWallet()}><Wallet className="size-4" />Approve tUSD8 & create mandate</Button>
            )}
            {progress && <p className="text-xs text-muted">{progress}</p>}
            <p className="text-xs text-muted">{isDemo ? 'The demo wallet' : 'Your wallet'} approves tUSD8 for the AgentRouterSettlement contract and creates a mandate with these limits. Funds stay in the wallet until a purchase locks them in escrow. You can revoke at any time.</p>
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------- step 3
function StepFirstPurchase({ agent, live }: { agent: any; live: boolean; cred: any }) {
  const [runId, setRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { data: p } = usePurchase(runId ? `/v1/owner/purchases/${runId}` : null, 800);
  const run = async () => {
    setErr(null);
    setBusy(true);
    try {
      const r = await api(`/v1/owner/agents/${agent.id}/test-purchase`, { body: { capability: 'market_data', input: { asset: 'BTC', currency: 'USD' }, max_budget: '1.00', simulate: !live } });
      setRunId(r.purchase_id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const done = p && TERMINAL.includes(p.status);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_400px]">
      <Card className="p-6">
        <h2 className="text-lg font-semibold">Run the first purchase</h2>
        <p className="mt-1 text-sm text-muted">“{agent.name}” buys BTC market data {live ? <>with real tUSD8 on <strong>Aevum Testnet</strong></> : 'in simulation mode'}. QCart discovers, evaluates, pays and validates — you don’t choose the provider.</p>
        {!runId && <Button className="mt-5" size="lg" onClick={run} loading={busy}><Zap className="size-4" />Run first purchase</Button>}
        {err && <div className="mt-4"><Alert tone="error">{err}</Alert></div>}
        {p && (
          <div className="mt-5 space-y-5">
            <StepTracker p={p} />
            {p.status === 'completed' && <Alert tone="success" title="Activated">Your agent bought and received a validated service result.</Alert>}
            {['blocked', 'failed'].includes(p.status) && <Alert tone="warn" title={`Purchase ${p.status}`}>{p.error?.message}</Alert>}
            {p.decision && <DecisionPanel p={p} />}
          </div>
        )}
      </Card>
      <div className="space-y-4">
        {p?.receipt && <ReceiptCard r={p.receipt} link />}
        {done && (
          <Card className="p-5">
            <h3 className="font-semibold">You’re set up</h3>
            <p className="mt-1 text-sm text-muted">From now on your agent buys on its own, inside these rules. Watch every purchase live in the dashboard.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href={`/app/purchases/${p.purchase_id}`} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-700 px-4 text-sm font-semibold text-white">View execution <ArrowRight className="size-4" /></Link>
              <Link href="/app" className="inline-flex h-10 items-center rounded-xl border border-line px-4 text-sm font-semibold">Dashboard</Link>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
