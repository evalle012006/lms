// src/pages/api/v2/support/analyze.js
// GET ?loanId=&rowId=  (rowId optional: defaults to the row on the system date, else the newest row)
// Read-only. Compares the transaction with its loan, group and client and lists what looks wrong.
import { apiHandler } from '@/services/api-handler';
import moment from 'moment-timezone';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { findGroups } from '@/lib/graph.functions';
import { getSystemDate } from '@/lib/date-utils';
import { fetchFieldNames } from '@/lib/support-edit-config';
import { requireSupportUser, loadRecord, fail } from '@/lib/support-edit-service';
import { analyzeTransaction } from '@/lib/support-analyze';
import { createGraphType as gt } from '@/lib/graph/graph.util';

const CLIENT_ROWS_TYPE = gt('cashCollections', '_id loanId dateAdded draft mcbu mcbuInterest mcbuWithdrawal remarks')('client_rows');
const RATE_TYPE = gt('transactionSettings', 'mcbuInterestRate')('txn_rate');

const graph = new GraphProvider();
const ROWS_TYPE = createGraphType('cashCollections', [...new Set([...fetchFieldNames('cashCollections'), 'timeAdded', 'prevLoanId'])].join(' '))('rows');

export default apiHandler({ get: analyze });

async function analyze(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const loanId = String(req.query.loanId ?? '');
    const rowId = req.query.rowId ? String(req.query.rowId) : null;
    if (!loanId) return fail(res, 'loanId is required.');

    const loan = await loadRecord('loans', loanId);
    if (!loan) return fail(res, 'Loan not found.');
    const today = moment(getSystemDate()).tz('Asia/Manila').format('YYYY-MM-DD');

    const [group, client, rows] = await Promise.all([
        findGroups({ _id: { _eq: loan.groupId } }).then((g) => g?.[0] ?? null),
        loadRecord('client', loan.clientId),
        graph.query(queryQl(ROWS_TYPE, { where: { loanId: { _eq: loanId } }, order_by: [{ dateAdded: 'desc' }, { timeAdded: 'desc' }] })).then((r) => r.data?.rows ?? []),
    ]);

    const row = rowId ? rows.find((r) => r._id === rowId) : (rows.find((r) => String(r.dateAdded).slice(0, 10) === today) ?? rows[0] ?? null);
    if (rowId && !row) return fail(res, 'That collection row does not belong to this loan.');
    const idx = row ? rows.indexOf(row) : -1;
    const prevRow = idx >= 0 ? (rows.slice(idx + 1).find((r) => r.draft !== true && ['active', 'completed', 'closed'].includes(r.status)) ?? null) : null;

    // Previous loan: the row's prevLoanId (a reloan-day row) or the client's last earlier cycle. Used for the reloan carry-over
    // of MCBU/CSF and for where MCBU interest is stored. Best effort: a failed lookup only skips those checks.
    const year = String((row?.dateAdded ?? today)).slice(0, 4);
    const [prevLoan, clientRows, rate] = await Promise.all([
        (row?.prevLoanId ? loadRecord('loans', row.prevLoanId) : loan.clientId && Number(loan.loanCycle) > 1
            ? graph.query(queryQl(createGraphType('loans', fetchFieldNames('loans').join(' '))('prev'), { where: { clientId: { _eq: loan.clientId }, _id: { _neq: loan._id }, loanCycle: { _lt: Number(loan.loanCycle) } }, order_by: [{ loanCycle: 'desc' }], limit: 1 })).then((r) => r.data?.prev?.[0] ?? null)
            : Promise.resolve(null)).catch(() => null),
        graph.query(queryQl(CLIENT_ROWS_TYPE, { where: { clientId: { _eq: loan.clientId }, dateAdded: { _gte: `${year}-01-01`, _lte: `${year}-12-31` } }, order_by: [{ dateAdded: 'asc' }] })).then((r) => r.data?.client_rows ?? []).catch(() => []),
        graph.query(queryQl(RATE_TYPE, { limit: 1 })).then((r) => Number(r.data?.txn_rate?.[0]?.mcbuInterestRate)).catch(() => NaN),
    ]);

    const result = analyzeTransaction({ row, prevRow, loan, group, client, rows, today, prevLoan, clientRows, mcbuInterestRate: rate });
    return res.status(200).json({
        success: true, today, row: row ? { _id: row._id, dateAdded: row.dateAdded, status: row.status, draft: row.draft } : null,
        noRowToday: !rows.some((r) => String(r.dateAdded).slice(0, 10) === today),
        group: group ? { _id: group._id, name: group.name, branchId: group.branchId, loanOfficerId: group.loanOfficerId } : null,
        ...result,
    });
}
