const mockQuery = jest.fn();
const mockMutation = jest.fn();
jest.mock('@/lib/graph/graph.provider', () => ({ GraphProvider: class { query(...a) { return mockQuery(...a); } mutation(...a) { return mockMutation(...a); } } }));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: (name) => (alias) => ({ name, alias: alias ?? name }),
    queryQl: (t, d) => ({ kind: 'query', table: t.name, alias: t.alias, ...d }),
    insertQl: (t, d) => ({ kind: 'insert', table: t.name, alias: t.alias, ...d }),
    updateQl: (t, d) => ({ kind: 'update', table: t.name, alias: t.alias, ...d }),
}));
jest.mock('@/lib/graph.functions', () => ({ filterGraphFields: (_f, o) => o }));
jest.mock('@/lib/utils', () => ({ generateUUID: () => 'n-' + Math.random().toString(16).slice(2, 8) }));

const { notifyTicket, createNotification } = require('@/lib/notification-service');
const ticket = { _id: 'T1', ticket_no: 'SUP-0012' };
const actor = { id: 's1', name: 'Sue Port' };
const calls = (kind) => mockMutation.mock.calls.map((c) => c[0]).filter((m) => m.kind === kind);
const settingsReads = () => mockQuery.mock.calls.map((c) => c[0]).filter((q) => q.table === 'settings');

beforeEach(() => {
    mockQuery.mockReset(); mockMutation.mockReset();
    mockMutation.mockResolvedValue({ data: { notification: { returning: [{ _id: 'x' }] } } });
});

describe('notifyTicket', () => {
    test('creates one addressed notification per recipient, never for the person who did it, with no duplicates', async () => {
        mockQuery.mockResolvedValue({ data: { existing: [] } });
        const n = await notifyTicket({ type: 'ticket_comment', ticket, actor, title: 'New reply', message: 'Sue Port: on it',
            recipients: [{ id: 'b1', name: 'Ben' }, { id: 'b1', name: 'Ben' }, { id: 's1', name: 'Sue' }, { id: null }] });
        expect(n).toBe(1);
        const ins = calls('insert');
        expect(ins).toHaveLength(1);
        expect(ins[0].objects[0]).toMatchObject({ type: 'ticket_comment', recipient_id: 'b1', title: 'SUP-0012 · New reply', message: 'Sue Port: on it', is_read: false });
        expect(ins[0].objects[0].data).toMatchObject({ caseId: 'T1', ticketNo: 'SUP-0012', url: '/tickets/T1' });
    });
    test('ticket notifications ignore the general switch: it is not even read', async () => {
        mockQuery.mockResolvedValue({ data: { existing: [] } });
        await notifyTicket({ type: 'ticket_status', ticket, actor, title: 'Resolved', message: 'done', recipients: [{ id: 'b1' }] });
        expect(settingsReads()).toHaveLength(0);
        expect(calls('insert')).toHaveLength(1);
    });
    test('another reply before the first is read refreshes the same row instead of adding a new one', async () => {
        mockQuery.mockResolvedValue({ data: { existing: [{ _id: 'N1' }] } });
        await notifyTicket({ type: 'ticket_comment', ticket, actor, title: 'New reply', message: 'second reply', recipients: [{ id: 'b1' }] });
        expect(calls('insert')).toHaveLength(0);
        const up = calls('update')[0];
        expect(up.where).toEqual({ _id: { _eq: 'N1' } });
        expect(up.set).toMatchObject({ message: 'second reply', created_by: 's1' });
        const lookup = mockQuery.mock.calls[0][0].where;
        expect(lookup).toMatchObject({ recipient_id: { _eq: 'b1' }, type: { _eq: 'ticket_comment' }, title: { _eq: 'SUP-0012 · New reply' }, is_read: { _eq: false } });
    });
    test('different events on the same ticket are separate rows; a failure never throws', async () => {
        mockQuery.mockResolvedValue({ data: { existing: [] } });
        await notifyTicket({ type: 'ticket_status', ticket, actor, title: 'Resolved', message: 'a', recipients: [{ id: 'b1' }] });
        await notifyTicket({ type: 'ticket_status', ticket, actor, title: 'Reopened', message: 'b', recipients: [{ id: 'b1' }] });
        expect(calls('insert').map((i) => i.objects[0].title)).toEqual(['SUP-0012 · Resolved', 'SUP-0012 · Reopened']);
        mockQuery.mockRejectedValue(new Error('db down'));
        mockMutation.mockRejectedValue(new Error('db down'));
        await expect(notifyTicket({ type: 'ticket_status', ticket, actor, title: 'x', message: 'y', recipients: [{ id: 'b1' }] })).resolves.toBeDefined();
    });
    test('unknown types and tickets without an id are ignored', async () => {
        expect(await notifyTicket({ type: 'loan_approved', ticket, actor, title: 'x', message: 'y', recipients: [{ id: 'b1' }] })).toBe(0);
        expect(await notifyTicket({ type: 'ticket_comment', ticket: {}, actor, title: 'x', message: 'y', recipients: [{ id: 'b1' }] })).toBe(0);
        expect(mockMutation).not.toHaveBeenCalled();
    });
});

describe('createNotification gating', () => {
    test('general types still obey the switch (off by default), delinquent alerts and tickets do not', async () => {
        mockQuery.mockResolvedValue({ data: { systemSettings: [{ enableNotifications: false }] } });
        expect(await createNotification({ type: 'loan_approved', data: { clientName: 'Ana', amount: 1 } })).toBeNull();
        expect(mockMutation).not.toHaveBeenCalled();
        await createNotification({ type: 'successive_delinquent_transaction', data: { clientName: 'Ana', mispaymentCount: 2 } });
        expect(calls('insert')).toHaveLength(1);
        expect(calls('insert')[0].objects[0].recipient_id).toBeNull(); // old rows stay hierarchy-scoped
    });
});
