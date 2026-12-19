// src/lib/api/access-scope.js  (server only)
// One place that answers "may THIS user touch data of THAT branch / group / client / loan / LO?".
// Used by apiHandler (request-parameter guard) and by the signed-url routes.
//
// Scope comes from resolveLoanBranchScope (the same rule the loan + CI pages use):
//   root / admin / support -> everything
//   rep 3 / 4              -> their designated branch
//   area_admin / regional_manager / deputy_director -> every branch of their area / region / division
//   anything unresolvable  -> nothing (fails closed)
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { resolveLoanBranchScope } from '@/lib/api/resolveLoanBranchScope';
import { isAdminLevel, getRep } from '@/lib/roles';

const graph = new GraphProvider();
const TTL_MS = 60 * 1000;

const scopeCache = new Map();   // userId -> { scope, exp }
const ownerCache = new Map();   // `${kind}:${id}` -> { branchId, exp }

const OWNER_TYPES = {
    client: createGraphType('client', '_id branchId')('rows'),
    loan:   createGraphType('loans', '_id branchId')('rows'),
    group:  createGraphType('groups', '_id branchId')('rows'),
    lo:     createGraphType('users', '_id designatedBranchId')('rows'),
};

/** { all: true } | { all: false, branchIds: Set, branches: [] } */
export async function getBranchScope(user) {
    if (!user) return { all: false, branchIds: new Set(), branches: [] };
    if (isAdminLevel(user)) return { all: true };

    const hit = scopeCache.get(user._id);
    if (hit && hit.exp > Date.now()) return hit.scope;

    const { branchIds, branches } = await resolveLoanBranchScope(user);
    const scope = branchIds === null
        ? { all: true }
        : { all: false, branchIds: new Set(branchIds), branches: branches ?? [] };
    scopeCache.set(user._id, { scope, exp: Date.now() + TTL_MS });
    if (scopeCache.size > 2000) scopeCache.clear();
    return scope;
}

export const branchInScope = (scope, branchId) =>
    scope.all === true || (typeof branchId === 'string' && scope.branchIds.has(branchId));

/** Map<id, branchId> for ids of one kind ('client' | 'loan' | 'group' | 'lo'). Unknown ids are simply absent. */
export async function branchesOf(kind, ids) {
    const out = new Map();
    const want = [];
    for (const id of new Set(ids)) {
        if (typeof id !== 'string' || !id) continue;
        const hit = ownerCache.get(`${kind}:${id}`);
        if (hit && hit.exp > Date.now()) { if (hit.branchId) out.set(id, hit.branchId); }
        else want.push(id);
    }
    for (let i = 0; i < want.length; i += 200) {
        const batch = want.slice(i, i + 200);
        const rows = await graph
            .query(queryQl(OWNER_TYPES[kind], { where: { _id: { _in: batch } } }))
            .then((r) => r.data?.rows ?? []);
        const found = new Set();
        for (const row of rows) {
            const branchId = kind === 'lo' ? row.designatedBranchId : row.branchId;
            found.add(row._id);
            ownerCache.set(`${kind}:${row._id}`, { branchId: branchId || null, exp: Date.now() + TTL_MS });
            if (branchId) out.set(row._id, branchId);
        }
        for (const id of batch) if (!found.has(id)) ownerCache.set(`${kind}:${id}`, { branchId: null, exp: Date.now() + TTL_MS });
    }
    if (ownerCache.size > 20000) ownerCache.clear();
    return out;
}

// ── request-parameter guard ─────────────────────────────────────────────────────────────────────────────────
const IGNORED = new Set(['', 'all', 'null', 'undefined', 'none']);
const asList = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && !IGNORED.has(x.trim().toLowerCase())).map((x) => x.trim());

const RESOURCE_PARAMS = { clientId: 'client', clientIds: 'client', loanId: 'loan', loanIds: 'loan', groupId: 'group', groupIds: 'group', loId: 'lo', loIds: 'lo' };
const BRANCH_PARAMS = ['branchId', 'branchIds'];
const HIERARCHY_PARAMS = { areaId: 'areaId', regionId: 'regionId', divisionId: 'divisionId' };

/**
 * Looks at the ids the caller put in the query string / JSON body and returns the first one that points outside
 * their scope: { param, value } — or null when everything is in scope (or the user is unscoped).
 * Ids that match no row are left alone (the route itself will return nothing for them).
 */
export async function findScopeViolation(user, req) {
    const scope = await getBranchScope(user);
    if (scope.all) return null;

    const params = { ...(req.query || {}), ...(req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}) };

    for (const key of BRANCH_PARAMS) {
        for (const v of asList(params[key])) {
            if (!branchInScope(scope, v)) return { param: key, value: v };
        }
    }
    for (const [key, field] of Object.entries(HIERARCHY_PARAMS)) {
        for (const v of asList(params[key])) {
            if (!scope.branches.some((b) => b[field] === v)) return { param: key, value: v };
        }
    }
    for (const [key, kind] of Object.entries(RESOURCE_PARAMS)) {
        const ids = asList(params[key]);
        if (!ids.length) continue;
        // a loan officer only ever works on their own groups / clients
        if (kind === 'lo' && getRep(user) === 4) {
            const other = ids.find((id) => id !== user._id);
            if (other) return { param: key, value: other };
            continue;
        }
        const owners = await branchesOf(kind, ids);
        for (const id of ids) {
            if (owners.has(id) && !branchInScope(scope, owners.get(id))) return { param: key, value: id };
        }
    }
    return null;
}
