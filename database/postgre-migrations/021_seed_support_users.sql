-- 021_seed_support_users.sql
-- Creates support-team accounts (role "support"). Edit the VALUES list below, then run once.
--   * Safe to re-run: an email that already exists is skipped (support0@ambercashph.com is NOT touched).
--   * The role is copied from the roles table (shortCode = 'support'), the same way the Add User page stores it.
--   * Passwords are bcrypt-hashed in the database (pgcrypto, compatible with bcryptjs used by the login).
--   * Replace every 'CHANGE_ME' password before running; the script refuses to run with the placeholder.
--     Give each person their temporary password privately and ask them to change it after the first login.
--
-- Run:  psql "$DATABASE_URL" -f 021_seed_support_users.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
DECLARE
    support_role jsonb;
    u record;
    created int := 0;
BEGIN
    SELECT to_jsonb(r) INTO support_role FROM roles r WHERE r."shortCode" = 'support' LIMIT 1;
    IF support_role IS NULL THEN
        RAISE EXCEPTION 'No roles row with shortCode = support. Create the Support role first (Settings > Roles).';
    END IF;

    FOR u IN
        SELECT * FROM (VALUES
            --  email                          first name   last name    phone          temporary password
            ('support1@ambercashph.com',   'Support',   'One',       '09000000001', 'CHANGE_ME'),
            ('support2@ambercashph.com',   'Support',   'Two',       '09000000002', 'CHANGE_ME'),
            ('support3@ambercashph.com',   'Support',   'Three',     '09000000003', 'CHANGE_ME')
        ) AS t(email, first_name, last_name, phone, pwd)
    LOOP
        IF u.pwd = 'CHANGE_ME' THEN
            RAISE EXCEPTION 'Set a real temporary password for % before running this script.', u.email;
        END IF;
        IF EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(u.email)) THEN
            RAISE NOTICE 'Skipped % (already exists)', u.email;
            CONTINUE;
        END IF;

        INSERT INTO users (_id, "dateAdded", "dateModified", email, "firstName", "lastName", number, position, password,
                           role, status, logged, root, "transactionType")
        VALUES (
            substr(md5(random()::text || clock_timestamp()::text || u.email), 1, 24),
            current_date, current_date, lower(u.email), u.first_name, u.last_name, u.phone, 'Support',
            crypt(u.pwd, gen_salt('bf', 10)),
            support_role, 'active', false, false, 'daily'
        );
        created := created + 1;
        RAISE NOTICE 'Created %', u.email;
    END LOOP;

    RAISE NOTICE 'Done. % support user(s) created.', created;
END $$;
