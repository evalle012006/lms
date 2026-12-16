import { CATEGORIES, CONCERN_TO_CATEGORY, STATUS, ACTIVE_STATUSES, FINISHED_STATUSES, NOTE_REQUIRED, SUPPORT_SETTABLE, defaultPriority, isActiveStatus } from '@/lib/support-ticket-config';
import { HANDLED, CONCERN_TYPES } from '@/lib/support-case-parser';
import { TICKET_TYPE_LIST, COMPLIANCE_TYPES, isTicketType, ALWAYS_ON_VISIBLE_TYPES } from '@/lib/notification-types';

describe('ticket config', () => {
    test('every handled pasted-report concern maps to a real category and subcategory', () => {
        for (const c of HANDLED) {
            const m = CONCERN_TO_CATEGORY[c];
            expect(m).toBeTruthy();
            expect(CATEGORIES[m[0]]).toBeTruthy();
            expect(CATEGORIES[m[0]].subs[m[1]]).toBeTruthy();
        }
    });
    test('concern types that are not handled still map (lock, branch-money)', () => {
        for (const c of ['lock', 'branch-money']) expect(CATEGORIES[CONCERN_TO_CATEGORY[c][0]]).toBeTruthy();
        expect(Object.keys(CONCERN_TYPES).length).toBeGreaterThan(0);
    });
    test('active and finished statuses partition all statuses; legacy done is finished', () => {
        expect([...ACTIVE_STATUSES, ...FINISHED_STATUSES].sort()).toEqual(Object.keys(STATUS).sort());
        expect(isActiveStatus('done')).toBe(false);
        expect(isActiveStatus('escalated')).toBe(true);
        expect(isActiveStatus('waiting')).toBe(true);
    });
    test('leaving the active list needs a note, and support can set every note-required status', () => {
        for (const s of NOTE_REQUIRED) { expect(isActiveStatus(s)).toBe(false); expect(SUPPORT_SETTABLE).toContain(s); }
        expect(SUPPORT_SETTABLE).not.toContain('cancelled'); // only the requester cancels
    });
    test('priority: reports and locks are high, the rest normal', () => {
        expect(defaultPriority('report', 'totals')).toBe('high');
        expect(defaultPriority('lock-access', 'group-lock')).toBe('high');
        expect(defaultPriority('data-fix', 'reopen-transaction')).toBe('high');
        expect(defaultPriority('data-fix', 'mcbu')).toBe('normal');
        expect(defaultPriority('request', 'how-to')).toBe('normal');
    });
});

describe('notification types', () => {
    test('ticket types are always-on and never overlap the compliance types', () => {
        expect(TICKET_TYPE_LIST.length).toBe(5);
        TICKET_TYPE_LIST.forEach((t) => { expect(isTicketType(t)).toBe(true); expect(COMPLIANCE_TYPES).not.toContain(t); });
        expect(ALWAYS_ON_VISIBLE_TYPES).toEqual(TICKET_TYPE_LIST); // delinquent alerts stay dashboard-modal only
        COMPLIANCE_TYPES.forEach((t) => expect(ALWAYS_ON_VISIBLE_TYPES).not.toContain(t));
    });
});
