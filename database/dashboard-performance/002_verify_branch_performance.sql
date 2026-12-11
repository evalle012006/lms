-- Run in psql BEFORE trusting the new native query. Compares the new per-branch rows with the old '_total' result
-- for the same branch (what get_dashboard_totals_v2 returned per branch). Pick any branch id and date.
-- Every column in the output should be identical (diff = 0). Test once with date = today and once with a past date,
-- because the two dates take different branches of the CASE.

-- Edit the three values below. "today" is the dashboard's currentDate; "the_date" is the date being viewed.
-- (No trailing comments on \set lines: psql would treat them as part of the value.)
\set branch '''<BRANCH_ID>'''
\set the_date '''2026-12-11'''
\set today '''2026-12-11'''

with new_q as (
    select
        l._id,
        case when :today::date = :the_date::date then l."activeClients"    else c."activeClients"    end "activeClients",
        case when :today::date = :the_date::date then l."totalLoanBalance" else c."totalLoanBalance" end "totalLoanBalance",
        c."loanCollectionDaily", c."currentReleasePerson_New", c."currentReleasePerson_Rel",
        c."currentReleaseAmount", c."pastDueAmount"
    from fn_get_loan_with_filter_v2('all','branch', :today::date, :the_date::date, null, null, :branch, null, null, null) l
    left join fn_get_cash_collection_with_filter_v3('all','branch', :today::date, :the_date::date, null, null, :branch, null, null, null) c on c._id = l._id
), old_q as (
    select
        case when :today::date = :the_date::date then l."activeClients"    else c."activeClients"    end "activeClients",
        case when :today::date = :the_date::date then l."totalLoanBalance" else c."totalLoanBalance" end "totalLoanBalance",
        c."loanCollectionDaily", c."currentReleasePerson_New", c."currentReleasePerson_Rel",
        c."currentReleaseAmount", c."pastDueAmount"
    from fn_get_loan_with_filter_v2('all','_total', :today::date, :the_date::date, null, null, :branch, null, null, null) l
    left join fn_get_cash_collection_with_filter_v3('all','_total', :today::date, :the_date::date, null, null, :branch, null, null, null) c on c._id = l._id
)
select n."activeClients"    - o."activeClients"    as d_active,
       n."totalLoanBalance" - o."totalLoanBalance" as d_balance,
       n."loanCollectionDaily" - o."loanCollectionDaily" as d_collection,
       n."currentReleaseAmount" - o."currentReleaseAmount" as d_release_amt,
       n."pastDueAmount"    - o."pastDueAmount"    as d_pastdue
from new_q n cross join old_q o;
