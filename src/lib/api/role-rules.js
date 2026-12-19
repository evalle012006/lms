// src/lib/api/role-rules.js
// Who may DO each kind of action. Used as apiHandler(handler, { roles: R.X, methods: [...] }).
// Admin-level users (root / admin / support) always pass, so only the other roles are listed.
// Rollout: ROLE_RULES_MODE=log (default) only warns "[role] would block ..."; set it to `enforce` once staging is clean.
// Source of truth for the decisions: project memory "security-hardening" and Claude outputs/role-rules-proposal-2026-12-18.md.
const SUPERVISORS = ['deputy_director', 'regional_manager', 'area_admin'];

export const R = Object.freeze({
    ADMIN: 'admin',                                        // admin-level only
    SUP: SUPERVISORS,                                      // supervisors (+ admin)
    BM: ['branch_manager'],                                // branch manager only (+ admin)
    BM_SUP: ['branch_manager', ...SUPERVISORS],            // approvals / reversals
    BM_LO: ['branch_manager', 'loan_officer'],             // daily work
    LO_UP: ['loan_officer', 'branch_manager', ...SUPERVISORS], // loan officer and everyone above (not cashier / finance)
    RM: ['regional_manager'],
});
