# Third-party notices

QCart is MIT licensed. It uses the following open-source software under their respective licenses. No third-party source code was copied into this repository except where noted.

| Component | License | Used for |
|---|---|---|
| OpenZeppelin Contracts 5 | MIT | SafeERC20, EIP712, ECDSA, Ownable2Step, Pausable, ReentrancyGuard, ERC20/ERC20Permit (local mock only) |
| Foundry (forge, anvil) | MIT / Apache-2.0 | Contract build, tests, local chain |
| solc / solc-js 0.8.28 | GPL-3.0 (compiler; output not affected) | Solidity compilation |
| viem | MIT | Aevum RPC, signing, ABI encoding (server, web, scripts) |
| Fastify, @fastify/cors, @fastify/cookie, @fastify/rate-limit | MIT | HTTP server |
| undici | MIT | SSRF-hardened outbound HTTP |
| Zod | MIT | Request/config validation |
| Ajv, ajv-formats | MIT | JSON Schema validation of service I/O |
| pg | MIT | PostgreSQL client |
| @electric-sql/pglite | Apache-2.0 / PostgreSQL | Embedded PostgreSQL for zero-setup runs and tests |
| @modelcontextprotocol/sdk | MIT | MCP server and test client |
| Next.js, React | MIT | Web application |
| Tailwind CSS | MIT | Styling |
| lucide-react | ISC | Icons |
| @fontsource-variable/inter (Inter) | OFL-1.1 | Typeface |
| clsx, server-only | MIT | Utilities |
| tsx, TypeScript, Vitest | MIT / Apache-2.0 | Tooling and tests |
| Playwright (Python) | Apache-2.0 | Browser end-to-end tests |

External services referenced (not bundled): QDay Aevum Testnet RPC and explorer; CoinGecko public API (optional, `MARKET_DATA_LIVE=true`); optional OpenAI or Anthropic APIs for free-text intents in the example agent.
