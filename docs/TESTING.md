# Testing

Every result below was produced by actually running the suites (container: Node 22, Foundry 1.7.1, solc 0.8.28, Chrome + Playwright). Nothing here is claimed without being executed.

## Summary

| Suite | Command | Result |
|---|---|---|
| Smart contracts (Foundry) | `cd contracts && forge test` | **30 / 30 passed** |
| Server unit tests (Vitest) | `npm run test -w apps/server` | **21 / 21 passed** |
| Server end-to-end on a live local chain (Vitest + Anvil + real contract + real provider APIs) | same | **28 / 28 passed** |
| External integrations: TypeScript agent, Python agent, MCP stdio | same | **3 / 3 passed** |
| Shared demo wallet protections and the real public demo on a live local chain | same | **9 / 9 passed** |
| Browser end-to-end (Playwright + Chrome, desktop + mobile) against `npm run demo:local` | `python tests/ui/ui_e2e.py` | **29 / 29 checks passed** |
| Production builds | `npm run build -w apps/server && … -w apps/providers && … -w apps/web` (`tsc`, `next build`) | Pass, no type errors |
| Aevum rehearsal of the signed testnet evidence run (chain id 44005 replica on Anvil, tUSD8 at its real address) | `scripts/testnet-evidence.mjs` + replay | **14 / 14 steps as expected** (11 succeed, 3 revert exactly as designed) |

The server end-to-end tests start a fresh Anvil chain and deploy the real `AgentRouterSettlement` plus a 6-decimal permit token. They spawn the demo provider APIs, start the API server on PGlite, seed through the real Provider Adapter path (payout signature → on-chain registration → adapter test → publish) and create the demo mandate on-chain. Every purchase below moves real (local) tokens through escrow.

## Contract tests (30)
See [SMART_CONTRACTS.md](SMART_CONTRACTS.md#tests-forge-test--30-passing): mandates, limits (per-tx, daily with rollover, total), signatures (wrong key, tampering), operator-only locking, deadline, expiry, revocation, duplicate purchase ids (including after a refund), recipient registry and allowlists, release, refund, reclaim, pause semantics, permit.

## Server end-to-end (28)
### Scenario B — autonomous purchase
- ✅ autonomous purchase (Scenario B) > discovers 3 providers, rejects the cheap privacy-violating one, pays the best eligible one on-chain, validates and settles
- ✅ autonomous purchase (Scenario B) > honours lowest_cost and fastest strategies within policy
- ✅ autonomous purchase (Scenario B) > accepts a natural-language task (deterministic intent parser)
- ✅ autonomous purchase (Scenario B) > reuses a fresh paid result instead of buying again

### Idempotency and duplicate settlement
- ✅ idempotency and duplicate settlement > same idempotency key returns the original purchase and never pays twice
- ✅ idempotency and duplicate settlement > reusing a key with a different request is rejected
- ✅ idempotency and duplicate settlement > the settlement contract rejects a second lock for the same purchase id
- ✅ idempotency and duplicate settlement > a payment proof cannot be reused for another service
- ✅ idempotency and duplicate settlement > concurrent purchases never exceed the authorized budget

### Scenario C — recovery and reliability
- ✅ recovery and reliability (Scenario C) > timeout after payment → redelivery with the same proof, no additional charge
- ✅ recovery and reliability (Scenario C) > invalid output → correction requested → completed with one payment
- ✅ recovery and reliability (Scenario C) > malicious provider output → quarantined, escrow refunded, falls back to the next eligible provider
- ✅ recovery and reliability (Scenario C) > provider unavailable before payment → another eligible provider is selected
- ✅ recovery and reliability (Scenario C) > payment confirmed, response lost (process crash) → recovered from the original purchase without paying again
- ✅ recovery and reliability (Scenario C) > unknown transaction status → reconciled against the on-chain escrow before anything else

### Scenario D — security controls
- ✅ security controls (Scenario D) > request above max_budget is blocked before payment
- ✅ security controls (Scenario D) > per-purchase policy cap blocks every provider above it
- ✅ security controls (Scenario D) > owner review threshold pauses for approval; approval completes the purchase
- ✅ security controls (Scenario D) > HMAC request signatures: required by policy, missing or wrong signature rejected, valid one accepted
- ✅ security controls (Scenario D) > expired spending authorization blocks purchases
- ✅ security controls (Scenario D) > paused agent is blocked, resumed agent works
- ✅ security controls (Scenario D) > expired and revoked credentials are rejected; scopes are enforced
- ✅ security controls (Scenario D) > unauthorized recipient: a service whose payout is not registered on-chain is never paid
- ✅ security controls (Scenario D) > owner revokes the mandate on-chain → further settlement is prevented (Scenario D)

### Scenario A — provider onboarding, and buyer onboarding
- ✅ provider onboarding (Scenario A) and buyer onboarding > a provider connects an existing API, verifies payout, tests, publishes and becomes discoverable
- ✅ provider onboarding (Scenario A) and buyer onboarding > rejects SSRF endpoints at registration
- ✅ provider onboarding (Scenario A) and buyer onboarding > a new owner signs in with a wallet, connects an agent, authorizes spending on-chain and completes a first purchase

### Playground
- ✅ playground fallback > runs without wallet or credentials; when the shared wallet cannot pay yet, it is a clearly labelled simulation

## Shared demo wallet (9)
- ✅ the seeded agent's on-chain mandate only pays QCart's demo providers, with capped limits
- ✅ a visitor's own provider is never paid by the demo wallet, even when it is the cheapest
- ✅ visitor authorizations are restricted and capped, whatever limits the visitor asks for
- ✅ demo provider earnings return to the demo wallet (gas topped up by the relayer when needed)
- ✅ the seeded agent's authorization is renewed when nearly used up, and the old one is revoked
- ✅ the public demo makes a real on-chain purchase paid by the shared demo wallet (no wallet needed)
- ✅ unrestricted authorizations signed earlier by the demo wallet are revoked at start-up
- ✅ on-chain purchases paid by the demo wallet are capped per agent and per day; simulations still run
- ✅ the relayer and the demo wallet share gas when one runs low

## External agent integrations (3)
- ✅ external agent integrations > TypeScript research agent identifies the gap, buys market data, and finishes its task (with HMAC signing)
- ✅ external agent integrations > Python research agent (stdlib only) completes its workflow
- ✅ external agent integrations > MCP server exposes the purchasing tools and completes a purchase over stdio

## Unit tests (21)
- ✅ money (integer base units, 6 decimals) > parses decimal strings without floating point
- ✅ money (integer base units, 6 decimals) > rejects over-precision and malformed values
- ✅ crypto helpers > encrypts and decrypts with AES-256-GCM and detects tampering
- ✅ crypto helpers > canonical JSON is key-order independent
- ✅ crypto helpers > on-chain purchase ids are deterministic per attempt
- ✅ SSRF protection > classifies private and reserved addresses
- ✅ SSRF protection > blocks metadata, loopback, non-http and credential URLs
- ✅ SSRF protection > refuses at connect time when a hostname resolves to a private address (DNS rebinding defence)
- ✅ adapter response mapping > maps JSON pointers and literals
- ✅ intent parsing (deterministic) > extracts market data intents
- ✅ intent parsing (deterministic) > extracts address and text intents
- ✅ trust, risk, policy and decision engines > verified provider without history is low risk and flagged as insufficient history
- ✅ trust, risk, policy and decision engines > hard blocks override scores: unregistered payout, redirected recipient, wrong token/network, over budget
- ✅ trust, risk, policy and decision engines > prompt injection in provider metadata raises risk
- ✅ trust, risk, policy and decision engines > risk levels follow the documented thresholds
- ✅ trust, risk, policy and decision engines > a cheaper provider never bypasses policy: data retention is rejected before ranking
- ✅ trust, risk, policy and decision engines > returns no selection when nothing is eligible
- ✅ trust, risk, policy and decision engines > requires review between the review threshold and max risk
- ✅ result validation > passes a well-formed fresh result
- ✅ result validation > fails schema, freshness and request mismatch
- ✅ result validation > quarantines malicious instructions embedded in provider output

## Browser end-to-end (29 checks)
Public pages render without runtime errors at 1440 px and 390 px (16 checks). The interactive demo explains what is happening, reveals the steps one at a time, completes with a **real on-chain payment** and a plain-language summary; the decision view shows the rejected provider with reasons. **Provider onboarding through the UI** publishes a discoverable service (payout verified and registered on-chain). **Buyer onboarding through the UI**: credentials, connection test, rules, on-chain mandate, first paid purchase, and the live execution page with its receipt. **Own wallet** (a stand-in browser wallet backed by a funded local test account): the dashboard shows the shared demo wallet, switches to the visitor's own wallet, and the visitor approves tUSD8, signs the mandate and completes a real first purchase with their own funds.

## Requirement → test coverage
| Requirement | Covered by |
|---|---|
| Agent authentication, credential expiration, revocation, scopes | e2e: expired and revoked credentials; HMAC signatures |
| Agent authorization, expired / revoked permissions | e2e: expired authorization, paused agent, on-chain revocation; contract: expiry, revocation |
| Service registration, Provider Adapter connection, publishing | e2e: Scenario A; UI: provider onboarding |
| Discovery, capability matching, quote validation | e2e: Scenario B; unit: hard blocks (network, token, recipient) |
| Risk evaluation, ranking, rejected providers | unit: engines; e2e: privacy rejection, strategies |
| Unauthorized recipients | e2e: unregistered payout never paid; contract: registry, allowlist, tampering |
| Insufficient budget, concurrent purchases | e2e: max_budget, per-purchase cap, 6 concurrent purchases; contract: limits |
| Duplicate settlement, reused payment proofs | e2e: idempotency, on-chain duplicate, proof reuse; contract: duplicate ids |
| Transaction reversion, unknown status, recovery after payment | e2e: reconciliation, crash recovery; contract: reverts; orchestrator retry path |
| Invalid provider responses, malicious instructions | e2e: invalid output, malicious output; unit: validation |
| SSRF restrictions | unit: SSRF (including connect-time DNS check); e2e: registration rejected |
| Budget reconciliation | e2e: balances checked on-chain before and after; refunds credited back |
| Actual Aevum settlement | Signed evidence run (rehearsed 14/14 on a 44005 replica). Broadcast status and tx hashes: [DEPLOYMENTS.md](DEPLOYMENTS.md) |
| Buyer and provider onboarding, external agent integration | e2e and UI tests; TypeScript, Python and MCP integration tests |

## How to run
```bash
cd contracts && npm install && forge test && cd ..
npm install && npm run test -w apps/server          # needs `anvil` and `python3` on PATH
npm run demo:local                                 # in another terminal
pip install playwright && python -m playwright install chromium && python tests/ui/ui_e2e.py
```
