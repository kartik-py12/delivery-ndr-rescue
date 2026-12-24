-- TMS client support (owned by src/lib/tms).

-- Sliding-window rate limiter: epoch-ms timestamps of the grants in the last 60 s.
-- A sliding log keeps us under the TMS's fixed window whatever its alignment.
ALTER TABLE tms_rate_limit ADD COLUMN IF NOT EXISTS recent BIGINT[] NOT NULL DEFAULT '{}';

-- "Never double-book": at most one live (not failed) reattempt write per shipment.
-- A second reattempt with a different payload cannot even be claimed while the first is
-- pending, unknown (may have landed) or succeeded, across every serverless instance.
CREATE UNIQUE INDEX IF NOT EXISTS tms_writes_one_reattempt_uq
  ON tms_writes (tms_key_id, awb)
  WHERE action = 'reattempt' AND status <> 'failed';

-- The resume cron scans unresolved writes oldest first.
CREATE INDEX IF NOT EXISTS tms_writes_unresolved_idx
  ON tms_writes (updated_at)
  WHERE status IN ('pending', 'unknown');
