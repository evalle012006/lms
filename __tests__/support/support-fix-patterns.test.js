import { buildFixMeta } from '../../src/lib/support-fix-meta';
import { summarizeEdits } from '../../src/lib/support-patterns';
import { ENTITIES } from '../../src/lib/support-edit-config';

const defs = ENTITIES.loans.fields;

describe('buildFixMeta', () => {
    test('no suggestion info => manual', () => {
        expect(buildFixMeta([{ field: 'loanBalance', before: 1, after: 2 }], undefined, defs)).toEqual({ fix_source: 'manual', fix_meta: null });
    });
    test('accepted when the saved value equals the suggestion (numeric compare, not string)', () => {
        const r = buildFixMeta([{ field: 'loanBalance', before: 100, after: 50 }], { source: 'analyze', fields: { loanBalance: { rule: 'loans.loanBalance', suggested: '50.00' } } }, defs);
        expect(r.fix_source).toBe('analyze');
        expect(r.fix_meta.loanBalance).toMatchObject({ rule: 'loans.loanBalance', accepted: true });
    });
    test('edited after the suggestion => accepted false, suggestion kept', () => {
        const r = buildFixMeta([{ field: 'loanBalance', before: 100, after: 60 }], { source: 'analyze', fields: { loanBalance: { rule: 'r', suggested: 50 } } }, defs);
        expect(r.fix_meta.loanBalance).toMatchObject({ accepted: false, suggested: 50 });
    });
    test('suggestions for fields that were not saved, unknown sources and junk are ignored', () => {
        expect(buildFixMeta([{ field: 'mcbu', before: 1, after: 2 }], { source: 'analyze', fields: { loanBalance: { suggested: 1 } } }, defs)).toEqual({ fix_source: 'manual', fix_meta: null });
        expect(buildFixMeta([{ field: 'mcbu', before: 1, after: 2 }], { source: 'hacked', fields: { mcbu: { suggested: 2 } } }, defs).fix_source).toBe('manual');
        expect(buildFixMeta([{ field: 'mcbu', before: 1, after: 2 }], { source: 'analyze', fields: null }, defs).fix_source).toBe('manual');
    });
});

describe('summarizeEdits', () => {
    const e = (over) => ({ _id: Math.random(), edited_at: '2026-12-01T03:00:00Z', user_id: 'u1', user_name: 'Ana', entity_type: 'loans', branch_id: 'b1', fix_source: 'manual', fix_meta: null, changes: [], ...over });
    const edits = [
        e({ changes: [{ field: 'loanBalance', before: 500, after: 0 }] }),
        e({ changes: [{ field: 'loanBalance', before: 500, after: 0 }] }),
        e({ changes: [{ field: 'loanBalance', before: 300, after: 0 }] }),
        e({ fix_source: 'analyze', fix_meta: { fullName: { rule: 'loans.fullName', suggested: 'A', accepted: true } }, changes: [{ field: 'fullName', before: 'B', after: 'A' }] }),
        e({ user_id: 'u2', user_name: 'Ben', fix_source: 'analyze', fix_meta: { fullName: { rule: 'loans.fullName', suggested: 'A', accepted: false } }, changes: [{ field: 'fullName', before: 'C', after: 'AA' }] }),
        e({ fix_source: 'restore', changes: [{ field: '(restored as draft)', before: null, after: '2026-11-20' }] }),
    ];
    const s = summarizeEdits(edits);
    test('totals ignore restore/revert pseudo-fields but count the edit', () => {
        expect(s.totals).toMatchObject({ edits: 6, fieldChanges: 5, users: 2 });
        expect(s.totals.sources).toMatchObject({ manual: 3, analyze: 2, restore: 1 });
    });
    test('per-rule acceptance rate', () => { expect(s.byRule).toEqual([{ rule: 'loans.fullName', uses: 2, accepted: 1, acceptedRate: 50 }]); });
    test('top pairs and numeric average change', () => {
        const f = s.byField.find((x) => x.key === 'loans.loanBalance');
        expect(f.topPairs[0]).toEqual({ before: '500', after: '0', count: 2 });
        expect(f.avgDelta).toBeCloseTo(-433.33, 1);
    });
    test('fields fixed by hand 3+ times with no suggestion are listed as uncovered', () => {
        expect(s.uncovered.map((f) => f.key)).toEqual(['loans.loanBalance']);
    });
    test('by user and by day', () => {
        expect(s.byUser.find((u) => u.user_id === 'u1')).toMatchObject({ edits: 5, suggested: 1 });
        expect(s.byDay).toEqual([{ day: '2026-12-01', edits: 6 }]);
    });
});
