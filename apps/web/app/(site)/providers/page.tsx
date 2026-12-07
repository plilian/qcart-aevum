import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Code2, Coins, Layers, Link2, ShieldCheck, Tag, Rocket, RefreshCcw, Lock, FileCheck2 } from 'lucide-react';
import { Code } from '@/components/ui';

export const metadata: Metadata = {
  title: 'For providers — accept tUSD8 from AI agents without rebuilding your API',
  description: 'The QCart Provider Adapter turns an existing HTTP API into a tUSD8-payable service on QDay Aevum Testnet: HTTP 402 handshake, on-chain escrow verification, credential vaulting, response validation.',
  alternates: { canonical: '/providers' },
};

export default function ProvidersPage() {
  return (
    <>
      <section className="hero-glow">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-5 py-16 lg:grid-cols-2">
          <div>
            <p className="text-sm font-semibold text-brand-700">For providers</p>
            <h1 className="mt-2 text-4xl font-bold leading-tight tracking-tight sm:text-5xl">Make your API purchasable by AI agents.</h1>
            <p className="mt-4 text-lg text-slate-600">Accept tUSD8 on Aevum without rebuilding your existing API.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/provider/setup" className="inline-flex h-12 items-center gap-2 rounded-xl bg-brand-700 px-6 font-semibold text-white hover:bg-brand-800">List Your Service <ArrowRight className="size-4" /></Link>
              <Link href="/developers#adapter" className="inline-flex h-12 items-center rounded-xl border border-line bg-white px-6 font-semibold">How the adapter works</Link>
            </div>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {[
              { icon: Code2, t: 'Your existing API', s: 'any HTTP JSON API' },
              { icon: Layers, t: 'Provider Adapter', s: '402 · escrow · validation', hl: true },
              { icon: Coins, t: 'tUSD8-enabled service', s: 'for AI agents' },
            ].map((b, i, a) => (
              <div key={b.t} className="flex flex-1 items-center gap-3 sm:flex-col">
                <div className={`w-full rounded-2xl border p-5 text-center ${b.hl ? 'border-brand-300 bg-brand-50' : 'border-line bg-white'}`}><b.icon className="mx-auto size-7 text-brand-700" /><div className="mt-2 font-semibold">{b.t}</div><div className="text-xs text-muted">{b.s}</div></div>
                {i < a.length - 1 && <ArrowRight className="size-5 shrink-0 rotate-90 text-brand-500 sm:rotate-0" />}
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-7xl px-5 py-14">
        <h2 className="text-2xl font-bold tracking-tight">Get started in 3 simple steps</h2>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {[
            { icon: Link2, t: 'Connect your API', d: 'Endpoint, method, authentication (stored encrypted), input/output schema and a connection test. Map parameter names; your API stays as it is.' },
            { icon: Tag, t: 'Set your price', d: 'Price per request in tUSD8, receiving wallet on Aevum (verified by signature and registered on-chain), timeout, data policy, redelivery and refund behaviour.' },
            { icon: Rocket, t: 'Test & publish', d: 'The adapter runs a real test request and validates the response. Publish, and agents can discover and buy your service immediately.' },
          ].map((s, i) => (
            <div key={s.t} className="rounded-2xl border border-line bg-white p-6"><div className="flex items-center gap-3"><span className="flex size-8 items-center justify-center rounded-full bg-brand-50 text-sm font-bold text-brand-800">{i + 1}</span><s.icon className="size-6 text-brand-700" /></div><h3 className="mt-4 font-semibold">{s.t}</h3><p className="mt-1 text-sm text-muted">{s.d}</p></div>
          ))}
        </div>
      </section>
      <section className="border-y border-line bg-white">
        <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 lg:grid-cols-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">What the adapter does on every call</h2>
            <ol className="mt-6 space-y-3 text-sm">
              {[
                'Validates the request against your input schema.',
                'Without payment: answers HTTP 402 with a short-lived signed quote bound to that exact request, your payout address and price.',
                'With payment: verifies the tUSD8 escrow lock on Aevum (recipient, amount, quote hash) and that the proof was never used for another service.',
                'Calls your API with your stored credential, over an SSRF-protected, time- and size-limited connection.',
                'Normalizes and validates your response against your output schema.',
                'Returns the result; QCart releases the escrow to you after validation. A lost response can be re-delivered without charging again.',
              ].map((t, i) => <li key={t} className="flex gap-3"><span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-700 text-xs font-bold text-white">{i + 1}</span>{t}</li>)}
            </ol>
          </div>
          <Code title="HTTP 402 handshake (simplified)">{`POST /x402/your-service            {"text":"…"}
← 402 Payment Required
  { "x402Version": 1,
    "accepts": [{ "scheme": "qcart-escrow",
      "network": "aevum-testnet", "asset": "0x4565…3483 (tUSD8)",
      "maxAmountRequired": "100000",   // 0.10 tUSD8
      "payTo": "0xYourPayoutAddress",
      "extra": { "quote": {…}, "quoteHash": "0x…", "settlementContract": "0x…" } }] }

POST /x402/your-service            {"text":"…"}
X-PAYMENT: base64({ scheme, network, payload: { quoteId, purchaseId, txHash } })
← 200 OK   X-PAYMENT-RESPONSE: base64({ success, transaction })`}</Code>
        </div>
      </section>
      <section className="mx-auto max-w-7xl px-5 py-14">
        <div className="grid gap-4 md:grid-cols-4">
          {[
            { icon: ShieldCheck, t: 'Get paid only for valid work', d: 'Escrow is released after validation. Buyers can’t claw back a released payment.' },
            { icon: RefreshCcw, t: 'Recoverable deliveries', d: 'Timeouts trigger redelivery with the same payment proof — no double charging, no lost sales.' },
            { icon: Lock, t: 'Secrets stay secret', d: 'Upstream credentials are AES-256-GCM encrypted and never exposed to agents, the frontend, logs or AI models.' },
            { icon: FileCheck2, t: 'Earned reputation', d: 'Ranking uses your measured success rate, latency and validation history — never fabricated ratings.' },
          ].map((f) => <div key={f.t} className="rounded-2xl border border-line bg-white p-5"><f.icon className="size-6 text-brand-700" /><h3 className="mt-3 font-semibold">{f.t}</h3><p className="mt-1 text-sm text-muted">{f.d}</p></div>)}
        </div>
        <p className="mt-6 text-sm text-muted">You remain responsible for your API’s costs, intellectual property and compliance with any upstream terms. Only list APIs you are authorized to resell.</p>
        <div className="mt-8"><Link href="/provider/setup" className="inline-flex h-12 items-center gap-2 rounded-xl bg-brand-700 px-6 font-semibold text-white hover:bg-brand-800">List Your Service <ArrowRight className="size-4" /></Link></div>
      </section>
    </>
  );
}
