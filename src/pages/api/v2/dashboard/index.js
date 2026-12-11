//src/pages/api/v2/dashboard/index.js

import { findUserById } from '@/lib/graph.functions';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { apiHandler } from '@/services/api-handler';
import { gql } from 'node_modules/apollo-boost/lib/index';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';

const graph = new GraphProvider();

const BRANCHES_TYPE = createGraphType(
    'branches',
    `_id name code areaId regionId divisionId`
)('branches');

export default apiHandler({
    get: getData
});

async function getData(req, res) {
    const user = await findUserById(req.auth.sub);

    const userBranchId =
        user.branchId ??
        user.designatedBranchId ??
        null;

    let { areaId, divisionId, regionId, branchId, loId, filter, date_added, currentDate, type, view } = req.query;

    const get_data = async (selectedDate, group, overrides = {}) => {
        //Timing logs lang wag alarm, para lang makita kung gaano katagal ang query
        const startTime = Date.now();
        // NOTE: keep this as an ARRAY. Both consumers index it: the summary card does resp.data?.[0] and the
        // per-branch fallback does totals?.[0]. Destructuring here (`const [result]`) returned a bare object, so
        // [0] was undefined and the summary / branch performance values came back empty.
        const result = await graph.apollo.query({
            query: gql`
            query get_dashboard_totals_v2 ($args: get_dashboard_totals_v2_arguments!) {
                get_dashboard_totals_v2(args: $args) {
                    data
                }
            }
            `,
            variables: {
                args: {
                    range: filter,
                    dateAdded: selectedDate,
                    currentDate: currentDate,
                    branchId:
                        userBranchId ??
                        overrides.branchId ??
                        branchId ??
                        null,

                    areaId:
                        user.areaId ??
                        overrides.areaId ??
                        areaId ??
                        null,

                    divisionId:
                        user.divisionId ??
                        overrides.divisionId ??
                        divisionId ??
                        null,

                    regionId:
                        user.regionId ??
                        overrides.regionId ??
                        regionId ??
                        null,
                    groupId: null,
                    loId: user.role.rep === 4 ? user._id : loId ?? null
                }
            }
        })
        .then(res => res.data.get_dashboard_totals_v2.map(c => c.data))
          .then(totals => totals.map(total => ({
            group,
            ... total,
            clientMcbuWithdrawals: total.mcbuWithdrawal,
            prev_clientMcbuWithdrawals: total.prev_mcbuWithdrawal,
            pending: total.pendingClients,
            prev_pending: total.prev_pendingClients,
            clientMcbuReturn: total.mcbuReturn,
            prev_clientMcbuReturn: total.prev_mcbuReturn,
            pastDuePerson: total.pastDueNo,
            prev_pastDuePerson: total.prev_pastDueNo,
            mispaymentPerson: total.mispay,
            prev_mispaymentPerson: total.prev_mispay,
            newMember: total.currentReleasePerson_New,
            prev_newMember: total.prev_currentReleasePerson_New,
            fullPayment: total.fullPaymentPerson,
            prev_fullPayment: total.prev_fullPaymentPerson,
            amount: total.currentReleaseAmount,
            prev_amount: total.prev_currentReleaseAmount,
            renewals: total.currentReleasePerson_Rel,
            prev_renewals: total.prev_currentReleasePerson_Rel
          })))

          // Log the query details and duration lang for debugging purposes
            console.log('[Dashboard GraphQL]', {
                group,
                selectedDate,
                branchId: overrides.branchId ?? branchId ?? null,
                durationMs: Date.now() - startTime
            });

        return result;
    }

    // One set-based query for the whole branch performance table. Same scoping precedence as get_data():
    // the signed-in user's own scope always wins over the request filters.
    const getBranchPerformanceSetBased = async (branches, toRow) => {
        if (!branches.length) return [];

        try {
            const result = await graph.apollo.query({
                query: gql`
                query get_dashboard_branch_performance ($args: get_dashboard_branch_performance_arguments!) {
                    get_dashboard_branch_performance(args: $args) {
                        data
                    }
                }
                `,
                variables: {
                    args: {
                        dateAdded: date_added,
                        currentDate: currentDate,
                        branchId: userBranchId ?? branchId ?? null,
                        areaId: user.areaId ?? areaId ?? null,
                        divisionId: user.divisionId ?? divisionId ?? null,
                        regionId: user.regionId ?? regionId ?? null,
                        loId: user.role.rep === 4 ? user._id : loId ?? null
                    }
                },
                fetchPolicy: 'network-only'
            });

            if (result.errors?.length || !result.data?.get_dashboard_branch_performance) {
                throw new Error(result.errors?.[0]?.message ?? 'no data');
            }

            const byBranch = new Map(
                result.data.get_dashboard_branch_performance.map(r => [r.data._id, r.data])
            );

            return branches.map(branch => toRow(branch, byBranch.get(branch._id)));
        } catch (error) {
            console.warn(
                '[Dashboard] get_dashboard_branch_performance unavailable, using per-branch fallback:',
                error.message
            );
            return null;
        }
    };

    if (type === 'performance') {
        try {
            if (view === 'branches') {
                const _and = [];

                if (user.divisionId) {
                    _and.push({
                        divisionId: { _eq: user.divisionId }
                    });
                }

                if (user.regionId) {
                    _and.push({
                        regionId: { _eq: user.regionId }
                    });
                }

                if (user.areaId) {
                    _and.push({
                        areaId: { _eq: user.areaId }
                    });
                }

                if (userBranchId) {
                    _and.push({
                        _id: { _eq: userBranchId }
                    });
                }

                if (!user.divisionId && divisionId) {
                    _and.push({
                        divisionId: { _eq: divisionId }
                    });
                }

                if (!user.regionId && regionId) {
                    _and.push({
                        regionId: { _eq: regionId }
                    });
                }

                if (!user.areaId && areaId) {
                    _and.push({
                        areaId: { _eq: areaId }
                    });
                }

                if (!userBranchId && branchId) {
                    _and.push({
                        _id: { _eq: branchId }
                    });
                }

                const branches = await graph.query(
                    queryQl(BRANCHES_TYPE, {
                        where: { _and },
                        order_by: [{ code: 'asc' }]
                    })
                ).then(r => r.data.branches ?? []);

                const toRow = (branch, total = {}) => {
                    const loanBalance = Number(total.totalLoanBalance || 0);
                    const pastDueAmount = Number(total.pastDueAmount || 0);

                    return {
                        _id: branch._id,
                        name: branch.name,
                        branchName: branch.name,
                        code: branch.code,

                        areaId: branch.areaId,
                        regionId: branch.regionId,
                        divisionId: branch.divisionId,

                        activeClients: Number(total.activeClients || 0),
                        collection: Number(total.loanCollectionDaily || 0),
                        releasePerson:
                            Number(total.currentReleasePerson_New || 0) +
                            Number(total.currentReleasePerson_Rel || 0),
                        releaseAmount: Number(total.currentReleaseAmount || 0),
                        loanBalance,
                        pastDueAmount,
                        par: loanBalance > 0 ? (pastDueAmount / loanBalance) * 100 : 0
                    };
                };

                // Fast path: ONE query for every branch (native query get_dashboard_branch_performance).
                // Falls back to the old one-query-per-branch loop only if that native query is not deployed yet.
                let rows = await getBranchPerformanceSetBased(branches, toRow);

                if (!rows) {
                    const CONCURRENCY_LIMIT = 5;

                    rows = new Array(branches.length);
                    let nextIndex = 0;

                    const worker = async () => {
                        while (nextIndex < branches.length) {
                            const index = nextIndex++;
                            const branch = branches[index];

                            const totals = await get_data(
                                date_added,
                                null,
                                { branchId: branch._id }
                            );

                            rows[index] = toRow(branch, totals?.[0] ?? {});
                        }
                    };

                    await Promise.all(
                        Array.from(
                            { length: Math.min(CONCURRENCY_LIMIT, branches.length) },
                            () => worker()
                        )
                    );
                }

                res.status(200)
                    .setHeader('Content-Type', 'application/json')
                    .end(JSON.stringify({
                        success: true,
                        data: rows
                    }));

                return;
            }

            res.status(200)
                .setHeader('Content-Type', 'application/json')
                .end(JSON.stringify({
                    success: true,
                    data: []
                }));

            return;

        } catch (error) {
            console.error('Dashboard performance error:', error);

            res.status(500)
                .setHeader('Content-Type', 'application/json')
                .end(JSON.stringify({
                    success: false,
                    data: [],
                    message: error.message
                }));

            return;
        }
    }

    if (type === 'summary') {
        try {
            const result = await get_data(date_added);

            return res.status(200).json({
                success: true,
                data: result
            });

        } catch (error) {
            console.error('Dashboard summary error:', error);

            return res.status(500).json({
                success: false,
                data: [],
                message: error.message
            });
        }
    }

    res.status(200)
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify({
            data: []
        }));
}