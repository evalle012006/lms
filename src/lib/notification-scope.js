// src/lib/notification-scope.js  (server only)
// ONE place that decides which notification rows a user may see / mark read.
//   * a row with recipient_id (support tickets) belongs to that user only
//   * a row without one (every older notification) keeps the hierarchy scoping: LO -> own, BM -> branch, area, region, division, admin -> all
//   * when the general switch (systemSettings.enableNotifications) is OFF, only the always-on visible types are shown
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { ALWAYS_ON_VISIBLE_TYPES, COMPLIANCE_TYPES } from '@/lib/notification-types';

const graph = new GraphProvider();
const NONE = { _id: { _eq: '' } };

/** The "general notifications" switch. Same rule the list API always used: a missing row / value counts as ON. */
export async function isGeneralNotificationsOn() {
    try {
        const r = await graph.query(queryQl(createGraphType('settings', 'enableNotifications')('systemSettings'), { limit: 1 }));
        const s = r?.data?.systemSettings?.[0];
        return !s || s.enableNotifications === undefined || s.enableNotifications === null ? true : s.enableNotifications === true;
    } catch (e) {
        return true;
    }
}

/** The old hierarchy rule, unchanged. */
export function hierarchyWhere(user) {
    const role = user?.role && typeof user.role === 'string' ? safeParse(user.role) : user?.role;
    if (!role) return NONE;
    const rep = role.rep;
    const branchId = user.designatedBranchId || user.branchId;
    if (rep === 1) return {};
    if (rep === 4) return { lo_id: { _eq: user._id } };
    if (rep === 3) return { branch_id: { _eq: branchId } };
    if (role.shortCode === 'area_admin') return { area_id: { _eq: user.areaId } };
    if (role.shortCode === 'regional_manager') return { region_id: { _eq: user.regionId } };
    if (role.shortCode === 'deputy_director') return { division_id: { _eq: user.divisionId } };
    return NONE;
}

/** Rows this user may see: addressed to them, or (not addressed to anyone) inside their hierarchy. */
export function scopeWhere(user) {
    return { _or: [{ recipient_id: { _eq: user._id } }, { _and: [{ recipient_id: { _is_null: true } }, hierarchyWhere(user)] }] };
}

/**
 * Types the caller may see given the general switch and what was asked for.
 *  returns null  -> no type restriction
 *          []    -> nothing to show
 *          [...] -> restrict to these types
 */
export function allowedTypes({ generalOn, requested = [] }) {
    const allCompliance = requested.length > 0 && requested.every((t) => COMPLIANCE_TYPES.includes(t));
    if (allCompliance || generalOn) return requested.length ? requested : null;
    // general switch OFF: only the always-on types (support tickets)
    return requested.length ? requested.filter((t) => ALWAYS_ON_VISIBLE_TYPES.includes(t)) : [...ALWAYS_ON_VISIBLE_TYPES];
}

function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
