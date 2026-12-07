// src/lib/dcs-access.js
// Who may open the Daily Collection Sheet (DCS) and who may edit its Beginning Balance.
// Pure (no server imports): the DCS page, the API routes and tests share it.
//
//   admin / support / root                                    -> any branch, view + edit Beginning Balance
//   area_admin (AM), regional_manager (RM), deputy_director (OD)
//                                                             -> branches in their own area / region / division,
//                                                                view + edit Beginning Balance
//   finance                                                   -> view any branch, NEVER edit Beginning Balance
//   branch_manager, loan_officer                              -> view only (own branch), NEVER edit Beginning Balance
//   anyone else                                               -> no access
import { ROLE, getShortCode, isAdminLevel } from '@/lib/roles';

export const DCS_SUPERVISOR_ROLES = Object.freeze([ROLE.AREA_ADMIN, ROLE.REGIONAL_MANAGER, ROLE.DEPUTY_DIRECTOR]);

// ids can be " " (a space) instead of null for some users, so never rely on bare truthiness.
const hasId = (id) => typeof id === 'string' && id.trim().length > 0;
const same = (a, b) => hasId(a) && hasId(b) && String(a) === String(b);

/** Finance: read-only access to every branch's DCS. */
export const isDcsFinance = (user) => getShortCode(user) === ROLE.FINANCE;

/** AM / RM / OD (not admin-level). */
export const isDcsSupervisor = (user) => DCS_SUPERVISOR_ROLES.includes(getShortCode(user));

/** Roles that may edit the Beginning Balance: AM, RM, OD, Admin, Support (and root). Never BM / LO. */
export const canEditDcsBeginningBalanceRole = (user) => isAdminLevel(user) || isDcsSupervisor(user);

/** Roles that pick a branch themselves on the DCS page (everyone above BM). */
export const canSelectDcsBranch = (user) => isAdminLevel(user) || isDcsSupervisor(user) || isDcsFinance(user);

/** Is `branch` ({ areaId, regionId, divisionId }) inside this user's area of responsibility? */
export function isBranchInDcsScope(user, branch) {
    if (!user || !branch) return false;
    if (isAdminLevel(user) || isDcsFinance(user)) return true;

    switch (getShortCode(user)) {
        case ROLE.AREA_ADMIN: return same(user.areaId, branch.areaId);
        case ROLE.REGIONAL_MANAGER: return same(user.regionId, branch.regionId);
        case ROLE.DEPUTY_DIRECTOR: return same(user.divisionId, branch.divisionId);
        default: return false;
    }
}
