import Link from 'next/link';
import {
  ArrowRight, Bot, Check, CheckCircle2, ChevronDown, Code2, Coins, FileLock2, Gauge, KeyRound, Layers, LineChart, Lock, PlayCircle, Plug, RefreshCcw, Search, ShieldCheck, Sparkles, Wallet, Zap, ScrollText,
} from 'lucide-react';
import { serverApi } from '@/lib/server';
import { ServiceIcon } from '@/components/service-icon';

export const dynamic = 'force-dynamic';

const FAQ = [
  ['What does QCart do?', 'It lets an AI agent buy the digital services it needs while it works. The agent asks for a capability (for example market data). QCart finds compatible providers, checks prices, identity, risk and your rules, pays the best eligible one in tUSD8 on Aevum and returns a validated result.'],
  ['Which network and currency does it use?', 'Only QDay Aevum Testnet (chain 44005) and the tUSD8 test stablecoin (0x4565…3483, 6 decimals). There is no multi-chain, fiat or real-money support. Test tokens are free from the QDay faucet.'],
  ['Do I approve every payment?', 'No. You authorize a budget once: total, per day and per purchase, plus allowed categories and an expiry. The limits are enforced by a smart contract and a deterministic policy engine. You can require approval above a risk score or amount, and pause or revoke at any time.'],
  ['What stops an agent or provider from overspending or stealing funds?', 'Each agent has its own session key, which can only spend within its on-chain mandate. Every payment goes into escrow bound to one provider, one amount and one quote. Escrowed funds can only be released to that provider or refunded to you. Purchase IDs can be used once, so duplicate payments are impossible.'],
  ['Can I try it without a wallet?', 'Yes. The interactive demo makes real purchases on QDay Aevum Testnet, paid by QCart’s shared demo wallet, so you can watch every step and check the transactions on the explorer. Connect your own wallet when you want your agent to pay with your own test tUSD8.'],
  ['How do providers get paid?', 'Providers keep their existing HTTP API. The Provider Adapter adds an HTTP 402 payment handshake, verifies the escrow on-chain, calls the API and validates the response. Payment is released to the provider’s verified payout address after the result is validated.'],
];

export default async function Home() {
  const [market, network] = await Promise.all([serverApi<any>('/v1/marketplace/services'), serverApi<any>('/v1/network')]);
  const services: any[] = market?.services ?? [];
  const preview = ['meridian-market-data', 'lexicon-sentiment', 'aevum-address-insights'].map((s) => services.find((x) => x.slug === s)).filter(Boolean);
  const shown = preview.length ? preview : services.slice(0, 3);
  const settlement = network?.settlementAddress;

  return (
    <>
      {/* ------------------------------------------------ hero */}
      <section className="hero-glow relative overflow-hidden">
        <div className="grid-fade pointer-events-none absolute inset-0" />
        <div className="relative mx-auto grid max-w-7xl gap-12 px-5 pb-16 pt-14 lg:grid-cols-[1.1fr_0.9fr] lg:pt-20">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700">
              <Layers className="size-3.5" /> Built for the Aevum (QDay) ecosystem
            </span>
            <h1 className="mt-5 text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl lg:text-[58px]">
              Let your AI agents buy the services they need with <span className="text-brand-700">tUSD8&nbsp;on&nbsp;Aevum.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-slate-600">
              Discover, evaluate, and purchase digital services automatically on Aevum — within your spending rules.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/playground" className="inline-flex h-12 items-center gap-2 rounded-xl bg-brand-700 px-6 text-[15px] font-semibold text-white shadow-lg shadow-brand-900/15 hover:bg-brand-800">
                <PlayCircle className="size-5" /> Try Interactive Demo <ArrowRight className="size-4" />
              </Link>
              <Link href="/setup" className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-white px-6 text-[15px] font-semibold hover:border-brand-300">
                <Plug className="size-5 text-brand-700" /> Connect Your Agent
              </Link>
            </div>
            <p className="mt-3 text-sm text-muted">No wallet needed for the demo. Providers: <Link href="/providers" className="font-medium text-brand-700 hover:underline">list your service →</Link></p>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-slate-700">
              {['Real tUSD8 settlement on Aevum Testnet', 'Risk-aware provider selection', 'On-chain budget caps', 'Escrow with refunds'].map((t) => (
                <li key={t} className="flex items-center gap-1.5"><Check className="size-4 text-brand-600" />{t}</li>
              ))}
            </ul>
          </div>

          {/* example flow */}
          <div className="relative">
            <div className="rounded-3xl border border-line bg-white p-5 shadow-xl shadow-brand-900/5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-brand-600" /> Example: research agent</div>
                <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-800">Autonomous</span>
              </div>
              {[
                { icon: Bot, t: 'Research agent needs BTC market data', s: 'It has no data source of its own' },
                { icon: Search, t: 'QCart finds 3 providers', s: 'Live quotes, identity, risk and your rules' },
                { icon: ShieldCheck, t: 'Rejects the cheapest (resells your data)', s: 'Selects Meridian Market Data — risk 8/100' },
                { icon: Coins, t: 'Pays 0.30 tUSD8 into escrow', s: 'Session key, within the on-chain mandate' },
                { icon: CheckCircle2, t: 'Delivers a validated result', s: 'Escrow released · receipt with tx hash' },
              ].map((r, i, a) => (
                <div key={r.t}>
                  <div className="flex items-center gap-3 rounded-2xl border border-line/80 bg-canvas px-3.5 py-3">
                    <div className="rounded-xl bg-white p-2 text-brand-700 ring-1 ring-line"><r.icon className="size-5" /></div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold">{r.t}</div>
                      <div className="text-xs text-muted">{r.s}</div>
                    </div>
                    <CheckCircle2 className="size-5 shrink-0 text-brand-500" />
                  </div>
                  {i < a.length - 1 && <div className="ml-7 h-3 w-px bg-brand-200" />}
                </div>
              ))}
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-brand-800 px-4 py-3 text-white">
                <div className="text-sm">
                  <div className="font-semibold">Settled in tUSD8 on Aevum</div>
                  <div className="text-xs text-brand-100">Chain 44005 · verifiable on the QDay explorer</div>
                </div>
                <Coins className="size-6 text-brand-200" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ how it works */}
      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-7xl px-5 py-16">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-bold tracking-tight">How it works</h2>
            <p className="mt-2 text-muted">From request to result in four automatic steps. The agent keeps working; you never pick providers by hand.</p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-4">
            {[
              { icon: Search, t: 'Discover', d: 'Finds services that offer the needed capability and requests live, signed quotes.' },
              { icon: ShieldCheck, t: 'Evaluate', d: 'Scores identity, measured reliability, price and risk. Applies your rules before ranking.' },
              { icon: Wallet, t: 'Pay', d: 'Locks tUSD8 in escrow on Aevum with the agent’s scoped session key. Never more than allowed.' },
              { icon: CheckCircle2, t: 'Get result', d: 'Validates the output (schema, freshness, injection checks), releases payment, returns a receipt.' },
            ].map((s, i) => (
              <div key={s.t} className="rounded-2xl border border-line p-5">
                <div className="flex items-center gap-3">
                  <span className="flex size-7 items-center justify-center rounded-full bg-brand-700 text-xs font-bold text-white">{i + 1}</span>
                  <s.icon className="size-5 text-brand-700" />
                </div>
                <h3 className="mt-4 font-semibold">{s.t}</h3>
                <p className="mt-1 text-sm text-muted">{s.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ buyer setup */}
      <section className="mx-auto max-w-7xl px-5 py-16">
        <div className="grid items-center gap-10 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <h2 className="text-3xl font-bold tracking-tight">Connect your agent in three steps</h2>
            <p className="mt-2 text-muted">Works with any agent that can make an HTTP request or speak MCP. No SDK to install.</p>
            <Link href="/setup" className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-brand-700 px-5 text-sm font-semibold text-white hover:bg-brand-800">Start setup <ArrowRight className="size-4" /></Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { icon: Plug, t: 'Connect agent', d: 'Name it, choose REST or MCP, get a scoped API key and test the connection.' },
              { icon: ShieldCheck, t: 'Set spending rules', d: 'Budget, daily and per-purchase caps, categories, expiry. Sign one on-chain mandate.' },
              { icon: Zap, t: 'First purchase', d: 'Run a real purchase on Aevum Testnet and get a receipt with the transaction hash.' },
            ].map((s, i) => (
              <div key={s.t} className="rounded-2xl border border-line bg-white p-5">
                <div className="flex items-center justify-between">
                  <s.icon className="size-6 text-brand-700" />
                  <span className="text-xs font-semibold text-muted">Step {i + 1}</span>
                </div>
                <h3 className="mt-4 font-semibold">{s.t}</h3>
                <p className="mt-1 text-sm text-muted">{s.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ marketplace preview */}
      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-7xl px-5 py-16">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-brand-700">Marketplace</p>
              <h2 className="mt-1 text-3xl font-bold tracking-tight">Agent-ready services, priced in tUSD8</h2>
            </div>
            <Link href="/marketplace" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">Browse all services <ArrowRight className="size-4" /></Link>
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {shown.length ? (
              shown.map((s: any) => (
                <Link key={s.id} href={`/marketplace/${s.slug}`} className="group rounded-2xl border border-line p-5 transition hover:border-brand-300 hover:shadow-lg hover:shadow-brand-900/5">
                  <div className="flex items-start justify-between">
                    <ServiceIcon category={s.category} />
                    {s.provider.is_demo && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Demo provider</span>}
                  </div>
                  <h3 className="mt-4 font-semibold group-hover:text-brand-800">{s.name}</h3>
                  <p className="mt-1 line-clamp-2 text-sm text-muted">{s.description}</p>
                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-lg font-bold">{s.price} <span className="text-sm font-medium text-muted">tUSD8 / request</span></span>
                    <span className="text-xs font-medium text-violet-700">Aevum Testnet</span>
                  </div>
                </Link>
              ))
            ) : (
              <p className="text-sm text-muted md:col-span-3">The marketplace API is not reachable right now. Start the server to see live services.</p>
            )}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ provider adapter */}
      <section className="mx-auto max-w-7xl px-5 py-16">
        <div className="grid items-center gap-10 rounded-3xl border border-line bg-white p-8 lg:grid-cols-2 lg:p-12">
          <div>
            <p className="text-sm font-semibold text-brand-700">Provider Adapter</p>
            <h2 className="mt-1 text-3xl font-bold tracking-tight">Make your API purchasable by AI agents</h2>
            <p className="mt-3 text-muted">Accept tUSD8 on Aevum without rebuilding your API. The adapter adds an HTTP 402 payment handshake, verifies the on-chain escrow, calls your endpoint with your stored credential, validates the response and releases your payment.</p>
            <Link href="/providers" className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-brand-700 px-5 text-sm font-semibold text-white hover:bg-brand-800">List your service <ArrowRight className="size-4" /></Link>
          </div>
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
            {[
              { icon: Code2, t: 'Your existing API', s: 'unchanged' },
              { icon: Layers, t: 'Provider Adapter', s: '402 · escrow check · validation', hl: true },
              { icon: Coins, t: 'tUSD8-enabled service', s: 'discoverable by agents' },
            ].map((b, i, a) => (
              <div key={b.t} className="flex flex-1 items-center gap-3 sm:flex-col">
                <div className={`w-full rounded-2xl border p-4 text-center ${b.hl ? 'border-brand-300 bg-brand-50' : 'border-line bg-canvas'}`}>
                  <b.icon className="mx-auto size-6 text-brand-700" />
                  <div className="mt-2 text-sm font-semibold">{b.t}</div>
                  <div className="text-xs text-muted">{b.s}</div>
                </div>
                {i < a.length - 1 && <ArrowRight className="size-5 shrink-0 rotate-90 text-brand-500 sm:rotate-0" />}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ security */}
      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-7xl px-5 py-16">
          <h2 className="text-3xl font-bold tracking-tight">You stay in control</h2>
          <p className="mt-2 max-w-2xl text-muted">AI can recommend. Deterministic policies and a smart contract decide what is allowed.</p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { icon: KeyRound, t: 'Scoped session keys', d: 'Each agent gets its own key. It can only sign purchases inside its mandate. Your wallet key never leaves your wallet.' },
              { icon: Gauge, t: 'On-chain spending caps', d: 'Total budget, per-transaction and daily caps, and expiry are enforced by the settlement contract, not just the app.' },
              { icon: FileLock2, t: 'Escrow with refunds', d: 'Funds are released only after the result passes validation. Failed or malicious deliveries are refunded on-chain.' },
              { icon: Lock, t: 'Revoke instantly', d: 'Pause an agent or revoke its mandate on-chain. Further settlement is impossible, even with the session key.' },
              { icon: ShieldCheck, t: 'Injection & SSRF defence', d: 'Provider output is untrusted data. Instruction-like content is quarantined; outbound calls are allow-listed and size-capped.' },
              { icon: ScrollText, t: 'Verifiable audit trail', d: 'Every decision, rejection, payment and refund is recorded with explorer links and a result hash.' },
            ].map((f) => (
              <div key={f.t} className="rounded-2xl border border-line p-5">
                <f.icon className="size-6 text-brand-700" />
                <h3 className="mt-3 font-semibold">{f.t}</h3>
                <p className="mt-1 text-sm text-muted">{f.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ QDay / tUSD8 */}
      <section className="mx-auto max-w-7xl px-5 py-16">
        <div className="grid gap-8 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-bold tracking-tight">Why tUSD8 on Aevum?</h2>
            <ul className="mt-5 space-y-3 text-sm">
              {[
                'Stable unit of account: agents budget in dollars, not volatile gas tokens.',
                'Fast, low-cost testnet settlement that anyone can verify on the QDay explorer.',
                'EVM-compatible: standard Solidity contracts, wallets and tooling work as they are.',
                'Programmable: budgets, escrow and revocation are contract rules, not promises.',
              ].map((t) => (
                <li key={t} className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-brand-600" />{t}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-2xl border border-line bg-white p-5 font-mono text-[13px]">
            {[
              ['Network', 'QDay Aevum Testnet'],
              ['Chain ID', '44005'],
              ['Payment token', 'tUSD8 (6 decimals)'],
              ['tUSD8 contract', '0x456569838f1d43009A91ebA4263147Afd7233483'],
              ['Settlement contract', settlement ?? 'configured at deployment'],
              ['Explorer', 'explorer-test.qday.info'],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b border-line py-2.5 last:border-0">
                <span className="text-muted">{k}</span>
                <span className="break-all text-right font-semibold">{v}</span>
              </div>
            ))}
            <a href="https://faucet.qday.info/en" target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 font-sans text-sm font-semibold text-brand-700 hover:underline">Get test tUSD8 from the faucet <ArrowRight className="size-4" /></a>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ final CTA */}
      <section className="mx-auto max-w-7xl px-5 pb-16">
        <div className="overflow-hidden rounded-3xl bg-brand-800 px-8 py-12 text-white lg:px-14">
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div>
              <h2 className="text-3xl font-bold tracking-tight">See an agent buy a service in under a minute.</h2>
              <p className="mt-2 text-brand-100">Run the interactive demo — no wallet, no sign-up.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/playground" className="inline-flex h-12 items-center gap-2 rounded-xl bg-white px-6 font-semibold text-brand-800 hover:bg-brand-50"><PlayCircle className="size-5" /> Try Interactive Demo</Link>
              <Link href="/setup" className="inline-flex h-12 items-center gap-2 rounded-xl border border-white/30 px-6 font-semibold hover:bg-white/10">Connect Your Agent</Link>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ FAQ */}
      <section className="border-t border-line bg-white">
        <div className="mx-auto max-w-3xl px-5 py-16">
          <h2 className="text-3xl font-bold tracking-tight">Frequently asked questions</h2>
          <div className="mt-8 divide-y divide-line rounded-2xl border border-line">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                  {q}
                  <ChevronDown className="size-4 shrink-0 text-muted transition group-open:rotate-180" />
                </summary>
                <p className="mt-2 text-sm text-muted">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@graph': [
              { '@type': 'SoftwareApplication', name: 'QCart', applicationCategory: 'DeveloperApplication', operatingSystem: 'Web', description: 'AI agent service marketplace and autonomous purchasing engine settled in tUSD8 on QDay Aevum Testnet.', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } },
              { '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
            ],
          }),
        }}
      />
    </>
  );
}
