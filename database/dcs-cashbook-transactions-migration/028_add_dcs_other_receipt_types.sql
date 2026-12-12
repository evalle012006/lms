BEGIN;

-- 028 - Additional DCS Other Receipt Types
-- Includes everything the removed 027 did (Employers Contribution and Witheld Tax receipt types,
-- W/Tax in the historical daily cash movement), so 028 alone is enough.
-- Include Office Rental Deposit, Pag-ibig and SSS Loan Collections
-- in historical daily cash movement.

-- Extend supported Other Receipts transaction types.

ALTER TABLE public.dcs_other_receipts_transactions
DROP CONSTRAINT IF EXISTS dcs_other_receipts_type_check;

ALTER TABLE public.dcs_other_receipts_transactions
ADD CONSTRAINT dcs_other_receipts_type_check
CHECK (
    transaction_type IN (
        'staff_loan_collection',
        'staff_loan_interest',
        'staff_cbu_collection',
        'staff_cashbond_collection',
        'staff_sbf_utility_collection',
        'mpl_contribution',
        'sss_contribution',
        'ap_payroll',
        'overstated_management_expenses',
        'salary_advance',
        'motorcycle_loan',
        'cash_advance',
        'special_advance',
        'bad_debt_collection',
        'employers_contribution_sss_ph_hdmf',
        'witheld_tax',
        'office_rental_deposit',
        'pag_ibig_loan_collection',
        'sss_loan_collection'
    )
);

CREATE OR REPLACE FUNCTION public.fn_get_dcs_daily_cash_movement(
    _branch_id text,
    _selected_date date
)
RETURNS TABLE (
    receipts numeric,
    payments numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $function$

    WITH summary_data AS (
        SELECT *
        FROM public.fn_get_dcs_summary(
            _branch_id,
            NULL::text,
            _selected_date
        )
    ),

    dcs_totals AS (
        SELECT
            COALESCE(SUM(d.mcbu_actual), 0) AS mcbu_actual,

            COALESCE(SUM(d.csf_collection), 0) AS csf_collection,

            COALESCE(SUM(d.regular_loan_actual), 0)
                AS regular_loan_actual,

            COALESCE(SUM(d.other_loan_actual), 0)
                AS other_loan_actual,

            COALESCE(
                SUM(
                    COALESCE(
                        (d.data->>'weekly12Actual')::numeric,
                        0
                    )
                ),
                0
            ) AS weekly12_actual,

            COALESCE(SUM(d.mcbu_return_amount), 0)
                AS mcbu_return_amount,

            COALESCE(SUM(d.csf_return_amount), 0)
                AS csf_return_amount,

            COALESCE(
                SUM(
                    COALESCE(
                        (d.data->>'mcbuWithdrawal')::numeric,
                        (d.data->>'mcbu_withdrawal')::numeric,
                        0
                    )
                ),
                0
            ) AS mcbu_withdrawal,

            COALESCE(
                SUM(
                    COALESCE(
                        (to_jsonb(d)->>'csf_withdrawal')::numeric,
                        (d.data->>'csfWithdrawal')::numeric,
                        (d.data->>'csf_withdrawal')::numeric,
                        0
                    )
                ),
                0
            ) AS csf_withdrawal,

            COALESCE(
                SUM(
                    COALESCE(
                        (d.data->>'admissionNo')::numeric,
                        (d.data->>'admission_no')::numeric,
                        0
                    )
                ),
                0
            ) AS admission_count

        FROM public.fn_get_daily_collection_sheet_v2(
            _branch_id,
            NULL::text,
            _selected_date
        ) d
    ),

    other_receipts AS (
        SELECT
            ROUND(
                COALESCE(SUM(t.amount), 0),
                2
            ) AS total
        FROM public.dcs_other_receipts_transactions t
        WHERE t.branch_id = _branch_id
        AND t.transaction_date = _selected_date
        AND t.amount > 0
        AND t.transaction_type IN (
            'bad_debt_collection',
            'staff_loan_collection',
            'staff_loan_interest',
            'staff_cbu_collection',
            'staff_cashbond_collection',
            'staff_sbf_utility_collection',
            'mpl_contribution',
            'sss_contribution',
            'ap_payroll',
            'overstated_management_expenses',
            'salary_advance',
            'motorcycle_loan',
            'cash_advance',
            'special_advance',
            'employers_contribution_sss_ph_hdmf',
            'witheld_tax',
            'office_rental_deposit',
            'pag_ibig_loan_collection',
            'sss_loan_collection'
        )
    ),

        -- Other Payments are already included in the DCS Summary.
        -- Only retain Salary Advance code 012 separately.
        -- This prevents duplicate voucher amounts.

        other_payment_vouchers AS (
            SELECT
                ROUND(
                    COALESCE(SUM(dti.amount), 0),
                    2
                ) AS total

            FROM public.dcs_transaction_items dti

            INNER JOIN public.dcs_transactions dt
                ON dt.id = dti.transaction_id

            WHERE dt.branch_id = _branch_id
                AND dt.transaction_date::date = _selected_date
                AND dti.amount > 0
                AND LOWER(TRIM(dti.category)) = 'other payments'
                AND TRIM(dti.code) ~ '^012([^0-9]|$)'
        ),

        fund_transfer_payments AS (
            SELECT
                ROUND(
                    COALESCE(SUM(dti.amount), 0),
                    2
                ) AS total

            FROM public.dcs_transaction_items dti

            INNER JOIN public.dcs_transactions dt
                ON dt.id = dti.transaction_id

            WHERE dt.branch_id = _branch_id
                AND dt.transaction_date::date = _selected_date
                AND dti.amount > 0
                AND LOWER(TRIM(dti.category)) = 'other payments'
                AND TRIM(dti.code) ~ '^036([^0-9]|$)'
        ),

        other_income AS (
        SELECT
            ROUND(
                COALESCE(
                    SUM(t.amount) FILTER (
                        WHERE t.transaction_type IN (
                            'penalty',
                            'excess_remittance',
                            'passbook',
                            'bank_withdrawal'
                        )
                    ),
                    0
                ),
                2
            ) AS additional_receipts,

            ROUND(
                COALESCE(
                    SUM(t.amount) FILTER (
                        WHERE t.transaction_type = 'bank_deposit'
                    ),
                    0
                ),
                2
            ) AS additional_payments

        FROM public.dcs_other_income_transactions t

        WHERE t.branch_id = _branch_id

          AND t.transaction_date = _selected_date

          AND t.amount > 0
    )

    SELECT

        -- Corrected daily receipts aligned with Cashbook.
        -- Preserve Fund Transfer In from fn_get_dcs_summary.
        -- Incoming transfers may originate from another branch
        -- and must not be recalculated using local vouchers only.
        ROUND(
            COALESCE(s.total_receipts, 0)

            + (d.mcbu_actual - COALESCE(s.rcpt_mcbu, 0))
            + (d.csf_collection - COALESCE(s.rcpt_csf, 0))
            + (d.regular_loan_actual - COALESCE(s.rcpt_regular_loan, 0))
            + (d.other_loan_actual + d.weekly12_actual - COALESCE(s.rcpt_other_loan, 0))

            -- Replace summary passbook with admission-based income
            + (
                (
                    d.admission_count * (
                        SELECT ts."otherPassbookFee"
                        FROM public."transactionSettings" ts
                    )
                )
                - COALESCE(s.rcpt_other_income_passbook, 0)
            )

            -- Replace summary picture with loan-release-based income
            + (
                (
                    COALESCE(s.pay_loan_release_no, 0) * (
                        SELECT ts."otherPictureFee"
                        FROM public."transactionSettings" ts
                    )
                )
                - COALESCE(s.rcpt_other_receipts_picture, 0)
            )

            + o.total
            + oi.additional_receipts,

            2
        ) AS receipts,

        -- Corrected daily payments aligned with Cashbook
        ROUND(
            COALESCE(s.total_payments, 0)

            -- Preserve separate MCBU and CSF returns
            + (
                d.mcbu_return_amount
                - COALESCE(s.pay_mcbu_return, 0)
            )
            + (
                d.csf_return_amount
                - COALESCE(s.pay_csf_return, 0)
            )

            -- Replace summary MCBU withdrawal with DCS withdrawal
            + (
                d.mcbu_withdrawal
                - COALESCE(s.pay_mcbu_withdrawal, 0)
            )

            -- Replace summary CSF withdrawal with DCS withdrawal
            + (
                d.csf_withdrawal
                - COALESCE(s.pay_csf_withdrawal, 0)
            )

            -- Replace summary fund transfer with Cashbook fund transfer
            - COALESCE(s.pay_fund_transfer_out, 0)
            + ftp.total

            + oi.additional_payments
            + op.total,

            2
        ) AS payments
    FROM summary_data s
    CROSS JOIN dcs_totals d
    CROSS JOIN other_receipts o
    CROSS JOIN other_income oi
    CROSS JOIN other_payment_vouchers op
    CROSS JOIN fund_transfer_payments ftp;

$function$;

COMMIT;