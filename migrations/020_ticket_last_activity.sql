-- ═══════════════════════════════════════════════════════════
-- MIGRATION 020 — tickets.last_activity_at
-- Lists are sorted by the latest real activity (message, status change,
-- reopen, follow-up), not by created_at. A separate column is used (not
-- updated_at) so background jobs such as the reminder cron don't bump tickets.
-- ═══════════════════════════════════════════════════════════
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;
UPDATE tickets SET last_activity_at = GREATEST(updated_at, COALESCE(last_query_at, created_at), created_at)
  WHERE last_activity_at IS NULL;
ALTER TABLE tickets ALTER COLUMN last_activity_at SET DEFAULT NOW();
ALTER TABLE tickets ALTER COLUMN last_activity_at SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_last_activity ON tickets(last_activity_at DESC);
