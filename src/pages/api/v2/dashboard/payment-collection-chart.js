import { findUserById } from '@/lib/graph.functions';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { apiHandler } from '@/services/api-handler';
import { gql } from 'apollo-boost';

const graph = new GraphProvider();

// The SQL behind get_payment_collection_chart runs fn_get_cash_collection_with_filter_v3 once PER DAY, one after
// another (a week = 7 runs, a year = 365). Days are independent, so split the range into a few contiguous chunks and
// run them at the same time. Output is identical (rows are merged and sorted by date); no schema change is needed.
const MAX_PARALLEL_CHUNKS = 6;

const DAY_MS = 24 * 60 * 60 * 1000;
const toUtc = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
};
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);

function splitDateRange(startDate, endDate, maxChunks) {
    const start = toUtc(startDate);
    const totalDays = Math.round((toUtc(endDate) - start) / DAY_MS) + 1;
    const chunks = Math.max(1, Math.min(maxChunks, totalDays));
    const base = Math.floor(totalDays / chunks);
    const extra = totalDays % chunks;

    const ranges = [];
    let offset = 0;
    for (let i = 0; i < chunks; i++) {
        const size = base + (i < extra ? 1 : 0);
        ranges.push({
            startDate: toIso(start + offset * DAY_MS),
            endDate: toIso(start + (offset + size - 1) * DAY_MS),
        });
        offset += size;
    }
    return ranges;
}

export default apiHandler({
    get: getPaymentCollectionChart
});

async function getPaymentCollectionChart(req, res) {
    try {
        const user = await findUserById(req.auth.sub);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized'
            });
        }

        const {
            startDate,
            endDate,
            divisionId,
            regionId,
            areaId,
            branchId,
            loId
        } = req.query;

        const datePattern = /^\d{4}-\d{2}-\d{2}$/;

        if (
            !startDate ||
            !endDate ||
            !datePattern.test(startDate) ||
            !datePattern.test(endDate)
        ) {
            return res.status(400).json({
                success: false,
                message: 'Valid startDate and endDate are required.'
            });
        }

        if (startDate > endDate) {
            return res.status(400).json({
                success: false,
                message: 'startDate cannot be later than endDate.'
            });
        }

        const normalize = (value) => {
            if (!value || value === 'all') return null;
            return String(value);
        };

        const userBranchId =
            user.branchId ||
            user.designatedBranchId ||
            null;

        const effectiveDivisionId =
            normalize(user.divisionId) || normalize(divisionId);

        const effectiveRegionId =
            normalize(user.regionId) || normalize(regionId);

        const effectiveAreaId =
            normalize(user.areaId) || normalize(areaId);

        const effectiveBranchId =
            normalize(userBranchId) || normalize(branchId);

        const effectiveLoId =
            Number(user.role?.rep) === 4
                ? String(user._id)
                : normalize(loId);

        const runChunk = (range) => graph.apollo.query({
            query: gql`
                query GetPaymentCollectionChart(
                    $args: get_payment_collection_chart_arguments!
                ) {
                    get_payment_collection_chart(args: $args) {
                        reportDate
                        newMember
                        totalReloaner
                        mcbuWithdrawals
                        csfWithdrawals
                        mcbuReturnPerson
                        mcbuCsfReturnAmount
                        mcbuInterest
                        fullyPaymentPerson
                        fullyPaymentAmount
                    }
                }
            `,
            variables: {
                args: {
                    startDate: range.startDate,
                    endDate: range.endDate,
                    divisionId: effectiveDivisionId,
                    regionId: effectiveRegionId,
                    areaId: effectiveAreaId,
                    branchId: effectiveBranchId,
                    loId: effectiveLoId
                }
            },
            fetchPolicy: 'network-only'
        });

        const results = await Promise.all(
            splitDateRange(startDate, endDate, MAX_PARALLEL_CHUNKS).map(runChunk)
        );

        // Surface query errors instead of silently returning an empty chart.
        const failed = results.find(r => r?.errors?.length);
        if (failed) {
            throw new Error(failed.errors[0].message);
        }

        const rows = results
            .flatMap(r => r?.data?.get_payment_collection_chart || [])
            .sort((x, y) => String(x.reportDate).localeCompare(String(y.reportDate)));

        return res.status(200).json({
            success: true,
            data: rows
        });

    } catch (error) {
        console.error(
            'Payment Collection Chart API Error:',
            error
        );

        return res.status(500).json({
            success: false,
            message: error.message,
            data: []
        });
    }
}