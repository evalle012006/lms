BEGIN;

-- ============================================================
-- 026 - Fix DCS Positive Unclaimed Amount
--
-- Must run after 025_fix_dcs_wtax_code_055.sql.
--
-- Only positive automatic unclaimed amounts are valid.
-- mcbuReturnAmt already includes CSF.
-- Round monetary values to two decimal places.
--
-- Preserve the W/Tax code 055 regex and all unrelated
-- DCS and Cashbook calculations.
-- ============================================================

DO $migration$
DECLARE
    v_function_definition text;
    v_normalized_definition text;
    v_updated_definition text;
    v_match_count integer;

    v_wtax_regex text := '^055([^0-9]|$)';

    v_old_pattern text := $pattern$
SELECT\s+COALESCE\(\s*SUM\(\s*COALESCE\(cc\."mcbuReturnAmt",\s*0\)\s*-\s*COALESCE\(cc\."paymentCollection",\s*0\)\s*\),\s*0\s*\)\s+INTO\s+v_mcbu_unclaimed_in\s+FROM\s+public\."cashCollections"\s+cc\s+WHERE\s+cc\."branchId"\s*=\s*_branch_id\s+AND\s+cc\."dateAdded"::date\s*=\s*_selected_date\s+AND\s+cc\.remarks->>'value'\s*=\s*'offset-unclaimed'\s+AND\s+\(_lo_id\s+IS\s+NULL\s+OR\s+cc\."loId"\s*=\s*_lo_id\);
$pattern$;

    v_corrected_sql text := $corrected$
SELECT
        COALESCE(
            SUM(
                ROUND(COALESCE(cc."mcbuReturnAmt", 0), 2)
                - ROUND(COALESCE(cc."paymentCollection", 0), 2)
            ),
            0
        )
    INTO v_mcbu_unclaimed_in
    FROM public."cashCollections" cc
    WHERE cc."branchId" = _branch_id
      AND cc."dateAdded"::date = _selected_date
      AND cc.remarks->>'value' = 'offset-unclaimed'
      AND (
          ROUND(COALESCE(cc."mcbuReturnAmt", 0), 2)
          - ROUND(COALESCE(cc."paymentCollection", 0), 2)
      ) > 0
      AND (_lo_id IS NULL OR cc."loId" = _lo_id);
$corrected$;

BEGIN

    -- Retrieve the currently installed DCS Summary function.
    SELECT pg_get_functiondef(
        'public.fn_get_dcs_summary(text,text,date)'::regprocedure
    )
    INTO v_function_definition;

    -- Verify migration 025 is present before making changes.
    IF POSITION(
        v_wtax_regex IN v_function_definition
    ) = 0 THEN

        RAISE EXCEPTION
            '026: W/Tax code 055 regex is missing. Apply migration 025 first.';

    END IF;

    -- Remove whitespace for reliable comparison.
    v_normalized_definition := regexp_replace(
        v_function_definition,
        '\s+',
        '',
        'g'
    );

    -- Apply the correction only if it is not already installed.
    IF POSITION(
        regexp_replace(v_corrected_sql, '\s+', '', 'g')
        IN v_normalized_definition
    ) = 0 THEN

        -- Verify that exactly one original calculation exists.
        SELECT COUNT(*)::integer
        INTO v_match_count
        FROM regexp_matches(
            v_function_definition,
            TRIM(v_old_pattern, E'\n\r '),
            'g'
        );

        IF v_match_count <> 1 THEN

            RAISE EXCEPTION
                '026: Expected one original unclaimed calculation, found %. Review the function before continuing.',
                v_match_count;

        END IF;

        -- Replace only the original automatic Unclaimed IN query.
        v_updated_definition := regexp_replace(
            v_function_definition,
            TRIM(v_old_pattern, E'\n\r '),
            TRIM(v_corrected_sql, E'\n\r ')
        );

        -- Verify the positive unclaimed calculation before applying.
        IF POSITION(
            regexp_replace(v_corrected_sql, '\s+', '', 'g')
            IN regexp_replace(v_updated_definition, '\s+', '', 'g')
        ) = 0 THEN

            RAISE EXCEPTION
                '026: Corrected unclaimed calculation verification failed.';

        END IF;

        -- Ensure the W/Tax regex remains present.
        IF POSITION(
            v_wtax_regex IN v_updated_definition
        ) = 0 THEN

            RAISE EXCEPTION
                '026: W/Tax code 055 regex was not preserved.';

        END IF;

        -- Apply the updated function.
        EXECUTE v_updated_definition;

        RAISE NOTICE
            '026: Positive unclaimed amount filter installed.';

    ELSE

        RAISE NOTICE
            '026: Positive unclaimed amount filter already installed.';

    END IF;

    -- ========================================================
    -- POST-CHECK
    -- Retrieve the actual installed function after execution.
    -- These checks also run when the correction already exists.
    -- ========================================================

    SELECT pg_get_functiondef(
        'public.fn_get_dcs_summary(text,text,date)'::regprocedure
    )
    INTO v_function_definition;

    v_normalized_definition := regexp_replace(
        v_function_definition,
        '\s+',
        '',
        'g'
    );

    -- Verify the positive unclaimed calculation.
    IF POSITION(
        regexp_replace(v_corrected_sql, '\s+', '', 'g')
        IN v_normalized_definition
    ) = 0 THEN

        RAISE EXCEPTION
            '026: Post-check failed. Positive unclaimed filter is missing.';

    END IF;

    -- Verify the W/Tax code 055 regex.
    IF POSITION(
        v_wtax_regex IN v_function_definition
    ) = 0 THEN

        RAISE EXCEPTION
            '026: Post-check failed. W/Tax code 055 regex is missing.';

    END IF;

    -- Ensure the original incorrect calculation no longer exists.
    SELECT COUNT(*)::integer
    INTO v_match_count
    FROM regexp_matches(
        v_function_definition,
        TRIM(v_old_pattern, E'\n\r '),
        'g'
    );

    IF v_match_count <> 0 THEN

        RAISE EXCEPTION
            '026: Post-check failed. Original unclaimed calculation still exists.';

    END IF;

    RAISE NOTICE
        '026: All checks passed. Positive unclaimed filter and W/Tax code 055 regex preserved.';

END;
$migration$;

COMMIT;