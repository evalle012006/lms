// src/lib/support-group-actions.js  (pure)
// Two quick fixes the branches ask for all day:
//   * "pa add po ng slot hanggang #18"  -> raise the group's capacity and open the new slot numbers
//   * "pa open po ng transaction"       -> set a closed day of a group back to pending
export const MAX_NEW_SLOTS = 20;
export const MAX_CAPACITY = 60;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** What the group should look like after adding slots up to `toSlot`. Existing free slots are kept (never reset). */
export function planAddSlots({ capacity, availableSlots, toSlot }) {
    const cap = Math.round(num(capacity));
    const to = Math.round(num(toSlot));
    if (!(to > 0) || to !== num(toSlot)) return { error: 'Enter the last slot number as a whole number (for example 18).' };
    if (to <= cap) return { error: `The group already has ${cap} slots. Enter a number higher than ${cap}.` };
    if (to - cap > MAX_NEW_SLOTS) return { error: `Adding more than ${MAX_NEW_SLOTS} slots at once looks like a typo. Check the number.` };
    if (to > MAX_CAPACITY) return { error: `A group cannot go above ${MAX_CAPACITY} slots.` };
    const keep = (Array.isArray(availableSlots) ? availableSlots : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const added = Array.from({ length: to - cap }, (_, i) => cap + 1 + i);
    const slots = [...new Set([...keep, ...added])].sort((a, b) => a - b);
    return { capacity: to, availableSlots: slots, added, status: 'available' };
}

export const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
