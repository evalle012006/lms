-- 023: Add MCBU Interest to fn_get_cash_collection_summary_v2
-- (feeds Transaction Summary / LOS page via native query get_cash_collection_summary_v2).
--
-- The function never aggregated cc."mcbuInterest", so the JSON `data` had no `mcbuInterest`
-- key and the INT column under MCBU always showed "-".
--
-- Return signature is unchanged (txn_type, period, data jsonb), so no DROP and no Hasura
-- metadata change. The patch is applied to the LIVE function definition (not a pasted copy),
-- is idempotent, and raises an error if its anchors are not found.
--
-- MCBU Interest is informational: not added to / deducted from any cash total.

DO $migration$
DECLARE
    v_def     text;
    v_patched text;
BEGIN
    SELECT pg_get_functiondef(
        'public.fn_get_cash_collection_summary_v2(text,text,text,date)'::regprocedure
    ) INTO v_def;

    IF v_def IS NULL THEN
        RAISE EXCEPTION 'fn_get_cash_collection_summary_v2(text,text,text,date) not found';
    END IF;

    IF position('mcbuInterest' IN v_def) > 0 THEN
        RAISE NOTICE 'fn_get_cash_collection_summary_v2 already has mcbuInterest - nothing to do';
        RETURN;
    END IF;

    v_patched := v_def;

    -- 1) inner per-day aggregation
    v_patched := replace(
        v_patched,
        'coalesce( sum (cc."addHospitalization"), 0) "addHospitalization",',
        'coalesce( sum (cc."addHospitalization"), 0) "addHospitalization",
						coalesce( sum (cc."mcbuInterest"), 0) "mcbuInterest",'
    );

    -- 2) outer rollup (DAILY / WEEKLY / MONTHLY / COMMULATIVE / FORWARDED)
    v_patched := replace(
        v_patched,
        'SUM(t."addHospitalization") AS "addHospitalization",',
        'SUM(t."addHospitalization") AS "addHospitalization",
				 SUM(t."mcbuInterest") AS "mcbuInterest",'
    );

    -- both anchors must have matched exactly once
    IF (length(v_patched) - length(v_def)) <> (
          length('
						coalesce( sum (cc."mcbuInterest"), 0) "mcbuInterest",')
        + length('
				 SUM(t."mcbuInterest") AS "mcbuInterest",')
       ) THEN
        RAISE EXCEPTION 'fn_get_cash_collection_summary_v2: anchors not found / matched more than once - not patched';
    END IF;

    EXECUTE v_patched;
    RAISE NOTICE 'fn_get_cash_collection_summary_v2 patched with mcbuInterest';
END
$migration$;
