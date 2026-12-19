import { lockMessageForBody } from '@/lib/support-lock';
import { apiHandler } from "@/services/api-handler";
import { logAudit } from "@/lib/audit";
import { GraphProvider } from "@/lib/graph/graph.provider";
import { updateQl, createGraphType, queryQl } from "@/lib/graph/graph.util";
import { MCBU_WITHDRAWAL_FIELDS, LOAN_FIELDS } from "@/lib/graph.fields";
import { filterGraphFields } from '@/lib/graph.functions';
import logger from '@/logger';
import { getMcbuWithdrawRetainConfig, validateMcbuRetain } from "@/lib/mcbu-withdrawal-utils";
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();

// Create the type definitions
const mcbuWithdrawalsType = createGraphType(
  "mcbu_withdrawals",
  MCBU_WITHDRAWAL_FIELDS
);

const loansType = createGraphType('loans', LOAN_FIELDS);

export default apiHandler({
  post: update,
}, { roles: R.BM_LO });

async function update(req, res) {
    { const __lockMsg = await lockMessageForBody(req.body, req?.auth?.sub); if (__lockMsg) return res.status(200).json({ success: false, error: true, message: __lockMsg }); }
  try {
    const user_id = req?.auth?.sub;
    
    const { 
      _id, 
      loan_id,
      mcbu_withdrawal_amount, 
      csf_withdrawal_amount, // Add CSF withdrawal field
      modifiedBy, 
      modifiedDate,
      group_leader,
      ...otherData 
    } = req.body;
    
    if (!_id) {
      return res.status(400).json({
        error: true,
        message: "MCBU Withdrawal ID is required for updating"
      });
    }
    
    // Get existing withdrawal record
    const existingWithdrawalResponse = await graph.query(
      queryQl(mcbuWithdrawalsType(), {
        where: { _id: { _eq: _id } }
      })
    );
    
    const existingWithdrawal = existingWithdrawalResponse.data?.mcbu_withdrawals?.[0];
    
    if (!existingWithdrawal) {
      return res.status(404).json({
        error: true,
        message: "MCBU Withdrawal not found"
      });
    }
    
    // Only allow updates for pending withdrawals
    if (existingWithdrawal.status !== 'pending') {
      return res.status(400).json({
        error: true,
        message: "Only pending withdrawals can be updated"
      });
    }
    
    // Parse withdrawal amounts - use existing values if not provided
    const mcbuAmount = mcbu_withdrawal_amount !== undefined ? parseFloat(mcbu_withdrawal_amount) : parseFloat(existingWithdrawal.mcbu_withdrawal_amount);
    const csfAmount = csf_withdrawal_amount !== undefined ? parseFloat(csf_withdrawal_amount) || 0 : parseFloat(existingWithdrawal.csf_withdrawal_amount) || 0;
    const isGroupLeader = group_leader !== undefined ? group_leader : existingWithdrawal.group_leader;
    
    // Updated validation: Allow MCBU to be 0 if group leader has CSF withdrawal > 0
    if (mcbuAmount <= 0 && (!isGroupLeader || (isGroupLeader && csfAmount <= 0))) {
      return res.status(400).json({
        error: true,
        message: "At least one withdrawal amount (MCBU or CSF) must be greater than 0"
      });
    }
    
    // Validate CSF withdrawal amount if provided
    if (csfAmount > 0 && !isGroupLeader) {
      return res.status(400).json({
        error: true,
        message: "CSF withdrawal is only allowed for group leaders"
      });
    }
    
    // Get loan information for validation (if amounts are being changed)
    if (mcbu_withdrawal_amount !== undefined || csf_withdrawal_amount !== undefined) {
      const loanResponse = await graph.query(
        queryQl(loansType(), {
          where: { _id: { _eq: loan_id || existingWithdrawal.loan_id } }
        })
      );
      
      const loan = loanResponse.data?.loans?.[0];
      
      if (!loan) {
        return res.status(400).json({
          error: true,
          message: "Associated loan not found"
        });
      }
      
      // Validate MCBU withdrawal amount against available balance
      const currentMcbu = parseFloat(loan.mcbu) || 0;
      const currentCsf = parseFloat(loan.csf) || 0;
      
      if (mcbuAmount > currentMcbu) {
        return res.status(400).json({
          error: true,
          message: `MCBU withdrawal amount (${mcbuAmount}) exceeds available balance (${currentMcbu})`
        });
      }
      
      // Validate CSF withdrawal amount against available balance
      if (csfAmount > currentCsf && isGroupLeader) {
        return res.status(400).json({
          error: true,
          message: `CSF withdrawal amount (${csfAmount}) exceeds available balance (${currentCsf})`
        });
      }
      
      // Additional business logic validation for MCBU
      if (mcbuAmount > 0) {
          const retainConfig = await getMcbuWithdrawRetainConfig();
          const retainCheck = validateMcbuRetain(mcbuAmount, currentMcbu, isGroupLeader, loan.occurence, retainConfig);
          if (!retainCheck.valid) {
              return res.status(200).json({ success: false, message: retainCheck.message });
          }
      }
    }

    // Check for other existing pending/approved withdrawals (excluding current one)
    const existingWithdrawals = await graph.query(
      queryQl(mcbuWithdrawalsType(), {
        where: {
          loan_id: { _eq: loan_id || existingWithdrawal.loan_id },
          status: { _in: ['pending', 'approved'] },
          _id: { _neq: _id } // Exclude current withdrawal
        }
      })
    );

    if (existingWithdrawals.data && existingWithdrawals.data.mcbu_withdrawals && existingWithdrawals.data.mcbu_withdrawals.length > 0) {
      return res.status(400).json({
        error: true,
        message: "There are other existing approved or pending withdrawals for this loan."
      });
    }
    
    // Prepare update data
    const updateData = {
      ...otherData,
      modified_by: modifiedBy || user_id,  // Convert modifiedBy to modified_by
      modified_date: modifiedDate || new Date().toISOString() // Convert modifiedDate to modified_date
    };
    
    // Include withdrawal amounts if provided
    if (mcbu_withdrawal_amount !== undefined) {
      updateData.mcbu_withdrawal_amount = mcbuAmount;
    }
    
    if (csf_withdrawal_amount !== undefined) {
      updateData.csf_withdrawal_amount = csfAmount;
    }
    
    if (group_leader !== undefined) {
      updateData.group_leader = group_leader;
    }
    
    // Remove any undefined fields
    const cleanedData = Object.entries(updateData).reduce((acc, [key, value]) => {
      if (value !== undefined && value !== null) {
        acc[key] = value;
      }
      return acc;
    }, {});
    
    logger.debug({
      user_id, 
      page: `Updating MCBU Withdrawal: ${_id}`, 
      data: cleanedData
    });
    
    // Execute the update query
    const result = await graph.mutation(
      updateQl(mcbuWithdrawalsType(), {
        where: { _id: { _eq: _id } },
        set: filterGraphFields(MCBU_WITHDRAWAL_FIELDS, cleanedData)
      })
    );
    
    if (result.errors) {
      return res.status(400).json({
        error: true,
        message: result.errors[0].message
      });
    }
    
    const updatedWithdrawal = result.data.mcbu_withdrawals.returning[0];
    
    if (!updatedWithdrawal) {
      return res.status(404).json({
        error: true,
        message: "Withdrawal not found or not updated"
      });
    }
    
    logAudit(req, {
      action: 'SAVINGS_WITHDRAWAL_UPDATED',
      category: 'SAVINGS',
      entityType: 'mcbu_withdrawal',
      entityId: updatedWithdrawal._id,
      clientId: updatedWithdrawal.client_id,
      branchId: updatedWithdrawal.branch_id,
      description: `Withdrawal updated: MCBU ${updatedWithdrawal.mcbu_withdrawal_amount}, CSF ${updatedWithdrawal.csf_withdrawal_amount || 0}`,
      afterData: { mcbu_withdrawal_amount: updatedWithdrawal.mcbu_withdrawal_amount, csf_withdrawal_amount: updatedWithdrawal.csf_withdrawal_amount || 0, status: updatedWithdrawal.status },
    });

    return res.status(200).json({
      success: true,
      message: "MCBU Withdrawal updated successfully",
      data: updatedWithdrawal,
      summary: {
        mcbu_withdrawal_amount: updatedWithdrawal.mcbu_withdrawal_amount,
        csf_withdrawal_amount: updatedWithdrawal.csf_withdrawal_amount || 0,
        total_withdrawal_value: (updatedWithdrawal.mcbu_withdrawal_amount || 0) + (updatedWithdrawal.csf_withdrawal_amount || 0),
        group_leader: updatedWithdrawal.group_leader || false,
        status: updatedWithdrawal.status
      }
    });
    
  } catch (error) {
    console.error("Error updating MCBU withdrawal:", error);
    return res.status(500).json({
      error: true,
      message: "Failed to update MCBU withdrawal: " + error.message
    });
  }
}