import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import crypto from 'node:crypto';
import { loadConfig, type Config } from './config.js';
import { createDb, type Db } from './db/db.js';
import { LiveSettlementChain, SimulatedSettlementChain, type SettlementChain } from './chain/chain.js';
import { setTokenDecimals } from './lib/money.js';
import type { AppContext } from './context.js';
import { Orchestrator } from './engine/orchestrator.js';
import { sendError } from './routes/http.js';
import { publicRoutes } from './routes/public.js';
import { ownerRoutes } from './routes/owner.js';
import { providerRoutes } from './routes/provider.js';
import { agentApiRoutes } from './routes/agent-api.js';
import { sha256 } from './lib/crypto.js';

export interface BuiltApp {
  app: FastifyInstance;
  ctx: AppContext;
  orch: Orchestrator;
}

export async function buildApp(opts: { env?: NodeJS.ProcessEnv; db?: Db; chain?: SettlementChain | null; logger?: boolean } = {}): Promise<BuiltApp> {
  const cfg: Config = loadConfig(opts.env ?? process.env);
  setTokenDecimals(cfg.TUSD8_DECIMALS);
  const app = Fastify({
    logger: opts.logger === false ? false : { level: cfg.LOG_LEVEL, redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-payment"]', 'req.headers["x-api-key"]'] },
    trustProxy: true,
    bodyLimit: 256 * 1024,
  });
  const db = opts.db ?? (await createDb({ databaseUrl: cfg.DATABASE_URL, pgliteDir: cfg.PGLITE_DATA_DIR }));
  const chain = opts.chain !== undefined ? opts.chain : cfg.chainLive ? new LiveSettlementChain(cfg) : null;
  const ctx: AppContext = {
    cfg,
    db,
    chain,
    sim: new SimulatedSettlementChain(cfg),
    instanceId: `inst_${crypto.randomBytes(6).toString('hex')}`,
    log: app.log,
  };
  const orch = new Orchestrator(ctx);

  // Keep the raw body for HMAC request-signature verification.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as any).rawBody = body;
    if (!body) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch {
      const err: any = new Error('Body is not valid JSON');
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || origin === cfg.WEB_ORIGIN || origin.startsWith('http://localhost:')),
    credentials: true,
    exposedHeaders: ['x-payment-response'],
  });
  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    keyGenerator: (req) => {
      const auth = req.headers.authorization;
      return auth?.startsWith('Bearer qc_sk_') ? `key:${sha256(auth).slice(0, 16)}` : req.ip;
    },
    allowList: (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip) && cfg.NODE_ENV !== 'production',
  });
  app.setErrorHandler((e, _req, reply) => sendError(reply, e, ctx.log));
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));

  await publicRoutes(app, ctx, orch);
  await ownerRoutes(app, ctx, orch);
  await providerRoutes(app, ctx);
  await agentApiRoutes(app, ctx, orch);

  app.addHook('onClose', async () => {
    orch.stop();
    if (!opts.db) await db.close();
  });
  return { app, ctx, orch };
}
