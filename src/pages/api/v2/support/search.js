// src/pages/api/v2/support/search.js
// GET ?q=<name or id>  — find clients (all branches; support is a global role) with their loans.
import { apiHandler } from '@/services/api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { requireSupportUser } from '@/lib/support-edit-service';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const CLIENT_TYPE = createGraphType('client', '_id fullName firstName lastName status branchId branchName groupName loId')('clients');
const LOAN_TYPE = createGraphType('loans', '_id clientId loanCycle status principalLoan amountRelease loanBalance mcbu csf dateGranted groupName groupId slotNo')('loans');

export default apiHandler({ get: search }, { roles: R.ADMIN });

async function search(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;

    const q = String(req.query.q ?? '').trim();
    if (q.length < 3) return res.status(200).json({ success: false, message: 'Type at least 3 characters.' });

    // words in any order ("Corona Joselyn" finds "Corona, Joselyn"); an id is looked up directly. Fewer OR branches also keep the trigram indexes (migration 020) usable.
    const tokens = q.split(/[\s,]+/).map((t) => t.replace(/[%_]/g, '')).filter((t) => t.length > 1).slice(0, 5);
    const nameWhere = { _and: tokens.map((t) => ({ fullName: { _ilike: `%${t}%` } })) };
    const clients = await graph.query(queryQl(CLIENT_TYPE, {
        where: /^[\w-]{16,}$/.test(q) ? { _or: [{ _id: { _eq: q } }, nameWhere] } : nameWhere,
        order_by: [{ fullName: 'asc' }], limit: 20,
    })).then((r) => r.data?.clients ?? []);

    let loans = [];
    if (clients.length) {
        loans = await graph.query(queryQl(LOAN_TYPE, {
            where: { clientId: { _in: clients.map((c) => c._id) } }, order_by: [{ dateGranted: 'desc' }],
        })).then((r) => r.data?.loans ?? []);
    }
    const byClient = {};
    for (const l of loans) (byClient[l.clientId] ||= []).push(l);

    return res.status(200).json({
        success: true,
        clients: clients.map((c) => ({ ...c, loans: (byClient[c._id] ?? []).sort((a, b) => Number(b.loanCycle) - Number(a.loanCycle)) })),
    });
}
