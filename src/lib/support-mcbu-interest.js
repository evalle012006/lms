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

/**
 * Re-runs the Calculate action on stored data. The action ran on the rows as they were BEFORE the interest was applied, and it then
 * added the interest on top of the row's mcbu — so stored rows are read as they were back then:
 *   - only rows up to `asOf` (the day the interest was applied) existed, later rows carry the interest in their running mcbu
 *   - a row's own interest is taken out of its stored mcbu
 * @param {object[]} clientRows every cashCollections row of the client for the year (any loan, any order)
 * @param {string} [asOf] YYYY-MM-DD, the day of the row that holds the interest
 */
export function expectedMcbuInterest(clientRows, year, rate = DEFAULT_RATE, asOf = null) {
    const inYear = clientRows.filter((r) => day(r.dateAdded).startsWith(String(year)) && (!asOf || day(r.dateAdded) <= asOf)).map((r) => ({ ...r, mcbu: num(r.mcbu) - num(r.mcbuInterest) })).sort((a, b) => day(a.dateAdded).localeCompare(day(b.dateAdded)));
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
export function checkMcbuInterest({ row, prevRow = null, loan, prevLoan = null, clientRows = [], rate = DEFAULT_RATE }) {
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
        const calc = expectedMcbuInterest(clientRows, year, rate, day(row.dateAdded));
        if (Math.abs(calc.total - interest) > 1) {
            push({ rule: 'mcbuInterest.amount-differs', severity: 'warning', expected: calc.total, review: true, message: `Interest differs from the calculation (${calc.months.length} qualifying month(s) at rate ${rate}${calc.offsetDate ? `, counted after the offset on ${calc.offsetDate}` : ''}). A later edit or a changed rate can explain this — review before changing it.` });
        }
        // the stored mcbu must equal the previous row's mcbu + this row's collection + the interest (no withdrawal / return on the row)
        if (prevRow && row.draft !== true && num(row.mcbuWithdrawal) === 0 && num(row.mcbuReturnAmt) === 0 && num(prevRow.mcbuWithdrawal) >= 0) {
            const expectedMcbu = Math.round((num(prevRow.mcbu) + num(row.mcbuCol) + interest) * 100) / 100;
            if (Math.abs(num(row.mcbu) - expectedMcbu) > 1) {
                push({ rule: 'mcbuInterest.mcbu-continuity', field: 'mcbu', current: row.mcbu ?? null, expected: expectedMcbu, repairable: true, review: true, severity: 'warning',
                    short: 'MCBU is not previous + collection + interest',
                    detail: `${num(prevRow.mcbu)} (${day(prevRow.dateAdded)}) + collection ${num(row.mcbuCol)} + interest ${interest} = ${expectedMcbu}`,
                    message: `MCBU does not follow the previous row (${day(prevRow.dateAdded)}: ${num(prevRow.mcbu)} + collection ${num(row.mcbuCol)} + interest ${interest} = ${expectedMcbu}). The interest may be missing from, or counted twice in, this row's MCBU.` });
            }
        }
        // where the interest lives on the loan side: the closed loan for a reloan, the same loan otherwise
        const holder = prevLoan ?? loan;
        if (holder && Math.abs(num(holder.mcbuInterest) - interest) > 0.005) {
            out.push({ rule: 'loans.mcbuInterest.row-mismatch', entity: 'loans', id: holder._id, field: 'mcbuInterest', severity: 'warning', current: holder.mcbuInterest ?? null, expected: interest, repairable: true, review: true,
                short: num(holder.mcbuInterest) === 0 ? 'Loan has no MCBU interest recorded' : 'Loan MCBU interest differs from the row',
                message: `${prevLoan ? 'Previous (closed) loan' : 'Loan'} mcbuInterest does not match the row's interest.` });
        }
    } else if (row.draft !== true) {
        // not applied: just tell support what the action would give, so an unexpected "no interest" is visible
        const calc = expectedMcbuInterest(clientRows, day(row.dateAdded).slice(0, 4), rate, day(row.dateAdded));
        if (calc.total > 0 && !isOffsetRow(row)) push({ severity: 'info', field: 'mcbuInterest', current: null, message: `No MCBU interest on this row. The Calculate action would give ${calc.total} (${calc.months.length} month(s)).` });
    }
    return out;
}
