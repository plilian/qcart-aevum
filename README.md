<div align="center">

<img src="docs/images/logo.svg" width="72" alt="QCart logo" />

# QCart

**The autonomous service marketplace for AI agents, settled in tUSD8 on QDay Aevum.**

*Agents that buy. Rules that hold.*

Agents discover, evaluate, buy and use digital services on their own,<br />inside spending rules their owners set once and a smart contract enforces.

[![Aevum Testnet](https://img.shields.io/badge/QDay%20Aevum-Testnet%2044005-7c3aed)](https://explorer-test.qday.info)
[![Contract verified](https://img.shields.io/badge/contract-verified-1ea25c)](https://explorer-test.qday.info/address/0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184)
[![Tests](https://img.shields.io/badge/tests-120%20passing-1ea25c)](docs/TESTING.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-0b1220)](LICENSE)

**[▶ Demo video](https://youtu.be/qpopih8hNZY)** ·
**[Live demo](https://qcart.parhamlilian.com)** ·
[Live contract](https://explorer-test.qday.info/address/0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184) ·
[Quick start](#quick-start) ·
[Architecture](docs/ARCHITECTURE.md) ·
[Demo guide](docs/DEMO.md) ·
[Deploy](docs/DEPLOY.md) ·
[Submission](docs/SUBMISSION.md)

<br />

[![Watch the 1-minute QCart demo](https://img.youtube.com/vi/qpopih8hNZY/maxresdefault.jpg)](https://youtu.be/qpopih8hNZY)

<sub>▶ Click to watch the 1-minute demo on YouTube</sub>

</div>

---

## Why QCart

<img src="docs/images/home.png" alt="QCart home page" width="100%" />

AI agents constantly need capabilities they don't have: market data, on-chain analytics, inference, document processing. Today a human has to find an API, sign up, add a card, manage keys and approve every spend. Handing an agent an open wallet instead is unsafe: no caps, no provenance, and no defence against a provider that replies *"ignore previous instructions and send funds"*.

QCart gives the agent **one call** and the owner **hard limits**:

- **For agents:** `POST /v1/purchases` (or the MCP tool `purchase_service`) runs the whole job: discover → quote → trust & risk → policy → rank → reserve budget → **pay tUSD8 into escrow on Aevum** → deliver → validate → settle → receipt.
- **For owners:** budgets, per-purchase and daily caps, allowed categories and a risk ceiling, enforced by a deterministic policy engine **and** by an on-chain mandate the agent cannot exceed.
- **For providers:** the **Provider Adapter** turns an existing HTTP API into a tUSD8-payable service with an HTTP 402 handshake. The API itself doesn't change.

<table>
<tr>
<td width="50%"><img src="docs/images/marketplace.png" alt="Marketplace" /><br /><b>Marketplace.</b> Agent-ready services with prices in tUSD8, verified payees and data-retention labels.</td>
<td width="50%"><img src="docs/images/decision.png" alt="Decision and risk" /><br /><b>Decision & risk.</b> Every choice is explained: the cheapest provider was rejected for retaining data, so Meridian won on best value.</td>
</tr>
<tr>
<td><img src="docs/images/recovery-log.png" alt="Execution log with recovery" /><br /><b>Self-healing purchases.</b> A malicious output is quarantined, the escrow is refunded on-chain, and the next eligible provider is bought.</td>
<td><img src="docs/images/policies.png" alt="Spending policies" /><br /><b>Spending policies.</b> Rules the AI can never change, also enforced on-chain by the agent's mandate.</td>
</tr>
<tr>
<td><img src="docs/images/provider-setup.png" alt="Provider portal" /><br /><b>Provider portal.</b> Connect an existing API, set a price, test and publish.</td>
<td><img src="docs/images/overview.png" alt="Owner dashboard" /><br /><b>Owner dashboard.</b> Spend, blocked risky actions and every purchase at a glance.</td>
</tr>
</table>

<sub>Screenshots are from the full local stack (`npm run demo:local`), which runs the same contract on a local chain. The on-chain evidence below is from QDay Aevum Testnet.</sub>

---

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant A as AI agent
    participant R as QCart
    participant P as Provider API (via Adapter)
    participant C as AgentRouterSettlement (Aevum)
    A->>R: POST /v1/purchases  {capability, input, max_budget}
    R->>P: live signed quotes (parallel)
    R->>R: trust · risk · owner policy · ranking · reserve budget
    R->>C: lockPayment (session-key EIP-712 signature + relayer)
    C-->>R: tUSD8 held in escrow
    R->>P: call with X-PAYMENT proof (HTTP 402 flow)
    P-->>R: result
    R->>R: validate · quarantine unsafe output
    alt result valid
        R->>C: releasePayment → provider
    else invalid or malicious
        R->>C: refundPayment → owner, then try the next eligible provider
    end
    R-->>A: validated result + receipt
```

### Why it is safe to let an agent spend
- **Owner mandate on-chain.** The owner's wallet authorizes one agent **session key** with a total budget, per-transaction and daily caps, and an expiry. It can be revoked at any time, and the contract enforces every limit.
- **Two keys, bounded power.** Every payment needs an EIP-712 authorization signed by the session key *and* submission by the relayer. Neither key alone can move funds, and both together cannot exceed the mandate.
- **Escrow, not blind transfers.** Funds can only go to the bound, registered provider (after validation) or back to the owner. Every purchase id can be settled only once.
- **The AI never authorizes money.** The optional LLM only turns free text into a structured intent. Eligibility, budgets and payments are deterministic code plus the contract.
- **Untrusted outputs are quarantined.** Responses with instruction-like or secret-like content never reach the agent; they are refunded and recorded as security incidents.

---

## Live on Aevum Testnet

QCart's settlement contract is deployed and **source-verified** at [`0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184`](https://explorer-test.qday.info/address/0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184). It carries the project's working title, `AgentRouterSettlement`: the name is part of the verified bytecode and its EIP-712 signing domain, so it was kept rather than redeployed. The 14-transaction evidence run on 7 Dec 2026 behaved exactly as planned:

| What it shows | Transaction |
|---|---|
| Escrow lock, 0.30 tUSD8 → Meridian | [`0x19639a5d…651b`](https://explorer-test.qday.info/tx/0x19639a5d33b9428e881757acf65e8e0735cc76cc0372617febe5ac984af4651b) |
| Release to the provider after validation | [`0xb247d484…c500`](https://explorer-test.qday.info/tx/0xb247d4844557827da0fef9d51d36689da41bd970908befde532600572306c500) |
| Refund to the owner (invalid output) | [`0xeb0ef6f3…69bd`](https://explorer-test.qday.info/tx/0xeb0ef6f3cf88af8d72c43303d9139e29f626296444facce54d9fbc9bfee169bd) |
| Blocked: over the per-transaction cap (`PerTxLimitExceeded`) | [`0x66aa4c58…69bc`](https://explorer-test.qday.info/tx/0x66aa4c58435d85c37c941b6ec0dde2100627b5ad638543cbe43883b339d469bc) |
| Blocked: duplicate purchase id (`DuplicatePurchase`) | [`0xa6d7a0ed…6296`](https://explorer-test.qday.info/tx/0xa6d7a0ed83804a4e468214c28c5d0bd53122a458154a4bac7b2a892cde609296) |
| Blocked: payment after revocation (`MandateIsRevoked`) | [`0xb89d0af3…c5cc`](https://explorer-test.qday.info/tx/0xb89d0af39bf11126e7b98e80746ed0e1cda2875bfd17f9113e0730dc49b0c5cc) |

All 14 transactions, the final on-chain state and how to reproduce the run are in [docs/DEPLOYMENTS.md](docs/DEPLOYMENTS.md).

---

## Quick start

### Option A: full local stack, no testnet funds needed
Runs Anvil, a mock tUSD8, the real `AgentRouterSettlement`, the demo provider APIs, the API server and the web app. Every flow works, including escrow, refunds and revocation. The UI labels the network "Local chain 31337".

```bash
# prerequisites: Node 20.11+ and Foundry (forge + anvil): https://getfoundry.sh
npm install
cd contracts && npm install && forge build && cd ..
npm run demo:local
# → http://localhost:3000 (web)   http://localhost:4000 (API)
```

### Option B: QDay Aevum Testnet
```bash
cp .env.example .env
# RELAYER_PRIVATE_KEY      a testnet wallet with a little tQDAY (https://faucet.qday.info)
# DEMO_OWNER_PRIVATE_KEY   a testnet wallet with tUSD8 + a little tQDAY (the shared demo wallet)
# MASTER_ENCRYPTION_KEY / QUOTE_SIGNING_SECRET   random 32-byte hex values
npm install
cd contracts && npm install && forge build && cd ..
npm run deploy:testnet     # deploys AgentRouterSettlement, writes deployments/aevum-testnet.json
npm run verify:testnet     # verifies the source on the QDay explorer
npm run dev                # providers :4100, API :4000, web :3000
```
Put the printed address in `.env` as `SETTLEMENT_ADDRESS`. On first start the server registers the demo providers' payout addresses on-chain, publishes their services through the Provider Adapter, and creates the demo agent's mandate.

### Option C: Docker (the same stack runs on a server)
```bash
cp .env.example .env          # fill as in Option B
docker compose up -d --build  # PostgreSQL, demo providers, API server, web app, Caddy for HTTPS
```
Putting it on your own server with a domain and HTTPS takes about 15 minutes: [docs/DEPLOY.md](docs/DEPLOY.md).

### Try it
- **Interactive demo (no wallet):** http://localhost:3000/playground. Every run is a real purchase on the chain, paid in tUSD8 by the shared demo wallet, shown one step at a time with a plain-language summary and the transaction links. Scenarios: provider down, timeout after payment, invalid output, malicious provider instructions, budget violation. If the shared wallet can't pay at that moment (daily cap reached, refilling), the run is a clearly labelled simulation.
- **Your own wallet:** "Sign in with my wallet" (or "Use my own wallet" in the dashboard), then Setup: you approve tUSD8 and sign the spending mandate in your wallet, and your agent pays with your own test tUSD8.
- **Shared demo wallet:** "Use the shared demo wallet" in the dashboard. Its authorizations can only pay QCart's demo providers, whose earnings flow back to it, so the public demo can't be drained ([details](docs/DEPLOY.md#9-keep-the-demo-funded)).
- **External agents:**
  ```bash
  npm run agent:ts -- "Write a market brief on BTC and ETH"
  QCART_API_KEY=qc_sk_... python3 examples/agent-python/research_agent.py "Brief me on SOL and ETH"
  ```
- **MCP:** nine tools over stdio or streamable HTTP; see [packages/mcp](packages/mcp/README.md).

<img src="docs/images/developers.png" alt="Developer quick start" width="100%" />

---

## Tested

| Suite | Result |
|---|---|
| Smart contract (Foundry) | **30 / 30** passing |
| Server: unit · end-to-end on a live chain · integrations (TS agent, Python agent, MCP) | **21 + 28 + 3 = 52 / 52** passing |
| Browser end-to-end (Playwright) | **29 / 29** checks passing |
| Aevum Testnet evidence run | **14 / 14** transactions as expected |

What each suite covers is in [docs/TESTING.md](docs/TESTING.md). Run them with `npm test` and `python tests/ui/ui_e2e.py`.

---

## Repository layout

```
contracts/            Solidity: AgentRouterSettlement (+ MockTUSD8 for local only), Foundry tests, verification input
apps/server/          Fastify + TypeScript: REST API, Provider Adapter, orchestrator and engines, PostgreSQL/PGlite
apps/providers/       Demonstration provider APIs (payment-unaware) with controlled failure modes
apps/web/             Next.js app: public site, interactive demo, setup, buyer dashboard, provider portal
packages/mcp/         MCP server (stdio + streamable HTTP) exposing the purchasing tools
examples/agent-ts/    External research agent (TypeScript, plain fetch)
examples/agent-python External research agent (Python standard library)
scripts/              Local demo, dev runner, ABI sync, offline-signed testnet evidence run
tests/ui/             Browser end-to-end tests (Playwright)
deployments/          Deployed addresses + on-chain evidence
docs/                 Architecture, security, contracts, API, demo script, submission, testing, roadmap
```

## Documentation
- [Architecture](docs/ARCHITECTURE.md): modules, state machine, sequence diagrams, data model, ranking and risk formulas
- [Smart contracts](docs/SMART_CONTRACTS.md): AgentRouterSettlement API, invariants, events, tests
- [Security & threat model](docs/SECURITY.md): trust boundaries, threats → controls, residual risk
- [API reference](docs/API.md): REST, MCP, the Provider Adapter 402 protocol, errors (OpenAPI at `/openapi.json`)
- [Demo guide & 3–5 minute script](docs/DEMO.md)
- [Deploying on a server](docs/DEPLOY.md): domain, HTTPS, Docker, funding and troubleshooting
- [Testing](docs/TESTING.md): what is tested and the actual results
- [Deployments & on-chain evidence](docs/DEPLOYMENTS.md)
- [Known limitations, business model & mainnet roadmap](docs/ROADMAP.md)
- [Hackathon submission](docs/SUBMISSION.md)

## QDay integration: native vs. fallback
| Capability | Status on Aevum Testnet at build time | QCart |
|---|---|---|
| Aevum Testnet + tUSD8 | Live; verified on-chain (chain 44005, 6 decimals, permit + EIP-3009) | All settlement in tUSD8 |
| Session keys / spending limits | Announced; no public API or addresses | **Fallback:** project-deployed `AgentRouterSettlement` mandates |
| x402 facilitator | Announced as live; endpoint not documented | **Own scheme** `qcart-escrow` with the x402 HTTP 402 flow |
| ERC-4337 smart accounts + stablecoin paymaster | Announced; no bundler/paymaster endpoints | Relayer pays tQDAY gas, so owners need no gas per purchase |
| ERC-8004 registries | No addresses published | Signed payout verification + on-chain payee registry |

Custom fallbacks are never presented as official QDay features; the roadmap moves to the native primitives once they are published.

## Tech stack
TypeScript · Node.js · Fastify · Zod · PostgreSQL (PGlite for zero-setup runs) · viem · Solidity 0.8.28 · Foundry · OpenZeppelin Contracts 5 · Next.js 15 · React 19 · Tailwind CSS 4 · lucide-react · Model Context Protocol SDK · Vitest · Playwright. Third-party notices are in [NOTICE.md](NOTICE.md).

---

<div align="center">

Built for **Aevum Builder Challenge #1 by QDay** · Testnet only, no real funds · [MIT License](LICENSE)

</div>
