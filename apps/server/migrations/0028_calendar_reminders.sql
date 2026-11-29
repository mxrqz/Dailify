-- Google Calendar reminders become the alert of imported timed events (bd Dailify-dhmx). Events
-- imported before that carry none, and the incremental sync only relists changed events: dropping
-- the token makes each connection's next pass a full one, whose echo branch (`update` in
-- `google-calendar/sync.ts`) only fills a missing alert on imported links and writes nothing else.
UPDATE integration_connections SET sync_token=NULL WHERE provider='google-calendar';
