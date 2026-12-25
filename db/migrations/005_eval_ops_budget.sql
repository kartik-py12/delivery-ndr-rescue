-- Daily rupee budget for eval and simulation runs started from the ops console (a GET with the ops
-- session cookie, /api/admin/eval and /api/admin/sim). One row per IST day. A run reserves its share
-- before it starts and settles the real model cost when it ends, so parallel runs cannot overshoot
-- the cap together; a run that dies before settling leaves its reservation counted (fails safe).
CREATE TABLE IF NOT EXISTS eval_ops_spend (
  day          DATE PRIMARY KEY,
  spent_inr    NUMERIC(12,4) NOT NULL DEFAULT 0,
  reserved_inr NUMERIC(12,4) NOT NULL DEFAULT 0,
  runs         INT NOT NULL DEFAULT 0,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
