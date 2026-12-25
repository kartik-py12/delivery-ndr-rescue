-- Indexes for the console's time-window reads (metrics over 7/30 days, activity feed), so they
-- stay index scans as conversations, events and LLM usage grow.
CREATE INDEX IF NOT EXISTS conversations_started_idx ON conversations (started_at DESC);
CREATE INDEX IF NOT EXISTS events_created_idx ON events (created_at DESC);
CREATE INDEX IF NOT EXISTS llm_usage_created_idx ON llm_usage (created_at DESC);
CREATE INDEX IF NOT EXISTS tms_writes_created_idx ON tms_writes (created_at DESC);
CREATE INDEX IF NOT EXISTS messages_created_idx ON messages (created_at DESC);
CREATE INDEX IF NOT EXISTS events_conv_type_idx ON events (conversation_id, type);
