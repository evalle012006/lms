import { ENTITIES, fetchFieldNames } from '@/lib/support-edit-config';
import { validateEdit } from '@/lib/support-edit-validate';

const change = (field, before, after) => ({ field, before, after });

describe('non-loan entities in the support editor', () => {
    test.each(['fund_transfer', 'transferClients', 'management_transactions'])('%s is configured with an id, a label and editable fields', (e) => {
        expect(ENTITIES[e].label).toBeTruthy(); expect(ENTITIES[e].idField).toBe('_id');
        expect(Object.keys(ENTITIES[e].fields).length).toBeGreaterThan(2); expect(fetchFieldNames(e)).toContain('_id');
    });
    test('fund transfer amount change is accepted, a negative amount is rejected', () => {
        const ok = validateEdit({ entity: 'fund_transfer', before: { amount: 1000 }, changes: [change('amount', 1000, 1200)], ctx: {} });
        expect(ok.errors).toEqual([]);
        const bad = validateEdit({ entity: 'fund_transfer', before: { amount: 1000 }, changes: [change('amount', 1000, -5)], ctx: {} });
        expect(bad.errors.length).toBe(1);
    });
    test('management transaction balances may be negative, debit may not', () => {
        expect(validateEdit({ entity: 'management_transactions', before: { total_balance: 10 }, changes: [change('total_balance', 10, -50)], ctx: {} }).errors).toEqual([]);
        expect(validateEdit({ entity: 'management_transactions', before: { debit: 10 }, changes: [change('debit', 10, -1)], ctx: {} }).errors.length).toBe(1);
    });
    test('client transfer slot must be a whole number', () => {
        expect(validateEdit({ entity: 'transferClients', before: { selectedSlotNo: 3 }, changes: [change('selectedSlotNo', 3, 3.5)], ctx: {} }).errors.length).toBe(1);
    });
});

describe('DCS entities', () => {
    const { ENTITIES } = require('@/lib/support-edit-config');
    const { validateEdit } = require('@/lib/support-edit-validate');
    test('configured', () => {
        expect(ENTITIES.dcs_transaction_items.idField).toBe('id');
        expect(Object.keys(ENTITIES.otherIncomeMiscTransactions.fields)).toContain('penalties');
    });
    test('voucher line: amount must be positive, a warning explains category/code', () => {
        const r = validateEdit({ entity: 'dcs_transaction_items', before: { amount: 100, code: '055', category: 'Management Expenses' }, changes: [{ field: 'amount', before: 100, after: 0 }] });
        expect(r.errors.map((e) => e.field)).toEqual(['amount']);
        const w = validateEdit({ entity: 'dcs_transaction_items', before: { amount: 100, code: '055', category: 'Management Expenses' }, changes: [{ field: 'code', before: '055', after: '056' }] });
        expect(w.errors).toEqual([]); expect(w.warnings.length).toBe(1);
    });
    test('beginning balance may be negative but warns', () => {
        const r = validateEdit({ entity: 'dcs_beginning_balances', before: { beginning_balance: 100 }, changes: [{ field: 'beginning_balance', before: 100, after: -5 }] });
        expect(r.errors).toEqual([]); expect(r.warnings.length).toBe(1);
    });
});
