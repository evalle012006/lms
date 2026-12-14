// src/lib/support-adjust.js  (pure, shared by the page and the API)
// "Batch adjust": the same operations on many records, over one or several fields at once.
//   add / subtract  a fixed amount (money and whole-number fields)
//   set             a value (any editable, non-hidden field)
// The server recomputes every result from the CURRENT value, so the browser never decides what gets saved.
import { ENTITIES, normalizeValue } from './support-edit-config';

export const ADJUST_ENTITIES = ['loans', 'cashCollections'];
export const MODES = ['add', 'subtract', 'set'];
export const MAX_OPS = 8;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isNumeric = (d) => d.type === 'money' || d.type === 'int';

/** Every field the support may adjust on this record type (the same list the single editor shows, minus the hidden ids). */
export function adjustableFields(entity) {
    return Object.entries(ENTITIES[entity]?.fields ?? {})
        .filter(([, d]) => !d.hidden)
        .map(([name, d]) => ({ name, label: d.label, type: d.type, numeric: isNumeric(d), allowNegative: !!d.allowNegative, nullable: !!d.nullable, options: d.options ?? null }));
}

/** Check the operations the user built. Returns { ok, error?, ops } where ops are cleaned copies. */
export function validateOps(entity, ops) {
    if (!ADJUST_ENTITIES.includes(entity)) return { ok: false, error: 'Batch adjust works on loans and cash collections.' };
    if (!Array.isArray(ops) || !ops.length) return { ok: false, error: 'Add at least one field to change.' };
    if (ops.length > MAX_OPS) return { ok: false, error: `Change at most ${MAX_OPS} fields at a time.` };
    const defs = ENTITIES[entity].fields;
    const seen = new Set(); const clean = [];
    for (const op of ops) {
        const def = defs[op?.field];
        if (!def || def.hidden) return { ok: false, error: `“${op?.field ?? ''}” cannot be changed here.` };
        if (seen.has(op.field)) return { ok: false, error: `${def.label} is listed twice.` };
        seen.add(op.field);
        if (!MODES.includes(op.mode)) return { ok: false, error: `Pick how to change ${def.label}.` };
        if (op.mode !== 'set') {
            if (!isNumeric(def)) return { ok: false, error: `${def.label} is not a number, so it can only be set to a value.` };
            const v = Number(op.value);
            if (op.value === '' || op.value === null || op.value === undefined || !Number.isFinite(v) || v <= 0) return { ok: false, error: `${def.label}: enter an amount greater than 0 (use Subtract to take away).` };
            if (def.type === 'int' && !Number.isInteger(v)) return { ok: false, error: `${def.label} must be a whole number.` };
            clean.push({ field: op.field, mode: op.mode, value: v });
        } else {
            const raw = op.value;
            if (isNumeric(def)) {
                const v = Number(raw);
                if (raw === '' || raw === null || raw === undefined || !Number.isFinite(v)) return { ok: false, error: `${def.label}: enter the number to set.` };
                if (def.type === 'int' && !Number.isInteger(v)) return { ok: false, error: `${def.label} must be a whole number.` };
                if (v < 0 && !def.allowNegative) return { ok: false, error: `${def.label} cannot be negative.` };
                clean.push({ field: op.field, mode: 'set', value: v });
            } else if (def.type === 'enum') {
                if (!def.options.includes(raw)) return { ok: false, error: `${def.label}: pick one of the listed values.` };
                clean.push({ field: op.field, mode: 'set', value: raw });
            } else if (def.type === 'bool') {
                if (raw !== true && raw !== false && raw !== 'true' && raw !== 'false') return { ok: false, error: `${def.label}: pick yes or no.` };
                clean.push({ field: op.field, mode: 'set', value: raw === true || raw === 'true' });
            } else if (def.type === 'date') {
                if (raw === '' || raw === null) { if (!def.nullable) return { ok: false, error: `${def.label} cannot be empty.` }; clean.push({ field: op.field, mode: 'set', value: null }); } else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw))) return { ok: false, error: `${def.label}: use a date like 2026-12-14.` }; else clean.push({ field: op.field, mode: 'set', value: String(raw) });
            } else { // text / remarks
                const v = raw === null || raw === undefined ? '' : String(raw).trim();
                if (v === '' && !def.nullable && def.type !== 'text') return { ok: false, error: `${def.label} cannot be empty.` };
                clean.push({ field: op.field, mode: 'set', value: v === '' && def.nullable ? null : v });
            }
        }
    }
    return { ok: true, ops: clean };
}

/**
 * What one record becomes. `proposed` has ONLY the fields that really change; `problems` lists operations that cannot be done
 * (e.g. subtracting more than the field holds). Numbers are computed from the record's current values.
 */
export function planRecord(entity, before, ops) {
    const defs = ENTITIES[entity].fields;
    const proposed = {}; const problems = [];
    for (const op of ops) {
        const def = defs[op.field];
        if (op.mode === 'set') { proposed[op.field] = op.value; continue; }
        const cur = Number(before?.[op.field] ?? 0);
        const next = round2(op.mode === 'add' ? cur + op.value : cur - op.value);
        if (next < 0 && !def.allowNegative) { problems.push(`${def.label} would go below 0 (${cur} − ${op.value}).`); continue; }
        proposed[op.field] = def.type === 'int' ? Math.round(next) : next;
    }
    return { proposed, problems };
}

export const describeOp = (entity, op) => {
    const def = ENTITIES[entity].fields[op.field];
    return op.mode === 'add' ? `${def.label} + ${op.value}` : op.mode === 'subtract' ? `${def.label} − ${op.value}` : `${def.label} = ${op.value === null ? '(empty)' : String(op.value)}`;
};
export { normalizeValue };

// ── what a changed collection does to the balances ────────────────────────────────────────────────────────────
// A row's mcbuCol / csfCollection / paymentCollection feed its own balances (mcbu, csf, loanBalance = balance AFTER that day), and
// the loan carries the newest row's balances. The editor asks before touching them, so the effects are computed here.
export const COLLECTION_EFFECTS = {
    mcbuCol:           { field: 'mcbu',        sign: 1 },
    csfCollection:     { field: 'csf',         sign: 1 },
    paymentCollection: { field: 'loanBalance', sign: -1 },
};
export const HISTORY_FIELDS = ['paymentCollection', 'excess', 'remarks', 'advanceDays']; // the changes that also update the row's history (see support-history)

/** Row balance lines for the collection fields in `proposed`. A balance the user also set himself is left as he set it. */
export function cascadeFor(before, proposed) {
    const defs = ENTITIES.cashCollections.fields;
    const lines = []; const problems = [];
    for (const [src, eff] of Object.entries(COLLECTION_EFFECTS)) {
        if (!(src in proposed) || eff.field in proposed) continue;
        const delta = round2(Number(proposed[src] ?? 0) - Number(before?.[src] ?? 0));
        if (!delta) continue;
        const was = Number(before?.[eff.field] ?? 0);
        const change = round2(eff.sign * delta);
        const after = round2(was + change);
        if (after < 0) { problems.push(`${defs[eff.field].label} would go below 0 (${was} ${change < 0 ? '−' : '+'} ${Math.abs(change)}).`); continue; }
        lines.push({ field: eff.field, before: was, after, delta: change, because: src });
    }
    return { lines, problems };
}

/** The same amounts on the loan (only for the loan's newest saved row). */
export function loanCascade(loan, rowLines) {
    const defs = ENTITIES.loans.fields;
    const lines = []; const problems = [];
    for (const l of rowLines) {
        const was = Number(loan?.[l.field] ?? 0);
        const after = round2(was + l.delta);
        if (after < 0) { problems.push(`Loan ${defs[l.field].label} would go below 0 (${was} ${l.delta < 0 ? '−' : '+'} ${Math.abs(l.delta)}).`); continue; }
        lines.push({ field: l.field, before: was, after, delta: l.delta, because: l.because });
    }
    return { lines, problems };
}
