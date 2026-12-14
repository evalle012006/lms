-- 022_transferred_rows_collections_in_totals.sql
-- Incident (Dec 2026): clients transferred (TOC) on Fri 2026-12-11 had their same-day MCBU / CSF / LRF / loan
-- payment (and other collections) missing from the Branch Cash Collections totals and the DCS summary.
-- Cause: approve-reject.js flags the client's SOURCE-group cashCollections row of the transfer day
-- (transferred = true) but that row is where the money was recorded; the target row (transfer = true) is created with
-- every collection at 0. fn_get_cash_collection_with_filter_v3 and fn_get_dcs_summary excluded every
-- transferred = true row, so the collected amounts vanished.
--
-- Fix (no data change):
--   fn_get_cash_collection_with_filter_v3
--       * removed `cc.transferred IS NOT TRUE` from the WHERE.
--       * collected-money columns now include transferred rows (mcbuCollection, excess, actualLoanCollection,
--         mcbuWithdrawal, mcbuReturn, loanCollectionDaily/Weekly, admission/lrf/cbhb/passbook/picture/csf*/other*/
--         csfIn/addHospitalization/mcbuInterest).
--       * every other column (client counts, balances, releases, targets, mispay/past due/excused/offset counts, csf balance,
--         group status / draft) keeps ignoring transferred rows through `FILTER (WHERE cc.transferred IS NOT TRUE)`,
--         so those numbers are unchanged. They are wrapped in COALESCE(.., 0) because a group made only of
--         transferred rows now appears.
--       * transferredClients is still 0 here, same as before this migration (it was always filtered out).
--   fn_get_dcs_summary
--       * removed `cc.transferred IS NOT TRUE` from the collections aggregate (money only). The loan-release
--         parts keep their own transferred guard.
--
-- Not changed on purpose: fn_get_dcs_performance_report (portfolio report: clients/balances/past due),
-- fn_get_daily_collection_sheet_v2 (already sums transferred rows' money), fn_get_cash_collection_with_filter_v2
-- (same filter; not part of this fix - confirm nothing calls it).
--
-- Rollback: re-run the two definitions from database/function-backups/2026-12-14/
--   (fn_get_cash_collection_with_filter_v3.sql, fn_get_dcs_summary.sql).
-- Verify after running: compare Fri 2026-12-11 branch totals with the DCS summary, and check
--   select count(*) from "cashCollections" where transferred and "dateAdded"='2026-12-11';  -- 6370 rows expected

BEGIN;

-- fn_get_cash_collection_with_filter_v3(text,text,date,date,text,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_cash_collection_with_filter_v3(_lo_group text, _filter text, _current_date date, _date_added date, _lo_id text, _group_id text, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, "transactionType" character varying, "activeClients" bigint, mcbu numeric, "activeBorrowers" bigint, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "currentReleasePerson_New" bigint, "currentReleasePerson_Rel" bigint, "currentReleaseAmount" numeric, "currentReleasePerson_New_Weekly" bigint, "currentReleasePerson_Rel_Weekly" bigint, "currentReleaseAmount_New_Weekly" numeric, "currentReleaseAmount_Rel_Weekly" numeric, "mcbuCollection" numeric, "targetLoanCollection" numeric, excess numeric, "actualLoanCollection" numeric, "mcbuWithdrawal" numeric, "mcbuReturnNo" bigint, "mcbuReturn" numeric, "fullPaymentPerson" bigint, "fullPaymentAmount" numeric, mispay bigint, "pastDueNo" bigint, "pastDueAmount" numeric, "pendingClients" bigint, "transferClients" bigint, "transferredClients" bigint, "loanCollectionDaily" numeric, "loanCollectionWeekly" numeric, "groupStatus" text, "isDraft" boolean, "admissionCollection" numeric, "lrfCollection" numeric, "cbhbCollection" numeric, "otherPassbookCollection" numeric, "otherPictureCollection" numeric, "csfCollection" numeric, "csfWithdrawal" numeric, csf numeric, "csfReturnAmt" numeric, "otherCollection" numeric, "otherIncome" numeric, "csfIn" numeric, "addHospitalization" numeric, "mcbuInterest" numeric, delinquent bigint, "excusedPerson" bigint, hospitalization bigint, death bigint, "branchApprovalDate" date, "branchApprovalStatus" text, "documentsStale" boolean, "staleReason" jsonb, "staleAt" timestamp with time zone, "excusedActiveLoan" numeric, "excusedLoanBalance" numeric, "excusedNetRiskBalance" numeric, "pdActiveLoan" numeric, "pdLoanBalance" numeric, "pdNetRisk" numeric, "offsetPerson" bigint)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        -- ── grouping key ───────────────────────────────────────────────────
        CASE
            WHEN _filter = 'branch'  THEN b._id
            WHEN _filter = 'area'    THEN a._id
            WHEN _filter = 'division' THEN d._id
            WHEN _filter = 'region'  THEN r._id
            WHEN _filter = 'lo'      THEN u._id
            WHEN _filter = 'group'   THEN g._id
            WHEN _filter = 'client'  THEN cc."loanId"
            ELSE _filter::varchar
        END "_id",

        CASE
            WHEN _filter = 'lo' THEN u."transactionType"
            ELSE 'all'
        END "transactionType",

        -- ── client counts ──────────────────────────────────────────────────
        COALESCE(SUM(
            CASE
                WHEN cc.status != 'pending' AND cc.status != 'closed' THEN 1
                WHEN cc.status = 'pending'  AND cc."loanCycle" > 1    THEN 1
                ELSE 0
            END
        ) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "activeClients",

        COALESCE(SUM(COALESCE(cc.mcbu, 0)) FILTER (WHERE cc.transferred IS NOT TRUE), 0) AS mcbu,

        COALESCE(SUM(
            CASE
                WHEN cc.status != 'pending' AND cc."loanBalance" > 0 THEN 1
                WHEN cc.status != 'pending' AND cc.status = 'tomorrow'
                     AND (cc."loanBalance" = 0 OR cc."loanBalance" IS NULL) THEN 1
                ELSE 0
            END
        ) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "activeBorrowers",

        -- ── loan totals ────────────────────────────────────────────────────
        COALESCE(SUM(
            CASE
                WHEN cc.status != 'pending' AND cc.status != 'tomorrow' THEN cc."amountRelease"
                ELSE 0
            END
        ) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "totalLoanRelease",

        COALESCE(SUM(
            CASE
                WHEN cc.status != 'pending' AND cc.status != 'tomorrow' THEN cc."loanBalance"
                ELSE 0
            END
        ) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "totalLoanBalance",

        -- ── current release (ALL LOs) ──────────────────────────────────────
        COALESCE(SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" = 1  THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "currentReleasePerson_New",
        COALESCE(SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" > 1  THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "currentReleasePerson_Rel",
        COALESCE(SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE THEN cc."currentReleaseAmount" ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "currentReleaseAmount",

        -- ── current release split by WEEKLY transactionType ───────────────
        COALESCE(SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE
                      AND cc."loanCycle" = 1 AND u."transactionType" = 'weekly'
                 THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "currentReleasePerson_New_Weekly",

        COALESCE(SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE
                      AND cc."loanCycle" > 1 AND u."transactionType" = 'weekly'
                 THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "currentReleasePerson_Rel_Weekly",

        COALESCE(SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE
                      AND cc."loanCycle" = 1 AND u."transactionType" = 'weekly'
                 THEN cc."currentReleaseAmount" ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "currentReleaseAmount_New_Weekly",

        COALESCE(SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE
                      AND cc."loanCycle" > 1 AND u."transactionType" = 'weekly'
                 THEN cc."currentReleaseAmount" ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "currentReleaseAmount_Rel_Weekly",

        -- ── collections ────────────────────────────────────────────────────
        SUM(COALESCE(cc."mcbuCol", 0)) AS "mcbuCollection",

        COALESCE(SUM(
            CASE
                WHEN l.status != 'pending' AND cc.status != 'pending' AND cc.transfer IS NOT TRUE THEN
                    CASE
                        WHEN cc.occurence = 'daily'
                            OR (cc.occurence = 'weekly' AND cc."groupDay" = LOWER(TO_CHAR(_date_added, 'FMDay'))) THEN
                            CASE
                                WHEN cc."activeLoan" = 0 AND cc."fullPaymentDate" = _date_added
                                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                                ELSE
                                    CASE
                                        WHEN cc.remarks->>'value' IN ('delinquent','delinquent-mcbu','excused advance payment')
                                             OR cc.remarks->>'value' LIKE 'excused-%' THEN 0
                                        ELSE
                                            CASE
                                                WHEN cc.status != 'tomorrow' THEN cc."activeLoan"
                                                WHEN cc.status = 'tomorrow' AND cc."activeLoan" > 0
                                                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                                                ELSE 0
                                            END
                                    END
                            END
                        ELSE 0
                    END
                ELSE 0
            END
        ) FILTER (WHERE cc.transferred IS NOT TRUE), 0) AS "targetLoanCollection",

        SUM(cc."excess") "excess",
        SUM(cc."paymentCollection") "actualLoanCollection",
        SUM(COALESCE(cc."mcbuWithdrawal", 0)) "mcbuWithdrawal",

        -- ── mcbuReturnNo: rows where remarks start with 'offset' ──────────
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' LIKE 'offset%' THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "mcbuReturnNo",

        SUM(COALESCE(cc."mcbuReturnAmt", 0)) "mcbuReturn",

        COALESCE(SUM(CASE WHEN cc."fullPaymentDate" = _date_added THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "fullPaymentPerson",
        COALESCE(SUM(CASE WHEN cc."fullPaymentDate" = _date_added THEN cc."fullPayment" ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "fullPaymentAmount",
        COALESCE(SUM(CASE WHEN cc."mispayment" IS TRUE THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) mispay,
        COALESCE(SUM(CASE WHEN cc."pastDue" > 0 THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "pastDueNo",
        COALESCE(SUM(COALESCE(cc."pastDue", 0)) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "pastDueAmount",
        COALESCE(SUM(CASE WHEN cc.status IN ('completed') AND cc.transferred IS NOT TRUE THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "pendingClients",
        COALESCE(SUM(CASE WHEN cc.transfer = TRUE THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "transferClients",
        COALESCE(SUM(CASE WHEN cc.transferred = TRUE THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "transferredClients",

        COALESCE(SUM(COALESCE(cc."paymentCollection", 0)) FILTER (WHERE cc."occurence" = 'daily'),  0) "loanCollectionDaily",
        COALESCE(SUM(COALESCE(cc."paymentCollection", 0)) FILTER (WHERE cc."occurence" = 'weekly'), 0) "loanCollectionWeekly",

        CASE WHEN SUM(CASE WHEN cc."groupStatus" = 'closed' THEN 0 ELSE 1 END) FILTER (WHERE cc.transferred IS NOT TRUE) > 0 THEN 'pending' ELSE 'closed' END "groupStatus",
        CASE WHEN SUM(CASE WHEN cc.draft IS TRUE THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE) > 0 THEN TRUE ELSE FALSE END "isDraft",

        -- ── other collections ──────────────────────────────────────────────
        COALESCE(SUM(cc."admissionCollection"),       0) "admissionCollection",
        COALESCE(SUM(cc."lrfCollection"),             0) "lrfCollection",
        COALESCE(SUM(cc."cbhbCollection"),            0) "cbhbCollection",
        COALESCE(SUM(cc."otherPassbookCollection"),   0) "otherPassbookCollection",
        COALESCE(SUM(cc."otherPictureCollection"),    0) "otherPictureCollection",
        COALESCE(SUM(cc."csfCollection"),             0) "csfCollection",
        COALESCE(SUM(cc."csfWithdrawal"),             0) "csfWithdrawal",
        COALESCE(SUM(cc."csf") FILTER (WHERE cc.transferred IS NOT TRUE),                       0) "csf",
        COALESCE(SUM(cc."csfReturnAmt"),              0) "csfReturnAmt",
        COALESCE(SUM(cc."otherPassbookCollection" + cc."otherPictureCollection" + cc."csfIn"), 0) "otherCollection",
        COALESCE(SUM(cc."otherPassbookCollection" + cc."otherPictureCollection"),             0) "otherIncome",
        COALESCE(SUM(cc."csfIn"),                     0) "csfIn",
        COALESCE(SUM(cc."addHospitalization"),         0) "addHospitalization",

        CASE
            WHEN EXTRACT(MONTH FROM _date_added) = 12 THEN COALESCE(SUM(cc."mcbuInterest"), 0)
            ELSE NULL
        END AS "mcbuInterest",

        -- ── mis-payment categories ─────────────────────────────────────────
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' LIKE 'delinquent%'           THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) AS delinquent,
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-calamity'          THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) AS "excusedPerson",
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-hospital'          THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) AS hospitalization,
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-death'             THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) AS death,

        MAX(ba."dateAdded")::date  "branchApprovalDate",
        MAX(ba."status")::text     "branchApprovalStatus",

        bool_or(COALESCE(ba."documentsStale", false)) AS "documentsStale",
        MAX(ba."staleReason"::text)::jsonb AS "staleReason",
        MAX(ba."staleAt")::timestamptz AS "staleAt",

        -- ── excused loan metrics ───────────────────────────────────────────
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-calamity' THEN cc."activeLoan"  ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) AS "excusedActiveLoan",
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-calamity' THEN cc."loanBalance" ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) AS "excusedLoanBalance",
        0::numeric AS "excusedNetRiskBalance",

        -- ── past due loan metrics ──────────────────────────────────────────
        COALESCE(SUM(CASE WHEN cc."pastDue" > 0 THEN cc."activeLoan"  ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "pdActiveLoan",
        COALESCE(SUM(CASE WHEN cc."pastDue" > 0 THEN cc."loanBalance" ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0) "pdLoanBalance",
        0::numeric AS "pdNetRisk",

        -- ── offset person: remarks starting with 'offset' ─────────────────
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' LIKE 'offset%' THEN 1 ELSE 0 END) FILTER (WHERE cc.transferred IS NOT TRUE), 0)::bigint AS "offsetPerson"

    FROM "cashCollections" cc
    INNER JOIN "users"    u  ON u."_id"    = cc."loId"
    INNER JOIN "branches" b  ON b."_id"    = cc."branchId"
    INNER JOIN "areas"    a  ON a."_id"    = b."areaId"
    INNER JOIN "divisions" d ON d."_id"   = b."divisionId"
    INNER JOIN "regions"  r  ON r."_id"    = b."regionId"
    INNER JOIN "groups"   g  ON g."_id"    = cc."groupId"
    INNER JOIN "client"   cl ON cl."_id"   = cc."clientId"
    INNER JOIN "loans"    l  ON l._id      = cc."loanId"
    LEFT  JOIN "branchApprovals" ba ON ba."branchId" = b."_id" AND ba."dateFor" = cc."dateAdded"

    WHERE cc.status != 'reject'
      AND cc."dateAdded" = _date_added
      AND (
            (CASE WHEN _lo_id      IS NOT NULL THEN cc."loId"    = _lo_id      ELSE cc."loId"    IS NOT NULL END)
        AND (CASE WHEN _branch_id  IS NOT NULL THEN cc."branchId"= _branch_id  ELSE cc."branchId" IS NOT NULL END)
        AND (CASE WHEN _area_id    IS NOT NULL THEN b."areaId"   = _area_id    ELSE b."areaId"    IS NOT NULL END)
        AND (CASE WHEN _region_id  IS NOT NULL THEN b."regionId" = _region_id  ELSE b."regionId"  IS NOT NULL END)
        AND (CASE WHEN _division_id IS NOT NULL THEN b."divisionId" = _division_id ELSE b."divisionId" IS NOT NULL END)
        AND (CASE WHEN _group_id   IS NOT NULL THEN cc."groupId" = _group_id   ELSE cc."groupId"  IS NOT NULL END)
      )
      AND (
        CASE
            WHEN _lo_group = 'all'  THEN TRUE
            WHEN _lo_group = 'main' THEN (u."loNo" >= 1 AND u."loNo" <= 10)
            WHEN _lo_group = 'ext'  THEN (u."loNo" > 10)
            ELSE TRUE
        END
      )
    GROUP BY 1, 2;
END;
$function$;

-- fn_get_dcs_summary(text,text,date)
CREATE OR REPLACE FUNCTION public.fn_get_dcs_summary(_branch_id text, _lo_id text, _selected_date date)
 RETURNS TABLE(beginning_balance numeric, rcpt_mcbu numeric, rcpt_csf numeric, rcpt_regular_loan numeric, rcpt_other_loan numeric, rcpt_admin_fees numeric, rcpt_lrf numeric, rcpt_cbhb numeric, rcpt_add_hospi numeric, rcpt_other_income_passbook numeric, rcpt_other_income numeric, rcpt_other_income_csf numeric, rcpt_other_receipts_picture numeric, rcpt_staff_cbu numeric, rcpt_staff_principal numeric, rcpt_wtax numeric, rcpt_other_receipts_gl numeric, rcpt_gl_detail jsonb, rcpt_mcbu_unclaimed_in numeric, rcpt_fund_transfer_in numeric, rcpt_bank_withdrawal numeric, total_receipts numeric, pay_loan_release_no integer, pay_loan_release_amount numeric, pay_mcbu_withdrawal numeric, pay_csf_withdrawal numeric, pay_mcbu_return numeric, pay_csf_return numeric, pay_staff_loan_release numeric, pay_mngt_expenses numeric, pay_cbhb_disbursed numeric, pay_rebates numeric, pay_other_payments numeric, pay_gl_detail jsonb, pay_mcbu_unclaimed_out numeric, pay_fund_transfer_out numeric, pay_bank_deposits numeric, total_payments numeric, closing_balance numeric, loan_release_per_lo jsonb, denomination_summary jsonb)
 LANGUAGE plpgsql
AS $function$
DECLARE
    -- COH (beginning balance)
    v_beginning_balance         numeric := 0;

    -- Dashboard collection totals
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

	-- Fund Transfer (Giver & Receiver )
	v_fund_transfer_receipts numeric := 0;
	v_fund_transfer_payments numeric := 0;

    -- GL totals
    v_staff_cbu numeric := 0;
    v_staff_principal numeric := 0;
    v_wtax numeric := 0;
    v_wtax_transactions numeric := 0;
    v_other_receipts_gl numeric := 0;
	v_other_receipts_transactions numeric := 0;
    v_staff_loan_release numeric := 0;
    v_mngt_expenses numeric := 0;
	v_mngt_expenses_transactions numeric := 0;
    -- Keep in sync with WTAX_CODE_SQL_PATTERN in src/lib/wtax-code.js (checked by __tests__/dcs/wtax-code.test.js).
    v_wtax_code_re CONSTANT text := '^055([^0-9]|$)';

	-- CBHB disbursements from saved transaction vouchers
	v_cbhb_disbursed numeric := 0;
	v_cbhb_transactions numeric := 0;

	v_rebates numeric := 0;
    v_other_payments numeric := 0;
    v_bank_withdrawal numeric := 0;  -- Cash In Bank credit
    v_bank_deposits numeric := 0;  -- Cash In Bank debit
    v_rcpt_gl_detail jsonb := '[]'::jsonb;
    v_pay_gl_detail jsonb := '[]'::jsonb;

    -- MCBU unclaimed
    v_mcbu_unclaimed_in numeric := 0;
    v_mcbu_unclaimed_out numeric := 0;

    -- Fund transfers
    v_ft_in numeric := 0;
    v_ft_out numeric := 0;

    -- Computed totals
    v_total_receipts numeric := 0;
    v_total_payments numeric := 0;
    v_closing_balance numeric := 0;
BEGIN

    -- ============================================================
    -- 1. BEGINNING BALANCE "branchCOH" (COH)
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
    -- 2. DASHBOARD DATA - from cashCollections directly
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
    AND (_lo_id IS NULL OR cc."loId" = _lo_id);

    -- ============================================================
    -- 3. GENERAL LEDGER management_transactions
    --    NOTE: Verify type_code values match your management_account_types table.
    --    Adjust type_code strings below to match your actual DB values.
    --
    --    RECEIPTS (credit side):
    --      STAFF_CBU        -> -> Staff Collection CBU / Cash Bond
    --      STAFF_PRINCIPAL  -> -> Staff Principal Loan Collection
    --      WTAX             -> -> W/Tax, EE&ER (Employee/Employer Contribution)
    --      OTHER_RECEIPTS   -> -> Other Receipts (Receipts Tab)
    --      CASH_IN_BANK     -> -> Bank Withdrawal (Credit = money coming IN from bank)
    --
    --    PAYMENTS (debit side):
    --      STAFF_LOAN_RELEASE -> -> Staff Loan Release / Staff CBU Withdrawal
    --      MNGT_EXPENSES      -> -> Management Expenses
    --      CBHB_DISBURSED     -> -> CBHB Disbursement
    --      REBATES            -> -> Rebates
    --      OTHER_PAYMENTS     -> -> Other Payments Tab
    --      CASH_IN_BANK       -> -> Bank Deposits (Debit = money going OUT to bank)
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
      AND TRIM(dti.code) ~ v_wtax_code_re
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
        TRIM(dti.code) ~ v_wtax_code_re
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

COMMIT;
