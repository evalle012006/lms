import { resolveNativeQuery, scopeQueryFor, NATIVE_QUERIES } from '@/lib/api/native-queries';

describe('native query registry', () => {
    test('accepts a registered query with its own arguments', () => {
        const r = resolveNativeQuery('get_cash_collections_page_data', { dateAdded: '2026-12-18', filter: 'branch', branchId: 'b1' });
        expect(r.error).toBeUndefined();
        expect(r.args).toEqual({ dateAdded: '2026-12-18', filter: 'branch', branchId: 'b1' });
    });

    test.each([
        'get_cash_collections_page_data { __typename } query x',
        'users',
        '__proto__',
        'constructor',
        undefined,
        ['get_cash_collections_page_data'],
    ])('rejects unregistered or injected name %p', (name) => {
        expect(resolveNativeQuery(name, {}).status).toBe(404);
    });

    test('rejects unknown arguments and non-string values', () => {
        expect(resolveNativeQuery('get_cash_collections_page_data', { admin: '1' }).status).toBe(400);
        expect(resolveNativeQuery('get_cash_collections_page_data', { branchId: ['a', 'b'] }).status).toBe(400);
        expect(resolveNativeQuery('get_cash_collections_page_data', { branchId: 'x'.repeat(500) }).status).toBe(400);
    });

    test('maps snake_case args to the scope guard keys', () => {
        const r = resolveNativeQuery('get_loans_per_group_cashcollection_tomorrow_pending', { curr_date: '2026-12-18', group_id: 'g1' });
        expect(scopeQueryFor(r.entry, r.args)).toEqual({ groupId: 'g1' });
    });

    test('every registered query lists the args its scope map points at', () => {
        for (const [name, e] of Object.entries(NATIVE_QUERIES)) {
            for (const arg of Object.keys(e.scope || {})) expect([name, e.args.includes(arg)]).toEqual([name, true]);
        }
    });
});
