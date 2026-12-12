//src/pages/api/v2/dcs/beginning-balance.js
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { apiHandler } from '@/services/api-handler';
import { gql } from 'apollo-boost';
import { isDcsSupervisor, isDcsFinance, canEditDcsBeginningBalanceRole, isBranchInDcsScope } from '@/lib/dcs-access';
import { calculateEffectiveBeginningBalance } from '@/lib/dcs-beginning-balance-server';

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

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isValidDate = (value) => {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
        return false;
    }

    const date = new Date(`${value}T00:00:00Z`);

    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const getSingleValue = (value) => (typeof value === 'string' ? value.trim() : '');

const getCurrentUser = async (req) => {
    const userId = req.auth?.sub;

    if (!userId) {
        return null;
    }

    const response = await graph.query(
        queryQl(USER_TYPE, {
            where: {
                _id: { _eq: userId },
            },
            limit: 1,
        })
    );

    return response.data?.users?.[0] || null;
};

const checkBranchAccess = async (user, branchId, requireEdit = false) => {
    if (!user || !branchId) {
        return false;
    }

    const roleRep = Number(user.role?.rep);
    const isAdmin = roleRep === 1;

    // Editing the Beginning Balance: AM, RM, OD, Admin and Support only. BM and LO can view, never edit.
    if (requireEdit && !canEditDcsBeginningBalanceRole(user)) {
        return false;
    }

    // Finance: view any branch (edit was already refused above)
    if (isAdmin || isDcsFinance(user)) {
        return true;
    }

    if (isDcsSupervisor(user)) {
        const response = await graph.query(
            queryQl(BRANCH_TYPE, {
                where: {
                    _id: { _eq: branchId },
                },
                limit: 1,
            })
        );

        const branch = response.data?.branches?.[0];

        return Boolean(branch) && isBranchInDcsScope(user, branch);
    }

    const isBranchManager = roleRep === 3;
    const isLoanOfficer = roleRep === 4;

    if (isBranchManager || isLoanOfficer) {
        return Boolean(user.designatedBranchId) && String(user.designatedBranchId) === String(branchId);
    }

    return false;
};

export default apiHandler({
    get: getBeginningBalance,
    post: saveBeginningBalance,
});

async function getBeginningBalance(req, res) {
    try {
        const branchId = getSingleValue(req.query.branch_id);
        const selectedDate = getSingleValue(req.query.selected_date);

        if (!branchId || !isValidDate(selectedDate)) {
            return res.status(400).json({
                success: false,
                message: 'Valid branch and date are required.',
            });
        }

        const currentUser = await getCurrentUser(req);

        if (!currentUser) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized.',
            });
        }

        const allowed = await checkBranchAccess(currentUser, branchId);

        if (!allowed) {
            return res.status(403).json({
                success: false,
                message: 'You cannot view this branch balance.',
            });
        }

        const result = await calculateEffectiveBeginningBalance(branchId, selectedDate);

        if (result.source === 'carry_forward_limit') {
            return res.status(200).json({
                success: false,
                code: 'DCS_CARRY_FORWARD_LIMIT',
                message:
                    'Beginning Balance cannot be calculated because the last verified balance exceeds 366 calendar days. A more recent verified manual Beginning Balance is required.',
                ...result,
            });
        }

        return res.status(200).json({
            success: true,
            ...result,
        });
    } catch (error) {
        console.error('Get DCS Beginning Balance error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve beginning balance.',
        });
    }
}

async function saveBeginningBalance(req, res) {
    try {
        const branchId = getSingleValue(req.body?.branch_id);
        const selectedDate = getSingleValue(req.body?.selected_date);
        const rawBalance = req.body?.beginning_balance;

        if (!branchId || !isValidDate(selectedDate)) {
            return res.status(400).json({
                success: false,
                message: 'Valid branch and date are required.',
            });
        }

        if (rawBalance === null || rawBalance === undefined || rawBalance === '' || typeof rawBalance === 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'Beginning Balance is required.',
            });
        }

        const balanceString = String(rawBalance).trim();

        if (!/^\d+(\.\d{1,2})?$/.test(balanceString)) {
            return res.status(400).json({
                success: false,
                message: 'Beginning Balance must have at most two decimal places.',
            });
        }

        const beginningBalance = Number(balanceString);

        if (!Number.isFinite(beginningBalance) || beginningBalance < 0 || beginningBalance > 99999999999999.99) {
            return res.status(400).json({
                success: false,
                message: 'Enter a valid non-negative Beginning Balance.',
            });
        }

        const currentUser = await getCurrentUser(req);

        if (!currentUser) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized.',
            });
        }

        const allowed = await checkBranchAccess(currentUser, branchId, true);

        if (!allowed) {
            return res.status(403).json({
                success: false,
                message: 'You cannot edit this branch balance.',
            });
        }

        const response = await graph.apollo.mutate({
            mutation: gql`
                mutation SaveDcsBeginningBalance(
                    $branchId: String!
                    $selectedDate: date!
                    $beginningBalance: numeric!
                    $updatedBy: String!
                ) {
                    insert_dcs_beginning_balances_one(
                        object: {
                            branch_id: $branchId
                            balance_date: $selectedDate
                            beginning_balance: $beginningBalance
                            updated_by: $updatedBy
                        }
                        on_conflict: {
                            constraint: dcs_beginning_balances_branch_date_unique
                            update_columns: [beginning_balance, updated_by]
                        }
                    ) {
                        id
                        branch_id
                        balance_date
                        beginning_balance
                        updated_by
                        updated_at
                    }
                }
            `,
            variables: {
                branchId,
                selectedDate,
                beginningBalance,
                updatedBy: String(currentUser._id),
            },
        });

        if (response.errors?.length) {
            console.error('Beginning Balance GraphQL mutation errors:', response.errors);

            return res.status(500).json({
                success: false,
                message: 'Failed to save beginning balance.',
            });
        }

        const record = response.data?.insert_dcs_beginning_balances_one;

        if (!record) {
            return res.status(500).json({
                success: false,
                message: 'Beginning Balance was not saved.',
            });
        }

        return res.status(200).json({
            success: true,
            message: 'Beginning Balance saved successfully.',
            beginningBalance: Number(record.beginning_balance),
            record,
        });
    } catch (error) {
        console.error('Save DCS Beginning Balance error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to save beginning balance.',
        });
    }
}
