// src/pages/api/v2/support/patterns.js
// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD  (default: the last 30 days)  — what support fixes, from the support_edits trail.
// Read-only. Aggregates in memory (summarizeEdits); capped at MAX_ROWS newest edits and says so when it truncates.
import moment from 'moment-timezone';
import { apiHandler } from '@/services/api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, aggregateQl } from '@/lib/graph/graph.util';
import { resolveBranchName } from '@/lib/audit';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { summarizeEdits } from '@/lib/support-patterns';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const MAX_ROWS = 5000;
const ROWS_TYPE = createGraphType('support_edits', '_id edited_at user_id user_name entity_type branch_id changes fix_source fix_meta')('edits');
const AGG_TYPE = createGraphType('support_edits', '_id')('edits_agg');
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''));

export default apiHandler({ get: patterns }, { roles: R.ADMIN });

async function patterns(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;

    const to = isDay(req.query.to) ? String(req.query.to) : moment().tz('Asia/Manila').format('YYYY-MM-DD');
    const from = isDay(req.query.from) ? String(req.query.from) : moment(to).subtract(30, 'days').format('YYYY-MM-DD');
    if (from > to) return fail(res, 'The start date is after the end date.');

    // edited_at is timestamptz: use Manila day boundaries so "today" means the support team's today
    const where = { edited_at: { _gte: moment.tz(from, 'Asia/Manila').startOf('day').toISOString(), _lte: moment.tz(to, 'Asia/Manila').endOf('day').toISOString() } };
    const data = await graph.query(
        queryQl(ROWS_TYPE, { where, order_by: [{ edited_at: 'desc' }], limit: MAX_ROWS }),
        aggregateQl(AGG_TYPE, 'aggregate { count }', where)
    ).then((r) => r.data ?? {});
    const edits = data.edits ?? [];
    const total = data.edits_agg?.aggregate?.count ?? edits.length;

    const summary = summarizeEdits(edits);
    const names = await Promise.all(summary.byBranch.slice(0, 15).map((b) => resolveBranchName(b.branch_id)));
    summary.byBranch = summary.byBranch.slice(0, 15).map((b, i) => ({ ...b, name: names[i] ?? null }));
    return res.status(200).json({ success: true, from, to, truncated: total > edits.length, total, ...summary });
}
