/** Consistent error envelope for REST, MCP and the adapter. */
export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'POLICY_BLOCKED'
  | 'NO_ELIGIBLE_PROVIDER'
  | 'INSUFFICIENT_BUDGET'
  | 'AGENT_PAUSED'
  | 'AGENT_REVOKED'
  | 'CHAIN_NOT_CONFIGURED'
  | 'PAYMENT_REQUIRED'
  | 'PAYMENT_INVALID'
  | 'PROOF_REUSED'
  | 'QUOTE_EXPIRED'
  | 'UPSTREAM_ERROR'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_INVALID'
  | 'SSRF_BLOCKED'
  | 'INTERNAL';

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status = 400,
    public readonly details?: unknown,
  ) {
    super(message);
  }
  toJSON() {
    return { error: { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) } };
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`, 404);
export const unauthorized = (msg = 'Authentication required') => new AppError('UNAUTHORIZED', msg, 401);
export const forbidden = (msg = 'Not allowed') => new AppError('FORBIDDEN', msg, 403);
export const badRequest = (msg: string, details?: unknown) => new AppError('VALIDATION_ERROR', msg, 400, details);
