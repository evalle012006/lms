jest.mock('@/lib/graph/graph.provider', () => ({ GraphProvider: jest.fn(() => ({ query: jest.fn() })) }));
import { isAllowed } from '@/services/auth-access';
import { R } from '@/lib/api/role-rules';

const u = (shortCode, rep, extra = {}) => ({ _id: shortCode, role: { shortCode, rep }, ...extra });

describe('role rule sets', () => {
    const admin = u('admin', 1), support = u('support', 1), root = u('admin', 1, { root: true });
    const bm = u('branch_manager', 3), lo = u('loan_officer', 4), cashier = u('cashier', 3), finance = u('finance', 5);
    const am = u('area_admin', 2), rm = u('regional_manager', 2);

    test('admin-level users pass every rule', () => {
        for (const rule of Object.values(R)) for (const who of [admin, support, root]) expect(isAllowed(who, rule)).toBe(true);
    });
    test('R.ADMIN blocks everyone else', () => {
        for (const who of [bm, lo, cashier, finance, am, rm]) expect(isAllowed(who, R.ADMIN)).toBe(false);
    });
    test('approvals: branch manager and supervisors, not loan officer / cashier / finance', () => {
        expect([bm, am, rm].map(w => isAllowed(w, R.BM_SUP))).toEqual([true, true, true]);
        expect([lo, cashier, finance].map(w => isAllowed(w, R.BM_SUP))).toEqual([false, false, false]);
    });
    test('loan officer work (offline mode): loan officer and everyone above, not cashier / finance', () => {
        expect([lo, bm, am, rm].map(w => isAllowed(w, R.LO_UP))).toEqual([true, true, true, true]);
        expect([cashier, finance].map(w => isAllowed(w, R.LO_UP))).toEqual([false, false]);
    });
    test('loan reject is branch manager only', () => {
        expect(isAllowed(bm, R.BM)).toBe(true);
        expect([am, rm, lo].map(w => isAllowed(w, R.BM))).toEqual([false, false, false]);
    });
    test('daily work: branch manager and loan officer, supervisors read-only', () => {
        expect([bm, lo].map(w => isAllowed(w, R.BM_LO))).toEqual([true, true]);
        expect([am, rm, finance].map(w => isAllowed(w, R.BM_LO))).toEqual([false, false, false]);
    });
    test('regional-manager routes: regional manager only', () => {
        expect(isAllowed(rm, R.RM)).toBe(true);
        expect([am, bm].map(w => isAllowed(w, R.RM))).toEqual([false, false]);
    });
});
