// /mobile/loan-edit/[uuid] — the web's Edit Loan Application page (AddLoanPage mode="edit")
// for the staff app's web view. Same form, same checks, same save as the web; when done it
// tells the app (loanSaved / close) instead of navigating to the web list.
import React from 'react';
import { useRouter } from 'next/router';
import Layout from '@/components/Layout';
import AddLoanPage from '@/components/transactions/loan-application/AddLoanPage';

const post = (type) => {
    try { window.ReactNativeWebView?.postMessage(JSON.stringify({ type })); } catch { /* not in the app */ }
};

const MobileEditLoanPage = () => {
    const router = useRouter();
    if (!router.isReady) return null;
    const { uuid } = router.query;
    if (!uuid) return null;
    return (
        <Layout header={false} noPad={true}>
            <AddLoanPage key={uuid} mode="edit" loanId={uuid} onBack={() => post('close')} onSuccess={() => post('loanSaved')} />
        </Layout>
    );
};

export default MobileEditLoanPage;
