//src/pages/api/v2/transactions/dcs/index.js
import { apiHandler } from "@/services/api-handler";
import { GraphProvider } from "@/lib/graph/graph.provider";
import { createGraphType, queryQl } from "@/lib/graph/graph.util";

const graph = new GraphProvider();

const USER_TYPE = createGraphType(
    "users",
    `
        _id
        areaId
        designatedBranchId
        role
    `
)("users");

const BRANCH_TYPE = createGraphType(
    "branches",
    `
        _id
        areaId
    `
)("branches");

const TRANSACTION_TYPE = createGraphType(
    "dcs_transactions",
    `
        id
        branch_id
        created_by
        paid_to
        address
        transaction_date
        voucher_no
        total_amount
        total_amount_words
        cashier_in_charge
        supervisor
        received_by
        created_at
        updated_at

        dcs_transaction_items {
            id
            transaction_id
            category
            code
            account_title
            description
            amount
            created_at
            updated_at
        }
    `
)("dcs_transactions");

export default apiHandler({
    get: getTransactions,
});

async function getTransactions(req, res) {
    const userId = req?.auth?.sub;
    const { branch_id, month } = req.query;

    if (!userId) {
        return res.status(401).json({
            error: true,
            message: "Unauthorized.",
        });
    }

    if (!branch_id) {
        return res.status(400).json({
            error: true,
            message: "branch_id is required.",
        });
    }

    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) {
        return res.status(400).json({
            error: true,
            message: "Invalid month format. Use YYYY-MM.",
        });
    }

    try {

        const userResult = await graph.query(
            queryQl(USER_TYPE, {
                where: {
                    _id: { _eq: userId },
                },
                limit: 1,
            })
        );

        const currentUser = userResult.data?.users?.[0];

        if (!currentUser) {
            return res.status(403).json({
                error: true,
                message: "User account not found.",
            });
        }

        const roleRep = Number(currentUser.role?.rep);
        const isAdmin = roleRep === 1;
        const isAreaManager =
            roleRep === 2 &&
            String(currentUser.role?.shortCode || "")
                .trim()
                .toLowerCase() === "area_admin";

        const isBranchManager = roleRep === 3;
        const isLoanOfficer = roleRep === 4;

        if (isAreaManager) {
            const branchResult = await graph.query(
                queryQl(BRANCH_TYPE, {
                    where: {
                        _id: { _eq: branch_id },
                    },
                    limit: 1,
                })
            );

            const branch = branchResult.data?.branches?.[0];

            if (
                !branch ||
                !currentUser.areaId ||
                !branch.areaId ||
                String(currentUser.areaId) !==
                    String(branch.areaId)
            ) {
                return res.status(403).json({
                    error: true,
                    message:
                        "You can only view transactions from branches assigned to your area.",
                });
            }
        } else if (isBranchManager || isLoanOfficer) {
            if (
                !currentUser.designatedBranchId ||
                String(currentUser.designatedBranchId) !==
                    String(branch_id)
            ) {
                return res.status(403).json({
                    error: true,
                    message:
                        "You can only view transactions from your designated branch.",
                });
            }
        } else if (!isAdmin) {
            return res.status(403).json({
                error: true,
                message:
                    "You do not have permission to view DCS transactions.",
            });
        }

        const where = {
            branch_id: { _eq: branch_id },
        };

        if (month) {
            const [year, monthNumber] = String(month).split("-").map(Number);
            const startDate = `${month}-01`;
            const nextMonth = new Date(Date.UTC(year, monthNumber, 1))
                .toISOString()
                .slice(0, 10);
            where.transaction_date = {
                _gte: startDate,
                _lt: nextMonth,
            };
        }

        const result = await graph.query(
            queryQl(TRANSACTION_TYPE, {
                where,
                order_by: [
                    { transaction_date: "desc" },
                    { created_at: "desc" },
                ],
            })
        );

        return res.status(200).json({
            success: true,
            transactions: result.data?.dcs_transactions || [],
        });
    } catch (error) {
        console.error("Get DCS transactions error:", error);

        return res.status(500).json({
            error: true,
            message: error.message || "Failed to load transactions.",
        });
    }
}
