import { lockMessageForBody } from '@/lib/support-lock';
import { withRequestReceipt } from '@/services/request-receipt-service';
import { apiHandler } from "@/services/api-handler";
import { GraphProvider } from "@/lib/graph/graph.provider";
import { createGraphType, updateQl } from "@/lib/graph/graph.util";
import { filterGraphFields, findLoans } from "@/lib/graph.functions";
import { LOAN_FIELDS } from '@/lib/graph.fields';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const loansType = createGraphType('loans', '_id')();

export default apiHandler({
  post: withRequestReceipt('loans/add-comaker-loan', syncLoans),
}, { roles: R.BM_LO });

async function syncLoans(req, res) {
    { const __lockMsg = await lockMessageForBody(req.body, req?.auth?.sub); if (__lockMsg) return res.status(200).json({ success: false, error: true, message: __lockMsg }); }
    const { clientId, coMaker, groupId } = req.body;
    const currentLoan = await findLoans({
      status: { _eq: "active" },
      clientId: { _eq: clientId },
    });
    
    const coMakerLoan = await findLoans({
      status: { _eq: "active" },
      slotNo: { _eq: coMaker },
      groupId: { _eq: groupId },
    });

    let response;
    if (currentLoan.length === 0 ) {
        response = { error: true, message: 'No Active Loan associated to this client.' };
    } else if (coMakerLoan.length === 0) {
        response = { error: true, message: 'Selected CoMaker does not exist.' };
    } else {
        let loan = currentLoan[0];
        const cmLoan = coMakerLoan[0];
        loan.coMaker = coMaker;
        loan.coMakerId = cmLoan.clientId;
        console.log(loan, cmLoan)

        const loanId = loan._id;
        delete loan._id;
        const resp = await graph.mutation(updateQl(loansType, {
          where: { _id: { _eq: loanId } },
          set: filterGraphFields(LOAN_FIELDS, { ...loan })
        }));
        response = { success: true, response: resp };
    }

    res.send(response);
}