// src/pages/api/v2/support/record.js
// GET ?entity=&id=   — one editable record + the config the page needs (fields, types, options).
// GET ?entity=cashCollections|badDebtCollections|mcbu_withdrawals&loanId=  — list a loan's rows (newest first).
import { apiHandler } from '@/services/api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { ENTITIES, fetchFieldNames } from '@/lib/support-edit-config';
import { requireSupportUser, loadRecord, fail } from '@/lib/support-edit-service';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const LIST_ORDER = { cashCollections: { dateAdded: 'desc' }, badDebtCollections: { dateAdded: 'desc' }, mcbu_withdrawals: { inserted_date: 'desc' }, unclaimed_amount_transactions: { date_added: 'desc' } };
const LOAN_KEY = { cashCollections: 'loanId', badDebtCollections: 'loanId', mcbu_withdrawals: 'loan_id', unclaimed_amount_transactions: 'loan_id' };

export default apiHandler({ get: record }, { roles: R.ADMIN });

async function record(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;

    const { entity, id, loanId, clientId } = req.query;
    const cfg = ENTITIES[entity];
    if (!cfg) return fail(res, 'Unknown record type.');
    const fields = Object.fromEntries(Object.entries(cfg.fields).map(([k, d]) => [k, d]));

    if (id) {
        const row = await loadRecord(entity, String(id));
        return row ? res.status(200).json({ success: true, entity, label: cfg.label, fields, record: row }) : fail(res, 'Record not found.');
    }

    if (entity === 'client' && clientId) {
        const row = await loadRecord('client', String(clientId));
        return row ? res.status(200).json({ success: true, entity, label: cfg.label, fields, record: row }) : fail(res, 'Client not found.');
    }

    if (loanId && LOAN_KEY[entity]) {
        const type = createGraphType(cfg.table, fetchFieldNames(entity).join(' '))('rows');
        // Optional date window (YYYY-MM-DD, inclusive) so old transactions can be found without scrolling.
        const dateCol = Object.keys(LIST_ORDER[entity])[0];
        const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
        const range = {};
        if (isDay(req.query.from)) range._gte = req.query.from;
        // date / timestamp columns: the last day is inclusive (a timestamp later that day still counts)
        if (isDay(req.query.to)) { if (entity === 'unclaimed_amount_transactions') range._lt = new Date(Date.parse(`${req.query.to}T00:00:00Z`) + 86400000).toISOString().slice(0, 10); else range._lte = req.query.to; }
        // On a reloan the previous loan's payoff-day row is re-pointed to the NEW loan (loanId = new, prevLoanId = old; see
        // update-pending-loans.js). A closed loan's list therefore also needs the rows that name it as prevLoanId.
        const ownRows = entity === 'cashCollections'
            ? { _or: [{ loanId: { _eq: String(loanId) } }, { prevLoanId: { _eq: String(loanId) } }] }
            : entity === 'unclaimed_amount_transactions' // a record can carry the loan id, the client id, or both
                ? { _or: [{ loan_id: { _eq: String(loanId) } }, ...(clientId ? [{ client_id: { _eq: String(clientId) } }] : [])] }
                : { [LOAN_KEY[entity]]: { _eq: String(loanId) } };
        const where = { ...ownRows, ...(Object.keys(range).length ? { [dateCol]: range } : {}) };
        // newest first; the page asks for a handful and loads more on request (default / max 200)
        const want = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 200);
        const found = await graph.query(queryQl(type, {
            where, order_by: [LIST_ORDER[entity]], limit: want + 1,
        })).then((r) => r.data?.rows ?? []);
        return res.status(200).json({ success: true, entity, label: cfg.label, fields, rows: found.slice(0, want), hasMore: found.length > want });
    }

    return fail(res, 'Provide an id, or a loanId for a list.');
}
