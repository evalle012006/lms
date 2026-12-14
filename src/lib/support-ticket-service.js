// src/lib/support-ticket-service.js  (server only)
// Support tickets (table support_cases, migrations 019 + 023). Shared by /api/v2/tickets.
// Rules in one place: who sees a ticket, who may do what, who is told about each event.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, insertQl, updateQl, deleteQl } from '@/lib/graph/graph.util';
import { findUserById } from '@/lib/graph.functions';
import { generateUUID } from '@/lib/utils';
import { canUseSupportEditor } from '@/lib/support-edit-config';
import { getRole } from '@/lib/roles';
import { notifyTicket } from '@/lib/notification-service';
import { TICKET_TYPES } from '@/lib/notification-types';
import {
    CATEGORIES, STATUS, SUPPORT_SETTABLE, NOTE_REQUIRED, MIN_NOTE_LENGTH, LIMITS, PRIORITY_KEYS, defaultPriority,
    isActiveStatus, statusLabel,
} from '@/lib/support-ticket-config';
import moment from 'moment-timezone';

const graph = new GraphProvider();

export const TICKET_FIELDS = `_id ticket_no title description category subcategory priority status source concern_type
    requester_id requester_name requester_role branch_id branch_code branch_name area_id region_id division_id
    assignee_id assignee_name assigned_at first_response_at resolved_at closed_at duplicate_of note
    case_date lo_name group_name slot_no client_name client_id loan_id report_text reported_by
    created_by created_by_name created_at updated_at`;
export const TICKET_TYPE = createGraphType('support_cases', TICKET_FIELDS);
const EVENT_TYPE = createGraphType('support_case_events', '_id case_id event_type actor_id actor_name actor_role body meta is_internal created_at');
const WATCHER_TYPE = createGraphType('support_case_watchers', 'case_id user_id user_name reason added_at');
const USER_LITE = createGraphType('users', '_id firstName lastName email role status');
const BRANCH_LITE = createGraphType('branches', '_id name code');

export const fail = (res, message, extra = {}) => res.status(200).json({ success: false, message, ...extra }); // never 403 (the client logs out on it)
export const str = (v, n = 200) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, n));
const nowIso = () => moment().toISOString();

export const isStaff = (user) => canUseSupportEditor(user);
export const displayName = (u) => `${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim() || u?.email || 'User';
const actorOf = (u) => ({ id: u._id, name: displayName(u) });

export async function requireUser(req, res) {
    const user = await findUserById(req.auth?.sub);
    if (!user) { fail(res, 'User not found.'); return null; }
    return user;
}

// ── who sees what ───────────────────────────────────────────────────────────────────────────────────────────
export async function watchedIds(userId) {
    const rows = await graph.query(queryQl(WATCHER_TYPE('w'), { where: { user_id: { _eq: userId } }, limit: 500 })).then((r) => r.data?.w ?? []);
    return rows.map((r) => r.case_id);
}

/** Support sees everything. Everyone else: their own tickets, tickets they watch, and (managers) their branch / area / region / division. */
export async function visibleWhere(user) {
    if (isStaff(user)) return {};
    const or = [{ requester_id: { _eq: user._id } }, { created_by: { _eq: user._id } }];
    const watched = await watchedIds(user._id);
    if (watched.length) or.push({ _id: { _in: watched } });
    const role = getRole(user);
    const branchId = user.designatedBranchId || user.branchId;
    if (role?.rep === 3 && branchId) or.push({ branch_id: { _eq: branchId } });
    else if (role?.shortCode === 'area_admin' && user.areaId) or.push({ area_id: { _eq: user.areaId } });
    else if (role?.shortCode === 'regional_manager' && user.regionId) or.push({ region_id: { _eq: user.regionId } });
    else if (role?.shortCode === 'deputy_director' && user.divisionId) or.push({ division_id: { _eq: user.divisionId } });
    return { _or: or };
}

export async function loadTicket(id) {
    if (!id) return null;
    const rows = await graph.query(queryQl(TICKET_TYPE('t'), { where: { _id: { _eq: String(id) } }, limit: 1 })).then((r) => r.data?.t ?? []);
    return rows[0] ?? null;
}

/** The ticket, only if this user may see it. */
export async function loadVisibleTicket(user, id) {
    const scope = await visibleWhere(user);
    const rows = await graph.query(queryQl(TICKET_TYPE('t'), { where: { _and: [{ _id: { _eq: String(id ?? '') } }, scope] }, limit: 1 })).then((r) => r.data?.t ?? []);
    return rows[0] ?? null;
}

// ── people to tell ──────────────────────────────────────────────────────────────────────────────────────────
export async function supportUsers() {
    const rows = await graph.query(queryQl(USER_LITE('su'), { where: { role: { _contains: { shortCode: 'support' } } }, limit: 200 })).then((r) => r.data?.su ?? []);
    return rows.filter((u) => u.status == null || String(u.status).toLowerCase() !== 'inactive').map((u) => ({ id: u._id, name: displayName(u) }));
}
async function watchers(caseId) {
    return graph.query(queryQl(WATCHER_TYPE('w'), { where: { case_id: { _eq: caseId } }, limit: 200 })).then((r) => r.data?.w ?? []).then((rows) => rows.map((w) => ({ id: w.user_id, name: w.user_name })));
}
const requesterOf = (t) => ({ id: t.requester_id || t.created_by, name: t.requester_name || t.created_by_name });
const assigneeOf = (t) => (t.assignee_id ? { id: t.assignee_id, name: t.assignee_name } : null);

// ── history ─────────────────────────────────────────────────────────────────────────────────────────────────
export async function addEvent(caseId, user, event_type, { body = null, meta = null, internal = false } = {}) {
    const role = getRole(user)?.shortCode ?? null;
    await graph.mutation(insertQl(EVENT_TYPE('ev'), { objects: [{
        _id: generateUUID(), case_id: caseId, event_type, actor_id: user?._id ?? null, actor_name: user ? displayName(user) : null, actor_role: role,
        body: body ? String(body).slice(0, LIMITS.description) : null, meta, is_internal: !!internal, created_at: nowIso(),
    }] }));
}
export async function listEvents(caseId, { includeInternal }) {
    const where = { case_id: { _eq: caseId }, ...(includeInternal ? {} : { is_internal: { _eq: false } }) };
    return graph.query(queryQl(EVENT_TYPE('ev'), { where, order_by: [{ created_at: 'asc' }], limit: 500 })).then((r) => r.data?.ev ?? []);
}

async function patch(id, set, extraWhere = {}) {
    const r = await graph.mutation(updateQl(TICKET_TYPE('upd'), { set: { ...set, updated_at: nowIso() }, where: { _id: { _eq: id }, ...extraWhere } }));
    return r?.data?.upd?.affected_rows ?? 0;
}

// ── create ──────────────────────────────────────────────────────────────────────────────────────────────────
export async function createTicket(user, b) {
    const title = str(b.title, LIMITS.title);
    const rawDescription = str(b.description, LIMITS.description);
    // quick panel: remember which page the user was on (internal paths only)
    const page = typeof b.pageUrl === 'string' && /^\/[^\s]{0,149}$/.test(b.pageUrl) ? b.pageUrl : null;
    const description = rawDescription && page ? `${rawDescription}\n\n[Raised from page: ${page}]`.slice(0, LIMITS.description) : rawDescription;
    if (!title || title.length < 5) return { error: 'Write a short title (at least 5 characters).' };
    if (!description || description.length < 10) return { error: 'Describe the problem (at least 10 characters): who, which group or client, which day, what is wrong.' };
    const category = CATEGORIES[b.category] ? b.category : null;
    if (!category) return { error: 'Choose a category.' };
    const subcategory = b.subcategory && CATEGORIES[category].subs[b.subcategory] ? b.subcategory : null;
    const caseDate = /^\d{4}-\d{2}-\d{2}$/.test(b.caseDate ?? '') ? b.caseDate : null;

    const branchId = user.designatedBranchId || user.branchId || null;
    const branch = branchId ? await graph.query(queryQl(BRANCH_LITE('br'), { where: { _id: { _eq: branchId } }, limit: 1 })).then((r) => r.data?.br?.[0] ?? null) : null;

    // the same concern is already open for this branch / category / day: show it first. force:true = "it is a different problem"
    if (!b.force) {
        const similar = await findSimilar({ branchId, category, caseDate, exceptRequester: null });
        if (similar.length) return { duplicateOf: similar };
    }

    const _id = `TKT-${moment().tz('Asia/Manila').format('YYYYMMDD')}-${generateUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
    const row = {
        _id, title, description, category, subcategory, priority: defaultPriority(category, subcategory), status: 'open', source: 'portal',
        concern_type: 'other', report_text: description,
        requester_id: user._id, requester_name: displayName(user), requester_role: getRole(user)?.shortCode ?? null,
        branch_id: branchId, branch_code: branch?.code ?? null, branch_name: branch?.name ?? user.designatedBranch ?? null,
        area_id: user.areaId ?? null, region_id: user.regionId ?? null, division_id: user.divisionId ?? null,
        case_date: caseDate, lo_name: str(b.lo, 100), group_name: str(b.group, 100), slot_no: str(b.slot, 10), client_name: str(b.client, 150),
        created_by: user._id, created_by_name: displayName(user), created_at: nowIso(), updated_at: nowIso(),
    };
    const ins = await graph.mutation(insertQl(TICKET_TYPE('ins'), { objects: [row] }));
    const created = ins?.data?.ins?.returning?.[0];
    if (!created) return { error: 'The ticket could not be saved. Try again.' };
    await addEvent(_id, user, 'created', { body: description, meta: { category, subcategory } });

    const support = await supportUsers();
    await notifyTicket({
        type: TICKET_TYPES.CREATED, ticket: created, recipients: support, actor: actorOf(user),
        title: 'New ticket', message: `${displayName(user)}${created.branch_name ? ` (${created.branch_name})` : ''}: ${title}`,
    });
    return { ticket: created };
}

/** Open tickets for the same branch + category (+ day when given): "is someone already reporting this?" */
export async function findSimilar({ branchId, category, caseDate, exceptRequester = null }) {
    if (!branchId || !category) return [];
    const where = { _and: [
        { branch_id: { _eq: branchId } }, { category: { _eq: category } },
        { status: { _in: ['open', 'in-progress', 'waiting', 'escalated'] } },
        ...(caseDate ? [{ case_date: { _eq: caseDate } }] : []),
        ...(exceptRequester ? [{ requester_id: { _neq: exceptRequester } }] : []),
    ] };
    const rows = await graph.query(queryQl(TICKET_TYPE('sim'), { where, order_by: [{ created_at: 'desc' }], limit: 5 })).then((r) => r.data?.sim ?? []);
    return rows.map((t) => ({ _id: t._id, ticket_no: t.ticket_no, title: t.title, status: t.status, requester_name: t.requester_name, created_at: t.created_at }));
}

// ── comment ─────────────────────────────────────────────────────────────────────────────────────────────────
export async function comment(user, ticket, body, internal) {
    const text = str(body, LIMITS.comment);
    if (!text) return { error: 'Write a message first.' };
    const staff = isStaff(user);
    if (internal && !staff) return { error: 'Only the support team can write internal notes.' };
    if (['closed', 'cancelled', 'done'].includes(ticket.status)) return { error: 'This ticket is closed. Open a new ticket, or ask support to reopen it.' };

    await addEvent(ticket._id, user, internal ? 'internal_note' : 'comment', { body: text, internal });
    if (internal) { await patch(ticket._id, {}); return { ok: true }; }

    const set = {};
    if (staff && !ticket.first_response_at) set.first_response_at = nowIso();
    // the requester answered a question: it is back with support
    if (!staff && ticket.status === 'waiting') set.status = ticket.assignee_id ? 'in-progress' : 'open';
    await patch(ticket._id, set);

    const preview = text.length > 140 ? `${text.slice(0, 140)}…` : text;
    const requester = requesterOf(ticket);
    const to = staff ? [requester, ...(await watchers(ticket._id))] : (assigneeOf(ticket) ? [assigneeOf(ticket)] : await supportUsers());
    await notifyTicket({ type: TICKET_TYPES.COMMENT, ticket, recipients: to, actor: actorOf(user), title: 'New reply', message: `${displayName(user)}: ${preview}` });
    return { ok: true };
}

// ── claim / assign ──────────────────────────────────────────────────────────────────────────────────────────
/** Atomic: only succeeds while nobody has the ticket, so two people clicking at once cannot both get it. */
export async function claim(user, ticket) {
    if (!isStaff(user)) return { error: 'Only the support team can take a ticket.' };
    if (!isActiveStatus(ticket.status)) return { error: 'This ticket is already finished.' };
    const set = { assignee_id: user._id, assignee_name: displayName(user), assigned_at: nowIso(), status: 'in-progress' };
    if (!ticket.first_response_at) set.first_response_at = nowIso();
    const n = await patch(ticket._id, set, { assignee_id: { _is_null: true } });
    if (!n) {
        const now = await loadTicket(ticket._id);
        return { error: `${now?.assignee_name || 'Someone else'} already took this ticket.`, taken: true };
    }
    await addEvent(ticket._id, user, 'assigned', { meta: { to: displayName(user), self: true } });
    await notifyTicket({
        type: TICKET_TYPES.ASSIGNED, ticket, recipients: [requesterOf(ticket), ...(await watchers(ticket._id))], actor: actorOf(user),
        title: 'Being handled', message: `${displayName(user)} is working on your ticket.`,
    });
    return { ok: true };
}

/** Hand it to a colleague, or release it back to the inbox (assigneeId empty). */
export async function assign(user, ticket, assigneeId) {
    if (!isStaff(user)) return { error: 'Only the support team can assign a ticket.' };
    if (!isActiveStatus(ticket.status)) return { error: 'This ticket is already finished.' };
    if (!assigneeId) {
        await patch(ticket._id, { assignee_id: null, assignee_name: null, assigned_at: null, status: ticket.status === 'in-progress' ? 'open' : ticket.status });
        await addEvent(ticket._id, user, 'assigned', { meta: { to: null, from: ticket.assignee_name ?? null } });
        return { ok: true };
    }
    const target = await findUserById(assigneeId);
    if (!target || !isStaff(target)) return { error: 'That person is not on the support team.' };
    await patch(ticket._id, { assignee_id: target._id, assignee_name: displayName(target), assigned_at: nowIso(), status: ticket.status === 'open' ? 'in-progress' : ticket.status });
    await addEvent(ticket._id, user, 'assigned', { meta: { to: displayName(target), from: ticket.assignee_name ?? null } });
    const fresh = { ...ticket };
    await notifyTicket({ type: TICKET_TYPES.ASSIGNED, ticket: fresh, recipients: [{ id: target._id, name: displayName(target) }], actor: actorOf(user), title: 'Assigned to you', message: `${displayName(user)} assigned you: ${ticket.title || ticket.client_name || 'ticket'}` });
    return { ok: true };
}

// ── status ──────────────────────────────────────────────────────────────────────────────────────────────────
export async function setStatus(user, ticket, status, note) {
    if (!isStaff(user)) return { error: 'Only the support team can change the status.' };
    if (!SUPPORT_SETTABLE.includes(status)) return { error: 'Unknown status.' };
    if (ticket.status === status) return { error: `The ticket is already ${statusLabel(status).toLowerCase()}.` };
    const text = str(note, LIMITS.note);
    if (NOTE_REQUIRED.includes(status) && (!text || text.length < MIN_NOTE_LENGTH)) return { error: `Write a short note (at least ${MIN_NOTE_LENGTH} characters) saying what was done or why it is not handled.` };

    const set = { status };
    if (text) set.note = text;
    if (!isActiveStatus(status)) { set.resolved_at = nowIso(); if (status === 'closed' || status === 'not-handled') set.closed_at = nowIso(); }
    else { set.resolved_at = null; set.closed_at = null; }
    if (!ticket.first_response_at) set.first_response_at = nowIso();
    await patch(ticket._id, set);
    await addEvent(ticket._id, user, 'status', { body: text, meta: { from: ticket.status, to: status } });

    // escalated is only a filtered view for the developers: nobody is told
    if (status !== 'escalated') {
        const labels = { 'in-progress': 'Back in progress', waiting: 'We need your reply', resolved: 'Resolved', closed: 'Closed', 'not-handled': 'Not handled', open: 'Reopened' };
        await notifyTicket({
            type: TICKET_TYPES.STATUS, ticket, recipients: [requesterOf(ticket), ...(await watchers(ticket._id))], actor: actorOf(user),
            title: labels[status] ?? statusLabel(status), message: text || `Status: ${statusLabel(status)}`,
        });
    }
    return { ok: true };
}

/** The requester's own moves: reopen a resolved ticket, or cancel one that nobody has started. */
export async function requesterAction(user, ticket, action, note) {
    const isOwner = ticket.requester_id === user._id || ticket.created_by === user._id;
    if (!isOwner && !isStaff(user)) return { error: 'Only the person who raised the ticket can do this.' };
    if (action === 'reopen') {
        if (!['resolved'].includes(ticket.status)) return { error: 'Only a resolved ticket can be reopened.' };
        const text = str(note, LIMITS.note);
        if (!text || text.length < MIN_NOTE_LENGTH) return { error: 'Tell us what is still wrong (at least 10 characters).' };
        await patch(ticket._id, { status: ticket.assignee_id ? 'in-progress' : 'open', resolved_at: null, closed_at: null });
        await addEvent(ticket._id, user, 'status', { body: text, meta: { from: 'resolved', to: 'reopened' } });
        const to = assigneeOf(ticket) ? [assigneeOf(ticket)] : await supportUsers();
        await notifyTicket({ type: TICKET_TYPES.STATUS, ticket, recipients: to, actor: actorOf(user), title: 'Reopened', message: `${displayName(user)}: ${text}` });
        return { ok: true };
    }
    if (action === 'cancel') {
        if (ticket.status !== 'open' || ticket.assignee_id) return { error: 'Support already started on this ticket. Write a message instead.' };
        await patch(ticket._id, { status: 'cancelled', resolved_at: nowIso(), closed_at: nowIso(), note: str(note, LIMITS.note) });
        await addEvent(ticket._id, user, 'status', { body: str(note, LIMITS.note), meta: { from: 'open', to: 'cancelled' } });
        return { ok: true };
    }
    return { error: 'Unknown action.' };
}

export async function setPriority(user, ticket, priority) {
    if (!isStaff(user)) return { error: 'Only the support team can change the priority.' };
    if (!PRIORITY_KEYS.includes(priority)) return { error: 'Unknown priority.' };
    await patch(ticket._id, { priority });
    await addEvent(ticket._id, user, 'priority', { meta: { from: ticket.priority, to: priority } });
    return { ok: true };
}

export async function setCategory(user, ticket, category, subcategory) {
    if (!isStaff(user)) return { error: 'Only the support team can change the category.' };
    if (!CATEGORIES[category]) return { error: 'Unknown category.' };
    const sub = subcategory && CATEGORIES[category].subs[subcategory] ? subcategory : null;
    await patch(ticket._id, { category, subcategory: sub });
    await addEvent(ticket._id, user, 'category', { meta: { from: ticket.category, to: category, sub } });
    return { ok: true };
}

// ── duplicates ──────────────────────────────────────────────────────────────────────────────────────────────
/** B is the same concern as A: B is closed, its requester follows A. No chains: if A is itself a duplicate the link goes to A's parent. */
export async function markDuplicate(user, ticket, originalId) {
    if (!isStaff(user)) return { error: 'Only the support team can mark a duplicate.' };
    // support types the ticket number (SUP-0012); an id works too
    const ref = String(originalId ?? '').trim();
    let original = ref ? (await graph.query(queryQl(TICKET_TYPE('o'), { where: { _or: [{ _id: { _eq: ref } }, { ticket_no: { _eq: ref.toUpperCase() } }] }, limit: 1 })).then((r) => r.data?.o?.[0] ?? null)) : null;
    if (!original) return { error: 'The original ticket was not found.' };
    if (original.duplicate_of) original = await loadTicket(original.duplicate_of) ?? original;
    if (original._id === ticket._id) return { error: 'A ticket cannot be a duplicate of itself.' };
    if (!isActiveStatus(ticket.status)) return { error: 'This ticket is already finished.' };

    await patch(ticket._id, { duplicate_of: original._id, status: 'closed', resolved_at: nowIso(), closed_at: nowIso(), note: `Duplicate of ${original.ticket_no}` });
    await addEvent(ticket._id, user, 'duplicate', { meta: { of: original._id, ticket_no: original.ticket_no } });
    await addEvent(original._id, user, 'duplicate', { body: `${ticket.ticket_no} was closed as a duplicate of this ticket.`, meta: { child: ticket._id }, internal: true });

    // the duplicate's requester (and its watchers) now follow the original
    const people = [requesterOf(ticket), ...(await watchers(ticket._id))].filter((p) => p.id && p.id !== original.requester_id);
    for (const p of people) {
        await graph.mutation(insertQl(WATCHER_TYPE('wa'), { objects: [{ case_id: original._id, user_id: p.id, user_name: p.name ?? null, reason: 'duplicate', added_at: nowIso() }], on_conflict: { constraint: 'support_case_watchers_pkey', update_columns: [] } })).catch(() => null);
    }
    await notifyTicket({
        type: TICKET_TYPES.DUPLICATE, ticket, recipients: [requesterOf(ticket)], actor: actorOf(user),
        title: 'Same as another ticket', message: `Your ticket is the same as ${original.ticket_no}. You will get updates from ${original.ticket_no}.`,
    });
    return { ok: true, original: { _id: original._id, ticket_no: original.ticket_no } };
}

export async function toggleWatch(user, ticket, on) {
    if (on) {
        await graph.mutation(insertQl(WATCHER_TYPE('wa'), { objects: [{ case_id: ticket._id, user_id: user._id, user_name: displayName(user), reason: 'manual', added_at: nowIso() }], on_conflict: { constraint: 'support_case_watchers_pkey', update_columns: [] } }));
    } else {
        await graph.mutation(deleteQl(WATCHER_TYPE('wd'), { case_id: { _eq: ticket._id }, user_id: { _eq: user._id } }));
    }
    return { ok: true };
}
/** "Follow" a ticket you were shown as a possible duplicate: same branch only (or support). */
export async function follow(user, ticketId) {
    const t = await loadTicket(ticketId);
    const branchId = user.designatedBranchId || user.branchId;
    if (!t || (!isStaff(user) && !(branchId && t.branch_id === branchId))) return { error: 'That ticket was not found.' };
    await toggleWatch(user, t, true);
    return { ok: true, ticket: { _id: t._id, ticket_no: t.ticket_no } };
}
export const isWatching = async (userId, caseId) => (await graph.query(queryQl(WATCHER_TYPE('w'), { where: { case_id: { _eq: caseId }, user_id: { _eq: userId } }, limit: 1 })).then((r) => r.data?.w ?? [])).length > 0;
export async function staffList() {
    const rows = await graph.query(queryQl(USER_LITE('su'), { where: { _or: [{ role: { _contains: { shortCode: 'support' } } }, { role: { _contains: { shortCode: 'admin' } } }] }, limit: 200 })).then((r) => r.data?.su ?? []);
    return rows.map((u) => ({ id: u._id, name: displayName(u) }));
}
export { STATUS };
