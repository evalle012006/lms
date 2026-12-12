// GET -> the caller's passkeys. POST { action:'remove', id } removes one of the caller's own.
// POST { action:'remove-all', userId, reason } BM (own branch) / supervisors / root: lost phone.
import { apiHandler } from '@/services/api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, updateQl } from '@/lib/graph/graph.util';
import { findUserById } from '@/lib/graph.functions';
import { logAudit } from '@/lib/audit';
import moment from 'moment';

const graph = new GraphProvider();
const KEYS = createGraphType('staff_passkeys', '_id user_id device_name created_at last_used_at revoked_at');

export default apiHandler({ get: list, post: act });

async function list(req, res) {
    const rows = await graph.query(queryQl(KEYS('k'), { where: { user_id: { _eq: req.auth.sub }, revoked_at: { _is_null: true } }, order_by: [{ created_at: 'asc' }] })).then((r) => r.data?.k ?? []);
    return res.status(200).json({ success: true, passkeys: rows });
}

async function act(req, res) {
    const { action, id, userId, reason } = req.body || {};
    const now = moment().toISOString();
    if (action === 'remove') {
        const [row] = await graph.query(queryQl(KEYS('k'), { where: { _id: { _eq: id } } })).then((r) => r.data?.k ?? []);
        if (!row || row.user_id !== req.auth.sub) return res.status(200).json({ success: false, message: 'Not found.' });
        await graph.mutation(updateQl(KEYS('u'), { where: { _id: { _eq: id } }, set: { revoked_at: now } }));
        await logAudit(req, { action: 'PASSKEY_REMOVED', category: 'AUTH', severity: 'INFO', description: `Passkey removed (${row.device_name ?? 'phone'})` }).catch(() => undefined);
        return res.status(200).json({ success: true });
    }
    if (action === 'remove-all') {
        const me = await findUserById(req.auth.sub);
        const target = await findUserById(userId);
        const isSup = me?.root === true || [1, 2, 3].includes(me?.role?.rep);
        if (!isSup) return res.status(200).json({ success: false, message: 'Only a Branch Manager or above can do this.' });
        if (!target) return res.status(200).json({ success: false, message: 'User not found.' });
        if (me.role?.rep === 3 && target.designatedBranchId !== me.designatedBranchId) return res.status(200).json({ success: false, message: 'This user is outside your branch.' });
        if (!reason || String(reason).trim().length < 5) return res.status(200).json({ success: false, message: 'Give a reason (at least 5 characters).' });
        await graph.mutation(updateQl(KEYS('u'), { where: { user_id: { _eq: userId }, revoked_at: { _is_null: true } }, set: { revoked_at: now } }));
        await logAudit(req, { action: 'PASSKEYS_REVOKED', category: 'AUTH', severity: 'WARNING', description: `All passkeys removed for ${userId}: ${reason}` }).catch(() => undefined);
        return res.status(200).json({ success: true });
    }
    return res.status(200).json({ success: false, message: 'Unknown action.' });
}
