// Server-side "who is calling" for apiHandler. Reads the user fresh from the DB (short cache) so that
// deactivating a user or changing a role is honoured even though the JWT itself only carries { sub }.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { isAdminLevel, isSystemAdmin, getShortCode } from '@/lib/roles';

const graph = new GraphProvider();
const AUTH_USER_TYPE = createGraphType('users', '_id status role root transactionType designatedBranchId areaId regionId divisionId')('users');

const AUTH_CACHE_MS = 30 * 1000;
const cache = new Map(); // userId -> { user, exp }

export async function loadAuthUser(userId) {
    if (!userId || typeof userId !== 'string') return null;

    const hit = cache.get(userId);
    if (hit && hit.exp > Date.now()) return hit.user;

    const [row] = await graph
        .query(queryQl(AUTH_USER_TYPE, { where: { _id: { _eq: userId } }, limit: 1 }))
        .then((r) => r.data?.users ?? []);

    const user = row && row.status === 'active' ? row : null;
    cache.set(userId, { user, exp: Date.now() + AUTH_CACHE_MS });
    if (cache.size > 2000) cache.clear();
    return user;
}

export function isAllowed(user, access) {
    if (typeof access === 'function') return !!access(user);
    if (access === 'root')  return isSystemAdmin(user);
    if (access === 'admin') return isAdminLevel(user);
    if (Array.isArray(access)) return isAdminLevel(user) || access.includes(getShortCode(user));
    return false; // unknown rule: fail closed
}
