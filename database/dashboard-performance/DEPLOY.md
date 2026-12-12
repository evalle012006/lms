# Dashboard performance release: deploy guide

Scope: dashboard API/frontend optimisation. **No table or column changes.** One new Hasura native query (optional but needed for the big win).
Donie commits, pushes and deploys manually. Nothing here is committed.

## What ships

| File | Change |
|---|---|
| `src/components/dashboard/DashboardPage.js` | no more `//dashboard` (308 redirect on every call); 5 dropdown calls become 1 (`dashboard/filters`); status and payment chart fire once |
| `src/pages/api/v2/dashboard/filters.js` | NEW: all 5 filter lists in one Hasura request, slim loan-officer payload |
| `src/pages/api/v2/dashboard/status.js` | independent lookups run in parallel |
| `src/pages/api/v2/dashboard/index.js` | (a) bug fix: `get_data` returned an object, consumers read `[0]`; (b) branch performance via ONE query, falls back to the old loop if the native query is missing |
| `src/pages/api/v2/dashboard/payment-collection-chart.js` | date range split into up to 6 parallel chunks; query errors are now returned instead of an empty chart |
| `database/dashboard-performance/001_...native_query.sql` | Hasura native query SQL |
| `database/dashboard-performance/002_verify_...sql` | psql comparison old vs new |

Heads-up for the business: the bug fix means the **summary cards and branch performance table will show real numbers** where they were empty/zero before.

## 0. Before you start

- [ ] Note a baseline: record a HAR of the dashboard on staging (today it is ~22 requests, ~43 s in dev).
- [ ] Pick a staging branch id and one past date for step 2.
- [ ] Find the DB name: `docker exec apps-postgres-1 psql -U postgres -l`

## 1. Staging: database check (before trusting the new query)

```bash
# edit <BRANCH_ID> and the dates at the top of the file first
docker exec -i apps-postgres-1 psql -U postgres -d <db> -v ON_ERROR_STOP=1 \
  < database/dashboard-performance/002_verify_branch_performance.sql
```

Expect one row, every `d_*` column = 0. Run it twice:
1. `the_date` = `today` (live-loan branch of the CASE)
2. `the_date` = a past working day (cash-collection branch)

If any diff is not 0, **stop** and send me the output; do not add the native query.

## 2. Staging: add the Hasura native query

Hasura console, same place `get_dashboard_totals_v2` lives (Data, Native Queries, Add).

| Field | Value |
|---|---|
| Root field name | `get_dashboard_branch_performance` |
| Returns | `dashboard_data` (existing logical model) |
| SQL | body of `001_get_dashboard_branch_performance_native_query.sql` (from `select to_jsonb(o.*)...` down; leave the header comments out) |
| Arguments | `currentDate` date, `dateAdded` date, `loId` text (nullable), `branchId` text (nullable), `areaId` text (nullable), `divisionId` text (nullable), `regionId` text (nullable) |

Then:
- [ ] Copy the permissions from `get_dashboard_totals_v2` (same roles).
- [ ] Reload metadata.
- [ ] Console API explorer smoke test:

```graphql
query {
  get_dashboard_branch_performance(args: {currentDate: "2026-12-11", dateAdded: "2026-12-11"}) { data }
}
```
Expect one row per branch with `activeClients`, `totalLoanBalance`, etc.

Arg names must match exactly (the API sends them in camelCase). A mismatch shows up as the fallback warning in step 4.

## 3. Staging: deploy the app

Deploy to the staging containers as usual. The code is safe in either order (Hasura first or app first): without the native query the API logs a warning and uses the old loop.

## 4. Staging: verify

Record a new HAR (or use the Network tab, hard reload on `/`):

| Check | Expected |
|---|---|
| Requests to `/api/v2/...` | about 7, **no 308s**, no `//` in any URL |
| `dashboard/filters` | 1 call, response well under 1 MB (was 1 MB for loan officers alone) |
| `dashboard/status` | 1 call |
| `payment-collection-chart` | 1 call |
| `dashboard?type=performance&view=branches` | seconds, not ~20 s; rows have **non-zero** values for branches with activity |
| Summary cards | populated |
| App log | **no** `get_dashboard_branch_performance unavailable` warning (if present, the native query is missing/misnamed and you are on the slow path) |

Spot-check numbers: pick 2 branches and compare the table row against the same branch selected in the filter (summary cards for that branch). They should agree.

Role tests (scoping must be unchanged):
- [ ] Admin/root sees all branches.
- [ ] Branch manager sees only their branch in the dropdowns and the table.
- [ ] Area manager / regional / division head see only their scope.
- [ ] Loan officer (rep 4): dropdown shows only themselves; performance table limited to their branch.

Chart tests: Day, Week, Month, Year, Custom range. Bars/dates in order, totals match what you saw before the change for the same week (compare with a screenshot from prod). Year will still be slow (see "Known limits").

Filter interaction: change Division, Region, Area, Branch, LO, date, time filter. Each change should trigger one request per widget, not duplicates.

## 5. Production

1. DB backup is not required (no schema change); the native query is metadata only.
2. Hasura: add the native query exactly as in step 2, reload metadata.
3. Deploy the app to all containers (10 app containers behind nginx).
4. Run the step 4 checks on prod. Watch app logs for 10 minutes:
   ```bash
   docker logs --since 10m <app-container> 2>&1 | grep -i "dashboard"
   ```
5. Watch DB load for the first hour (the chart now runs up to 6 chunks at once per request, so peak DB concurrency per chart load is higher, total work is the same).

## 6. Rollback

- App: redeploy the previous build. (Old build ignores `dashboard/filters` and the native query.)
- Native query: can stay. If you remove it, the new build just falls back to the old loop.
- No data was changed anywhere, nothing to restore.
- If only the chart parallelism worries you (DB load), set `MAX_PARALLEL_CHUNKS` to `1` in `payment-collection-chart.js` and redeploy: behaviour returns to a single serial query.

## 7. Known limits and follow-ups

- Chart year view is still slow: the database function runs one query per day (365). Parallel chunks make it about 6x faster, not fast. Real fix = set-based rewrite of `fn_get_cash_collection_with_filter_v3` (needs its body).
- Status endpoint still reads all bank/cash history up to the date and reduces in JS; will slow as data grows. Candidate for a SQL function with `distinct on`.
- Notifications (`notifications/list`) and duplicate alerts each send ~50 KB on page load; could load counts only and fetch the list when the modal opens.
- `register.js:124` has a `'/api/users'` call with the same extra-slash style; not part of the dashboard, left alone.
