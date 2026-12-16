// src/lib/support-bulk-checks.js  (pure)
// Bulk checks for the support team: the person picks ONE kind of check and a branch, the server scans the branch and lists
// what is wrong (current vs expected). Only the single-field checks can be applied in bulk; MCBU interest is list-only
// because correcting an amount also moves every later row's running MCBU and the loan's MCBU.
import { checkMcbuInterest, DEFAULT_RATE } from './support-mcbu-interest';
import { FEE_FIELDS } from './support-loan-fees';

export const BULK_CHECKS = {
    'loan-name': { label: 'Loan name vs client name', hint: 'The loan\'s fullName should be the client\'s name. Fix copies the client\'s name onto the loan.', fixable: true, needsDates: false, allow: { loans: ['fullName'] } },
    'loan-ids': { label: 'Loan branch / loan officer vs its group', hint: 'The group is the source of truth for branch and loan officer. Fix copies them from the group onto the loan.', fixable: true, needsDates: false, allow: { loans: ['branchId', 'loId'] } },
    'client-ids': { label: 'Client group / branch / loan officer vs their loan\'s group', hint: 'For clients with an active or pending loan. Fix copies the loan\'s group, branch and loan officer onto the client.', fixable: true, needsDates: false, allow: { client: ['groupId', 'branchId', 'loId'] } },
    'row-ids': { label: 'Collection group / branch / loan officer vs the loan\'s group', hint: 'Cash collection rows in the date range. Fix copies the loan\'s group, branch and loan officer onto the row.', fixable: true, needsDates: true, allow: { cashCollections: ['groupId', 'branchId', 'loId'] } },
    'mcbu-interest': { label: 'MCBU interest (amount, MCBU continuity, loan match)', hint: 'Rows in the date range that have MCBU interest. You can fix the row\'s MCBU (only when it is the loan\'s newest saved row, together with the loan\'s MCBU) and the loan\'s interest record. A wrong interest AMOUNT is list-only: review it in the editor.', fixable: true, needsDates: true, allow: { cashCollections: ['mcbu'], loans: ['mcbu', 'mcbuInterest'] } },
    'loan-fees': { label: 'Loan fees: release-day row vs loan (per loan officer)', hint: 'Loans released in the date range. The LOR and DCS read the fees (admission, LRF, CBHB, AD HOS, passbook, picture) from the loan\'s release-day row. Fix copies the loan\'s fee onto that row. A loan that differs from today\'s fee rules is listed only. Pick one loan officer.', fixable: true, needsDates: true, requiresLo: true, unit: 'loans', allow: { cashCollections: FEE_FIELDS } },
    // other transactions (not tied to a loan): list only, branch + dates. Open the record in Support Tools > Other transactions to fix.
    'fund-transfer': { label: 'Fund transfers: amount, branches, status', hint: 'Fund transfers of the branch in the date range with a zero or negative amount, the same giving and receiving branch, a missing branch, or an approved status while a side is still pending / rejected.', fixable: false, needsDates: true, other: true, unit: 'fund transfers', allow: {} },
    'client-transfer': { label: 'Client transfers: groups and branches', hint: 'Client transfers whose source or target group is missing, is the same group, or does not belong to the branch it names.', fixable: false, needsDates: true, other: true, unit: 'client transfers', allow: {} },
    'management-balance': { label: 'Management transactions: running balance', hint: 'Lines of the management accounts whose total balance does not follow the previous line (balance +/- the debit or credit), or that are negative / have both debit and credit.', fixable: false, needsDates: true, other: true, unit: 'management lines', allow: {} },
};

const has = (v) => v !== null && v !== undefined && v !== '';
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const same = (a, b) => String(a ?? '') === String(b ?? '');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const day = (d) => (d ? String(d).slice(0, 10) : '');

// who / where / when are what the page shows on the card (record owner, group, date); label is the one-line fallback
const finding = (o) => ({ key: `${o.entity}:${o.id}:${o.field}`, fixable: false, severity: 'warning', ...o });

export function evalLoanNames({ loans, clientsById }) {
    const out = [];
    for (const l of loans) {
        const c = clientsById[l.clientId];
        if (!c || !has(l.fullName) || !has(c.fullName)) continue;
        if (norm(l.fullName) !== norm(c.fullName)) out.push(finding({ entity: 'loans', id: l._id, field: 'fullName', current: l.fullName, expected: c.fullName, clientId: l.clientId, loanId: l._id, groupId: l.groupId, who: l.fullName, where: l.groupName, label: `${l.groupName ?? ''} · slot ${l.slotNo ?? '—'} · cycle ${l.loanCycle ?? '—'}`, message: 'Loan name differs from the client name.', fixable: true }));
    }
    return out;
}

export function evalLoanIds({ loans, groupsById }) {
    const out = [];
    for (const l of loans) {
        const g = groupsById[l.groupId];
        const base = { entity: 'loans', id: l._id, clientId: l.clientId, loanId: l._id, groupId: l.groupId, who: l.fullName, where: l.groupName, label: `${l.fullName ?? ''} · ${l.groupName ?? ''} · slot ${l.slotNo ?? '—'}` };
        if (!g) { out.push(finding({ ...base, field: 'groupId', severity: 'error', current: l.groupId ?? null, expected: null, message: 'The loan\'s group could not be found.' })); continue; }
        if (has(g.branchId) && !same(l.branchId, g.branchId)) out.push(finding({ ...base, field: 'branchId', severity: 'error', current: l.branchId ?? null, expected: g.branchId, message: 'Loan branch does not match its group\'s branch.', fixable: true }));
        if (has(g.loanOfficerId) && !same(l.loId, g.loanOfficerId)) out.push(finding({ ...base, field: 'loId', severity: 'error', current: l.loId ?? null, expected: g.loanOfficerId, message: 'Loan officer does not match its group\'s loan officer.', fixable: true }));
    }
    return out;
}

/** clients: clients that have an active/pending loan; openLoanByClient: that loan */
export function evalClientIds({ clients, openLoanByClient, groupsById }) {
    const out = [];
    for (const c of clients) {
        const loan = openLoanByClient[c._id];
        const g = loan ? groupsById[loan.groupId] : null;
        if (!g) continue;
        const base = { entity: 'client', id: c._id, clientId: c._id, loanId: loan._id, groupId: g._id, who: c.fullName, where: loan.groupName, label: `${c.fullName ?? ''} · ${loan.groupName ?? ''}` };
        if (!same(c.groupId, g._id)) out.push(finding({ ...base, field: 'groupId', severity: 'error', current: c.groupId ?? null, expected: g._id, message: 'Client group differs from the group of their loan.', fixable: true }));
        if (has(g.branchId) && !same(c.branchId, g.branchId)) out.push(finding({ ...base, field: 'branchId', severity: 'error', current: c.branchId ?? null, expected: g.branchId, message: 'Client branch differs from the group\'s branch.', fixable: true }));
        if (has(g.loanOfficerId) && !same(c.loId, g.loanOfficerId)) out.push(finding({ ...base, field: 'loId', severity: 'error', current: c.loId ?? null, expected: g.loanOfficerId, message: 'Client loan officer differs from the group\'s loan officer.', fixable: true }));
    }
    return out;
}

export function evalRowIds({ rows, loansById, groupsById }) {
    const out = [];
    for (const r of rows) {
        const loan = loansById[r.loanId];
        const g = loan ? groupsById[loan.groupId] : null;
        if (!g) continue;
        const base = { entity: 'cashCollections', id: r._id, rowId: r._id, clientId: r.clientId, loanId: r.loanId, groupId: g._id, who: loan.fullName, where: loan.groupName, when: day(r.dateAdded), label: `${day(r.dateAdded)} · ${loan.fullName ?? ''} · ${loan.groupName ?? ''}` };
        if (!same(r.groupId, g._id)) out.push(finding({ ...base, field: 'groupId', severity: 'error', current: r.groupId ?? null, expected: g._id, message: 'Row group differs from the loan\'s group.', fixable: true }));
        if (has(g.branchId) && !same(r.branchId, g.branchId)) out.push(finding({ ...base, field: 'branchId', severity: 'error', current: r.branchId ?? null, expected: g.branchId, message: 'Row branch differs from the group\'s branch.', fixable: true }));
        if (has(g.loanOfficerId) && !same(r.loId, g.loanOfficerId)) out.push(finding({ ...base, field: 'loId', severity: 'error', current: r.loId ?? null, expected: g.loanOfficerId, message: 'Row loan officer differs from the group\'s loan officer.', fixable: true }));
    }
    return out;
}

/**
 * rows: rows in the range that carry MCBU interest. clientRowsByClient: each client's rows for the year (all loans).
 * Same rules as the single-row Analyze (checkMcbuInterest); list only, nothing here is fixable in bulk.
 */
export function evalMcbuInterest({ rows, clientRowsByClient, loansById, prevLoansById = {}, rate = DEFAULT_RATE }) {
    const out = [];
    const SAVED = ['active', 'completed', 'closed'];
    for (const row of rows) {
        const loan = loansById[row.loanId];
        if (!loan) continue;
        const sameLoan = (clientRowsByClient[row.clientId] ?? []).filter((r) => r.loanId === row.loanId && r.draft !== true && SAVED.includes(r.status) && day(r.dateAdded) < day(row.dateAdded));
        const prevRow = sameLoan.sort((a, b) => day(b.dateAdded).localeCompare(day(a.dateAdded)))[0] ?? null;
        const prevLoan = row.prevLoanId ? prevLoansById[row.prevLoanId] ?? null : null;
        // the row's MCBU can only be corrected safely when no later saved row of the loan builds on it
        const isLatest = !(clientRowsByClient[row.clientId] ?? []).some((r) => r.loanId === row.loanId && r._id !== row._id && r.draft !== true && SAVED.includes(r.status) && day(r.dateAdded) >= day(row.dateAdded));
        for (const i of checkMcbuInterest({ row, prevRow, loan, prevLoan, clientRows: clientRowsByClient[row.clientId] ?? [], rate })) {
            if (i.severity === 'info') continue;
            const f = { ...i, key: `${i.entity}:${i.id}:${i.rule ?? i.field}`, rowId: row._id, clientId: row.clientId, loanId: row.loanId, groupId: loan.groupId, who: loan.fullName, where: loan.groupName, when: day(row.dateAdded), label: `${day(row.dateAdded)} · ${loan.fullName ?? ''} · ${loan.groupName ?? ''}`, fixable: false };
            if (i.rule === 'mcbuInterest.mcbu-continuity') {
                if (isLatest) {
                    f.fixable = true;
                    // the loan carries the latest row's MCBU: fix it with the row when they agree today
                    if (Math.abs(num(loan.mcbu) - num(row.mcbu)) <= 0.005) f.also = [{ entity: 'loans', id: loan._id, field: 'mcbu', current: loan.mcbu ?? null, expected: i.expected }];
                } else f.notFixableWhy = 'A later row of this loan builds on this MCBU: fix it in the editor.';
            } else if (i.rule === 'loans.mcbuInterest.row-mismatch') f.fixable = true;
            else f.notFixableWhy = 'Review the amount in the editor (changing it also moves later rows and the loan MCBU).';
            out.push(finding(f));
        }
    }
    return out;
}

/** Is this finding one the given check may apply in bulk? (server allow-list; the client's word is never enough) */
export const isAllowedFix = (check, entity, field) => !!BULK_CHECKS[check]?.fixable && (BULK_CHECKS[check].allow[entity] ?? []).includes(field);

// ── other transactions (pure) ────────────────────────────────────────────────────────────
const LATE_OK = ['approved', 'completed', 'success', 'done'];
const isDone = (v) => LATE_OK.includes(String(v ?? '').toLowerCase());

export function evalFundTransfers({ rows, branchName = {} }) {
    const out = [];
    for (const r of rows) {
        if (r.deleted === true) continue;
        const base = { entity: 'fund_transfer', id: r._id, who: r.transactionCode, where: `${branchName[r.giverBranchId] ?? '?'} → ${branchName[r.receiverBranchId] ?? '?'}`, when: day(r.insertedDate), manual: true, notFixableWhy: 'Open it in Support Tools > Other transactions to correct it.' };
        const f = (field, message, severity = 'warning') => out.push(finding({ ...base, field, severity, message, label: `${base.who ?? r._id} · ${message}` }));
        if (!(num(r.amount) > 0)) f('amount', `Amount is ${num(r.amount)}.`, 'error');
        if (!r.giverBranchId || !r.receiverBranchId) f('receiverBranchId', 'A branch is missing on this transfer.', 'error');
        else if (r.giverBranchId === r.receiverBranchId) f('receiverBranchId', 'The giving and the receiving branch are the same.', 'error');
        if (isDone(r.status) && (!isDone(r.giverApprovalStatus ?? r.status) || !isDone(r.receiverApprovalStatus ?? r.status))) f('status', `Status is ${r.status} but a side is ${!isDone(r.giverApprovalStatus ?? r.status) ? 'giver ' + r.giverApprovalStatus : 'receiver ' + r.receiverApprovalStatus}.`);
    }
    return out;
}

export function evalClientTransfers({ rows, groupsById, branchName = {}, clientName = {} }) {
    const out = [];
    for (const r of rows) {
        const base = { entity: 'transferClients', id: r._id, who: clientName[r.selectedClientId] ?? r.selectedClientId, where: `${branchName[r.sourceBranchId] ?? '?'} → ${branchName[r.targetBranchId] ?? '?'}`, when: day(r.dateAdded), notFixableWhy: 'Open it in Support Tools > Other transactions to correct it.' };
        const f = (field, message, severity = 'error') => out.push(finding({ ...base, field, severity, message, label: `${base.who ?? r._id} · ${message}` }));
        const sg = groupsById[r.sourceGroupId]; const tg = groupsById[r.targetGroupId];
        if (r.sourceGroupId && !sg) f('sourceGroupId', 'The source group could not be found.');
        if (r.targetGroupId && !tg) f('targetGroupId', 'The target group could not be found.');
        if (r.sourceGroupId && r.sourceGroupId === r.targetGroupId) f('targetGroupId', 'The source and the target group are the same.', 'warning');
        if (sg && has(sg.branchId) && r.sourceBranchId && sg.branchId !== r.sourceBranchId) f('sourceBranchId', `The source group ${sg.name} belongs to another branch.`);
        if (tg && has(tg.branchId) && r.targetBranchId && tg.branchId !== r.targetBranchId) f('targetBranchId', `The target group ${tg.name} belongs to another branch.`);
    }
    return out;
}

/** rows: management lines of ONE branch in the range. Continuity is judged against the line before it (the page loads one line before `from`). */
export function evalManagementBalance({ rows, branchName = {} }) {
    const out = [];
    const groups = {};
    rows.forEach((r) => { (groups[`${r.branch_id}|${r.account_id ?? ''}`] ??= []).push(r); });
    for (const list of Object.values(groups)) {
        list.sort((a, b) => String(a.date_added).localeCompare(String(b.date_added)) || String(a._id).localeCompare(String(b._id)));
        // the sign convention (credit adds / debit adds) is whichever one most lines already follow
        let credits = 0; let debits = 0;
        for (let i = 1; i < list.length; i += 1) {
            const d = num(list[i - 1].total_balance); const step = num(list[i].credit) - num(list[i].debit);
            if (Math.abs(d + step - num(list[i].total_balance)) <= 0.01) credits += 1;
            if (Math.abs(d - step - num(list[i].total_balance)) <= 0.01) debits += 1;
        }
        const sign = debits > credits ? -1 : 1;
        list.forEach((r, i) => {
            const base = { entity: 'management_transactions', id: r._id, who: r.transaction_type, where: branchName[r.branch_id] ?? r.branch_id, when: day(r.date_added), notFixableWhy: 'Open it in Support Tools > Other transactions to correct it.' };
            const f = (field, message, current, expected, severity = 'warning') => out.push(finding({ ...base, field, severity, message, current, expected, label: `${base.who ?? r._id} · ${message}` }));
            if (num(r.debit) > 0 && num(r.credit) > 0) f('debit', 'The line has both a debit and a credit.', r.debit, null);
            if (num(r.total_balance) < 0) f('total_balance', 'The total balance is negative.', r.total_balance, null);
            if (i > 0) {
                const exp = Math.round((num(list[i - 1].total_balance) + sign * (num(r.credit) - num(r.debit))) * 100) / 100;
                if (Math.abs(exp - num(r.total_balance)) > 0.01) f('total_balance', `Total balance should follow the previous line: expected ${exp}, found ${num(r.total_balance)}.`, r.total_balance, exp);
            }
        });
    }
    return out;
}
