-- 023_support_tickets.sql
-- Support tickets: turns support_cases (019) into a ticket any user can raise and the support team can claim.
--   * support_cases   : + ticket number, category, priority, requester, assignee, visibility ids, duplicate_of, timestamps
--   * support_case_events   : append-only history (comments, internal notes, status / assignment changes)
--   * support_case_watchers : extra people who get updates (e.g. the requester of a ticket closed as a duplicate)
--   * notifications   : + recipient_id so a ticket update goes to ONE user instead of a whole branch / the whole support team
-- Existing cases keep working: every new column is nullable or has a default, and the old statuses
-- (open | done | not-handled | cancelled) stay valid. 'done' is treated as closed.
-- Safe to re-run.
--
-- After running, in Hasura:
--   1. Data > "Reload metadata" (new columns on support_cases / notifications are picked up).
--   2. Data > Track the tables "support_case_events" and "support_case_watchers"
--      (admin role needs full select / insert / update; no delete is used).

-- ── ticket number ──────────────────────────────────────────────────────────────────────────────────────────
CREATE SEQUENCE IF NOT EXISTS support_ticket_seq;

ALTER TABLE support_cases
    ADD COLUMN IF NOT EXISTS ticket_no         text,
    ADD COLUMN IF NOT EXISTS title             text,
    ADD COLUMN IF NOT EXISTS description       text,
    ADD COLUMN IF NOT EXISTS category          text,                       -- data-fix | report | lock-access | bug | request
    ADD COLUMN IF NOT EXISTS subcategory      text,
    ADD COLUMN IF NOT EXISTS priority          text NOT NULL DEFAULT 'normal',   -- normal | high | urgent
    ADD COLUMN IF NOT EXISTS source            text NOT NULL DEFAULT 'support-entered', -- portal | support-entered
    ADD COLUMN IF NOT EXISTS requester_id      text,
    ADD COLUMN IF NOT EXISTS requester_name    text,
    ADD COLUMN IF NOT EXISTS requester_role    text,                       -- shortCode of the requester
    ADD COLUMN IF NOT EXISTS branch_id         text,                       -- visibility scope (copied from the requester)
    ADD COLUMN IF NOT EXISTS area_id           text,
    ADD COLUMN IF NOT EXISTS region_id         text,
    ADD COLUMN IF NOT EXISTS division_id       text,
    ADD COLUMN IF NOT EXISTS assignee_id       text,
    ADD COLUMN IF NOT EXISTS assignee_name     text,
    ADD COLUMN IF NOT EXISTS assigned_at       timestamptz,
    ADD COLUMN IF NOT EXISTS first_response_at timestamptz,
    ADD COLUMN IF NOT EXISTS resolved_at       timestamptz,
    ADD COLUMN IF NOT EXISTS duplicate_of      text,                       -- support_cases._id of the ticket this one duplicates
    ADD COLUMN IF NOT EXISTS updated_at        timestamptz NOT NULL DEFAULT now();

-- number the existing cases (oldest first), then every new row gets the next number
DO $$
DECLARE r record;
BEGIN
    FOR r IN SELECT _id FROM support_cases WHERE ticket_no IS NULL ORDER BY created_at, _id LOOP
        UPDATE support_cases SET ticket_no = 'SUP-' || lpad(nextval('support_ticket_seq')::text, 4, '0') WHERE _id = r._id;
    END LOOP;
END $$;

ALTER TABLE support_cases ALTER COLUMN ticket_no SET DEFAULT ('SUP-' || lpad(nextval('support_ticket_seq')::text, 4, '0'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_support_cases_ticket_no ON support_cases (ticket_no);

-- existing cases: the person who logged it is the requester (so "My tickets" and the notifications work for them)
UPDATE support_cases SET requester_id = created_by, requester_name = created_by_name WHERE requester_id IS NULL;
UPDATE support_cases SET resolved_at = closed_at WHERE resolved_at IS NULL AND closed_at IS NOT NULL;
UPDATE support_cases SET updated_at = COALESCE(closed_at, created_at) WHERE updated_at = created_at OR updated_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_support_cases_assignee   ON support_cases (assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_support_cases_requester  ON support_cases (requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_cases_unclaimed  ON support_cases (status, created_at DESC) WHERE assignee_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_support_cases_scope      ON support_cases (branch_id, area_id, region_id, division_id);
CREATE INDEX IF NOT EXISTS idx_support_cases_duplicate  ON support_cases (duplicate_of) WHERE duplicate_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_support_cases_dupcheck   ON support_cases (branch_id, category, case_date) WHERE status NOT IN ('closed', 'done', 'cancelled');

-- ── history ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS support_case_events (
    _id         text PRIMARY KEY,
    case_id     text NOT NULL REFERENCES support_cases(_id) ON DELETE CASCADE,
    event_type  text NOT NULL,                  -- created | comment | internal_note | status | assigned | priority | category | duplicate
    actor_id    text,
    actor_name  text,
    actor_role  text,
    body        text,
    meta        jsonb,                          -- { from, to } for changes
    is_internal boolean NOT NULL DEFAULT false, -- internal notes are never shown to the requester
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_support_case_events_case ON support_case_events (case_id, created_at);

-- ── watchers ───────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS support_case_watchers (
    case_id   text NOT NULL REFERENCES support_cases(_id) ON DELETE CASCADE,
    user_id   text NOT NULL,
    user_name text,
    reason    text,                             -- duplicate | manual
    added_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (case_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_support_case_watchers_user ON support_case_watchers (user_id);

-- ── notifications: one recipient ───────────────────────────────────────────────────────────────────────────
-- NULL (every existing row) keeps the old hierarchy scoping. A ticket notification sets it, and only that user sees the row.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS recipient_id text;
CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications (recipient_id, is_read, date_added DESC) WHERE recipient_id IS NOT NULL;
