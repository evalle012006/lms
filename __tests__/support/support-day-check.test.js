import { evalDayClose, summariseDayClose, groupCollectsOn } from '@/lib/support-day-check';
const groups = [{ _id: 'a', name: 'Orchids', occurence: 'daily' }, { _id: 'b', name: 'Eagle', occurence: 'weekly', day: 'Friday' }, { _id: 'c', name: 'Audi', occurence: 'weekly', day: 'Monday' }, { _id: 'd', name: 'Iris', occurence: 'daily' }];
test('blocked by no rows / drafts; weekly off-day skipped; closed', () => {
    const rows = [{ groupId: 'a', draft: true }, { groupId: 'a', draft: false }, { groupId: 'b', draft: false, groupStatus: 'closed' }];
    const r = evalDayClose({ groups, rows, weekday: 'friday' });
    expect(r.map((x) => x.state)).toEqual(['blocked', 'closed', 'skip', 'blocked']);
    expect(r[0].message).toMatch(/1 draft/); expect(r[3].message).toMatch(/No transaction/);
    expect(summariseDayClose(r)).toMatch(/Orchids, Iris/);
});
test('weekday rule', () => { expect(groupCollectsOn({ occurence: 'weekly', day: 'Friday' }, 'friday')).toBe(true); expect(groupCollectsOn({ occurence: 'daily' }, 'sunday')).toBe(true); });
