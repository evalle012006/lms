-- Staff app passkeys (sign in with fingerprint / face / screen lock, phishing-resistant).
-- Separate from users.biometric* (the web's single WebAuthn credential) so the app never
-- overwrites the browser's. One row per phone; staff can remove one from Profile, and a BM or
-- admin can remove all for a user (lost phone).
-- After applying, track the table in Hasura.

CREATE TABLE staff_passkeys (
    _id             text PRIMARY KEY,
    user_id         text NOT NULL,
    credential_id   text NOT NULL UNIQUE,   -- base64url
    public_key      text NOT NULL,          -- base64 (COSE)
    counter         bigint NOT NULL DEFAULT 0,
    transports      jsonb,
    device_name     text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    last_used_at    timestamptz,
    revoked_at      timestamptz
);

CREATE INDEX staff_passkeys_user_idx ON staff_passkeys (user_id) WHERE revoked_at IS NULL;
