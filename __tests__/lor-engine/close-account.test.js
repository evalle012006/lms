import { confirmCloseAccount, cancelCloseAccount, canOffsetUseMcbu, offsetUseMcbu } from '@/lib/lor-engine/close-account';

const rows = [
    { slotNo: 1, loanId: 'L1', remarks: { value: 'offset-good' }, mcbu: 500 },
    { slotNo: 2, loanId: 'L2', remarks: null },
    { status: 'totals' },
];

describe('lor-engine close account', () => {
    test('needs a reason', () => {
        expect(confirmCloseAccount(rows, rows[0], '  ').error).toMatch(/requires a reason/);
    });
    test('confirm locks MCBU/CSF on the closed row only', () => {
        const { data } = confirmCloseAccount(rows, rows[0], 'moved away');
        expect(data[0]).toMatchObject({ closeRemarks: 'moved away', disableMcbuCol: true, disableCsfCol: true });
        expect(data[1].closeRemarks).toBeUndefined();
        expect(rows[0].closeRemarks).toBeUndefined(); // input untouched
    });
    test('cancel clears the remark', () => {
        expect(cancelCloseAccount(rows, rows[0])[0]).toMatchObject({ remarks: '', closeRemarks: '' });
    });
    test('MCBU box hidden for unclaimed and matured PD', () => {
        expect(canOffsetUseMcbu(rows[0])).toBe(true);
        expect(canOffsetUseMcbu({ remarks: { value: 'offset-unclaimed' } })).toBe(false);
    });
    test('use MCBU as payment', () => {
        expect(offsetUseMcbu({ mcbuReturnAmt: 0, paymentCollection: 0, mcbu: 100, loanBalance: 500 }, true).error).toMatch(/Return Amount is zero/);
        expect(offsetUseMcbu({ mcbuReturnAmt: 300, paymentCollection: 0, mcbu: 300, loanBalance: 0 }, true)).toEqual({ checked: true, remarks: 'Used MCBU to offset loan balance' });
        expect(offsetUseMcbu(null, false)).toEqual({ checked: false });
    });
});
