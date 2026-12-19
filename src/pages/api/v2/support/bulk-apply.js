// src/pages/api/v2/support/bulk-apply.js
// POST { check, items: [{ key, entity, id, field, current, expected }], reason, ticketRef? }
// Applies single-field fixes from a bulk scan. Each item is re-verified against the data, runs the normal validation, takes the
// group lock while it saves, and writes a support_edits row (fix_source 'bulk-analyze'). Items with warnings are skipped.
import { apiHandler } from '@/services/api-handler';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { applyBulk } from '@/lib/support-bulk-service';
import { R } from '@/lib/api/role-rules';

export default apiHandler({ post: bulkApply }, { roles: R.ADMIN });

async function bulkApply(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const { check, items, reason, ticketRef } = req.body ?? {};
    if (ticketRef != null && (typeof ticketRef !== 'string' || ticketRef.length > 100)) return fail(res, 'Ticket reference is invalid.');
    const out = await applyBulk({ req, user, check: String(check ?? ''), items, reason, ticketRef: ticketRef?.trim() || null });
    if (out.error) return fail(res, out.error);
    return res.status(200).json({ success: true, ...out });
}
