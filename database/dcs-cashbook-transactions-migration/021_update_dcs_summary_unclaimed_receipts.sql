-- DROP FUNCTION public.fn_get_dcs_summary(text, text, date);

BEGIN;

-- ============================================================
-- 021 - DCS Summary and Daily Collection Sheet Corrections
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_get_dcs_summary(_branch_id text, _lo_id text, _selected_date date)
 RETURNS TABLE(beginning_balance numeric, rcpt_mcbu numeric, rcpt_csf numeric, rcpt_regular_loan numeric, rcpt_other_loan numeric, rcpt_admin_fees numeric, rcpt_lrf numeric, rcpt_cbhb numeric, rcpt_add_hospi numeric, rcpt_other_income_passbook numeric, rcpt_other_income numeric, rcpt_other_income_csf numeric, rcpt_other_receipts_picture numeric, rcpt_staff_cbu numeric, rcpt_staff_principal numeric, rcpt_wtax numeric, rcpt_other_receipts_gl numeric, rcpt_gl_detail jsonb, rcpt_mcbu_unclaimed_in numeric, rcpt_fund_transfer_in numeric, rcpt_bank_withdrawal numeric, total_receipts numeric, pay_loan_release_no integer, pay_loan_release_amount numeric, pay_mcbu_withdrawal numeric, pay_csf_withdrawal numeric, pay_mcbu_return numeric, pay_csf_return numeric, pay_staff_loan_release numeric, pay_mngt_expenses numeric, pay_cbhb_disbursed numeric, pay_rebates numeric, pay_other_payments numeric, pay_gl_detail jsonb, pay_mcbu_unclaimed_out numeric, pay_fund_transfer_out numeric, pay_bank_deposits numeric, total_payments numeric, closing_balance numeric, loan_release_per_lo jsonb, denomination_summary jsonb)
 LANGUAGE plpgsql
AS $function$
DECLARE
    -- ── COH (beginning balance) ─────────────────────────────
    v_beginning_balance         numeric := 0;

    -- ── Dashboard collection totals ─────────────────────────
    v_mcbu numeric := 0;
    v_csf numeric := 0;
    v_loan_daily numeric := 0;
    v_loan_weekly numeric := 0;
    v_admission numeric := 0;
    v_lrf numeric := 0;
    v_cbhb numeric := 0;
    v_add_hospi numeric := 0;
    v_passbook numeric := 0;
    v_other_income numeric := 0;
    v_csf_in numeric := 0;
    v_picture numeric := 0;
    v_loan_release_no integer := 0;
    v_loan_release_amount numeric := 0;
    v_mcbu_wd numeric := 0;
    v_csf_wd numeric := 0;
    v_mcbu_ret numeric := 0;
    v_csf_ret numeric := 0;
	v_rebates_transactions numeric := 0;

	-- ── Fund Transfer (Giver & Receiver ) ────────────────────────────────────────────
	v_fund_transfer_receipts numeric := 0;
	v_fund_transfer_payments numeric := 0;

    -- ── GL totals ────────────────────────────────────────────
    v_staff_cbu numeric := 0;
    v_staff_principal numeric := 0;
    v_wtax numeric := 0;
    v_wtax_transactions numeric := 0;
    v_other_receipts_gl numeric := 0;
	v_other_receipts_transactions numeric := 0;
    v_staff_loan_release numeric := 0;
    v_mngt_expenses numeric := 0;
	v_mngt_expenses_transactions numeric := 0;

	-- CBHB disbursements from saved transaction vouchers
	v_cbhb_disbursed numeric := 0;
	v_cbhb_transactions numeric := 0;

	v_rebates numeric := 0;
    v_other_payments numeric := 0;
    v_bank_withdrawal numeric := 0;  -- Cash In Bank credit
    v_bank_deposits numeric := 0;  -- Cash In Bank debit
    v_rcpt_gl_detail jsonb := '[]'::jsonb;
    v_pay_gl_detail jsonb := '[]'::jsonb;

    -- ── MCBU unclaimed ───────────────────────────────────────
    v_mcbu_unclaimed_in numeric := 0;
    v_mcbu_unclaimed_out numeric := 0;

    -- ── Fund transfers ───────────────────────────────────────
    v_ft_in numeric := 0;
    v_ft_out numeric := 0;

    -- ── Computed totals ──────────────────────────────────────
    v_total_receipts numeric := 0;
    v_total_payments numeric := 0;
    v_closing_balance numeric := 0;
BEGIN

    -- ============================================================
    -- 1. BEGINNING BALANCE — "branchCOH" (COH)
    --    Hasura model branchCOH maps to table "branchCOH" in PostgreSQL.
    --    Uses the PREVIOUS day's COH entry as today's opening balance.
    --    If your system stores today's opening directly, change the
    --    date filter to: = _selected_date
    -- ============================================================
    SELECT COALESCE(SUM(bc.amount), 0)
    INTO v_beginning_balance
    FROM "branchCOH" bc
    WHERE bc."branchId" = _branch_id
    AND bc."dateAdded"::date = (_selected_date - INTERVAL '1 day')::date;

    -- ============================================================
    -- 2. DASHBOARD DATA — from cashCollections directly
    --    (matches fn_get_cash_collection_with_filter_v2 aggregation)
    -- ============================================================
    SELECT
        COALESCE(SUM(cc."mcbuCol"), 0),
        COALESCE(SUM(cc."csfCollection"), 0),
        COALESCE(SUM(cc."paymentCollection") FILTER (WHERE cc.occurence = 'daily'), 0),
        COALESCE(SUM(cc."paymentCollection") FILTER (WHERE cc.occurence = 'weekly'), 0),
        COALESCE(SUM(cc."admissionCollection"), 0),
        COALESCE(SUM(cc."lrfCollection"), 0),
        COALESCE(SUM(cc."cbhbCollection"), 0),
        COALESCE(SUM(cc."addHospitalization"), 0),
        COALESCE(SUM(cc."otherPassbookCollection"), 0),
        0::numeric,
        COALESCE(SUM(cc."csfIn"), 0),
        COALESCE(SUM(cc."otherPictureCollection"), 0),
        -- Loan Release (tomorrow status, not transfer)
        COALESCE(
		    SUM(
		        CASE
		            WHEN cc.status = 'tomorrow'
		                 AND cc.transfer IS NOT TRUE
		                 AND cc.transferred IS NOT TRUE
		                 AND EXISTS (
		                     SELECT 1
		                     FROM public.loans l
		                     WHERE l._id::text = cc."loanId"::text
		                       AND l."principalLoan" > 0
		                 )
		            THEN 1
		            ELSE 0
		        END
		    ),
		    0
		)::integer,

        COALESCE(
		    SUM(
		        CASE
		            WHEN cc.status = 'tomorrow'
		                 AND cc.transfer IS NOT TRUE
		                 AND cc.transferred IS NOT TRUE
		            THEN COALESCE(
		                (
		                    SELECT l."principalLoan"
		                    FROM public.loans l
		                    WHERE l._id::text = cc."loanId"::text
		                      AND l."principalLoan" > 0
		                    LIMIT 1
		                ),
		                0
		            )
		            ELSE 0
		        END
		    ),
		    0
		),
        -- MCBU & CSF Withdrawals
        COALESCE(SUM(cc."mcbuWithdrawal"), 0),
        COALESCE(SUM(cc."csfWithdrawal"), 0),

        -- MCBU & CSF Return
        -- mcbuReturnAmt already includes CSF.
        -- Deduct CSF to obtain the actual MCBU return.
        COALESCE(
            SUM(
                COALESCE(cc."mcbuReturnAmt", 0)
                - COALESCE(cc."csfReturnAmt", 0)
            ),
            0
        ),
        COALESCE(SUM(cc."csfReturnAmt"), 0)
    INTO
        v_mcbu, v_csf, v_loan_daily, v_loan_weekly,
        v_admission, v_lrf, v_cbhb, v_add_hospi,
        v_passbook, v_other_income, v_csf_in, v_picture,
        v_loan_release_no, v_loan_release_amount,
        v_mcbu_wd, v_csf_wd, v_mcbu_ret, v_csf_ret
    FROM "cashCollections" cc
    WHERE cc."branchId" = _branch_id
    AND cc."dateAdded"::date = _selected_date
    AND cc.status != 'reject'
    AND cc.transferred IS NOT TRUE
    AND (_lo_id IS NULL OR cc."loId" = _lo_id);

    -- ============================================================
    -- 3. GENERAL LEDGER — management_transactions
    --    NOTE: Verify type_code values match your management_account_types table.
    --    Adjust type_code strings below to match your actual DB values.
    --
    --    RECEIPTS (credit side):
    --      STAFF_CBU        → Staff Collection CBU / Cash Bond
    --      STAFF_PRINCIPAL  → Staff Principal Loan Collection
    --      WTAX             → W/Tax, EE&ER (Employee/Employer Contribution)
    --      OTHER_RECEIPTS   → Other Receipts (Receipts Tab)
    --      CASH_IN_BANK     → Bank Withdrawal (Credit = money coming IN from bank)
    --
    --    PAYMENTS (debit side):
    --      STAFF_LOAN_RELEASE → Staff Loan Release / Staff CBU Withdrawal
    --      MNGT_EXPENSES      → Management Expenses
    --      CBHB_DISBURSED     → CBHB Disbursement
    --      REBATES            → Rebates
    --      OTHER_PAYMENTS     → Other Payments Tab
    --      CASH_IN_BANK       → Bank Deposits (Debit = money going OUT to bank)
    -- ============================================================

    -- GL Receipts (credit transactions)
    SELECT
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'STAFF_CBU'),         0),
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'STAFF_PRINCIPAL'),    0),
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'WTAX'),               0),
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'OTHER_RECEIPTS'),     0),
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'CASH_IN_BANK'),       0),
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id',          mt._id,
                    'accountName', ma.account_name,
                    'typeCode',    mat.type_code,
                    'typeName',    mat.type_name,
                    'debit',       COALESCE(mt.debit, 0),
                    'credit',      COALESCE(mt.credit, 0),
                    'remarks',     mt.remarks
                )
            ) FILTER (WHERE mt.transaction_type = 'credit'),
            '[]'::jsonb
        )
    INTO
        v_staff_cbu, v_staff_principal, v_wtax,
        v_other_receipts_gl, v_bank_withdrawal,
        v_rcpt_gl_detail
    FROM management_transactions mt
    JOIN management_accounts ma   ON ma._id  = mt.account_id
    JOIN management_account_types mat ON mat._id = ma.account_type_id
    WHERE mt.branch_id   = _branch_id
    AND mt.date_added::date = _selected_date
    AND mt.transaction_type = 'credit';

    -- GL Payments (debit transactions)
    SELECT
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'STAFF_LOAN_RELEASE'), 0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'MNGT_EXPENSES'),      0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'CBHB_DISBURSED'),     0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'REBATES'),            0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'OTHER_PAYMENTS'),     0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'CASH_IN_BANK'),       0),
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id',          mt._id,
                    'accountName', ma.account_name,
                    'typeCode',    mat.type_code,
                    'typeName',    mat.type_name,
                    'debit',       COALESCE(mt.debit, 0),
                    'credit',      COALESCE(mt.credit, 0),
                    'remarks',     mt.remarks
                )
            ) FILTER (WHERE mt.transaction_type = 'debit'),
            '[]'::jsonb
        )
    INTO
        v_staff_loan_release, v_mngt_expenses,
        v_cbhb_disbursed, v_rebates, v_other_payments,
        v_bank_deposits,
        v_pay_gl_detail
    FROM management_transactions mt
    JOIN management_accounts ma   ON ma._id  = mt.account_id
    JOIN management_account_types mat ON mat._id = ma.account_type_id
    WHERE mt.branch_id   = _branch_id
    AND mt.date_added::date = _selected_date
    AND mt.transaction_type = 'debit';

    -- ============================================================
    -- 4. MCBU UNCLAIMED (IN / OUT)
    --
    -- IN:
    -- Record the unclaimed amount on its original offset date.
    -- Keep the historical amount even after the client claims it.
    --
    -- OUT:
    -- Record the claimed amount on the actual claim date.
    -- ============================================================

    -- MCBU Unclaimed IN
    SELECT
        COALESCE(
            SUM(
                COALESCE(cc."mcbuReturnAmt", 0)
                - COALESCE(cc."paymentCollection", 0)
            ),
            0
        )
    INTO v_mcbu_unclaimed_in
    FROM public."cashCollections" cc
    WHERE cc."branchId" = _branch_id
      AND cc."dateAdded"::date = _selected_date
      AND cc.remarks->>'value' = 'offset-unclaimed'
      AND (_lo_id IS NULL OR cc."loId" = _lo_id);

    -- ============================================================
    -- MANUAL MCBU / CSF UNCLAIMED IN
    -- Record manually registered receipts on their entry date.
    -- Preserve historical receipts even after claiming.
    -- ============================================================

    v_mcbu_unclaimed_in :=
        COALESCE(v_mcbu_unclaimed_in, 0)
        +
        (
            SELECT COALESCE(
                SUM(
                    COALESCE(ut.mcbu_amount, 0)
                    + COALESCE(ut.csf_amount, 0)
                ),
                0
            )
            FROM public.unclaimed_amount_transactions ut
            WHERE ut.source_type = 'manual'
              AND ut.branch_id = _branch_id
              AND ut.entry_date = _selected_date
              AND (_lo_id IS NULL OR ut.lo_id = _lo_id)
        );

    -- ============================================================
    -- MCBU UNCLAIMED OUT
    -- Source: Saved DCS Transaction Vouchers
    -- Category: Other Payments
    -- Transaction Code: 026 - Unclaimed Return (Out)
    -- ============================================================

    SELECT
        COALESCE(SUM(dti.amount), 0)
    INTO
        v_mcbu_unclaimed_out
    FROM public.dcs_transaction_items dti
    INNER JOIN public.dcs_transactions dt
        ON dt.id = dti.transaction_id
    WHERE
        dt.branch_id = _branch_id
        AND dt.transaction_date::date = _selected_date
        AND LOWER(TRIM(dti.category)) = 'other payments'
        AND TRIM(dti.code) ~ '^026([^0-9]|$)';

    -- ============================================================
    -- 5. FUND TRANSFERS
    --    IN  = approved transfers where THIS branch is the receiver
    --    OUT = approved transfers where THIS branch is the giver
    --    Filter: status = 'approved' AND date matches
    -- ============================================================

    SELECT
        COALESCE(SUM(ft.amount) FILTER (WHERE ft."receiverBranchId" = _branch_id), 0),
        COALESCE(SUM(ft.amount) FILTER (WHERE ft."giverBranchId"    = _branch_id), 0)
    INTO v_ft_in, v_ft_out
    FROM "fund_transfer" ft
    WHERE (ft."giverBranchId" = _branch_id OR ft."receiverBranchId" = _branch_id)
    AND ft.status = 'approved'
    AND ft.deleted IS NOT TRUE
    AND (
        ft."approvedRejectedDate"::date = _selected_date
    OR ft."insertedDate"::date = _selected_date  -- fallback if approval date not set
    );

    -- =====================================================
    -- TRANSACTION VOUCHERS - W/TAX, EE & ER
    -- Preserve original accounting treatment from migration 016.
    -- =====================================================

    SELECT COALESCE(SUM(dti.amount), 0)
    INTO v_wtax_transactions
    FROM public.dcs_transaction_items dti
    INNER JOIN public.dcs_transactions dt
        ON dt.id = dti.transaction_id
    WHERE dt.branch_id = _branch_id
      AND dt.transaction_date::date = _selected_date
      AND LOWER(TRIM(dti.category)) = 'management expenses'
      AND TRIM(dti.code) = '055'
      AND LOWER(TRIM(dti.account_title)) IN (
          'employers contribution (er)',
          'employers contribution (ee)',
          'witheld tax'
      );

    v_wtax := v_wtax + v_wtax_transactions;

    -- ============================================================
    -- TRANSACTION VOUCHERS - OTHER RECEIPTS
    -- ============================================================

	SELECT
	    COALESCE(SUM(dti.amount), 0)
	INTO
	    v_other_receipts_transactions
	FROM public.dcs_transaction_items dti
	INNER JOIN public.dcs_transactions dt
	    ON dt.id = dti.transaction_id
	WHERE
	    dt.branch_id = _branch_id
	    AND dt.transaction_date::date = _selected_date
	    AND LOWER(TRIM(dti.category)) = 'other receipts'
		AND COALESCE(TRIM(dti.code), '') <> '036';

	v_other_receipts_gl :=
	    v_other_receipts_gl + v_other_receipts_transactions;

	-- ============================================================
    -- TRANSACTION VOUCHERS - MANAGEMENT EXPENSES
    -- Preserve original accounting treatment from migration 016.
    -- ============================================================

    SELECT COALESCE(SUM(dti.amount), 0)
    INTO v_mngt_expenses_transactions
    FROM public.dcs_transaction_items dti
    INNER JOIN public.dcs_transactions dt
        ON dt.id = dti.transaction_id
    WHERE dt.branch_id = _branch_id
    AND dt.transaction_date::date = _selected_date
    AND LOWER(TRIM(dti.category)) = 'management expenses'

    -- Exclude W/Tax, EE & ER items already handled separately
    AND NOT (
        TRIM(dti.code) = '055'
        AND LOWER(TRIM(dti.account_title)) IN (
            'employers contribution (er)',
            'employers contribution (ee)',
            'witheld tax'
        )
    );

    -- Add voucher expenses to existing GL Management Expenses
    v_mngt_expenses :=
        COALESCE(v_mngt_expenses, 0)
        + COALESCE(v_mngt_expenses_transactions, 0);

	-- ============================================
	-- TRANSACTION VOUCHERS - REBATES
	-- ============================================

		SELECT COALESCE(SUM(dti.amount), 0)
		INTO v_rebates_transactions
		FROM public.dcs_transaction_items dti
		INNER JOIN public.dcs_transactions dt
		    ON dt.id = dti.transaction_id
		WHERE dt.branch_id = _branch_id
		  AND dt.transaction_date::date = _selected_date
		  AND LOWER(TRIM(dti.category)) = 'other payments'
		  AND (
		      LOWER(TRIM(dti.account_title)) = 'rebates'
		      OR TRIM(dti.code) ~ '^045([^0-9]|$)'
		  );

		-- Add Transaction voucher Rebates to the existing GL Rebates
		v_rebates := COALESCE(v_rebates, 0)
		           + COALESCE(v_rebates_transactions, 0);
	-- ============================================================
	-- TRANSACTION VOUCHERS - CBHB DISBURSEMENTS
	-- ============================================================
	-- Connects the nine CBHB accounts from saved transaction
	-- vouchers to DCS Summary -> PAYMENTS -> CBHB Disbursed.
	--
	-- Includes:
	-- 1. Scholarship Grant Program
	-- 2. Medical Mission Program
	-- 3. Business Development Program
	-- 4. Disaster/Calamity Assistance
	-- 5. Financial Assistance for Disaster Victims
	-- 6. Client Hospitalization Benefits
	-- 7. ADD Hospitalization Benefits
	-- 8. Financial Assistance (Animal Bite)
	-- 9. Financial Assistance (Dental)
	-- ============================================================

	SELECT
	    COALESCE(SUM(dti.amount), 0)
	INTO
	    v_cbhb_transactions
	FROM public.dcs_transaction_items dti
	INNER JOIN public.dcs_transactions dt
	    ON dt.id = dti.transaction_id
	WHERE
	    dt.branch_id = _branch_id
	    AND dt.transaction_date::date = _selected_date

	    -- Only saved Other Payments transactions
	    AND LOWER(TRIM(dti.category)) = 'other payments'

	    -- Match CBHB account titles
	    AND LOWER(TRIM(dti.account_title)) IN (
	        'scholarship grant program',
	        'medical mission program (health care)',
	        'business development program',
	        'calamity benefits: (relief & disaster assistance)',
	        'financial assistance for calamity/disaster victim',
	        'client hospitalization & beneficiary (c.b.h.b)',
	        'add hospitalization & health benefits (additional beneficiaries)',
	        'financial assistance (animal bite)',
	        'financial assistance (dental)'
	    );

	-- Add saved CBHB vouchers to existing GL CBHB disbursements
	v_cbhb_disbursed :=
	    COALESCE(v_cbhb_disbursed, 0)
	    + COALESCE(v_cbhb_transactions, 0);

    -- ============================================================
    -- 6. COMPUTE TOTALS
    -- ============================================================

    v_total_receipts :=
        v_mcbu + v_csf +
        v_loan_daily + v_loan_weekly +
        v_admission + v_lrf + v_cbhb + v_add_hospi +
        v_passbook + v_csf_in +
        v_picture +
        v_staff_cbu + v_staff_principal +
        v_wtax +
        v_mcbu_unclaimed_in +
        v_other_receipts_gl +
        v_ft_in +
        v_bank_withdrawal;

    v_total_payments :=
        v_loan_release_amount +
        v_mcbu_wd + v_csf_wd +
        v_mcbu_ret + v_csf_ret +
        v_staff_loan_release +
        v_mngt_expenses +
        v_cbhb_disbursed +
        v_mcbu_unclaimed_out +
        v_rebates +
        v_other_payments +
        v_ft_out +
        v_bank_deposits;



    v_closing_balance := v_beginning_balance + v_total_receipts - v_total_payments;

    -- ============================================================
    -- 7. RETURN RESULT
    -- ============================================================
    RETURN QUERY
    WITH loan_release_lo AS (
        SELECT
            COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'loId',          lo_grp."loId",
                        'loName',        CONCAT(u."firstName", ' ', u."lastName"),
                        'loNo',          u."loNo",
                        'noClients',     lo_grp.no_clients,
                        'releaseAmount', lo_grp.release_amount
                    )
                    ORDER BY u."loNo"
                ),
                '[]'::jsonb
            ) AS lo_releases
        FROM (
            SELECT
			    cc."loId",
			    COUNT(*)::integer AS no_clients,
			    COALESCE(SUM(l."principalLoan"), 0) AS release_amount
			FROM public."cashCollections" cc
			INNER JOIN public.loans l
			    ON l._id::text = cc."loanId"::text
			WHERE cc."branchId" = _branch_id
			  AND cc."dateAdded"::date = _selected_date
			  AND cc.status = 'tomorrow'
			  AND cc.transfer IS NOT TRUE
			  AND cc.transferred IS NOT TRUE
			  AND l."principalLoan" > 0
			  AND (_lo_id IS NULL OR cc."loId" = _lo_id)
			GROUP BY cc."loId"
        ) lo_grp
        JOIN users u ON u._id = lo_grp."loId"
    ),
    -- Pre-aggregate denomination per LO (SUM cannot be nested inside jsonb_agg)
    denom_agg AS (
        SELECT
            d.lo_id,
            CONCAT(u."firstName", ' ', u."lastName")  AS lo_name,
            u."loNo"                                    AS lo_no,
            COALESCE(SUM(d.morning_remittance),   0)    AS morning_remittance,
            COALESCE(SUM(d.afternoon_remittance), 0)    AS afternoon_remittance,
            COALESCE(SUM(d.total_net_collection), 0)    AS total_net_collection,
            COALESCE(SUM(d.bcc_vs_remittances),   0)    AS bcc_vs_remittances,
            MAX(d.status)                               AS status
        FROM denomination d
        JOIN users u ON u._id = d.lo_id
        WHERE d.branch_id = _branch_id
        AND   d.date_added  = _selected_date
        AND   (_lo_id IS NULL OR d.lo_id = _lo_id)
        GROUP BY d.lo_id, u."firstName", u."lastName", u."loNo"
    ),
    denom_lo AS (
        SELECT
            COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'loId',                da.lo_id,
                        'loName',              da.lo_name,
                        'loNo',                da.lo_no,
                        'morningRemittance',   da.morning_remittance,
                        'afternoonRemittance', da.afternoon_remittance,
                        'totalNetCollection',  da.total_net_collection,
                        'bccVsRemittances',    da.bcc_vs_remittances,
                        'status',              da.status
                    )
                    ORDER BY da.lo_no
                ),
                '[]'::jsonb
            ) AS denom_rows
        FROM denom_agg da
    )
    SELECT
        -- Beginning Balance
        v_beginning_balance,
        -- RECEIPTS Dashboard
        v_mcbu,
        v_csf,
        v_loan_daily,
        v_loan_weekly,
        v_admission,
        v_lrf,
        v_cbhb,
        v_add_hospi,
        v_passbook,
        v_other_income,
        v_csf_in,
        v_picture,
        -- RECEIPTS GL
        v_staff_cbu,
        v_staff_principal,
        v_wtax,
        v_other_receipts_gl,
        v_rcpt_gl_detail,
        -- RECEIPTS Unclaimed / FT / Bank
        v_mcbu_unclaimed_in,
        v_ft_in,
        v_bank_withdrawal,
        -- Total Receipts
        v_total_receipts,
        -- PAYMENTS Dashboard
        v_loan_release_no,
        v_loan_release_amount,
        v_mcbu_wd,
        v_csf_wd,
        v_mcbu_ret,
        v_csf_ret,
        -- PAYMENTS GL
        v_staff_loan_release,
        v_mngt_expenses,
        v_cbhb_disbursed,
        v_rebates,
        v_other_payments,
        v_pay_gl_detail,
        -- PAYMENTS Unclaimed / FT / Bank
        v_mcbu_unclaimed_out,
        v_ft_out,
        v_bank_deposits,
        -- Total Payments
        v_total_payments,
        -- Closing Balance
        v_closing_balance,
        -- Loan Release per LO
        (SELECT lo_releases FROM loan_release_lo),
        -- Denomination summary per LO
        (SELECT denom_rows FROM denom_lo);
END;
$function$;


CREATE OR REPLACE FUNCTION public.fn_get_daily_collection_sheet_v2(_branch_id text, _lo_id text, _selected_date date)
 RETURNS TABLE(row_no integer, lo_id text, lo_name text, group_id text, group_name text, mcbu_target numeric, mcbu_actual numeric, csf_collection numeric, regular_loan_target numeric, regular_loan_advance numeric, regular_loan_actual numeric, other_loan_target numeric, other_loan_advance numeric, other_loan_actual numeric, admission_no integer, admission_amount numeric, lrf_collection numeric, cbhb_no integer, cbhb_amount numeric, add_hospitalization numeric, other_income numeric, total_collection numeric, mcbu_withdrawal numeric, mcbu_return_no integer, mcbu_return_amount numeric, csf_withdrawal numeric, csf_return_no integer, csf_return_amount numeric, net_collection numeric, renewal_no integer, renewal_amount numeric, offset_no integer, offset_amount numeric, full_payment_clients integer, other_loan_weekly_fp numeric, active_clients integer, active_borrowers integer, total_loan_balance numeric, mcbu_balance numeric, csf_balance numeric, past_due_no integer, past_due_amount numeric, mispay_count integer, pending_clients integer, transfer_clients integer, current_release_new integer, current_release_rel integer, current_release_amount numeric, morning_remittance numeric, afternoon_remittance numeric, denom_net_collection numeric, data jsonb)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    WITH lo_data AS (
        SELECT
            u._id as lo_id,
            CONCAT(u."firstName", ' ', u."lastName") as lo_name,
            u."loNo",
            u."designatedBranchId" as branch_id
        FROM users u
        WHERE (_branch_id IS NULL OR u."designatedBranchId" = _branch_id)
        AND u.role->>'rep' = '4'
        AND CASE WHEN _lo_id IS NOT NULL THEN u._id = _lo_id ELSE TRUE END
        ORDER BY u."loNo"
    ),
    collection_data AS (
        SELECT
            cc."loId",
            cc."groupId",
            g.name as group_name,
            -- MCBU
            SUM(CASE
                WHEN cc.occurence = 'weekly' AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                THEN COALESCE(cc."mcbuTarget"::numeric, 0)
                ELSE 0
            END) as mcbu_target,
            SUM(COALESCE(cc."mcbuCol", 0)) as mcbu_actual,
            -- CSF Collection
            SUM(COALESCE(cc."csfCollection", 0)) AS csf_collection,

            -- CSF IN (separate additional CSF deposits)
            SUM(COALESCE(cc."csfIn", 0)) AS csf_in,
            -- Regular Loan (Daily/60 Days)
            SUM(CASE
                WHEN cc.occurence = 'daily' AND l.status != 'pending' AND cc.status != 'pending' AND cc.transfer IS NOT TRUE
                THEN CASE
                    WHEN cc."activeLoan" = 0 AND cc."fullPaymentDate" = cc."dateAdded"
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    WHEN cc.remarks->>'value' IN ('delinquent', 'delinquent-mcbu', 'excused advance payment')
                         OR cc.remarks->>'value' LIKE 'excused-%' THEN 0
                    WHEN cc.status != 'tomorrow' THEN cc."activeLoan"
                    WHEN cc.status = 'tomorrow' AND cc."activeLoan" > 0
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    ELSE 0
                END
                ELSE 0
            END) as regular_loan_target,
            SUM(CASE WHEN cc.occurence = 'daily' THEN COALESCE(cc.excess, 0) ELSE 0 END) as regular_loan_advance,
            SUM(CASE WHEN cc.occurence = 'daily' THEN COALESCE(cc."paymentCollection", 0) ELSE 0 END) as regular_loan_actual,
            -- Other Loan (Weekly)
            SUM(CASE
                WHEN cc.occurence = 'weekly'
				     AND l."loanTerms" = 24
				     AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                     AND l.status != 'pending' AND cc.status != 'pending' AND cc.transfer IS NOT TRUE
                THEN CASE
                    WHEN cc."activeLoan" = 0 AND cc."fullPaymentDate" = cc."dateAdded"
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    WHEN cc.remarks->>'value' IN ('delinquent', 'delinquent-mcbu', 'excused advance payment')
                         OR cc.remarks->>'value' LIKE 'excused-%' THEN 0
                    WHEN cc.status != 'tomorrow' THEN cc."activeLoan"
                    WHEN cc.status = 'tomorrow' AND cc."activeLoan" > 0
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    ELSE 0
                END
                ELSE 0
            END) as other_loan_target,
            SUM(CASE
                WHEN cc.occurence = 'weekly'
			     AND l."loanTerms" = 24
			     AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                THEN COALESCE(cc.excess, 0)
                ELSE 0
            END) as other_loan_advance,
            SUM(
			    CASE
			        WHEN cc.occurence = 'weekly'
			             AND l."loanTerms" = 24
			        THEN COALESCE(cc."paymentCollection", 0)
			        ELSE 0
			    END
			) AS other_loan_actual,
			-- =====================================================
			-- WEEKLY (12 WEEKS)
			-- =====================================================

			-- Target
			SUM(
			    CASE
			        WHEN cc.occurence = 'weekly'
			             AND l."loanTerms" = 12
			             AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
			             AND l.status != 'pending'
			             AND cc.status != 'pending'
			             AND cc.transfer IS NOT TRUE
			        THEN
			            CASE
			                WHEN cc."activeLoan" = 0
			                     AND cc."fullPaymentDate" = cc."dateAdded"
			                THEN COALESCE(cc.history->>'activeLoan', '0')::numeric

			                WHEN cc.remarks->>'value' IN (
			                    'delinquent',
			                    'delinquent-mcbu',
			                    'excused advance payment'
			                )
			                OR cc.remarks->>'value' LIKE 'excused-%'
			                THEN 0

			                WHEN cc.status != 'tomorrow'
			                THEN COALESCE(cc."activeLoan", 0)

			                WHEN cc.status = 'tomorrow'
			                     AND cc."activeLoan" > 0
			                THEN COALESCE(cc.history->>'activeLoan', '0')::numeric

			                ELSE 0
			            END
			        ELSE 0
			    END
			) AS weekly12_target,

			-- Advance
			SUM(
			    CASE
			        WHEN cc.occurence = 'weekly'
			             AND l."loanTerms" = 12
			             AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
			        THEN COALESCE(cc.excess, 0)
			        ELSE 0
			    END
			) AS weekly12_advance,

			-- Actual
			SUM(
			    CASE
			        WHEN cc.occurence = 'weekly'
			             AND l."loanTerms" = 12
			        THEN COALESCE(cc."paymentCollection", 0)
			        ELSE 0
			    END
			) AS weekly12_actual,
            -- Admission Fee
            SUM(CASE
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" = 1
                THEN 1 ELSE 0
            END)::integer as admission_no,
            SUM(COALESCE(cc."admissionCollection", 0)) as admission_collection,
            -- LRF
            SUM(COALESCE(cc."lrfCollection", 0)) as lrf_collection,
            -- CBHB Collection
            SUM(COALESCE(cc."cbhbCollection", 0)) as cbhb_collection,
            -- Additional Hospitalization
            SUM(COALESCE(cc."addHospitalization", 0)) as add_hospitalization,
            -- Other Income
            SUM(COALESCE(cc."otherPassbookCollection", 0) + COALESCE(cc."otherPictureCollection", 0)) as other_income,
            -- MCBU Withdrawal
            SUM(COALESCE(cc."mcbuWithdrawal", 0)) as mcbu_withdrawal,
            -- MCBU Return
            SUM(CASE WHEN cc.remarks->>'value' LIKE 'offset%' THEN 1 ELSE 0 END)::integer as mcbu_return_no,
            SUM(
                COALESCE(cc."mcbuReturnAmt", 0)
                - COALESCE(cc."csfReturnAmt", 0)
            ) as mcbu_return_amount,

            -- MCBU Interest (informational only - credited to client MCBU balance, not cash)
            SUM(COALESCE(cc."mcbuInterest", 0)) as mcbu_interest,

            -- CSF Withdrawal
            SUM(COALESCE(cc."csfWithdrawal", 0)) as csf_withdrawal,
            -- CSF Return
            SUM(CASE WHEN cc."csfReturnAmt" > 0 THEN 1 ELSE 0 END)::integer as csf_return_no,
            SUM(COALESCE(cc."csfReturnAmt", 0)) as csf_return_amount,
            -- Full Payment - Renewal (Regular)
            SUM(CASE
                WHEN cc."fullPaymentDate" = cc."dateAdded" AND cc.occurence = 'daily'
                THEN 1 ELSE 0
            END)::integer as renewal_no,
            SUM(CASE
                WHEN cc."fullPaymentDate" = cc."dateAdded" AND cc.occurence = 'daily'
                THEN COALESCE(cc."fullPayment", 0) ELSE 0
            END) as renewal_amount,
            -- Full Payment - Offset (Regular)
            SUM(CASE
                WHEN cc.remarks->>'value' LIKE 'offset%'
                THEN 1 ELSE 0
            END)::integer as offset_no,
            SUM(COALESCE(cc."mcbuReturnAmt", 0)) as offset_amount,
            -- Full Payment - No. of Clients
            SUM(CASE WHEN cc."fullPaymentDate" = cc."dateAdded" THEN 1 ELSE 0 END)::integer as full_payment_clients,
            -- Other Loan Weekly Full Payment
            SUM(CASE
                WHEN cc."fullPaymentDate" = cc."dateAdded" AND cc.occurence = 'weekly'
                     AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                THEN COALESCE(cc."fullPayment", 0) ELSE 0
            END) as other_loan_weekly_fp,
            -- Summary fields
            SUM(CASE
                WHEN cc.status != 'pending' AND cc.status != 'closed' THEN 1
                WHEN cc.status = 'pending' AND cc."loanCycle" > 1 THEN 1
                ELSE 0
            END)::integer as active_clients,
            SUM(CASE
                WHEN cc.status != 'pending' AND cc."loanBalance" > 0 THEN 1
                WHEN cc.status != 'pending' AND cc.status = 'tomorrow'
                     AND (cc."loanBalance" = 0 OR cc."loanBalance" IS NULL) THEN 1
                ELSE 0
            END)::integer as active_borrowers,
            SUM(CASE
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE THEN cc."currentReleaseAmount"
                WHEN cc.status != 'pending' AND cc.status != 'tomorrow' THEN cc."loanBalance"
                ELSE 0
            END) as total_loan_balance,
            SUM(COALESCE(cc.mcbu, 0)) as mcbu_balance,
            SUM(COALESCE(cc.csf, 0)) as csf_balance,
            SUM(CASE WHEN cc."pastDue" > 0 THEN 1 ELSE 0 END)::integer as past_due_no,
            SUM(COALESCE(cc."pastDue", 0)) as past_due_amount,
            SUM(CASE WHEN cc."mispayment" IS TRUE THEN 1 ELSE 0 END)::integer as mispay_count,
            SUM(CASE WHEN cc.status IN ('completed') AND cc.transferred IS NOT TRUE THEN 1 ELSE 0 END)::integer as pending_clients,
            SUM(CASE WHEN cc.transfer = TRUE THEN 1 ELSE 0 END)::integer as transfer_clients,

			-- Current Release (Existing: New / Repeat)
            SUM(CASE
                WHEN cc.status = 'tomorrow'
                     AND cc.transfer IS NOT TRUE
                     AND cc."loanCycle" = 1
                THEN 1 ELSE 0
            END)::integer AS current_release_new,

            SUM(CASE
                WHEN cc.status = 'tomorrow'
                     AND cc.transfer IS NOT TRUE
                     AND cc."loanCycle" > 1
                THEN 1 ELSE 0
            END)::integer AS current_release_rel,

            SUM(CASE
                WHEN cc.status = 'tomorrow'
                     AND cc.transfer IS NOT TRUE
                THEN COALESCE(cc."currentReleaseAmount", 0)
                ELSE 0
            END) AS current_release_amount,

            -- =====================================================
            -- RELEASE WITHOUT SERVICE CHARGE
            -- Includes 60 Days, 24 Weeks, and 12 Weeks
            -- =====================================================

            -- Number of loan releases without SC
            COUNT(
                CASE
                    WHEN cc.status = 'tomorrow'
                         AND cc.transfer IS NOT TRUE
                         AND cc.transferred IS NOT TRUE
                         AND l."principalLoan" > 0
                         AND l."loanTerms" IN (12, 24, 60)
                    THEN 1
                    ELSE NULL
                END
            )::integer AS release_without_sc_no,

            -- Total principal amount without SC
            COALESCE(
                SUM(
                    CASE
                        WHEN cc.status = 'tomorrow'
                             AND cc.transfer IS NOT TRUE
                             AND cc.transferred IS NOT TRUE
                             AND l."principalLoan" > 0
                             AND l."loanTerms" IN (12, 24, 60)
                        THEN l."principalLoan"
                        ELSE 0
                    END
                ),
                0
            ) AS release_without_sc
        FROM "cashCollections" cc
        INNER JOIN loans l ON l._id = cc."loanId"
        LEFT JOIN groups g ON g._id = cc."groupId"
        WHERE (_branch_id IS NULL OR cc."branchId" = _branch_id)
        AND cc."dateAdded"::date = _selected_date
        AND cc.status != 'reject'
        AND CASE WHEN _lo_id IS NOT NULL THEN cc."loId" = _lo_id ELSE TRUE END
        GROUP BY cc."loId", cc."groupId", g.name
    ),
    denom_data AS (
        SELECT
            d.lo_id,
            SUM(COALESCE(d.morning_remittance, 0)) as morning_remittance,
            SUM(COALESCE(d.afternoon_remittance, 0)) as afternoon_remittance,
            SUM(COALESCE(d.total_net_collection, 0)) as denom_net_collection
        FROM denomination d
        WHERE (_branch_id IS NULL OR d.branch_id = _branch_id)
        AND d.date_added = _selected_date
        AND CASE WHEN _lo_id IS NOT NULL THEN d.lo_id = _lo_id ELSE TRUE END
        GROUP BY d.lo_id
    )
    SELECT
        ROW_NUMBER() OVER (ORDER BY ld."loNo", cd.group_name)::integer as row_no,
        ld.lo_id::text,
        ld.lo_name::text,
        cd."groupId"::text as group_id,
        COALESCE(cd.group_name, '-')::text as group_name,
        -- MCBU
        COALESCE(cd.mcbu_target, 0)::numeric,
        COALESCE(cd.mcbu_actual, 0)::numeric,
        -- CSF Collection
        COALESCE(cd.csf_collection, 0)::numeric,
        -- Regular Loan
        COALESCE(cd.regular_loan_target, 0)::numeric,
        COALESCE(cd.regular_loan_advance, 0)::numeric,
        COALESCE(cd.regular_loan_actual, 0)::numeric,
        -- Other Loan
        COALESCE(cd.other_loan_target, 0)::numeric,
        COALESCE(cd.other_loan_advance, 0)::numeric,
        COALESCE(cd.other_loan_actual, 0)::numeric,
        -- Admission
        COALESCE(cd.admission_no, 0)::integer,
        COALESCE(cd.admission_collection, 0)::numeric,
        -- LRF
        COALESCE(cd.lrf_collection, 0)::numeric,
        -- CBHB
        COALESCE(cd.admission_no, 0)::integer as cbhb_no,
        COALESCE(cd.cbhb_collection, 0)::numeric,
        -- Add Hospitalization
        COALESCE(cd.add_hospitalization, 0)::numeric,
        -- Other Income
        COALESCE(cd.other_income, 0)::numeric,
        -- Total Collection (includes CSF Collection and CSF IN)
        (COALESCE(cd.mcbu_actual, 0) +
         COALESCE(cd.csf_collection, 0) +
         COALESCE(cd.csf_in, 0) +
         COALESCE(cd.regular_loan_actual, 0) +
         COALESCE(cd.other_loan_actual, 0) +
         COALESCE(cd.weekly12_actual, 0) +
         COALESCE(cd.admission_collection, 0) +
         COALESCE(cd.lrf_collection, 0) +
         COALESCE(cd.cbhb_collection, 0) +
         COALESCE(cd.add_hospitalization, 0) +
         COALESCE(cd.other_income, 0))::numeric as total_collection,
        -- MCBU Less Returns
        COALESCE(cd.mcbu_withdrawal, 0)::numeric,
        COALESCE(cd.mcbu_return_no, 0)::integer,
        COALESCE(cd.mcbu_return_amount, 0)::numeric,
        -- CSF Less Returns
        COALESCE(cd.csf_withdrawal, 0)::numeric,
        COALESCE(cd.csf_return_no, 0)::integer,
        COALESCE(cd.csf_return_amount, 0)::numeric,
        -- Net Collection
        (COALESCE(cd.mcbu_actual, 0) +
         COALESCE(cd.csf_collection, 0) +
         COALESCE(cd.csf_in, 0) +
         COALESCE(cd.regular_loan_actual, 0) +
         COALESCE(cd.other_loan_actual, 0) +
         COALESCE(cd.weekly12_actual, 0) +
         COALESCE(cd.admission_collection, 0) +
         COALESCE(cd.lrf_collection, 0) +
         COALESCE(cd.cbhb_collection, 0) +
         COALESCE(cd.add_hospitalization, 0) +
         COALESCE(cd.other_income, 0) -
         COALESCE(cd.mcbu_withdrawal, 0) -
         COALESCE(cd.mcbu_return_amount, 0) -
         COALESCE(cd.csf_withdrawal, 0) -
         COALESCE(cd.csf_return_amount, 0))::numeric as net_collection,
        -- Full Payment Info
        COALESCE(cd.renewal_no, 0)::integer,
        COALESCE(cd.renewal_amount, 0)::numeric,
        COALESCE(cd.offset_no, 0)::integer,
        COALESCE(cd.offset_amount, 0)::numeric,
        COALESCE(cd.full_payment_clients, 0)::integer,
        COALESCE(cd.other_loan_weekly_fp, 0)::numeric,
        -- Summary
        COALESCE(cd.active_clients, 0)::integer,
        COALESCE(cd.active_borrowers, 0)::integer,
        COALESCE(cd.total_loan_balance, 0)::numeric,
        COALESCE(cd.mcbu_balance, 0)::numeric,
        COALESCE(cd.csf_balance, 0)::numeric,
        COALESCE(cd.past_due_no, 0)::integer,
        COALESCE(cd.past_due_amount, 0)::numeric,
        COALESCE(cd.mispay_count, 0)::integer,
        COALESCE(cd.pending_clients, 0)::integer,
        COALESCE(cd.transfer_clients, 0)::integer,
        -- Current Release
        COALESCE(cd.current_release_new, 0)::integer,
        COALESCE(cd.current_release_rel, 0)::integer,
        COALESCE(cd.current_release_amount, 0)::numeric,
        -- Denomination per LO
        COALESCE(dd.morning_remittance, 0)::numeric,
        COALESCE(dd.afternoon_remittance, 0)::numeric,
        COALESCE(dd.denom_net_collection, 0)::numeric,
        -- JSONB data
        jsonb_build_object(
            'loId', ld.lo_id,
            'loName', ld.lo_name,
            'groupId', cd."groupId",
            'groupName', cd.group_name,

            -- Release Without Service Charge
            'releaseWithoutSCNo', COALESCE(cd.release_without_sc_no, 0),
            'releaseWithoutSC', COALESCE(cd.release_without_sc, 0),
            'mcbuTarget', COALESCE(cd.mcbu_target, 0),
            'mcbuActual', COALESCE(cd.mcbu_actual, 0),

            'csfCollection', COALESCE(cd.csf_collection, 0),

            'csfIn', COALESCE(cd.csf_in, 0),
            'regularLoanTarget', COALESCE(cd.regular_loan_target, 0),
            'regularLoanAdvance', COALESCE(cd.regular_loan_advance, 0),
            'regularLoanActual', COALESCE(cd.regular_loan_actual, 0),
            'otherLoanTarget', COALESCE(cd.other_loan_target, 0),
            'otherLoanAdvance', COALESCE(cd.other_loan_advance, 0),
            'otherLoanActual', COALESCE(cd.other_loan_actual, 0),
			-- Weekly (12 Weeks)
			'weekly12Target', COALESCE(cd.weekly12_target, 0),
			'weekly12Advance', COALESCE(cd.weekly12_advance, 0),
			'weekly12Actual', COALESCE(cd.weekly12_actual, 0),
            'admissionNo', COALESCE(cd.admission_no, 0),
            'admissionAmount', COALESCE(cd.admission_collection, 0),
            'lrfCollection', COALESCE(cd.lrf_collection, 0),
            'cbhbNo', COALESCE(cd.admission_no, 0),
            'cbhbAmount', COALESCE(cd.cbhb_collection, 0),
            'addHospitalization', COALESCE(cd.add_hospitalization, 0),
            'otherIncome', COALESCE(cd.other_income, 0),
            'mcbuWithdrawal', COALESCE(cd.mcbu_withdrawal, 0),
            'mcbuReturnNo', COALESCE(cd.mcbu_return_no, 0),
            'mcbuReturnAmount', COALESCE(cd.mcbu_return_amount, 0),
            'csfWithdrawal', COALESCE(cd.csf_withdrawal, 0),
            'csfReturnNo', COALESCE(cd.csf_return_no, 0),
            'csfReturnAmount', COALESCE(cd.csf_return_amount, 0),
            'renewalNo', COALESCE(cd.renewal_no, 0),
            'renewalAmount', COALESCE(cd.renewal_amount, 0),
            'offsetNo', COALESCE(cd.offset_no, 0),
            'offsetAmount', COALESCE(cd.offset_amount, 0),
            'fullPaymentClients', COALESCE(cd.full_payment_clients, 0),
            'activeClients', COALESCE(cd.active_clients, 0),
            'activeBorrowers', COALESCE(cd.active_borrowers, 0),
            'totalLoanBalance', COALESCE(cd.total_loan_balance, 0),
            'mcbuBalance', COALESCE(cd.mcbu_balance, 0),
            'csfBalance', COALESCE(cd.csf_balance, 0),
            'pastDueNo', COALESCE(cd.past_due_no, 0),
            'pastDueAmount', COALESCE(cd.past_due_amount, 0),
            'mispayCount', COALESCE(cd.mispay_count, 0),
            'pendingClients', COALESCE(cd.pending_clients, 0),
            'transferClients', COALESCE(cd.transfer_clients, 0),
            'morningRemittance', COALESCE(dd.morning_remittance, 0),
            'afternoonRemittance', COALESCE(dd.afternoon_remittance, 0),
            'denomNetCollection', COALESCE(dd.denom_net_collection, 0)
            )
            ||
            jsonb_build_object(
                'mcbuInterest', COALESCE(cd.mcbu_interest, 0)
            ) as data
            FROM lo_data ld
    LEFT JOIN collection_data cd ON cd."loId" = ld.lo_id
    LEFT JOIN denom_data dd ON dd.lo_id = ld.lo_id
    WHERE cd."loId" IS NOT NULL
    ORDER BY ld."loNo", cd.group_name;
END;
$function$;

COMMIT;