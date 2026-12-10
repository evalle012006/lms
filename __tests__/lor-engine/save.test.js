import { buildDailyLorRows, buildDailySavePayload, validateDailyLor, lmsLorDeps } from '@/lib/lor-engine';

const settings = { minCsfCollection: 10, minDailyMcbuCollection: 10 };
const client = { _id: 'c1', firstName: 'Ana', lastName: 'Cruz', middleName: '', status: 'active', groupLeader: false, delinquent: false };
const group = { _id: 'g1', name: 'OWL', occurence: 'daily', day: 'wednesday' };
const loanRow = {
    _id: 'loan1', loanId: 'loan1', client, group, groupId: 'g1', groupName: 'OWL', branchId: 'b1', loId: 'lo1', clientId: 'c1',
    slotNo: 1, loanCycle: 2, loanTerms: 60, status: 'active', activeLoan: 120, amountRelease: 7200, loanBalance: 7200,
    noOfPayments: 0, mispayment: 0, excess: 0, mcbu: 970, mcbuCol: 0, csf: 0, pastDue: 0, history: null,
    current: [], currentRelease: [], fullPayment: [], mcbuWithdrawalList: [],
};
const loadCtx = { type: 'current', currentDate: '2026-12-09', csfEnabledNow: true, transactionSettings: settings };
const saveCtx = {
    currentDate: '2026-12-09', currentTime: '9:00:00 AM', currentUser: { _id: 'lo1', role: { rep: 4 } }, currentGroup: group,
    prevDraft: false, editMode: true, csfEnabled: true, transactionSettings: settings, hasGroupLeader: false, dayName: 'wednesday',
};

const loaded = () => buildDailyLorRows({ success: true, data: { collection: [loanRow], tomorrowPending: [] } }, loadCtx, lmsLorDeps).rows;

describe('daily save', () => {
    test('validation rejects a zero payment with no remark', () => {
        const rows = loaded().map(r => ({ ...r, paymentCollection: 0, mcbuCol: 10 }));
        const errors = Array.from(validateDailyLor(rows, false, saveCtx, lmsLorDeps));
        expect(errors.join(' ')).toMatch(/select a remarks for 0 or no payment/);
    });

    test('payload for a normal payment', () => {
        const rows = loaded().map(r => ({ ...r, paymentCollection: 120, loanBalance: 7080, mcbuCol: 10, _dirty: true }));
        expect(Array.from(validateDailyLor(rows, false, saveCtx, lmsLorDeps))).toEqual([]);
        const { save, cashCollection, dataArr } = buildDailySavePayload(rows, false, saveCtx, lmsLorDeps);
        expect(save).toBe(true);
        expect(cashCollection).toMatchObject({ currentDate: '2026-12-09', modifiedBy: 'lo1' });
        const sent = JSON.parse(cashCollection.collection);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ paymentCollection: 120, loanBalance: 7080, loId: 'lo1', draft: false, groupStatus: 'pending', mispayment: false });
        expect(sent[0].client).toBeUndefined();
        expect(dataArr).toHaveLength(1);
    });

    test('nothing dirty means nothing to save', () => {
        const rows = loaded().map(r => ({ ...r, _dirty: false }));
        const { save, cashCollection } = buildDailySavePayload(rows, false, saveCtx, lmsLorDeps);
        expect(save).toBe(false);
        expect(cashCollection).toBeNull();
    });
});

import { createDailyTotals } from '@/lib/lor-engine';

describe('daily totals', () => {
    test('adds empty slots up to capacity and a totals row', () => {
        const rows = loaded().map(r => ({ ...r, paymentCollection: 120, mcbuCol: 10 }));
        const { addBlankAndTotal } = createDailyTotals({ currentGroup: { ...group, capacity: 3 }, currentDate: '2026-12-09', hasGroupLeader: false, csfEnabled: true, transactionSettings: settings }, lmsLorDeps);
        const out = addBlankAndTotal(rows);
        expect(out.filter(r => r.status === 'open').map(r => r.slotNo)).toEqual([2, 3]);
        const totals = out.find(r => r.status === 'totals');
        expect(totals).toBeTruthy();
        expect(out[0].totalCollection).toBe(120 + 10 + 10); // payment + MCBU + CSF In
    });
});

import { createDailyEntry } from '@/lib/lor-engine';

describe('daily entry', () => {
    const entryCtx = (data) => ({ data, currentDate: '2026-12-09', currentGroup: { ...group, capacity: 1 }, transactionSettings: settings, csfEnabled: true, hasGroupLeader: false, prevDraft: false });

    test('typing one installment updates the balance and marks the row dirty', () => {
        const rows = loaded();
        const { data, messages } = createDailyEntry(entryCtx(rows), lmsLorDeps).change(rows, 0, 'amount', '120');
        expect(messages).toEqual([]);
        expect(data[0]).toMatchObject({ paymentCollection: 120, loanBalance: 7080 });
        expect(data[0]._dirty).toBe(true);
    });

    test('a payment above the balance is refused with a message', () => {
        const rows = loaded();
        const { messages } = createDailyEntry(entryCtx(rows), lmsLorDeps).change(rows, 0, 'amount', '9000');
        expect(messages.length).toBeGreaterThan(0);
    });
});
