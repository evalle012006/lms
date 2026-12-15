//src/pages/api/v2/transactions/fund-transfer/list.js
import { FUND_TRANSFER_FIELDS } from "@/lib/graph.fields";
import { findUserById } from "@/lib/graph.functions";
import { GraphProvider } from "@/lib/graph/graph.provider";
import { createGraphType, insertQl, queryQl, updateQl } from "@/lib/graph/graph.util";
import { generateUUID } from "@/lib/utils";
import { apiHandler } from "@/services/api-handler";
import moment from "moment";

export default apiHandler({
    get: getFundTransfers,
});

const graph = new GraphProvider();
const FUND_TRANSFER_TYPE = createGraphType('fund_transfer', `
    ${FUND_TRANSFER_FIELDS}
`)('results');

async function getFundTransfers(req, res) {
    const user = await findUserById(req.auth.sub);
    const { mode, status, dateFrom, dateTo, giverBranchId, receiverBranchId, account, transferType } = req.query;

    // Check if user has access to this page
    if (user.role.rep > 3) {
        return res.status(403).send({
            success: false,
            message: "Access denied. Insufficient permissions."
        });
    }

    const status_condition = { 
        status: { _eq: status ?? 'pending' }, 
        deletedDate: { _is_null: true } 
    };

    let where = { ...status_condition };

    // Apply role-based filtering
    if (user.role.rep === 1 || user.root === true || user.role.shortCode === 'finance') {
        // Show all records for admin/root users
        // No additional filtering needed
    } else if (user.role.rep === 3) {
        // Branch-level users must have a designated branch.
        if (!user.designatedBranchId) {
            return res.status(403).send({
                success: false,
                message: "Access denied. No designated branch assigned."
            });
        }

        where = {
            ...status_condition,
            _or: [
                { giverBranchId: { _eq: user.designatedBranchId } },
                { receiverBranchId: { _eq: user.designatedBranchId } }
            ]
        };
    } else {
        const jurisdiction_conditions = [];
        let scopeCondition = null;

        switch (user.role?.shortCode) {
            case 'area_admin':
                if (user.areaId) {
                    scopeCondition = { areaId: { _eq: user.areaId } };
                }
                break;
            case 'regional_manager':
                if (user.regionId) {
                    scopeCondition = { regionId: { _eq: user.regionId } };
                }
                break;
            case 'deputy_director':
                if (user.divisionId) {
                    scopeCondition = { divisionId: { _eq: user.divisionId } };
                }
                break;
        }

        if (scopeCondition) {
            jurisdiction_conditions.push(
                { giverBranch: scopeCondition },
                { receiverBranch: scopeCondition }
            );
        }

        jurisdiction_conditions.push({ insertedById: { _eq: user._id } });

        where = { ...status_condition, _or: jurisdiction_conditions };
    }

    // Apply mode-specific filtering if provided
    if (mode === 'due_to_main') {
        const modeFilter = {
            receiverBranch: {
                code: { _eq: "B000" }
            }
        };
        
        if (user.role.rep === 1 || user.root === true) {
            where = {
                ...status_condition,
                ...modeFilter
            };
        } else {
            // For non-admin users, combine with existing jurisdiction/creator filters
            where = {
                ...where,
                ...modeFilter
            };
        }
    }

    if (mode === 'branch_to_branch') {
        const modeFilter = {
            receiverBranch: {
                code: { _neq: "B000" }
            },
            transferType: { _neq: 'outpost' }
        };
        
        if (user.role.rep === 1 || user.root === true) {
            where = {
                ...status_condition,
                ...modeFilter
            };
        } else {
            // For non-admin users, combine with existing jurisdiction/creator filters
            where = {
                ...where,
                ...modeFilter
            };
        }
    }

    if (mode === 'padala') {
        const modeFilter = {
            giverBranch: {
                code: { _neq: "B000" }
            }
        };
        
        if (user.role.rep === 1 || user.root === true) {
            where = {
                ...status_condition,
                ...modeFilter
            };
        } else {
            // For non-admin users, combine with existing jurisdiction/creator filters
            where = {
                ...where,
                ...modeFilter
            };
        }
    }

    if (mode === 'outpost') {
        const modeFilter = { transferType: { _eq: 'outpost' } };

        if (user.role.rep === 1 || user.root === true) {
            where = { ...status_condition, ...modeFilter };
        } else {
            where = { ...where, ...modeFilter };
        }
    }

    // Additional request filters.
    // Preserve all existing role and jurisdiction conditions.
    const requestFilters = [];

    if (
        (dateFrom && !moment(dateFrom, "YYYY-MM-DD", true).isValid()) ||
        (dateTo && !moment(dateTo, "YYYY-MM-DD", true).isValid())
    ) {
        return res.status(400).send({
            success: false,
            message: "Invalid date range."
        });
    }

    if (dateFrom && dateTo && dateFrom > dateTo) {
        return res.status(400).send({
            success: false,
            message: "Date From cannot be later than Date To."
        });
    }

    if (dateFrom) {
        requestFilters.push({
            insertedDate: {
                _gte: dateFrom
            }
        });
    }

    if (dateTo) {
        requestFilters.push({
            insertedDate: {
                _lt: moment(dateTo, "YYYY-MM-DD")
                    .add(1, "day")
                    .format("YYYY-MM-DD")
            }
        });
    }

    if (giverBranchId) {
        requestFilters.push({
            giverBranchId: { _eq: giverBranchId }
        });
    }

    if (receiverBranchId) {
        requestFilters.push({
            receiverBranchId: { _eq: receiverBranchId }
        });
    }

    if (account) {
        requestFilters.push({
            account: { _eq: account }
        });
    }

    if (transferType === "branch") {
        requestFilters.push({
            _or: [
                { transferType: { _eq: "branch" } },
                { transferType: { _is_null: true } },
                { transferType: { _eq: "" } }
            ]
        });
    } else if (transferType === "outpost") {
        requestFilters.push({
            transferType: { _eq: "outpost" }
        });
    }

    if (requestFilters.length > 0) {
        where = {
            _and: [
                where,
                ...requestFilters
            ]
        };
    }

    try {
        const results = await graph.query(
            queryQl(FUND_TRANSFER_TYPE, {
                where
            })
        ).then(res => res.data.results ?? []);

        res.send({
            success: true,
            data: results,
        });
    } catch (error) {
        console.error('Error fetching fund transfers:', error);
        res.status(500).send({
            success: false,
            message: "Error fetching fund transfers"
        });
    }
}