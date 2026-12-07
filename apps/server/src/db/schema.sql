-- QCart schema (PostgreSQL / PGlite). Idempotent: safe to run on every start.
-- Token amounts are stored as BIGINT base units of tUSD8 (6 decimals). Never floats.

CREATE TABLE IF NOT EXISTS owners (
  id              TEXT PRIMARY KEY,
  wallet_address  TEXT NOT NULL UNIQUE,            -- lower-case 0x address
  display_name    TEXT,
  is_demo         BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS owner_sessions (
  token_hash  TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_nonces (
  nonce       TEXT PRIMARY KEY,
  address     TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  used        BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS agents (
  id                   TEXT PRIMARY KEY,
  owner_id             TEXT NOT NULL REFERENCES owners(id),
  name                 TEXT NOT NULL,
  slug                 TEXT NOT NULL,
  description          TEXT,
  integration_type     TEXT NOT NULL CHECK (integration_type IN ('rest','mcp')),
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','revoked')),
  session_key_address  TEXT NOT NULL,
  session_key_enc      TEXT NOT NULL,              -- AES-256-GCM, never returned by the API
  mandate_id           TEXT,                       -- bytes32 hex of the on-chain mandate
  mandate_tx_hash      TEXT,
  connection_tested_at TIMESTAMPTZ,
  last_active_at       TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, slug)
);

CREATE TABLE IF NOT EXISTS agent_credentials (
  id               TEXT PRIMARY KEY,
  agent_id         TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  prefix           TEXT NOT NULL,                  -- first characters, safe to display
  key_hash         TEXT NOT NULL UNIQUE,           -- sha256 of the full key
  signing_secret_enc TEXT NOT NULL,                -- HMAC request-signing secret (encrypted)
  scopes           TEXT[] NOT NULL,
  expires_at       TIMESTAMPTZ NOT NULL,
  revoked_at       TIMESTAMPTZ,
  last_used_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS policies (
  agent_id                  TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  total_budget_units        BIGINT NOT NULL,
  daily_limit_units         BIGINT NOT NULL,
  per_request_limit_units   BIGINT NOT NULL,
  per_tx_limit_units        BIGINT NOT NULL,
  allowed_categories        TEXT[] NOT NULL,
  allowed_provider_ids      TEXT[],                -- NULL = any verified/registered provider
  blocked_provider_ids      TEXT[] NOT NULL DEFAULT '{}',
  max_risk                  INT NOT NULL DEFAULT 29,
  review_risk_above         INT NOT NULL DEFAULT 29,
  manual_review_above_units BIGINT,                -- NULL = never
  allow_data_retention      BOOLEAN NOT NULL DEFAULT FALSE,
  allow_third_party_sharing BOOLEAN NOT NULL DEFAULT FALSE,
  allow_unverified_providers BOOLEAN NOT NULL DEFAULT FALSE,
  require_request_signature BOOLEAN NOT NULL DEFAULT FALSE,
  retry_limit               INT NOT NULL DEFAULT 2,
  expires_at                TIMESTAMPTZ NOT NULL,
  version                   INT NOT NULL DEFAULT 1,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS providers (
  id               TEXT PRIMARY KEY,
  owner_id         TEXT REFERENCES owners(id),
  name             TEXT NOT NULL,
  slug             TEXT NOT NULL UNIQUE,
  description      TEXT,
  website          TEXT,
  payout_address   TEXT NOT NULL,
  identity_status  TEXT NOT NULL DEFAULT 'unverified' CHECK (identity_status IN ('verified','unverified')),
  payout_registered BOOLEAN NOT NULL DEFAULT FALSE,  -- payout address registered in the settlement contract
  payout_registration_tx TEXT,
  is_demo          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS services (
  id               TEXT PRIMARY KEY,
  provider_id      TEXT NOT NULL REFERENCES providers(id),
  name             TEXT NOT NULL,
  slug             TEXT NOT NULL UNIQUE,
  description      TEXT NOT NULL,
  category         TEXT NOT NULL,
  capabilities     TEXT[] NOT NULL,
  price_units      BIGINT NOT NULL CHECK (price_units > 0),
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','testing','published','paused')),
  endpoint_url     TEXT NOT NULL,
  http_method      TEXT NOT NULL DEFAULT 'GET' CHECK (http_method IN ('GET','POST')),
  auth_type        TEXT NOT NULL DEFAULT 'none' CHECK (auth_type IN ('none','api_key_header','bearer')),
  auth_header_name TEXT,
  input_schema     JSONB NOT NULL,
  output_schema    JSONB NOT NULL,
  param_map        JSONB NOT NULL DEFAULT '{}',    -- service input field -> upstream parameter
  response_map     JSONB,                          -- output field -> JSON pointer in upstream response
  example_input    JSONB,
  timeout_ms       INT NOT NULL DEFAULT 5000,
  freshness_seconds INT NOT NULL DEFAULT 300,
  data_policy      JSONB NOT NULL,                 -- {retains_data, shares_with_third_parties, retention_days, summary}
  retry_policy     JSONB NOT NULL,                 -- {redelivery_without_charge, max_redeliveries}
  refund_policy    TEXT NOT NULL,
  payment_protocol TEXT NOT NULL DEFAULT 'x402-qcart-escrow',
  availability     TEXT NOT NULL DEFAULT 'unknown' CHECK (availability IN ('online','degraded','offline','unknown')),
  last_health_at   TIMESTAMPTZ,
  last_test        JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at     TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS services_capabilities_idx ON services USING GIN (capabilities);
CREATE INDEX IF NOT EXISTS services_provider_idx ON services (provider_id);

CREATE TABLE IF NOT EXISTS upstream_credentials (
  service_id   TEXT PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
  secret_enc   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS service_stats (
  service_id          TEXT PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
  total_requests      INT NOT NULL DEFAULT 0,
  successful          INT NOT NULL DEFAULT 0,
  failed              INT NOT NULL DEFAULT 0,
  total_latency_ms    BIGINT NOT NULL DEFAULT 0,
  redeliveries        INT NOT NULL DEFAULT 0,
  validation_passed   INT NOT NULL DEFAULT 0,
  validation_failed   INT NOT NULL DEFAULT 0,
  refunds             INT NOT NULL DEFAULT 0,
  security_events     INT NOT NULL DEFAULT 0,
  confirmed_earnings_units BIGINT NOT NULL DEFAULT 0,
  last_failure_at     TIMESTAMPTZ,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS purchases (
  id                 TEXT PRIMARY KEY,
  agent_id           TEXT NOT NULL REFERENCES agents(id),
  owner_id           TEXT NOT NULL REFERENCES owners(id),
  idempotency_key    TEXT NOT NULL,
  request_hash       TEXT NOT NULL,
  request            JSONB NOT NULL,
  task               TEXT,
  capability         TEXT,
  input              JSONB,
  input_hash         TEXT,
  max_budget_units   BIGINT NOT NULL,
  optimization       TEXT NOT NULL DEFAULT 'best_value',
  mode               TEXT NOT NULL DEFAULT 'live' CHECK (mode IN ('live','simulated')),
  status             TEXT NOT NULL,
  stage              TEXT NOT NULL DEFAULT 'created',
  payment_state      TEXT NOT NULL DEFAULT 'none',
  delivery_state     TEXT NOT NULL DEFAULT 'pending',
  validation_state   TEXT NOT NULL DEFAULT 'pending',
  selected_service_id TEXT REFERENCES services(id),
  attempt            INT NOT NULL DEFAULT 0,
  onchain_purchase_id TEXT,                         -- bytes32 of the current payment attempt
  amount_units       BIGINT NOT NULL DEFAULT 0,     -- amount locked for the current attempt
  spent_units        BIGINT NOT NULL DEFAULT 0,     -- confirmed, non-refunded charges for this purchase
  quote              JSONB,
  intent             JSONB,
  plan               JSONB,
  evaluation         JSONB,                         -- candidates, decision, rejected, risk
  result             JSONB,
  result_hash        TEXT,
  validation         JSONB,
  reused_from        TEXT,
  error              JSONB,
  locked_by          TEXT,                          -- execution lease (instance id)
  lease_until        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at       TIMESTAMPTZ,
  UNIQUE (agent_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS purchases_owner_idx ON purchases (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS purchases_status_idx ON purchases (status);
CREATE INDEX IF NOT EXISTS purchases_cache_idx ON purchases (agent_id, capability, input_hash, completed_at DESC);

CREATE TABLE IF NOT EXISTS purchase_events (
  id          BIGSERIAL PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  seq         INT NOT NULL,
  type        TEXT NOT NULL,
  stage       TEXT NOT NULL,
  status      TEXT NOT NULL,
  message     TEXT NOT NULL,
  data        JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (purchase_id, seq)
);

CREATE TABLE IF NOT EXISTS budget_reservations (
  id           TEXT PRIMARY KEY,
  agent_id     TEXT NOT NULL REFERENCES agents(id),
  purchase_id  TEXT NOT NULL REFERENCES purchases(id),
  attempt      INT NOT NULL,
  amount_units BIGINT NOT NULL CHECK (amount_units > 0),
  status       TEXT NOT NULL CHECK (status IN ('reserved','committed','released')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (purchase_id, attempt)
);
CREATE INDEX IF NOT EXISTS budget_agent_idx ON budget_reservations (agent_id, status, created_at);

CREATE TABLE IF NOT EXISTS quotes (
  id            TEXT PRIMARY KEY,
  service_id    TEXT NOT NULL REFERENCES services(id),
  amount_units  BIGINT NOT NULL,
  recipient     TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  quote_hash    TEXT NOT NULL UNIQUE,               -- keccak256 of the canonical quote, bound on-chain
  signature     TEXT NOT NULL,
  simulated     BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_proofs (
  onchain_purchase_id TEXT PRIMARY KEY,            -- one proof is bound to exactly one service + quote
  service_id    TEXT NOT NULL REFERENCES services(id),
  quote_id      TEXT NOT NULL REFERENCES quotes(id),
  tx_hash       TEXT,
  first_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deliveries    INT NOT NULL DEFAULT 0,
  delivered     BOOLEAN NOT NULL DEFAULT FALSE,
  cached_result JSONB,
  result_hash   TEXT
);

CREATE TABLE IF NOT EXISTS chain_transactions (
  id            TEXT PRIMARY KEY,
  purchase_id   TEXT REFERENCES purchases(id),
  kind          TEXT NOT NULL CHECK (kind IN ('lock','release','refund','mandate','revoke','register_recipient','approve','other')),
  onchain_purchase_id TEXT,
  tx_hash       TEXT UNIQUE,
  status        TEXT NOT NULL CHECK (status IN ('preparing','submitted','confirmed','reverted','unknown','failed')),
  block_number  BIGINT,
  gas_used      BIGINT,
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chain_tx_purchase_idx ON chain_transactions (purchase_id);

CREATE TABLE IF NOT EXISTS deliveries (
  id            TEXT PRIMARY KEY,
  purchase_id   TEXT REFERENCES purchases(id),
  service_id    TEXT NOT NULL REFERENCES services(id),
  onchain_purchase_id TEXT,
  attempt       INT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('delivered','failed','timeout','invalid','test')),
  http_status   INT,
  latency_ms    INT,
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS security_events (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT,
  agent_id    TEXT,
  purchase_id TEXT,
  service_id  TEXT,
  type        TEXT NOT NULL,
  severity    TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
  message     TEXT NOT NULL,
  data        JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS security_owner_idx ON security_events (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT,
  actor_type  TEXT NOT NULL,                       -- owner | agent | system | provider
  actor_id    TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  data        JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_owner_idx ON audit_events (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS analytics_events (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  props       JSONB,                               -- no task contents, no secrets
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
