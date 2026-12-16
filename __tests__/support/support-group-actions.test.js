import { planAddSlots } from '@/lib/support-group-actions';
test('adds the new slots and keeps the free ones', () => {
    const r = planAddSlots({ capacity: 15, availableSlots: [3, '7'], toSlot: 18 });
    expect(r).toMatchObject({ capacity: 18, added: [16, 17, 18], availableSlots: [3, 7, 16, 17, 18], status: 'available' });
});
test('rejects a number that is not higher / is a typo', () => {
    expect(planAddSlots({ capacity: 18, availableSlots: [], toSlot: 18 }).error).toMatch(/already has 18/);
    expect(planAddSlots({ capacity: 18, availableSlots: [], toSlot: 80 }).error).toBeTruthy();
    expect(planAddSlots({ capacity: 18, availableSlots: [], toSlot: 'x' }).error).toBeTruthy();
});
test('empty free list', () => {
    expect(planAddSlots({ capacity: 16, availableSlots: null, toSlot: 17 }).availableSlots).toEqual([17]);
});
