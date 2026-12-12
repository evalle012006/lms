// Offline LAF from the staff app: the application was filled in while the group's QR was valid,
// but the phone only reached LMS after the QR expired (long field day, calamity). The web rule
// (expired QR = refused) stays for everyone else. Grace applies only when ALL hold:
//   - the request carries a valid staff token (the staff app sends one; the public form does not)
//   - that staff member is the group's LO, or a BM of the group's branch
//   - the phone says it was entered before the QR expired
//   - it arrives within GRACE_DAYS of the expiry, or while the branch offline flag (calamity)
//     is still on, plus one day
// Every grace use is audited with who and when.
import jwt from 'jsonwebtoken';

export const GRACE_DAYS = 3;
const DAY = 86400000;

export function staffFromAuthHeader(header, secret) {
    const m = /^Bearer\s+(.+)$/i.exec(String(header || ''));
    if (!m) return null;
    try {
        const p = jwt.verify(m[1], secret);
        return p?.sub && p.typ !== 'client' ? String(p.sub) : null;
    } catch { return null; }
}

/** -> { ok: true } or { ok: false, reason } */
export function expiredQrGrace({ group, staff, enteredAt, branch, now = Date.now() }) {
    const expiry = group?.qrExpiresAt ? new Date(group.qrExpiresAt).getTime() : NaN;
    if (!Number.isFinite(expiry)) return { ok: false, reason: 'no-expiry' };
    if (!staff) return { ok: false, reason: 'not-staff' };
    const isLo = staff._id === group.loanOfficerId;
    const isBm = staff.role?.rep === 3 && staff.designatedBranchId === group.branchId;
    if (!isLo && !isBm) return { ok: false, reason: 'not-their-group' };
    const entered = enteredAt ? new Date(enteredAt).getTime() : NaN;
    if (!Number.isFinite(entered)) return { ok: false, reason: 'no-entered-at' };
    if (entered > expiry) return { ok: false, reason: 'entered-after-expiry' };
    if (entered > now + 5 * 60000) return { ok: false, reason: 'entered-in-future' };
    const calamityUntil = branch?.skipClientFaceVerify && branch?.skipClientFaceVerifyUntil ? new Date(branch.skipClientFaceVerifyUntil).getTime() + DAY : 0;
    const limit = Math.max(expiry + GRACE_DAYS * DAY, calamityUntil);
    if (now > limit) return { ok: false, reason: 'too-late' };
    return { ok: true };
}
