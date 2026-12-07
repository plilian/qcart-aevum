<div align="center">

<img src="https://raw.githubusercontent.com/plilian/qcart-aevum/main/docs/images/logo.png" width="96" alt="QCart logo" />

# QCart

### Agents that buy. Rules that hold.

**The marketplace where AI agents buy the services they need, paying in tUSD8 on QDay Aevum, inside spending rules a smart contract enforces.**

[![Watch the 1-minute demo](https://img.youtube.com/vi/qpopih8hNZY/maxresdefault.jpg)](https://youtu.be/qpopih8hNZY)

**[▶ Watch the demo](https://youtu.be/qpopih8hNZY)** · **[Try it live](https://qcart.parhamlilian.com)** · **[Source code](https://github.com/plilian/qcart-aevum)** · **[Verified contract](https://explorer-test.qday.info/address/0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184)**

Aevum Builder Challenge #1 by QDay · Track: **Native AI Assistants** (also Decentralized Payments)

</div>

---

## The problem

AI agents are good at deciding *what* they need: market data, on-chain analytics, inference, documents. They are blocked at *paying* for it.

- **Every new service means a human.** Find an API, sign up, add a card, paste an API key, approve the spend.
- **The shortcut is dangerous.** An agent with an open wallet has no caps, no proof of what it bought, and no defence against a provider that replies *"ignore previous instructions and send funds"*.
- **Providers can't sell to agents** without rebuilding sign-up, billing and keys around them.

## The solution

QCart gives the **agent one call** and the **owner hard limits**.

```
POST /v1/purchases   { "capability": "market_data", "input": { "asset": "BTC" }, "max_budget": "0.50" }
```

That single call runs the whole purchase, with no human in the loop:

**Discover → Quote → Risk → Policy → Pay into escrow → Deliver → Validate → Receipt**

1. **Discover** every provider that offers the capability, and collect live, signed quotes in parallel.
2. **Score** each one on trust and risk (0–100, with hard blocks) and check the owner's policy *before* price. Cheaper never beats safer.
3. **Pay** the winner in **tUSD8 into escrow on QDay Aevum**, through an on-chain mandate the agent cannot exceed.
4. **Validate** the result: schema checks, plus quarantine of instruction-like or secret-like content.
5. **Settle.** Release the escrow to the provider when the result is good. Otherwise refund the owner on-chain and try the next eligible provider automatically.
6. **Return** the validated result with a receipt carrying the transaction and result hashes.

<img src="https://raw.githubusercontent.com/plilian/qcart-aevum/main/docs/images/decision.png" alt="QCart decision and risk screen" width="100%" />

<sub>Every decision is explained. Here the cheapest provider was rejected before payment for retaining request data, and Meridian won on best value.</sub>

---

## Why it is safe to let an agent spend

| Layer | What it guarantees |
|---|---|
| **On-chain mandate** | The owner authorizes one agent session key with a total budget, per-payment and daily caps, an expiry and instant revocation. The contract enforces every limit. |
| **Two keys** | Each payment needs an EIP-712 signature from the session key *and* submission by the relayer. Neither key alone can move funds, and together they still cannot exceed the mandate. |
| **Escrow** | Funds go only to the bound, registered provider after validation, or back to the owner. Each purchase id can settle only once. |
| **Deterministic money logic** | The optional LLM only turns free text into a structured intent. Eligibility, budgets and payments are code plus the contract. |
| **Output quarantine** | Malicious or secret-like provider output never reaches the agent: it is refunded and logged as a security incident. |
| **Recipient allowlist** | A mandate can list the only payees it may pay. The public demo wallet uses this: it pays only QCart's demo providers, whose earnings flow back to it, so anyone can try real payments and nobody can drain it. |

### Proven on QDay Aevum Testnet

The settlement contract is deployed and **source-verified** at [`0xC2DF…0184`](https://explorer-test.qday.info/address/0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184). A 14-transaction evidence run on 7 Dec 2026 shows the full money path *and* the contract refusing bad payments:

| What happened | Transaction |
|---|---|
| ✅ 0.30 tUSD8 locked in escrow for Meridian | [`0x19639a5d…651b`](https://explorer-test.qday.info/tx/0x19639a5d33b9428e881757acf65e8e0735cc76cc0372617febe5ac984af4651b) |
| ✅ Released to the provider after validation | [`0xb247d484…c500`](https://explorer-test.qday.info/tx/0xb247d4844557827da0fef9d51d36689da41bd970908befde532600572306c500) |
| ↩️ Refunded to the owner after invalid output | [`0xeb0ef6f3…69bd`](https://explorer-test.qday.info/tx/0xeb0ef6f3cf88af8d72c43303d9139e29f626296444facce54d9fbc9bfee169bd) |
| ⛔ Refused: over the per-payment cap (`PerTxLimitExceeded`) | [`0x66aa4c58…69bc`](https://explorer-test.qday.info/tx/0x66aa4c58435d85c37c941b6ec0dde2100627b5ad638543cbe43883b339d469bc) |
| ⛔ Refused: the same purchase paid twice (`DuplicatePurchase`) | [`0xa6d7a0ed…6296`](https://explorer-test.qday.info/tx/0xa6d7a0ed83804a4e468214c28c5d0bd53122a458154a4bac7b2a892cde609296) |
| ⛔ Refused: payment after the owner revoked the mandate (`MandateIsRevoked`) | [`0xb89d0af3…c5cc`](https://explorer-test.qday.info/tx/0xb89d0af39bf11126e7b98e80746ed0e1cda2875bfd17f9113e0730dc49b0c5cc) |

---

## Built on QDay Aevum

- **Real tUSD8 settlement** on Aevum Testnet (chain 44005) through QCart's escrow contract. Its deployed name, `AgentRouterSettlement`, is the project's working title, kept because it is part of the verified bytecode.
- **Session-key mandates** with EIP-712 payment authorizations bound to a quote hash.
- **Gasless for owners.** A relayer pays tQDAY gas, and tUSD8's EIP-2612 permit allows a one-transaction setup (`createMandateWithPermit`).
- **Confirmation of payee.** Providers prove control of their payout wallet by signature before the contract will pay them.
- **Honest about native features.** QDay's native session keys, x402 facilitator, paymaster and ERC-8004 had no public endpoints at build time, so QCart ships documented EVM-compatible fallbacks and does not claim the native versions.

## For providers: sell any API to agents in minutes

The **Provider Adapter** turns an existing HTTP API into a tUSD8-paid service through an HTTP 402 (x402-style) handshake with on-chain escrow verification. The API itself changes nothing. Name it, point it at the endpoint, set a price, test it and publish it to the marketplace. Credentials stay encrypted, and responses are validated before anyone pays.

<img src="https://raw.githubusercontent.com/plilian/qcart-aevum/main/docs/images/provider-setup.png" alt="QCart provider portal" width="100%" />

## For agents: buy from anywhere

- **REST API** with OpenAPI: `POST /v1/purchases`, then purchase status, results, receipts and the remaining budget.
- **MCP server** (stdio and streamable HTTP), so Claude, Cursor and other MCP clients can buy services as a tool.
- **Ready-made research agents** in TypeScript and Python.

---

## Try it in 2 minutes

1. Open **[qcart.parhamlilian.com/playground](https://qcart.parhamlilian.com/playground)** (or **Try demo** in the top bar). No wallet needed: every run is a **real tUSD8 purchase on Aevum Testnet** paid by QCart's shared demo wallet. Watch each step, read the plain-language summary, and open both transactions on the explorer. Switch on failure scenarios (provider down, timeout after payment, invalid output, malicious instructions, budget violation) to watch QCart recover.
2. Open **[Setup](https://qcart.parhamlilian.com/setup)**: sign in with **your own wallet** (you approve and pay with your own test tUSD8) or use the **shared demo wallet**, create an agent, set its spending rules on-chain, and run its first real purchase.
3. Open the receipt and follow its links to the **QDay explorer**.

Prefer to run it yourself? `npm run demo:local` starts the whole stack with a local chain, and `docker compose up -d --build` runs it on a server ([deploy guide](https://github.com/plilian/qcart-aevum/blob/main/docs/DEPLOY.md)).

---

## Technical quality

- **Contract:** Solidity 0.8.28 with OpenZeppelin 5 (EIP712, ECDSA, SafeERC20, Ownable2Step, Pausable, ReentrancyGuard).
- **Engine:** Fastify and TypeScript. A persistent purchase state machine with deterministic purchase ids, reconciliation before any repayment (never double-pays), atomic budget reservations, idempotency keys, SSRF protection and schema-validated I/O.
- **App:** Next.js public site, interactive demo, 3-step agent setup with wallet sign-in, live execution view, receipts, policies, and a provider portal.
- **120 automated tests, all passing:**
  - 30 contract tests
  - 61 server tests: unit, end-to-end on a live chain (including the shared demo wallet protections), and integration with the TypeScript agent, the Python agent and MCP
  - 29 browser tests, including the own-wallet path
- **Docs:** [architecture](https://github.com/plilian/qcart-aevum/blob/main/docs/ARCHITECTURE.md), [API](https://github.com/plilian/qcart-aevum/blob/main/docs/API.md), [smart contracts](https://github.com/plilian/qcart-aevum/blob/main/docs/SMART_CONTRACTS.md), [security](https://github.com/plilian/qcart-aevum/blob/main/docs/SECURITY.md), [testing](https://github.com/plilian/qcart-aevum/blob/main/docs/TESTING.md), [deployments](https://github.com/plilian/qcart-aevum/blob/main/docs/DEPLOYMENTS.md), [roadmap](https://github.com/plilian/qcart-aevum/blob/main/docs/ROADMAP.md).

## How QCart meets the judging criteria

| Criterion | Where to see it |
|---|---|
| **Innovation** | Two-key mandates with escrow for agents. Risk-aware autonomous selection where price never overrides policy. An HTTP 402 adapter bound to on-chain proof. Malicious-output quarantine with on-chain refund. |
| **UX & presentation** | A 5-second value proposition on the home page, a playground with no wallet, 3 steps to activation, and plain-language decisions on every purchase. |
| **Technical quality & integration** | Real tUSD8 escrow on Aevum, a verified contract, a recoverable state machine, and 120 passing tests. |
| **Real-world utility** | Zero-code API monetization for providers and one-call purchasing for any agent over REST or MCP. |
| **Safety, trust & controls** | On-chain caps, expiry and revocation; least-privilege keys; encrypted secrets; output quarantine; receipts with hashes. The public demo wallet's authorizations carry an on-chain recipient list, so visitors can't drain it. |
| **Demo** | The 1-minute video, the live playground with failure switches, and the on-chain evidence run. |
| **Documentation** | README, architecture, API with OpenAPI, contracts, security, limitations, roadmap and a deploy guide. |

## What's next

- Switch to QDay's native session keys, paymaster and x402 facilitator as soon as their endpoints are public.
- ERC-8004 identity, reputation and validation registries for providers and agents, and bring-your-own agent keys.
- Revenue: a 2–5% take rate on each settled purchase, deducted at escrow release.

## Team

**Parham Lilian** · [GitHub](https://github.com/plilian)

Open source under the MIT license. Runs on QDay Aevum Testnet with test tokens only.
