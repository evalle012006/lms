const mockQuery = jest.fn();
jest.mock('@/lib/graph/graph.provider', () => ({ GraphProvider: class { query(...a) { return mockQuery(...a); } } }));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: (name) => (alias) => ({ name, alias: alias ?? name }),
    queryQl: (t, d) => ({ table: t.name, ...d }),
}));
const { allowedTypes, scopeWhere, hierarchyWhere, isGeneralNotificationsOn } = require('@/lib/notification-scope');
const { TICKET_TYPE_LIST, COMPLIANCE_TYPES } = require('@/lib/notification-types');

const user = (role, extra = {}) => ({ _id: 'u1', role, designatedBranchId: 'b1', areaId: 'a1', regionId: 'r1', divisionId: 'd1', ...extra });

describe('allowedTypes (general switch)', () => {
    test('switch ON: no restriction unless the caller asked for types', () => {
        expect(allowedTypes({ generalOn: true, requested: [] })).toBeNull();
        expect(allowedTypes({ generalOn: true, requested: ['loan_approved'] })).toEqual(['loan_approved']);
    });
    test('switch OFF: only ticket types come back', () => {
        expect(allowedTypes({ generalOn: false, requested: [] })).toEqual(TICKET_TYPE_LIST);
        expect(allowedTypes({ generalOn: false, requested: ['loan_approved', 'ticket_comment'] })).toEqual(['ticket_comment']);
        expect(allowedTypes({ generalOn: false, requested: ['loan_approved'] })).toEqual([]);
    });
    test('delinquent alerts asked for by the dashboard modal still work with the switch OFF (unchanged)', () => {
        expect(allowedTypes({ generalOn: false, requested: [...COMPLIANCE_TYPES] })).toEqual(COMPLIANCE_TYPES);
    });
    test('a mix of delinquent and general types is NOT treated as a compliance request', () => {
        expect(allowedTypes({ generalOn: false, requested: [COMPLIANCE_TYPES[0], 'loan_approved'] })).toEqual([]);
    });
});

describe('scopeWhere', () => {
    test('a row addressed to me is always mine; unaddressed rows keep the hierarchy rule', () => {
        const w = scopeWhere(user({ rep: 3, shortCode: 'branch_manager' }));
        expect(w._or[0]).toEqual({ recipient_id: { _eq: 'u1' } });
        expect(w._or[1]._and[0]).toEqual({ recipient_id: { _is_null: true } });
        expect(w._or[1]._and[1]).toEqual({ branch_id: { _eq: 'b1' } });
    });
    test('hierarchy is unchanged per role', () => {
        expect(hierarchyWhere(user({ rep: 1, shortCode: 'support' }))).toEqual({});
        expect(hierarchyWhere(user({ rep: 4, shortCode: 'loan_officer' }))).toEqual({ lo_id: { _eq: 'u1' } });
        expect(hierarchyWhere(user({ rep: 2, shortCode: 'area_admin' }))).toEqual({ area_id: { _eq: 'a1' } });
        expect(hierarchyWhere(user({ rep: 2, shortCode: 'regional_manager' }))).toEqual({ region_id: { _eq: 'r1' } });
        expect(hierarchyWhere(user({ rep: 2, shortCode: 'deputy_director' }))).toEqual({ division_id: { _eq: 'd1' } });
    });
    test('a role with no hierarchy sees only rows addressed to them; a role stored as a JSON string works', () => {
        expect(hierarchyWhere(user({ rep: 9, shortCode: 'finance_x' }))).toEqual({ _id: { _eq: '' } });
        expect(hierarchyWhere(user(JSON.stringify({ rep: 4, shortCode: 'loan_officer' })))).toEqual({ lo_id: { _eq: 'u1' } });
        expect(hierarchyWhere({ _id: 'u2' })).toEqual({ _id: { _eq: '' } });
    });
});

describe('isGeneralNotificationsOn', () => {
    beforeEach(() => mockQuery.mockReset());
    test('reads the setting; a missing row counts as ON (same rule the list API always used)', async () => {
        mockQuery.mockResolvedValueOnce({ data: { systemSettings: [{ enableNotifications: false }] } });
        expect(await isGeneralNotificationsOn()).toBe(false);
        mockQuery.mockResolvedValueOnce({ data: { systemSettings: [{ enableNotifications: true }] } });
        expect(await isGeneralNotificationsOn()).toBe(true);
        mockQuery.mockResolvedValueOnce({ data: { systemSettings: [] } });
        expect(await isGeneralNotificationsOn()).toBe(true);
    });
});
