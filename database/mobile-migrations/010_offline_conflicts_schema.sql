-- Staff app offline mode: saves that LMS refused when the phone finally sent them (stale
-- data, group closed, someone else already saved). The phone reports each one here; the
-- Branch Manager decides (Donie: conflicts are resolved by the BM, not the LO). Nothing here
-- posts money: a refused save posted nothing. Resolving only records the BM's decision and
-- tells the phone to drop its copy; any re-entry is a normal new save.
-- After applying, track the table in Hasura so GraphProvider can read/write it.

CREATE TABLE offline_conflicts (
    request_id    text PRIMARY KEY,         -- the outbox item's X-Request-Id
    lo_id         text NOT NULL,            -- users._id of the staff whose phone held it
    branch_id     text NOT NULL,
    kind          text NOT NULL,            -- collection | withdrawal | loan | laf | ci | mcbu-interest
    label         text,
    endpoint      text NOT NULL,
    group_id      text,
    entry_date    date,
    entered_at    timestamptz,
    message       text,                     -- what LMS answered
    payload       jsonb,                    -- what the phone tried to send (photos stripped)
    reported_at   timestamptz NOT NULL DEFAULT now(),
    resolved_at   timestamptz,
    resolved_by   text,
    resolution    text,                     -- 'discarded' | 're-entered'
    resolution_note text
);

CREATE INDEX offline_conflicts_branch_idx ON offline_conflicts (branch_id) WHERE resolved_at IS NULL;
CREATE INDEX offline_conflicts_lo_idx ON offline_conflicts (lo_id);
