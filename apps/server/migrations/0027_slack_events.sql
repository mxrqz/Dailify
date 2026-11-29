-- Slack Events API (bd Dailify-zpq.3): a DM or a mention becomes a push from the Mew, no AI.
-- `notify` = the card's "Avisar DMs e menções" switch; DEFAULT 1 turns it on for every existing
-- connection (only Slack reads it). The webhook finds a connection by `team:user` alone, hence the
-- index. `slack_events` only remembers delivered event ids, so Slack's retries don't notify twice;
-- the claim sweeps rows older than an hour. No text, no user_id.
ALTER TABLE integration_connections ADD COLUMN notify INTEGER NOT NULL DEFAULT 1;
CREATE INDEX idx_integration_connections_account ON integration_connections (provider, account_id);
CREATE TABLE slack_events (
  event_id TEXT PRIMARY KEY,
  at       INTEGER NOT NULL
);
