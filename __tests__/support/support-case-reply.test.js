import { buildReply } from '@/lib/support-case-reply';
const defs = { csf: { label: 'CSF balance (after)', type: 'money' }, status: { label: 'Status', type: 'enum' } };
const base = { client: 'DELA CRUZ, ANA', group: 'Woodpecker', slot: 4, date: '2026-12-11', changes: [{ field: 'csf', before: 100, after: 150 }], defs, reason: 'CSF was short by 50', caseId: 'C-1' };
test('english reply names the client, the field with before and after, the reason and the reference', () => {
    const t = buildReply(base);
    expect(t).toContain('Fixed: DELA CRUZ, ANA (Slot 4, Woodpecker) on 2026-12-11.');
    expect(t).toContain('- CSF balance (after): ₱100.00 → ₱150.00');
    expect(t).toContain('What was wrong: CSF was short by 50'); expect(t).toContain('Ref: C-1');
});
test('tagalog reply and a blank value', () => {
    const t = buildReply({ ...base, lang: 'tl', changes: [{ field: 'status', before: null, after: 'active' }] });
    expect(t).toContain('Naayos na po:'); expect(t).toContain('- Status: (blank) → active'); expect(t).toContain('Dahilan:');
});
