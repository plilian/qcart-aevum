import type { AppContext } from '../context.js';
import { newId } from '../lib/ids.js';

export async function audit(
  ctx: AppContext,
  e: {
    ownerId?: string | null;
    actorType: 'owner' | 'agent' | 'system' | 'provider';
    actorId?: string | null;
    action: string;
    targetType?: string;
    targetId?: string;
    data?: unknown;
  },
) {
  await ctx.db.query(
    `INSERT INTO audit_events (id, owner_id, actor_type, actor_id, action, target_type, target_id, data)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [newId('aud'), e.ownerId ?? null, e.actorType, e.actorId ?? null, e.action, e.targetType ?? null, e.targetId ?? null, e.data ?? null],
  );
}

export async function securityEvent(
  ctx: AppContext,
  e: {
    ownerId?: string | null;
    agentId?: string | null;
    purchaseId?: string | null;
    serviceId?: string | null;
    type: string;
    severity: 'info' | 'warning' | 'critical';
    message: string;
    data?: unknown;
  },
) {
  await ctx.db.query(
    `INSERT INTO security_events (id, owner_id, agent_id, purchase_id, service_id, type, severity, message, data)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [newId('sec'), e.ownerId ?? null, e.agentId ?? null, e.purchaseId ?? null, e.serviceId ?? null, e.type, e.severity, e.message, e.data ?? null],
  );
}

/** Product analytics. Never pass task contents, inputs, results or secrets here. */
export async function track(ctx: AppContext, name: string, props: Record<string, string | number | boolean | null> = {}) {
  await ctx.db.query(`INSERT INTO analytics_events (name, props) VALUES ($1,$2)`, [name, props]).catch(() => {});
}
