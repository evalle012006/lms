import { lockMessageForBody } from '@/lib/support-lock';
import { apiHandler } from "@/services/api-handler";
import { getCurrentDate } from '@/lib/date-utils';
import moment from "moment";
import { GraphProvider } from "@/lib/graph/graph.provider";
import { createGraphType, insertQl, queryQl, updateQl } from '@/lib/graph/graph.util';
import { LOAN_FIELDS } from '@/lib/graph.fields';
import { createBadDebtCollectionsType } from '@/pages/api/v2/other-transactions/badDebtCollection/common';
import { generateUUID } from '@/lib/utils';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const loanType = createGraphType("loans", LOAN_FIELDS)();

export default apiHandler({
  post: save,
}, { roles: R.BM_LO });

async function save(req, res) {
    { const __lockMsg = await lockMessageForBody(req.body, req?.auth?.sub); if (__lockMsg) return res.status(200).json({ success: false, error: true, message: __lockMsg }); }
  const formData = req.body;
  const loan = await findMaturedLoan(formData.loanId);

  if (loan) {
    const currentMaturedPastDue =
        Number(loan.maturedPastDue || 0);

    const paymentCollection =
        Number(formData.paymentCollection || 0);

    if (paymentCollection <= 0) {
        return res.send({
            error: true,
            message: "Collection amount must be greater than zero.",
        });
    }

    if (paymentCollection > currentMaturedPastDue) {
        return res.send({
            error: true,
            message:
                `Collection cannot exceed the matured past due balance of ${currentMaturedPastDue}.`,
        });
    }

    const maturedPD =
        currentMaturedPastDue - paymentCollection;

    loan.maturedPastDue = maturedPD;
    
    if (loan.noBadDebtPayment) {
      loan.noBadDebtPayment += 1;
    } else {
      loan.noBadDebtPayment = 1;
    }

    // CRITICAL FIX: Set maturedPD flag to false when balance is paid off
    if (maturedPD <= 0) {
      loan.maturedPastDue = 0;
      loan.maturedPD = false;  // This removes the loan from bad debts list
    }

    delete loan._id;

    const operations = [
      updateQl(loanType, {
        where: { _id: { _eq: formData.loanId } },
        set: loan,
      }),
      insertQl(createBadDebtCollectionsType(), {
        objects: [{
          _id: generateUUID(), // CRITICAL: Generate UUID for PostgreSQL
          ...formData,
          maturedPastDue: maturedPD,
          dateAdded: moment(getCurrentDate()).format("YYYY-MM-DD"),
        }]
      })
    ];

    const { data } = await graph.mutation(...operations);

    res.send({
      success: true,
      data: data?.badDebtCollections?.returning?.[0],
    });
  } else {
    res.send({
      error: true,
      message: "No matured loan detected for this client!",
    });
  }
}

async function findMaturedLoan(loanId) {
  const res = await graph.query(
    queryQl(loanType, {
      where: {
        _id: { _eq: loanId },
        maturedPD: { _eq: true },
      },
    })
  );
  return res.data?.loans?.[0];
}