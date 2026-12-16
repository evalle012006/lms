// src/lib/support-history.js  (pure)
// `history` is the snapshot of the figures a collection started the transaction with. saveV2 stores it on the
// cashCollections row and copies it to the loan (loan.history = collection.history). When support changes the
// figures that history repeats, the snapshot has to follow, or the LOR keeps showing the old numbers.
//
// Only the figures that are the same thing in both places are mapped. history.loanBalance (the balance BEFORE the payment),
// history.activeLoan (the target before a payoff), amountRelease and loanCycle are never touched here.
export const HISTORY_MAP = { paymentCollection: 'collection', excess: 'excess', remarks: 'remarks', advanceDays: 'advanceDays' };

/**
 * @param {object|null} history the row's current history
 * @param {Record<string, any>} set the (already normalised) column values about to be written to the row
 * @returns {{ history: object, touched: string[] } | null} null when nothing in `set` is repeated in history
 */
export function nextHistory(history, set) {
    const touched = Object.keys(HISTORY_MAP).filter((f) => f in set);
    if (!touched.length) return null;
    const base = history && typeof history === 'object' && !Array.isArray(history) ? history : {};
    const next = { ...base };
    for (const f of touched) next[HISTORY_MAP[f]] = set[f];
    return { history: next, touched: touched.map((f) => HISTORY_MAP[f]) };
}
