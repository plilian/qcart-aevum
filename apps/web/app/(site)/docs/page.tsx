import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Documentation — architecture, security, testnet and limitations',
  description: 'How QCart works: modular architecture, purchase state machine, AgentRouterSettlement contract, trust boundaries, threat model, known limitations and roadmap.',
  alternates: { canonical: '/docs' },
};

function Box({ t, s, hl }: { t: string; s?: string; hl?: boolean }) {
  return (
    <div className={`rounded-xl border px-3 py-2 text-center text-xs ${hl ? 'border-brand-300 bg-brand-50' : 'border-line bg-white'}`}>
      <div className="font-semibold text-ink">{t}</div>
      {s && <div className="text-[11px] text-muted">{s}</div>}
    </div>
  );
}

export default function DocsPage() {
  return (
    <div className="mx-auto max-w-5xl px-5 py-12">
      <p className="text-sm font-semibold text-brand-700">Documentation</p>
      <h1 className="mt-1 text-4xl font-bold tracking-tight">How QCart works</h1>
      <p className="mt-3 max-w-3xl text-slate-700">QCart enables existing digital services to accept tUSD8 on Aevum and allows AI agents to discover, evaluate, purchase and use those services autonomously under human-defined spending and security controls. The full documentation lives in the repository’s <code>docs/</code> folder; this page summarizes it.</p>

      <section className="mt-12">
        <h2 className="text-2xl font-bold tracking-tight">Architecture</h2>
        <p className="mt-2 text-slate-700">A modular monolith (Fastify + TypeScript + PostgreSQL) with clear internal boundaries, a Next.js frontend, a stateless MCP gateway and one Solidity contract on Aevum Testnet.</p>
        <div className="mt-6 space-y-3 rounded-2xl border border-line bg-canvas p-5">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4"><Box t="External AI agents" s="REST · HMAC optional" /><Box t="MCP clients" s="stdio / streamable HTTP" /><Box t="Web app" s="owners & providers" /><Box t="Owner wallet" s="signs mandate" /></div>
          <div className="text-center text-xs text-muted">↓ scoped API key · session cookie · wallet signature</div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4"><Box t="REST API Gateway" /><Box t="MCP Gateway" /><Box t="Auth & Authorization" s="SIWE-style, scopes" /><Box t="Rate limiting" /></div>
          <div className="rounded-xl border border-brand-200 bg-white p-3">
            <div className="mb-2 text-center text-xs font-semibold text-brand-800">Execution Orchestrator (persistent state machine)</div>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
              <Box t="Intent Engine" /><Box t="Task Planner" s="reuse cache" /><Box t="Discovery" /><Box t="Trust & Reputation" /><Box t="Risk Engine" s="0–100 + hard blocks" />
              <Box t="Policy Engine" s="deterministic" hl /><Box t="Decision Engine" s="weighted ranking" /><Box t="Budget Manager" s="atomic reservations" hl /><Box t="Payment Engine" s="EIP-712 + relayer" hl /><Box t="Recovery Engine" />
              <Box t="Result Validation" s="schema · injection" /><Box t="Performance Intel." /><Box t="Audit & Observability" /><Box t="Provider Adapter" s="HTTP 402 · SSRF guard" hl /><Box t="Registries" s="agents · providers · services" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3"><Box t="PostgreSQL / PGlite" s="state, idempotency, audit" /><Box t="AgentRouterSettlement" s="QDay Aevum Testnet · tUSD8" hl /><Box t="Provider APIs" s="unchanged, behind the adapter" /></div>
        </div>
      </section>

      <section className="mt-12 grid gap-8 md:grid-cols-2">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Purchase states</h2>
          <p className="mt-2 text-sm text-slate-700"><code>created → planning → discovering → evaluating → provider_selected → [awaiting_authorization] → budget_reserved → payment_submitted → payment_pending → payment_confirmed → service_executing → result_validating → completed</code>, plus <code>recovering</code>, <code>blocked</code>, <code>failed</code> and <code>cancelled</code>. Every transition is persisted before its side effect. Payment success, delivery success and validation success are tracked separately.</p>
        </div>
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Settlement contract</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
            <li><strong>Mandates:</strong> owner → one session key, total / per-tx / daily caps, expiry, optional recipient allowlist, revocation, limit updates, EIP-2612 permit path.</li>
            <li><strong>Escrow:</strong> <code>lockPayment</code> (operator + session-key EIP-712 signature), <code>releasePayment</code>, <code>refundPayment</code>, payer <code>reclaimExpired</code> after the window.</li>
            <li><strong>Safety:</strong> unique purchase ids forever, registered payee list (confirmation of payee), pause for new locks, OpenZeppelin SafeERC20, ReentrancyGuard, Ownable2Step. 30 Foundry tests.</li>
          </ul>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-bold tracking-tight">Trust boundaries & security</h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {[
            ['Untrusted inputs', 'Agent requests, provider descriptions and metadata, quotes from outside, LLM output and provider responses are all treated as untrusted and validated against strict schemas.'],
            ['AI vs. authorization', 'The optional LLM only converts free text into a structured intent. Eligibility, ranking inputs, budgets and payments are decided by deterministic code and the contract. The LLM never sees keys or credentials.'],
            ['Keys', 'Owner keys never leave the owner’s wallet. Session keys and upstream credentials are AES-256-GCM encrypted at rest. The relayer can only submit actions that a session key signed, inside an owner mandate.'],
            ['Money movement', 'Escrowed funds can only go to the bound, registered recipient or back to the payer. Duplicate settlement is impossible on-chain; idempotency keys and proof binding prevent it off-chain.'],
            ['Outbound calls', 'SSRF guard with connect-time IP checks (defeats DNS rebinding), no redirects, timeouts, response size caps, host allowlist only for local demo providers.'],
            ['Prompt injection', 'Provider output containing instruction-like or secret-like content is quarantined, refunded and recorded. Results are returned to agents as data with an explicit “untrusted” note.'],
          ].map(([t, d]) => <div key={t} className="rounded-2xl border border-line bg-white p-5"><h3 className="font-semibold">{t}</h3><p className="mt-1 text-sm text-muted">{d}</p></div>)}
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-bold tracking-tight">QDay integrations: what is native and what is a fallback</h2>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-white">
          <table className="w-full text-left text-sm"><thead className="bg-canvas text-xs text-muted"><tr><th className="px-4 py-2.5">Capability</th><th className="px-4 py-2.5">Status at build time</th><th className="px-4 py-2.5">What QCart does</th></tr></thead>
            <tbody className="divide-y divide-line">
              {[
                ['Aevum Testnet + tUSD8', 'Live, verified (chain 44005, tUSD8 6 decimals)', 'All settlement in tUSD8 on Aevum Testnet'],
                ['Session keys / spending limits', 'Announced; no public API or contract addresses', 'Project-deployed AgentRouterSettlement mandates (EVM fallback)'],
                ['x402 facilitator', 'Announced as live; endpoint not documented', 'Own HTTP 402 scheme (qcart-escrow) in the Provider Adapter'],
                ['ERC-4337 + stablecoin paymaster', 'Announced; no bundler/paymaster endpoints', 'Relayer pays tQDAY gas (owner never needs gas for purchases)'],
                ['ERC-8004 registries', 'No addresses published for Aevum Testnet', 'Signed payout verification + on-chain payee registry'],
                ['tUSD8 permit / EIP-3009', 'Supported by the token contract', 'createMandateWithPermit for one-transaction authorization'],
              ].map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i} className="px-4 py-2.5">{c}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">Custom fallbacks are never presented as official QDay features.</p>
      </section>

      <section className="mt-12 grid gap-8 md:grid-cols-2">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Known limitations</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
            <li>Testnet only; test tokens have no value. No mainnet deployment.</li>
            <li>Demo providers are operated by this project; market data is labelled fixture data unless live mode is enabled.</li>
            <li>Session keys are custodial (held encrypted by QCart) to keep agent integration to one HTTP call; bring-your-own session keys are on the roadmap.</li>
            <li>One relayer key acts as contract operator and admin in the hackathon deployment; production would split these and use a multisig.</li>
            <li>Single-instance execution leases; horizontal scaling needs a shared job queue.</li>
            <li>Task planning supports single-capability tasks and result reuse; multi-step plans are limited to what the bundled agents orchestrate.</li>
            <li>Reputation starts empty and is built only from real paid deliveries.</li>
          </ul>
        </div>
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Business model & path to mainnet</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
            <li>Marketplace take rate on settled purchases (e.g. 2–5%), collected at release.</li>
            <li>Managed Provider Adapter hosting and analytics for API providers.</li>
            <li>Advanced policies, team controls and audit exports for agent operators.</li>
            <li>Roadmap: switch to QDay native session keys, paymaster and x402 facilitator when their APIs are published; ERC-8004 identity and reputation; BYO session keys; multi-step planning; mainnet (QDay chain 44002) after audit.</li>
          </ul>
        </div>
      </section>

      <section className="mt-12 rounded-2xl border border-line bg-white p-6">
        <h2 className="text-xl font-bold tracking-tight">Next steps</h2>
        <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold">
          <Link href="/playground" className="text-brand-700 hover:underline">Run the interactive demo →</Link>
          <Link href="/developers" className="text-brand-700 hover:underline">Integrate an agent →</Link>
          <Link href="/providers" className="text-brand-700 hover:underline">List a service →</Link>
          <a href="/api/openapi.json" className="text-brand-700 hover:underline">OpenAPI →</a>
        </div>
      </section>
    </div>
  );
}
