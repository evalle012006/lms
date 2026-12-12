//src/pages/api/v2/dcs/branches-summary.js
// All-branches DCS view: one request returns each branch's TOTALS only.
// Replaces ~300 sequential browser calls that each returned every group row (13k rows / 13 MB for 297 branches).
// Totals are computed with the same parseRow / calculateTotals the page uses, so the numbers are unchanged.
// Access (same rules as /api/v2/dcs): admin and finance see any branch, AM / RM / OD only branches in their own
// area / region / division (others are dropped), everyone else is refused.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { apiHandler } from '@/services/api-handler';
import { isDcsSupervisor, isDcsFinance, isBranchInDcsScope } from '@/lib/dcs-access';
import { runNamedQuery, mapWithLimit } from '@/lib/dcs-server-queries';
import { parseRow, calculateTotals } from '@/lib/dcs-totals';

const graph = new GraphProvider();

const USER_TYPE = createGraphType(
    'users',
    `
        _id
        areaId
        regionId
        divisionId
        designatedBranchId
        role
    `
)('users');

const BRANCH_TYPE = createGraphType(
    'branches',
    `
        _id
        areaId
        regionId
        divisionId
    `
)('branches');

const MAX_BRANCHES = 1000;
const BRANCH_CONCURRENCY = 8;

const isValidDate = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const date = new Date(`${value}T00:00:00Z`);

    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export default apiHandler({
    post: getBranchTotals,
});

async function getBranchTotals(req, res) {
    try {
        const selectedDate = req.body?.selected_date;
        const requested = req.body?.branch_ids;

        if (
            !isValidDate(selectedDate) ||
            !Array.isArray(requested) ||
            requested.length === 0 ||
            requested.length > MAX_BRANCHES ||
            !requested.every((id) => typeof id === 'string' && id.trim().length > 0)
        ) {
            return res.status(400).json({ success: false, message: 'Invalid DCS request parameters.' });
        }

        const userId = req.auth?.sub;

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized.' });
        }

        const userResult = await graph.query(
            queryQl(USER_TYPE, { where: { _id: { _eq: userId } }, limit: 1 })
        );

        const currentUser = userResult.data?.users?.[0];

        if (!currentUser) {
            return res.status(403).json({ success: false, message: 'User account not found.' });
        }

        const roleRep = Number(currentUser.role?.rep);
        const isAdmin = roleRep === 1 || isDcsFinance(currentUser);
        const isSupervisor = !isAdmin && isDcsSupervisor(currentUser);

        if (!isAdmin && !isSupervisor) {
            return res.status(403).json({
                success: false,
                message: 'You do not have permission to view the all-branches DCS.',
            });
        }

        let branchIds = [...new Set(requested)];

        if (isSupervisor) {
            const branchResult = await graph.query(
                queryQl(BRANCH_TYPE, { where: { _id: { _in: branchIds } } })
            );

            const allowed = new Set(
                (branchResult.data?.branches || [])
                    .filter((branch) => isBranchInDcsScope(currentUser, branch))
                    .map((branch) => String(branch._id))
            );

            branchIds = branchIds.filter((id) => allowed.has(String(id)));
        }

        const results = await mapWithLimit(branchIds, BRANCH_CONCURRENCY, async (branchId) => {
            try {
                const { data } = await runNamedQuery('get_daily_collection_sheet_v2', branchId, selectedDate);

                if (!data.length) {
                    return null;
                }

                return { branchId, totals: calculateTotals(data.map(parseRow)) };
            } catch (error) {
                // Same as the old page: one failing branch is skipped, not fatal.
                console.error(`DCS branch totals failed for ${branchId}:`, error?.message || error);
                return null;
            }
        });

        return res.status(200).json({ success: true, branches: results.filter(Boolean) });
    } catch (error) {
        console.error('DCS branches summary API error:', error);

        return res.status(500).json({ success: false, message: 'Failed to load branch totals.' });
    }
}
