// src/lib/loan-application-gate.js
// Single source of truth for who can open the Loan Application page.
// Imported by BOTH the page (redirect guard) and Nav.js (menu visibility), so
// widening the rollout is a one-line change here — same idea as
// isEligibleForNewClientExperience() on the client list.
//
// IMPORTANT: never leave this array empty. In Nav.js an empty `roles` array
// means "visible to everyone" (isItemVisibleForRole short-circuits to true),
// so an empty list would silently expose the menu item to all roles.
//
// Roles that can open the new page: every role that has "Loan Approval" in the
// classic navigation (supervisors and branch managers under Transactions, loan
// officers under Daily / Weekly Transactions), plus root. Roles outside this list
// (cashier, finance, ...) never had the classic page either.
//
// What each role can DO is decided separately:
//   list / filters / view LAF / add / edit / disclosure ... see the page's `actions`
//   approvals                                          ... approvalMode() below
export const LOAN_APPLICATION_ROLES = [
    'admin',
    'deputy_director',
    'regional_manager',
    'area_admin',
    'branch_manager',
    'loan_officer',
];

// The single Loan Approval url. The old /transactions/loan-applications/v2 bookmark is
// redirected here in next.config.js.
export const LOAN_APPLICATION_HOME_PATH = '/transactions/loan-applications';

// Existing sub-routes the classic page already navigates to. They are separate
// pages, so the list page can link to them without touching them.
export const LOAN_APPLICATION_ADD_PATH = '/transactions/loan-applications/add';
export const loanApplicationEditPath = (id) => `/transactions/loan-applications/edit/${id}`;
export const loanApplicationDisclosurePath = (id) => `/transactions/loan-applications/${id}`;

// Who can approve from the new page, and how:
//   'branch_manager' — own branch only; may also reject; v2 branches go through
//                      the disbursement photo step.
//   'supervisor'     — admin / deputy_director / regional_manager / area_admin
//                      (and root), across the branches in their scope. LDF approve
//                      and final approve on branches that do not require the
//                      disbursement photo; no reject.
// Used by the page (what to show) AND the approval endpoints (what to allow).
export const SUPERVISOR_APPROVER_ROLES = ['admin', 'deputy_director', 'regional_manager', 'area_admin'];

export function approvalMode(user) {
    if (!user) return null;
    if (user.role?.rep === 3) return 'branch_manager';
    if (user.root === true || SUPERVISOR_APPROVER_ROLES.includes(user.role?.shortCode)) return 'supervisor';
    return null;
}

// Rejected tab: every role that can open the page can LOOK at rejected loans, within
// the same scope as the other tabs (supervisors: their branches, branch managers: their
// branch, loan officers: only their own loans). The list endpoint checks this too.
export function canViewRejectedLoans(user) {
    return isEligibleForLoanApplication(user);
}

// Reinstating a rejected loan (later step): admin and the supervisors only, never branch
// managers or loan officers. Enforce it in the API as well as the UI.
export function canReinstateRejectedLoans(user) {
    if (!user) return false;
    return user.root === true || SUPERVISOR_APPROVER_ROLES.includes(user.role?.shortCode);
}

export function isEligibleForLoanApplication(currentUser) {
    if (!currentUser) return false;
    if (currentUser.root === true) return true;
    return LOAN_APPLICATION_ROLES.includes(currentUser.role?.shortCode);
}

/**
 * Where "back to the list" goes. Both versions live at the same url now, so this
 * is always the home path; the argument is kept so the add / edit pages that
 * already call loanApplicationHomePath(currentUser) keep working unchanged.
 */
// eslint-disable-next-line no-unused-vars
export function loanApplicationHomePath(currentUser) {
    return LOAN_APPLICATION_HOME_PATH;
}