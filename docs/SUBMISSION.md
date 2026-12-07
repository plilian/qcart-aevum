# Hackathon submission — QCart

**Aevum Builder Challenge #1 by QDay** · Track: Native AI Assistants (also Decentralized Payments)

## One-liner
QCart is the autonomous service marketplace for AI agents: agents discover, evaluate, buy and use digital services with **tUSD8 on QDay Aevum**, inside spending rules their owners set once and a smart contract enforces.

## Problem
AI agents constantly need capabilities they don't have: market data, on-chain analytics, inference, documents. Today that means a human finds an API, signs up, enters a card, manages keys and approves every spend. Giving an agent open payment access is unsafe: no caps, no provenance, and no defence against a malicious provider telling it to "send funds". Meanwhile API providers can't easily sell to agents without rebuilding billing.

## Solution
- **Marketplace** of agent-ready services priced in tUSD8.
- **Autonomous Purchasing Engine:** one REST call or MCP tool covers intent → discovery → live signed quotes → trust and risk scoring (0–100 with hard blocks) → owner policy → ranking (best value, lowest cost, fastest) → atomic budget reservation → **tUSD8 escrow on Aevum** → delivery → validation → settlement → receipt. Recovery is automatic and never double-pays.
- **Provider Adapter:** any existing HTTP API becomes tUSD8-payable through an HTTP 402 (x402-style) handshake with on-chain escrow verification, proof-reuse protection, credential vaulting, SSRF protection and response validation. The provider changes no code.

## How it uses Aevum
- All settlement is real **tUSD8** on **Aevum Testnet (44005)** through **AgentRouterSettlement**. Owner mandates scope one agent session key with total, per-tx and daily caps, expiry, revocation and an optional recipient allowlist. Each payment is an **EIP-712 authorization** (session key) plus relayer submission into escrow bound to a quote hash. Escrow can only release to a **registered payee** (confirmation of payee by signature) or refund to the payer. Purchase IDs are single-use on-chain.
- The relayer pays tQDAY gas, so owners never need gas per purchase. tUSD8's EIP-2612 permit enables one-transaction authorization (`createMandateWithPermit`).
- Honest status: QDay's native session keys, x402 facilitator, paymaster and ERC-8004 had no public endpoints or addresses at build time. QCart ships documented EVM fallbacks and does **not** claim the native versions.

## What's in the repo
Solidity contract (30 Foundry tests) · Fastify/TypeScript server with orchestrator, policy, risk, decision, budget, payment, recovery, validation, adapter, REST API, OpenAPI · MCP server (stdio and streamable HTTP) · Next.js app (public site, interactive demo with failure scenarios, 3-step agent setup with wallet sign-in and on-chain mandate, buyer dashboard with live execution, decision and risk, receipts, policies, activity; provider portal with 3-step onboarding) · demo provider APIs with controlled failures · TypeScript and Python research agents · Docker Compose · full docs.

**Tests (all executed):** 30 contract · 21 unit · 28 end-to-end on a live chain (Scenarios A–D: privacy rejection, escrow and settlement, timeout redelivery, invalid output correction, malicious output → refund → fallback, crash recovery, unknown-status reconciliation, idempotency, proof reuse, concurrency, HMAC, expiry, revocation, unregistered payee, owner approval) · 3 integration tests (TS agent, Python agent, MCP) · 23 browser checks.

## Judging criteria map
| Criterion | Where to look |
|---|---|
| Innovation (20) | Two-key mandate + escrow settlement for agents; risk-aware autonomous selection where cheaper never bypasses policy; HTTP 402 adapter with on-chain proof binding; malicious-output quarantine with on-chain refund |
| UX & presentation (15) | `/` (5-second value prop), `/playground` (no wallet, edge-case scenarios), `/setup` (3 steps to activation), live execution page with plain-language decision and risk |
| Technical quality & integration (15) | Persistent state machine, deterministic purchase IDs, reconciliation before any repayment, atomic budgets, idempotency, SSRF guard, schema-validated I/O; [ARCHITECTURE.md](ARCHITECTURE.md), [TESTING.md](TESTING.md) |
| Real-world utility (15) | Zero-code API monetization; one-call purchasing for any agent (REST/MCP); take-rate model; [ROADMAP.md](ROADMAP.md) |
| Safety, trust & controls (15) | On-chain caps, expiry and revocation; least-privilege keys and scopes; HMAC; encrypted secrets; audit trail; receipts with tx and result hashes; [SECURITY.md](SECURITY.md) |
| Demo (10) | [DEMO.md](DEMO.md): 4 scenarios, live failure switches, 3–5 minute script |
| Documentation (10) | README, architecture diagrams, API reference + OpenAPI, contracts, security, limitations, roadmap |

## Links
- Repository: *(public GitHub URL)*
- Contract on Aevum explorer (source verified): https://explorer-test.qday.info/address/0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184. The 14-transaction evidence run (escrow release, refund, cap / duplicate / revocation reverts) is in [DEPLOYMENTS.md](DEPLOYMENTS.md).
- Live demo / Docker: `docker compose up --build` (see README)

## Team
*(names and DoraHacks handles)*
