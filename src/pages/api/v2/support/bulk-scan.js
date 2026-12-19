// src/pages/api/v2/support/bulk-scan.js
// GET ?check=&branchId=&from=&to=   Read-only scan of one branch for ONE kind of problem. See lib/support-bulk-checks.
import { apiHandler } from '@/services/api-handler';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { getSupportBranchScope } from '@/lib/support-edit-config';
import { scan } from '@/lib/support-bulk-service';
import { R } from '@/lib/api/role-rules';

export default apiHandler({ get: bulkScan }, { roles: R.ADMIN });

async function bulkScan(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const { check, branchId, loId, groupId, from, to } = req.query;
    const scope = getSupportBranchScope(user);
    if (scope && !scope.includes(String(branchId))) return fail(res, 'You do not have access to this branch.');
    const result = await scan({ check: String(check ?? ''), branchId: String(branchId ?? ''), loId: loId ? String(loId) : null, groupId: groupId ? String(groupId) : null, from: from ? String(from) : null, to: to ? String(to) : null });
    if (result.error) return fail(res, result.error);
    return res.status(200).json({ success: true, ...result });
}
