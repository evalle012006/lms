-- 018_support_edits_fix_meta.sql
-- Support Transaction Editor: remember WHERE a fix came from, so the trail can show what support usually fixes by hand
-- and how often an Analyze suggestion is accepted as-is.
--   fix_source : 'manual' (typed by support) | 'analyze' (Analyze > Repair / Sync) | 'loan-sync' (loan "next step") | 'bulk-analyze' (Bulk check > apply) | 'restore' | 'revert'
--   fix_meta   : { "<field>": { "rule": "loans.fullName", "suggested": <value>, "accepted": true|false } }  only for fields that came from a suggestion
-- Run BEFORE deploying the code, then in Hasura: Data > support_edits > reload metadata so the two new columns are exposed.
-- (The editor inserts these columns on every save; if the migration or the reload is missed, saves fail until it is done.)
-- Existing rows keep fix_source = 'manual' with no fix_meta (that is what they were).

ALTER TABLE support_edits ADD COLUMN IF NOT EXISTS fix_source text NOT NULL DEFAULT 'manual';
ALTER TABLE support_edits ADD COLUMN IF NOT EXISTS fix_meta   jsonb;

CREATE INDEX IF NOT EXISTS idx_support_edits_edited_at ON support_edits (edited_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_edits_source    ON support_edits (fix_source, edited_at DESC);
