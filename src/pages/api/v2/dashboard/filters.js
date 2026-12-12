// GET /api/v2/dashboard/filters
// One request for every dashboard filter dropdown (divisions, regions, areas, branches, loan officers).
// Replaces 5 separate calls (/dashboard/divisions|regions|areas|branches|loan-officers) that each re-queried the
// user and made their own Hasura round trip. The user is looked up once and all 5 lists go to Hasura in ONE request.
// Scoping rules are identical to the individual endpoints, which are left in place.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { apiHandler } from '@/services/api-handler';

const graph = new GraphProvider();

const USER_TYPE = createGraphType('users', `_id areaId divisionId designatedBranchId regionId root role`)('users');

const DIVISION_TYPE = createGraphType('divisions', `_id name`)('divisions');
const REGION_TYPE = createGraphType('regions', `_id name divisionId`)('regions');
const AREA_TYPE = createGraphType('areas', `_id name regionId divisionId`)('areas');
const BRANCH_TYPE = createGraphType('branches', `_id name code areaId regionId divisionId`)('branches');
// Only what the dashboard dropdowns use. The old endpoint also returned the whole `role` object and scope ids
// for every loan officer, which made this response ~1 MB.
const LO_TYPE = createGraphType('users', `_id firstName lastName designatedBranchId`)('loanOfficers');

export default apiHandler({
    get: getFilters
});

async function findUser(id) {
    const [user] = await graph
        .query(queryQl(USER_TYPE, { where: { _id: { _eq: id } } }))
        .then(res => (res.data?.users ?? []).map(u => ({
            ...u,
            areaId: u.root ? null : u.areaId,
            divisionId: u.root ? null : u.divisionId,
            designatedBranchId: u.root ? null : u.designatedBranchId,
            regionId: u.root ? null : u.regionId,
        })));
    return user;
}

async function getFilters(req, res) {
    const user = await findUser(req.auth.sub);
    if (!user) {
        return res.status(404).json({ success: false, message: 'User not found', data: {} });
    }

    // divisions
    const divisionAnd = [];
    if (user.divisionId) divisionAnd.push({ _id: { _eq: user.divisionId } });

    // regions
    const regionAnd = [];
    if (user.regionId) regionAnd.push({ _id: { _eq: user.regionId } });
    if (user.areaId) regionAnd.push({ branches: { areaId: { _eq: user.areaId } } });
    if (user.divisionId) regionAnd.push({ branches: { divisionId: { _eq: user.divisionId } } });
    if (user.designatedBranchId) regionAnd.push({ branches: { _id: { _eq: user.designatedBranchId } } });

    // areas
    const areaAnd = [];
    if (user.regionId) areaAnd.push({ regionId: { _eq: user.regionId } });
    if (user.areaId) areaAnd.push({ _id: { _eq: user.areaId } });
    if (user.divisionId) areaAnd.push({ divisionId: { _eq: user.divisionId } });
    if (user.designatedBranchId) areaAnd.push({ branches: { _id: { _eq: user.designatedBranchId } } });

    // branches
    const branchAnd = [];
    if (user.regionId) branchAnd.push({ regionId: { _eq: user.regionId } });
    if (user.areaId) branchAnd.push({ areaId: { _eq: user.areaId } });
    if (user.divisionId) branchAnd.push({ divisionId: { _eq: user.divisionId } });
    if (user.designatedBranchId) branchAnd.push({ _id: { _eq: user.designatedBranchId } });

    // loan officers
    const loAnd = [{ role: { _contains: { rep: 4 } } }];
    if (user.regionId) loAnd.push({ groups: { branch: { regionId: { _eq: user.regionId } } } });
    if (user.areaId) loAnd.push({ groups: { branch: { areaId: { _eq: user.areaId } } } });
    if (user.divisionId) loAnd.push({ groups: { branch: { divisionId: { _eq: user.divisionId } } } });
    if (user.designatedBranchId) {
        loAnd.push(
            user.role?.rep === 4
                ? { _id: { _eq: user._id } }
                : { designatedBranchId: { _eq: user.designatedBranchId } }
        );
    }
    loAnd.push({ status: { _eq: 'active' } });

    const data = await graph.query(
        queryQl(DIVISION_TYPE, { where: { _and: divisionAnd }, order_by: [{ name: 'asc' }] }),
        queryQl(REGION_TYPE, { where: { _and: regionAnd }, order_by: [{ name: 'asc' }] }),
        queryQl(AREA_TYPE, { where: { _and: areaAnd }, order_by: [{ name: 'asc' }] }),
        queryQl(BRANCH_TYPE, { where: { _and: branchAnd }, order_by: [{ code: 'asc' }] }),
        queryQl(LO_TYPE, { where: { _and: loAnd }, order_by: [{ loNo: 'asc' }] }),
    ).then(r => r.data);

    res.status(200)
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify({
            success: true,
            data: {
                divisions: data.divisions ?? [],
                regions: data.regions ?? [],
                areas: data.areas ?? [],
                branches: data.branches ?? [],
                loanOfficers: data.loanOfficers ?? [],
            },
        }));
}
