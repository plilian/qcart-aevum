# Known limitations, business model & mainnet roadmap

## Known limitations (hackathon build)
- **Testnet only.** QDay Aevum Testnet (44005) with tUSD8 test tokens. No mainnet deployment; the contract is not audited.
- **QDay native primitives not yet usable.** Session keys, the x402 facilitator, ERC-4337 bundler/paymaster and ERC-8004 registries had no public endpoints or addresses at build time. QCart uses documented EVM fallbacks (see README) and does not claim to use the native versions.
- **Custodial session keys.** QCart generates and stores (encrypted) one session key per agent so agents integrate with a single HTTP call. Bring-your-own keys are planned.
- **One relayer key = admin + operator** in the hackathon deployment.
- **Demo providers are self-hosted** by this project. Market data is deterministic fixture data, clearly flagged `is_live_market_data: false`, unless `MARKET_DATA_LIVE=true` (Meridian then uses CoinGecko's public API). Aevum Address Insights reads the Aevum RPC live. Lexicon and Brevity run real algorithms on the submitted text.
- **Playground failure scenarios are shared.** They switch a demo provider's next response for everyone.
- **Task planning** covers single-capability tasks plus result reuse; multi-step decomposition is done by the calling agent (as the bundled research agent does for several assets).
- **Validation is deterministic and heuristic**: schema, freshness, consistency and injection checks, not a proof of correctness.
- **Single-instance execution.** DB leases prevent double execution, but horizontal scaling needs a shared job queue.
- **Reputation starts empty.** Rankings use only real paid deliveries (simulations never count), so new providers show "limited history".
- **No email or webhook notifications.**

## Business model
| Revenue line | Description |
|---|---|
| Marketplace take rate | 2–5% of each settled purchase, deducted at escrow release (contract change: fee recipient + basis points) |
| Managed Provider Adapter | Hosted adapters with SLAs, analytics, payout reports and custom domains for API providers |
| Agent operator plans | Advanced policies (per-provider budgets, time windows, approval workflows), team roles, audit exports |
| Enterprise monitoring | Spend analytics, anomaly alerts, SIEM export |

Unit economics: purchases are small (cents) but frequent and automated. Agent workflows can generate hundreds of purchases per day, so the take rate scales with agent activity rather than with human checkout sessions.

## Go-to-market
1. **Supply first:** onboard API providers already selling to developers (market data, on-chain analytics, AI inference) with the zero-code adapter.
2. **Distribution through agent frameworks:** the MCP server, plus REST examples for LangChain, CrewAI and custom agents. One tool, `purchase_service`, unlocks the whole marketplace.
3. **QDay ecosystem:** list Aevum-native data services (address insights, payments analytics) and co-market with QDay dapps.

## Path to mainnet (QDay chain 44002)
1. Replace fallback mandates with **QDay native session keys / spending limits** once published, keeping the same policy engine.
2. Use the **stablecoin paymaster** so owners never hold gas, and **ERC-4337 smart accounts** for owners and agents.
3. Interoperate with the **official x402 facilitator** (also support the `exact` scheme with tUSD8 EIP-3009 for external x402 clients).
4. **ERC-8004** identity, reputation and validation registries for providers and agents.
5. Bring-your-own session keys (agent-held keys, two-phase quote → sign).
6. Contract audit, multisig admin, separate operators, monitoring and alerting.
7. Provider-signed delivery attestations and dispute windows for higher-value services.
8. Mainnet launch with a small set of vetted providers and capped mandates.
