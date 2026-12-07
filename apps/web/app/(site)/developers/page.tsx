import type { Metadata } from 'next';
import Link from 'next/link';
import { serverApi } from '@/lib/server';
import { Code } from '@/components/ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Developers — REST API, MCP and agent integration',
  description: 'Integrate autonomous tUSD8 purchasing into any AI agent with one REST call or an MCP server. Authentication, idempotency, errors, payment recovery and Aevum Testnet configuration.',
  alternates: { canonical: '/developers' },
};

const SECTIONS = [
  ['quick-start', 'Quick start'],
  ['rest', 'REST API'],
  ['mcp', 'MCP'],
  ['auth', 'Authentication'],
  ['agent-setup', 'Agent setup'],
  ['examples', 'Purchase examples'],
  ['errors', 'Error handling'],
  ['recovery', 'Payment recovery'],
  ['adapter', 'Provider Adapter'],
  ['testnet', 'Testnet configuration'],
  ['contracts', 'Contract addresses'],
];

export default async function DevelopersPage() {
  const net = await serverApi<any>('/v1/network');
  const ex = net?.explorerUrl;
  return (
    <div className="mx-auto grid max-w-7xl gap-10 px-5 py-12 lg:grid-cols-[220px_1fr]">
      <aside className="hidden lg:block">
        <nav className="sticky top-24 space-y-1 text-sm" aria-label="On this page">
          {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} className="block rounded-lg px-3 py-1.5 text-muted hover:bg-black/[0.03] hover:text-ink">{label}</a>)}
          <a href="/api/openapi.json" className="block rounded-lg px-3 py-1.5 font-semibold text-brand-700">OpenAPI JSON ↗</a>
        </nav>
      </aside>
      <article className="min-w-0 space-y-14 [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:tracking-tight [&_p]:text-[15px] [&_p]:text-slate-700">
        <header>
          <p className="text-sm font-semibold text-brand-700">Developers</p>
          <h1 className="mt-1 text-4xl font-bold tracking-tight">Add autonomous purchasing to your agent</h1>
          <p className="mt-3 max-w-2xl">One HTTP call runs the whole workflow: discover → quote → trust & risk → policy → rank → reserve budget → pay tUSD8 into escrow on Aevum → deliver → validate → settle → receipt. No SDK required.</p>
        </header>

        <section id="quick-start" className="space-y-4">
          <h2>Quick start</h2>
          <ol className="list-decimal space-y-1.5 pl-5 text-[15px] text-slate-700">
            <li><Link href="/setup" className="font-semibold text-brand-700">Connect an agent</Link> to get a scoped API key (shown once).</li>
            <li>Set spending rules and sign the on-chain mandate (or use the shared demo wallet).</li>
            <li>Call <code>POST /v1/purchases</code> whenever your agent needs a capability it lacks.</li>
          </ol>
          <Code title="bash">{`export QCART_URL=http://localhost:4000      # or your deployment
export QCART_API_KEY=qc_sk_...

curl -s -X POST $QCART_URL/v1/purchases \\
  -H "Authorization: Bearer $QCART_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "capability": "market_data",
    "input": { "asset": "BTC", "currency": "USD" },
    "max_budget": "0.50",
    "optimization": "best_value",
    "idempotency_key": "research-task-42-btc"
  }'`}</Code>
          <p>The response contains the purchase id and status, the selected provider, a decision explanation (alternatives and rejected providers with reasons), the risk assessment, amount spent, remaining budget, the validated result, transaction hashes and a receipt.</p>
        </section>

        <section id="rest" className="space-y-4">
          <h2>REST API</h2>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-canvas text-xs text-muted"><tr>{['Operation', 'Endpoint', 'Scope'].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {[
                  ['purchase_service', 'POST /v1/purchases', 'purchase'],
                  ['get_purchase_status', 'GET /v1/purchases/:id', 'read'],
                  ['get_result', 'GET /v1/purchases/:id/result', 'read'],
                  ['get_receipt', 'GET /v1/purchases/:id/receipt', 'read'],
                  ['recover', 'POST /v1/purchases/:id/recover', 'purchase'],
                  ['discover_services', 'GET /v1/services?capability=&category=&max_price=', 'discover'],
                  ['compare_providers', 'POST /v1/services/compare', 'discover'],
                  ['evaluate_provider', 'GET /v1/services/:id/evaluate', 'discover'],
                  ['get_budget', 'GET /v1/budget', 'read'],
                  ['get_agent_policy', 'GET /v1/policy', 'read'],
                  ['test connection', 'GET /v1/agent/me', 'read'],
                ].map(([a, b, c]) => <tr key={a}><td className="px-4 py-2.5 font-mono text-[13px]">{a}</td><td className="px-4 py-2.5 font-mono text-[13px]">{b}</td><td className="px-4 py-2.5">{c}</td></tr>)}
              </tbody>
            </table>
          </div>
          <p>Request fields: <code>capability</code> + <code>input</code> (structured, preferred) or <code>task</code> (natural language, parsed deterministically or by the optional LLM with strict schema validation), <code>max_budget</code>, <code>optimization</code> (<code>best_value</code> · <code>lowest_cost</code> · <code>fastest</code>), <code>idempotency_key</code>, optional <code>max_latency_ms</code>, <code>service_id</code>, <code>reuse_recent_result</code>, <code>wait</code> (default true) and <code>simulate</code>. Full schema: <a className="font-semibold text-brand-700" href="/api/openapi.json">OpenAPI</a>.</p>
        </section>

        <section id="mcp" className="space-y-4">
          <h2>MCP</h2>
          <p>The MCP server exposes the same operations as tools: <code>purchase_service</code>, <code>discover_services</code>, <code>compare_providers</code>, <code>evaluate_provider</code>, <code>get_purchase_status</code>, <code>get_result</code>, <code>get_receipt</code>, <code>get_budget</code>, <code>get_agent_policy</code>. It is stateless and uses only the agent’s scoped key.</p>
          <Code title="claude_desktop_config.json (stdio)">{`{
  "mcpServers": {
    "qcart": {
      "command": "npx",
      "args": ["tsx", "/path/to/qcart/packages/mcp/src/index.ts"],
      "env": {
        "QCART_API_URL": "http://localhost:4000",
        "QCART_API_KEY": "qc_sk_..."
      }
    }
  }
}`}</Code>
          <Code title="Streamable HTTP transport">{`npm run start -w packages/mcp -- --http --port 4300
# MCP endpoint: http://localhost:4300/mcp   (send Authorization: Bearer qc_sk_...)`}</Code>
        </section>

        <section id="auth" className="space-y-4">
          <h2>Authentication</h2>
          <p>Send the agent API key as <code>Authorization: Bearer qc_sk_…</code>. Keys are scoped (<code>purchase</code>, <code>discover</code>, <code>read</code>), expire (≤ 90 days), are stored as SHA-256 hashes, and stop working the moment the owner revokes them. Owners can additionally require HMAC request signatures:</p>
          <Code title="HMAC request signing">{`timestamp = unix seconds (must be within ±300 s)
signature = hex(HMAC_SHA256(signing_secret, timestamp + "." + raw_request_body))

X-QCart-Timestamp: 1796480000
X-QCart-Signature: 5f2c…`}</Code>
          <p>Owners sign in with their wallet (a message signature, never a transaction). Spending is authorized by an on-chain mandate the owner signs from their own wallet.</p>
        </section>

        <section id="agent-setup" className="space-y-4">
          <h2>Agent setup</h2>
          <p>Each agent gets its own <strong>session key</strong> (generated and encrypted server-side). The owner’s mandate authorizes only that key, with a total budget, per-transaction and daily caps and an expiry. For every purchase the session key signs an EIP-712 <code>PurchaseAuthorization</code> bound to one purchase id, recipient, amount and quote hash; the relayer submits it and pays gas. Neither key alone can move funds, and together they cannot exceed the mandate.</p>
        </section>

        <section id="examples" className="space-y-4">
          <h2>Purchase examples</h2>
          <p>Working research agents ship in <code>examples/</code> and run in the test suite.</p>
          <Code title="TypeScript (fetch, no SDK)">{`const res = await fetch(\`\${process.env.QCART_URL}/v1/purchases\`, {
  method: 'POST',
  headers: { authorization: \`Bearer \${process.env.QCART_API_KEY}\`, 'content-type': 'application/json' },
  body: JSON.stringify({
    capability: 'market_data',
    input: { asset: 'ETH', currency: 'USD' },
    max_budget: '0.50',
    idempotency_key: \`task-\${taskId}-eth\`,   // stable per need: retries never pay twice
  }),
});
const p = await res.json();
if (p.status === 'completed') useData(p.result);          // validated, untrusted data
else if (p.status === 'awaiting_authorization') waitForOwner(p.purchase_id);
else reportGap(p.error?.message);                          // blocked/failed: no payment was made`}</Code>
          <Code title="Python (standard library)">{`import json, urllib.request
req = urllib.request.Request(f"{URL}/v1/purchases", method="POST",
    headers={"authorization": f"Bearer {KEY}", "content-type": "application/json"},
    data=json.dumps({"capability": "market_data", "input": {"asset": "SOL", "currency": "USD"},
                     "max_budget": "0.50", "idempotency_key": "task-7-sol"}).encode())
purchase = json.load(urllib.request.urlopen(req, timeout=90))
print(purchase["status"], purchase["selected_provider"], purchase["result"])`}</Code>
          <Code title="Run the bundled agents">{`npm run agent:ts -- "Write a market brief on BTC and ETH"
QCART_API_KEY=qc_sk_... python3 examples/agent-python/research_agent.py "Brief me on SOL"`}</Code>
        </section>

        <section id="errors" className="space-y-4">
          <h2>Error handling</h2>
          <p>Errors use one envelope: <code>{'{"error": {"code", "message", "details?"}}'}</code>. A purchase that is evaluated but not allowed returns HTTP 200 with <code>status: "blocked"</code> and the reasons — and no payment.</p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm"><tbody className="divide-y divide-line">
              {[
                ['401 UNAUTHORIZED', 'Unknown, expired or revoked key; missing/invalid HMAC signature'],
                ['403 FORBIDDEN', 'Credential lacks the scope, or agent_id mismatch'],
                ['400 VALIDATION_ERROR', 'Malformed request (details list each field)'],
                ['409 IDEMPOTENCY_CONFLICT', 'idempotency_key reused with a different request'],
                ['429 RATE_LIMITED', 'Slow down (per key and per IP)'],
                ['status: blocked · NO_ELIGIBLE_PROVIDER', 'Every provider failed a security/policy check (see decision.rejected)'],
                ['status: blocked · POLICY_BLOCKED', 'Paused/revoked agent, expired authorization, on-chain mandate revoked or limit reached'],
                ['status: blocked · INSUFFICIENT_BUDGET', 'Budget or daily limit would be exceeded'],
                ['status: awaiting_authorization', 'Owner review required by policy (risk or amount threshold)'],
                ['status: failed', 'Delivery could not be completed; escrow refunded (see payment.transactions)'],
              ].map(([a, b]) => <tr key={a}><td className="whitespace-nowrap px-4 py-2.5 font-mono text-[13px]">{a}</td><td className="px-4 py-2.5">{b}</td></tr>)}
            </tbody></table>
          </div>
        </section>

        <section id="recovery" className="space-y-4">
          <h2>Payment recovery</h2>
          <ul className="list-disc space-y-1.5 pl-5 text-[15px] text-slate-700">
            <li><strong>Unknown transaction status:</strong> the on-chain escrow, keyed by a deterministic purchase id, is checked before anything else. QCart never pays again while a payment is uncertain.</li>
            <li><strong>Payment confirmed, response lost:</strong> call <code>POST /v1/purchases/:id/recover</code> (or just retry with the same idempotency key). The adapter re-delivers using the original proof; no new charge.</li>
            <li><strong>Provider timeout / invalid output:</strong> bounded redelivery with the same proof, then an on-chain escrow refund and a fallback to the next eligible provider. Refunded charges do not count against the budget.</li>
            <li><strong>Malicious output:</strong> quarantined (never returned to the agent), refunded, recorded as a security incident against the provider.</li>
            <li><strong>Restarts:</strong> every state transition is persisted; a recovery worker resumes non-terminal purchases.</li>
          </ul>
        </section>

        <section id="adapter" className="space-y-4">
          <h2>Provider Adapter</h2>
          <p>Each published service is reachable at <code>POST /x402/:service</code>. Without <code>X-PAYMENT</code> it answers HTTP 402 with x402-style payment requirements and a signed quote bound to the request body. With a payment header it verifies the escrow on-chain (recipient, amount, quote hash, lock time), binds the proof to that service and quote forever, calls the upstream API through an SSRF-hardened client, validates the response and returns it with <code>X-PAYMENT-RESPONSE</code>. Scheme name: <code>qcart-escrow</code>. This is QCart’s own scheme modelled on x402. It is not QDay’s hosted facilitator, whose endpoint was not publicly documented at build time.</p>
          <p><Link href="/provider/setup" className="font-semibold text-brand-700">List a service →</Link></p>
        </section>

        <section id="testnet" className="space-y-4">
          <h2>Testnet configuration</h2>
          <Code title="QDay Aevum Testnet">{`Network name   QDay Aevum Testnet
Chain ID       44005 (0xABE5)
RPC            https://rpc-test.qday.info
WebSocket      wss://rpc-test.qday.info
Explorer       https://explorer-test.qday.info
Gas token      tQDAY (18 decimals)
tUSD8          0x456569838f1d43009A91ebA4263147Afd7233483 (ERC-20, 6 decimals)
Faucet         https://faucet.qday.info/en`}</Code>
        </section>

        <section id="contracts" className="space-y-4">
          <h2>Contract addresses</h2>
          <div className="rounded-2xl border border-line bg-white p-5 font-mono text-[13px]">
            {[
              ['AgentRouterSettlement', net?.settlementAddress],
              ['tUSD8', net?.token?.address],
              ['Relayer / operator', net?.relayerAddress],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-wrap justify-between gap-2 border-b border-line py-2 last:border-0">
                <span className="text-muted">{k}</span>
                {v ? (ex ? <a className="break-all text-brand-700 hover:underline" href={`${ex}/address/${v}`} target="_blank" rel="noreferrer">{v}</a> : <span className="break-all">{v}</span>) : <span className="text-muted">not configured on this server</span>}
              </div>
            ))}
            <p className="mt-3 font-sans text-xs text-muted">Live values from this deployment’s <code>/v1/network</code>. See docs/DEPLOYMENTS.md for the verified Aevum Testnet deployment and transaction evidence.</p>
          </div>
        </section>
      </article>
    </div>
  );
}
