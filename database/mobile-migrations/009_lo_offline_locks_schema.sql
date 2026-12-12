-- Offline mode in the staff app (phase 2). When a loan officer turns on offline mode, every
-- group under that LO is locked for the business day: other users (web LOR, QR, offline upload)
-- cannot enter collections for those groups until the LO syncs and turns it off, or a supervisor
-- (BM and above) releases it. Checked by lib/support-lock.js (groupLockMessage, lockMessageForBody).
-- After applying, track the table in Hasura so GraphProvider can read/write it.

CREATE TABLE lo_offline_locks (
    _id             text PRIMARY KEY,
    lo_id           text NOT NULL,            -- users._id of the loan officer who went offline
    branch_id       text NOT NULL,
    device_name     text,
    business_date   date NOT NULL,            -- LMS current date when it was turned on
    started_at      timestamptz NOT NULL DEFAULT now(),
    expires_at      timestamptz NOT NULL,     -- end of business day; up to 30 days only while the branch offline flag is on
    unsent_count    integer NOT NULL DEFAULT 0,  -- last count the phone reported (branch closing block)
    reported_at     timestamptz,
    released_at     timestamptz,
    released_by     text,                     -- users._id: the LO (normal end) or a supervisor
    release_reason  text
);

CREATE INDEX lo_offline_locks_active_idx ON lo_offline_locks (lo_id) WHERE released_at IS NULL;
CREATE INDEX lo_offline_locks_branch_idx ON lo_offline_locks (branch_id, business_date);
