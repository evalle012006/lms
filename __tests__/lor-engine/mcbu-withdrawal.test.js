import { showMcbuWithdrawalAction, checkStartMcbuWithdrawal, mcbuWithdrawalLimits, validateMcbuWithdrawal, buildMcbuWithdrawalRequest } from '@/lib/lor-engine/mcbu-withdrawal';

const ts = { minDailyMcbuWithdrawal: 1000, minDailyMcbuWithdrawalGL: 3000, minWeeklyMcbuWithdrawal: 0, minWeeklyMcbuWithdrawalGL: 3000 };
const peso = (n) => `P${n}`;
const ctx = { transactionSettings: ts, currentDate: '2026-12-10', last5DaysOfTheMonth: ['2026-12-31'] };

describe('lor-engine MCBU withdrawal', () => {
    test('action shows for a daily tomorrow row only', () => {
        expect(showMcbuWithdrawalAction({ occurence: 'daily', status: 'tomorrow' }, { currentDate: 'x' })).toBe(true);
        expect(showMcbuWithdrawalAction({ occurence: 'daily', status: 'active' }, { currentDate: 'x' })).toBe(false);
        expect(showMcbuWithdrawalAction({ occurence: 'daily', status: 'tomorrow', hasMcbuWithdrawal: true }, {})).toBe(false);
        expect(showMcbuWithdrawalAction({ occurence: 'weekly', status: 'tomorrow', loanCycle: 1 }, {})).toBe(false);
    });
    test('daily start checks', () => {
        expect(checkStartMcbuWithdrawal('daily', { loanCycle: 1, mcbu: 5000, client: {} }, ctx)).toMatch(/first loan cycle/);
        expect(checkStartMcbuWithdrawal('daily', { loanCycle: 2, mcbu: 900, client: {} }, ctx)).toMatch(/more than ₱1,000/);
        expect(checkStartMcbuWithdrawal('daily', { loanCycle: 2, mcbu: 1500, client: {} }, ctx)).toBeNull();
    });
    test('limits and validation', () => {
        const l = mcbuWithdrawalLimits({ occurence: 'daily', mcbu: 1500, csf: 0, status: 'tomorrow' }, ctx);
        expect(l.maxMcbu).toBe(500);
        expect(validateMcbuWithdrawal({ mcbuAmount: 600, csfAmount: 0 }, l, peso)).toBe('Amount cannot exceed P500');
        expect(validateMcbuWithdrawal({ mcbuAmount: 0, csfAmount: 0 }, l, peso)).toBe('Amount should be greater than 0');
        expect(validateMcbuWithdrawal({ mcbuAmount: 500, csfAmount: 100 }, l, peso)).toMatch(/CSF withdrawal is not allowed/);
        expect(validateMcbuWithdrawal({ mcbuAmount: 500, csfAmount: 0 }, l, peso)).toBeNull();
    });
    test('group leader can take CSF only', () => {
        const l = mcbuWithdrawalLimits({ occurence: 'daily', mcbu: 3000, csf: 800, status: 'tomorrow', client: { groupLeader: true } }, ctx);
        expect(l).toMatchObject({ maxMcbu: 0, maxCsf: 800, allowedCsf: true });
        expect(validateMcbuWithdrawal({ mcbuAmount: 0, csfAmount: 800 }, l, peso)).toBeNull();
    });
    test('request body', () => {
        const b = buildMcbuWithdrawalRequest({ loanId: 'L', branchId: 'B', loId: 'LO', groupId: 'G', clientId: 'C' }, { _id: 'U', divisionId: 'D' }, '2026-12-10', { mcbuAmount: '500', csfAmount: '' });
        expect(b).toMatchObject({ loan_id: 'L', mcbu_withdrawal_amount: 500, csf_withdrawal_amount: 0, inserted_by: 'U', status: 'pending', division_id: 'D' });
    });
});
