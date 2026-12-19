// src/lib/api/native-queries.js  (server only)
// THE list of Hasura native queries that may be called by name through a generic route (/api/v2/data/[_name]).
//
// Why a registry: the query name is pasted into the GraphQL text (`query ${name} ($args: ${name}_arguments!)`) and runs
// with the Hasura admin secret, so a name or argument that comes from the request must never be trusted. Only names
// listed here are accepted, and only the argument names listed for them are forwarded (as GraphQL variables, never as text).
//
// ADDING A NATIVE QUERY (PR checklist):
//   1. add it here with its exact argument names (copy them from the Hasura native query definition);
//   2. `scope` maps an argument to the request key the branch-scope guard understands
//      (branchId | areaId | regionId | divisionId | groupId | clientId | loanId | loId) so out-of-scope ids are caught;
//   3. only queries that return a `data` jsonb column can be served by the generic route; others keep their own route.
// A query that is called anywhere with `$args: <name>_arguments!` but is not listed here will be flagged in review.

export const NATIVE_QUERIES = {
    // Branch Cash Collections / Loan Officer Register totals (also denomination)
    get_cash_collections_page_data: {
        args: ['loGroup', 'filter', 'currentDate', 'dateAdded', 'loId', 'groupId', 'branchId', 'areaId', 'divisionId', 'regionId'],
        scope: { loId: 'loId', groupId: 'groupId', branchId: 'branchId', areaId: 'areaId', divisionId: 'divisionId', regionId: 'regionId' },
    },
    // LOR group page
    get_loans_per_group_cashcollection_collection_day_by_type: {
        args: ['curr_date', 'curr_type', 'group_id'],
        scope: { group_id: 'groupId' },
    },
    get_loans_per_group_cashcollection_tomorrow_pending: {
        args: ['curr_date', 'group_id'],
        scope: { group_id: 'groupId' },
    },
};

// Queries that have their own route (own role + scope rules) and are intentionally NOT served by the generic one.
// Listed so a reviewer can see every known native query in one place.
export const NATIVE_QUERIES_WITH_OWN_ROUTE = [
    'get_daily_collection_sheet_v2', 'get_daily_collection_summary', 'get_cashbook_loan_releases', // /api/v2/dcs
    'get_pre_save_collection_data',                                                              // cash-collections/pre-save-collections
    'get_dcs_performance_report', 'get_payment_collection_chart',                                // dashboard
    'get_dashboard_totals_v2', 'get_dashboard_branch_performance',                               // dashboard
    'get_cash_collection_summary', 'get_cash_collection_summary_migration',                      // cash-collection-summary
    'get_transfer_client_list_history_lo_to_lo',                                                 // transfer-client/list-history-lo-lo
    'get_loan_data_for_pending_loans_page',                                                      // loans/list + loanApprovalGates
    'get_last_pn_number_by_branch',                                                              // loans/get-last-pn-number-by-branch
    'get_all_loans_per_division', 'get_all_loans_per_division_current_date', 'get_all_loans_per_branch_a', // cash-collections/get-all-loans-*
];

const MAX_ARG_LENGTH = 200;

/**
 * Validates `name` + the request arguments against the registry.
 * Returns { entry, args } or { error }.  Argument values are plain strings (or absent); nothing else is forwarded.
 */
export function resolveNativeQuery(name, rawArgs = {}) {
    if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(NATIVE_QUERIES, name)) {
        return { error: 'Unknown data source.', status: 404 };
    }
    const entry = NATIVE_QUERIES[name];
    const args = {};
    for (const [key, value] of Object.entries(rawArgs)) {
        if (!entry.args.includes(key)) return { error: `Unknown argument: ${key}`, status: 400 };
        if (typeof value !== 'string' || value.length > MAX_ARG_LENGTH) return { error: `Invalid value for ${key}`, status: 400 };
        args[key] = value;
    }
    return { name, entry, args };
}

/** The request keys the branch-scope guard should look at, taken from the validated args. */
export function scopeQueryFor(entry, args) {
    const out = {};
    for (const [arg, key] of Object.entries(entry.scope || {})) {
        if (args[arg] != null) out[key] = args[arg];
    }
    return out;
}
