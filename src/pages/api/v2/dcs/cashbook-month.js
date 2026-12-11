//src/pages/api/v2/dcs/cashbook-month.js
// One request for everything the Cashbook month loop used to fetch with ~4 browser calls per day:
// daily summary, loan releases, DCS sheet rows and the effective Beginning Balance.
// Access is checked once (same rules as /api/v2/dcs and /api/v2/dcs/beginning-balance, view only),
// then the per-day queries run here with a small concurrency cap.
// Each piece is returned in the same shape its single-purpose endpoint returns, so the page maps it unchanged.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { apiHandler } from '@/services/api-handler';
import { isDcsSupervisor, isDcsFinance, isBranchInDcsScope } from '@/lib/dcs-access';
import { calculateEffectiveBeginningBalance } from '@/lib/dcs-beginning-balance-server';
import { runNamedQuery, mapWithLimit } from '@/lib/dcs-server-queries';
import { gql } from 'apollo-boost';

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

const MAX_DATES = 31;
const DAY_CONCURRENCY = 3;

const isValidDate = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const date = new Date(`${value}T00:00:00Z`);

    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export default apiHandler({
    get: getData,
});

const runLoanReleases = async (branchId, selectedDate) => {
    const response = await graph.apollo.query({
        query: gql`
            query GetCashbookLoanReleases($branch_id: String!, $selected_date: String!) {
                get_cashbook_loan_releases(args: { branch_id: $branch_id, selected_date: $selected_date }) {
                    regular_loan_release_persons
                    regular_loan_release_principal
                    other_loan_release_persons
                    other_loan_release_principal
                }
            }
        `,
        variables: { branch_id: branchId, selected_date: selectedDate },
        fetchPolicy: 'no-cache',
    });

    if (response.errors?.length) {
        console.error('DCS month loan-release GraphQL errors:', response.errors);
        throw new Error('Failed to retrieve Cashbook loan releases.');
    }

    return { data: response.data?.get_cashbook_loan_releases || [] };
};

const runBeginningBalance = async (branchId, selectedDate) => {
    const result = await calculateEffectiveBeginningBalance(branchId, selectedDate);

    if (result.source === 'carry_forward_limit') {
        return {
            success: false,
            code: 'DCS_CARRY_FORWARD_LIMIT',
            message:
                'Beginning Balance cannot be calculated because the last verified balance exceeds 366 calendar days. A more recent verified manual Beginning Balance is required.',
            ...result,
        };
    }

    return { success: true, ...result };
};

// A piece that fails is reported on its own; the page treats it exactly like the old failed single call.
const settle = async (fn) => {
    try {
        return { ok: true, response: await fn() };
    } catch (error) {
        return { ok: false, message: error?.message || 'Request failed.' };
    }
};

async function getData(req, res) {
    try {
        const branchId = typeof req.query.branch_id === 'string' ? req.query.branch_id.trim() : '';
        const datesParam = typeof req.query.dates === 'string' ? req.query.dates : '';
        const dates = [...new Set(datesParam.split(',').map((d) => d.trim()).filter(Boolean))];

        if (!branchId || dates.length === 0 || dates.length > MAX_DATES || !dates.every(isValidDate)) {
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
        const isBranchManager = roleRep === 3;

        if (isSupervisor) {
            const branchResult = await graph.query(
                queryQl(BRANCH_TYPE, { where: { _id: { _eq: branchId } }, limit: 1 })
            );

            const branch = branchResult.data?.branches?.[0];

            if (!branch || !isBranchInDcsScope(currentUser, branch)) {
                return res.status(403).json({
                    success: false,
                    message:
                        'You can only view DCS data from branches within your assigned area, region or division.',
                });
            }
        } else if (isBranchManager) {
            if (!currentUser.designatedBranchId || String(currentUser.designatedBranchId) !== branchId) {
                return res.status(403).json({
                    success: false,
                    message: 'You can only view DCS data from your designated branch.',
                });
            }
        } else if (!isAdmin) {
            // Loan officers may only view their own DCS rows; this branch-wide month is not for them.
            return res.status(403).json({
                success: false,
                message: 'You do not have permission to view DCS data.',
            });
        }

        const entries = await mapWithLimit(dates, DAY_CONCURRENCY, async (date) => {
            const [summary, loanReleases, sheet, beginningBalance] = await Promise.all([
                settle(() => runNamedQuery('get_daily_collection_summary', branchId, date)),
                settle(() => runLoanReleases(branchId, date)),
                settle(() => runNamedQuery('get_daily_collection_sheet_v2', branchId, date)),
                settle(() => runBeginningBalance(branchId, date)),
            ]);

            return [date, { summary, loanReleases, sheet, beginningBalance }];
        });

        return res.status(200).json({ success: true, days: Object.fromEntries(entries) });
    } catch (error) {
        console.error('DCS cashbook month API error:', error);

        return res.status(500).json({ success: false, message: 'Failed to load DCS cashbook month.' });
    }
}
