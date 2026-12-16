// src/lib/support-day-check.js  (pure)
// "Cannot lock / cannot submit": the LO's "close" button (update-group-transaction-status) refuses when a group has NO
// transactions that day or still has DRAFT rows. This lists, per group of the LO, which of those is the reason.
const lc = (v) => String(v ?? '').trim().toLowerCase();

/** weekly groups only collect on their own day; daily groups every day */
export function groupCollectsOn(group, weekday) {
    if (lc(group.occurence) === 'weekly') return lc(group.day) === lc(weekday);
    return true;
}

export function evalDayClose({ groups, rows, weekday }) {
    const byGroup = {};
    rows.forEach((r) => { (byGroup[r.groupId] ??= []).push(r); });
    return groups.map((g) => {
        const list = byGroup[g._id] ?? [];
        const drafts = list.filter((r) => r.draft === true).length;
        const closed = list.filter((r) => lc(r.groupStatus) === 'closed').length;
        const expected = groupCollectsOn(g, weekday);
        let state; let message;
        if (!expected && !list.length) { state = 'skip'; message = `Not a collection day for ${g.name} (${g.occurence} ${g.day ?? ''}). Does not block closing.`; }
        else if (!list.length) { state = 'blocked'; message = 'No transaction was saved for this group on that day. The close button needs at least one saved row per group.'; }
        else if (drafts > 0) { state = 'blocked'; message = `${drafts} draft row(s) are still not saved. The LO must save or remove them before closing.`; }
        else if (closed === list.length) { state = 'closed'; message = 'Already closed. If the branch needs to add or change something, use "Reopen a closed transaction".'; }
        else { state = 'ok'; message = `${list.length} row(s) saved, no drafts. This group is ready to close.`; }
        return { groupId: g._id, name: g.name, occurence: g.occurence, rows: list.length, drafts, closed, state, message };
    });
}

export function summariseDayClose(items) {
    const blocked = items.filter((i) => i.state === 'blocked');
    if (blocked.length) return `The LO cannot close because of ${blocked.length} group(s): ${blocked.map((b) => b.name).join(', ')}.`;
    if (items.every((i) => i.state === 'closed' || i.state === 'skip')) return 'Everything is already closed (or not due that day).';
    return 'Nothing blocks the closing from the data. If the LO still cannot close, ask for a screenshot of the message shown and log the case for the developers.';
}
