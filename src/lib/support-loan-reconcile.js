// src/lib/support-loan-reconcile.js  (pure)
// "Next step" after a support edit on a cashCollections row: does the LOAN still match its collection rows?
// saveV2 rolls rows up into the loan like this (see saveV2.js, updateLoan):
//   loan.loanBalance / mcbu / csf / noOfPayments / advanceDays / pastDue  = values of the LATEST saved row
//   loan.mcbuCollection / csfCollection                                   = running sum of the rows
// Support decides per field whether to apply the suggestion or skip it; nothing is applied here.

import { ENTITIES, sameValue } from './support-edit-config';

const LATEST_FIELDS = ['loanBalance', 'mcbu', 'csf', 'noOfPayments', 'advanceDays', 'pastDue'];
const SUM_FIELDS = { mcbuCollection: 'mcbuCol', csfCollection: 'csfCollection' };
const ELIGIBLE_STATUS = ['active', 'completed', 'closed'];
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

const sameAmt = (a, b) => Math.abs(num(a) - num(b)) <= 1;

/**
 * A reloan starts with the MCBU / CSF the client already had, so loan.mcbuCollection / csfCollection can legitimately be
 * higher than the sum of the new loan's own rows. The opening balance is read from the OLDEST saved row:
 *   carry = row.balance - what that row itself added   (variant A: the row's own amount was credited to this loan)
 *   carry = row.balance                                 (variant B: the row is the reloan-day row, credited to the previous loan)
 * prevLoan (the client's previous cycle, optional) adds a third candidate: its closing mcbuCollection.
 * Returns the candidate amounts that explain `gap` (= loan value - sum of rows), or null when none does.
 */
export function explainCarryOver({ loan, saved, prevLoan = null, loanField, rowField, balanceField }) {
    const oldest = saved[saved.length - 1];
    if (!oldest) return { candidates: [], explainedBy: null };
    const gap = num(loan[loanField]) - saved.reduce((t, r) => t + num(r[rowField]), 0);
    const interest = balanceField === 'mcbu' ? num(oldest.mcbuInterest) : 0;
    const candidates = [
        { source: `opening ${balanceField} before the first saved row (${String(oldest.dateAdded).slice(0, 10)})`, amount: Math.max(0, num(oldest[balanceField]) - num(oldest[rowField]) - interest) },
        { source: `${balanceField} on the first saved row (${String(oldest.dateAdded).slice(0, 10)}), the reloan-day row`, amount: Math.max(0, num(oldest[balanceField]) - interest) },
    ];
    if (prevLoan && num(prevLoan[loanField]) > 0) candidates.push({ source: `closing ${loanField} of the previous loan (cycle ${prevLoan.loanCycle ?? '?'})`, amount: num(prevLoan[loanField]) });
    const explainedBy = gap > 1 ? candidates.find((c) => c.amount > 0 && sameAmt(c.amount, gap)) ?? null : null;
    return { candidates, gap: Math.round(gap * 100) / 100, explainedBy, carry: candidates[0].amount };
}

export function computeLoanReconciliation(loan, rows, { prevLoan = null } = {}) {
    const saved = (rows ?? []).filter((r) => r.draft !== true && ELIGIBLE_STATUS.includes(r.status));
    const latest = saved[0] ?? null; // rows arrive newest first
    if (!loan || !latest) return { latest: null, items: [], rowCount: saved.length };

    const defs = ENTITIES.loans.fields;
    const items = [];
    for (const f of LATEST_FIELDS) {
        const suggested = latest[f] === '-' ? 0 : latest[f];
        if (suggested === null || suggested === undefined) continue;
        if (!sameValue(defs[f] ?? { type: 'money' }, loan[f], suggested)) {
            items.push({ field: f, current: loan[f] ?? null, suggested, basis: `latest saved row ${String(latest.dateAdded).slice(0, 10)}`, confidence: 'high' });
        }
    }
    const carryOver = [];
    for (const [loanField, rowField] of Object.entries(SUM_FIELDS)) {
        const sum = Math.round(saved.reduce((t, r) => t + num(r[rowField]), 0) * 100) / 100;
        if (sameValue(defs[loanField], loan[loanField], sum)) continue;
        const balanceField = loanField === 'mcbuCollection' ? 'mcbu' : 'csf';
        const x = explainCarryOver({ loan, saved, prevLoan, loanField, rowField, balanceField });
        if (num(loan.loanCycle) > 1 && x.explainedBy) { // the loan value = rows + opening balance carried over from the previous loan: correct, nothing to repair
            carryOver.push({ field: loanField, sum, gap: x.gap, ...x.explainedBy, explained: true });
            continue;
        }
        const best = num(loan.loanCycle) > 1 ? x.candidates[0] : null; // a first-cycle loan has nothing to carry over
        const suggested = Math.round((sum + (best?.amount ?? 0)) * 100) / 100;
        carryOver.push({ field: loanField, sum, gap: x.gap, explained: false, candidates: x.candidates });
        items.push({ field: loanField, current: loan[loanField] ?? null, suggested, basis: `sum of ${saved.length} saved rows${best?.amount ? ` + ${best.amount} carried over from the previous loan` : ''}`, confidence: 'review', carry: best?.amount ?? 0, rowSum: sum });
    }
    if (latest.status !== loan.status) {
        items.push({ field: 'status', current: loan.status ?? null, suggested: latest.status, basis: 'status of the latest saved row', confidence: 'review' });
    }
    return { latest: { _id: latest._id, dateAdded: latest.dateAdded, status: latest.status }, items, rowCount: saved.length, carryOver };
}
