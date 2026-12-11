-- Hasura NATIVE QUERY: get_dashboard_branch_performance
-- Used by GET /api/v2/dashboard?type=performance&view=branches (src/pages/api/v2/dashboard/index.js)
--
-- Replaces one get_dashboard_totals_v2 call PER BRANCH (~300 calls, ~20s) with ONE query that groups by branch.
-- It is the same join the Cash Collection page already uses with filter = 'branch'
-- (get_cash_collections_page_data): fn_get_loan_with_filter_v2 (live loans) + fn_get_cash_collection_with_filter_v3
-- (cash collections), and the same rule as get_dashboard_totals_v2: for today use the live loan figures,
-- for any other date use the cash-collection snapshot.
--
-- HOW TO ADD (Hasura console -> Data -> Native Queries -> Add):
--   Root field name : get_dashboard_branch_performance
--   Returns         : dashboard_data        (existing logical model, single jsonb column "data")
--   Arguments       : currentDate  date
--                     dateAdded    date
--                     loId         text   (nullable)
--                     branchId     text   (nullable)
--                     areaId       text   (nullable)
--                     divisionId   text   (nullable)
--                     regionId     text   (nullable)
--   Permissions     : give it the same role permissions as get_dashboard_totals_v2.
-- Until it exists the API logs a warning and falls back to the old per-branch loop, so deploying the code first is safe.

select to_jsonb(o.*) as "data"
from (
    select
        l._id,
        l.code,
        case when {{currentDate}} = {{dateAdded}} then l."activeClients"    else c."activeClients"    end "activeClients",
        case when {{currentDate}} = {{dateAdded}} then l."totalLoanBalance" else c."totalLoanBalance" end "totalLoanBalance",
        c."loanCollectionDaily",
        c."currentReleasePerson_New",
        c."currentReleasePerson_Rel",
        c."currentReleaseAmount",
        c."pastDueAmount"
    from fn_get_loan_with_filter_v2('all', 'branch', {{currentDate}}, {{dateAdded}}, {{loId}}, null, {{branchId}}, {{areaId}}, {{divisionId}}, {{regionId}}) l
    left join fn_get_cash_collection_with_filter_v3('all', 'branch', {{currentDate}}, {{dateAdded}}, {{loId}}, null, {{branchId}}, {{areaId}}, {{divisionId}}, {{regionId}}) c
        on c._id = l._id
) o
