import { validateOps, planRecord, adjustableFields } from '@/lib/support-adjust';

test('add and subtract compute from the current value and round to centavos', () => {
    const ops = validateOps('loans', [{ field: 'csf', mode: 'add', value: 5 }, { field: 'mcbu', mode: 'subtract', value: '5.50' }]).ops;
    const r = planRecord('loans', { csf: 100.1, mcbu: 20 }, ops);
    expect(r.proposed).toEqual({ csf: 105.1, mcbu: 14.5 });
    expect(r.problems).toEqual([]);
});
test('subtracting more than the field holds is a problem, not a negative value', () => {
    const ops = validateOps('cashCollections', [{ field: 'paymentCollection', mode: 'subtract', value: 50 }]).ops;
    const r = planRecord('cashCollections', { paymentCollection: 30 }, ops);
    expect(r.proposed).toEqual({});
    expect(r.problems[0]).toMatch(/below 0/);
});
test('fields that may go negative can', () => {
    const ops = validateOps('cashCollections', [{ field: 'advanceDays', mode: 'subtract', value: 3 }]).ops;
    expect(planRecord('cashCollections', { advanceDays: 1 }, ops).proposed).toEqual({ advanceDays: -2 });
});
test('a null number counts as 0', () => {
    const ops = validateOps('loans', [{ field: 'csf', mode: 'add', value: 5 }]).ops;
    expect(planRecord('loans', { csf: null }, ops).proposed).toEqual({ csf: 5 });
});
test('several fields at once, mixing add and set', () => {
    const v = validateOps('loans', [{ field: 'csf', mode: 'add', value: 5 }, { field: 'status', mode: 'set', value: 'active' }, { field: 'noOfPayments', mode: 'set', value: '12' }]);
    expect(v.ok).toBe(true);
    expect(planRecord('loans', { csf: 1, status: 'completed', noOfPayments: 3 }, v.ops).proposed).toEqual({ csf: 6, status: 'active', noOfPayments: 12 });
});
test('bad input is refused', () => {
    expect(validateOps('loans', []).ok).toBe(false);
    expect(validateOps('loans', [{ field: 'branchId', mode: 'set', value: 'x' }]).ok).toBe(false);      // hidden id
    expect(validateOps('loans', [{ field: 'csf', mode: 'add', value: -5 }]).ok).toBe(false);            // use Subtract
    expect(validateOps('loans', [{ field: 'csf', mode: 'add', value: 0 }]).ok).toBe(false);
    expect(validateOps('loans', [{ field: 'status', mode: 'add', value: 1 }]).ok).toBe(false);          // not a number
    expect(validateOps('loans', [{ field: 'status', mode: 'set', value: 'nope' }]).ok).toBe(false);
    expect(validateOps('loans', [{ field: 'noOfPayments', mode: 'add', value: 1.5 }]).ok).toBe(false);
    expect(validateOps('loans', [{ field: 'csf', mode: 'add', value: 1 }, { field: 'csf', mode: 'add', value: 2 }]).ok).toBe(false);
    expect(validateOps('client', [{ field: 'firstName', mode: 'set', value: 'x' }]).ok).toBe(false);
    expect(validateOps('loans', [{ field: 'csf', mode: 'set', value: -1 }]).ok).toBe(false);
});
test('the field list hides the id fields and matches the single editor', () => {
    const names = adjustableFields('cashCollections').map((f) => f.name);
    expect(names).toContain('paymentCollection'); expect(names).not.toContain('groupId');
    expect(adjustableFields('loans').find((f) => f.name === 'csf').numeric).toBe(true);
});

import { cascadeFor, loanCascade } from '@/lib/support-adjust';
test('collections feed the row balances: MCBU and CSF add, the payment lowers the loan balance', () => {
    const before = { mcbuCol: 10, csfCollection: 5, paymentCollection: 100, mcbu: 200, csf: 50, loanBalance: 900 };
    const r = cascadeFor(before, { mcbuCol: 15, csfCollection: 10, paymentCollection: 120 });
    expect(r.lines.map((l) => [l.field, l.before, l.after])).toEqual([['mcbu', 200, 205], ['csf', 50, 55], ['loanBalance', 900, 880]]);
    expect(r.problems).toEqual([]);
});
test('a balance the user also sets is left alone, and nothing happens when the collection did not change', () => {
    const before = { paymentCollection: 100, loanBalance: 900, mcbuCol: 5, mcbu: 10 };
    expect(cascadeFor(before, { paymentCollection: 120, loanBalance: 777 }).lines).toEqual([]);
    expect(cascadeFor(before, { mcbuCol: 5 }).lines).toEqual([]);
});
test('a cascade that would push a balance below 0 is a problem', () => {
    const r = cascadeFor({ paymentCollection: 0, loanBalance: 50 }, { paymentCollection: 80 });
    expect(r.lines).toEqual([]); expect(r.problems[0]).toMatch(/below 0/);
});
test('the loan gets the same amounts (relative to its own values)', () => {
    const row = cascadeFor({ mcbuCol: 0, mcbu: 200 }, { mcbuCol: 5 }).lines;
    expect(loanCascade({ mcbu: 300 }, row).lines).toEqual([{ field: 'mcbu', before: 300, after: 305, delta: 5, because: 'mcbuCol' }]);
    expect(loanCascade({ mcbu: 0 }, cascadeFor({ mcbuCol: 10, mcbu: 20 }, { mcbuCol: 0 }).lines).problems[0]).toMatch(/below 0/);
});
