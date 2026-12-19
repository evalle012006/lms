// src/pages/api/v2/support/loan-fees.js
// GET ?loanId=  — checks a loan's release-day fees (admission, LRF, CBHB, AD HOS, passbook, picture) against the fee rules
// and against the collection row the LOR / DCS read them from. Read-only; fixes go through the normal edit endpoint.
import { apiHandler } from '@/services/api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { requireSupportUser, loadRecord, fail } from '@/lib/support-edit-service';
import { checkLoanFees, FEE_FIELDS } from '@/lib/support-loan-fees';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const SETTINGS = createGraphType('transactionSettings', 'admissionFee lrfRate cbhbFee addHospitalization otherPassbookFee otherPictureFee')('s');
const ROWS = createGraphType('cashCollections', `_id loanId prevLoanId dateAdded timeAdded status draft groupStatus ${FEE_FIELDS.join(' ')}`)('rows');

export default apiHandler({ get: fees }, { roles: R.ADMIN });

async function fees(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const loanId = String(req.query.loanId ?? '');
    if (!loanId) return fail(res, 'loanId is required.');
    const loan = await loadRecord('loans', loanId);
    if (!loan) return fail(res, 'Loan not found.');
    const [settings, rows] = await Promise.all([
        graph.query(queryQl(SETTINGS, { limit: 1 })).then((r) => r.data?.s?.[0] ?? null),
        graph.query(queryQl(ROWS, { where: { loanId: { _eq: loanId } }, order_by: [{ dateAdded: 'asc' }], limit: 5 })).then((r) => r.data?.rows ?? []),
    ]);
    if (!settings) return fail(res, 'The fee settings could not be read.');
    const result = checkLoanFees({ loan, rows, settings });
    return res.status(200).json({
        success: true,
        loan: { _id: loan._id, fullName: loan.fullName, loanCycle: loan.loanCycle, principalLoan: loan.principalLoan, status: loan.status, groupId: loan.groupId, groupName: loan.groupName, slotNo: loan.slotNo },
        row: result.row ? { _id: result.row._id, dateAdded: result.row.dateAdded, status: result.row.status, draft: result.row.draft, groupStatus: result.row.groupStatus } : null,
        table: result.table, findings: result.findings, expected: result.expected,
    });
}
