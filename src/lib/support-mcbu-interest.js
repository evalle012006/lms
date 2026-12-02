// src/lib/support-mcbu-interest.js  (pure)
// MCBU interest checks for the support Analyze panel. Mirrors the "Calculate MCBU Interest" action
// (api/v2/.../calculate-mcbu-interest.js) and the rules Donie set:
//   - per month, the FIRST row with mcbu >= 500 (exactly 500 qualifies), interest = (mcbu - mcbuWithdrawal) x rate, summed and rounded
//   - only rows after the client's last offset of that year count
//   - never on an offset row, only on a submitted row, never added into mcbuCol (collection stays divisible by 5)
export const DEFAULT_RATE = 0.0083; // fallback when transactionSettings.mcbuInterestRate is missing
export const MIN_MCBU = 500;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const day = (d) => (d ? String(d).slice(0, 10) : '');
const remarkOf = (r) => String(typeof r?.remarks === 'string' ? r.remarks : r?.remarks?.value ?? '');
export const isOffsetRow = (r) => remarkOf(r).toLowerCase().startsWith('offset');

/** @param {object[]} clientRows every cashCollections row of the client for the year (any loan, any order) */
export function expectedMcbuInterest(clientRows, year, rate = DEFAULT_RATE) {
    const inYear = clientRows.filter((r) => day(r.dateAdded).startsWith(String(year))).sort((a, b) => day(a.dateAdded).localeCompare(day(b.dateAdded)));
    const lastOffset = [...inYear].reverse().find(isOffsetRow);
    const after = lastOffset ? day(lastOffset.dateAdded) : null;
    const firstPerMonth = new Map();
    for (const r of inYear) {
        if (after && day(r.dateAdded) <= after) continue;
        if (num(r.mcbu) < MIN_MCBU) continue;
        const m = day(r.dateAdded).slice(5, 7);
        if (!firstPerMonth.has(m)) firstPerMonth.set(m, r);
    }
    const months = [...firstPerMonth.values()].map((r) => ({ dateAdded: day(r.dateAdded), mcbu: num(r.mcbu), mcbuWithdrawal: num(r.mcbuWithdrawal), interest: (num(r.mcbu) - num(r.mcbuWithdrawal)) * rate })).filter((m) => m.interest > 0);
    return { total: Math.round(months.reduce((t, m) => t + m.interest, 0)), months, offsetDate: after };
}

/**
 * @returns {{issue: object}[]} plain issue descriptors; support-analyze decides severity wrapper.
 * clientRows: rows of the client for the row's year EXCLUDING nothing (the same set the Calculate action reads).
 */
export function checkMcbuInterest({ row, loan, prevLoan = null, clientRows = [], rate = DEFAULT_RATE }) {
    const out = [];
    if (!row) return out;
    const interest = num(row.mcbuInterest);
    const push = (o) => out.push({ entity: 'cashCollections', id: row._id, field: 'mcbuInterest', current: row.mcbuInterest ?? null, expected: null, repairable: false, ...o });
    if (interest > 0) {
        if (isOffsetRow(row)) push({ rule: 'mcbuInterest.on-offset', severity: 'error', message: 'MCBU interest cannot be on an offset row.' });
        if (row.draft === true) push({ rule: 'mcbuInterest.on-draft', severity: 'warning', message: 'MCBU interest is on a draft row — it is only meant for rows already submitted.' });
        if (num(row.mcbu) - interest < MIN_MCBU) push({ rule: 'mcbuInterest.below-minimum', severity: 'warning', message: `MCBU before interest (${num(row.mcbu) - interest}) is below the ${MIN_MCBU} minimum, so this client does not qualify.` });
        if (row.mcbuCol !== undefined && num(row.mcbuCol) % 5 !== 0) push({ rule: 'mcbuInterest.collection-not-x5', severity: 'warning', field: 'mcbuCol', current: row.mcbuCol, message: 'MCBU collection is not divisible by 5 — interest must not be added into the collection amount.' });
        const year = day(row.dateAdded).slice(0, 4);
        const calc = expectedMcbuInterest(clientRows, year, rate);
        if (Math.abs(calc.total - interest) > 1) {
            push({ rule: 'mcbuInterest.amount-differs', severity: 'warning', expected: calc.total, review: true, message: `Interest differs from the calculation (${calc.months.length} qualifying month(s) at rate ${rate}${calc.offsetDate ? `, counted after the offset on ${calc.offsetDate}` : ''}). A later edit or a changed rate can explain this — review before changing it.` });
        }
        // where the interest lives on the loan side: the closed loan for a reloan, the same loan otherwise
        const holder = prevLoan ?? loan;
        if (holder && Math.abs(num(holder.mcbuInterest) - interest) > 0.005) {
            out.push({ rule: 'loans.mcbuInterest.row-mismatch', entity: 'loans', id: holder._id, field: 'mcbuInterest', severity: 'warning', current: holder.mcbuInterest ?? null, expected: interest, repairable: true, review: true,
                message: `${prevLoan ? 'Previous (closed) loan' : 'Loan'} mcbuInterest does not match the row's interest.` });
        }
    } else if (row.draft !== true) {
        // not applied: just tell support what the action would give, so an unexpected "no interest" is visible
        const calc = expectedMcbuInterest(clientRows, day(row.dateAdded).slice(0, 4), rate);
        if (calc.total > 0 && !isOffsetRow(row)) push({ severity: 'info', field: 'mcbuInterest', current: null, message: `No MCBU interest on this row. The Calculate action would give ${calc.total} (${calc.months.length} month(s)).` });
    }
    return out;
}
