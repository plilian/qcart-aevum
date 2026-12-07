# Architecture

QCart is a **modular monolith** (one Fastify process with strict internal module boundaries) plus a Next.js web app, a stateless MCP gateway, a set of demonstration provider APIs, and one Solidity contract on QDay Aevum Testnet. Every engine is a plain module with injected dependencies (`AppContext`), so each can be tested on its own. The pure engines (trust, risk, policy, decision, validation) have no I/O at all.

```mermaid
flowchart TB
  subgraph Clients
    A1[External AI agents<br/>REST + optional HMAC]
    A2[MCP clients<br/>stdio / streamable HTTP]
    A3[Web app<br/>owners & providers]
    W[Owner wallet<br/>signs mandate]
  end
  subgraph Server["QCart server (Fastify, TypeScript)"]
    GW[REST API gateway · MCP gateway · auth · rate limits]
    ORCH[Execution Orchestrator<br/>persistent state machine]
    subgraph Engines
      INT[Intent] --> PLAN[Task Planner / reuse]
      DISC[Discovery] --> TRUST[Trust & Reputation] --> RISK[Risk 0-100 + hard blocks]
      POL[Policy - deterministic] --> DEC[Decision - weighted ranking]
      BUD[Budget Manager - atomic reservations]
      PAY[Payment Engine - EIP-712 + relayer]
      REC[Recovery Engine]
      VAL[Result Validation]
      PERF[Performance Intelligence]
    end
    ADP[Provider Adapter<br/>HTTP 402 · escrow verification · SSRF guard · credential vault]
    REG[Registries: owners, agents, credentials, policies, providers, services]
    AUD[Audit · security events · analytics]
  end
  DB[(PostgreSQL / PGlite)]
  SC[[AgentRouterSettlement<br/>QDay Aevum Testnet · tUSD8]]
  UP[Provider APIs<br/>unchanged]
  A1 & A2 & A3 --> GW --> ORCH
  ORCH --> Engines
  ORCH -->|quote / deliver via HTTP 402| ADP --> UP
  PAY --> SC
  ADP -->|verify escrow| SC
  W --> SC
  Server --- DB
```

## Modules (apps/server/src)

| Module | Path | Responsibility |
|---|---|---|
| Config | `config.ts` | Zod-validated environment. Only chain 44005 (and 31337 for local dev) is accepted. |
| DB | `db/` | Postgres (`pg`) or PGlite behind one interface; idempotent `schema.sql` |
| Aevum integration | `chain/chain.ts` | viem clients, EIP-712 signing, lock/release/refund, receipts, escrow and mandate reads, revert decoding. `SimulatedSettlementChain` is used only for labelled simulations. |
| Owner actions | `chain/owner-actions.ts` | Owner transactions signed server-side **only** for the shared demo wallet and tests |
| Registries | `registry/*` | Owners (wallet sign-in), agents + session keys, scoped credentials, policies, providers, services |
| Provider Adapter | `adapter/*` | 402 quotes, payment verification, proof binding, upstream calls, response mapping and validation |
| Intent Engine | `engine/intent.ts` | Structured requests pass through. Free text uses a deterministic parser first, then the optional LLM with strict schema validation. |
| Task Planner | `engine/orchestrator.ts` (`stagePlan`) | Single-capability plans; reuses a fresh paid result instead of buying again |
| Discovery | `stageEvaluate` | Published services offering the capability, with live quotes fetched in parallel |
| Trust / Risk / Policy / Decision | `engine/evaluate.ts` | Pure functions (see formulas below) |
| Budget Manager | `engine/budget.ts` | `SELECT … FOR UPDATE` on the policy row serializes reservations per agent |
| Payment / Recovery | `engine/orchestrator.ts` | Escrow lock → confirmation/reconciliation → release or refund |
| Result Validation | `engine/validation.ts` | Schema, completeness, freshness, request match, capability rules, injection/secret detection, result hash |
| Performance | `engine/performance.ts` | Real delivery statistics only; simulated runs never count |
| Views | `engine/views.ts` | Purchase view, receipt, owner overview |
| Routes | `routes/*` | Public, owner, provider, agent API, adapter, playground, OpenAPI, metrics |

## Purchase state machine

Each transition is persisted (with an event row) **before** the side effect that follows it. Execution uses a DB lease, so a purchase can't run twice, and a recovery loop resumes non-terminal purchases after a restart.

```mermaid
stateDiagram-v2
  [*] --> created
  created --> planning
  planning --> completed: fresh paid result reused
  planning --> blocked: agent paused/revoked, policy or mandate expired/revoked
  planning --> discovering
  discovering --> evaluating
  evaluating --> blocked: no eligible provider (no payment)
  evaluating --> provider_selected
  provider_selected --> awaiting_authorization: risk/amount above review threshold
  awaiting_authorization --> provider_selected: owner approves
  awaiting_authorization --> cancelled: owner declines
  provider_selected --> budget_reserved
  provider_selected --> blocked: budget exhausted
  budget_reserved --> payment_submitted: session key signs, relayer locks escrow
  payment_submitted --> payment_pending
  payment_pending --> payment_confirmed
  payment_pending --> provider_selected: reverted (retry within policy)
  payment_pending --> recovering: status unknown → reconcile on-chain
  recovering --> payment_confirmed: escrow found
  payment_confirmed --> service_executing
  service_executing --> service_executing: redelivery, same proof, no new charge
  service_executing --> result_validating
  service_executing --> evaluating: refund + fallback provider
  result_validating --> completed: release escrow to provider
  result_validating --> evaluating: invalid/malicious → refund + fallback
  service_executing --> failed: no fallback left (refunded)
  completed --> [*]
  blocked --> [*]
  failed --> [*]
  cancelled --> [*]
```

## Autonomous purchase sequence

```mermaid
sequenceDiagram
  autonumber
  participant Ag as Research agent
  participant AR as QCart (orchestrator)
  participant AD as Provider Adapter
  participant API as Provider API
  participant SC as AgentRouterSettlement (Aevum)
  Ag->>AR: POST /v1/purchases {capability, input, max_budget, idempotency_key}
  AR->>AR: authenticate key (+HMAC), idempotency, agent/policy/mandate checks
  par live quotes from every compatible service
    AR->>AD: POST /x402/:service (no payment)
    AD-->>AR: 402 {payTo, amount, quote, quoteHash, signature}
  end
  AR->>SC: read mandate remaining + isRegisteredRecipient(payTo)
  AR->>AR: trust → risk (hard blocks) → policy → rank → select
  AR->>AR: reserve budget (SELECT … FOR UPDATE)
  AR->>AR: session key signs EIP-712 PurchaseAuthorization(mandate, purchaseId, payTo, amount, quoteHash, deadline)
  AR->>SC: lockPayment(auth, sig)  [relayer pays gas]
  SC-->>AR: PaymentLocked (tUSD8 owner → escrow)
  AR->>AD: POST /x402/:service + X-PAYMENT {quoteId, purchaseId, txHash}
  AD->>SC: getEscrow(purchaseId): Locked, payTo, amount, quoteHash ✓
  AD->>API: call existing API (stored credential, SSRF-safe)
  API-->>AD: response
  AD-->>AR: 200 result (schema-validated) + X-PAYMENT-RESPONSE
  AR->>AR: validate (schema, freshness, injection, request match)
  AR->>SC: releasePayment(purchaseId) → provider
  AR-->>Ag: completed {result, decision, risk, spent, remaining, tx hashes, receipt}
```

## Ranking and risk (initial product rules)

**Trust (0–100):** verified payout signature +30; payout registered on-chain +15; live quote and health +10. With at least 5 paid deliveries: success rate × 25 + validation rate × 15, minus refunds (max −10) and security incidents (−15 each). With fewer: a neutral +20, and the provider is flagged as having insufficient history.

**Risk (0–100), additive factors:** abnormal pricing (quote above listing +40; more than 3× the median +15), unverified identity +25, limited history +8, low success +15/+30, degraded availability +10, low validation rate +15, retains data +20, shares data +20, security incidents +25, instruction-like provider metadata +30, instruction-like input +10, more than 80% of the daily remaining budget +10, recent duplicate +10, uncertain payments pending +20. Levels: **0–29 low, 30–64 restricted (review per policy), 65–100 blocked by default.**

**Hard blocks (override every score):** invalid/unavailable quote, wrong network or token, payee not registered on-chain, quote recipient ≠ registered payout, price > request budget, insufficient remaining budget (min of policy and on-chain mandate), daily limit, secrets in the request, PII sent to a data-retaining provider. Agent-level blocks: unauthorized/expired/revoked credential, invalid HMAC signature, paused/revoked agent, expired authorization, missing/revoked/expired/mismatched on-chain mandate, duplicate settlement (enforced on-chain).

**Decision weights** (normalized components 0–1):

| Strategy | Capability | Trust | Price (min/price) | Risk (1−r/100) | Latency (min/latency) |
|---|---|---|---|---|---|
| best_value (default) | 30 | 25 | 20 | 15 | 10 |
| lowest_cost | 20 | 15 | 45 | 15 | 5 |
| fastest | 20 | 15 | 10 | 15 | 40 |

A cheaper provider can never bypass a hard block or a policy check; those are applied before ranking.

## Data model (PostgreSQL)

`owners`, `owner_sessions`, `auth_nonces`, `agents` (encrypted session key, mandate id), `agent_credentials` (hashed key, encrypted HMAC secret, scopes, expiry), `policies`, `providers` (payout, verification, on-chain registration), `services` (adapter configuration, schemas, maps, policies), `upstream_credentials` (encrypted), `service_stats`, `purchases` (state, intent, plan, evaluation, quote, result, validation, lease; **unique (agent_id, idempotency_key)**), `purchase_events`, `budget_reservations` (**unique (purchase_id, attempt)**), `quotes` (**unique quote_hash**), `payment_proofs` (**PK on-chain purchase id**: one proof, one service and quote, forever), `chain_transactions` (**unique tx_hash**), `deliveries`, `security_events`, `audit_events`, `analytics_events`. All token amounts are BIGINT base units (6 decimals). No floats are used for money.

## Execution and reliability guarantees
- **Idempotency:** same key and same request return the original purchase; same key with a different request returns 409. The on-chain purchase id is derived deterministically (`keccak256("qcart:<chain>:<purchase>:<attempt>")`), so a retry of the same attempt can never create a second escrow.
- **Never pay while uncertain:** after a timeout or crash, the escrow state for that purchase id is read on-chain before anything else. Only if nothing was broadcast is the same purchase id re-submitted.
- **Separate success signals:** `payment_state` (none → submitted → pending → locked → released / refunded / unknown), `delivery_state`, `validation_state`.
- **Budget accounting:** reservations are `reserved → committed` on release and `released` on refund, mirroring the contract, which credits refunds back to the mandate.
