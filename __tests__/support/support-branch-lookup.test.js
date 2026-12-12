jest.mock('@/lib/graph/graph.util', () => ({ createGraphType: () => () => 'T', queryQl: (t, o) => o }));
import { codeVariants, looksLikeCode, findBranches } from '@/lib/support-branch-lookup';

describe('branch lookup', () => {
    test('code spellings', () => {
        expect(codeVariants('B0244')).toEqual(['B244', 'B0244', 'B00244', 'B000244']);
        expect(codeVariants('b14')).toContain('B014');
        expect(codeVariants('Taguig')).toEqual([]);
    });
    test('code vs name', () => {
        expect(looksLikeCode('B023')).toBe(true);
        expect(looksLikeCode('23')).toBe(true);
        expect(looksLikeCode('Taguig II')).toBe(false);
    });
    test('a look-alike code (B114 for B14) is never returned', async () => {
        const graph = { query: async () => ({ data: { branches: [{ _id: 'a', code: 'B114', name: 'x' }, { _id: 'b', code: 'B014', name: 'Taguig' }] } }) };
        const r = await findBranches(graph, 'B14');
        expect(r.map((b) => b._id)).toEqual(['b']);
    });
    test('name search returns all matches', async () => {
        const graph = { query: async () => ({ data: { branches: [{ _id: 'a', code: 'B1', name: 'Taguig I' }, { _id: 'b', code: 'B2', name: 'Taguig II' }] } }) };
        expect((await findBranches(graph, 'taguig')).length).toBe(2);
    });
});
