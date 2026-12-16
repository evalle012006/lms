import { nextHistory } from '@/lib/support-history';

test('payment, excess, remarks and advance days follow into history; the opening balance does not', () => {
    const h = { amountRelease: 9000, loanBalance: 4500, activeLoan: 150, excess: 0, collection: 150, loanCycle: 2, advanceDays: 0, remarks: { value: 'paid' } };
    const r = nextHistory(h, { paymentCollection: 300, excess: 150, loanBalance: 4350 });
    expect(r.history).toMatchObject({ collection: 300, excess: 150, loanBalance: 4500, activeLoan: 150, amountRelease: 9000, loanCycle: 2 });
    expect(r.touched.sort()).toEqual(['collection', 'excess']);
});
test('a change that history does not repeat leaves it alone', () => {
    expect(nextHistory({ collection: 1 }, { mcbu: 50, csfIn: 5 })).toBeNull();
});
test('a missing history is started from the changed figures only', () => {
    expect(nextHistory(null, { advanceDays: 1 }).history).toEqual({ advanceDays: 1 });
});
