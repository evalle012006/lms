-- Refresh tokens for the staff mobile app (aclmsapp). Same design as
-- 002_client_refresh_tokens_schema.sql, keyed to users instead of client_accounts.
-- After applying, track the table in Hasura so GraphProvider can read/write it.

CREATE TABLE staff_refresh_tokens (
    _id             text PRIMARY KEY,
    user_id         text NOT NULL,           -- users._id (no FK: users is the legacy Mongo-migrated table)
    token_hash      text NOT NULL,           -- SHA-256 of the raw token; the raw value is never stored
    expires_at      timestamptz NOT NULL,
    revoked_at      timestamptz,
    replaced_by_id  text REFERENCES staff_refresh_tokens(_id),
    device_name     text,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX staff_refresh_tokens_lookup_idx ON staff_refresh_tokens (token_hash);
CREATE INDEX staff_refresh_tokens_user_idx ON staff_refresh_tokens (user_id);
