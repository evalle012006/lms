import React from 'react';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import { useSelector } from 'react-redux';
import LoanApplicationPage from '@/components/transactions/loan-application-page/LoanApplicationPage';

// Roles allowed to open this page are decided by the menu (Nav.js) and enforced by RouteGuard.
const LoanApplicationsRoute = () => {
    const currentUser = useSelector(state => state.user.data);
    if (!currentUser?._id) return <Layout><Spinner /></Layout>;
    return <LoanApplicationPage />;
};

export default LoanApplicationsRoute;
