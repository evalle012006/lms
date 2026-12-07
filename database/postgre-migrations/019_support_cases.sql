-- 019_support_cases.sql
-- Support Transaction Editor: one row per reported case (the report text support receives), so edits can be grouped
-- by case and open / closed cases can be listed.
-- Edits are linked through support_edits.ticket_ref = support_cases._id (no extra column on support_edits).
-- After running: in Hasura > Data > Track table "support_cases" (admin role needs full select/insert/update).

CREATE TABLE IF NOT EXISTS support_cases (
    _id              text PRIMARY KEY,                -- case reference shown on screen, e.g. CASE-20261205-0007
    report_text      text,                            -- the pasted report, as received
    reported_by      text,                            -- who reported it (BM / AM name), optional
    branch_code      text,
    branch_name      text,
    lo_name          text,
    group_name       text,
    slot_no          text,
    client_name      text,
    case_date        date,                            -- the date the concern is about
    concern_type     text NOT NULL DEFAULT 'other',   -- csf-in | mcbu | csf-adjust | revert-offset | lock | branch-money | other
    status           text NOT NULL DEFAULT 'open',    -- open | done | not-handled
    note             text,                            -- closing note
    client_id        text,
    loan_id          text,
    created_by       text NOT NULL,
    created_by_name  text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    closed_at        timestamptz
);
CREATE INDEX IF NOT EXISTS idx_support_cases_status_created ON support_cases (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_cases_branch         ON support_cases (branch_code, created_at DESC);
