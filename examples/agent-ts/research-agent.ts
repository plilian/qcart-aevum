/**
 * Example external AI agent (TypeScript) — a research agent that buys the data it lacks through QCart.
 *
 * The agent is working on its own task (a market brief). It has no market-data source of its own, notices the
 * gap, and calls QCart, which autonomously discovers, evaluates, pays (tUSD8 on QDay Aevum Testnet) and
 * delivers validated data. The agent then continues its original workflow and cites the on-chain receipts.
 *
 * Run (server must be running):
 *   QCART_API_KEY=qc_sk_... npx tsx research-agent.ts "Write a market brief on BTC and ETH"
 * Optional: QCART_SIGNING_SECRET (HMAC request signing), ANTHROPIC_API_KEY or OPENAI_API_KEY (LLM planning
 * and writing; otherwise a deterministic planner/writer is used), QCART_SIMULATE=1 (no blockchain tx).
 * No SDK needed: plain fetch.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const API = (process.env.QCART_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const CRED_FILE = process.env.QCART_CREDENTIALS_FILE ?? path.resolve(import.meta.dirname ?? '.', '../../apps/server/.data/demo-agent.json');
const fileCred = fs.existsSync(CRED_FILE) ? JSON.parse(fs.readFileSync(CRED_FILE, 'utf8')) : {};
const API_KEY: string | undefined = process.env.QCART_API_KEY ?? fileCred.api_key;
const SIGNING_SECRET: string | undefined = process.env.QCART_SIGNING_SECRET ?? (process.env.QCART_SIGN === '1' ? fileCred.signing_secret : undefined);
const SIMULATE = process.env.QCART_SIMULATE === '1';
const MAX_PER_PURCHASE = process.env.MAX_BUDGET_PER_PURCHASE ?? '0.50';

type Need = { capability: 'market_data'; input: { asset: string; currency: string }; why: string };

function log(step: string, msg: string) {
  console.log(`[research-agent] ${step.padEnd(9)} ${msg}`);
}

// ------------------------------------------------------------------ QCart client (REST)
async function qcart(method: string, route: string, body?: unknown): Promise<any> {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const headers: Record<string, string> = { authorization: `Bearer ${API_KEY}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (SIGNING_SECRET) {
    const ts = String(Math.floor(Date.now() / 1000));
    headers['x-qcart-timestamp'] = ts;
    headers['x-qcart-signature'] = crypto.createHmac('sha256', SIGNING_SECRET).update(`${ts}.${raw}`).digest('hex');
  }
  const res = await fetch(`${API}${route}`, { method, headers, body: body === undefined ? undefined : raw });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 409) throw new Error(`${json?.error?.code ?? res.status}: ${json?.error?.message ?? 'request failed'}`);
  return json;
}

// ------------------------------------------------------------------ optional LLM (provider-agnostic)
async function llm(system: string, user: string): Promise<string | null> {
  try {
    if (process.env.ANTHROPIC_API_KEY) {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: process.env.LLM_MODEL ?? 'claude-haiku-5-5', max_tokens: 700, system, messages: [{ role: 'user', content: user }] }),
      });
      const j: any = await r.json();
      return j?.content?.[0]?.text ?? null;
    }
    if (process.env.OPENAI_API_KEY) {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({ model: process.env.LLM_MODEL ?? 'gpt-4o-mini', messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      });
      const j: any = await r.json();
      return j?.choices?.[0]?.message?.content ?? null;
    }
  } catch {
    /* fall back to deterministic behaviour */
  }
  return null;
}

// ------------------------------------------------------------------ 1. plan: what does the task need that I don't have?
const KNOWN = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'AVAX'];
async function plan(task: string): Promise<Need[]> {
  const fromLlm = await llm(
    'You are a research agent planning a task. You have NO market data of your own. Reply with JSON only: {"assets":["BTC",...],"currency":"USD"} listing the crypto assets whose market data the task needs.',
    task,
  );
  let assets: string[] = [];
  let currency = /\beur\b|€/i.test(task) ? 'EUR' : 'USD';
  if (fromLlm) {
    try {
      const j = JSON.parse(fromLlm.slice(fromLlm.indexOf('{'), fromLlm.lastIndexOf('}') + 1));
      assets = (j.assets ?? []).map((a: string) => a.toUpperCase()).filter((a: string) => KNOWN.includes(a));
      if (j.currency === 'EUR') currency = 'EUR';
    } catch {
      /* ignore and fall back */
    }
  }
  if (!assets.length) {
    const up = task.toUpperCase();
    assets = KNOWN.filter((a) => new RegExp(`\\b${a}\\b`).test(up));
    if (/bitcoin/i.test(task) && !assets.includes('BTC')) assets.push('BTC');
    if (/ethereum/i.test(task) && !assets.includes('ETH')) assets.push('ETH');
    if (!assets.length) assets = ['BTC'];
  }
  return assets.map((asset) => ({ capability: 'market_data', input: { asset, currency }, why: `current ${asset} price, 24h change and volume` }));
}

// ------------------------------------------------------------------ 3. continue the original workflow
function analyse(data: Record<string, any>) {
  const rows = Object.values(data);
  const best = [...rows].sort((a, b) => b.change_24h_pct - a.change_24h_pct)[0];
  const worst = [...rows].sort((a, b) => a.change_24h_pct - b.change_24h_pct)[0];
  return rows.map((r) => {
    const range = r.high_24h && r.low_24h ? (r.price - r.low_24h) / (r.high_24h - r.low_24h) : null;
    return {
      ...r,
      momentum: r.change_24h_pct > 1 ? 'positive' : r.change_24h_pct < -1 ? 'negative' : 'flat',
      range_position: range === null ? null : Math.round(range * 100),
      leader: r === best,
      laggard: r === worst && rows.length > 1,
    };
  });
}

async function writeBrief(task: string, analysed: any[], receipts: string[], gaps: string[]) {
  const facts = analysed
    .map((a) => `- ${a.asset}: ${a.price.toLocaleString('en-US')} ${a.currency}, 24h ${a.change_24h_pct > 0 ? '+' : ''}${a.change_24h_pct}% (${a.momentum})${a.range_position !== null ? `, at ${a.range_position}% of its 24h range` : ''}${a.leader && analysed.length > 1 ? ' — strongest' : ''}${a.laggard ? ' — weakest' : ''}`)
    .join('\n');
  const prose = await llm('You are a concise financial research writer. Write 3 short sentences based only on the facts given. No advice.', `Task: ${task}\nFacts:\n${facts}`);
  const live = analysed.every((a) => a.is_live_market_data);
  return [
    `# Market brief`,
    ``,
    `_Task:_ ${task}`,
    ``,
    prose ?? `Data was purchased autonomously through QCart. ${analysed.length > 1 ? `${analysed.find((a) => a.leader)?.asset} led over the last 24 hours while ${analysed.find((a) => a.laggard)?.asset} lagged.` : `${analysed[0].asset} momentum is ${analysed[0].momentum}.`}`,
    ``,
    facts,
    ``,
    live ? '' : `> Note: the demo providers returned **fixture data**, not live market prices (field is_live_market_data=false).`,
    gaps.length ? `\n**Gaps:** ${gaps.join('; ')}` : '',
    ``,
    `## Provenance`,
    ...receipts,
  ].join('\n');
}

// ------------------------------------------------------------------ main loop
async function main() {
  if (!API_KEY) throw new Error('Set QCART_API_KEY (QCart → My Agents → credentials)');
  const task = process.argv.slice(2).join(' ') || 'Write a short market brief comparing BTC and ETH for an investment committee.';
  log('task', task);

  const me = await qcart('GET', '/v1/agent/me');
  log('connect', `authenticated as "${me.agent.name}" (live settlement: ${me.network.live_settlement ? 'yes' : 'no'})`);

  const needs = await plan(task);
  log('plan', `I have no market data source. Missing inputs: ${needs.map((n) => n.why).join('; ')}`);

  const budget = await qcart('GET', '/v1/budget');
  log('budget', `${budget.remaining} tUSD8 remaining (${budget.remaining_today} today)`);

  const taskHash = crypto.createHash('sha256').update(task).digest('hex').slice(0, 12);
  const data: Record<string, any> = {};
  const receipts: string[] = [];
  const gaps: string[] = [];
  for (const need of needs) {
    log('buy', `asking QCart for ${need.capability} ${JSON.stringify(need.input)} (max ${MAX_PER_PURCHASE} tUSD8)`);
    const p = await qcart('POST', '/v1/purchases', {
      capability: need.capability,
      input: need.input,
      max_budget: MAX_PER_PURCHASE,
      optimization: 'best_value',
      // deterministic per task+need: a retry after a crash returns the same purchase instead of paying twice
      idempotency_key: `research-${taskHash}-${need.input.asset}-${new Date().toISOString().slice(0, 13)}`,
      simulate: SIMULATE,
    });
    if (p.status === 'completed') {
      data[need.input.asset] = p.result;
      const r = p.receipt;
      const how = p.reused_from ? 'reused a fresh earlier purchase' : `${p.amount_spent} tUSD8 to ${p.selected_provider?.provider_name}`;
      log('got', `${need.input.asset} from ${p.selected_provider?.service_name ?? 'cache'} — ${how}; rejected: ${(p.decision?.rejected ?? []).map((x: any) => x.provider_name).join(', ') || 'none'}`);
      receipts.push(`- ${need.input.asset}: purchase ${p.reference}, ${p.mode === 'simulated' ? 'simulated (no tx)' : `lock ${r?.lock_tx_hash ?? 'n/a'}${r?.lock_explorer_url ? ` (${r.lock_explorer_url})` : ''}`}, result sha256 ${p.result_hash?.slice(0, 16)}…`);
    } else if (p.status === 'awaiting_authorization') {
      gaps.push(`${need.input.asset}: waiting for owner approval (${p.reference})`);
      log('wait', `${need.input.asset}: owner approval required by policy`);
    } else {
      gaps.push(`${need.input.asset}: ${p.error?.message ?? p.status}`);
      log('blocked', `${need.input.asset}: ${p.error?.message ?? p.status} — continuing without it`);
    }
  }

  if (!Object.keys(data).length) {
    log('result', 'Could not obtain any data within my spending rules. Reporting the gap instead of guessing.');
    console.log(`\nUnable to complete: ${gaps.join('; ')}`);
    return;
  }
  log('analyse', `continuing my own task with ${Object.keys(data).length} purchased dataset(s)`);
  const brief = await writeBrief(task, analyse(data), receipts, gaps);
  const outDir = path.resolve(import.meta.dirname ?? '.', 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `brief-${Date.now()}.md`);
  fs.writeFileSync(file, brief);
  console.log('\n' + brief + '\n');
  log('done', `brief written to ${path.relative(process.cwd(), file)}`);
}

main().catch((e) => {
  console.error(`[research-agent] error: ${e.message}`);
  process.exit(1);
});
