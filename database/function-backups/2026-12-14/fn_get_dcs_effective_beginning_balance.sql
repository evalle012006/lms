-- fn_get_dcs_effective_beginning_balance(text,date)
CREATE OR REPLACE FUNCTION public.fn_get_dcs_effective_beginning_balance(_branch_id text, _selected_date date)
 RETURNS TABLE(beginning_balance numeric, source text, has_override boolean, carried_from date)
 LANGUAGE plpgsql
 STABLE
AS $function$

DECLARE

    -- Maximum permitted carry-forward period.
    v_max_carry_forward_days CONSTANT integer := 366;
    v_override_date date;
    v_override_balance numeric;
    v_effective_balance numeric;
    v_date date;
    v_receipts numeric;
    v_payments numeric;

BEGIN

    -- Validate required parameters.

    IF _branch_id IS NULL
       OR TRIM(_branch_id) = ''
       OR _selected_date IS NULL
    THEN
        RAISE EXCEPTION
            'Branch ID and selected date are required.';
    END IF;


    -- Find the latest manual beginning balance override.

    SELECT
        b.balance_date,
        b.beginning_balance

    INTO
        v_override_date,
        v_override_balance

    FROM public.dcs_beginning_balances b
    WHERE b.branch_id = _branch_id
      AND b.balance_date <= _selected_date
    ORDER BY b.balance_date DESC
    LIMIT 1;


    -- No manual override.
    -- Preserve existing historical fallback behavior.

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT
            NULL::numeric,
            'historical'::text,
            FALSE,
            NULL::date;
        RETURN;
    END IF;


    -- Selected date has its own manual override.

    IF v_override_date = _selected_date THEN
        RETURN QUERY
        SELECT
            ROUND(v_override_balance, 2),
            'manual'::text,
            TRUE,
            NULL::date;
        RETURN;
    END IF;


    -- Prevent an unlimited carry-forward calculation.
    -- Do not silently truncate the range because that would
    -- produce an incorrect beginning balance.

        IF (_selected_date - v_override_date)
            > v_max_carry_forward_days
        THEN

            RETURN QUERY
            SELECT
                NULL::numeric,
                'carry_forward_limit'::text,
                FALSE,
                v_override_date;

            RETURN;

        END IF;


    -- Start from the latest manual beginning balance.

    v_effective_balance := v_override_balance;


    -- Calculate movements from the override date
    -- until the day before the selected date.
    --
    -- Always include the override date.
    -- Exclude Saturdays and Sundays on subsequent dates.

    FOR v_date IN

        SELECT dates.day::date
        FROM generate_series(
            v_override_date::timestamp,
            (_selected_date - 1)::timestamp,
            INTERVAL '1 day'
        ) AS dates(day)

        WHERE dates.day::date = v_override_date
           OR EXTRACT(ISODOW FROM dates.day)
                BETWEEN 1 AND 5
        ORDER BY dates.day

    LOOP
        SELECT
            movement.receipts,
            movement.payments
        INTO STRICT
            v_receipts,
            v_payments
        FROM public.fn_get_dcs_daily_cash_movement(
            _branch_id,
            v_date
        ) movement;


        -- Previous closing balance becomes
        -- the next day's beginning balance.

        IF v_receipts IS NULL OR v_payments IS NULL THEN
            RAISE EXCEPTION
                'Invalid DCS cash movement for branch %, date %. Verify transaction fee settings.',
                _branch_id,
                v_date;
        END IF;

        v_effective_balance := ROUND(
            v_effective_balance
            + v_receipts
            - v_payments,
            2
        );

    END LOOP;

    -- Return the calculated beginning balance.

    RETURN QUERY
    SELECT
        ROUND(v_effective_balance, 2),
        'carried_forward'::text,
        FALSE,
        v_override_date;

END;

$function$;
