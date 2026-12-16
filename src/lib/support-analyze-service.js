// src/lib/support-analyze-service.js  (server only)
// Loads everything Analyze needs for one loan (+ optionally one row) and runs analyzeTransaction.
// Shared by GET /support/analyze (read-only list) and POST /support/analyze-fix (re-derives the issues itself, never trusts the browser).
import moment from 'moment-timezone';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { findGroups } from '@/lib/graph.functions';
import { getSystemDate } from '@/lib/date-utils';
import { fetchFieldNames } from '@/lib/support-edit-config';
import { loadRecord } from '@/lib/support-edit-service';
import { analyzeTransaction } from '@/lib/support-analyze';

const graph = new GraphProvider();
const CLIENT_ROWS_TYPE = createGraphType('cashCollections', '_id loanId dateAdded draft mcbu mcbuInterest mcbuWithdrawal remarks')('client_rows');
const RATE_TYPE = createGraphType('transactionSettings', 'mcbuInterestRate admissionFee lrfRate cbhbFee addHospitalization otherPassbookFee otherPictureFee')('txn_rate');
const ROWS_TYPE = createGraphType('cashCollections', [...new Set([...fetchFieldNames('cashCollections'), 'timeAdded', 'prevLoanId'])].join(' '))('rows');

/** @returns {Promise<{error:string}|object>} the analyze payload (same shape the API returns) */
export async function analyzeLoan({ loanId, rowId = null, date = null }) {
    if (!loanId) return { error: 'loanId is required.' };
    const loan = await loadRecord('loans', loanId);
    if (!loan) return { error: 'Loan not found.' };
    const today = moment(getSystemDate()).tz('Asia/Manila').format('YYYY-MM-DD');

    const [group, client, rows] = await Promise.all([
        findGroups({ _id: { _eq: loan.groupId } }).then((g) => g?.[0] ?? null),
        loadRecord('client', loan.clientId),
        graph.query(queryQl(ROWS_TYPE, { where: { loanId: { _eq: loanId } }, order_by: [{ dateAdded: 'desc' }, { timeAdded: 'desc' }] })).then((r) => r.data?.rows ?? []),
    ]);

    if (!rowId && date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'The date must be YYYY-MM-DD.' };
    // a row, else the row of a chosen date, else the row on the system date (newest row when there is none)
    const row = rowId ? rows.find((r) => r._id === rowId)
        : date ? rows.find((r) => String(r.dateAdded).slice(0, 10) === date)
            : (rows.find((r) => String(r.dateAdded).slice(0, 10) === today) ?? rows[0] ?? null);
    if (rowId && !row) return { error: 'That collection row does not belong to this loan.' };
    if (!rowId && date && !row) return { error: `This loan has no collection on ${date}.` };
    const idx = row ? rows.indexOf(row) : -1;
    const prevRow = idx >= 0 ? (rows.slice(idx + 1).find((r) => r.draft !== true && ['active', 'completed', 'closed'].includes(r.status)) ?? null) : null;

    // Previous loan (reloan carry-over / where MCBU interest is stored), the client's rows of the year and the settings. Best effort.
    const year = String((row?.dateAdded ?? today)).slice(0, 4);
    const [prevLoan, clientRows, settings] = await Promise.all([
        (row?.prevLoanId ? loadRecord('loans', row.prevLoanId) : loan.clientId && Number(loan.loanCycle) > 1
            ? graph.query(queryQl(createGraphType('loans', fetchFieldNames('loans').join(' '))('prev'), { where: { clientId: { _eq: loan.clientId }, _id: { _neq: loan._id }, loanCycle: { _lt: Number(loan.loanCycle) } }, order_by: [{ loanCycle: 'desc' }], limit: 1 })).then((r) => r.data?.prev?.[0] ?? null)
            : Promise.resolve(null)).catch(() => null),
        graph.query(queryQl(CLIENT_ROWS_TYPE, { where: { clientId: { _eq: loan.clientId }, dateAdded: { _gte: `${year}-01-01`, _lte: `${year}-12-31` } }, order_by: [{ dateAdded: 'asc' }] })).then((r) => r.data?.client_rows ?? []).catch(() => []),
        graph.query(queryQl(RATE_TYPE, { limit: 1 })).then((r) => r.data?.txn_rate?.[0] ?? null).catch(() => null),
    ]);

    const result = analyzeTransaction({ row, prevRow, loan, group, client, rows, today, prevLoan, clientRows, mcbuInterestRate: Number(settings?.mcbuInterestRate), feeSettings: settings });
    return {
        success: true, today, row: row ? { _id: row._id, dateAdded: row.dateAdded, status: row.status, draft: row.draft } : null,
        noRowToday: !rows.some((r) => String(r.dateAdded).slice(0, 10) === today),
        group: group ? { _id: group._id, name: group.name, branchId: group.branchId, loanOfficerId: group.loanOfficerId } : null,
        ...result,
    };
}
