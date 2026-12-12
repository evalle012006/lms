-- purge_old_notifications.sql  (ONE-TIME backlog purge; same rules as the clean-up-logs cron)
--   read                                     older than 14 days
--   unread, not delinquent alerts            older than 30 days
--   successive_delinquent_transaction /
--   delinquent_client_as_reloaner (any)      older than 60 days
-- No archive. Deletes in batches and COMMITs after each one, so locks stay short and progress survives a cancel.
--
-- HOW TO RUN (DBeaver / psql, AUTO-COMMIT mode ON; do NOT wrap in BEGIN/COMMIT, CALL with COMMIT needs no open transaction):
--   0. Run database/postgre-migrations/021_notifications_retention_idx.sql first.
--   1. Run the CREATE PROCEDURE below.
--   2. Preview:  CALL purge_old_notifications(true);     -- counts only, deletes nothing (see Messages/Output tab)
--   3. Delete:   CALL purge_old_notifications(false);    -- optional 2nd arg = batch size (default 5000)
--   4. Reclaim disk:  VACUUM (ANALYZE, VERBOSE) notifications;   (VACUUM FULL notifications; shrinks the file, exclusive lock, off-hours)
--   5. DROP PROCEDURE purge_old_notifications(boolean, int);
-- date_added is a 'YYYY-MM-DD HH:mm:ss' value in Manila time, so the cutoff is built in Asia/Manila.

CREATE OR REPLACE PROCEDURE purge_old_notifications(p_dry_run boolean DEFAULT true, p_batch int DEFAULT 5000)
LANGUAGE plpgsql AS $$
DECLARE
  v_compliance text[] := ARRAY['successive_delinquent_transaction','delinquent_client_as_reloaner'];
  v_rules      text[][] := ARRAY[
    ARRAY['14', 'is_read = true AND type <> ALL(%L)'],
    ARRAY['30', 'type <> ALL(%L)'],
    ARRAY['60', 'type = ANY(%L)']
  ];
  v_cut   text;
  v_where text;
  v_n     bigint;
  v_done  bigint;
  v_step  bigint;
  i       int;
BEGIN
  RAISE NOTICE 'notifications: % rows, % on disk',
    (SELECT count(*) FROM notifications), pg_size_pretty(pg_total_relation_size('notifications'));

  FOR i IN 1 .. array_length(v_rules, 1) LOOP
    v_cut   := to_char(date_trunc('day', now() AT TIME ZONE 'Asia/Manila') - (v_rules[i][1] || ' days')::interval, 'YYYY-MM-DD HH24:MI:SS');
    v_where := format('date_added < %L AND ', v_cut) || format(v_rules[i][2], v_compliance);

    EXECUTE 'SELECT count(*) FROM notifications WHERE ' || v_where INTO v_n;
    RAISE NOTICE '[% days] cutoff %: % rows to delete', v_rules[i][1], v_cut, v_n;
    CONTINUE WHEN p_dry_run OR v_n = 0;

    v_done := 0;
    LOOP
      EXECUTE format('DELETE FROM notifications WHERE _id IN (SELECT _id FROM notifications WHERE %s LIMIT %s)', v_where, p_batch);
      GET DIAGNOSTICS v_step = ROW_COUNT;
      v_done := v_done + v_step;
      COMMIT;
      RAISE NOTICE '  deleted % / %', v_done, v_n;
      EXIT WHEN v_step < p_batch;
      PERFORM pg_sleep(0.2);
    END LOOP;
  END LOOP;

  RAISE NOTICE '%', CASE WHEN p_dry_run THEN 'Dry run only. CALL purge_old_notifications(false) to delete.' ELSE 'Done. Now VACUUM notifications to reclaim disk.' END;
END $$;
