import { findUserById } from "@/lib/graph.functions";
import { GraphProvider } from "@/lib/graph/graph.provider";
import { createGraphType, queryQl } from "@/lib/graph/graph.util";
import { apiHandler } from "@/services/api-handler";

const graph = new GraphProvider();
const FUND_TRANSFER_TYPE = createGraphType(
  "fund_transfer",
  `
    _id
    transactionCode
    giverBranchId
    receiverBranchId
    amount
    description
    status
    insertedDate
    deletedDate
    giverBranch { code name }
    receiverBranch { code name }
  `
)("results");

const BRANCH_TYPE = createGraphType("branches", "_id areaId")("branches");

export default apiHandler({ get: getApprovedFundTransfers });

async function getApprovedFundTransfers(req, res) {
  try {
    const userId = req?.auth?.sub;
    const branchId = String(req.query.branch_id || "");
    const month = String(req.query.month || "");

    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized." });
    }
    if (!branchId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json({
        success: false,
        message: "A branch_id and valid YYYY-MM month are required.",
      });
    }

    const user = await findUserById(userId);
    if (!user) {
      return res.status(403).json({ success: false, message: "User account not found." });
    }

    const roleRep = Number(user.role?.rep);
    const shortCode = String(user.role?.shortCode || "").toLowerCase();
    const canViewAll = roleRep === 1 || user.root === true || shortCode === "finance";
    const isAreaAdmin = roleRep === 2 && shortCode === "area_admin";
    const isBranchUser = roleRep === 3 || roleRep === 4;

    if (!canViewAll && isAreaAdmin) {
      const branchResult = await graph.query(
        queryQl(BRANCH_TYPE, {
          where: { _id: { _eq: branchId } },
          limit: 1,
        })
      );
      const branch = branchResult.data?.branches?.[0];
      if (!branch || !user.areaId || String(user.areaId) !== String(branch.areaId)) {
        return res.status(403).json({
          success: false,
          message: "You can only view transfers for branches assigned to your area.",
        });
      }
    } else if (!canViewAll && isBranchUser) {
      if (!user.designatedBranchId || String(user.designatedBranchId) !== branchId) {
        return res.status(403).json({
          success: false,
          message: "You can only view transfers for your designated branch.",
        });
      }
    } else if (!canViewAll) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to view fund transfers in the DCS.",
      });
    }

    const [year, monthNumber] = month.split("-").map(Number);
    const startDate = month + "-01";
    const nextMonth = new Date(Date.UTC(year, monthNumber, 1));
    const endDate = nextMonth.toISOString().slice(0, 10);

    const result = await graph.query(
      queryQl(FUND_TRANSFER_TYPE, {
        where: {
          status: { _eq: "approved" },
          deletedDate: { _is_null: true },
          insertedDate: { _gte: startDate, _lt: endDate },
          _or: [
            { giverBranchId: { _eq: branchId } },
            { receiverBranchId: { _eq: branchId } },
          ],
        },
        order_by: [{ insertedDate: "asc" }, { transactionCode: "asc" }],
      })
    );

    return res.status(200).json({
      success: true,
      data: result.data?.results || [],
    });
  } catch (error) {
    console.error("Get approved DCS fund transfers error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load approved fund transfers.",
    });
  }
}
