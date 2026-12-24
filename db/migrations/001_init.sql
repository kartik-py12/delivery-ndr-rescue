-- Dellivery NDR Rescue: initial schema.
-- PII (customer name, phone, address) lives only in `shipments` and in message text.
-- Phones are also stored as a salted hash so opt-outs can be checked without the number.

CREATE TABLE IF NOT EXISTS tms_keys (
  id          TEXT PRIMARY KEY,            -- sha256(api key), first 24 hex chars
  key_enc     TEXT NOT NULL,               -- AES-256-GCM(api key) with APP_SECRET
  label       TEXT,
  source      TEXT NOT NULL DEFAULT 'eval', -- eval | live | demo
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shipments (
  awb             TEXT NOT NULL,
  tms_key_id      TEXT NOT NULL REFERENCES tms_keys(id),
  ndr_id          TEXT NOT NULL,
  brand           TEXT NOT NULL,
  reason_code     TEXT NOT NULL,
  courier_remark  TEXT,
  attempt_no      INT,
  attempted_at    TIMESTAMPTZ,
  payment_mode    TEXT,
  cod_amount      NUMERIC,
  customer_name   TEXT,
  phone           TEXT,
  phone_hash      TEXT,
  preferred_language TEXT,
  address         JSONB,
  items           JSONB,
  tms_status      TEXT,                     -- last status read from TMS
  raw             JSONB,
  ingested_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tms_key_id, awb)
);
CREATE UNIQUE INDEX IF NOT EXISTS shipments_ndr_uq ON shipments (tms_key_id, ndr_id);

CREATE TABLE IF NOT EXISTS conversations (
  id              TEXT PRIMARY KEY,         -- short random id
  tms_key_id      TEXT NOT NULL REFERENCES tms_keys(id),
  awb             TEXT NOT NULL,
  ndr_id          TEXT NOT NULL,
  brand           TEXT NOT NULL,
  reason_code     TEXT NOT NULL,
  language        TEXT,                     -- en | hi | hinglish | ta
  status          TEXT NOT NULL,            -- active | awaiting_confirmation | resolved | handed_off | closed | opted_out | no_reply
  outcome         TEXT,                     -- reattempt | address_update | prepaid | rto | opt_out | close_politely | no_reply | ...
  state           JSONB NOT NULL DEFAULT '{}',
  source          TEXT NOT NULL DEFAULT 'live', -- eval | live | demo
  channel_token   TEXT NOT NULL,            -- secret for the customer chat link
  takeover_by     TEXT,                     -- ops user who took over, null = bot in charge
  takeover_at     TIMESTAMPTZ,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  first_reply_at  TIMESTAMPTZ,
  resolved_at     TIMESTAMPTZ,
  last_inbound_at TIMESTAMPTZ,
  last_outbound_at TIMESTAMPTZ,
  reminder_due_at TIMESTAMPTZ,
  reminder_sent_at TIMESTAMPTZ,
  handoff_reason  TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_ndr_uq ON conversations (tms_key_id, ndr_id);
CREATE INDEX IF NOT EXISTS conversations_status_idx ON conversations (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS conversations_reminder_idx ON conversations (reminder_due_at) WHERE reminder_sent_at IS NULL;

CREATE TABLE IF NOT EXISTS messages (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  direction       TEXT NOT NULL,            -- in | out
  author          TEXT NOT NULL,            -- customer | bot | ops | system
  text            TEXT NOT NULL,
  language        TEXT,
  meta            JSONB NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conv_idx ON messages (conversation_id, id);

-- Per-shipment timeline: every NDR, message, decision, TMS call and write.
CREATE TABLE IF NOT EXISTS events (
  id              BIGSERIAL PRIMARY KEY,
  tms_key_id      TEXT NOT NULL,
  awb             TEXT NOT NULL,
  conversation_id TEXT,
  type            TEXT NOT NULL,
  payload         JSONB NOT NULL DEFAULT '{}',  -- always PII-masked
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_awb_idx ON events (tms_key_id, awb, id);

-- Idempotency ledger for TMS writes. One row per (tenant, awb, action, payload).
CREATE TABLE IF NOT EXISTS tms_writes (
  idempotency_key TEXT PRIMARY KEY,
  tms_key_id      TEXT NOT NULL,
  awb             TEXT NOT NULL,
  action          TEXT NOT NULL,
  payload         JSONB NOT NULL,
  status          TEXT NOT NULL,            -- pending | succeeded | failed | unknown
  attempts        INT NOT NULL DEFAULT 0,
  last_http_status INT,
  last_error      TEXT,
  response        JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tms_writes_awb_idx ON tms_writes (tms_key_id, awb);

-- Shared fixed-window rate limiter so every serverless instance respects 30 req/min per key.
CREATE TABLE IF NOT EXISTS tms_rate_limit (
  tms_key_id      TEXT PRIMARY KEY,
  window_start    TIMESTAMPTZ NOT NULL,
  used            INT NOT NULL,
  blocked_until   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS opt_outs (
  phone_hash      TEXT PRIMARY KEY,
  awb             TEXT,
  tms_key_id      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS llm_usage (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id TEXT,
  model           TEXT NOT NULL,
  purpose         TEXT NOT NULL,
  input_tokens    INT NOT NULL,
  output_tokens   INT NOT NULL,
  cost_inr        NUMERIC(12,6) NOT NULL,
  latency_ms      INT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS brand_configs (
  brand           TEXT PRIMARY KEY,
  config          JSONB NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS poll_state (
  tms_key_id      TEXT PRIMARY KEY,
  last_polled_at  TIMESTAMPTZ,
  last_result     JSONB
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
