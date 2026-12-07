import type { AppContext } from '../context.js';

/** OpenAPI 3.1 description of the agent-facing API and the Provider Adapter. */
export function openApiSpec(ctx: AppContext) {
  const err = { $ref: '#/components/schemas/Error' };
  const auth = [{ AgentKey: [] }];
  const json = (schema: object) => ({ content: { 'application/json': { schema } } });
  const errors = {
    400: { description: 'Validation error', ...json(err) },
    401: { description: 'Missing, unknown, expired or revoked credential / invalid request signature', ...json(err) },
    403: { description: 'Scope or ownership violation', ...json(err) },
    409: { description: 'Conflict (e.g. idempotency key reused with a different request)', ...json(err) },
    429: { description: 'Rate limited', ...json(err) },
  };
  return {
    openapi: '3.1.0',
    info: {
      title: 'QCart API',
      version: '0.1.0',
      description:
        'Autonomous service purchasing for AI agents, settled in tUSD8 on QDay Aevum Testnet (chain 44005). ' +
        'Agents authenticate with a scoped API key. Optional HMAC request signing: X-QCart-Timestamp + X-QCart-Signature = hex(HMAC-SHA256(signing_secret, `${timestamp}.${raw_body}`)).',
    },
    servers: [{ url: ctx.cfg.PUBLIC_API_URL }],
    components: {
      securitySchemes: { AgentKey: { type: 'http', scheme: 'bearer', description: 'Agent API key (qc_sk_…)' } },
      schemas: {
        Error: {
          type: 'object',
          properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {} }, required: ['code', 'message'] } },
        },
        PurchaseRequest: {
          type: 'object',
          required: ['max_budget', 'idempotency_key'],
          properties: {
            capability: { type: 'string', example: 'market_data', description: 'Structured request (preferred). One of capability or task is required.' },
            input: { type: 'object', example: { asset: 'BTC', currency: 'USD' } },
            task: { type: 'string', description: 'Natural-language task; parsed deterministically (or by the optional LLM, schema-validated).' },
            max_budget: { type: 'string', example: '0.50', description: 'Maximum tUSD8 for this purchase (decimal string)' },
            optimization: { type: 'string', enum: ['best_value', 'lowest_cost', 'fastest'], default: 'best_value' },
            idempotency_key: { type: 'string', minLength: 8, description: 'Same key + same request returns the original purchase; never pays twice.' },
            agent_id: { type: 'string', description: 'Optional; must match the credential’s agent' },
            max_latency_ms: { type: 'integer' },
            privacy: { type: 'object', properties: { allow_data_retention: { type: 'boolean' } } },
            reuse_recent_result: { type: 'boolean', default: true },
            wait: { type: 'boolean', default: true, description: 'Wait for completion (up to ~75 s) or return 202 immediately' },
            simulate: { type: 'boolean', default: false, description: 'Run without any blockchain transaction (clearly labelled)' },
          },
        },
        Purchase: {
          type: 'object',
          properties: {
            purchase_id: { type: 'string' },
            reference: { type: 'string' },
            status: { type: 'string', enum: ['created', 'planning', 'discovering', 'evaluating', 'provider_selected', 'awaiting_authorization', 'budget_reserved', 'payment_submitted', 'payment_pending', 'payment_confirmed', 'service_executing', 'recovering', 'result_validating', 'completed', 'blocked', 'failed', 'cancelled'] },
            mode: { type: 'string', enum: ['live', 'simulated'] },
            selected_provider: { type: 'object' },
            decision: { type: 'object', description: 'Selected provider, eligible alternatives, rejected providers with reasons, ranking weights' },
            risk: { type: 'object', description: 'Risk score 0–100, factors and policy checks' },
            payment: { type: 'object', description: 'Payment state, amount, network, transactions with explorer links' },
            amount_spent: { type: 'string' },
            remaining_budget: { type: 'string' },
            result: {},
            receipt: { type: 'object' },
            error: { type: 'object' },
          },
        },
      },
    },
    paths: {
      '/v1/agent/me': { get: { summary: 'Test the connection', security: auth, responses: { 200: { description: 'OK' }, ...errors } } },
      '/v1/purchases': {
        post: {
          summary: 'purchase_service — discover, evaluate, pay and deliver autonomously',
          security: auth,
          requestBody: { required: true, ...json({ $ref: '#/components/schemas/PurchaseRequest' }) },
          responses: { 200: { description: 'Final (or current) purchase state', ...json({ $ref: '#/components/schemas/Purchase' }) }, 202: { description: 'Accepted (wait=false)' }, ...errors },
        },
        get: { summary: 'List this agent’s purchases', security: auth, responses: { 200: { description: 'OK' } } },
      },
      '/v1/purchases/{id}': { get: { summary: 'get_purchase_status', security: auth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'OK', ...json({ $ref: '#/components/schemas/Purchase' }) }, ...errors } } },
      '/v1/purchases/{id}/result': { get: { summary: 'get_result', security: auth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Validated result' }, 409: { description: 'Not completed' } } } },
      '/v1/purchases/{id}/receipt': { get: { summary: 'get_receipt', security: auth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Receipt with transaction hashes and explorer links' } } } },
      '/v1/purchases/{id}/recover': { post: { summary: 'Resume an interrupted purchase (reconciles on-chain first; never pays twice)', security: auth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'OK' } } } },
      '/v1/services': { get: { summary: 'discover_services', security: auth, parameters: ['capability', 'category', 'max_price', 'q'].map((n) => ({ name: n, in: 'query', schema: { type: 'string' } })), responses: { 200: { description: 'OK' } } } },
      '/v1/services/compare': { post: { summary: 'compare_providers', security: auth, requestBody: json({ type: 'object', properties: { capability: { type: 'string' }, service_ids: { type: 'array', items: { type: 'string' } } } }), responses: { 200: { description: 'OK' } } } },
      '/v1/services/{id}/evaluate': { get: { summary: 'evaluate_provider (policy-aware, no payment)', security: auth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'OK' } } } },
      '/v1/budget': { get: { summary: 'get_budget (off-chain policy + on-chain mandate)', security: auth, responses: { 200: { description: 'OK' } } } },
      '/v1/policy': { get: { summary: 'get_agent_policy', security: auth, responses: { 200: { description: 'OK' } } } },
      '/x402/{service}': {
        post: {
          summary: 'Provider Adapter: payment-enabled service endpoint (HTTP 402 handshake)',
          description: 'Without X-PAYMENT → 402 with payment requirements and a signed quote bound to the request. With X-PAYMENT (base64 JSON {x402Version, scheme:"qcart-escrow", network, payload:{quoteId, purchaseId, txHash}}) → on-chain escrow verified, upstream executed, result returned with X-PAYMENT-RESPONSE.',
          parameters: [{ name: 'service', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Delivered result' }, 402: { description: 'Payment required (quote)' }, 409: { description: 'Payment proof reused' } },
        },
      },
      '/v1/network': { get: { summary: 'Network, token and contract configuration', responses: { 200: { description: 'OK' } } } },
      '/v1/marketplace/services': { get: { summary: 'Public marketplace listing', responses: { 200: { description: 'OK' } } } },
    },
  };
}
