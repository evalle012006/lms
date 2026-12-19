// src/lib/support-case-stats.js  (pure)
// Two things about reported cases: is a new case a duplicate of one already logged, and what do the cases of a period say per branch / loan officer.
const day = (d) => String(d ?? '').slice(0, 10);
const dayDiff = (a, b) => Math.abs(Math.round((Date.parse(`${day(a)}T00:00:00Z`) - Date.parse(`${day(b)}T00:00:00Z`)) / 86400000));
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Which existing cases does a new one repeat?
 *  same   = the same loan (or, with no loan, the same group + client name) on the same day for the same concern
 *  recent = the same loan and concern on another day within `windowDays` (a repeat problem, worth a look, not a block)
 * Cancelled cases never count.
 */
export function classifyCases(existing, cand, windowDays = 14) {
    const same = []; const recent = [];
    for (const c of existing ?? []) {
        if (!c || c.status === 'cancelled' || c._id === cand._id) continue;
        if (c.concern_type !== cand.concern) continue;
        const sameWho = cand.loanId && c.loan_id ? c.loan_id === cand.loanId
            : cand.clientId && c.client_id ? c.client_id === cand.clientId
            : norm(c.branch_code) === norm(cand.branchCode) && norm(c.group_name) === norm(cand.group) && norm(c.client_name) === norm(cand.client);
        if (!sameWho) continue;
        if (day(c.case_date) === day(cand.date)) same.push(c);
        else if (c.case_date && cand.date && dayDiff(c.case_date, cand.date) <= windowDays) recent.push(c);
    }
    return { same, recent };
}

/**
 * Per branch (by:'branch') or per loan officer (by:'lo') summary of the cases in a period.
 * Returns { rows, totals, repeats }. rows: one per key with counts per status and concern, days to close, the oldest open case.
 */
const DONE = ['done', 'resolved', 'closed'];
const OPENISH = ['open', 'in-progress', 'waiting', 'escalated'];
export function summariseCases(cases, { by = 'branch', now = new Date() } = {}) {
    const keyOf = (c) => (by === 'lo' ? `${c.branch_code ?? ''}|${c.lo_name || '(no loan officer)'}` : (c.branch_code || '(no branch)'));
    const labelOf = (c) => (by === 'lo' ? `${c.lo_name || '(no loan officer)'}` : `${c.branch_code || '(no branch)'}${c.branch_name ? ` · ${c.branch_name}` : ''}`);
    const map = new Map();
    const totals = { total: 0, open: 0, done: 0, cancelled: 0, notHandled: 0, byConcern: {} };
    for (const c of cases ?? []) {
        const k = keyOf(c);
        if (!map.has(k)) map.set(k, { key: k, label: labelOf(c), branchCode: c.branch_code ?? '', total: 0, open: 0, done: 0, cancelled: 0, notHandled: 0, byConcern: {}, closeHours: [], oldestOpenDays: 0 });
        const r = map.get(k);
        const st = c.status === 'not-handled' ? 'notHandled' : DONE.includes(c.status) ? 'done' : OPENISH.includes(c.status) ? 'open' : c.status; // tickets add in-progress / resolved / closed ...
        for (const t of [r, totals]) { t.total += 1; if (st in t) t[st] += 1; t.byConcern[c.concern_type ?? 'other'] = (t.byConcern[c.concern_type ?? 'other'] ?? 0) + 1; }
        if (DONE.includes(c.status) && (c.closed_at || c.resolved_at) && c.created_at) { const h = (Date.parse(c.closed_at || c.resolved_at) - Date.parse(c.created_at)) / 3600000; if (Number.isFinite(h) && h >= 0) r.closeHours.push(h); }
        if (OPENISH.includes(c.status) && c.created_at) r.oldestOpenDays = Math.max(r.oldestOpenDays, Math.floor((now - new Date(c.created_at)) / 86400000));
    }
    const rows = [...map.values()].map((r) => ({ ...r, avgCloseHours: r.closeHours.length ? Math.round((r.closeHours.reduce((a, b) => a + b, 0) / r.closeHours.length) * 10) / 10 : null, closeHours: undefined })).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    // the same client reported again and again: the real problem is probably not the data
    const per = new Map();
    for (const c of cases ?? []) {
        if (c.status === 'cancelled') continue;
        const k = c.loan_id || c.client_id || `${c.branch_code}|${norm(c.client_name)}`;
        if (!norm(c.client_name) && !c.loan_id && !c.client_id) continue;
        if (!per.has(k)) per.set(k, { client: c.client_name || '(unnamed)', branchCode: c.branch_code ?? '', group: c.group_name ?? '', n: 0, concerns: new Set() });
        const p = per.get(k); p.n += 1; p.concerns.add(c.concern_type);
    }
    const repeats = [...per.values()].filter((p) => p.n >= 2).map((p) => ({ ...p, concerns: [...p.concerns] })).sort((a, b) => b.n - a.n).slice(0, 10);
    return { rows, totals, repeats };
}
