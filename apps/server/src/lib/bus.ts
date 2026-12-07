import { EventEmitter } from 'node:events';

/** In-process event bus used to stream purchase execution events to the UI (SSE). */
export const bus = new EventEmitter();
bus.setMaxListeners(500);

export type PurchaseEvent = {
  purchaseId: string;
  seq: number;
  type: string;
  stage: string;
  status: string;
  message: string;
  data?: unknown;
  at: string;
};
