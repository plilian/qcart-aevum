# External agent examples

Both agents do the same thing: they work on their own task (a crypto market brief), notice they have no market data, buy it through QCart (discovery, risk, policy, tUSD8 escrow on Aevum, validation all happen inside one call), and continue the task. They cite purchase references and transaction hashes as provenance.

| | Run | Notes |
|---|---|---|
| TypeScript | `QCART_API_KEY=qc_sk_... npx tsx examples/agent-ts/research-agent.ts "Write a market brief on BTC and ETH"` | Plain `fetch`, optional HMAC signing (`QCART_SIGNING_SECRET`), optional LLM planning and writing (`ANTHROPIC_API_KEY` or `OPENAI_API_KEY`), deterministic otherwise |
| Python | `QCART_API_KEY=qc_sk_... python3 examples/agent-python/research_agent.py "Brief me on SOL and ETH"` | Standard library only |

Both use **stable idempotency keys per task and asset**, so a crashed or retried run returns the original purchase instead of paying twice. They handle `completed`, `awaiting_authorization` (owner approval) and `blocked`/`failed` (they report the gap instead of guessing).

For local development, both pick up `apps/server/.data/demo-agent.json` (written by the server when it seeds the demo workspace) if no API key is set. Both are exercised by `apps/server/test/integrations.test.ts`.
