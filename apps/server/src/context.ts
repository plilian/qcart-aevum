import type { Config } from './config.js';
import type { Db } from './db/db.js';
import type { SettlementChain } from './chain/chain.js';

/** Dependency container shared by every module (keeps modules independently testable). */
export interface AppContext {
  cfg: Config;
  db: Db;
  /** Real settlement (Aevum Testnet, or Anvil in local dev/tests). Null when no chain is configured. */
  chain: SettlementChain | null;
  /** In-memory simulation used only for clearly-labelled simulated purchases. */
  sim: SettlementChain;
  instanceId: string;
  log: { info: (...a: any[]) => void; warn: (...a: any[]) => void; error: (...a: any[]) => void };
}
