// src/lib/support-loan-fees.js  (pure)
// Release-day fees (admission, LRF, CBHB, AD HOS, passbook, picture) and why they may not show in the LOR / DCS.
// Rules are the ones the loan screens use when a loan is created (AddLoanPage / AddUpdateLoanDrawer):
//   cycle 1 : admission, CBHB, AD HOS, passbook, picture = the settings amounts; LRF = principal x LRF rate
//   cycle 2+: admission = 0, picture = 0; LRF, CBHB, AD HOS, passbook as above
// The fees live on the LOAN; when the loan is approved / released they are copied onto its first collection row
// (the release-day row, or the old loan's pay-off row on a reloan). The LOR and the DCS read that ROW.
export const FEE_FIELDS = ['admissionCollection', 'lrfCollection', 'cbhbCollection', 'addHospitalization', 'otherPassbookCollection', 'otherPictureCollection'];
export const FEE_LABEL = { admissionCollection: 'Admission', lrfCollection: 'LRF', cbhbCollection: 'CBHB', addHospitalization: 'AD HOS', otherPassbookCollection: 'Passbook', otherPictureCollection: 'Picture' };
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (v) => Math.round(num(v) * 100) / 100;
const same = (a, b) => Math.abs(num(a) - num(b)) <= 0.01;
const day = (d) => String(d ?? '').slice(0, 10);

export function expectedFees({ loanCycle, principalLoan, settings }) {
    const s = settings ?? {};
    const first = !(num(loanCycle) > 1);
    return {
        admissionCollection: first ? r2(s.admissionFee) : 0,
        lrfCollection: r2(num(principalLoan) * num(s.lrfRate)),
        cbhbCollection: r2(s.cbhbFee),
        addHospitalization: r2(s.addHospitalization),
        otherPassbookCollection: r2(s.otherPassbookFee),
        otherPictureCollection: first ? r2(s.otherPictureFee) : 0,
    };
}

/** The row that carries the release-day fees: the loan's oldest saved or pending row. rows: any order. */
export function releaseRow(rows) {
    const list = (rows ?? []).filter((r) => r && r.status !== 'reject');
    return list.sort((a, b) => day(a.dateAdded).localeCompare(day(b.dateAdded)) || String(a.timeAdded ?? '').localeCompare(String(b.timeAdded ?? '')))[0] ?? null;
}

/**
 * Returns { expected, row, findings, table }.
 * findings: { rule, entity, id, field, current, expected, severity, message, fixable }
 *   - rule 'row-vs-loan': the release row differs from the loan -> LOR / DCS show the wrong fee. Fix: copy the loan's value onto the row.
 *   - rule 'loan-vs-rules': the loan differs from the fee rules (settings may have been different when it was created). Review first.
 */
export function checkLoanFees({ loan, rows, settings }) {
    const expected = expectedFees({ loanCycle: loan.loanCycle, principalLoan: loan.principalLoan, settings });
    const row = releaseRow(rows);
    const findings = [];
    const table = FEE_FIELDS.map((f) => ({ field: f, label: FEE_LABEL[f], rule: expected[f], loan: num(loan[f]), row: row ? num(row[f]) : null }));
    if (!row) {
        if (loan.status !== 'pending') findings.push({ rule: 'no-row', entity: 'loans', id: loan._id, field: null, severity: 'error', fixable: false, message: 'The loan has no collection row at all, so the fees cannot show in the LOR or the DCS. This needs a developer.' });
        return { expected, row: null, findings, table };
    }
    for (const f of FEE_FIELDS) {
        if (!same(row[f], loan[f])) findings.push({ rule: 'row-vs-loan', entity: 'cashCollections', id: row._id, field: f, current: num(row[f]), expected: num(loan[f]), severity: 'error', fixable: true, message: `${FEE_LABEL[f]} on the ${day(row.dateAdded)} row is ${num(row[f])} but the loan says ${num(loan[f])}.` });
    }
    for (const f of FEE_FIELDS) {
        if (!same(loan[f], expected[f])) findings.push({ rule: 'loan-vs-rules', entity: 'loans', id: loan._id, field: f, current: num(loan[f]), expected: expected[f], severity: 'warning', fixable: true, message: `${FEE_LABEL[f]} on the loan is ${num(loan[f])}; the rules for cycle ${num(loan.loanCycle) || 1} give ${expected[f]}. Check first: the fee settings may have been different when the loan was created.` });
    }
    return { expected, row, findings, table };
}

/**
 * Bulk form of checkLoanFees: one entry per loan with its release row. Findings use the bulk-check shape.
 *   row-vs-loan  -> fixable (copy the loan's fee onto the release row: what makes it show in the LOR / DCS)
 *   loan-vs-rules-> list only (the fee settings may have been different when the loan was created)
 *   no-row       -> list only (a released loan without any collection row needs a developer)
 * @param {{ loans: object[], releaseRows: Record<string, object>, settings: object }} input releaseRows keyed by loanId
 */
export function evalLoanFees({ loans, releaseRows, settings }) {
    const out = [];
    for (const loan of loans) {
        const row = releaseRows[loan._id] ?? null;
        const who = { clientId: loan.clientId, loanId: loan._id, groupId: loan.groupId, who: loan.fullName, where: loan.groupName };
        const res = checkLoanFees({ loan, rows: row ? [row] : [], settings });
        for (const f of res.findings) {
            const field = f.field ?? 'loanId';
            const base = { ...who, entity: f.entity, id: f.id, field, current: f.current ?? null, expected: f.expected ?? null, severity: f.severity, message: f.message, rule: `fees.${f.rule}`, when: row ? day(row.dateAdded) : day(loan.dateGranted) };
            out.push({ key: `${f.entity}:${f.id}:${field}`, ...base, rowId: f.entity === 'cashCollections' ? f.id : undefined, label: `${loan.fullName ?? ''} · ${loan.groupName ?? ''} · slot ${loan.slotNo ?? '—'}`,
                fixable: f.rule === 'row-vs-loan', notFixableWhy: f.rule === 'row-vs-loan' ? undefined : f.rule === 'no-row' ? 'The loan has no collection row: this needs a developer.' : 'Check the fee settings of that time first, then fix it in Manual Editor if it is really wrong.' });
        }
    }
    return out;
}
