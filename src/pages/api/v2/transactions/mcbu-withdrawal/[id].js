import { apiHandler } from "@/services/api-handler";
import { logAudit } from "@/lib/audit";
import { GraphProvider } from "@/lib/graph/graph.provider";
import { deleteQl, queryQl, createGraphType } from "@/lib/graph/graph.util";
import { MCBU_WITHDRAWAL_FIELDS } from "@/lib/graph.fields";
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();

// Create the type definition
const mcbuWithdrawalsType = createGraphType(
  "mcbu_withdrawals",
  MCBU_WITHDRAWAL_FIELDS
);

export default apiHandler({
  delete: remove
}, { roles: R.ADMIN });

async function remove(req, res) {
  // Get the ID from the URL parameter
  const id = req.query.id;
  
  if (!id) {
    return res.status(400).json({
      error: true,
      message: "MCBU Withdrawal ID is required for deletion"
    });
  }
  
  try {
    // Guard: only a request that has not been decided yet may be deleted. An approved one has already moved
    // MCBU / CSF and a rejected one is part of the audit trail: those are reverted / corrected through Support instead.
    const found = await graph.query(
      queryQl(mcbuWithdrawalsType(), { where: { _id: { _eq: id } }, limit: 1 })
    ).then(r => r.data?.mcbu_withdrawals?.[0]);

    if (!found) {
      return res.status(404).json({ error: true, message: "MCBU Withdrawal not found" });
    }
    if (found.status !== 'pending') {
      return res.status(409).json({
        error: true,
        message: `Only pending withdrawals can be deleted (this one is ${found.status}). Ask Support to correct it.`
      });
    }

    // Use the deleteQl function to create the delete mutation
    const result = await graph.mutation(
      deleteQl(mcbuWithdrawalsType(), { 
        _id: { _eq: id } 
      })
    );
    
    if (result.errors) {
      return res.status(400).json({
        error: true,
        message: result.errors[0].message
      });
    }
    
    console.log("Deleted MCBU withdrawal:", result.data);
    // Check if any records were deleted
    if (result.data.mcbu_withdrawals.returning.length === 0) {
      return res.status(404).json({
        error: true,
        message: "MCBU Withdrawal not found"
      });
    }
    
    logAudit(req, {
      action: 'SAVINGS_WITHDRAWAL_DELETED',
      category: 'SAVINGS',
      severity: 'WARNING',
      entityType: 'mcbu_withdrawal',
      entityId: id,
      description: 'Withdrawal request deleted',
    });

    return res.status(200).json({
      success: true,
      message: "MCBU Withdrawal deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting MCBU withdrawal:", error);
    return res.status(500).json({
      error: true,
      message: "Failed to delete MCBU withdrawal: " + error.message
    });
  }
}