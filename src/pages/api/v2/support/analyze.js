// src/pages/api/v2/support/analyze.js
// GET ?loanId=&rowId=  (rowId optional: defaults to the row on the system date, else the newest row)
// Read-only. Compares the transaction with its loan, group and client and lists what looks wrong.
import { apiHandler } from '@/services/api-handler';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { analyzeLoan } from '@/lib/support-analyze-service';
import { R } from '@/lib/api/role-rules';

export default apiHandler({ get: analyze }, { roles: R.ADMIN });

async function analyze(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const out = await analyzeLoan({ loanId: String(req.query.loanId ?? ''), rowId: req.query.rowId ? String(req.query.rowId) : null, date: req.query.date ? String(req.query.date) : null });
    if (out.error) return fail(res, out.error);
    return res.status(200).json(out);
}
