import { lockMessageForBody } from '@/lib/support-lock';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, updateQl } from '@/lib/graph/graph.util';
import { logAudit } from '@/lib/audit';
import { withRequestReceipt } from '@/services/request-receipt-service';
import logger from '@/logger';
import { apiHandler } from '@/services/api-handler';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const CC_TYPE = createGraphType('cashCollections', `
    _id
    clientId
    loanId
    prevLoanId
    dateAdded
    draft
    status
    mcbu
    mcbuInterest
    remarks
`);
const LOAN_TYPE = createGraphType('loans', `
    _id
    mcbu
    mcbuInterest
`);
const UPDATE_CC_TYPE = createGraphType('cashCollections', '_id');
const UPDATE_LOAN_TYPE = createGraphType('loans', '_id');

export default apiHandler({
    // a resend from the staff app with the same X-Request-Id gets the first answer back
    post: withRequestReceipt('cash-collections/save-mcbu-interest', saveMcbuInterest)
}, { roles: R.BM_LO });

/**
 * Interest-only save for rows that were ALREADY submitted today (e.g. a Reloaner row whose old loan is closed
 * and whose new loan already carries the MCBU). The normal save (saveV2) cannot be reused for them: it
 * re-applies every accumulator on the loan (mcbuCollection, csf, ...) and would double count.
 *
 * This applies the interest delta only:
 *   cashCollections.mcbuInterest = interest, cashCollections.mcbu += interest
 *   loans (cashCollections.loanId, the reloan loan) .mcbu += interest
 *   loans.mcbuInterest = interest on the closed loan (prevLoanId) for a reloan, otherwise on the same loan (keeps the page's "already applied" guard)
 * Idempotent: a row that already has interest > 0 is rejected, so a retry can never add it twice.
 *
 * Body: { currentDate, rows: [{ cashCollectionId, mcbuInterest }] }
 */
// Business rejections answer HTTP 200 + success:false. The page's fetchWrapper sends the user to /logout on 401, 403
// AND 409, so a 409 here (already applied, not today, offset) logged the user out instead of showing the message.
async function saveMcbuInterest(req, res) {
    { const __lockMsg = await lockMessageForBody(req.body, req?.auth?.sub); if (__lockMsg) return res.status(200).json({ success: false, error: true, message: __lockMsg }); }

    const { currentDate, rows } = req.body || {};
    if (!currentDate || !Array.isArray(rows) || rows.length === 0) {
        return res.status(400).json({ success: false, message: 'currentDate and rows are required' });
    }

    try {
        const ids = [...new Set(rows.map(r => r?.cashCollectionId).filter(Boolean))];
        if (ids.length !== rows.length) {
            return res.status(400).json({ success: false, message: 'Every row needs a unique cashCollectionId' });
        }

        const ccs = await graph.query(
            queryQl(CC_TYPE('ccs'), { where: { _id: { _in: ids } } })
        ).then(r => r.data?.ccs ?? []);
        const ccById = new Map(ccs.map(c => [c._id, c]));

        const loanIds = [...new Set(ccs.flatMap(c => [c.loanId, c.prevLoanId]).filter(Boolean))];
        const loans = loanIds.length > 0
            ? await graph.query(queryQl(LOAN_TYPE('loans'), { where: { _id: { _in: loanIds } } })).then(r => r.data?.loans ?? [])
            : [];
        const loanById = new Map(loans.map(l => [l._id, l]));

        const mutations = [];
        const applied = [];

        for (const row of rows) {
            const interest = Math.round(Number(row.mcbuInterest));
            const cc = ccById.get(row.cashCollectionId);

            if (!Number.isFinite(interest) || interest <= 0) {
                return res.status(200).json({ success: false, error: true, cashCollectionId: row.cashCollectionId, message: 'MCBU interest must be greater than 0.' });
            }
            if (!cc) {
                return res.status(200).json({ success: false, error: true, cashCollectionId: row.cashCollectionId, message: 'This transaction was not found. Refresh the page and try again.' });
            }
            if (cc.dateAdded !== currentDate || (cc.draft !== false && cc.status !== 'tomorrow')) {   // a release (tomorrow) row is never a draft: its pre-save row is the row
                return res.status(200).json({ success: false, error: true, cashCollectionId: row.cashCollectionId, message: 'MCBU interest can only be added to a transaction submitted today. Refresh the page and try again.' });
            }
            const ccRemark = typeof cc.remarks === 'string' ? cc.remarks : cc.remarks?.value;
            if (String(ccRemark ?? '').toLowerCase().includes('offset')) {   // offset-*, delinquent-offset, ...
                return res.status(200).json({ success: false, error: true, cashCollectionId: row.cashCollectionId, message: 'MCBU interest cannot be added to an offset.' });
            }
            if (Number(cc.mcbuInterest) > 0) {
                return res.status(200).json({ success: false, error: true, cashCollectionId: row.cashCollectionId, message: 'MCBU interest was already applied. Refresh the page to see the updated MCBU.' });
            }
            const loan = loanById.get(cc.loanId);
            if (!loan) {
                return res.status(200).json({ success: false, error: true, cashCollectionId: row.cashCollectionId, message: 'The loan for this transaction was not found. Refresh the page and try again.' });
            }

            mutations.push(updateQl(UPDATE_CC_TYPE('cc_interest_' + (mutations.length + 1)), {
                set: { mcbuInterest: interest, mcbu: (Number(cc.mcbu) || 0) + interest },
                where: { _id: { _eq: cc._id } }
            }));
            // Reloaner: the interest belongs to the closed loan (prevLoanId); the MCBU lives on the new loan (loanId).
            // Full payment without a reloan: both are the same loan.
            const interestLoanId = cc.prevLoanId && loanById.has(cc.prevLoanId) ? cc.prevLoanId : cc.loanId;
            const loanSet = { mcbu: (Number(loan.mcbu) || 0) + interest };
            if (interestLoanId === cc.loanId) loanSet.mcbuInterest = interest;
            mutations.push(updateQl(UPDATE_LOAN_TYPE('loan_interest_' + (mutations.length + 1)), {
                set: loanSet,
                where: { _id: { _eq: loan._id } }
            }));
            if (interestLoanId !== cc.loanId) {
                mutations.push(updateQl(UPDATE_LOAN_TYPE('prev_loan_interest_' + (mutations.length + 1)), {
                    set: { mcbuInterest: interest },
                    where: { _id: { _eq: interestLoanId } }
                }));
            }
            applied.push({ cashCollectionId: cc._id, loanId: cc.loanId, clientId: cc.clientId, mcbuInterest: interest });
        }

        const result = await graph.mutation(...mutations);
        if (result?.errors?.length) {
            throw new Error(result.errors.map(e => e.message).join(', '));
        }

        try {
            logAudit(req, {
                action: 'MCBU_INTEREST_APPLIED', category: 'LOAN', severity: 'INFO',
                entityType: 'cashCollection', entityId: applied[0].cashCollectionId, clientId: applied[0].clientId,
                description: `MCBU interest applied to ${applied.length} already-submitted row(s)`,
                metadata: { currentDate, rows: applied.slice(0, 50) },
            });
        } catch (e) {
            logger.warn({ page: 'Save MCBU Interest', message: 'audit failed', error: e.message });
        }

        return res.status(200).json({ success: true, applied: applied.length });
    } catch (error) {
        logger.error({ page: 'Save MCBU Interest', message: 'Error saving MCBU interest', error: error.message, stack: error.stack });
        return res.status(500).json({ success: false, message: 'Error saving MCBU interest', error: error.message });
    }
}
