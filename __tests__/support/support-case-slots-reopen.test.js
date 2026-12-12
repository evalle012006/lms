import { parseBatch, detectConcern, slotTarget } from '@/lib/support-case-parser';
const first = (t) => parseBatch(t).reports?.[0]?.items?.[0] ?? parseBatch(t).items?.[0];
test('reopen: closed transaction', () => {
    const t = "B0160 Carmen Branch\nGood Afternoon\nDecember 11 ,2026\nLMS CONCERN:paopen po ng lms naka lock po\nnote: closed na po transaction namin\nGenesis Roche";
    expect(detectConcern(t)).toBe('reopen');
    expect(first(t).concern).toBe('reopen');
});
test('slots: list of slot numbers is ONE request, with the last slot', () => {
    const t = "B032 Guagua Branch\nLMS CONCERN: Additional Slot Number\nL010 Group Name:Flamingo Sl#:16,17,18,19,20,21,22,23,24,25,26\nThank you";
    const it = first(t);
    expect(it.concern).toBe('slots');
    expect(parseBatch(t).items?.length ?? parseBatch(t).reports[0].items.length).toBe(1);
    expect(it.group).toBe('Flamingo');
    expect(slotTarget('Sl#:16,17,18,19,20,21,22,23,24,25,26')).toBe(26);
});
test('slots: hanggang #18', () => {
    const it = first("B010 X\nLMS CONCERN: Pa add po nang slot hanggang slot #18\nLo8 Group: Heron\nThank you");
    expect(it.concern).toBe('slots'); expect(it.targets.toSlot.right).toBe(18); expect(it.group).toBe('Heron');
});
test('a new LO account is not a reopen', () => {
    expect(detectConcern('pa-create po ng account for LO12')).toBe('other');
    expect(detectConcern('pa-open po ng account ni LO6 as weekly accelerated')).not.toBe('reopen');
    expect(detectConcern('CSF IN ni Maria sobra')).toBe('csf-in');
});
