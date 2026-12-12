// /mobile/loan-final-approve?ids=a,b — final approval on clientFlowVersion v2 branches for the
// staff app's web view. It is the web's own DisbursementPhotoModal (disbursement photo, client
// face check or saved photo, approver check), fed by the same fresh approval-rows read and
// posting the same approve-by-batch payload as hooks/useLoanApproval.js confirmDisbursement.
// Difference: the write carries an X-Request-Id made once per page, so a resend after a lost
// answer approves once (request_receipts). Tells the app 'approved' / 'close' when done.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { useSelector } from 'react-redux';
import Layout from '@/components/Layout';
import DisbursementPhotoModal from '@/components/transactions/loan-application/DisbursementPhotoModal';
import { buildDisbursementPayload } from '@/lib/loan-approval-client';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { userService } from '@/services/user-service';

const post = (msg) => {
    try { window.ReactNativeWebView?.postMessage(JSON.stringify(msg)); } catch { /* not in the app */ }
};
const api = (p) => getApiBaseUrl() + 'transactions/loans/' + p;
const newId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

// Not fetchWrapper.post: it sends 409s to /logout, and a 409 here means "still processing".
async function postWithId(url, body, requestId) {
    let u = userService.userValue;
    if (u?.user) u = u.user;
    const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId, ...(u?.token ? { Authorization: `Bearer ${u.token}` } : {}) },
        body: JSON.stringify(body),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    return { status: res.status, data };
}

export default function MobileLoanFinalApprove() {
    const router = useRouter();
    const currentUser = useSelector((s) => s.user.data);
    const currentBranch = useSelector((s) => s.branch.data);
    const [rows, setRows] = useState(null);
    const [message, setMessage] = useState('Loading the selected loans...');
    const [busy, setBusy] = useState(false);
    const requestId = useRef(newId());
    const ids = useMemo(() => String(router.query.ids || '').split(',').filter(Boolean), [router.query.ids]);

    useEffect(() => {
        if (!router.isReady || !currentUser?._id) return;
        if (!ids.length) { setMessage('No loan selected.'); return; }
        if (currentUser.role?.rep !== 3) { setMessage('Only the Branch Manager approves with the disbursement photo.'); return; }
        fetchWrapper.post(api('approval-rows'), { loanIds: ids, origin: 'application' })
            .then((res) => {
                if (!res.success) { setMessage(res.message || 'Could not load the selected loans.'); return; }
                const blocked = Object.entries(res.blockers || {}).filter(([, b]) => b?.length);
                if (blocked.length) { setMessage(blocked.flatMap(([, b]) => b.map((x) => x.message)).join('\n')); return; }
                if (!res.rows?.length) { setMessage('These loans are no longer pending.'); return; }
                setRows(res.rows);
            })
            .catch((e) => setMessage(String(e?.message || e)));
    }, [router.isReady, currentUser?._id, currentUser?.role?.rep, ids]);

    const confirm = async (disbursementPhotoKey, approverId, skippedClientIds = []) => {
        if (busy || !rows) return;
        setBusy(true);
        setMessage('Approving...');
        try {
            const { status, data } = await postWithId(api('approve-by-batch'), {
                loanData: buildDisbursementPayload(rows, { disbursementPhotoKey, approverId }),
                origin: 'application',
                user: currentUser,
                skippedClientIds,
            }, requestId.current);
            if (status >= 200 && status < 300 && data?.success !== false && !data?.error) {
                post({ type: 'approved', count: rows.length });
                setRows(null);
                setMessage('Approved.');
            } else {
                setMessage(data?.message || `LMS answered ${status}.`);
                post({ type: 'error', message: data?.message || `LMS answered ${status}` });
            }
        } catch (e) {
            // No answer: same request id on retry, so it cannot approve twice.
            setMessage('No answer from LMS. Try again: it will not approve twice.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Layout header={false} noPad={true}>
            <div className="p-4 text-base whitespace-pre-line">
                {currentBranch && currentBranch.clientFlowVersion !== 'v2' ? 'This branch does not use the disbursement photo.' : message}
            </div>
            <DisbursementPhotoModal show={!!rows && !busy} loans={rows || []} onConfirm={confirm} onCancel={() => post({ type: 'close' })} />
        </Layout>
    );
}
