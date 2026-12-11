// src/lib/group-leader-collection.js
// Rules for a group leader submitting a collection from the client app.
// Same staging table and same amount rules as the staff QR flow
// (pages/api/v2/qr-cash-collection/submit.js), minus the flagged types
// (MCBU withdrawal / offset) and minus remarks. Pure functions, no I/O,
// so they can be unit tested without a database.
//
// NOTE: the amount rules deliberately mirror submit.js. If either changes,
// change both (a later refactor can make submit.js import this file).

import { resolveWeeklyMcbuMinimum } from '@/lib/mcbu-target-utils';
import { resolveCsfMcbuAddOn } from '@/lib/csf-utils';

const fail = (code, message) => ({ ok: false, code, message });

// dayName: 'Monday'..., monthDay: 'MM-DD', holidays: [{ date: 'MM-DD' }]
export function checkCollectionDay({ occurence, groupDay, dayName, monthDay, holidays = [] }) {
    if (occurence === 'daily') {
        if (['Saturday', 'Sunday'].includes(dayName)) {
            return fail('DAY_NOT_VALID', 'Collections are not scheduled on weekends.');
        }
        if (holidays.some(h => h.date === monthDay)) {
            return fail('DAY_NOT_VALID', 'Collections are not scheduled on holidays.');
        }
    }
    // The staff flow lets flagged types (MCBU withdrawal / offset) through on a
    // weekly group's off-day. Group leaders cannot submit those, so off-day is closed.
    if (occurence === 'weekly' && groupDay && groupDay.toLowerCase() !== dayName.toLowerCase()) {
        return fail('REGULAR_COLLECTION_NOT_ALLOWED', "Collection is only allowed on this group's scheduled day.");
    }
    return { ok: true };
}

// Returns { ok: true, payload } or { ok: false, code, message }.
// payload has exactly the shape the office merge reads, with both flags false.
export function buildCollectionPayload({ paymentCollection, mcbuCol, csfCollection, isLeaderRow, loan, group, settings, csfEnabled }) {
    const paymentVal = parseFloat(paymentCollection) || 0;
    const mcbuVal = parseFloat(mcbuCol) || 0;
    const csfVal = parseFloat(csfCollection) || 0;

    if (![paymentVal, mcbuVal, csfVal].every(v => Number.isFinite(v) && v >= 0)) {
        return fail('INVALID_AMOUNT', 'Amounts must be zero or greater.');
    }
    if (paymentVal <= 0) {
        return fail('PAYMENT_REQUIRED', 'Payment collection must be greater than zero.');
    }

    // CSF belongs to the leader's own row only. Never accepted for a member.
    if (csfVal > 0 && !isLeaderRow) {
        return fail('CSF_NOT_ALLOWED', 'CSF can only be collected on your own row.');
    }
    if (csfVal > 0 && !csfEnabled) {
        return fail('CSF_DISABLED', 'CSF collection is turned off for this group.');
    }

    const activeLoan = loan.activeLoan || 1;
    const noPaymentsToday = paymentVal / activeLoan;
    if (Math.abs(noPaymentsToday - Math.round(noPaymentsToday)) >= 1e-6) {
        return fail('PAYMENT_NOT_MULTIPLE_OF_ACTIVE_LOAN',
            `Payment must be a whole multiple of the daily target amount (₱${loan.activeLoan}).`);
    }

    let effectiveMcbu = mcbuVal;
    if (group?.occurence === 'daily') {
        // Daily MCBU is never taken from the caller, it is computed.
        const installments = Math.round(noPaymentsToday);
        effectiveMcbu = Math.round((settings?.minDailyMcbuCollection ?? 0) * installments)
            + resolveCsfMcbuAddOn({ csfEnabled, settings, noPayments: installments });
    } else if (mcbuVal > 0) {
        const minMcbu = resolveWeeklyMcbuMinimum(settings, group?.weeklyScheduleType) * noPaymentsToday
            + resolveCsfMcbuAddOn({ csfEnabled, settings, noPayments: noPaymentsToday });
        if (mcbuVal < minMcbu && Number.isInteger(minMcbu)) {
            return fail('MCBU_BELOW_MINIMUM', `Minimum MCBU collection is ${minMcbu}.`);
        }
        if (mcbuVal > 5 && mcbuVal % 5 !== 0) {
            return fail('MCBU_NOT_DIVISIBLE', 'MCBU collection must be divisible by 5.');
        }
    }

    if (csfVal > 0) {
        const minCsf = settings?.minCsfCollection ?? 0;
        if (csfVal < minCsf) return fail('CSF_BELOW_MINIMUM', `Minimum CSF collection is ${minCsf}.`);
        if (csfVal > 5 && csfVal % 5 !== 0) return fail('CSF_NOT_DIVISIBLE', 'CSF collection must be divisible by 5.');
    }

    return {
        ok: true,
        payload: {
            mcbuCol: effectiveMcbu,
            csfCollection: csfVal,
            paymentCollection: paymentVal,
            mcbuWithdrawFlag: false,
            offsetTransFlag: false,
        },
    };
}
