import { parseReport, detectConcern } from '@/lib/support-case-parser';

describe('detectConcern', () => {
    test.each([
        ['CSF IN shows 15 but should be 0', 'csf-in'],
        ['Please revert offset of client', 'revert-offset'],
        ['CSF adjustment 45 to 40', 'csf-adjust'],
        ['Hindi ma-lock LO2', 'lock'],
        ['Wrong Beginning Balance 15198', 'branch-money'],
        ['EE/ER under management expenses', 'branch-money'],
        ['Wtax not showing in DCS', 'branch-money'],
        ['remove MCBU deposit 3000', 'mcbu'],
        ['hello', 'other'],
    ])('%s', (t, c) => expect(detectConcern(t)).toBe(c));
});

describe('parseReport', () => {
    test('full report', () => {
        const p = parseReport('B096 Cabadbaran\n2026-12-03\nLMS Concern: revert offset\nLO1\nGroup: magenta\nSL# 5\nName: Cayanga Abegail');
        expect(p).toMatchObject({ branchCode: 'B096', branchName: 'Cabadbaran', lo: 'LO1', group: 'magenta', slot: '5', client: 'Cayanga Abegail', date: '2026-12-03', concern: 'revert-offset' });
    });
    test('zero padded and lowercase', () => {
        const p = parseReport('B0160 Santiago, can\'t lock Lo2');
        expect(p.branchCode).toBe('B160'); expect(p.lo).toBe('LO2'); expect(p.concern).toBe('lock');
    });
    test('empty input', () => expect(parseReport('')).toMatchObject({ branchCode: '', concern: 'other' }));
});
