import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { api, startHarness, type Harness } from './harness.js';

const run = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let h: Harness;
let key: string;
let secret: string;

beforeAll(async () => {
  h = await startHarness();
  const session = (await api(h, 'POST', '/v1/auth/demo')).body.session_token;
  const cred = await api(h, 'POST', `/v1/owner/agents/${h.demo.researchId}/credentials`, { session, body: {} });
  key = cred.body.api_key;
  secret = cred.body.signing_secret;
});
afterAll(async () => h?.stop());

describe('external agent integrations', () => {
  it('TypeScript research agent identifies the gap, buys market data, and finishes its task (with HMAC signing)', async () => {
    const { stdout } = await run(process.execPath, ['--import', 'tsx', path.join(repo, 'examples/agent-ts/research-agent.ts'), 'Write a market brief on BTC and ETH'], {
      env: { ...process.env, QCART_API_URL: h.apiUrl, QCART_API_KEY: key, QCART_SIGNING_SECRET: secret, ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' },
      cwd: path.join(repo, 'apps/server'),
      timeout: 90_000,
    });
    expect(stdout).toMatch(/I have no market data source/);
    expect(stdout).toMatch(/got\s+BTC from Meridian Market Data API/);
    expect(stdout).toMatch(/got\s+ETH/);
    expect(stdout).toMatch(/# Market brief/);
    expect(stdout).toMatch(/lock 0x[0-9a-f]{64}/);
  });

  it('Python research agent (stdlib only) completes its workflow', async () => {
    const { stdout } = await run('python3', [path.join(repo, 'examples/agent-python/research_agent.py'), 'Brief me on SOL and ETH'], {
      env: { ...process.env, QCART_API_URL: h.apiUrl, QCART_API_KEY: key },
      timeout: 90_000,
    });
    expect(stdout).toMatch(/got\s+SOL via Meridian Market Data API for 0.30 tUSD8/);
    expect(stdout).toMatch(/# Momentum brief/);
    expect(stdout).toMatch(/lock tx 0x[0-9a-f]{64}/);
  });

  it('MCP server exposes the purchasing tools and completes a purchase over stdio', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', path.join(repo, 'packages/mcp/src/index.ts')],
      env: { ...(process.env as Record<string, string>), QCART_API_URL: h.apiUrl, QCART_API_KEY: key },
      cwd: path.join(repo, 'packages/mcp'),
    });
    const client = new Client({ name: 'test-client', version: '0.0.1' });
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(['compare_providers', 'discover_services', 'evaluate_provider', 'get_agent_policy', 'get_budget', 'get_purchase_status', 'get_receipt', 'get_result', 'purchase_service'].sort());
    const disc: any = await client.callTool({ name: 'discover_services', arguments: { capability: 'market_data' } });
    expect(JSON.parse(disc.content[0].text)).toHaveLength(3);
    const res: any = await client.callTool({ name: 'purchase_service', arguments: { capability: 'market_data', input: { asset: 'BNB', currency: 'USD' }, max_budget: '0.50' } });
    const out = JSON.parse(res.content[0].text);
    expect(out.status).toBe('completed');
    expect(out.payment_state).toBe('released');
    const receipt: any = await client.callTool({ name: 'get_receipt', arguments: { purchase_id: out.purchase_id } });
    expect(JSON.parse(receipt.content[0].text).lock_tx_hash).toMatch(/^0x/);
    await client.close();
  });
});
