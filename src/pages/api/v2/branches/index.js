import { BRANCH_COH_FIELDS, BRANCH_FIELDS, USER_FIELDS } from '@/lib/graph.fields';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, updateQl } from '@/lib/graph/graph.util';
import { findUserById } from '@/lib/graph.functions'; // CONFIRM this import path for findUserById
import { resolveCohEditPermission } from '@/lib/coh-permissions';
import { apiHandler } from '@/services/api-handler';
import { logAudit } from '@/lib/audit';
import { validateBranchCode } from '@/lib/branch-code';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();

const USER_TYPE = (alias) => createGraphType('users', '_id') (alias);
const addDatedAddedCondition = (date) => !date ? ` { _is_null: true } ` : ` { _eq: "${date}" }`; 

const BRANCH_TYPE = (date) => createGraphType('branches', `
    ${BRANCH_FIELDS}
    branchManager: users (
        where: {
          role: {
            _contains: {
              shortCode: "branch_manager"
            }
          }
        },
        order_by: { dateAdded: asc },
        limit: 1
      ) {
        ${USER_FIELDS}
    },
    noOfLO: users_aggregate(where: {
        role: {
            _contains: {
                rep: 4
            }
        }
    }) {
        aggregate {  count }
    }

    cashOnHand: branchCOHs (where: { dateAdded: ${addDatedAddedCondition(date) } }){
        ${BRANCH_COH_FIELDS}
    }
        
`)('branches');

const BRANCH_UPDATE_RETURN_TYPE = createGraphType('branches', `
    _id
    clientFlowVersion
    lockTransaction
`)('branches');

export default apiHandler({
    get: getBranch,
    post: updateBranch
}, { roles: R.ADMIN });

async function getBranch(req, res) {
    const { _id = null, code = null, date } = req.query;

    let statusCode = 200;
    let response = {};
    const where = _id ? { _id: { _eq: _id } } : { code: { _eq: code } }

    const branch = await graph.query(
        queryQl(BRANCH_TYPE(date), {
            where,
        })
    ).then(res => res.data.branches?.[0])
      .then(res => ({
        ... res,
        branchManager: res?.branchManager?.[0],
        noOfLO: {
            count: res?.noOfLO?.aggregate?.count
        },
      }))

    // ADDED: opt-in so the many other callers of this endpoint pay nothing.
    // Tells the UI whether the current user may edit COH for this branch/date.
    // This is a UX hint only — save-update-coh re-checks on every write.
    let cohPermission;
    if (req.query.includeCohPermission === '1' && _id && date) {
        try {
            const user = req.auth?.sub ? await findUserById(req.auth.sub) : null;
            cohPermission = await resolveCohEditPermission(user, _id, date);
        } catch (err) {
            console.error('COH permission check failed:', err);
            cohPermission = { canEdit: false, reason: 'Unable to verify permission right now.' }; // fail closed
        }
    }

    response = { success: true, branch, cohPermission };

    res.status(statusCode)
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify(response));
}

async function updateBranch(req, res) {
    let statusCode = 200;
    let response = {};

    const branch = req.body;
    const branchId = branch._id;
    delete branch._id;
    delete branch.cashOnHand;
    delete branch.noOfLO;
    // csfEnabled changes only through branches/set-csf-enabled (permission-checked and audited).
    // The branches table posts whole rows, so a stale row must not be able to overwrite it.
    delete branch.csfEnabled;
    // skipClientFaceVerify changes only through branches/set-skip-client-face-verify
    // (root/admin only, audited). A stale table row must not overwrite it.
    delete branch.skipClientFaceVerify;
    delete branch.skipClientFaceVerifyUntil;

    // The table posts whole rows (lock / flow-version toggles), so a legacy code with a
    // space must not block those. Validate only when the code is actually being changed.
    if (branch.code !== undefined) {
        const current = await graph.query(
            queryQl(createGraphType('branches', 'code')('branches'), { where: { _id: { _eq: branchId } } })
        ).then(r => r.data.branches?.[0]?.code);
        if (current !== undefined && branch.code !== current) {
            const codeError = validateBranchCode(branch.code);
            if (codeError) {
                return res.status(400)
                    .setHeader('Content-Type', 'application/json')
                    .end(JSON.stringify({ error: true, fields: ['code'], message: codeError }));
            }
        }
    }

    const branchlock = branch.forLock ?? false;
    delete branch.forLock;
    let resp = null;
    if (!branchlock) {
        resp = await graph.mutation(
            updateQl(BRANCH_UPDATE_RETURN_TYPE, {
                set: { ...branch },
                where: { _id: { _eq: branchId } }
            }),
            updateQl(USER_TYPE(), {
                set: {
                    areaId: branch.areaId,
                    regionId: branch.regionId,
                    divisionId: branch.divisionId,
                },
                where: { designatedBranchId: { _eq: branchId } }
            })
        );
    } else {
        resp = await graph.mutation(
            updateQl(BRANCH_UPDATE_RETURN_TYPE, {
                set: { ...branch },
                where: { _id: { _eq: branchId } }
            })
        );
    }

    response = { success: true, branch: branch };

    logAudit(req, {
        action: branchlock ? 'BRANCH_LOCK_UPDATED' : 'BRANCH_UPDATED',
        category: 'BRANCH',
        entityType: 'branch',
        entityId: branchId,
        branchId,
        description: `Branch updated: ${Object.keys(branch).join(', ')}`,
        afterData: branch,
        metadata: { lockOnly: branchlock },
    });

    res.status(statusCode)
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify(response));
}