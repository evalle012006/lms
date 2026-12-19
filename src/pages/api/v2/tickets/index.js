// src/pages/api/v2/tickets/index.js
// Support tickets. Any logged-in user can raise and follow their own tickets; the support team (admin level) sees all and works them.
//   GET  ?counts=1                                   -> numbers for the dashboard card / inbox tabs
//   GET  ?list=mine|unclaimed|assigned|escalated|active|all&status=&category=&q=&limit=&offset=
//   GET  ?id=<ticket id>                             -> ticket + history (+ support edits for the support team)
//   GET  ?similar=1&category=&caseDate=              -> open tickets of your branch for the same category (duplicate warning)
//   GET  ?staff=1                                    -> support team members (to assign)   [support only]
//   POST { action, ... }  create | comment | claim | assign | status | reopen | cancel | priority | category | duplicate | follow | unfollow
import { apiHandler } from '@/services/api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import {
    TICKET_TYPE, fail, requireUser, isStaff, visibleWhere, loadVisibleTicket, loadTicket, listEvents, createTicket, findSimilar,
    comment, claim, assign, setStatus, requesterAction, setPriority, setCategory, markDuplicate, follow, toggleWatch, isWatching, staffList, watchedIds,
} from '@/lib/support-ticket-service';
import { ACTIVE_STATUSES, STATUS_KEYS, CATEGORIES, isActiveStatus } from '@/lib/support-ticket-config';

const graph = new GraphProvider();
const EDIT_TYPE = createGraphType('support_edits', '_id edited_at user_name entity_type reason ticket_ref');
const esc = (s) => String(s ?? '').replace(/[%_\\]/g, '');

export default apiHandler({ get: read, post: write });

const ids = (_unused, alias, where) => graph.query(queryQl(createGraphType('support_cases', '_id')(alias), { where, limit: 2000 })).then((r) => r.data?.[alias]?.length ?? 0);

async function read(req, res) {
    const user = await requireUser(req, res);
    if (!user) return;
    const q = req.query;
    const staff = isStaff(user);

    if (q.staff) {
        if (!staff) return fail(res, 'Only the support team can do this.');
        return res.status(200).json({ success: true, staff: await staffList() });
    }

    if (q.similar) {
        const branchId = user.designatedBranchId || user.branchId;
        const day = /^\d{4}-\d{2}-\d{2}$/.test(q.caseDate ?? '') ? q.caseDate : null;
        return res.status(200).json({ success: true, similar: await findSimilar({ branchId, category: String(q.category ?? ''), caseDate: day, exceptRequester: user._id }) });
    }

    if (q.counts) {
        const scope = await visibleWhere(user);
        const mineWhere = { _and: [{ _or: [{ requester_id: { _eq: user._id } }, { created_by: { _eq: user._id } }] }, { status: { _in: ACTIVE_STATUSES } }] };
        const out = { mineActive: await ids('c', 'mineActive', mineWhere) };
        if (staff) {
            const active = { status: { _in: ACTIVE_STATUSES } };
            const [unclaimed, assigned, escalated, activeAll] = await Promise.all([
                ids('c', 'unclaimed', { _and: [active, { assignee_id: { _is_null: true } }] }),
                ids('c', 'assigned', { _and: [active, { assignee_id: { _eq: user._id } }] }),
                ids('c', 'escalated', { status: { _eq: 'escalated' } }),
                ids('c', 'activeAll', active),
            ]);
            Object.assign(out, { unclaimed, assigned, escalated, active: activeAll });
        } else {
            out.visibleActive = await ids('c', 'visibleActive', { _and: [scope, { status: { _in: ACTIVE_STATUSES } }] });
        }
        return res.status(200).json({ success: true, counts: out, isStaff: staff });
    }

    if (q.id) {
        const t = await loadVisibleTicket(user, q.id);
        if (!t) return fail(res, 'Ticket not found, or you do not have access to it.');
        const [events, watching, children, original, edits] = await Promise.all([
            listEvents(t._id, { includeInternal: staff }),
            isWatching(user._id, t._id),
            graph.query(queryQl(TICKET_TYPE('ch'), { where: { duplicate_of: { _eq: t._id } }, limit: 50 })).then((r) => (r.data?.ch ?? []).map((c) => ({ _id: c._id, ticket_no: c.ticket_no, title: c.title, requester_name: c.requester_name }))),
            t.duplicate_of ? loadTicket(t.duplicate_of).then((o) => (o ? { _id: o._id, ticket_no: o.ticket_no, title: o.title, status: o.status } : null)) : null,
            staff ? graph.query(queryQl(EDIT_TYPE('ed'), { where: { ticket_ref: { _eq: t._id } }, order_by: [{ edited_at: 'desc' }], limit: 50 })).then((r) => r.data?.ed ?? []).catch(() => []) : [],
        ]);
        const owner = t.requester_id === user._id || t.created_by === user._id;
        const active = isActiveStatus(t.status);
        return res.status(200).json({
            success: true, ticket: t, events, watching, duplicates: children, original, edits,
            can: {
                staff, owner, claim: staff && active && !t.assignee_id, assign: staff && active, status: staff,
                comment: !['closed', 'cancelled', 'done'].includes(t.status), internal: staff,
                reopen: (owner || staff) && t.status === 'resolved', cancel: owner && t.status === 'open' && !t.assignee_id,
                duplicate: staff && active, mine: t.assignee_id === user._id,
            },
        });
    }

    // list
    const scope = await visibleWhere(user);
    const view = String(q.list ?? 'mine');
    const parts = [scope];
    if (view === 'mine') {
        const watched = await watchedIds(user._id);
        parts.push({ _or: [{ requester_id: { _eq: user._id } }, { created_by: { _eq: user._id } }, ...(watched.length ? [{ _id: { _in: watched } }] : [])] });
    } else if (!staff && view !== 'branch') {
        parts.push({ requester_id: { _eq: user._id } });
    }
    if (staff && view === 'unclaimed') parts.push({ status: { _in: ACTIVE_STATUSES } }, { assignee_id: { _is_null: true } });
    if (staff && view === 'assigned') parts.push({ status: { _in: ACTIVE_STATUSES } }, { assignee_id: { _eq: user._id } });
    if (staff && view === 'escalated') parts.push({ status: { _eq: 'escalated' } });
    if (view === 'active') parts.push({ status: { _in: ACTIVE_STATUSES } });
    if (q.status && STATUS_KEYS.includes(q.status)) parts.push({ status: { _eq: q.status } });
    if (q.category && CATEGORIES[q.category]) parts.push({ category: { _eq: q.category } });
    const text = esc(q.q).trim().slice(0, 60);
    if (text) parts.push({ _or: ['title', 'ticket_no', 'client_name', 'requester_name', 'branch_name', 'group_name'].map((f) => ({ [f]: { _ilike: `%${text}%` } })) });

    const limit = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 100);
    const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
    const rows = await graph.query(queryQl(TICKET_TYPE('t'), {
        where: { _and: parts }, order_by: [view === 'unclaimed' ? { created_at: 'asc' } : { updated_at: 'desc' }], limit: limit + 1, offset,
    })).then((r) => r.data?.t ?? []);
    const hasMore = rows.length > limit;
    return res.status(200).json({ success: true, tickets: rows.slice(0, limit), hasMore, offset, limit });
}

async function write(req, res) {
    const user = await requireUser(req, res);
    if (!user) return;
    const b = req.body ?? {};
    const action = String(b.action ?? '');

    if (action === 'create') {
        const r = await createTicket(user, b);
        if (r.duplicateOf) return fail(res, 'Someone in your branch may already have reported this.', { similar: r.duplicateOf });
        if (r.error) return fail(res, r.error);
        return res.status(200).json({ success: true, ticket: { _id: r.ticket._id, ticket_no: r.ticket.ticket_no } });
    }
    if (action === 'follow') { const r = await follow(user, String(b.id ?? '')); return r.error ? fail(res, r.error) : res.status(200).json({ success: true, ...r }); }

    const ticket = await loadVisibleTicket(user, b.id);
    if (!ticket) return fail(res, 'Ticket not found, or you do not have access to it.');

    let r;
    switch (action) {
        case 'comment': r = await comment(user, ticket, b.body, b.internal === true); break;
        case 'claim': r = await claim(user, ticket); break;
        case 'assign': r = await assign(user, ticket, b.assigneeId ? String(b.assigneeId) : null); break;
        case 'status': r = await setStatus(user, ticket, String(b.status ?? ''), b.note); break;
        case 'reopen': case 'cancel': r = await requesterAction(user, ticket, action, b.note); break;
        case 'priority': r = await setPriority(user, ticket, String(b.priority ?? '')); break;
        case 'category': r = await setCategory(user, ticket, String(b.category ?? ''), b.subcategory ? String(b.subcategory) : null); break;
        case 'duplicate': r = await markDuplicate(user, ticket, String(b.originalId ?? '')); break;
        case 'unfollow': r = await toggleWatch(user, ticket, false); break;
        default: return fail(res, 'Unknown action.');
    }
    return r.error ? fail(res, r.error, r.taken ? { taken: true } : {}) : res.status(200).json({ success: true, ...r });
}
