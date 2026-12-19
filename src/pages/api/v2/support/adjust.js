// src/pages/api/v2/support/adjust.js
// POST { entity: 'loans'|'cashCollections', scope, date?, statuses?, ops:[{field, mode:'add'|'subtract'|'set', value}], dryRun?, ids?, seen?, reason?, reviewed?, acknowledgeWarnings?, autoLock? }
// dryRun returns a preview (nothing saved). A real run needs reviewed:true and a reason; the group lock rules are the same as every other edit.
import { apiHandler } from '@/services/api-handler';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { runAdjust } from '@/lib/support-adjust-service';
import { R } from '@/lib/api/role-rules';

export default apiHandler({ post: adjust }, { roles: R.ADMIN });

async function adjust(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const b = req.body ?? {};
    if (b.ticketRef != null && (typeof b.ticketRef !== 'string' || b.ticketRef.length > 100)) return fail(res, 'Ticket reference is invalid.');
    const out = await runAdjust({ req, res, user, body: { ...b, ticketRef: b.ticketRef?.trim() || null, dryRun: b.dryRun === true } });
    if (out.error) return fail(res, out.error, out.needsLock ? { needsLock: true } : {});
    return res.status(200).json({ success: true, ...out });
}
