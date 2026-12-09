//src/lib/unclaimed-calculations.js
const toCents = (value) => {
    const amount = Number(value ?? 0);

    return Number.isFinite(amount)
        ? Math.round(amount * 100)
        : 0;
};

export function calculateOffsetAmounts(collection = {}) {
    const totalReturnCents = toCents(collection.mcbuReturnAmt);
    const csfCents = toCents(collection.csfReturnAmt);
    const paymentCollectionCents = toCents(collection.paymentCollection);
    const mcbuCents = totalReturnCents - csfCents;
    const unclaimedAmountCents =
        totalReturnCents - paymentCollectionCents;

    return {
        mcbu: mcbuCents / 100,
        csf: csfCents / 100,
        totalReturn: totalReturnCents / 100,
        paymentCollection: paymentCollectionCents / 100,
        unclaimedAmount: unclaimedAmountCents / 100,

        mcbuCents,
        csfCents,
        totalReturnCents,
        paymentCollectionCents,
        unclaimedAmountCents,
    };
}

export function calculateOffsetAmountsFromBalances({
    mcbu = 0,
    csf = 0,
    paymentCollection = 0,
} = {}) {
    const mcbuCents = toCents(mcbu);
    const csfCents = toCents(csf);

    return calculateOffsetAmounts({
        mcbuReturnAmt: (mcbuCents + csfCents) / 100,
        csfReturnAmt: csfCents / 100,
        paymentCollection,
    });
}