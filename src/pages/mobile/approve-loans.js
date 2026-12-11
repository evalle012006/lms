// /mobile/approve-loans?ids=<loanId>,<loanId>
//
// Opened by the staff mobile app (aclmsapp) inside its web view, so a Branch Manager can
// approve loan applications from the phone. It runs the web's own approval code: the
// useLoanApproval hook and DisbursementPhotoModal (disbursement photo, approving officer,
// staff biometric, client face verification with face-api.js) — the same calls,
// thresholds and logs as the Loan Applications page. Only the page around them is new:
// no side menu, and it tells the app when it is done (window.ReactNativeWebView).
//
// Sign-in: the app puts the staff user (with token) in localStorage 'acuser' before the
// page loads, the same place the web keeps it. Only loan ids travel in the URL.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { useDispatch, useSelector } from 'react-redux';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { setBranch } from '@/redux/actions/branchActions';
import { setCurrentDate, setCurrentTime, setSystemSettings } from '@/redux/actions/systemActions';
import { setTransactionSettings } from '@/redux/actions/transactionsActions';
import { useLoanApproval } from '@/hooks/useLoanApproval';
import DisbursementPhotoModal from '@/components/transactions/loan-application/DisbursementPhotoModal';
import Spinner from '@/components/Spinner';

const tellApp = (msg) => {
    try { window.ReactNativeWebView?.postMessage(JSON.stringify(msg)); } catch { /* not in the app */ }
};

// What Layout loads for every page (current date, settings, the user's branch).
function useMobilePageData(currentUser) {
    const dispatch = useDispatch();
    const [ready, setReady] = useState(false);
    useEffect(() => {
        if (!currentUser?._id) return;
        let cancelled = false;
        (async () => {
            const base = getApiBaseUrl();
            const [date, tx, sys] = await Promise.all([
                fetchWrapper.get(`${base}settings/current-date`),
                fetchWrapper.get(`${base}settings/transactions`),
                fetchWrapper.get(`${base}settings/system`),
            ]);
            if (date.success) { dispatch(setCurrentDate(date.currentDate)); dispatch(setCurrentTime(date.currentTime)); }
            if (tx.success) dispatch(setTransactionSettings(tx.transactions));
            if (sys.success && sys.system) dispatch(setSystemSettings(sys.system));
            if (currentUser?.role?.rep >= 3 && currentUser.designatedBranchId) {
                const br = await fetchWrapper.get(`${base}branches?` + new URLSearchParams({ _id: currentUser.designatedBranchId, date: date.currentDate }));
                if (br.success) dispatch(setBranch(br.branch));
            }
            if (!cancelled) setReady(true);
        })().catch((e) => {
            console.error('[mobile/approve-loans] load failed', e);
            tellApp({ type: 'error', message: 'Could not load the approval page. Please try again.' });
        });
        return () => { cancelled = true; };
    }, [currentUser?._id, dispatch]);
    return ready;
}

export default function MobileApproveLoansPage() {
    const router = useRouter();
    const currentUser = useSelector((s) => s.user.data);
    const currentBranch = useSelector((s) => s.branch.data);
    const currentDate = useSelector((s) => s.systemSettings.currentDate);
    const ready = useMobilePageData(currentUser);

    const ids = useMemo(
        () => String(router.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean),
        [router.query.ids]
    );
    const loans = useMemo(() => ids.map((_id) => ({ _id })), [ids]);
    const [done, setDone] = useState(false);

    const onChanged = useCallback(() => {
        setDone(true);
        tellApp({ type: 'done' });
    }, []);

    const approval = useLoanApproval({
        enabled: ready && currentUser?.role?.rep === 3,
        mode: 'branch_manager',
        tab: 'application',
        loans,
        resetKey: ids.join(','),
        currentUser,
        currentBranch,
        currentDate,
        fetchAllIds: async () => ({ ids, capped: false, cap: ids.length }),
        onChanged,
    });

    // Select every loan the app sent, once their approval context has loaded.
    const selectedOnce = useRef(false);
    const contextLoaded = ids.length > 0 && ids.every((id) => approval.context[id]);
    useEffect(() => {
        if (!contextLoaded || selectedOnce.current) return;
        selectedOnce.current = true;
        ids.forEach((id) => { if (approval.context[id]?.blockers?.length === 0) approval.toggle(id); });
    }, [contextLoaded, ids, approval]);

    const blocked = ids
        .map((id) => ({ id, blockers: approval.context[id]?.blockers ?? [] }))
        .filter((b) => b.blockers.length > 0);

    if (currentUser && currentUser.role?.rep !== 3) {
        return <Shell><p className="text-base text-gray-700">Only a Branch Manager can approve loans.</p></Shell>;
    }
    if (!ready || !contextLoaded) return <Shell><Spinner /></Shell>;

    return (
        <Shell>
            {done ? (
                <p className="text-base text-gray-700">Done. You can close this screen.</p>
            ) : (
                <>
                    <p className="text-base text-gray-800 mb-3">
                        {approval.selectedCount} of {ids.length} loan{ids.length === 1 ? '' : 's'} ready to approve.
                    </p>
                    {blocked.length > 0 && (
                        <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-300">
                            <p className="text-sm font-semibold text-amber-800 mb-1">Can't be approved yet:</p>
                            {blocked.map((b) => (
                                <p key={b.id} className="text-sm text-amber-700">• {b.blockers.map((x) => x.label || x.message || x).join('; ')}</p>
                            ))}
                        </div>
                    )}
                    <button
                        type="button"
                        onClick={approval.approveLoans}
                        disabled={!!approval.busy || approval.selectedCount === 0}
                        className="w-full py-4 rounded-2xl bg-blue-600 text-white text-lg font-semibold disabled:opacity-50"
                    >
                        {approval.busy ? 'Working…' : `Approve ${approval.selectedCount} loan${approval.selectedCount === 1 ? '' : 's'}`}
                    </button>
                </>
            )}

            {approval.blockersDialog && (
                <div className="mt-4 p-3 rounded-xl bg-red-50 border border-red-300">
                    {approval.blockersDialog.map((m, i) => <p key={i} className="text-sm text-red-700">• {m}</p>)}
                    <button type="button" onClick={approval.closeBlockers} className="mt-2 text-sm underline text-red-700">OK</button>
                </div>
            )}

            <DisbursementPhotoModal
                show={!!approval.disbursementRows}
                loans={approval.disbursementRows || []}
                onConfirm={approval.confirmDisbursement}
                onCancel={approval.cancelDisbursement}
            />
        </Shell>
    );
}

function Shell({ children }) {
    return <div className="min-h-screen bg-gray-50 p-4">{children}</div>;
}
