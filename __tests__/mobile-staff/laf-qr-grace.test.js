// Staff app offline LAF synced after the group QR expired (lib/laf/qr-grace.js).
const jwt = require('jsonwebtoken');
const { expiredQrGrace, staffFromAuthHeader, GRACE_DAYS } = require('@/lib/laf/qr-grace');

const DAY = 86400000;
const NOW = Date.parse('2026-12-14T10:00:00Z');
const EXP = '2026-12-13T10:00:00Z';
const group = { _id: 'g1', branchId: 'b1', loanOfficerId: 'lo1', qrExpiresAt: EXP };
const LO = { _id: 'lo1', role: { rep: 4 }, designatedBranchId: 'b1' };
const BM = { _id: 'bm1', role: { rep: 3 }, designatedBranchId: 'b1' };
const g = (o = {}) => expiredQrGrace({ group, staff: LO, enteredAt: '2026-12-13T08:00:00Z', branch: null, now: NOW, ...o });

describe('staffFromAuthHeader', () => {
    it('reads a staff token', () => expect(staffFromAuthHeader(`Bearer ${jwt.sign({ sub: 'lo1' }, 's')}`, 's')).toBe('lo1'));
    it('NEGATIVE: no header (public web form)', () => expect(staffFromAuthHeader(undefined, 's')).toBeNull());
    it('NEGATIVE: wrong secret', () => expect(staffFromAuthHeader(`Bearer ${jwt.sign({ sub: 'lo1' }, 'x')}`, 's')).toBeNull());
    it('NEGATIVE: a client-app token', () => expect(staffFromAuthHeader(`Bearer ${jwt.sign({ sub: 'c', typ: 'client' }, 's')}`, 's')).toBeNull());
    it('NEGATIVE: expired token', () => expect(staffFromAuthHeader(`Bearer ${jwt.sign({ sub: 'lo1' }, 's', { expiresIn: -5 })}`, 's')).toBeNull());
});

describe('expiredQrGrace', () => {
    it("the group's LO, entered before expiry, synced the next day: accepted", () => expect(g()).toEqual({ ok: true }));
    it('a BM of the branch: accepted', () => expect(g({ staff: BM })).toEqual({ ok: true }));
    it('NEGATIVE: no staff (public form keeps the old rule)', () => expect(g({ staff: null }).reason).toBe('not-staff'));
    it('NEGATIVE: another LO', () => expect(g({ staff: { ...LO, _id: 'lo2' } }).reason).toBe('not-their-group'));
    it('NEGATIVE: a BM of another branch', () => expect(g({ staff: { ...BM, designatedBranchId: 'b9' } }).reason).toBe('not-their-group'));
    it('NEGATIVE: entered after the QR expired', () => expect(g({ enteredAt: '2026-12-13T11:00:00Z' }).reason).toBe('entered-after-expiry'));
    it('NEGATIVE: no entered time', () => expect(g({ enteredAt: null }).reason).toBe('no-entered-at'));
    it(`NEGATIVE: more than ${GRACE_DAYS} days late`, () => expect(g({ now: Date.parse(EXP) + (GRACE_DAYS + 1) * DAY }).reason).toBe('too-late'));
    it('calamity flag on: accepted later, until the flag ends plus a day', () => {
        const branch = { skipClientFaceVerify: true, skipClientFaceVerifyUntil: '2026-12-20T00:00:00Z' };
        expect(g({ branch, now: Date.parse('2026-12-20T12:00:00Z') })).toEqual({ ok: true });
        expect(g({ branch, now: Date.parse('2026-12-21T12:00:00Z') }).reason).toBe('too-late');
    });
    it('NEGATIVE: calamity flag off does not extend', () => {
        expect(g({ branch: { skipClientFaceVerify: false, skipClientFaceVerifyUntil: '2026-12-30T00:00:00Z' }, now: Date.parse('2026-12-20T12:00:00Z') }).reason).toBe('too-late');
    });
});
