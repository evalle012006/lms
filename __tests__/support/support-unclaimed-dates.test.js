import { validateEdit } from '@/lib/support-edit-validate';
import { diffFields, dt } from '@/lib/support-edit-config';

const run = (entity, before, proposed, ctx = {}) => validateEdit({ entity, before, changes: diffFields(entity, before, proposed), ctx });
const claimed = { _id: 'U1', source_type: 'manual', status: 'claimed', entry_date: '2026-12-03', date_added: '2026-12-14 09:30:00', mcbu_amount: 100, csf_amount: 50, remarks: null };

describe('unclaimed / claimed transactions', () => {
    it('moves the claimed date back to the day it became unclaimed, keeping the time', () => {
        const r = run('unclaimed_amount_transactions', claimed, { date_added: '2026-12-03T09:30:00' }, { today: '2026-12-14' });
        expect(r.errors).toEqual([]);
        expect(r.warnings.map((w) => w.field)).toContain('date_added');
    });
    it('rejects a claimed date before the manual entry date, or in the future', () => {
        expect(run('unclaimed_amount_transactions', claimed, { date_added: '2026-12-02 09:30:00' }, { today: '2026-12-14' }).errors.map((e) => e.field)).toContain('date_added');
        expect(run('unclaimed_amount_transactions', claimed, { date_added: '2026-12-20 09:30:00' }, { today: '2026-12-14' }).errors.map((e) => e.field)).toContain('date_added');
    });
    it('uses the offset row day for an offset record', () => {
        const off = { ...claimed, source_type: 'offset', entry_date: null };
        expect(run('unclaimed_amount_transactions', off, { date_added: '2026-12-01 10:00:00' }, { today: '2026-12-14', entryDay: '2026-12-03' }).errors.map((e) => e.field)).toContain('date_added');
    });
    it('allows editing amounts (with a warning that balances are not recalculated)', () => {
        const r = run('unclaimed_amount_transactions', claimed, { mcbu_amount: 120 }, { today: '2026-12-14' });
        expect(r.errors).toEqual([]);
        expect(r.warnings.map((w) => w.field)).toContain('mcbu_amount');
    });
    it('rejects a negative amount and a claimed date on an unclaimed record', () => {
        expect(run('unclaimed_amount_transactions', claimed, { csf_amount: -5 }).errors.map((e) => e.field)).toContain('csf_amount');
        const open = { ...claimed, status: 'unclaimed' };
        expect(run('unclaimed_amount_transactions', open, { date_added: '2026-12-10 08:00:00' }, { today: '2026-12-14' }).errors.map((e) => e.field)).toContain('date_added');
    });
});

describe('dates on transactions', () => {
    it('datetime values compare ignoring T / seconds / date-only', () => {
        expect(dt('2026-12-03')).toBe('2026-12-03 00:00:00');
        expect(dt('2026-12-03T09:30')).toBe('2026-12-03 09:30:00');
    });
    it('a collection date can move but never into the future, and always warns', () => {
        const row = { _id: 'C1', dateAdded: '2026-12-03', status: 'active' };
        const ok = run('cashCollections', row, { dateAdded: '2026-12-02' }, { today: '2026-12-14' });
        expect(ok.errors).toEqual([]);
        expect(ok.warnings.map((w) => w.field)).toContain('dateAdded');
        expect(run('cashCollections', row, { dateAdded: '2026-12-30' }, { today: '2026-12-14' }).errors.map((e) => e.field)).toContain('dateAdded');
    });
    it('a fund transfer / other income / management date change warns about both days', () => {
        expect(run('fund_transfer', { _id: 'F', insertedDate: '2026-12-03 10:00:00', amount: 5 }, { insertedDate: '2026-12-02T10:00:00' }).warnings.map((w) => w.field)).toContain('insertedDate');
        expect(run('management_transactions', { _id: 'M', date_added: '2026-12-03 10:00:00', debit: 1, credit: 0 }, { date_added: '2026-12-04T10:00:00' }).errors).toEqual([]);
    });
});
