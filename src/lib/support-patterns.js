// src/lib/support-patterns.js  (pure)
// "What does support fix, and how?" — aggregates support_edits rows (the trail) for the Fix patterns page.
const MIN_UNCOVERED = 3; // a field fixed by hand at least this often, never from Analyze => candidate for a new Analyze rule
const show = (v) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? (v.label ?? v.value ?? JSON.stringify(v)) : String(v));
const isNum = (v) => v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v)) && typeof v !== 'boolean' && typeof v !== 'object';
const bump = (m, k, init) => { if (!m.has(k)) m.set(k, init()); return m.get(k); };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

export function summarizeEdits(edits, { topPairs = 5 } = {}) {
    const fields = new Map(); const rules = new Map(); const users = new Map(); const branches = new Map(); const days = new Map();
    const sources = { manual: 0, analyze: 0, 'loan-sync': 0, 'bulk-analyze': 0, restore: 0, revert: 0 };
    let fieldChanges = 0;

    for (const e of edits) {
        const src = e.fix_source ?? 'manual';
        sources[src] = (sources[src] ?? 0) + 1;
        const u = bump(users, e.user_id, () => ({ user_id: e.user_id, user_name: e.user_name, edits: 0, suggested: 0 }));
        u.edits++; if (e.fix_meta && Object.keys(e.fix_meta).length) u.suggested++;
        if (e.branch_id) bump(branches, e.branch_id, () => ({ branch_id: e.branch_id, edits: 0 })).edits++;
        const d = String(e.edited_at ?? '').slice(0, 10);
        if (d) days.set(d, (days.get(d) ?? 0) + 1);

        for (const c of e.changes ?? []) {
            if (!c?.field || String(c.field).startsWith('(')) continue; // restore / revert pseudo-changes
            fieldChanges++;
            const key = `${e.entity_type}.${c.field}`;
            const f = bump(fields, key, () => ({ key, entity: e.entity_type, field: c.field, edits: 0, manual: 0, suggested: 0, accepted: 0, pairs: new Map(), deltaSum: 0, deltaN: 0, rules: new Set() }));
            f.edits++;
            const m = e.fix_meta?.[c.field];
            if (m) {
                f.suggested++; if (m.accepted) f.accepted++;
                if (m.rule) { f.rules.add(m.rule); const r = bump(rules, m.rule, () => ({ rule: m.rule, uses: 0, accepted: 0 })); r.uses++; if (m.accepted) r.accepted++; }
            } else f.manual++;
            const p = bump(f.pairs, `${show(c.before)}→${show(c.after)}`, () => ({ before: show(c.before), after: show(c.after), count: 0 }));
            p.count++;
            if (isNum(c.before) && isNum(c.after)) { f.deltaSum += Number(c.after) - Number(c.before); f.deltaN++; }
        }
    }

    const byField = [...fields.values()].map((f) => ({
        key: f.key, entity: f.entity, field: f.field, edits: f.edits, manual: f.manual, suggested: f.suggested,
        acceptedRate: pct(f.accepted, f.suggested), avgDelta: f.deltaN ? Math.round((f.deltaSum / f.deltaN) * 100) / 100 : null,
        rules: [...f.rules], topPairs: [...f.pairs.values()].sort((a, b) => b.count - a.count).slice(0, topPairs),
    })).sort((a, b) => b.edits - a.edits);

    return {
        totals: { edits: edits.length, fieldChanges, users: users.size, sources },
        byField,
        byRule: [...rules.values()].map((r) => ({ ...r, acceptedRate: pct(r.accepted, r.uses) })).sort((a, b) => b.uses - a.uses),
        // fixed by hand again and again and Analyze never suggested it: worth a new Analyze rule
        uncovered: byField.filter((f) => f.manual >= MIN_UNCOVERED && f.suggested === 0),
        byUser: [...users.values()].sort((a, b) => b.edits - a.edits),
        byBranch: [...branches.values()].sort((a, b) => b.edits - a.edits),
        byDay: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, edits]) => ({ day, edits })),
    };
}
