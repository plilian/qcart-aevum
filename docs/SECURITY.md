# Security architecture & threat model

**Principle:** the AI may *recommend*; deterministic policies and the settlement contract decide what is *permitted*. Agent requests, provider descriptions and metadata, payment quotes from outside, LLM output and provider responses are all untrusted.

## Trust boundaries

| Boundary | What crosses it | Controls |
|---|---|---|
| Agent → QCart API | Purchase requests | Scoped API keys (stored as SHA-256 hashes, scopes `purchase`/`discover`/`read`, expiry ≤ 90 days, instant revocation); optional HMAC request signing with a ±300 s timestamp window; Zod validation; per-key and per-IP rate limits; idempotency keys |
| Owner → QCart | Sign-in, policies, approvals | EIP-4361-style message signature (single-use nonce, chain ID bound, no transaction); httpOnly SameSite session cookie; ownership checks on every resource |
| Owner wallet → contract | Mandate, limits, revocation | Signed by the owner's own wallet; QCart never holds a real owner key |
| QCart → contract | Escrow lock / release / refund | Lock needs an operator **and** an EIP-712 signature by the mandate's session key, bound to purchase id, recipient, amount, quote hash and deadline |
| QCart → provider API (adapter) | Paid upstream calls | SSRF guard with connect-time IP checks, http(s) only, no credentials in URLs, no redirects, timeout, response size cap, private hosts only by explicit allowlist (local demo providers) |
| Provider → QCart | Responses, metadata | Output schema validation, capability rules, freshness, request match, instruction/secret detection with quarantine; metadata injection raises risk |
| QCart → LLM (optional) | Free-text task only | No keys, credentials or results are sent. Output is parsed into a strict schema; the LLM cannot change policies, limits, eligibility or payments |

## Threats → controls

| Threat | Control |
|---|---|
| Compromised or prompt-injected agent tries to overspend | Off-chain policy (atomic reservations) **and** on-chain mandate caps (total, per-tx, daily, expiry). The contract reverts `PerTxLimitExceeded` / `DailyLimitExceeded` / `TotalLimitExceeded` even if the server were bypassed |
| Agent tries to pay an attacker | The recipient must be registered in the contract (payee confirmed by a signature from the payout wallet). The session-key signature binds the recipient. The adapter and the orchestrator check the quote recipient against the registered payout on-chain |
| Relayer / operator key stolen | It cannot lock without a valid session-key signature inside a live mandate, and released or refunded funds can only reach the bound provider or the payer. Owners revoke the mandate on-chain; the admin can pause new locks |
| Session key stolen | Bounded by its mandate (amounts, expiry, recipients); payments still require the operator; owner revocation is immediate on-chain |
| Duplicate settlement / replay | Purchase ids are unique forever in the contract (`DuplicatePurchase`). Idempotency keys are unique per agent. The DB binds each payment proof to exactly one service and quote (`PROOF_REUSED`). Quotes are bound to the exact request hash. The auth nonce is single-use |
| Paying while status is unknown | The orchestrator reconciles via `getEscrow(purchaseId)` before anything else. No new purchase id is created while an attempt is uncertain |
| Malicious provider output (prompt injection, phishing instructions, leaked secrets) | Quarantined (never returned to the agent), escrow refunded, security incident recorded, provider's risk raised in future rankings |
| Malicious provider metadata | Instruction-like descriptions add +30 risk. Providers cannot set their own trust, ratings or verification |
| Quote tampering / price manipulation | Quotes are HMAC-signed and hashed; the on-chain escrow stores the quote hash. A quote above the listed price adds +40 risk. Price above the per-request cap or the request budget is a hard block |
| SSRF via provider endpoint | Registration-time URL check plus connect-time IP validation (defeats DNS rebinding); metadata and private ranges are refused; no redirects; size and time limits |
| Secret leakage | Session keys, upstream credentials and HMAC secrets are AES-256-GCM encrypted at rest; never returned by the API, never logged (Fastify redacts auth headers), never sent to an LLM. Requests containing private keys or API keys are blocked from being sent to providers |
| Abuse / DoS | Rate limits (global, per key, playground and adapter-specific), body size limit (256 KB), upstream timeouts, bounded retries |
| Stale or expired authorization | Policy expiry and mandate expiry are both checked before discovery; the contract checks expiry and the authorization deadline at lock time |
| Owner loses trust in the platform | Owner can revoke on-chain without QCart. Escrow left unresolved past the window can be reclaimed by the payer (`reclaimExpired`) |

## Audit trail
- `purchase_events`: every state transition and decision, with tx hashes and explorer links
- `security_events`: blocked purchases, budget violations, invalid signatures, revoked/expired credential use, malicious outputs, proof reuse
- `audit_events`: policy changes, credentials, mandates, approvals, provider and service changes
- Receipts carry the on-chain purchase id, lock and settlement tx hashes, quote hash and result hash (sha256), so anyone can verify them independently on the QDay explorer

## Data minimization & privacy
- Analytics store event names and coarse properties only, never task contents, inputs or results.
- Policies default to rejecting providers that retain or share request data.
- Private dashboards, credentials and execution results are excluded from indexing (`robots`, `noindex` metadata).

## Residual risks (hackathon scope)
- **Custodial session keys:** QCart holds per-agent session keys (encrypted). A full server compromise could sign purchases within live mandates, toward registered payees only. Mitigations: small mandates, short expiry, revocation. Roadmap: bring-your-own session keys and QDay native session keys.
- **Single admin/operator key** in the hackathon deployment. Production: multisig admin (`Ownable2Step`), separate operator keys (`setOperator`), monitoring.
- **Escrow release is decided off-chain** by validation. The payer is protected by `reclaimExpired`; providers trust QCart's validation. Roadmap: optional provider-signed delivery attestations and dispute windows.
- **Validation is heuristic**, not a proof of correctness.
- **The contract is not audited.** Testnet only.
