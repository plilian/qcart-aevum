import type { Config } from '../config.js';

/**
 * Provider-agnostic LLM adapter (optional). QCart never needs an LLM to purchase: structured requests
 * and the deterministic parser cover every supported workflow. When configured, the LLM is used only to turn
 * free-text tasks into a structured intent, and its output is validated against a strict schema.
 * The LLM never sees credentials, never signs, and cannot change policies or limits.
 */
export async function llmJson(cfg: Config, system: string, user: string): Promise<unknown | null> {
  if (cfg.LLM_PROVIDER === 'none' || !cfg.LLM_API_KEY) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    if (cfg.LLM_PROVIDER === 'anthropic') {
      const res = await fetch(`${cfg.LLM_BASE_URL ?? 'https://api.anthropic.com'}/v1/messages`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': cfg.LLM_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: cfg.LLM_MODEL ?? 'claude-haiku-5-5', max_tokens: 400, system, messages: [{ role: 'user', content: user }] }),
      });
      if (!res.ok) return null;
      const j: any = await res.json();
      return extractJson(j?.content?.[0]?.text ?? '');
    }
    const res = await fetch(`${cfg.LLM_BASE_URL ?? 'https://api.openai.com'}/v1/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.LLM_API_KEY}` },
      body: JSON.stringify({
        model: cfg.LLM_MODEL ?? 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) return null;
    const j: any = await res.json();
    return extractJson(j?.choices?.[0]?.message?.content ?? '');
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractJson(text: string): unknown | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}
