-- One row per save the staff mobile app sends with an X-Request-Id header.
-- A resend of the same request (after a timeout, a flaky signal or, later, the
-- offline queue) gets the first answer back instead of posting the money twice.
-- After applying, track the table in Hasura so GraphProvider can read/write it.

CREATE TABLE request_receipts (
    request_id   text NOT NULL,
    user_id      text NOT NULL,           -- users._id of the sender
    endpoint     text NOT NULL,           -- e.g. 'cash-collections/saveV2'
    status       text NOT NULL,           -- 'processing' | 'done'
    http_status  integer,
    response     jsonb,                   -- the answer that was sent the first time
    created_at   timestamptz NOT NULL DEFAULT now(),
    finished_at  timestamptz,
    PRIMARY KEY (request_id, user_id)
);

CREATE INDEX request_receipts_created_idx ON request_receipts (created_at);
