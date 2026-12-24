-- DIY brand rules: every save is a new immutable version, so ops can see who changed what and
-- restore any earlier profile. brand_configs keeps the live copy the agent reads.
CREATE TABLE IF NOT EXISTS brand_config_versions (
  id          BIGSERIAL PRIMARY KEY,
  brand       TEXT NOT NULL,
  version     INT NOT NULL,
  config      JSONB NOT NULL,
  changed_by  TEXT NOT NULL,
  change_note TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (brand, version)
);
CREATE INDEX IF NOT EXISTS brand_config_versions_brand_idx ON brand_config_versions (brand, version DESC);
