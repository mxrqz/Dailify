-- Push instead of polling (bd Dailify-zpq.3). Calendar: the events.watch channel of the primary
-- calendar. `channel_token` is the SHA-256 (base64url) of the secret Google echoes back;
-- `channel_renew_at` is when the cron replaces it (a day before `channel_expires_at`, or a retry
-- after a failure). NULL everywhere (every existing row) = no channel yet, so the cron opens one.
-- GitHub: `poll_modified` is the Last-Modified of `GET /notifications`, `poll_gap` its
-- X-Poll-Interval in ms, `full_synced_at` the last full `/issues` pass; NULL = poll and pass now.
ALTER TABLE integration_connections ADD COLUMN channel_id TEXT;
ALTER TABLE integration_connections ADD COLUMN channel_resource TEXT;
ALTER TABLE integration_connections ADD COLUMN channel_token TEXT;
ALTER TABLE integration_connections ADD COLUMN channel_expires_at INTEGER;
ALTER TABLE integration_connections ADD COLUMN channel_renew_at INTEGER;
ALTER TABLE integration_connections ADD COLUMN poll_modified TEXT;
ALTER TABLE integration_connections ADD COLUMN poll_gap INTEGER;
ALTER TABLE integration_connections ADD COLUMN full_synced_at INTEGER;
-- The webhook finds its connection by channel id alone (no session).
CREATE INDEX idx_integration_connections_channel ON integration_connections (channel_id)
  WHERE channel_id IS NOT NULL;
