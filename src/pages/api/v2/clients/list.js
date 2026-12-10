import { CLIENT_FIELDS, GROUP_FIELDS, LOAN_FIELDS, USER_FIELDS } from '@/lib/graph.fields';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { apiHandler } from '@/services/api-handler';

const graph = new GraphProvider();

const COMPLETED_LOANS = `
loans (where: { status: { _eq: "completed" } }, order_by: [{ insertedDateTime: desc, loanCycle: desc }], limit: 1) {
    ${LOAN_FIELDS}
}
`;

const DEFAULT_LOANS = `
loans (where: { status: { _in: ["completed", "active", "pending"] } }, order_by: [{ insertedDateTime: desc, loanCycle: desc }], limit: 1) {
    ${LOAN_FIELDS}
}
`

const RELOAN_CLIENT_LOANS = `
loans (where: { status: { _eq: "active" } }, order_by: [{ insertedDateTime: desc, loanCycle: desc }], limit: 1) {
    ${LOAN_FIELDS}
}
`;

const OFFSET_COLLECTION_TYPE = createGraphType('cashCollections', `
    _id clientId fullName slotNo dateAdded branchId groupId loId mcbuReturnAmt csfReturnAmt paymentCollection
`)('cashCollections');

const SPECIFIC_LOAN_FIELDS = `
    _id clientId branchId groupId loId loanCycle status slotNo coMaker coMakerId
`;

const CLIENT_TYPE = (... additionalFields) => {
    return createGraphType('client', `
        ${CLIENT_FIELDS}
        lo {
            ${USER_FIELDS}
        }
        group {
            ${GROUP_FIELDS}
        }
        ${additionalFields.join('\n')}
    `)('clients');
}

export default apiHandler({
    get: list
});

async function list(req, res) {

    const {mode = null, groupId = null, branchId = null, loId = null, status = null, branchCodes = null, currentDate = null, date = null} = req.query;

    let statusCode = 200;
    let response = {};
    let clients;

    if (mode === 'view_offset_unclaimed_by_date') {
        // Clients who offset on `date` with an unclaimed (extra MCBU / CSF) balance.
        // Offset clients have groupId / loId nulled, so read the offset cash collections instead.
        if (!date || !branchId || !loId || !groupId) {
            return res.status(400).json({ success: false, message: 'date, branchId, loId and groupId are required.' });
        }

        const collections = await graph.query(
            queryQl(OFFSET_COLLECTION_TYPE, {
                where: {
                    dateAdded: { _eq: date },
                    branchId: { _eq: branchId },
                    groupId: { _eq: groupId },
                    loId: { _eq: loId },
                    draft: { _neq: true },
                    remarks: { _contains: { value: 'offset-unclaimed' } },
                },
                order_by: [{ slotNo: 'asc' }]
            })
        ).then(r => r.data.cashCollections);

        const seen = new Set();
        clients = collections
            .filter(cc => cc.clientId && !seen.has(cc.clientId) && seen.add(cc.clientId))
            .map(cc => ({
                _id: cc.clientId,
                fullName: cc.fullName,
                slotNo: cc.slotNo,
                dateOfOffset: cc.dateAdded,
            }));

    } else if (mode === 'view_offset' && status === 'offset') {
        const where = {
            status: { _eq: status },
            branchId: { _eq: branchId ?? '' },
            oldLoId: { _eq: loId ?? '' },
            oldGroupId: { _eq: groupId ?? '' },
        };

        clients = await graph.query(
            queryQl(CLIENT_TYPE(COMPLETED_LOANS), {
                where
            })
        ).then(res => res.data.clients.map(o => ({
            ... o,
            lo: o.lo ?? [],
        })));

    } else if (mode === 'view_active_by_group' && groupId) {
        clients = await graph.query(
            queryQl(CLIENT_TYPE(DEFAULT_LOANS), {
                where:{
                    status: { _eq: 'active' },
                    loans: {
                        status: { _eq: status },
                        branchId: { _eq: branchId },
                    }
                }
            })
        ).then(res => res.data.clients);

    } else if (mode === 'view_by_group' && groupId) {

        clients = await graph.query(
            queryQl(CLIENT_TYPE(DEFAULT_LOANS), {
                where:{
                    loans: {
                        status: { _in: ['completed', 'active', 'pending'] }
                    },
                    groupId: { _eq: groupId }
                }
            })
        ).then(res => res.data.clients);

    } else if (mode === 'view_by_lo' && loId) {
        clients = await graph.query(
            queryQl(CLIENT_TYPE(DEFAULT_LOANS), {
                where:{
                    loId: { _eq: loId },
                    status: { _eq: status }
                }
            })
        ).then(res => res.data.clients);
    } else if (mode === 'view_all_by_branch' && branchId) {
        clients = await graph.query(
            queryQl(CLIENT_TYPE(DEFAULT_LOANS), {
                where:{
                    branchId: { _eq: branchId },
                    status: { _eq: status }
                }
            })
        ).then(res => res.data.clients);
    } else if (mode === 'view_all_by_branch_codes' && branchCodes) {
        const codes = branchCodes?.trim()?.split(",");
        clients = await graph.query(
            queryQl(CLIENT_TYPE(DEFAULT_LOANS), {
                where:{
                   code: { _in: codes }
                }
            })
        ).then(res => res.data.clients);
    } else if (mode === 'view_only_no_exist_loan') {
        if (status === 'active') {
            clients = await graph.query(
                queryQl(CLIENT_TYPE(COMPLETED_LOANS), {
                    where:{
                        groupId: { _eq: groupId },
                        loans: {
                            status: {
                                _eq: 'completed'
                            }
                        },
                        loans_aggregate: {
                            count: {
                            predicate: { _eq: 0 },
                            filter: {
                                status: {
                                    _in: ["pending"]
                                    }
                                }
                            }
                       },
                       status: {
                            _eq: status
                       }
                    }
                })
            ).then(res => res.data.clients.map(c => ({
                ... c.loans?.[0],
                client: c,
            })));
        } else {
            clients = await graph.query(
                queryQl(CLIENT_TYPE(DEFAULT_LOANS), {
                    where:{
                       loId: loId ? { _eq: loId } : { _neq: 'null' },
                       branchId: branchId ? { _eq: branchId }: { _neq: 'null' },
                       groupId: { _eq: groupId },
                       status: { _eq: status },
                       duplicate: { _eq: false },
                       loans_aggregate: {
                            count: {
                            predicate: { _eq: 0 },
                            filter: {
                                    status: {
                                        _in: ["active", "pending", "completed"]
                                    }
                                }
                            }
                       }
                    }
                })
            ).then(res => res.data.clients);
        }
    } else if (mode === 'view_existing_loan') {
        clients = await graph.query(
            queryQl(CLIENT_TYPE(RELOAN_CLIENT_LOANS), {
                where: {
                    status: { _eq: 'active' },
                    groupId: { _eq: groupId },
                    loans: {
                        status: {
                            _eq: 'active'
                        }
                    },
                    
                    loans_aggregate: {
                        count: {
                          predicate: { _eq: 0 },
                          filter: {
                            status: { _eq: 'pending' }
                          }
                        }
                    }
                }
            })
        ).then(res => res.data.clients)
        
        .then(clients => clients.map(c => ({
            ... c.loans?.[0],
            client: c,
        })));
    } else if (mode === 'view_all_by_group_for_transfer' && groupId) {
        clients = await graph.query(
            queryQl(CLIENT_TYPE(DEFAULT_LOANS, `cashCollections (where: { dateAdded: { _eq: "${currentDate}" }, draft: { _neq: true } }) {
                status
            }`), {
                where: {
                    groupId: { _eq: groupId }
                }
            })
        ).then(res => res.data.clients);
    } else if (mode === 'view_comakers_by_group' && groupId) {
        const excludeClientId = req.query.excludeClientId || null;
        const excludeLoanId   = req.query.excludeLoanId   || null;

        const clientsRes = await graph.query(
            queryQl(CLIENT_TYPE(`
                loans (where: { status: { _nin: ["reject", "closed"] } }, order_by: [{ insertedDateTime: desc, loanCycle: desc }], limit: 1) {
                    ${SPECIFIC_LOAN_FIELDS}
                }
            `), {
                where: {
                    groupId: { _eq: groupId },
                    loans: { status: { _nin: ["reject", "closed"] } },
                    ...(excludeClientId ? { _id: { _neq: excludeClientId } } : {}),
                }
            })
        );

        const candidates = clientsRes.data.clients
            .map(c => ({ ...c.loans?.[0], client: c }))
            .filter(l => l.slotNo != null);

        const usedRes = await graph.query(
            queryQl(createGraphType('loans', `_id coMakerId status`)('loans'), {
                where: {
                    groupId:   { _eq: groupId },
                    status:    { _nin: ["reject", "closed"] },
                    coMakerId: { _is_null: false },
                    ...(excludeLoanId ? { _id: { _neq: excludeLoanId } } : {}),
                }
            })
        );
        const usedCoMakerClientIds = new Set(
            (usedRes.data.loans || [])
                .map(l => l.coMakerId)
                .filter(Boolean)
        );

        clients = candidates.filter(l => !usedCoMakerClientIds.has(l.client._id));
    } else {
        clients = await graph.query(
            queryQl(CLIENT_TYPE(DEFAULT_LOANS), {
                where: {
                    status: { _eq: status }
                }
            })
        ).then(res => res.data.clients);
    }
    
    response = {
        success: true,
        clients: clients.map(c => ({
            ... c,
            lo: c.lo ? [c.lo] : [],
            group: c.group ? [c.group] : [],
            cashCollections: c.cashCollections ? c.cashCollections : [],
        }))
    }

    res.status(statusCode)
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify(response));
}

export const config = {
    api: {
      bodyParser: {
        sizeLimit: '20mb',
      },
    },
}