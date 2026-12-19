// transactions/mcbu-withdrawal/bulk-reject.js
import { apiHandler } from "@/services/api-handler";
import { logAudit } from "@/lib/audit";
import { GraphProvider } from "@/lib/graph/graph.provider";
import { updateQl, createGraphType } from "@/lib/graph/graph.util";
import { MCBU_WITHDRAWAL_FIELDS } from "@/lib/graph.fields";
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const mcbuWithdrawalsType = createGraphType(
  "mcbu_withdrawals",
  MCBU_WITHDRAWAL_FIELDS
);

export default apiHandler({
  post: bulkReject,
}, { roles: R.BM_SUP });

async function bulkReject(req, res) {
  try {
    const { withdrawals } = req.body;
    
    if (!withdrawals || !Array.isArray(withdrawals) || withdrawals.length === 0) {
      return res.status(400).json({
        error: true,
        message: "Withdrawals array is required and must not be empty"
      });
    }
    
    const results = [];
    const errors = [];
    
    // Process each withdrawal update
    for (const withdrawal of withdrawals) {
      const { id, reason, modified_by, modified_date } = withdrawal;
      
      if (!id) {
        errors.push({ error: true, message: "Withdrawal ID is required", withdrawal });
        continue;
      }
      
      if (!reason) {
        errors.push({ error: true, message: "Rejection reason is required", withdrawal });
        continue;
      }
      
      try {
        // Set up the update data
        const updateData = {
          status: 'rejected',
          rejected_date: new Date().toISOString(),
          reason: reason,
          modified_by: modified_by,
          modified_date: modified_date || new Date().toISOString()
        };
        
        // Execute update query
        const result = await graph.mutation(
          updateQl(mcbuWithdrawalsType(), {
            where: { _id: { _eq: id } },
            set: updateData
          })
        );
        
        if (result.errors) {
          errors.push({ 
            error: true, 
            message: result.errors[0].message, 
            withdrawal 
          });
        } else {
          // Check if any records were updated
          if (result.data.mcbu_withdrawals.returning.length > 0) {
            results.push({
              success: true,
              id,
              data: result.data.mcbu_withdrawals.returning[0]
            });
          } else {
            errors.push({ 
              error: true, 
              message: "Withdrawal not found or not updated", 
              withdrawal 
            });
          }
        }
      } catch (error) {
        errors.push({ 
          error: true, 
          message: `Error updating withdrawal: ${error.message}`, 
          withdrawal 
        });
      }
    }
    
    results.forEach(r => logAudit(req, {
      action: 'SAVINGS_WITHDRAWAL_REJECTED',
      category: 'SAVINGS',
      severity: 'WARNING',
      entityType: 'mcbu_withdrawal',
      entityId: r.id,
      clientId: r.data?.client_id,
      branchId: r.data?.branch_id,
      description: `Withdrawal rejected${r.data?.reason ? `: ${r.data.reason}` : ''}`,
      afterData: { status: 'rejected', reason: r.data?.reason ?? null },
    }));

    // Return results with success/error status
    return res.status(200).json({
      success: errors.length === 0,
      message: `Successfully rejected ${results.length} of ${withdrawals.length} withdrawals${errors.length > 0 ? ` (${errors.length} failed)` : ''}`,
      results,
      errors: errors.length > 0 ? errors : undefined
    });
  } catch (error) {
    console.error("Error in bulk reject:", error);
    return res.status(500).json({
      error: true,
      message: "Failed to process bulk rejection: " + error.message
    });
  }
}