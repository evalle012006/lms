// src/pages/api/v2/support/analyze-fix.js
// POST { loanId, rowId?, items: [{ entity, id, field, current, expected }], reason, ticketRef?, dryRun?, reviewed? }
// Two steps: dryRun:true returns what WOULD change (nothing is saved, no lock needed); saving needs reviewed:true and the group lock.
// "Fix now" for Analyze. The server runs Analyze itself again and only applies an item when it is still reported, is marked
// safe (`auto`) and carries the same expected value; the browser's numbers are never trusted. Every record goes through the normal
// validation, the group lock and applyEdit (trail + audit). Records with warnings are skipped (review those in the editor).
import { apiHandler } from '@/services/api-handler';
import { MIN_REASON_LENGTH } from '@/lib/support-edit-config';
import { requireSupportUser, prepareEdit, applyEdit, fail } from '@/lib/support-edit-service';
import { ensureEditLock, groupIdsForRecord } from '@/lib/support-lock';
import { analyzeLoan } from '@/lib/support-analyze-service';
import { R } from '@/lib/api/role-rules';

export const MAX_FIX_ITEMS = 30;
export default apiHandler({ post: analyzeFix }, { roles: R.ADMIN });

async function analyzeFix(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const { loanId, rowId, date, items, ticketRef } = req.body ?? {};
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const dryRun = req.body?.dryRun === true;
    if (!dryRun && req.body?.reviewed !== true) return fail(res, 'Review the changes first, then confirm them.');
    if (!dryRun && reason.length < MIN_REASON_LENGTH) return fail(res, `A reason of at least ${MIN_REASON_LENGTH} characters is required.`);
    if (ticketRef != null && (typeof ticketRef !== 'string' || ticketRef.length > 100)) return fail(res, 'Ticket reference is invalid.');
    if (!Array.isArray(items) || !items.length) return fail(res, 'Select at least one problem to fix.');
    if (items.length > MAX_FIX_ITEMS) return fail(res, `Fix at most ${MAX_FIX_ITEMS} at a time.`);

    const analysis = await analyzeLoan({ loanId: String(loanId ?? ''), rowId: rowId ? String(rowId) : null, date: date ? String(date) : null });
    if (analysis.error) return fail(res, analysis.error);

    const results = []; const groups = new Map();
    for (const it of items) {
        const key = `${it?.entity}:${it?.id}:${it?.field}`;
        const issue = analysis.issues.find((i) => i.entity === it?.entity && i.id === it?.id && i.field === it?.field);
        if (!issue) { results.push({ key, status: 'skipped', message: 'This problem is no longer reported. Analyze again.' }); continue; }
        if (!issue.auto) { results.push({ key, status: 'skipped', message: 'This one needs a closer look: use Sync / Repair so you can review it.' }); continue; }
        if (String(issue.expected) !== String(it.expected)) { results.push({ key, status: 'skipped', message: 'The expected value changed. Analyze again.' }); continue; }
        // what the support user reviewed must still be what is in the data now
        if (!dryRun && 'current' in it && String(it.current ?? '') !== String(issue.current ?? '')) { results.push({ key, status: 'skipped', message: 'The record changed after you reviewed it. Review again.' }); continue; }
        const g = groups.get(`${issue.entity}:${issue.id}`) ?? { entity: issue.entity, id: issue.id, step: issue.step, fields: {} };
        g.fields[issue.field] = issue; groups.set(`${issue.entity}:${issue.id}`, g);
    }

    // owners first (group / branch / officer), then rows, then the loan, then the client
    for (const g of [...groups.values()].sort((a, b) => a.step - b.step)) {
        const fields = Object.keys(g.fields);
        const keyOf = (f) => `${g.entity}:${g.id}:${f}`;
        const skipAll = (message) => fields.forEach((f) => results.push({ key: keyOf(f), status: 'skipped', message }));
        const prepared = await prepareEdit({ entity: g.entity, id: g.id, proposed: Object.fromEntries(fields.map((f) => [f, g.fields[f].expected])), expected: Object.fromEntries(fields.map((f) => [f, g.fields[f].current])) });
        if (prepared.error) { skipAll(prepared.error); continue; }
        if (prepared.validation.errors.length) { skipAll(prepared.validation.errors.map((e) => e.message).join(' ')); continue; }
        if (prepared.validation.warnings.length) { skipAll(`Has warnings, review it in the editor: ${prepared.validation.warnings.map((w) => w.message).join(' ')}`); continue; }
        if (!prepared.changes.length) { skipAll('Already correct.'); continue; }
        if (dryRun) {
            fields.forEach((f) => { const i = g.fields[f]; results.push({ key: keyOf(f), status: 'preview', entity: g.entity, id: g.id, field: f, current: i.current ?? null, expected: i.expected, message: i.message, risk: i.reconcile ? (i.review ? 'high' : 'normal') : null, riskNote: i.reconcile ? 'Advance payments, later edits and reloan carry-over can make the loan differ from its rows on purpose. Check the loan and the rows before you accept.' : null }); });
            continue;
        }
        const lock = await ensureEditLock({ groupIds: await groupIdsForRecord(g.entity, prepared.before), user, res, reason: 'Analyze fix', autoLock: req.body?.autoLock === true });
        if (lock.message) { skipAll(lock.message); continue; }
        const r = await applyEdit({
            req, user, entity: g.entity, id: g.id, prepared, reason: `${reason} [analyze fix]`, ticketRef: ticketRef?.trim() || null, acknowledgedWarnings: false,
            fix: { source: 'analyze', fields: Object.fromEntries(fields.map((f) => [f, { rule: g.fields[f].rule, suggested: g.fields[f].expected }])) },
        });
        fields.forEach((f) => results.push({ key: keyOf(f), status: 'fixed', editId: r.editId }));
    }
    if (dryRun) return res.status(200).json({ success: true, dryRun: true, results, preview: results.filter((r) => r.status === 'preview').length, skipped: results.filter((r) => r.status === 'skipped').length });
    return res.status(200).json({ success: true, results, fixed: results.filter((r) => r.status === 'fixed').length, skipped: results.filter((r) => r.status === 'skipped').length });
}
