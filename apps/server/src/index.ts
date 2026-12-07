import { loadDotEnv } from './lib/env.js';
loadDotEnv();
import { buildApp } from './app.js';
import { seedDemo, publishDemoServices, ensureDemoMandate } from './seed.js';
import { revokeUnrestrictedDemoMandates, startDemoRecycler } from './demo/demo-wallet.js';
import { sleep } from './lib/mutex.js';

async function main() {
  const { app, ctx, orch } = await buildApp();
  const { cfg } = ctx;

  // Single-instance deployment: release execution leases held by a previous process, then resume work.
  await ctx.db.query(`UPDATE purchases SET locked_by=NULL, lease_until=NULL WHERE locked_by IS NOT NULL`);

  await app.listen({ host: cfg.HOST, port: cfg.PORT });
  const net = ctx.chain ? ctx.chain.info() : null;
  app.log.info(
    net
      ? `Live settlement on ${net.name} (chain ${net.chainId}); settlement ${net.settlementAddress}; relayer ${net.relayerAddress}`
      : 'No settlement chain configured: purchases run in clearly labelled SIMULATION mode (set SETTLEMENT_ADDRESS and RELAYER_PRIVATE_KEY for Aevum Testnet).',
  );

  if (cfg.SEED_DEMO_DATA) {
    const seeded = await seedDemo(ctx);
    void (async () => {
      for (let i = 0; i < 30; i++) {
        const r = await publishDemoServices(ctx).catch((e) => ({ published: 0, pending: [String(e)] }));
        if (!r.pending.length) {
          app.log.info(`Demo services published: ${r.published}`);
          break;
        }
        if (i === 0 || i % 5 === 4) app.log.warn(`Waiting for demo providers (${r.pending.length} pending): ${r.pending[0]}`);
        await sleep(5000);
      }
      if (ctx.chain && cfg.DEMO_OWNER_PRIVATE_KEY) {
        await revokeUnrestrictedDemoMandates(ctx).catch((e) => app.log.warn({ err: e }, 'unrestricted demo mandates not revoked'));
        const demoAgents = [seeded.research.id, seeded.playground.id];
        for (const id of demoAgents) await ensureDemoMandate(ctx, id).catch((e) => app.log.warn({ err: e }, 'demo mandate not created'));
        // Every round: return demo earnings to the demo wallet, then renew the demo agents' mandates if they ran low.
        startDemoRecycler(ctx, async () => {
          for (const id of demoAgents) await ensureDemoMandate(ctx, id);
        });
      }
    })();
  }

  await orch.recoverAll().catch(() => {});
  orch.startRecoveryLoop();

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
