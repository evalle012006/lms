//src/pages/transactions/fund-transfer/index.js
import React from "react";
import { useDispatch, useSelector } from "react-redux";
import { fetchWrapper } from "@/lib/fetch-wrapper";
import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { toast } from "react-toastify";
import { setBranch, setBranchList } from "@/redux/actions/branchActions";
import TableComponent, { StatusPill } from "@/lib/table";
import Layout from "@/components/Layout";
import Spinner from "@/components/Spinner";
import ButtonSolid from "@/lib/ui/ButtonSolid";
import { Plus as PlusIcon, Check as CheckIcon, X as XMarkIcon, Pencil as PencilIcon, Trash2 as TrashIcon } from 'lucide-react';
import { useRouter } from "next/router";
import ButtonOutline from "@/lib/ui/ButtonOutline";
import AddUpdateFundTransfer from "@/components/transactions/fund-transfer/AddUpdateFundTransferDrawer";
import Dialog from "@/lib/ui/Dialog";
import { TabPanel, useTabs } from "react-headless-tabs";
import { TabSelector } from "@/lib/ui/tabSelector";
import { getApiBaseUrl } from "@/lib/constants";
import moment from 'moment';
import { canApproveFundTransfer } from "@/lib/fund-transfer-rules";
import { setFundTransferHistoryList, setFundTransferList } from "@/redux/actions/fundTransferActions";
import FundTransferFilters from "@/components/transactions/fund-transfer/FundTransferFilters";

const FundTransferPage = () => {
    const [loading, setLoading] = useState(true);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [accessDenied, setAccessDenied] = useState(false);
    const router = useRouter();
    const dispatch = useDispatch();
    const isWeekend = useSelector(state => state.systemSettings.weekend);
    const isHoliday = useSelector(state => state.systemSettings.holiday);
    const currentUser = useSelector(state => state.user.data);
    const currentDate = useSelector(state => state.systemSettings.currentDate);
    const fundTransferList = useSelector(state => state.fundTransfer.list);
    const fundTransferHistoryList = useSelector(state => state.fundTransfer.historyList);

    // Filtered data states
    const [filteredTransactionData, setFilteredTransactionData] = useState([]);
    const [filteredHistoryData, setFilteredHistoryData] = useState([]);

    const [filters, setFilters] = useState(() => ({
        dateFrom: moment().startOf('month').format('YYYY-MM-DD'),
        dateTo: moment().format('YYYY-MM-DD'),
        giverBranchId: '',
        receiverBranchId: '',
        account: '',
        status: '',
        transferType: ''
    }));

    const requestIdRef = useRef(0);
    const [isListLoading, setIsListLoading] = useState(false);
    const [selectedTransferIds, setSelectedTransferIds] = useState([]);
    const [showBulkApprovalDialog, setShowBulkApprovalDialog] = useState(false);
    const [isBulkApproving, setIsBulkApproving] = useState(false);
    const [bulkProgress, setBulkProgress] = useState({ completed: 0, total: 0 });
    const [bulkFailures, setBulkFailures] = useState([]);
    const bulkApprovalLockRef = useRef(false);

    const [showAddDrawer, setShowAddDrawer] = useState(false);
    const [showDeleteDialog, setShowDeleteDialog] = useState(false);
    const [showApprovalDialog, setShowApprovalDialog] = useState(false);
    const [showRejectDialog, setShowRejectDialog] = useState(false);
    const [mode, setMode] = useState('add');
    const [fundTransfer, setFundTransfer] = useState();
    const [approvalAction, setApprovalAction] = useState('');
    const [rejectReason, setRejectReason] = useState('');

    const isMountedRef = useRef(true);

    const [selectedTab, setSelectedTab] = useTabs([
        'fund-transfer-transactions',
        'fund-transfer-history'
    ]);

    const canUseBulkApproval =
        currentUser?.role?.shortCode === 'finance' ||
        currentUser?.role?.rep === 3 ||
        currentUser?.role?.rep === 4;

    const isTransferSelectable = useCallback(
        (transfer) => {
            return canApproveFundTransfer(
                transfer,
                currentUser
            );
        },
        [currentUser]
    );

    const eligibleTransfers = useMemo(() => {
        return filteredTransactionData.filter(
            isTransferSelectable
        );
    }, [
        filteredTransactionData,
        isTransferSelectable
    ]);

    const selectedTransferIdSet = useMemo(() => {
        return new Set(selectedTransferIds);
    }, [selectedTransferIds]);

    const selectedTransfers = useMemo(() => {
        return eligibleTransfers.filter(transfer =>
            selectedTransferIdSet.has(transfer._id)
        );
    }, [
        eligibleTransfers,
        selectedTransferIdSet
    ]);

    const selectedTotalAmount = useMemo(() => {
        const totalCents = selectedTransfers.reduce(
            (sum, transfer) => {
                const amount = Number(transfer.amount);

                return sum + (
                    Number.isFinite(amount)
                        ? Math.round(amount * 100)
                        : 0
                );
            },
            0
        );

        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'PHP'
        }).format(totalCents / 100);

    }, [selectedTransfers]);

    const handleMultiSelect = useCallback(
        (type, checked, rowData) => {
            if (isRefreshing || isBulkApproving) return;

            setSelectedTransferIds(previousIds => {
                const nextIds = new Set(previousIds);

                if (type === 'all') {
                    const rows = Array.isArray(rowData)
                        ? rowData
                        : [];

                    rows.forEach(transfer => {
                        if (!isTransferSelectable(transfer)) {
                            return;
                        }

                        if (checked) {
                            nextIds.add(transfer._id);
                        } else {
                            nextIds.delete(transfer._id);
                        }
                    });

                } else if (
                    type === 'row' &&
                    isTransferSelectable(rowData)
                ) {
                    if (nextIds.has(rowData._id)) {
                        nextIds.delete(rowData._id);
                    } else {
                        nextIds.add(rowData._id);
                    }
                }

                return Array.from(nextIds);
            });
        },
        [
            isRefreshing,
            isBulkApproving,
            isTransferSelectable
        ]
    );

    const handleSelectAllEligible = () => {
        if (isRefreshing || isBulkApproving) return;

        setSelectedTransferIds(
            eligibleTransfers.map(transfer => transfer._id)
        );
    };

    const handleClearSelection = () => {
        setSelectedTransferIds([]);
    };

    // Clear selection when filters, tab, or user change.
    useEffect(() => {
        setSelectedTransferIds([]);
        setShowBulkApprovalDialog(false);
        setBulkFailures([]);
    }, [
        filters,
        selectedTab,
        currentUser?._id
    ]);

    // Remove selections that are no longer eligible.
    useEffect(() => {
        const eligibleIds = new Set(
            eligibleTransfers.map(transfer => transfer._id)
        );

        setSelectedTransferIds(previousIds =>
            previousIds.filter(id => eligibleIds.has(id))
        );
    }, [eligibleTransfers]);

    // Calculate totals for transactions
    const transactionTotals = useMemo(() => {
        if (!filteredTransactionData || filteredTransactionData.length === 0) {
            return {
                count: 0,
                totalAmount: 0,
                totalAmountStr: new Intl.NumberFormat('en-US', { 
                    style: 'currency', 
                    currency: 'PHP' 
                }).format(0)
            };
        }

        const totalAmount = filteredTransactionData.reduce((sum, transfer) => {
            return sum + (transfer.amount || 0);
        }, 0);

        return {
            count: filteredTransactionData.length,
            totalAmount: totalAmount,
            totalAmountStr: new Intl.NumberFormat('en-US', { 
                style: 'currency', 
                currency: 'PHP' 
            }).format(totalAmount)
        };
    }, [filteredTransactionData]);

    // Calculate totals for history
    const historyTotals = useMemo(() => {
        if (!filteredHistoryData || filteredHistoryData.length === 0) {
            return {
                count: 0,
                totalAmount: 0,
                totalAmountStr: new Intl.NumberFormat('en-US', { 
                    style: 'currency', 
                    currency: 'PHP' 
                }).format(0)
            };
        }

        const totalAmount = filteredHistoryData.reduce((sum, transfer) => {
            return sum + (transfer.amount || 0);
        }, 0);

        return {
            count: filteredHistoryData.length,
            totalAmount: totalAmount,
            totalAmountStr: new Intl.NumberFormat('en-US', { 
                style: 'currency', 
                currency: 'PHP' 
            }).format(totalAmount)
        };
    }, [filteredHistoryData]);

    const handleShowAddDrawer = () => {
        setShowAddDrawer(true);
    }

    // Enhanced columns for Transactions tab with totals configuration
    const transactionColumns = useMemo(() => [
        {
            Header: "Transaction Code",
            accessor: 'transactionCode',
            Cell: ({ value }) => (
                <span className="font-mono text-xs bg-blue-50 text-blue-800 px-2 py-1 rounded border">
                    {value}
                </span>
            ),
            width: 160,
            totalType: 'none' // First column will show "TOTAL"
        },
        {
            Header: "Transfer Date",
            accessor: 'insertedDate',
            Cell: ({ value }) => value ? moment(value).format('MMM DD, YYYY') : '',
            totalType: 'none'
        },
        {
            Header: "From Branch",
            accessor: 'giverBranchDisplay',
            totalType: 'none'
        },
        {
            Header: "To Branch",
            accessor: 'receiverBranchDisplay',
            totalType: 'none'
        },
        {
            Header: "Type",
            accessor: 'transferType',
            Cell: ({ value }) => (
                <span className={`text-xs px-2 py-1 rounded-full font-medium ${
                    value === 'outpost' ? 'bg-purple-50 text-purple-700' : 'bg-gray-100 text-gray-600'
                }`}>
                    {value === 'outpost' ? 'Outpost' : 'Branch'}
                </span>
            ),
            totalType: 'none'
        },
        {
            Header: "Amount",
            accessor: 'amountStr',
            totalType: 'sum',
            totalValue: transactionTotals.totalAmountStr
        },
        {
            Header: "Account",
            accessor: 'account',
            totalType: 'none'
        },
        {
            Header: "Description",
            accessor: 'description',
            totalType: 'none'
        },
        {
            Header: "Status",
            accessor: 'status',
            Cell: StatusPill,
            totalType: 'none'
        },
        {
            Header: "Requested By",
            accessor: 'insertedBy',
            Cell: ({ value }) => value ? `${value.firstName} ${value.lastName}` : '',
            totalType: 'none'
        },
        {
            Header: "Giver Approval",
            accessor: 'giverApprovalStatus',
            Cell: StatusPill,
            totalType: 'none'
        },
        {
            Header: "Receiver Approval",
            accessor: 'receiverApprovalStatus',
            Cell: StatusPill,
            totalType: 'none'
        }
    ], [transactionTotals]);

    // Enhanced columns for History tab with totals configuration
    const historyColumns = useMemo(() => [
        {
            Header: "Transaction Code",
            accessor: 'transactionCode',
            Cell: ({ value }) => (
                <span className="font-mono text-xs bg-blue-50 text-blue-800 px-2 py-1 rounded border">
                    {value}
                </span>
            ),
            width: 160,
            totalType: 'none' // First column will show "TOTAL"
        },
        {
            Header: "Transfer Date",
            accessor: 'insertedDate',
            Cell: ({ value }) => value ? moment(value).format('MMM DD, YYYY') : '',
            totalType: 'none'
        },
        {
            Header: "From Branch",
            accessor: 'giverBranch.name',
            totalType: 'none'
        },
        {
            Header: "To Branch",
            accessor: 'receiverBranch.name',
            totalType: 'none'
        },
        {
            Header: "Type",
            accessor: 'transferType',
            Cell: ({ value }) => (
                <span className={`text-xs px-2 py-1 rounded-full font-medium ${
                    value === 'outpost' ? 'bg-purple-50 text-purple-700' : 'bg-gray-100 text-gray-600'
                }`}>
                    {value === 'outpost' ? 'Outpost' : 'Branch'}
                </span>
            ),
            totalType: 'none'
        },
        {
            Header: "Amount",
            accessor: 'amountStr',
            totalType: 'sum',
            totalValue: historyTotals.totalAmountStr
        },
        {
            Header: "Account",
            accessor: 'account',
            totalType: 'none'
        },
        {
            Header: "Description",
            accessor: 'description',
            totalType: 'none'
        },
        {
            Header: "Status",
            accessor: 'status',
            Cell: StatusPill,
            totalType: 'none'
        },
        {
            Header: "Requested By",
            accessor: 'insertedBy',
            Cell: ({ value }) => value ? `${value.firstName} ${value.lastName}` : '',
            totalType: 'none'
        },
        {
            Header: "Final Action Date",
            accessor: 'approvedRejectedDate',
            Cell: ({ value }) => value ? moment(value).format('MMM DD, YYYY HH:mm') : '',
            totalType: 'none'
        },
        {
            Header: "Giver Approval Date",
            accessor: 'giverApproveRejectDate',
            Cell: ({ value }) => value ? moment(value).format('MMM DD, YYYY HH:mm') : 'Pending',
            totalType: 'none'
        },
        {
            Header: "Receiver Approval Date",
            accessor: 'receiverApproveRejectDate',
            Cell: ({ value }) => value ? moment(value).format('MMM DD, YYYY HH:mm') : 'Pending',
            totalType: 'none'
        },
        {
            Header: "Giver Status",
            accessor: 'giverApprovalStatus',
            Cell: StatusPill,
            totalType: 'none'
        },
        {
            Header: "Receiver Status",
            accessor: 'receiverApprovalStatus',
            Cell: StatusPill,
            totalType: 'none'
        },
        {
            Header: "Reject Reason",
            accessor: 'rejectReason',
            Cell: ({ row }) => {
                const { giverRejectReason, receiverRejectReason } = row.original;
                const reasons = [giverRejectReason, receiverRejectReason].filter(Boolean);
                return reasons.length > 0 ? reasons.join('; ') : '';
            },
            totalType: 'none'
        }
    ], [historyTotals]);

    const handleEditAction = (row) => {
        // Check if user is Finance role - they can edit regardless of status
        const isFinance = currentUser.role?.shortCode === 'finance';
        
        // Allow Finance to edit any fund transfer regardless of status
        if (isFinance) {
            setMode("edit");
            setFundTransfer(row.original);
            handleShowAddDrawer();
            return;
        }
        
        // Regular validation for other users
        if (row.original.status === 'pending') {
            setMode("edit");
            setFundTransfer(row.original);
            handleShowAddDrawer();
        } else {
            toast.error("Cannot edit approved/rejected transfers.");
        }
    }

    const handleDeleteAction = (row) => {
        // Check if transfer is still deletable
        if (row.original.status !== 'pending') {
            toast.error("Cannot delete approved or rejected transfers.");
            return;
        }
        
        // Check if any approval status is already approved
        if (row.original.giverApprovalStatus === 'approved' || 
            row.original.receiverApprovalStatus === 'approved') {
            toast.error("Cannot delete transfer. At least one branch has already approved this transfer.");
            return;
        }
        
        // Check if any approval status is rejected
        if (row.original.giverApprovalStatus === 'rejected' || 
            row.original.receiverApprovalStatus === 'rejected') {
            toast.error("Cannot delete rejected transfers.");
            return;
        }
        
        // Check authorization
        const isCreator = row.original.insertedById === currentUser._id;
        const isGiverBranch = currentUser.role?.shortCode === 'area_admin' && 
                            currentUser.designatedBranchId === row.original.giverBranchId;
        
        if (!isCreator && !isGiverBranch) {
            toast.error("You can only delete transfers that you created or transfers from your designated branch (giver branch only).");
            return;
        }
        
        setFundTransfer(row.original);
        setShowDeleteDialog(true);
    }

    const handleApproveAction = (row) => {
        setFundTransfer(row.original);
        setApprovalAction('approve');
        setShowApprovalDialog(true);
    }

    const handleRejectAction = (row) => {
        setFundTransfer(row.original);
        setApprovalAction('reject');
        setRejectReason('');
        setShowRejectDialog(true);
    }

    const handleApprovalConfirm = async () => {
        if (fundTransfer && !isRefreshing) {
            setIsRefreshing(true);
            const url = getApiBaseUrl() + 'transactions/fund-transfer/approve';
            const payload = {
                _id: fundTransfer._id,
                currentUserId: currentUser._id,
                status: approvalAction === 'approve' ? 'approved' : 'rejected'
            };

            try {
                const response = await fetchWrapper.post(url, payload);
                if (response.success) {
                    setShowApprovalDialog(false);
                    toast.success(`Transfer ${approvalAction}d successfully.`);
                    await refreshFundTransferList();
                } else {
                    toast.error(response.message || `Failed to ${approvalAction} transfer.`);
                }
            } catch (error) {
                toast.error(`Error ${approvalAction}ing transfer.`);
            }
            setIsRefreshing(false);
        }
    }

    const handleBulkApprovalConfirm = async () => {
        if (
            bulkApprovalLockRef.current ||
            isRefreshing ||
            isBulkApproving ||
            isListLoading ||
            selectedTab !== 'fund-transfer-transactions' ||
            selectedTransfers.length === 0
        ) {
            return;
        }

        bulkApprovalLockRef.current = true;

        const transfersToApprove = [...selectedTransfers];

        setIsBulkApproving(true);
        setShowBulkApprovalDialog(false);
        setBulkFailures([]);

        setBulkProgress({
            completed: 0,
            total: transfersToApprove.length
        });

        const url =
            getApiBaseUrl() +
            'transactions/fund-transfer/approve';

        let approvedCount = 0;
        const failedTransfers = [];

        try {
            for (const transfer of transfersToApprove) {
                try {
                    const response = await fetchWrapper.post(
                        url,
                        {
                            _id: transfer._id,
                            status: 'approved'
                        }
                    );

                    if (!response?.success) {
                        throw new Error(
                            response?.message ||
                            'Approval failed.'
                        );
                    }

                    approvedCount += 1;

                } catch (error) {
                    failedTransfers.push({
                        _id: transfer._id,
                        transactionCode:
                            transfer.transactionCode ||
                            transfer._id,

                        message:
                            error?.message ||
                            'Approval could not be confirmed.'
                    });
                }

                setBulkProgress(previous => ({
                    ...previous,
                    completed: previous.completed + 1
                }));
            }

            if (approvedCount > 0) {
                toast.success(
                    `${approvedCount} fund transfer approval(s) completed.`
                );
            }

            if (failedTransfers.length > 0) {
                toast.error(
                    `${failedTransfers.length} approval(s) failed or could not be confirmed.`
                );
            }

            setBulkFailures(failedTransfers);
            setSelectedTransferIds([]);

        } finally {
            try {
                await refreshFundTransferList();
            } finally {
                setIsBulkApproving(false);
                bulkApprovalLockRef.current = false;
            }
        }
    };

    const handleRejectConfirm = async () => {
        if (fundTransfer && !isRefreshing && rejectReason.trim()) {
            setIsRefreshing(true);
            const url = getApiBaseUrl() + 'transactions/fund-transfer/approve';
            const payload = {
                _id: fundTransfer._id,
                status: 'rejected',
                rejectReason: rejectReason.trim(),
                currentUserId: currentUser._id
            };

            try {
                const response = await fetchWrapper.post(url, payload);
                if (response.success) {
                    setShowRejectDialog(false);
                    setRejectReason('');
                    toast.success('Transfer rejected successfully.');
                    await refreshFundTransferList();
                } else {
                    toast.error(response.message || 'Failed to reject transfer.');
                }
            } catch (error) {
                toast.error('Error rejecting transfer.');
            }
            setIsRefreshing(false);
        } else if (!rejectReason.trim()) {
            toast.error('Please provide a reason for rejection.');
        }
    }

    const handleDelete = async () => {
        if (fundTransfer && !isRefreshing) {
            setIsRefreshing(true);
            try {
                const response = await fetchWrapper.post(getApiBaseUrl() + 'transactions/fund-transfer/delete', { 
                    _id: fundTransfer._id,
                    currentUserId: currentUser._id
                });
                if (response.success) {
                    setShowDeleteDialog(false);
                    toast.success('Fund transfer successfully deleted.');
                    await refreshFundTransferList();
                } else {
                    toast.error(response.message || 'Failed to delete fund transfer.');
                }
            } catch (error) {
                toast.error('Error deleting fund transfer.');
            }
            setIsRefreshing(false);
        }
    }

    const handleCloseAddDrawer = (shouldRefresh = false) => {
        setMode('add');
        setFundTransfer({});
        setShowAddDrawer(false);
        
        if (shouldRefresh) {
            refreshFundTransferList();
        }
    }

    const getListBranch = async () => {
        let url = getApiBaseUrl() + 'branches/list';
        
        try {
            const response = await fetchWrapper.get(url);
            if (response.success) {
                let branches = [];
                response.branches.map(branch => {
                    branches.push({
                        ...branch,
                        value: branch._id,
                        label: branch.name
                    });
                });
                dispatch(setBranchList(branches));

                if (currentUser.role.rep === 3) {
                    const currentBranch = branches.find(branch => branch._id == currentUser.designatedBranchId);
                    if (currentBranch) {
                        dispatch(setBranch(currentBranch));
                    }
                }
            }
        } catch (error) {
            toast.error('Error loading branches.');
        }
    }

    const getFundTransferList = useCallback(async () => {
        if (!isMountedRef.current) return;

        const requestId = ++requestIdRef.current;

        setIsListLoading(true);

        const isHistoryTab =
            selectedTab === 'fund-transfer-history';

        const url =
            getApiBaseUrl() + 'transactions/fund-transfer/list';

        const currencyFormatter = new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'PHP'
        });

        const buildUrl = (status) => {
            const params = new URLSearchParams({
                status
            });

            Object.entries(filters).forEach(([key, value]) => {
                if (key !== 'status' && value) {
                    params.set(key, value);
                }
            });

            return `${url}?${params.toString()}`;
        };

        const processTransfer = (transfer) => ({
            ...transfer,
            giverApprovalStatus:
                transfer.giverApprovalStatus || 'pending',
            receiverApprovalStatus:
                transfer.receiverApprovalStatus || 'pending',
            amountStr: currencyFormatter.format(
                transfer.amount || 0
            )
        });

        const isCurrentRequest = () =>
            isMountedRef.current &&
            requestId === requestIdRef.current;

        try {
            if (!isHistoryTab) {
                // Transactions tab: pending records only.
                if (filters.status && filters.status !== 'pending') {
                    if (isCurrentRequest()) {
                        dispatch(setFundTransferList([]));
                        setFilteredTransactionData([]);
                    }
                    return;
                }

                const response = await fetchWrapper.get(
                    buildUrl('pending')
                );

                if (!isCurrentRequest()) return;

                if (!response.success) {
                    throw new Error(
                        response.message || 'Failed to load transactions.'
                    );
                }

                const transactions = (response.data || [])
                    .map(processTransfer);

                dispatch(setFundTransferList(transactions));
                setFilteredTransactionData(transactions);

            } else {
                // History tab: fetch only the requested history statuses.
                const statuses = filters.status
                    ? ['approved', 'rejected'].filter(
                        status => status === filters.status
                    )
                    : ['approved', 'rejected'];

                const responses = await Promise.all(
                    statuses.map(status =>
                        fetchWrapper.get(buildUrl(status))
                    )
                );

                if (!isCurrentRequest()) return;

                const failedResponse = responses.find(
                    response => !response.success
                );

                if (failedResponse) {
                    throw new Error(
                        failedResponse.message ||
                        'Failed to load fund transfer history.'
                    );
                }

                const history = responses
                    .flatMap(response => response.data || [])
                    .map(processTransfer)
                    .sort(
                        (a, b) =>
                            new Date(b.approvedRejectedDate) -
                            new Date(a.approvedRejectedDate)
                    );

                dispatch(setFundTransferHistoryList(history));
                setFilteredHistoryData(history);
            }

        } catch (error) {
            if (!isCurrentRequest()) return;

            if (
                error.status === 403 ||
                error.message?.includes('Access denied')
            ) {
                setAccessDenied(true);
                toast.error(
                    'Access denied. You do not have permission to view this page.'
                );
            } else {
                toast.error(
                    error.message || 'Error loading fund transfers.'
                );
            }

            if (isHistoryTab) {
                dispatch(setFundTransferHistoryList([]));
                setFilteredHistoryData([]);
            } else {
                dispatch(setFundTransferList([]));
                setFilteredTransactionData([]);
            }

        } finally {
            if (isCurrentRequest()) {
                setIsListLoading(false);
            }
        }
    }, [dispatch, selectedTab, filters]);

    const refreshFundTransferList = useCallback(async () => {
        await getFundTransferList();
    }, [getFundTransferList]);

    const mapBranchWithCode = (branch) => ({
        ... branch,
        giverBranchDisplay: branch.giverBranch ? `${branch.giverBranch.code} ${branch.giverBranch.name}` : '',
        receiverBranchDisplay: branch.receiverBranch ? `${branch.receiverBranch.code} ${branch.receiverBranch.name}` : ''
    })

    // Track whether the component is mounted.
    useEffect(() => {
        isMountedRef.current = true;

        return () => {
            isMountedRef.current = false;
            requestIdRef.current += 1;
        };
    }, []);

    // Load branches separately from fund transfer records.
    useEffect(() => {
        if (!currentUser?.role) return;

        if (currentUser.role.rep > 3) {
            setAccessDenied(true);
            setLoading(false);
            return;
        }

        setAccessDenied(false);

        let mounted = true;

        const loadBranches = async () => {
            setLoading(true);

            try {
                await getListBranch();
            } catch (error) {
                toast.error('Error loading branches.');
            } finally {
                if (mounted) {
                    setLoading(false);
                }
            }
        };

        loadBranches();

        return () => {
            mounted = false;
        };
    }, [currentUser?._id, currentUser?.role?.rep]);

    // Reload records when the selected tab or filters change.
    useEffect(() => {
        if (
            currentUser?.role?.rep <= 3 &&
            !accessDenied
        ) {
            getFundTransferList();
        }

        return () => {
            requestIdRef.current += 1;
        };
    }, [
        getFundTransferList,
        currentUser?._id,
        currentUser?.role?.rep,
        currentDate,
        accessDenied
    ]);

    // Define row action buttons after all handlers are defined
    const rowActionButtons = [
        { label: 'Edit Transfer', action: handleEditAction },
        { label: 'Approve Transfer', action: handleApproveAction },
        { label: 'Reject Transfer', action: handleRejectAction },
        { label: 'Delete Transfer', action: handleDeleteAction }
    ];

    // Show access denied message if user doesn't have permission
    if (accessDenied || currentUser?.role?.rep > 3) {
        return (
            <Layout>
                <div className="flex items-center justify-center h-64">
                    <div className="text-center">
                        <h2 className="text-2xl font-semibold text-gray-900 mb-4">Access Denied</h2>
                        <p className="text-gray-600">You do not have permission to view this page.</p>
                    </div>
                </div>
            </Layout>
        );
    }

    return (
        <Layout actionButtons={(currentUser?.role?.shortCode === 'finance' || currentUser?.role?.shortCode === 'regional_manager' || currentUser?.role?.shortCode === 'deputy_director') ?
            [<ButtonSolid 
                key="add-transfer"
                label="Add Fund Transfer" 
                type="button" 
                className="p-2 mr-3" 
                onClick={handleShowAddDrawer} 
                icon={[<PlusIcon className="w-5 h-5" />, 'left']} 
            />] : undefined}>
            <div className="pb-4">
                {loading ? (
                    <Spinner />
                ) : (
                    <React.Fragment>
                        {/* Filters Component */}
                        <FundTransferFilters
                            filters={filters}
                            setFilters={setFilters}
                            activeTab={selectedTab}
                        />
                        <nav className="flex pl-10 bg-white border-b border-gray-300">
                            <TabSelector
                                isActive={selectedTab === "fund-transfer-transactions"}
                                onClick={() => {
                                    setFilters(prev => ({
                                        ...prev,
                                        status: ''
                                    }));
                                    setSelectedTab("fund-transfer-transactions");
                                }}>
                                Transactions
                            </TabSelector>
                            <TabSelector
                                isActive={selectedTab === "fund-transfer-history"}
                                onClick={() => {
                                    setFilters(prev => ({
                                        ...prev,
                                        status: ''
                                    }));
                                    setSelectedTab("fund-transfer-history");
                                }}>
                                History
                            </TabSelector>
                        </nav>

                        {isListLoading ? (
                            <div className="flex items-center justify-center py-10">
                                <Spinner />
                            </div>
                        ) : (
                            <React.Fragment>
                                <TabPanel hidden={selectedTab !== "fund-transfer-transactions"}>

                                    {canUseBulkApproval && (
                                        <div className="bg-white border border-gray-200 rounded-lg p-4 mb-3">
                                            <div className="flex flex-wrap items-center justify-between gap-3">
                                                <div className="flex flex-wrap items-center gap-6">
                                                    <div>
                                                        <p className="text-xs text-gray-500">
                                                            Eligible Transactions
                                                        </p>

                                                        <p className="text-lg font-semibold text-gray-800">
                                                            {eligibleTransfers.length}
                                                        </p>
                                                    </div>

                                                    <div>
                                                        <p className="text-xs text-gray-500">
                                                            Selected Transactions
                                                        </p>

                                                        <p className="text-lg font-semibold text-green-700">
                                                            {selectedTransfers.length}
                                                        </p>
                                                    </div>

                                                    <div>
                                                        <p className="text-xs text-gray-500">
                                                            Selected Amount
                                                        </p>

                                                        <p className="text-lg font-semibold text-green-700">
                                                            {selectedTotalAmount}
                                                        </p>
                                                    </div>
                                                </div>

                                                <div className="flex flex-wrap items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={handleSelectAllEligible}
                                                        disabled={
                                                            eligibleTransfers.length === 0 ||
                                                            isRefreshing ||
                                                            isBulkApproving
                                                        }
                                                        className="px-4 py-2 text-sm font-medium border border-green-600 text-green-700 rounded-md hover:bg-green-50 disabled:opacity-50"
                                                    >
                                                        Select All Eligible
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={handleClearSelection}
                                                        disabled={
                                                            selectedTransfers.length === 0 ||
                                                            isRefreshing ||
                                                            isBulkApproving
                                                        }
                                                        className="px-4 py-2 text-sm font-medium border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 disabled:opacity-50"
                                                    >
                                                        Clear Selection
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setShowBulkApprovalDialog(true)
                                                        }
                                                        disabled={
                                                            selectedTransfers.length === 0 ||
                                                            isRefreshing ||
                                                            isBulkApproving
                                                        }
                                                        className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50"
                                                    >
                                                        <CheckIcon className="w-4 h-4" />

                                                        Approve Selected
                                                        ({selectedTransfers.length})
                                                    </button>
                                                </div>
                                            </div>

                                            <p className="mt-3 text-xs text-gray-500">
                                                Select All Eligible includes eligible transactions
                                                across all pages matching the current filters.
                                            </p>
                                        </div>
                                    )}

                                    {bulkFailures.length > 0 && (
                                        <div className="mb-3 p-4 bg-red-50 border border-red-200 rounded-lg">
                                            <div className="flex items-center justify-between">
                                                <p className="font-semibold text-red-700">
                                                    Approvals requiring review
                                                    ({bulkFailures.length})
                                                </p>

                                                <button
                                                    type="button"
                                                    onClick={() => setBulkFailures([])}
                                                    className="text-sm text-red-600"
                                                >
                                                    Dismiss
                                                </button>
                                            </div>

                                            <div className="mt-2 max-h-40 overflow-y-auto">
                                                {bulkFailures.map(item => (
                                                    <p
                                                        key={item._id}
                                                        className="text-sm text-red-600 py-1"
                                                    >
                                                        {item.transactionCode}: {item.message}
                                                    </p>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    <TableComponent
                                        columns={transactionColumns}
                                        data={filteredTransactionData.map(transfer => ({
                                            ...mapBranchWithCode(transfer),

                                            selected:
                                                selectedTransferIdSet.has(transfer._id) &&
                                                isTransferSelectable(transfer)
                                        }))}
                                        pageSize={20}
                                        hasActionButtons={true}
                                        rowActionButtons={rowActionButtons}
                                        showFilters={false}
                                        currentUser={currentUser}
                                        dropDownActionOrigin="fund-transfer"
                                        isWeekend={isWeekend}
                                        isHoliday={isHoliday}
                                        showTotals={true}
                                        multiSelect={canUseBulkApproval}
                                        multiSelectActionFn={handleMultiSelect}
                                        multiSelectCanSelect={isTransferSelectable}
                                    />

                                </TabPanel>

                                <TabPanel hidden={selectedTab !== "fund-transfer-history"}>
                                    <TableComponent
                                        columns={historyColumns}
                                        data={filteredHistoryData.map(mapBranchWithCode)}
                                        pageSize={20}
                                        hasActionButtons={false}
                                        showFilters={false}
                                        currentUser={currentUser}
                                        dropDownActionOrigin="fund-transfer-history"
                                        showTotals={true}
                                    />
                                </TabPanel>
                            </React.Fragment>
                        )}

                        <AddUpdateFundTransfer 
                            mode={mode} 
                            fundTransfer={fundTransfer} 
                            showSidebar={showAddDrawer} 
                            setShowSidebar={setShowAddDrawer} 
                            onClose={handleCloseAddDrawer} 
                        />
                        
                        {/* Dialog components remain the same... */}
                        <Dialog show={showDeleteDialog}>
                            <div className="bg-white px-4 pt-5 pb-4 sm:p-6 sm:pb-4">
                                <div className="sm:flex sm:items-start justify-center">
                                    <div className="mt-3 text-center sm:mt-0 sm:ml-4 sm:text-center">
                                        <div className="mt-2">
                                            <p className="text-2xl font-normal text-dark-color">
                                                Delete Fund Transfer
                                            </p>
                                            {fundTransfer && (
                                                <div className="mt-4 text-sm text-gray-600">
                                                    <p><strong>Amount:</strong> {fundTransfer.amountStr}</p>
                                                    <p><strong>From:</strong> {fundTransfer.giverBranch?.code} {fundTransfer.giverBranch?.name}</p>
                                                    <p><strong>To:</strong> {fundTransfer.receiverBranch?.code} {fundTransfer.receiverBranch?.name}</p>
                                                    <div className="mt-3 text-xs text-orange-600 bg-orange-50 p-2 rounded">
                                                        <p className="font-semibold">⚠️ Warning:</p>
                                                        <p>This action cannot be undone. The transfer will be permanently deleted.</p>
                                                        {fundTransfer.giverApprovalStatus === 'pending' && 
                                                         fundTransfer.receiverApprovalStatus === 'pending' && (
                                                            <p className="mt-1">✓ No approvals yet - safe to delete</p>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div className="flex flex-row justify-center text-center px-4 py-3 sm:px-6 sm:flex">
                                <ButtonOutline 
                                    label="Cancel" 
                                    type="button" 
                                    className="p-2 mr-3" 
                                    onClick={() => setShowDeleteDialog(false)} 
                                />
                                <ButtonSolid 
                                    label="Yes, delete" 
                                    type="button" 
                                    className="p-2" 
                                    onClick={handleDelete} 
                                />
                            </div>
                        </Dialog>

                        <Dialog show={showBulkApprovalDialog}>

                            <div className="bg-white px-6 pt-6 pb-4">
                                <div className="text-center">
                                    <div className="mx-auto mb-4 flex items-center justify-center w-12 h-12 rounded-full bg-green-100">
                                        <CheckIcon className="w-6 h-6 text-green-600" />
                                    </div>

                                    <h2 className="text-xl font-semibold text-gray-800">
                                        {currentUser?.role?.shortCode === 'finance'
                                            ? 'Finalize Selected Fund Transfers'
                                            : 'Approve Selected Fund Transfers'}
                                    </h2>

                                    <p className="mt-2 text-sm text-gray-600">
                                        Are you sure you want to approve the selected
                                        fund transfers?
                                    </p>

                                    <div className="mt-4 p-4 bg-gray-50 border border-gray-200 rounded-lg">
                                        <p className="text-sm text-gray-500">Selected Transactions</p>
                                        <p className="text-2xl font-bold text-gray-800">{selectedTransfers.length}</p>
                                        <p className="mt-3 text-sm text-gray-500">Total Amount</p>
                                        <p className="text-2xl font-bold text-green-700">{selectedTotalAmount}</p>
                                    </div>

                                    <div className="mt-4 max-h-40 overflow-y-auto text-left border border-gray-200 rounded-lg">

                                        {selectedTransfers.map(transfer => (
                                            <div
                                                key={transfer._id}
                                                className="flex justify-between gap-3 px-3 py-2 border-b border-gray-100 text-xs"
                                            >
                                                <span className="font-medium">
                                                    {transfer.transactionCode}
                                                </span>

                                                <span>
                                                    {transfer.amountStr}
                                                </span>
                                            </div>
                                        ))}

                                    </div>

                                    <div className="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded-md text-xs text-yellow-800">

                                        {currentUser?.role?.shortCode === 'finance'
                                            ? 'This will finalize the selected fund transfers. Both branches must already have approved each transaction.'
                                            : 'This will approve only your designated branch approval step. Finance final approval is still required.'}

                                    </div>
                                </div>
                            </div>

                            <div className="flex justify-center gap-3 px-6 py-4">
                                <ButtonOutline
                                    label="Cancel"
                                    type="button"
                                    className="p-2"
                                    onClick={() =>
                                        setShowBulkApprovalDialog(false)
                                    }
                                />

                                <ButtonSolid
                                    label={`Approve ${selectedTransfers.length} Transactions`}
                                    type="button"
                                    className="p-2"
                                    onClick={handleBulkApprovalConfirm}
                                    disabled={
                                        isBulkApproving ||
                                        isRefreshing ||
                                        isListLoading ||
                                        selectedTransfers.length === 0
                                    }
                                />
                            </div>
                        </Dialog>

                        <Dialog show={showApprovalDialog}>
                            <div className="bg-white px-4 pt-5 pb-4 sm:p-6 sm:pb-4">
                                <div className="sm:flex sm:items-start justify-center">
                                    <div className="mt-3 text-center sm:mt-0 sm:ml-4 sm:text-center">
                                        <div className="mt-2">
                                            <p className="text-2xl font-normal text-dark-color">
                                                {(() => {
                                                    if (currentUser.role?.shortCode === 'finance') {
                                                        return 'Finalize Fund Transfer Approval';
                                                    } else if (currentUser.designatedBranchId === fundTransfer?.giverBranchId) {
                                                        return 'Approve Fund Transfer (Step 1: Giver Branch)';
                                                    } else if (currentUser.designatedBranchId === fundTransfer?.receiverBranchId) {
                                                        return 'Approve Fund Transfer (Step 2: Receiver Branch)';
                                                    }
                                                    return 'Approve Fund Transfer';
                                                })()}
                                            </p>
                                            {fundTransfer && (
                                                <div className="mt-4 text-sm text-gray-600">
                                                    <p><strong>Amount:</strong> {fundTransfer.amountStr}</p>
                                                    <p><strong>From:</strong> {fundTransfer.giverBranch?.code} {fundTransfer.giverBranch?.name}</p>
                                                    <p><strong>To:</strong> {fundTransfer.receiverBranch?.code} {fundTransfer.receiverBranch?.name}</p>
                                                    {currentUser.role?.shortCode === 'finance' && (
                                                        <div className="mt-2 text-xs text-green-600">
                                                            <p>✓ Step 1: Giver branch approved</p>
                                                            <p>✓ Step 2: Receiver branch approved</p>
                                                            <p className="font-semibold">Ready for final approval</p>
                                                        </div>
                                                    )}
                                                    {currentUser.role?.shortCode === 'area_manager' && 
                                                     currentUser.designatedBranchId === fundTransfer?.receiverBranchId && (
                                                        <div className="mt-2 text-xs text-green-600">
                                                            <p>✓ Step 1: Giver branch approved</p>
                                                            <p className="font-semibold">Proceeding to Step 2</p>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div className="flex flex-row justify-center text-center px-4 py-3 sm:px-6 sm:flex">
                                <ButtonOutline 
                                    label="Cancel" 
                                    type="button" 
                                    className="p-2 mr-3" 
                                    onClick={() => setShowApprovalDialog(false)} 
                                />
                                <ButtonSolid 
                                    label={(() => {
                                        if (currentUser.role?.shortCode === 'finance') {
                                            return 'Finalize Approval';
                                        } else if (currentUser.designatedBranchId === fundTransfer?.giverBranchId) {
                                            return 'Approve (Step 1)';
                                        } else if (currentUser.designatedBranchId === fundTransfer?.receiverBranchId) {
                                            return 'Approve (Step 2)';
                                        }
                                        return 'Approve';
                                    })()} 
                                    type="button" 
                                    className="p-2" 
                                    onClick={handleApprovalConfirm} 
                                />
                            </div>
                        </Dialog>

                        <Dialog show={showRejectDialog}>
                            <div className="bg-white px-4 pt-5 pb-4 sm:p-6 sm:pb-4">
                                <div className="sm:flex sm:items-start justify-center">
                                    <div className="mt-3 text-center sm:mt-0 sm:ml-4 sm:text-center">
                                        <div className="mt-2">
                                            <p className="text-2xl font-normal text-dark-color mb-4">
                                                Reject Fund Transfer
                                            </p>
                                            {fundTransfer && (
                                                <div className="mt-4 text-sm text-gray-600 mb-4">
                                                    <p><strong>Amount:</strong> {fundTransfer.amountStr}</p>
                                                    <p><strong>From:</strong> {fundTransfer.giverBranch?.code} {fundTransfer.giverBranch?.name}</p>
                                                    <p><strong>To:</strong> {fundTransfer.receiverBranch?.code} {fundTransfer.receiverBranch?.name}</p>
                                                </div>
                                            )}
                                            <div className="mt-4">
                                                <label className="block text-sm font-medium text-gray-700 mb-2">
                                                    Reason for Rejection *
                                                </label>
                                                <textarea
                                                    value={rejectReason}
                                                    onChange={(e) => setRejectReason(e.target.value)}
                                                    placeholder="Please provide a reason for rejecting this transfer..."
                                                    rows={4}
                                                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                                    required
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div className="flex flex-row justify-center text-center px-4 py-3 sm:px-6 sm:flex">
                                <ButtonOutline 
                                    label="Cancel" 
                                    type="button" 
                                    className="p-2 mr-3" 
                                    onClick={() => {
                                        setShowRejectDialog(false);
                                        setRejectReason('');
                                    }} 
                                />
                                <ButtonSolid 
                                    label="Reject Transfer" 
                                    type="button" 
                                    className="p-2" 
                                    onClick={handleRejectConfirm}
                                    disabled={!rejectReason.trim()}
                                />
                            </div>
                        </Dialog>

                        {(isRefreshing || isBulkApproving) && (
                            <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
                                {isBulkApproving ? (
                                    <div className="bg-white rounded-xl shadow-lg p-6 w-96 text-center">
                                        <Spinner />
                                        <h3 className="mt-4 text-lg font-semibold text-gray-800">Processing Fund Transfers</h3>

                                        <p className="mt-2 text-sm text-gray-600">
                                            {bulkProgress.completed} of
                                            {' '}
                                            {bulkProgress.total} processed
                                        </p>

                                        <div className="mt-4 w-full h-3 bg-gray-200 rounded-full overflow-hidden">
                                            <div
                                                className="h-full bg-green-600 transition-all duration-300"
                                                style={{
                                                    width: `${
                                                        bulkProgress.total > 0
                                                            ? (
                                                                bulkProgress.completed /
                                                                bulkProgress.total
                                                            ) * 100
                                                            : 0
                                                    }%`
                                                }}
                                            />
                                        </div>

                                        <p className="mt-3 text-xs text-gray-500">
                                            Please do not close or refresh this page.
                                        </p>
                                    </div>
                                ) : (
                                    <Spinner />
                                )}
                            </div>
                        )}
                    </React.Fragment>
                )}
            </div>
        </Layout>
    )
}

export default FundTransferPage;