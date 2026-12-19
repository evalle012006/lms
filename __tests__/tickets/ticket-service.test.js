const mockQuery = jest.fn();
const mockMutation = jest.fn();
const mockNotify = jest.fn();
const mockFindUser = jest.fn();
jest.mock('@/lib/graph/graph.provider', () => ({ GraphProvider: class { query(...a) { return mockQuery(...a); } mutation(...a) { return mockMutation(...a); } } }));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: (name) => (alias) => ({ name, alias: alias ?? name }),
    queryQl: (t, d) => ({ kind: 'query', table: t.name, alias: t.alias, ...d }),
    insertQl: (t, d) => ({ kind: 'insert', table: t.name, alias: t.alias, ...d }),
    updateQl: (t, d) => ({ kind: 'update', table: t.name, alias: t.alias, ...d }),
    deleteQl: (t, where) => ({ kind: 'delete', table: t.name, where }),
}));
jest.mock('@/lib/graph.functions', () => ({ findUserById: (...a) => mockFindUser(...a) }));
jest.mock('@/lib/notification-service', () => ({ notifyTicket: (...a) => mockNotify(...a) }));
jest.mock('@/lib/utils', () => ({ generateUUID: () => 'uuid-' + Math.random().toString(16).slice(2, 10) }));

const svc = require('@/lib/support-ticket-service');

const support = { _id: 's1', firstName: 'Sue', lastName: 'Port', role: { rep: 1, shortCode: 'support' } };
const bm = { _id: 'b1', firstName: 'Ben', lastName: 'Manager', role: { rep: 3, shortCode: 'branch_manager' }, designatedBranchId: 'br1' };
const base = { _id: 'T1', ticket_no: 'SUP-0001', title: 'CSF In wrong', status: 'open', requester_id: 'b1', requester_name: 'Ben Manager', created_by: 'b1', assignee_id: null, first_response_at: null, branch_id: 'br1' };

// every mutation succeeds with 1 row unless a test says otherwise
const mutations = () => mockMutation.mock.calls.map((c) => c[0]);
const updates = () => mutations().filter((m) => m.kind === 'update');
const events = () => mutations().filter((m) => m.table === 'support_case_events').map((m) => m.objects[0]);
beforeEach(() => {
    mockQuery.mockReset(); mockMutation.mockReset(); mockNotify.mockReset(); mockFindUser.mockReset();
    mockMutation.mockResolvedValue({ data: { upd: { affected_rows: 1 }, ev: { affected_rows: 1 } } });
    mockQuery.mockResolvedValue({ data: {} });
});

describe('claim', () => {
    test('only support can take a ticket', async () => {
        expect((await svc.claim(bm, base)).error).toMatch(/support team/);
        expect(mockMutation).not.toHaveBeenCalled();
    });
    test('the update only matches while nobody has the ticket (atomic), and the requester is told', async () => {
        const r = await svc.claim(support, base);
        expect(r.ok).toBe(true);
        const u = updates()[0];
        expect(u.where).toMatchObject({ _id: { _eq: 'T1' }, assignee_id: { _is_null: true } });
        expect(u.set).toMatchObject({ assignee_id: 's1', status: 'in-progress' });
        expect(u.set.first_response_at).toBeTruthy();
        expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ type: 'ticket_assigned', recipients: expect.arrayContaining([expect.objectContaining({ id: 'b1' })]) }));
    });
    test('losing the race gives a clear message and notifies nobody', async () => {
        mockMutation.mockResolvedValueOnce({ data: { upd: { affected_rows: 0 } } });
        mockQuery.mockResolvedValueOnce({ data: { t: [{ ...base, assignee_name: 'Ana Reyes' }] } });
        const r = await svc.claim(support, base);
        expect(r.taken).toBe(true);
        expect(r.error).toMatch(/Ana Reyes already took/);
        expect(mockNotify).not.toHaveBeenCalled();
        expect(events()).toHaveLength(0);
    });
    test('a finished ticket cannot be taken', async () => {
        expect((await svc.claim(support, { ...base, status: 'resolved' })).error).toMatch(/finished/);
    });
});

describe('comment', () => {
    test('an internal note is saved but nobody is notified, and only support can write one', async () => {
        expect((await svc.comment(bm, base, 'secret', true)).error).toMatch(/Only the support team/);
        const r = await svc.comment(support, base, 'check the group first', true);
        expect(r.ok).toBe(true);
        expect(events()[0]).toMatchObject({ event_type: 'internal_note', is_internal: true });
        expect(mockNotify).not.toHaveBeenCalled();
    });
    test('a support reply goes to the requester, and is the first response', async () => {
        mockQuery.mockResolvedValue({ data: { w: [] } }); // no watchers
        await svc.comment(support, base, 'We are on it.', false);
        expect(updates()[0].set.first_response_at).toBeTruthy();
        const n = mockNotify.mock.calls[0][0];
        expect(n.type).toBe('ticket_comment');
        expect(n.recipients.map((r) => r.id)).toContain('b1');
        expect(n.actor.id).toBe('s1');
    });
    test('the requester answering a "waiting" ticket puts it back with the assignee', async () => {
        await svc.comment(bm, { ...base, status: 'waiting', assignee_id: 's1', assignee_name: 'Sue Port' }, 'It was Tuesday.', false);
        expect(updates()[0].set.status).toBe('in-progress');
        expect(mockNotify.mock.calls[0][0].recipients).toEqual([{ id: 's1', name: 'Sue Port' }]);
    });
    test('an unassigned ticket: the requester reply goes to every support user', async () => {
        mockQuery.mockResolvedValue({ data: { su: [{ _id: 's1', firstName: 'Sue', lastName: 'Port' }, { _id: 's2', firstName: 'Sam', lastName: 'Lee' }] } });
        await svc.comment(bm, base, 'Any news?', false);
        expect(mockNotify.mock.calls[0][0].recipients.map((r) => r.id)).toEqual(['s1', 's2']);
    });
    test('closed tickets take no replies; empty text is refused', async () => {
        expect((await svc.comment(support, { ...base, status: 'closed' }, 'hi', false)).error).toMatch(/closed/);
        expect((await svc.comment(support, base, '   ', false)).error).toMatch(/Write a message/);
    });
});

describe('setStatus', () => {
    test('resolved / closed / not handled need a real note', async () => {
        expect((await svc.setStatus(support, base, 'resolved', 'ok')).error).toMatch(/note/);
        expect((await svc.setStatus(support, base, 'resolved', 'Set CSF In to 0 on Dec 3.')).ok).toBe(true);
        const u = updates()[0].set;
        expect(u.status).toBe('resolved'); expect(u.resolved_at).toBeTruthy();
    });
    test('escalated to dev is a filtered view only: nobody is notified', async () => {
        expect((await svc.setStatus(support, base, 'escalated', null)).ok).toBe(true);
        expect(mockNotify).not.toHaveBeenCalled();
    });
    test('requesters cannot change status; unknown and unchanged statuses are refused', async () => {
        expect((await svc.setStatus(bm, base, 'closed', 'a long enough note')).error).toMatch(/support team/);
        expect((await svc.setStatus(support, base, 'bogus', null)).error).toMatch(/Unknown/);
        expect((await svc.setStatus(support, base, 'open', null)).error).toMatch(/already/);
        expect((await svc.setStatus(support, base, 'cancelled', 'a long enough note')).error).toMatch(/Unknown/);
    });
    test('going back to an active status clears the finished dates', async () => {
        await svc.setStatus(support, { ...base, status: 'resolved' }, 'in-progress', null);
        expect(updates()[0].set).toMatchObject({ status: 'in-progress', resolved_at: null, closed_at: null });
    });
});

describe('requester actions', () => {
    test('reopen needs a resolved ticket and a reason; cancel only before support starts', async () => {
        expect((await svc.requesterAction(bm, base, 'reopen', 'still wrong, please check again')).error).toMatch(/resolved/);
        expect((await svc.requesterAction(bm, { ...base, status: 'resolved' }, 'reopen', 'no')).error).toMatch(/still wrong/);
        expect((await svc.requesterAction(bm, { ...base, status: 'resolved', assignee_id: 's1', assignee_name: 'Sue Port' }, 'reopen', 'the amount is still 100')).ok).toBe(true);
        expect(updates()[0].set.status).toBe('in-progress');
        mockMutation.mockClear();
        expect((await svc.requesterAction(bm, { ...base, assignee_id: 's1' }, 'cancel', null)).error).toMatch(/already started/);
        expect((await svc.requesterAction(bm, base, 'cancel', null)).ok).toBe(true);
    });
    test('somebody else cannot reopen or cancel your ticket', async () => {
        const other = { ...bm, _id: 'x9' };
        expect((await svc.requesterAction(other, { ...base, status: 'resolved' }, 'reopen', 'not mine but wrong')).error).toMatch(/raised the ticket/);
    });
});

describe('visibleWhere', () => {
    test('support sees everything; a loan officer only their own', async () => {
        expect(await svc.visibleWhere(support)).toEqual({});
        mockQuery.mockResolvedValue({ data: { w: [] } });
        const lo = { _id: 'l1', role: { rep: 4, shortCode: 'loan_officer' }, designatedBranchId: 'br1' };
        const w = await svc.visibleWhere(lo);
        expect(w._or).toEqual([{ requester_id: { _eq: 'l1' } }, { created_by: { _eq: 'l1' } }]);
    });
    test('a branch manager also sees the branch; watched tickets are added', async () => {
        mockQuery.mockResolvedValue({ data: { w: [{ case_id: 'T9' }] } });
        const w = await svc.visibleWhere(bm);
        expect(w._or).toEqual(expect.arrayContaining([{ _id: { _in: ['T9'] } }, { branch_id: { _eq: 'br1' } }]));
    });
});

describe('markDuplicate', () => {
    test('closes the duplicate, links it to the original (not a chain), and the requester follows the original', async () => {
        const original = { ...base, _id: 'T0', ticket_no: 'SUP-0000', requester_id: 'other', duplicate_of: null };
        mockQuery.mockResolvedValueOnce({ data: { o: [original] } }).mockResolvedValue({ data: { w: [] } });
        const r = await svc.markDuplicate(support, { ...base, requester_id: 'b1' }, 'sup-0000');
        expect(r.ok).toBe(true);
        expect(updates()[0].set).toMatchObject({ duplicate_of: 'T0', status: 'closed' });
        const watcher = mutations().find((m) => m.table === 'support_case_watchers');
        expect(watcher.objects[0]).toMatchObject({ case_id: 'T0', user_id: 'b1', reason: 'duplicate' });
        expect(mockNotify.mock.calls[0][0]).toMatchObject({ type: 'ticket_duplicate', recipients: [expect.objectContaining({ id: 'b1' })] });
        // the ticket number is looked up in upper case
        expect(mockQuery.mock.calls[0][0].where._or).toContainEqual({ ticket_no: { _eq: 'SUP-0000' } });
    });
    test('if the original is itself a duplicate, the link goes to ITS original', async () => {
        const mid = { ...base, _id: 'T5', ticket_no: 'SUP-0005', duplicate_of: 'T0' };
        const root = { ...base, _id: 'T0', ticket_no: 'SUP-0000', duplicate_of: null, requester_id: 'z' };
        mockQuery.mockResolvedValueOnce({ data: { o: [mid] } }).mockResolvedValueOnce({ data: { t: [root] } }).mockResolvedValue({ data: { w: [] } });
        await svc.markDuplicate(support, base, 'SUP-0005');
        expect(updates()[0].set.duplicate_of).toBe('T0');
    });
    test('cannot duplicate itself; only support', async () => {
        mockQuery.mockResolvedValueOnce({ data: { o: [base] } });
        expect((await svc.markDuplicate(support, base, 'SUP-0001')).error).toMatch(/itself/);
        expect((await svc.markDuplicate(bm, base, 'SUP-0002')).error).toMatch(/support team/);
    });
});

describe('createTicket validation', () => {
    test('needs a title, details and a category', async () => {
        expect((await svc.createTicket(bm, { title: 'abc', description: 'long enough description', category: 'bug' })).error).toMatch(/title/);
        expect((await svc.createTicket(bm, { title: 'A real title', description: 'short', category: 'bug' })).error).toMatch(/Describe/);
        expect((await svc.createTicket(bm, { title: 'A real title', description: 'long enough description', category: 'nope' })).error).toMatch(/category/);
        expect(mockMutation).not.toHaveBeenCalled();
    });
    test('a similar open ticket in the branch is shown first, unless forced', async () => {
        mockQuery.mockResolvedValue({ data: { br: [{ code: 'B023', name: 'Ipil' }], sim: [{ _id: 'T7', ticket_no: 'SUP-0007', title: 'same', status: 'open', requester_name: 'Cy', created_at: 'x' }] } });
        const r = await svc.createTicket(bm, { title: 'A real title', description: 'long enough description', category: 'data-fix' });
        expect(r.duplicateOf).toHaveLength(1);
        expect(mockMutation).not.toHaveBeenCalled();
    });
    test('creates the ticket with the requester scope, logs it, and tells every support user', async () => {
        mockQuery.mockImplementation(async (q) => {
            if (q.table === 'branches') return { data: { br: [{ code: 'B023', name: 'Ipil' }] } };
            if (q.table === 'users') return { data: { su: [{ _id: 's1', firstName: 'Sue', lastName: 'Port' }] } };
            return { data: { sim: [] } };
        });
        mockMutation.mockImplementation(async (m) => (m.table === 'support_cases' ? { data: { ins: { returning: [{ _id: 'TKT-1', ticket_no: 'SUP-0010', branch_name: 'Ipil' }] } } } : { data: {} }));
        const r = await svc.createTicket(bm, { title: 'CSF In wrong', description: 'Client Ana has CSF In 100 on Dec 3', category: 'data-fix', subcategory: 'csf-in', caseDate: '2026-12-03' });
        expect(r.ticket.ticket_no).toBe('SUP-0010');
        const row = mutations().find((m) => m.table === 'support_cases').objects[0];
        expect(row).toMatchObject({ status: 'open', source: 'portal', requester_id: 'b1', branch_id: 'br1', branch_code: 'B023', priority: 'normal', category: 'data-fix' });
        expect(row._id).toMatch(/^TKT-\d{8}-/);
        expect(mockNotify.mock.calls[0][0]).toMatchObject({ type: 'ticket_created', recipients: [{ id: 's1', name: 'Sue Port' }] });
    });
});
