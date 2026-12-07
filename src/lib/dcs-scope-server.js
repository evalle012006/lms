// src/lib/dcs-scope-server.js
// Server-side: is this AM / RM / OD user allowed to see this branch's DCS data? (see lib/dcs-access.js for the rules)
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { isBranchInDcsScope } from '@/lib/dcs-access';

const graph = new GraphProvider();

const SCOPE_USER_TYPE = createGraphType('users', `_id areaId regionId divisionId role`)('users');
const SCOPE_BRANCH_TYPE = createGraphType('branches', `_id areaId regionId divisionId`)('branches');

export async function isBranchInSupervisorScope(userId, branchId) {
    if (!userId || !branchId) return false;

    const [user, branch] = await Promise.all([
        graph.query(queryQl(SCOPE_USER_TYPE, { where: { _id: { _eq: userId } }, limit: 1 })).then((r) => r.data?.users?.[0]),
        graph.query(queryQl(SCOPE_BRANCH_TYPE, { where: { _id: { _eq: branchId } }, limit: 1 })).then((r) => r.data?.branches?.[0]),
    ]);

    return Boolean(user && branch) && isBranchInDcsScope(user, branch);
}
