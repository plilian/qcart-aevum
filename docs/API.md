# API reference

Base URL: your server (default `http://localhost:4000`). Machine-readable spec: `GET /openapi.json`. Every error uses the same envelope:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed", "details": [ { "path": "max_budget", "message": "…" } ] } }
```

## Agent API (Authorization: `Bearer qc_sk_…`)

### `POST /v1/purchases` — purchase_service (the primary operation)
```json
{
  "agent_id": "research-agent",            // optional; must match the credential
  "capability": "market_data",             // structured (preferred)…
  "input": { "asset": "BTC", "currency": "USD" },
  "task": "…",                             // …or natural language
  "max_budget": "0.50",                    // tUSD8, decimal string
  "optimization": "best_value",            // best_value | lowest_cost | fastest
  "idempotency_key": "research-task-42-btc",
  "max_latency_ms": 3000,                  // optional
  "service_id": "meridian-market-data",    // optional pin (still policy-checked)
  "reuse_recent_result": true,             // optional (default true)
  "wait": true,                            // wait up to ~75 s (default) or 202 immediately
  "simulate": false                        // run without any blockchain transaction (labelled)
}
```
Response (abridged):
```json
{
  "purchase_id": "pur_01m9…", "reference": "QC-PR25WX", "status": "completed", "mode": "live",
  "selected_provider": { "service_name": "Meridian Market Data API", "provider_name": "Meridian Data", "price": "0.30" },
  "decision": { "strategy": "best_value", "selected": { "total_score": 92.6, … }, "alternatives": [ … ],
                "rejected": [ { "service_name": "QuickQuote Ticker", "reasons": ["Provider retains request data; policy forbids it", …] } ],
                "reasons": ["Highest best value score (92.6/100) among 2 eligible providers.", …] },
  "risk": { "score": 8, "level": "low", "factors": [ … ], "policy_checks": [ … ] },
  "payment": { "state": "released", "amount": "0.30", "currency": "tUSD8", "network": "QDay Aevum Testnet",
               "transactions": [ { "kind": "lock", "tx_hash": "0x…", "explorer_url": "https://explorer-test.qday.info/tx/0x…" },
                                 { "kind": "release", "tx_hash": "0x…" } ] },
  "amount_spent": "0.30", "remaining_budget": "4.70",
  "result": { "asset": "BTC", "price": 67234.1, "change_24h_pct": 2.14, … },
  "validation": { "passed": true, "checks": [ … ], "result_hash": "…" },
  "receipt": { "lock_tx_hash": "0x…", "settlement_tx_hash": "0x…", "quote_hash": "0x…", "result_hash": "…", … },
  "idempotent_replay": false
}
```
Terminal statuses: `completed`, `blocked` (no payment; see `error` and `decision.rejected`), `failed` (escrow refunded), `cancelled`. Waiting status: `awaiting_authorization` (owner review required).

### Other agent endpoints
| Endpoint | Scope | Description |
|---|---|---|
| `GET /v1/agent/me` | read | Connection test |
| `GET /v1/purchases`, `GET /v1/purchases/:id` | read | get_purchase_status (with timeline events) |
| `GET /v1/purchases/:id/result` | read | get_result (409 until completed) |
| `GET /v1/purchases/:id/receipt` | read | get_receipt |
| `POST /v1/purchases/:id/recover` | purchase | Resume an interrupted purchase (reconciles first; never pays twice) |
| `GET /v1/services?capability=&category=&max_price=&q=` | discover | discover_services |
| `POST /v1/services/compare` | discover | compare_providers `{capability, service_ids?}` |
| `GET /v1/services/:id/evaluate` | discover | evaluate_provider against this agent's policy |
| `GET /v1/budget` | read | get_budget (policy + on-chain mandate remaining) |
| `GET /v1/policy` | read | get_agent_policy (plain-language summary included) |

### HMAC request signing (optional, or required by policy)
`X-QCart-Timestamp: <unix seconds>` and `X-QCart-Signature: hex(HMAC-SHA256(signing_secret, "<timestamp>.<raw body>"))`, valid within ±300 s.

## MCP tools
`purchase_service`, `discover_services`, `compare_providers`, `evaluate_provider`, `get_purchase_status`, `get_result`, `get_receipt`, `get_budget`, `get_agent_policy`. See [packages/mcp/README.md](../packages/mcp/README.md).

## Provider Adapter — `POST /x402/:service`
1. **No `X-PAYMENT`** → `402` with x402-style requirements:
```json
{ "x402Version": 1, "error": "X-PAYMENT header is required",
  "accepts": [{ "scheme": "qcart-escrow", "network": "aevum-testnet", "maxAmountRequired": "300000",
    "resource": "…/x402/meridian-market-data", "payTo": "0x…", "asset": "0x4565…3483", "maxTimeoutSeconds": 300,
    "extra": { "chainId": 44005, "token": {"symbol":"tUSD8","decimals":6}, "settlementContract": "0x…",
               "quote": { "quote_id": "qte_…", "amount_units": "300000", "recipient": "0x…", "request_hash": "…", "expires_at": "…" },
               "quoteHash": "0x…", "quoteSignature": "…", "inputSchema": {…}, "outputSchema": {…} } }] }
```
2. **Lock the escrow** in `AgentRouterSettlement` with `quoteHash` bound in the session-key authorization.
3. **With `X-PAYMENT: base64({x402Version, scheme, network, payload:{quoteId, purchaseId, txHash}})`** → the adapter checks quote integrity, request hash, on-chain escrow (Locked, recipient, amount ≥ quote, quote hash, locked before expiry) and proof binding, then calls the upstream and validates. Response `200 {result, meta}` with `X-PAYMENT-RESPONSE`.
4. **Same proof again** after a lost response → the cached result is returned (`meta.recovered: true`) or the call is re-executed; no new charge. A proof bound to another service or quote → `409 PROOF_REUSED`.

## Owner & provider endpoints (session cookie)
Auth: `POST /v1/auth/nonce`, `POST /v1/auth/verify`, `POST /v1/auth/demo`, `GET /v1/auth/me`, `POST /v1/auth/logout`.
Owner: `/v1/owner/overview`, `/v1/owner/agents[/:id]`, `…/status`, `…/credentials`, `…/policy` (GET/PATCH), `…/mandate-params`, `…/mandate` (attach after verifying on-chain), `…/mandate/demo`, `…/revoke`, `…/test-purchase`, `/v1/owner/purchases[/:id]`, `…/stream` (SSE), `…/approve`, `/v1/owner/activity`, `/v1/owner/wallet`.
Provider: `/v1/provider/overview`, `/v1/provider/providers` (POST, GET), `…/verification-message`, `…/verify-payout`, `…/register-payout`, `…/services` (POST), `/v1/provider/probe`, `/v1/provider/services/:id` (GET, PATCH), `…/test`, `…/publish`, `…/status`.

## Public endpoints
`GET /health`, `GET /v1/network`, `GET /v1/marketplace/categories`, `GET /v1/marketplace/services`, `GET /v1/marketplace/services/:id`, `GET /v1/playground/presets`, `POST /v1/playground/run`, `GET /v1/playground/runs/:id[/stream]`, `POST /v1/analytics`, `GET /v1/metrics`, `GET /openapi.json`.
