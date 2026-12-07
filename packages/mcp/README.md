# QCart MCP server

Gives any MCP-capable agent autonomous purchasing with tUSD8 on QDay Aevum Testnet. It is a thin, stateless gateway over the QCart REST API. The agent's scoped API key is its only credential, and every limit is still enforced by QCart's policy engine and the settlement contract.

## Tools
| Tool | Purpose |
|---|---|
| `purchase_service` | Discover, evaluate, pay (escrow on Aevum), deliver and validate in one call |
| `discover_services` | List services for a capability or category with prices and measured performance |
| `compare_providers` | Side-by-side comparison (no payment) |
| `evaluate_provider` | Policy eligibility for one service (no payment) |
| `get_purchase_status` | State and timeline |
| `get_result` | Validated result |
| `get_receipt` | Transaction hashes and explorer links |
| `get_budget` | Remaining budget (policy and on-chain mandate) |
| `get_agent_policy` | Owner rules in plain language |

## stdio (Claude Desktop, Claude Code, IDE agents)
```json
{
  "mcpServers": {
    "qcart": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/qcart/packages/mcp/src/index.ts"],
      "env": { "QCART_API_URL": "http://localhost:4000", "QCART_API_KEY": "qc_sk_..." }
    }
  }
}
```

## Streamable HTTP
```bash
QCART_API_URL=http://localhost:4000 npx tsx src/index.ts --http --port 4300
# endpoint: http://localhost:4300/mcp   header: Authorization: Bearer qc_sk_...
```
A fresh server is created per request and bound to the caller's own key, so there is no shared state.

Tested in `apps/server/test/integrations.test.ts`: it lists the tools, discovers the 3 market-data providers, completes a purchase with escrow lock and release, and fetches the receipt.
