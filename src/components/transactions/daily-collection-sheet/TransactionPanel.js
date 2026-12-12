//src/components/transactions/daily-collection-sheet/TransactionPanel.js
import React, { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { Receipt, Plus, X, Eye, Printer, Trash2, Pencil, } from 'lucide-react';

const OTHER_INCOME_TYPES = [
    { value: 'penalty', label: 'Penalty' },
    { value: 'excess_remittance', label: 'Excess Remittance' },
    { value: 'passbook_new_client', label: 'New Client Passbook' },
    { value: 'passbook_replacement', label: 'Replacement Passbook' },
    { value: 'passbook', label: 'Passbook (Unclassified - legacy)' },
    { value: 'bank_deposit', label: 'Bank Deposit' },
    { value: 'bank_withdrawal', label: 'Bank Withdrawal' },
];

const BANK_TRANSACTION_TYPES = ['bank_deposit', 'bank_withdrawal'];

const OTHER_RECEIPTS_TYPES = [
    { value: 'staff_cbu_collection', label: 'Staff CBU Collection' },
    { value: 'staff_cashbond_collection', label: 'Staff Cashbond Collection' },
    { value: 'staff_sbf_utility_collection', label: 'Staff SBF / Utility Collection' },
    { value: 'staff_loan_collection', label: 'Staff Loan Collection' },
    { value: 'staff_loan_interest', label: 'Staff Loan Interest' },

    { value: 'salary_advance', label: 'Salary Advance' },
    { value: 'cash_advance', label: 'Cash Advance' },
    { value: 'motorcycle_loan', label: 'Motorcycle Loan' },
    { value: 'special_advance', label: 'Special Advance' },
    { value: 'bad_debt_collection', label: 'Recovered from Bad Debt Accounts Collection' },

    { value: 'overstated_management_expenses', label: 'Overstated ( Management Expenses )' },
    { value: 'mpl_contribution', label: 'MPL Contribution' },
    { value: 'sss_contribution', label: 'SSS Contribution' },
    { value: 'ap_payroll', label: 'A/P Payroll' },
];

const EMPTY_OTHER_INCOME_FORM = {
    transactionType: '',
    description: '',
    amount: '',
};

const EMPTY_ITEM = {
    category: '',
    code: '',
    accountTitle: '',
    description: '',
    amount: '',
};

const EMPTY_FORM = {
    paidTo: '',
    address: '',
    date: '',
    voucherNo: '',
    totalAmountWords: '',
    cashierInCharge: '',
    supervisor: '',
    receivedBy: '',
    items: [{ ...EMPTY_ITEM }],
};

const INITIAL_TRANSACTION_TYPES = [
    // =====================================================
    // MANAGEMENT EXPENSES
    // =====================================================

    { id: 'ME-030', category: 'Management Expenses', code: '030 - Staff Benevolent Fund (SBF)', accountTitle: 'Staff Benevolent Fund (SBF)' },
    { id: 'ME-054-01', category: 'Management Expenses', code: '054 - Salary & Wages', accountTitle: 'Salary & Wages' },
    { id: 'ME-054-02', category: 'Management Expenses', code: '054 - De Minimis / ECOLA', accountTitle: 'De Minimis / ECOLA' },
    { id: 'ME-055-01', category: 'Management Expenses', code: '055 - Employers Contribution (ER)', accountTitle: 'Employers Contribution (ER)' },
    { id: 'ME-055-02', category: 'Management Expenses', code: '055 - Employers Contribution (EE)', accountTitle: 'Employers Contribution (EE)' },
    { id: 'ME-055-03', category: 'Management Expenses', code: '055 - Witheld Tax', accountTitle: 'Witheld Tax' },
    { id: 'ME-055-04', category: 'Management Expenses', code: '055 - Monthly Allocated Reimbursement Transportation', accountTitle: 'Monthly Allocated Reimbursement Transportation' },
    { id: 'ME-055-05', category: 'Management Expenses', code: '055 - Back Pay', accountTitle: 'Back Pay' },
    { id: 'ME-056-01', category: 'Management Expenses', code: '056 - BONUSES (13th Month & Other Staff Benefits)', accountTitle: 'BONUSES (13th Month & Other Staff Benefits)' },
    { id: 'ME-056-02', category: 'Management Expenses', code: '056 - Monthly Special Additional Reimbursement Transportation', accountTitle: 'Monthly Special Additional Reimbursement Transportation' },
    { id: 'ME-056-03', category: 'Management Expenses', code: '056 - Other Transportation on Official Travel', accountTitle: 'Other Transportation on Official Travel' },
    { id: 'ME-056-04', category: 'Management Expenses', code: '056 - Reimbursable Transportation', accountTitle: 'Reimbursable Transportation' },
    { id: 'ME-060', category: 'Management Expenses', code: '060 - Office Rental Base', accountTitle: 'Office Rental Base' },
    { id: 'ME-061', category: 'Management Expenses', code: '061 - Expanded Tax W/held 5%', accountTitle: 'Expanded Tax W/held 5%' },
    { id: 'ME-062', category: 'Management Expenses', code: '062 - Light & Water', accountTitle: 'Light & Water' },
    { id: 'ME-064', category: 'Management Expenses', code: '064 - SSS, HDMF, PH Payment (BM Personnel)', accountTitle: 'SSS, HDMF, PH Payment (BM Personnel)' },
    { id: 'ME-065', category: 'Management Expenses', code: '065 - Repairing & Maintenance', accountTitle: 'Repairing & Maintenance' },
    { id: 'ME-066', category: 'Management Expenses', code: '066 - Communication and Postage', accountTitle: 'Communication and Postage' },
    { id: 'ME-067', category: 'Management Expenses', code: '067 - Office Supplies & Xerox', accountTitle: 'Office Supplies & Xerox' },
    { id: 'ME-069', category: 'Management Expenses', code: '069 - Staff Development & Conference', accountTitle: 'Staff Development & Conference' },
    { id: 'ME-071', category: 'Management Expenses', code: '071 - Representation', accountTitle: 'Representation' },
    { id: 'ME-072', category: 'Management Expenses', code: '072 - Bank Charges', accountTitle: 'Bank Charges' },
    { id: 'ME-073', category: 'Management Expenses', code: '073 - City/Municipality Taxes and Licenses', accountTitle: 'City/Municipality Taxes and Licenses' },
    { id: 'ME-075', category: 'Management Expenses', code: '075 - Consultancy and Professional Fees', accountTitle: 'Consultancy and Professional Fees' },
    { id: 'ME-076', category: 'Management Expenses', code: '076 - Clients Development & Training', accountTitle: "Clients' Development & Training" },
    { id: 'ME-077', category: 'Management Expenses', code: '077 - Association Dues and Membership Fees', accountTitle: 'Association Dues and Membership Fees' },
    { id: 'ME-078', category: 'Management Expenses', code: '078 - Miscellaneous Expense', accountTitle: 'Miscellaneous Expense' },
    { id: 'ME-079', category: 'Management Expenses', code: '079 - Retirement Incentives', accountTitle: 'Retirement Incentives' },

    // =====================================================
    // OTHER PAYMENTS
    // =====================================================

    { id: 'OP-010-01', category: 'Other Payments', code: '010 - Furniture and Fixtures', accountTitle: 'Furniture and Fixtures' },
    { id: 'OP-010-02', category: 'Other Payments', code: '010 - Equipments & Vehicles', accountTitle: 'Equipments & Vehicles' },
    { id: 'OP-012', category: 'Other Payments', code: '012 - Salary Advance', accountTitle: 'Salary Advance' },
    { id: 'OP-013', category: 'Other Payments', code: '013 - Motorcycle Advance', accountTitle: 'Motorcycle Advance' },
    { id: 'OP-014', category: 'Other Payments', code: '014 - Special Advance', accountTitle: 'Special Advance' },
    { id: 'OP-015', category: 'Other Payments', code: '015 - Cash Advance to Staff', accountTitle: 'Cash Advance to Staff' },
    { id: 'OP-016', category: 'Other Payments', code: '016 - Others/Account Receivables', accountTitle: 'Others/Account Receivables' },
    { id: 'OP-017', category: 'Other Payments', code: '017 - Office Rental Deposit', accountTitle: 'Office Rental Deposit' },
    { id: 'OP-018', category: 'Other Payments', code: '018 - STAFF ACCOUNTS PAYABLE', accountTitle: 'STAFF ACCOUNTS PAYABLE' },
    { id: 'OP-023', category: 'Other Payments', code: '023 - Client Hospitalization & Beneficiary (C.B.H.B)', accountTitle: 'Client Hospitalization & Beneficiary (C.B.H.B)' },
    { id: 'OP-024-01', category: 'Other Payments', code: '024 - ADD HOSPITALIZATION & Health Benefits (Additional Beneficiaries)', accountTitle: 'ADD HOSPITALIZATION & Health Benefits (Additional Beneficiaries)' },
    { id: 'OP-024-02', category: 'Other Payments', code: '024 - Offset to CBHB (forgiven S/C & Loan Balance of Demise Client)', accountTitle: 'Offset to CBHB (forgiven S/C & Loan Balance of Demise Client)' },
    { id: 'OP-024-03', category: 'Other Payments', code: '024 - Financial Assistance (Animal Bite)', accountTitle: 'Financial Assistance (Animal Bite)',},
    { id: 'OP-024-04', category: 'Other Payments', code: '024 - Financial Assistance (Dental)', accountTitle: 'Financial Assistance (Dental)',},
    { id: 'OP-025-01', category: 'Other Payments', code: '025 - Calamity Benefits: (Relief & Disaster Assistance)', accountTitle: 'Calamity Benefits: (Relief & Disaster Assistance)' },
    { id: 'OP-025-02', category: 'Other Payments', code: '025 - Financial Assistance for Calamity/Disaster Victim', accountTitle: 'Financial Assistance for Calamity/Disaster Victim' },
    { id: 'OP-025-03', category: 'Other Payments', code: '025 - Scholarship Grant Program', accountTitle: 'Scholarship Grant Program' },
    { id: 'OP-025-04', category: 'Other Payments', code: '025 - Medical Mission Program (Health Care)', accountTitle: 'Medical Mission Program (Health Care)' },
    { id: 'OP-025-05', category: 'Other Payments', code: '025 - Business Development Program', accountTitle: 'Business Development Program' },
    { id: 'OP-026', category: 'Other Payments', code: '026 - Unclaimed Return (Out)', accountTitle: 'Unclaimed Return (Out)' },
    { id: 'OP-028', category: 'Other Payments', code: '028 - Staff CBU Withdrawal', accountTitle: 'Staff CBU Withdrawal' },
    { id: 'OP-030', category: 'Other Payments', code: '030 - Staff Benevolent Fund (SBF)', accountTitle: 'Staff Benevolent Fund (SBF)' },
    { id: 'OP-033', category: 'Other Payments', code: '033 - Accrued Expenses', accountTitle: 'Accrued Expenses' },
    { id: 'OP-034', category: 'Other Payments', code: '034 - ACCOUNTS PAYABLE', accountTitle: 'ACCOUNTS PAYABLE' },
    { id: 'OP-035', category: 'Other Payments', code: '035 - Taxes Payable to BIR', accountTitle: 'Taxes Payable to BIR' },
    { id: 'OP-036', category: 'Other Payments', code: '036 - Fund Transfer (Giver)', accountTitle: 'Fund Transfer (Giver)' },
    { id: 'OP-037', category: 'Other Payments', code: '037 - Borrowed Funds', accountTitle: 'Borrowed Funds' },
    { id: 'OP-038', category: 'Other Payments', code: '038 - Placement Funds', accountTitle: 'Placement Funds' },
    { id: 'OP-045', category: 'Other Payments', code: '045 - Rebates', accountTitle: 'Rebates' },
    { id: 'OP-050', category: 'Other Payments', code: '050 - Interest of Staff CBU & Cashbond', accountTitle: 'Interest of Staff CBU & Cashbond' },
    { id: 'OP-051', category: 'Other Payments', code: '051 - Interest on Client MCBU', accountTitle: 'Interest on Client MCBU' },
    { id: 'OP-078', category: 'Other Payments', code: '078 - Client Death Benefits (Burial Financial Assistance)', accountTitle: 'Client Death Benefits (Burial Financial Assistance)' },
    { id: 'OP-083', category: 'Other Payments', code: '083 - Loan Loss Provision', accountTitle: 'Loan Loss Provision' },
    { id: 'OP-085', category: 'Other Payments', code: '085 - Grants and Donation', accountTitle: 'Grants and Donation' },
    { id: 'OP-086-01', category: 'Other Payments', code: '086 - Taxes to BIR (Penalty & Others)', accountTitle: 'Taxes to BIR (Penalty & Others)' },
    { id: 'OP-086-02', category: 'Other Payments', code: '086 - REVENUE (2550-M:2550-Q)', accountTitle: 'REVENUE (2550-M:2550-Q)' },

    // =====================================================
    // OTHER RECEIPTS
    // =====================================================

    { id: 'OR-016', category: 'Other Receipts', code: '016 - Other Receivable', accountTitle: 'Other Receivable' },
    { id: 'OR-017', category: 'Other Receipts', code: '017 - Office Rental Deposit', accountTitle: 'Office Rental Deposit' },
    { id: 'OR-023', category: 'Other Receipts', code: '023 - Client Hospitalization & Beneficiary (C.B.H.B) Refund', accountTitle: 'Client Hospitalization & Beneficiary (C.B.H.B) Refund' },
    { id: 'OR-024', category: 'Other Receipts', code: '024 - ADD HOSPITALIZATION & Health Benefits Refund', accountTitle: 'ADD HOSPITALIZATION & Health Benefits Refund' },
    { id: 'OR-025-01', category: 'Other Receipts', code: '025 - Calamity Benefits: (Relief & Disaster Assistance) Refund', accountTitle: 'Calamity Benefits: (Relief & Disaster Assistance) Refund' },
    { id: 'OR-025-02', category: 'Other Receipts', code: '025 - Financial Assistance for Calamity/Disaster Victim Refund', accountTitle: 'Financial Assistance for Calamity/Disaster Victim Refund' },
    { id: 'OR-025-03', category: 'Other Receipts', code: '025 - Scholarship Grant Program Refund', accountTitle: 'Scholarship Grant Program Refund' },
    { id: 'OR-025-04', category: 'Other Receipts', code: '025 - Medical Mission Program (Health Care) Refund', accountTitle: 'Medical Mission Program (Health Care) Refund' },
    { id: 'OR-025-05', category: 'Other Receipts', code: '025 - Business Development Program Refund', accountTitle: 'Business Development Program Refund' },
    { id: 'OR-030', category: 'Other Receipts', code: '030 - Staff Benevolent Fund (SBF)', accountTitle: 'Staff Benevolent Fund (SBF)' },
    { id: 'OR-033', category: 'Other Receipts', code: '033 - Accrued Expenses (Picture Collection)', accountTitle: 'Accrued Expenses (Picture Collection)' },
    { id: 'OR-034-01', category: 'Other Receipts', code: '034 - Accounts Payable (Payroll A/C)', accountTitle: 'Accounts Payable (Payroll A/C)' },
    { id: 'OR-034-02', category: 'Other Receipts', code: '034 - Accounts Payable (Others)', accountTitle: 'Accounts Payable (Others)' },
    { id: 'OR-052', category: 'Other Receipts', code: '052 - Interest on Borrowed Funds / Investment Capital', accountTitle: 'Interest on Borrowed Funds / Investment Capital' },
    ];

const money = (value) => {
    const amount = Number(value || 0);

    return amount.toLocaleString('en-PH', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
};

const TransactionPanel = ({
    branchId,
    selectedDate,
    onOtherIncomeChanged,
}) => {
    const currentUser = useSelector((state) => state.user.data);
    const currentDate = useSelector((state) => state.systemSettings.currentDate);
    const isAdmin = Number(currentUser?.role?.rep) === 1;

    const isAreaManager =
        Number(currentUser?.role?.rep) === 2 &&
        String(currentUser?.role?.shortCode || '')
            .trim()
            .toLowerCase() === 'area_admin';

    const isBranchManager = Number(currentUser?.role?.rep) === 3;

    const canManageTransaction =
        isAdmin ||
        isAreaManager ||
        isBranchManager;

    const canEditTransaction = (transaction) => {
        if (!canManageTransaction || !transaction) {
            return false;
        }

        if (isAdmin || isAreaManager) {
            return true;
        }

        return (
            String(transaction.branchId) ===
            String(currentUser?.designatedBranchId)
        );
    };

    const canDeleteTransaction = (transaction) => {
        return canEditTransaction(transaction);
    };
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [showTypeModal, setShowTypeModal] = useState(false);
    const [transactionModalCategory, setTransactionModalCategory] = useState('other_income');
    const [showViewModal, setShowViewModal] = useState(false);
    const [transactionTypes, setTransactionTypes] = useState(INITIAL_TRANSACTION_TYPES);

    const [transactions, setTransactions] = useState([]);
    const [loadingTransactions, setLoadingTransactions] = useState(false);
    const [savingTransaction, setSavingTransaction] = useState(false);
    const [deletingTransactionId, setDeletingTransactionId] = useState(null);
    const [otherIncomeDate, setOtherIncomeDate] = useState(selectedDate || "");
    const [otherIncomeTransactions, setOtherIncomeTransactions] = useState([]);
    const [otherReceiptsTransactions, setOtherReceiptsTransactions] = useState([]);
    const totalTransactionsAmount = useMemo(() => {
        return transactions.reduce(
            (sum, transaction) =>
                sum + (Number(transaction.totalAmount) || 0),
            0
        );
    }, [transactions]);

    const totalOtherTransactionsAmount = useMemo(() => {
        return otherIncomeTransactions.reduce(
            (sum, transaction) =>
                sum + (Number(transaction.amount) || 0),
            0
        );
    }, [otherIncomeTransactions]);

    const totalOtherReceiptsAmount = useMemo(() => {
        return otherReceiptsTransactions.reduce(
            (sum, transaction) =>
                sum + (Number(transaction.amount) || 0),
            0
        );
    }, [otherReceiptsTransactions]);

    const [loadingOtherReceipts, setLoadingOtherReceipts] = useState(false);
    const [deletingOtherReceiptsId, setDeletingOtherReceiptsId] = useState(null);
    const [viewingOtherReceipts, setViewingOtherReceipts] = useState(null);
    const [loadingOtherIncome, setLoadingOtherIncome] = useState(false);
    const [editingOtherIncomeId, setEditingOtherIncomeId] = useState(null);
    const [viewingOtherIncome, setViewingOtherIncome] = useState(null);
    const [deletingOtherIncomeId, setDeletingOtherIncomeId] = useState(null);

    useEffect(() => {
        setOtherIncomeDate(selectedDate || "");
    }, [selectedDate]);

    const mapDbTransaction = (row) => ({
        id: row.id,
        branchId: row.branch_id,
        createdBy: row.created_by,

        paidTo: row.paid_to || '',
        address: row.address || '',
        date: row.transaction_date || '',
        voucherNo: row.voucher_no || '',

        totalAmount: Number(row.total_amount || 0),
        totalAmountWords: row.total_amount_words || '',

        cashierInCharge: row.cashier_in_charge || '',
        supervisor: row.supervisor || '',
        receivedBy: row.received_by || '',

        createdAt: row.created_at,
        updatedAt: row.updated_at,

        items: (row.dcs_transaction_items || []).map((item) => ({
            id: item.id,
            transactionId: item.transaction_id,
            category: item.category || '',
            code: item.code || '',
            accountTitle: item.account_title || '',
            description: item.description || '',
            amount: Number(item.amount || 0),
        })),
    });

    const loadOtherIncomeTransactions = async () => {
        if (!branchId || !selectedDate) {
            setOtherIncomeTransactions([]);
            return;
        }

        try {
            setLoadingOtherIncome(true);

            const params = new URLSearchParams({
                branch_id: String(branchId),
                transaction_date: String(selectedDate).slice(0, 10),
            });

            const response = await fetchWrapper.get(
                `${getApiBaseUrl()}transactions/dcs/other-income?${params.toString()}`
            );

            if (response?.error) {
                throw new Error(
                    response.message || "Failed to load Other Income Transactions."
                );
            }

            setOtherIncomeTransactions(
                Array.isArray(response?.transactions)
                    ? response.transactions
                    : []
            );
        } catch (error) {
            console.error("Load Other Income Transactions error:", error);
            setOtherIncomeTransactions([]);
        } finally {
            setLoadingOtherIncome(false);
        }
    };

    const loadOtherReceiptsTransactions = async () => {
        if (!branchId || !selectedDate) {
            setOtherReceiptsTransactions([]);
            return;
        }

        try {
            setLoadingOtherReceipts(true);

            const params = new URLSearchParams({
                branch_id: String(branchId),
                transaction_date: String(selectedDate).slice(0, 10),
            });

            const response = await fetchWrapper.get(
                `${getApiBaseUrl()}transactions/dcs/other-receipts?${params.toString()}`
            );

            if (response?.error || response?.success === false) {
                throw new Error(
                    response?.message ||
                    "Failed to load Other Receipts Transactions."
                );
            }

            setOtherReceiptsTransactions(
                Array.isArray(response?.transactions)
                    ? response.transactions
                    : []
            );

        } catch (error) {
            console.error(
                "Load Other Receipts Transactions error:",
                error
            );

            setOtherReceiptsTransactions([]);

        } finally {
            setLoadingOtherReceipts(false);
        }
    };

    const loadTransactions = async () => {
        if (!branchId || !selectedDate) {
            setTransactions([]);
            return;
        }

        try {
            setLoadingTransactions(true);

            const params = new URLSearchParams({
                branch_id: branchId,
            });

            const response = await fetchWrapper.get(
                `${getApiBaseUrl()}transactions/dcs?${params.toString()}`
            );

            if (response?.error) {
                throw new Error(
                    response?.message || 'Failed to load transactions.'
                );
            }

            const rows =
                response?.transactions ||
                response?.data ||
                response?.response ||
                [];

            const filteredTransactions = Array.isArray(rows)
                ? rows
                    .map(mapDbTransaction)
                    .filter(
                        (transaction) =>
                            String(transaction.date).slice(0, 10) ===
                            String(selectedDate).slice(0, 10)
                    )
                : [];

            setTransactions(filteredTransactions);

        } catch (error) {
            console.error('Failed to load DCS transactions:', error);
            setTransactions([]);
        } finally {
            setLoadingTransactions(false);
        }
    };

    useEffect(() => {
        loadTransactions();
        loadOtherIncomeTransactions();
        loadOtherReceiptsTransactions();
    }, [branchId, selectedDate]);

    const [selectedTransaction, setSelectedTransaction] = useState(null);
    const [editingTransactionId, setEditingTransactionId] = useState(null);
    const [transactionForm, setTransactionForm] = useState({
        ...EMPTY_FORM,
        items: [{ ...EMPTY_ITEM }],
    });

   const [typeForm, setTypeForm] = useState({
        ...EMPTY_OTHER_INCOME_FORM,
    });

    const totalAmount = useMemo(() => {
        return transactionForm.items.reduce(
            (sum, item) => sum + Number(item.amount || 0),
            0
        );
    }, [transactionForm.items]);

    const resetTransactionForm = () => {
        setTransactionForm({
            ...EMPTY_FORM,
            items: [{ ...EMPTY_ITEM }],
        });
    };

    const openCreateModal = () => {
        setEditingTransactionId(null);

        setTransactionForm({
            ...EMPTY_FORM,
            date: selectedDate || currentDate,
            items: [{ ...EMPTY_ITEM }],
        });

        setShowCreateModal(true);
    };

    const openOtherReceiptsModal = () => {
        setEditingTransactionId(null);

        setTransactionForm({
            ...EMPTY_FORM,
            date: selectedDate || currentDate,
            items: [
                {
                    ...EMPTY_ITEM,
                    category: 'Other Receipts',
                },
            ],
        });

        setShowCreateModal(true);
    };

    const updateMainField = (field, value) => {
        setTransactionForm((prev) => ({
            ...prev,
            [field]: value,
        }));
    };

    const updateItem = (index, field, value) => {
        setTransactionForm((prev) => {
            const nextItems = [...prev.items];

            nextItems[index] = {
                ...nextItems[index],
                [field]: value,
            };

            return {
                ...prev,
                items: nextItems,
            };
        });
    };

    const selectCategory = (index, category) => {
        setTransactionForm((prev) => {
            const nextItems = [...prev.items];

            nextItems[index] = {
                ...nextItems[index],
                category,
                code: '',
                accountTitle: '',
            };

            return {
                ...prev,
                items: nextItems,
            };
        });
    };

    const selectCode = (index, code) => {
        setTransactionForm((prev) => {
            const nextItems = [...prev.items];

            nextItems[index] = {
                ...nextItems[index],
                code,
                accountTitle: '',
            };

            return {
                ...prev,
                items: nextItems,
            };
        });
    };

    const selectAccountTitle = (index, accountTitle) => {
        updateItem(index, 'accountTitle', accountTitle);
    };

    const addTransactionItem = () => {
        setTransactionForm((prev) => ({
            ...prev,
            items: [...prev.items, { ...EMPTY_ITEM }],
        }));
    };

    const removeTransactionItem = (index) => {
        setTransactionForm((prev) => {
            if (prev.items.length === 1) {
                return prev;
            }

            return {
                ...prev,
                items: prev.items.filter((_, itemIndex) => itemIndex !== index),
            };
        });
    };

    const handleSaveTransactionType = async () => {
        const transactionType = typeForm.transactionType;

        const description = String(
            typeForm.description || ""
        ).trim();

        const amount = Number(typeForm.amount);

        if (!transactionType) {
            alert("Please select a transaction type.");
            return;
        }

        if (transactionType === 'passbook') {
            alert("Please classify this Passbook transaction as New Client Passbook or Replacement Passbook.");
            return;
        }

        if (!description) {
            alert("Please enter a description.");
            return;
        }

        if (
            typeForm.amount === "" ||
            !Number.isFinite(amount) ||
            amount <= 0
        ) {
            alert("Please enter a valid amount greater than zero.");
            return;
        }

        if (!branchId) {
            alert("Please select a branch first.");
            return;
        }

        if (!otherIncomeDate) {
            alert("Please select a transaction date.");
            return;
        }

        try {
            const payload = {
                branch_id: branchId,
                transaction_date: otherIncomeDate,
                transaction_type: transactionType,
                description,
                amount,
            };

            const endpoint =
                transactionModalCategory === 'other_receipts'
                    ? 'transactions/dcs/other-receipts'
                    : 'transactions/dcs/other-income';

            const apiUrl = `${getApiBaseUrl()}${endpoint}`;

            const response = editingOtherIncomeId
                ? await fetchWrapper.put(apiUrl, {
                    ...payload,
                    id: editingOtherIncomeId,
                })
                : await fetchWrapper.post(apiUrl, payload);

            if (response?.error || response?.success === false) {
                throw new Error(
                    response?.message ||
                    "Failed to save transaction."
                );
            }

            alert(
                transactionModalCategory === 'other_receipts'
                    ? 'Other Receipts Transaction saved successfully.'
                    : 'Other Income Transaction saved successfully.'
            );

            setTypeForm({
                ...EMPTY_OTHER_INCOME_FORM,
            });

            setShowTypeModal(false);
            setEditingOtherIncomeId(null);

            if (transactionModalCategory === 'other_receipts') {
                await loadOtherReceiptsTransactions();
            } else {
                await loadOtherIncomeTransactions();
            }

            if (typeof onOtherIncomeChanged === "function") {
                onOtherIncomeChanged();
            }

        } catch (error) {
            console.error(
                "Save DCS Transaction error:",
                error
            );

            const fallbackMessage =
                transactionModalCategory === 'other_receipts'
                    ? 'Failed to save Other Receipts Transaction.'
                    : 'Failed to save Other Income Transaction.';

            alert(
                error?.response?.data?.message ||
                error?.message ||
                fallbackMessage
            );
        }
    };

    const handleDeleteOtherReceipts = async (transaction) => {
        if (!transaction?.id || !branchId) {
            alert("Invalid transaction or branch.");
            return;
        }

        if (!canManageTransaction) {
            alert("You do not have permission to delete this transaction.");
            return;
        }

        if (deletingOtherReceiptsId !== null) return;

        const typeLabel =
            OTHER_RECEIPTS_TYPES.find(
                (type) => type.value === transaction.transaction_type
            )?.label || transaction.transaction_type;

        const confirmed = window.confirm(
            `Are you sure you want to permanently delete this Other Receipts Transaction?\n\n` +
            `Type: ${typeLabel}\n` +
            `Description: ${transaction.description}\n` +
            `Amount: {'₱'} ${money(transaction.amount)}`
        );

        if (!confirmed) return;

        try {
            setDeletingOtherReceiptsId(transaction.id);

            const params = new URLSearchParams({
                id: String(transaction.id),
                branch_id: String(branchId),
            });

            const response = await fetchWrapper.delete(
                `${getApiBaseUrl()}transactions/dcs/other-receipts?${params.toString()}`
            );

            if (response?.error || response?.success !== true) {
                throw new Error(
                    response?.message ||
                    "Failed to delete Other Receipts Transaction."
                );
            }

            if (viewingOtherReceipts?.id === transaction.id) {
                setViewingOtherReceipts(null);
            }

            await loadOtherReceiptsTransactions();

            if (typeof onOtherIncomeChanged === "function") {
                onOtherIncomeChanged();
            }

            alert("Other Receipts Transaction deleted successfully.");

        } catch (error) {
            console.error("Delete Other Receipts error:", error);

            alert(
                error?.response?.data?.message ||
                error?.message ||
                "Failed to delete Other Receipts Transaction."
            );

        } finally {
            setDeletingOtherReceiptsId(null);
        }
    };

    const handleDeleteOtherIncome = async (transaction) => {
        if (!transaction?.id || !branchId) {
            alert("Invalid transaction or branch.");
            return;
        }

        if (deletingOtherIncomeId !== null) {
            return;
        }

        const confirmed = window.confirm(
            `Are you sure you want to permanently delete this Other Income Transaction?\n\n` +
            `Type: ${OTHER_INCOME_TYPES.find(
                (type) => type.value === transaction.transaction_type
            )?.label || transaction.transaction_type}\n` +
            `Description: ${transaction.description}\n` +
            `Amount: {'₱'} ${money(transaction.amount)}`
        );

        if (!confirmed) return;

        try {
            setDeletingOtherIncomeId(transaction.id);

            const params = new URLSearchParams({
                id: String(transaction.id),
                branch_id: String(branchId),
            });

            const response = await fetchWrapper.delete(
                `${getApiBaseUrl()}transactions/dcs/other-income?${params.toString()}`
            );

            if (response?.error || response?.success !== true) {
                throw new Error(
                    response?.message ||
                    "Failed to delete Other Income Transaction."
                );
            }

            if (viewingOtherIncome?.id === transaction.id) {
                setViewingOtherIncome(null);
            }

            await loadOtherIncomeTransactions();

            if (typeof onOtherIncomeChanged === "function") {
                onOtherIncomeChanged();
            }

            alert("Other Income Transaction deleted successfully.");

        } catch (error) {
            console.error("Delete Other Income error:", error);

            alert(
                error?.response?.data?.message ||
                error?.message ||
                "Failed to delete Other Income Transaction."
            );

        } finally {
            setDeletingOtherIncomeId(null);
        }
    };

    const handleSaveTransaction = async () => {
        if (!transactionForm.paidTo.trim()) {
            alert('Please enter Paid to.');
            return;
        }

        if (!transactionForm.date) {
            alert('Please select the date.');
            return;
        }

        if (!transactionForm.voucherNo.trim()) {
            alert('Please enter the voucher number.');
            return;
        }

        // Cashier in Charge and Received By must be different people
        const cashierName = transactionForm.cashierInCharge
            .trim()
            .toLowerCase();

        const receivedByName = transactionForm.receivedBy
            .trim()
            .toLowerCase();

        if (
            cashierName &&
            receivedByName &&
            cashierName === receivedByName
        ) {
            alert(
                'Cashier in Charge and Received By cannot be the same person.'
            );
            return;
        }

        const validItems = transactionForm.items.filter(
            (item) =>
                item.category &&
                item.code &&
                item.accountTitle &&
                Number(item.amount || 0) > 0
        );

        if (!validItems.length) {
            alert(
                'Please add at least one transaction item with an amount.'
            );
            return;
        }

        const calculatedTotal = validItems.reduce(
            (sum, item) => sum + Number(item.amount || 0),
            0
        );

        if (!branchId) {
            alert('Please select a branch first.');
            return;
        }

        const payload = {
            branch_id: branchId,

            paid_to: transactionForm.paidTo.trim(),
            address: transactionForm.address.trim(),
            transaction_date: transactionForm.date,
            voucher_no: transactionForm.voucherNo.trim(),

            total_amount: calculatedTotal,
            total_amount_words:
                transactionForm.totalAmountWords.trim(),

            cashier_in_charge:
                transactionForm.cashierInCharge.trim(),

            supervisor:
                transactionForm.supervisor.trim(),

            received_by:
                transactionForm.receivedBy.trim(),

            items: validItems.map((item) => ({
                category: item.category,
                code: item.code,
                account_title: item.accountTitle,
                description: item.description || '',
                amount: Number(item.amount || 0),
            })),
        };

        try {
            setSavingTransaction(true);

            let response;

            // ==========================================
            // UPDATE EXISTING TRANSACTION
            // ==========================================
            if (editingTransactionId) {
                const existingTransaction = transactions.find(
                    (item) => item.id === editingTransactionId
                );

                if (!existingTransaction) {
                    alert('Transaction not found.');
                    return;
                }

                if (!canEditTransaction(existingTransaction)) {
                    alert(
                        'You do not have permission to edit this transaction.'
                    );
                    return;
                }

                response = await fetchWrapper.post(
                    `${getApiBaseUrl()}transactions/dcs/update`,
                    {
                        id: editingTransactionId,
                        ...payload,

                        // Preserve original date during edit.
                        transaction_date:
                            existingTransaction.date,
                    }
                );
            }

            // ==========================================
            // CREATE NEW TRANSACTION
            // ==========================================
            else {
                response = await fetchWrapper.post(
                    `${getApiBaseUrl()}transactions/dcs/create`,
                    payload
                );
            }

            if (response?.error) {
                alert(
                    response?.message ||
                        'Failed to save transaction.'
                );
                return;
            }

            await loadTransactions();

            setSelectedTransaction(null);
            setEditingTransactionId(null);
            setShowCreateModal(false);
            resetTransactionForm();

            alert(
                editingTransactionId
                    ? 'Transaction updated successfully.'
                    : 'Transaction created successfully.'
            );
        } catch (error) {
            console.error('Save transaction error:', error);

            alert(
                error?.response?.data?.message ||
                error?.message ||
                'Failed to save transaction.'
            );
        } finally {
            setSavingTransaction(false);
        }
    };

    const handleView = (transaction) => {
        setSelectedTransaction(transaction);
        setShowViewModal(true);
    };

    const handleEdit = (transaction) => {
        if (!canEditTransaction(transaction)) {
            alert(
                'You do not have permission to edit this transaction.'
            );
            return;
        }

        setEditingTransactionId(transaction.id);

        setTransactionForm({
            paidTo: transaction.paidTo || '',
            address: transaction.address || '',
            date: transaction.date || '',
            voucherNo: transaction.voucherNo || '',
            totalAmountWords: transaction.totalAmountWords || '',
            cashierInCharge: transaction.cashierInCharge || '',
            supervisor: transaction.supervisor || '',
            receivedBy: transaction.receivedBy || '',
            items: transaction.items.map((item) => ({
                ...item,
            })),
        });

        setShowViewModal(false);
        setShowCreateModal(true);
    };

    const handleDelete = async (transaction) => {
        if (!canDeleteTransaction(transaction)) {
            alert(
                'You do not have permission to delete this transaction.'
            );
            return;
        }

        if (deletingTransactionId !== null) {
            return;
        }

        if (!transaction?.id || !transaction?.branchId) {
            alert('Invalid transaction or branch.');
            return;
        }

        const confirmed = window.confirm(
            `Are you sure you want to permanently delete Voucher ${transaction.voucherNo}?`
        );

        if (!confirmed) {
            return;
        }

        try {
            setDeletingTransactionId(transaction.id);

            const response = await fetchWrapper.post(
                `${getApiBaseUrl()}transactions/dcs/delete`,
                {
                    id: transaction.id,
                    branch_id: transaction.branchId,
                }
            );

            if (response?.error || response?.success !== true) {
                alert(
                    response?.message ||
                    'Failed to delete transaction.'
                );
                return;
            }

            if (selectedTransaction?.id === transaction.id) {
                setSelectedTransaction(null);
                setShowViewModal(false);
            }

            await loadTransactions();

            alert('Transaction deleted successfully.');

        } catch (error) {
            console.error('Delete transaction error:', error);

            alert(
                error?.response?.data?.message ||
                error?.message ||
                'Failed to delete transaction.'
            );
        } finally {
            setDeletingTransactionId(null);
        }
    };

    const handlePrint = (transaction) => {
        if (!transaction) return;

        const rows = transaction.items
            .map(
                (item) => `
                    <tr>
                        <td>${String(item.code || '').split(' - ')[0].trim()}</td>
                        <td>${item.accountTitle || ''}</td>
                        <td>${item.description || ''}</td>
                        <td class="amount">{'₱'} ${money(item.amount)}</td>
                    </tr>
                `
            )
            .join('');
        const blankRowsCount = Math.max(0, 6 - transaction.items.length);

        const blankRows = Array.from({ length: blankRowsCount })
            .map(
                () => `
                    <tr>
                        <td>&nbsp;</td>
                        <td></td>
                        <td></td>
                        <td></td>
                    </tr>
                `
            )
            .join('');

        const printWindow = window.open('', '_blank', 'width=1100,height=800');

        if (!printWindow) {
            alert('Please allow pop-ups to print the voucher.');
            return;
        }

        printWindow.document.write(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>Petty Cash Voucher - ${
                    transaction.voucherNo || ''
                }</title>

                <style>
                    * {
                        box-sizing: border-box;
                    }

                    html,
                    body {
                        margin: 0;
                        padding: 0;
                        font-family: Arial, Helvetica, sans-serif;
                        color: #000;
                        background: #fff;
                    }

                    body {
                        padding: 15mm;
                    }

                    .voucher {
                        width: 100%;
                        max-width: 180mm;
                        margin: 0 auto;
                    }

                    .company {
                        text-align: center;
                        margin-bottom: 22px;
                    }

                    .company-name {
                        font-size: 27px;
                        font-weight: 800;
                    }

                    .voucher-title {
                        margin-top: 2px;
                        font-size: 25px;
                        font-weight: 900;
                        letter-spacing: 1px;
                    }

                    .info-grid {
                        display: grid;
                        grid-template-columns: 1fr 260px;
                        gap: 18px;
                        margin-bottom: 10px;
                    }

                    .info-row {
                        display: flex;
                        align-items: flex-end;
                        gap: 8px;
                        margin-bottom: 8px;
                        font-size: 15px;
                    }

                    .info-label {
                        font-weight: 700;
                        white-space: nowrap;
                    }

                    .info-value {
                        flex: 1;
                        min-height: 23px;
                        padding: 0 5px 3px;
                        border-bottom: 1px solid #000;
                    }

                    table {
                        width: 100%;
                        border-collapse: collapse;
                        margin-top: 10px;
                    }

                    th,
                    td {
                        border: 1px solid #000;
                        padding: 9px 8px;
                        font-size: 13px;
                    }

                    th {
                        text-align: center;
                        font-size: 14px;
                    }

                    td {
                        height: 44px;
                    }

                    .code {
                        width: 10%;
                    }

                    .account {
                        width: 28%;
                    }

                    .description {
                        width: 42%;
                    }

                    .amount-column {
                        width: 20%;
                    }

                    .amount {
                        text-align: right;
                        white-space: nowrap;
                    }

                    .total-row td {
                        font-weight: 900;
                        font-size: 15px;
                    }

                    .total-label {
                        text-align: right;
                    }

                    .words-section {
                        display: grid;
                        grid-template-columns: 1fr 250px;
                        gap: 18px;
                        margin-top: 18px;
                    }

                    .words {
                        font-size: 14px;
                        line-height: 1.7;
                    }

                    .words-value {
                        display: inline-block;
                        width: calc(100% - 150px);
                        min-height: 25px;
                        border-bottom: 1px dotted #000;
                        font-weight: 700;
                    }

                    .received {
                        font-size: 14px;
                    }

                    .signature-line {
                        margin-top: 35px;
                        border-bottom: 1px solid #000;
                        min-height: 22px;
                        text-align: center;
                        font-weight: 700;
                    }

                    .signature-caption {
                        margin-top: 6px;
                        text-align: center;
                        font-size: 12px;
                    }

                    .signatures {
                        display: grid;
                        grid-template-columns: 1fr 1fr;
                        gap: 70px;
                        margin-top: 30px;
                    }

                    .signature-box {
                        font-size: 14px;
                    }

                    .signature-title {
                        font-weight: 700;
                    }

                    .signature-name {
                        height: 45px;
                        display: flex;
                        align-items: flex-end;
                        justify-content: center;
                        padding-bottom: 4px;
                        border-bottom: 1px solid #000;
                        font-weight: 700;
                    }

                    .signature-role {
                        margin-top: 6px;
                        font-weight: 700;
                        font-style: italic;
                    }

                    @page {
                        size: A4 portrait;
                        margin: 20mm;
                    }

                    @media print {

                        html,
                        body {
                            width: 100%;
                            margin: 0 !important;
                            padding: 0 !important;
                        }

                        .voucher {
                            width: 100%;
                            max-width: 100%;
                            margin: 0 auto;
                            padding: 0 5mm;
                            box-sizing: border-box;
                            break-inside: avoid;
                        }

                        .voucher-header {
                            display: flex;
                            align-items: center;
                            justify-content: center;
                            gap: 10px;
                            margin-bottom: 20px;
                        }

                        .voucher-logo {
                            width: 45px;
                            height: 45px;
                            object-fit: contain;
                        }

                        .voucher-heading {
                            text-align: center;
                        }

                        .company-name {
                            font-size: 16px;
                            font-weight: 800;
                            line-height: 1.4;
                        }

                        .voucher-title {
                            margin-top: 5px;
                            font-size: 15px;
                            font-weight: 900;
                            line-height: 1.4;
                            letter-spacing: 0.5px;
                        }

                        .info-grid {
                            grid-template-columns: 1fr 180px;
                            gap: 12px;
                        }

                        .words-section {
                            grid-template-columns: 1fr 170px;
                            gap: 12px;
                        }

                        .signatures {
                            gap: 20px;
                        }

                        table {
                            width: 100%;
                            max-width: 100%;
                            table-layout: fixed;
                            border-collapse: collapse;
                        }

                        th,
                        td {
                            padding: 6px 5px;
                            font-size: 11px;
                            overflow-wrap: anywhere;
                        }

                        .info-row,
                        .words,
                        .received,
                        .signature-box {
                            font-size: 12px;
                        }
                    }

                    .voucher-header {
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        gap: 12px;
                        margin-bottom: 18px;
                    }

                    .voucher-logo {
                        width: 52px;
                        height: 52px;
                        object-fit: contain;
                        flex-shrink: 0;
                    }

                    .voucher-heading {
                        text-align: center;
                    }

                    .company-name {
                        font-size: 18px;
                        font-weight: 800;
                        line-height: 1.2;
                    }

                    .voucher-title {
                        margin-top: 3px;
                        font-size: 17px;
                        font-weight: 900;
                        letter-spacing: 0.5px;
                    }
                </style>
            </head>

            <body>
                <div class="voucher">
                    <div class="voucher-header">
                        <img
                            src="${logoUrl}"
                            class="voucher-logo"
                            alt="AmberCash Logo"
                        />

                        <div class="voucher-heading">
                            <div class="company-name">
                                AmberCash PH Micro Lending Corp.
                            </div>

                            <div class="voucher-title">
                                PETTY CASH VOUCHER
                            </div>
                        </div>
                    </div>

                    <div class="info-grid">
                        <div>
                            <div class="info-row">
                                <span class="info-label">Paid to:</span>
                                <span class="info-value">
                                    ${transaction.paidTo || ''}
                                </span>
                            </div>

                            <div class="info-row">
                                <span class="info-label">Address:</span>
                                <span class="info-value">
                                    ${transaction.address || ''}
                                </span>
                            </div>
                        </div>

                        <div>
                            <div class="info-row">
                                <span class="info-label">Date:</span>
                                <span class="info-value">
                                    ${transaction.date || ''}
                                </span>
                            </div>

                            <div class="info-row">
                                <span class="info-label">Voucher #:</span>
                                <span class="info-value">
                                    ${transaction.voucherNo || ''}
                                </span>
                            </div>
                        </div>

                    </div>

                    <table>
                        <thead>
                            <tr>
                                <th class="code">Code</th>
                                <th class="account">Account Title</th>
                                <th class="description">DESCRIPTION</th>
                                <th class="amount-column">AMOUNT</th>
                            </tr>
                        </thead>

                        <tbody>
                            ${rows}
                            ${blankRows}

                            <tr class="total-row">
                                <td colspan="3" class="total-label">
                                    TOTAL
                                </td>

                                <td class="amount">
                                    {'₱'} ${money(transaction.totalAmount)}
                                </td>
                            </tr>
                        </tbody>
                    </table>

                    <div class="words-section">

                        <div class="words">
                            <strong>Total Peso (in word):</strong>

                            <span class="words-value">
                                ${transaction.totalAmountWords || ''}
                            </span>

                            <div class="signatures">

                                <div class="signature-box">
                                    <div class="signature-title">
                                        Prepared By:
                                    </div>

                                    <div class="signature-name">
                                        ${transaction.cashierInCharge || ''}
                                    </div>

                                    <div class="signature-role">
                                        Cashier-in-charge
                                    </div>
                                </div>

                                <div class="signature-box">
                                    <div class="signature-title">
                                        Approved By:
                                    </div>

                                    <div class="signature-name">
                                        ${transaction.supervisor || ''}
                                    </div>

                                    <div class="signature-role">
                                        Branch Manager / Present Supervisor
                                    </div>
                                </div>

                            </div>
                        </div>

                        <div class="received">
                            <strong>Received by</strong>

                            <div class="signature-line">
                                ${transaction.receivedBy || ''}
                            </div>

                            <div class="signature-caption">
                                (Signature over printed name)
                            </div>
                        </div>

                    </div>

                </div>

                <script>
                    window.onload = function () {
                        setTimeout(function () {
                            window.print();
                        }, 300);
                    };
                </script>
            </body>
            </html>
        `);

        printWindow.document.close();
    };

    const logoUrl = `${window.location.origin}/images/logo.png`;

    return (
        <>
            {/* =========================================================
                TRANSACTION PANEL
            ========================================================== */}
            <div className="bg-white border border-gray-200 rounded-lg shadow-sm">

                <div className="px-5 py-4 border-b border-gray-200">
                    <div className="flex items-center justify-between gap-4 flex-wrap">

                        <div className="flex items-center space-x-2">
                            <Receipt className="w-5 h-5 text-teal-600" />

                            <div>
                                <h2 className="text-base font-bold text-gray-800">
                                    Transactions
                                </h2>

                                <p className="text-xs text-gray-500 mt-0.5">
                                    Daily transaction details
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2">
                            {(isAdmin || isBranchManager) && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setTransactionModalCategory('other_income');
                                        setEditingOtherIncomeId(null);
                                        setOtherIncomeDate(selectedDate || "");
                                        setTypeForm({ ...EMPTY_OTHER_INCOME_FORM });
                                        setShowTypeModal(true);
                                    }}
                                    className="
                                        inline-flex items-center gap-2
                                        px-4 py-2
                                        border border-teal-600
                                        text-teal-700
                                        hover:bg-teal-50
                                        text-sm font-semibold
                                        rounded-md
                                        transition-colors
                                    "
                                >
                                    <Plus className="w-4 h-4" />
                                    Other Transaction
                                </button>
                            )}

                            {/* OTHER RECEIPTS TRANSACTION BUTTON */}
                            {canManageTransaction && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setTransactionModalCategory('other_receipts');
                                        setEditingOtherIncomeId(null);
                                        setOtherIncomeDate(selectedDate || '');
                                        setTypeForm({ ...EMPTY_OTHER_INCOME_FORM });
                                        setShowTypeModal(true);
                                    }}
                                    className="
                                        inline-flex items-center gap-2
                                        px-4 py-2
                                        border border-blue-600
                                        text-blue-700
                                        hover:bg-blue-50
                                        text-sm font-semibold
                                        rounded-md
                                        transition-colors
                                    "
                                >
                                    <Plus className="w-4 h-4" />
                                    Other Receipts Transaction
                                </button>
                            )}

                            <button
                                type="button"
                                onClick={openCreateModal}
                                className="
                                    inline-flex items-center gap-2
                                    px-4 py-2
                                    bg-teal-600
                                    hover:bg-teal-700
                                    text-white
                                    text-sm font-semibold
                                    rounded-md
                                    transition-colors
                                "
                            >
                                <Plus className="w-4 h-4" />
                                Create Transaction
                            </button>
                        </div>
                    </div>
                </div>

                {/* TRANSACTION LIST */}
                <div className="p-5">

                    {loadingTransactions ? (
                        <div className="py-16 text-center">
                            <p className="text-sm font-medium text-gray-500">
                                Loading transactions...
                            </p>
                        </div>
                    ) : transactions.length === 0 ? (
                        <div
                            className="
                                border border-dashed border-gray-300
                                rounded-lg
                                py-16
                                text-center
                            "
                        >
                            <Receipt
                                className="
                                    w-10 h-10
                                    text-gray-300
                                    mx-auto mb-3
                                "
                            />

                            <p className="text-sm font-medium text-gray-600">
                                No Transactions
                            </p>

                            <p className="text-xs text-gray-400 mt-1">
                                Created transactions will appear here.
                            </p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto border border-gray-200 rounded-lg">

                            <table className="w-full min-w-[950px] text-sm">

                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Voucher No.
                                        </th>

                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Account Title
                                        </th>

                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Date
                                        </th>

                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Paid To
                                        </th>

                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Address
                                        </th>

                                        <th className="px-4 py-3 text-center text-xs font-bold text-gray-600">
                                            Items
                                        </th>

                                        <th className="px-4 py-3 text-right text-xs font-bold text-gray-600">
                                            Total Amount
                                        </th>

                                        <th className="px-4 py-3 text-center text-xs font-bold text-gray-600">
                                            Action
                                        </th>
                                    </tr>
                                </thead>

                                <tbody className="divide-y divide-gray-200">

                                    {transactions.map((transaction) => (
                                        <tr
                                            key={transaction.id}
                                            className="hover:bg-gray-50"
                                        >
                                            <td className="px-4 py-3 font-semibold text-gray-800">
                                                {transaction.voucherNo}
                                            </td>

                                            <td className="px-4 py-3 text-gray-700">
                                                {transaction.items
                                                    .map((item) => item.accountTitle)
                                                    .filter(Boolean)
                                                    .join(', ') || '-'}
                                            </td>

                                            <td className="px-4 py-3 text-gray-600">
                                                {transaction.date}
                                            </td>

                                            <td className="px-4 py-3 text-gray-700">
                                                {transaction.paidTo}
                                            </td>

                                            <td className="px-4 py-3 text-gray-600">
                                                {transaction.address || '-'}
                                            </td>

                                            <td className="px-4 py-3 text-center">
                                                {transaction.items.length}
                                            </td>

                                            <td className="px-4 py-3 text-right font-bold text-gray-800">
                                                {'₱'} {money(transaction.totalAmount)}
                                            </td>

                                            <td className="px-4 py-3">
                                                <div className="flex justify-center gap-2">

                                                    {/* VIEW */}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleView(transaction)}
                                                        className="
                                                            inline-flex
                                                            items-center
                                                            gap-1
                                                            px-3 py-1.5
                                                            border
                                                            border-gray-300
                                                            rounded-md
                                                            text-xs
                                                            font-semibold
                                                            text-gray-700
                                                            hover:bg-gray-50
                                                        "
                                                    >
                                                        <Eye className="w-3.5 h-3.5" />
                                                        View
                                                    </button>

                                                    {/* EDIT TRANSACTION */}
                                                        {canEditTransaction(transaction) && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleEdit(transaction)}
                                                                className="
                                                                    inline-flex
                                                                    items-center
                                                                    gap-1
                                                                    px-3 py-1.5
                                                                    bg-amber-500
                                                                    text-white
                                                                    rounded-md
                                                                    text-xs
                                                                    font-semibold
                                                                    hover:bg-amber-600
                                                                    transition-colors
                                                                "
                                                            >
                                                                <Pencil className="w-3.5 h-3.5" />
                                                                Edit
                                                            </button>
                                                        )}

                                                    {/* PRINT */}
                                                    <button
                                                        type="button"
                                                        onClick={() => handlePrint(transaction)}
                                                        className="
                                                            inline-flex
                                                            items-center
                                                            gap-1
                                                            px-3 py-1.5
                                                            bg-teal-600
                                                            text-white
                                                            rounded-md
                                                            text-xs
                                                            font-semibold
                                                            hover:bg-teal-700
                                                        "
                                                    >
                                                        <Printer className="w-3.5 h-3.5" />
                                                        Print
                                                    </button>

                                                    {/* DELETE TRANSACTION */}
                                                    {canDeleteTransaction(transaction) && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDelete(transaction)}
                                                            disabled={deletingTransactionId !== null}
                                                                className="
                                                                    inline-flex
                                                                    items-center
                                                                    gap-1
                                                                    px-3 py-1.5
                                                                    bg-red-600
                                                                    text-white
                                                                    rounded-md
                                                                    text-xs
                                                                    font-semibold
                                                                    hover:bg-red-700
                                                                    transition-colors
                                                                "
                                                            >
                                                                <Trash2 className="w-3.5 h-3.5" />

                                                                {deletingTransactionId === transaction.id
                                                                    ? 'Deleting...'
                                                                    : 'Delete'}
                                                            </button>
                                                        )}

                                                </div>

                                            </td>
                                        </tr>
                                    ))}

                                </tbody>

                                <tfoot className="bg-teal-50 border-t-2 border-teal-200">
                                    <tr>
                                        <td
                                            colSpan={2}
                                            className="px-4 py-3 text-right font-bold text-teal-800"
                                        >
                                            TOTAL TRANSACTIONS
                                        </td>

                                        <td
                                            colSpan={5}
                                            className="px-4 py-3 text-right font-bold text-teal-800 whitespace-nowrap"
                                        >
                                            {'₱'} {money(totalTransactionsAmount)}
                                        </td>

                                        <td></td>
                                    </tr>
                                </tfoot>

                            </table>

                        </div>
                    )}

                </div>
            </div>

            {/* =========================================================
                OTHER INCOME TRANSACTIONS LIST
            ========================================================== */}
            <div className="bg-white border border-gray-200 rounded-lg shadow-sm mt-5">

                <div className="px-5 py-4 border-b border-gray-200">
                    <h2 className="text-base font-bold text-gray-800">
                        Other Transactions
                    </h2>

                    <p className="text-xs text-gray-500 mt-1">
                        Other income transactions for the selected DCS date
                    </p>
                </div>

                <div className="p-5">

                    {loadingOtherIncome ? (
                        <div className="text-center py-8 text-sm text-gray-500">
                            Loading Other Income Transactions...
                        </div>
                    ) : otherIncomeTransactions.length === 0 ? (
                        <div className="border border-dashed border-gray-300 rounded-lg py-10 text-center">
                            <p className="text-sm text-gray-500">
                                No Other Income Transactions for this date.
                            </p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto border border-gray-200 rounded-lg">

                            <table className="w-full min-w-[800px] text-sm">

                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Transaction Date
                                        </th>

                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Transaction Type
                                        </th>

                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Description
                                        </th>

                                        <th className="px-4 py-3 text-right text-xs font-bold text-gray-600">
                                            Amount
                                        </th>

                                        <th className="px-4 py-3 text-center text-xs font-bold text-gray-600">
                                            Actions
                                        </th>
                                    </tr>
                                </thead>

                                <tbody className="divide-y divide-gray-200">

                                    {otherIncomeTransactions.map((transaction) => (
                                        <tr
                                            key={transaction.id}
                                            className="hover:bg-gray-50"
                                        >
                                            <td className="px-4 py-3 text-gray-700">
                                                {transaction.transaction_date}
                                            </td>

                                            <td className="px-4 py-3 font-semibold text-gray-800">
                                                {OTHER_INCOME_TYPES.find(
                                                    (type) =>
                                                        type.value === transaction.transaction_type
                                                )?.label || transaction.transaction_type}
                                            </td>

                                            <td className="px-4 py-3 text-gray-700">
                                                {transaction.description}
                                            </td>

                                            <td className="px-4 py-3 text-right font-bold text-gray-800">
                                                {'₱'} {money(transaction.amount)}
                                            </td>

                                            <td className="px-4 py-3">
                                                <div className="flex justify-center gap-2">

                                                    {/* VIEW */}
                                                    <button
                                                        type="button"
                                                        onClick={() => setViewingOtherIncome(transaction)}
                                                        className="inline-flex items-center gap-1 px-3 py-1.5 border border-gray-300 rounded-md text-xs font-semibold text-gray-700 hover:bg-gray-50"
                                                    >
                                                        <Eye className="w-3.5 h-3.5" />
                                                        View
                                                    </button>

                                                    {/* EDIT */}
                                                    {(isAdmin || isBranchManager) && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setTransactionModalCategory('other_income');
                                                                setEditingOtherIncomeId(transaction.id);

                                                                setOtherIncomeDate(
                                                                    transaction.transaction_date
                                                                );

                                                                setTypeForm({
                                                                    transactionType:
                                                                        transaction.transaction_type,
                                                                    description:
                                                                        transaction.description,
                                                                    amount:
                                                                        String(transaction.amount),
                                                                });

                                                                setShowTypeModal(true);
                                                            }}
                                                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-amber-500 text-white rounded-md text-xs font-semibold hover:bg-amber-600"
                                                        >
                                                            <Pencil className="w-3.5 h-3.5" />
                                                            Edit
                                                        </button>
                                                    )}

                                                    {/* DELETE */}
                                                    {(isAdmin || isBranchManager) && (
                                                        <button
                                                            type="button"
                                                            disabled={deletingOtherIncomeId !== null}
                                                            onClick={() => handleDeleteOtherIncome(transaction)}
                                                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-red-600 text-white rounded-md text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                            {deletingOtherIncomeId === transaction.id
                                                                ? "Deleting..."
                                                                : "Delete"}
                                                        </button>
                                                    )}

                                                </div>
                                            </td>
                                        </tr>
                                    ))}

                                </tbody>

                                <tfoot className="bg-teal-50 border-t-2 border-teal-200">
                                    <tr>
                                        <td
                                            colSpan={1}
                                            className="px-4 py-3 text-right font-bold text-teal-800"
                                        >
                                            TOTAL OTHER TRANSACTIONS
                                        </td>

                                        <td
                                            colSpan={3}
                                            className="px-4 py-3 text-right font-bold text-teal-800 whitespace-nowrap"
                                        >
                                            {'₱'} {money(totalOtherTransactionsAmount)}
                                        </td>

                                        <td></td>
                                    </tr>
                                </tfoot>

                            </table>

                        </div>
                    )}

                </div>
            </div>

            {/* =========================================================
                OTHER RECEIPTS TRANSACTIONS LIST
            ========================================================== */}
            <div className="bg-white border border-gray-200 rounded-lg shadow-sm mt-5">

                <div className="px-5 py-4 border-b border-gray-200">
                    <h2 className="text-base font-bold text-gray-800">
                        Other Receipts Transactions
                    </h2>

                    <p className="text-xs text-gray-500 mt-1">
                        Other receipts transactions for the selected DCS date
                    </p>
                </div>

                <div className="p-5">

                    {loadingOtherReceipts ? (
                        <div className="text-center py-8 text-sm text-gray-500">
                            Loading Other Receipts Transactions...
                        </div>

                    ) : otherReceiptsTransactions.length === 0 ? (
                        <div className="border border-dashed border-gray-300 rounded-lg py-10 text-center">
                            <p className="text-sm text-gray-500">
                                No Other Receipts Transactions for this date.
                            </p>
                            <div className="mt-4 mx-4 px-4 py-3 bg-teal-50 border border-teal-200 rounded-md flex items-center justify-between">
                                <span className="text-sm font-bold text-teal-800">
                                    TOTAL OTHER RECEIPTS TRANSACTIONS
                                </span>

                                <span className="text-sm font-bold text-teal-800">
                                    {'₱'} {money(totalOtherReceiptsAmount)}
                                </span>
                            </div>
                        </div>

                    ) : (
                        <div className="overflow-x-auto border border-gray-200 rounded-lg">

                            <table className="w-full min-w-[800px] text-sm">

                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Transaction Date
                                        </th>

                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Transaction Type
                                        </th>

                                        <th className="px-4 py-3 text-left text-xs font-bold text-gray-600">
                                            Description
                                        </th>

                                        <th className="px-4 py-3 text-right text-xs font-bold text-gray-600">
                                            Amount
                                        </th>

                                        <th className="px-4 py-3 text-center text-xs font-bold text-gray-600">
                                            Actions
                                        </th>
                                    </tr>
                                </thead>

                                <tbody className="divide-y divide-gray-200">

                                    {otherReceiptsTransactions.map((transaction) => (
                                        <tr
                                            key={transaction.id}
                                            className="hover:bg-gray-50"
                                        >

                                            <td className="px-4 py-3 text-gray-700">
                                                {transaction.transaction_date}
                                            </td>

                                            <td className="px-4 py-3 font-semibold text-gray-800">
                                                {OTHER_RECEIPTS_TYPES.find(
                                                    (type) =>
                                                        type.value === transaction.transaction_type
                                                )?.label || transaction.transaction_type}
                                            </td>

                                            <td className="px-4 py-3 text-gray-700">
                                                {transaction.description}
                                            </td>

                                            <td className="px-4 py-3 text-right font-bold text-gray-800">
                                                {'₱'} {money(transaction.amount)}
                                            </td>

                                            <td className="px-4 py-3">
                                                <div className="flex justify-center gap-2">

                                                    {/* VIEW */}
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setViewingOtherReceipts(transaction)
                                                        }
                                                        className="inline-flex items-center gap-1 px-3 py-1.5 border border-gray-300 rounded-md text-xs font-semibold text-gray-700 hover:bg-gray-50"
                                                    >
                                                        <Eye className="w-3.5 h-3.5" />
                                                        View
                                                    </button>

                                                    {/* EDIT */}
                                                    {canManageTransaction && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setTransactionModalCategory('other_receipts');

                                                                setEditingOtherIncomeId(transaction.id);

                                                                setOtherIncomeDate(
                                                                    transaction.transaction_date
                                                                );

                                                                setTypeForm({
                                                                    transactionType:
                                                                        transaction.transaction_type,
                                                                    description:
                                                                        transaction.description,
                                                                    amount:
                                                                        String(transaction.amount),
                                                                });

                                                                setShowTypeModal(true);
                                                            }}
                                                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-amber-500 text-white rounded-md text-xs font-semibold hover:bg-amber-600"
                                                        >
                                                            <Pencil className="w-3.5 h-3.5" />
                                                            Edit
                                                        </button>
                                                    )}

                                                    {/* DELETE */}
                                                    {canManageTransaction && (
                                                        <button
                                                            type="button"
                                                            disabled={deletingOtherReceiptsId !== null}
                                                            onClick={() =>
                                                                handleDeleteOtherReceipts(transaction)
                                                            }
                                                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-red-600 text-white rounded-md text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />

                                                            {deletingOtherReceiptsId === transaction.id
                                                                ? "Deleting..."
                                                                : "Delete"}
                                                        </button>
                                                    )}

                                                </div>
                                            </td>
                                        </tr>
                                    ))}

                                </tbody>

                                <tfoot className="bg-teal-50 border-t-2 border-teal-200">
                                    <tr>
                                        <td
                                            colSpan={1}
                                            className="px-4 py-3 text-right font-bold text-teal-800"
                                        >
                                            TOTAL OTHER RECEIPTS TRANSACTIONS
                                        </td>

                                        <td
                                            colSpan={3}
                                            className="px-4 py-3 text-right font-bold text-teal-800 whitespace-nowrap"
                                        >
                                            {'₱'} {money(totalOtherReceiptsAmount)}
                                        </td>

                                        <td></td>
                                    </tr>
                                </tfoot>

                            </table>

                        </div>
                    )}

                </div>
            </div>

            {/* =========================================================
                CREATE TRANSACTION MODAL
            ========================================================== */}
            {showCreateModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center">

                    <div
                        className="absolute inset-0 bg-black/40"
                        onClick={() => setShowCreateModal(false)}
                    />

                    <div
                        className="
                            relative
                            bg-white
                            rounded-lg
                            shadow-xl
                            w-full
                            max-w-5xl
                            mx-4
                            max-h-[92vh]
                            flex
                            flex-col
                        "
                    >

                        {/* HEADER */}
                        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">

                            <div>
                                <h2 className="text-lg font-bold text-gray-800">
                                    {editingTransactionId
                                        ? 'Edit Transaction'
                                        : 'Create Transaction'}
                                </h2>

                                <p className="text-xs text-gray-500 mt-0.5">
                                    {editingTransactionId
                                        ? 'Fix or update Petty Cash Voucher'
                                        : 'Create Petty Cash Voucher'}
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowCreateModal(false)}
                                className="
                                    p-2
                                    text-gray-400
                                    hover:text-gray-700
                                    hover:bg-gray-100
                                    rounded-md
                                "
                            >
                                <X className="w-5 h-5" />
                            </button>

                        </div>

                        {/* BODY */}
                        <div className="p-5 overflow-y-auto">

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                        Paid to
                                    </label>

                                    <input
                                        type="text"
                                        value={transactionForm.paidTo}
                                        onChange={(e) =>
                                            updateMainField(
                                                'paidTo',
                                                e.target.value
                                            )
                                        }
                                        placeholder="Enter payee name"
                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                        Address
                                    </label>

                                    <input
                                        type="text"
                                        value={transactionForm.address}
                                        onChange={(e) =>
                                            updateMainField(
                                                'address',
                                                e.target.value
                                            )
                                        }
                                        placeholder="Enter address"
                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                        Date
                                    </label>

                                    <input
                                        type="date"
                                        value={transactionForm.date}
                                        disabled={Boolean(editingTransactionId)}
                                        onChange={(e) =>
                                            updateMainField(
                                                'date',
                                                e.target.value
                                            )
                                        }
                                        className={`
                                            w-full border border-gray-300 rounded-md
                                            px-3 py-2 text-sm
                                            focus:outline-none focus:ring-2 focus:ring-teal-500
                                            ${
                                                editingTransactionId
                                                    ? 'bg-gray-100 text-gray-500 cursor-not-allowed'
                                                    : 'bg-white'
                                            }
                                        `}
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                        Voucher No.
                                    </label>

                                    <input
                                        type="text"
                                        value={transactionForm.voucherNo}
                                        onChange={(e) =>
                                            updateMainField(
                                                'voucherNo',
                                                e.target.value
                                            )
                                        }
                                        placeholder="Enter voucher number"
                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                </div>

                            </div>

                            {/* ITEMS */}
                            <div className="mt-6">

                                <div className="flex items-center justify-between mb-3">

                                    <div>
                                        <h3 className="text-sm font-bold text-gray-800">
                                            Transaction Items
                                        </h3>

                                        <p className="text-xs text-gray-500">
                                            Add the account entries for this voucher.
                                        </p>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={addTransactionItem}
                                        className="
                                            inline-flex
                                            items-center
                                            gap-1.5
                                            px-3 py-2
                                            border
                                            border-teal-600
                                            text-teal-700
                                            rounded-md
                                            text-xs
                                            font-semibold
                                            hover:bg-teal-50
                                        "
                                    >
                                        <Plus className="w-4 h-4" />
                                        Add Item
                                    </button>

                                </div>

                                <div className="space-y-3">

                                    {transactionForm.items.map((item, index) => (
                                        <div
                                            key={index}
                                            className="
                                                border
                                                border-gray-200
                                                rounded-lg
                                                p-4
                                                bg-gray-50/50
                                            "
                                        >

                                            <div className="flex items-center justify-between mb-3">

                                                <span className="text-xs font-bold text-gray-600">
                                                    Item {index + 1}
                                                </span>

                                                {transactionForm.items.length > 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            removeTransactionItem(
                                                                index
                                                            )
                                                        }
                                                        className="
                                                            inline-flex
                                                            items-center
                                                            gap-1
                                                            text-xs
                                                            font-semibold
                                                            text-red-600
                                                            hover:text-red-700
                                                        "
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                        Remove
                                                    </button>
                                                )}

                                            </div>

                                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">

                                                <div className="md:col-span-4">
                                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                        Category
                                                    </label>

                                                    <select
                                                        value={item.category}
                                                        onChange={(e) =>
                                                            selectCategory(index, e.target.value)
                                                        }
                                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                                                    >
                                                        <option value="">
                                                            Select category
                                                        </option>

                                                        <option value="Management Expenses">
                                                            Management Expenses
                                                        </option>

                                                        <option value="Other Payments">
                                                            Other Payments
                                                        </option>

                                                        <option value="Other Receipts">
                                                            Other Receipts
                                                        </option>
                                                    </select>
                                                </div>

                                                <div className="md:col-span-2">
                                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                        Code
                                                    </label>

                                                    <select
                                                        value={item.code}
                                                        disabled={!item.category}
                                                        onChange={(e) =>
                                                            selectCode(index, e.target.value)
                                                        }
                                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:bg-gray-100 disabled:text-gray-400"
                                                    >
                                                        <option value="">
                                                            Select code
                                                        </option>

                                                        {[
                                                            ...new Set(
                                                                transactionTypes
                                                                    .filter(
                                                                        (type) =>
                                                                            type.category === item.category
                                                                    )
                                                                    .map((type) => type.code)
                                                            ),
                                                        ].map((code) => (
                                                            <option key={code} value={code}>
                                                                {code}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>

                                                <div className="md:col-span-3">
                                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                        Account Title
                                                    </label>

                                                    <select
                                                        value={item.accountTitle}
                                                        disabled={!item.category || !item.code}
                                                        onChange={(e) =>
                                                            selectAccountTitle(
                                                                index,
                                                                e.target.value
                                                            )
                                                        }
                                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:bg-gray-100 disabled:text-gray-400"
                                                    >
                                                        <option value="">
                                                            Select account title
                                                        </option>

                                                        {transactionTypes
                                                            .filter(
                                                                (type) =>
                                                                    type.category === item.category &&
                                                                    type.code === item.code
                                                            )
                                                            .map((type) => (
                                                                <option
                                                                    key={type.id}
                                                                    value={type.accountTitle}
                                                                >
                                                                    {type.accountTitle}
                                                                </option>
                                                            ))}
                                                    </select>
                                                </div>

                                                <div className="md:col-span-3">
                                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                        Amount
                                                    </label>

                                                    <input
                                                        type="number"
                                                        min="0"
                                                        step="0.01"
                                                        value={item.amount}
                                                        onChange={(e) =>
                                                            updateItem(
                                                                index,
                                                                'amount',
                                                                e.target.value
                                                            )
                                                        }
                                                        placeholder="0.00"
                                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                                                    />
                                                </div>

                                                <div className="md:col-span-12">
                                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                        Description
                                                    </label>

                                                    <textarea
                                                        rows={2}
                                                        value={item.description}
                                                        onChange={(e) =>
                                                            updateItem(
                                                                index,
                                                                'description',
                                                                e.target.value
                                                            )
                                                        }
                                                        placeholder="Enter description"
                                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                                                    />
                                                </div>

                                            </div>
                                        </div>
                                    ))}

                                </div>

                                <div className="flex justify-end mt-4">
                                    <div className="bg-gray-100 border border-gray-200 rounded-lg px-5 py-3">

                                        <span className="text-xs text-gray-500 font-semibold">
                                            TOTAL AMOUNT
                                        </span>

                                        <div className="text-xl font-bold text-gray-800">
                                            {'₱'} {money(totalAmount)}
                                        </div>

                                    </div>
                                </div>

                            </div>

                            {/* OTHER DETAILS */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">

                                <div className="md:col-span-2">
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                        Total Amount (in word)
                                    </label>

                                    <input
                                        type="text"
                                        value={transactionForm.totalAmountWords}
                                        onChange={(e) =>
                                            updateMainField(
                                                'totalAmountWords',
                                                e.target.value
                                            )
                                        }
                                        placeholder="Example: One Thousand Pesos Only"
                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                        Cashier in Charge
                                    </label>

                                    <input
                                        type="text"
                                        value={transactionForm.cashierInCharge}
                                        onChange={(e) =>
                                            updateMainField(
                                                'cashierInCharge',
                                                e.target.value
                                            )
                                        }
                                        placeholder="Enter cashier name"
                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                        Branch Manager / Present Supervisor
                                    </label>

                                    <input
                                        type="text"
                                        value={transactionForm.supervisor}
                                        onChange={(e) =>
                                            updateMainField(
                                                'supervisor',
                                                e.target.value
                                            )
                                        }
                                        placeholder="Enter manager / supervisor"
                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                </div>

                                <div className="md:col-span-2">
                                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                                        Received by
                                    </label>

                                    <input
                                        type="text"
                                        value={transactionForm.receivedBy}
                                        onChange={(e) =>
                                            updateMainField(
                                                'receivedBy',
                                                e.target.value
                                            )
                                        }
                                        placeholder="Enter receiver name"
                                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                </div>

                            </div>

                        </div>

                        {/* FOOTER */}
                        <div className="flex justify-between items-center gap-3 px-5 py-4 border-t border-gray-200">

                            <div className="text-sm font-bold text-gray-700">
                                Total: {'₱'} {money(totalAmount)}
                            </div>

                            <div className="flex gap-2">

                                <button
                                    type="button"
                                    onClick={() => setShowCreateModal(false)}
                                    className="
                                        px-4 py-2
                                        border border-gray-300
                                        text-gray-700
                                        text-sm font-medium
                                        rounded-md
                                        hover:bg-gray-50
                                    "
                                >
                                    Cancel
                                </button>

                                <button
                                    type="button"
                                    onClick={handleSaveTransaction}
                                    disabled={savingTransaction}
                                    className="
                                        px-4 py-2
                                        bg-teal-600
                                        hover:bg-teal-700
                                        text-white
                                        text-sm font-semibold
                                        rounded-md
                                    "
                                >
                                    {savingTransaction
                                        ? 'Saving...'
                                        : editingTransactionId
                                            ? 'Update Transaction'
                                            : 'Save Transaction'}
                                </button>

                            </div>

                        </div>

                    </div>
                </div>
            )}

            {/* =========================================================
                OTHER INCOME TRANSACTION
            ========================================================== */}
            {showTypeModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center">

                    <div
                        className="absolute inset-0 bg-black/40"
                        onClick={() => setShowTypeModal(false)}
                    />

                    <div className="relative bg-white rounded-lg shadow-xl w-full max-w-md mx-4">

                        {/* HEADER */}
                        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">

                            <div>
                                <h2 className="text-lg font-bold text-gray-800">
                                    {transactionModalCategory === 'other_receipts'
                                        ? 'Other Receipts Transaction'
                                        : 'Other Transaction'}
                                </h2>

                                <p className="text-xs text-gray-500 mt-0.5">
                                    Enter transaction details
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowTypeModal(false)}
                                className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md"
                            >
                                <X className="w-5 h-5" />
                            </button>

                        </div>

                        {/* BODY */}
                        <div className="p-5 space-y-4">

                            {/* TRANSACTION DATE */}
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    Transaction Date
                                </label>

                                <input
                                    type="date"
                                    value={otherIncomeDate}
                                    onChange={(e) => setOtherIncomeDate(e.target.value)}
                                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    required
                                />
                            </div>

                            {/* TRANSACTION TYPE */}
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    Transaction Type
                                </label>

                                <select
                                    value={typeForm.transactionType}
                                    onChange={(e) =>
                                        setTypeForm((prev) => ({
                                            ...prev,
                                            transactionType: e.target.value,
                                        }))
                                    }
                                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                                >
                                    <option value="">
                                        Select transaction type
                                    </option>

                                    {(
                                        transactionModalCategory === 'other_receipts'
                                            ? OTHER_RECEIPTS_TYPES
                                            : OTHER_INCOME_TYPES.filter((type) => type.value !== 'passbook')
                                    ).map((type) => (
                                        <option
                                            key={type.value}
                                            value={type.value}
                                        >
                                            {type.label}
                                        </option>
                                    ))}

                                    {transactionModalCategory === 'other_income' &&
                                        editingOtherIncomeId &&
                                        typeForm.transactionType === 'passbook' && (
                                            <option value="passbook">
                                                Passbook (Unclassified - legacy; choose a category)
                                            </option>
                                        )}
                                </select>
                            </div>

                            {transactionModalCategory === 'other_income' &&
                                BANK_TRANSACTION_TYPES.includes(typeForm.transactionType) && (
                                    <p className="text-xs text-gray-500">
                                        Deposits and withdrawals are assigned separately by save order: the first of each goes to Bank 1, the second to Bank 2, and the third to Bank 3. Maximum three bank transactions total per date.
                                    </p>
                                )}

                            {/* DESCRIPTION */}
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    Description
                                </label>

                                <textarea
                                    rows={3}
                                    value={typeForm.description}
                                    onChange={(e) =>
                                        setTypeForm((prev) => ({
                                            ...prev,
                                            description: e.target.value,
                                        }))
                                    }
                                    placeholder="Enter transaction description"
                                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                />
                            </div>

                            {/* AMOUNT */}
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    Amount
                                </label>

                                <div className="relative">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">
                                        {'₱'}
                                    </span>

                                    <input
                                        type="number"
                                        min="0.01"
                                        step="0.01"
                                        value={typeForm.amount}
                                        onChange={(e) =>
                                            setTypeForm((prev) => ({
                                                ...prev,
                                                amount: e.target.value,
                                            }))
                                        }
                                        placeholder="0.00"
                                        className="w-full border border-gray-300 rounded-md pl-8 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                </div>
                            </div>

                        </div>

                        {/* FOOTER */}
                        <div className="flex justify-end gap-2 px-5 py-4 border-t border-gray-200">

                            <button
                                type="button"
                                onClick={() => setShowTypeModal(false)}
                                className="px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50"
                            >
                                Cancel
                            </button>

                            <button
                                type="button"
                                onClick={handleSaveTransactionType}
                                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold rounded-md transition-colors"
                            >
                                Save Transaction
                            </button>

                        </div>

                    </div>
                </div>
            )}

            {/* =========================================================
                VIEW OTHER INCOME TRANSACTION
            ========================================================== */}
            {viewingOtherIncome && (
                <div className="fixed inset-0 z-50 flex items-center justify-center">

                    <div
                        className="absolute inset-0 bg-black/40"
                        onClick={() => setViewingOtherIncome(null)}
                    />

                    <div className="relative bg-white rounded-lg shadow-xl w-full max-w-md mx-4">

                        <div className="flex items-center justify-between px-5 py-4 border-b">
                            <h2 className="text-lg font-bold text-gray-800">
                                Other Income Transaction Details
                            </h2>

                            <button
                                type="button"
                                onClick={() => setViewingOtherIncome(null)}
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="p-5 space-y-4 text-sm">

                            <div>
                                <p className="text-gray-500">Transaction Date</p>
                                <p className="font-semibold">
                                    {viewingOtherIncome.transaction_date}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">Transaction Type</p>
                                <p className="font-semibold">
                                    {OTHER_INCOME_TYPES.find(
                                        (type) =>
                                            type.value === viewingOtherIncome.transaction_type
                                    )?.label || viewingOtherIncome.transaction_type}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">Description</p>
                                <p className="font-semibold whitespace-pre-wrap">
                                    {viewingOtherIncome.description}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">Amount</p>
                                <p className="text-lg font-bold text-teal-700">
                                    {'₱'} {money(viewingOtherIncome.amount)}
                                </p>
                            </div>

                        </div>

                        <div className="flex justify-end px-5 py-4 border-t">
                            <button
                                type="button"
                                onClick={() => setViewingOtherIncome(null)}
                                className="px-4 py-2 bg-teal-600 text-white rounded-md text-sm font-semibold"
                            >
                                Close
                            </button>
                        </div>

                    </div>
                </div>
            )}

            {/* =========================================================
                VIEW OTHER RECEIPTS TRANSACTION
            ========================================================== */}
            {viewingOtherReceipts && (
                <div className="fixed inset-0 z-50 flex items-center justify-center">

                    <div
                        className="absolute inset-0 bg-black/40"
                        onClick={() => setViewingOtherReceipts(null)}
                    />

                    <div className="relative bg-white rounded-lg shadow-xl w-full max-w-md mx-4">

                        <div className="flex items-center justify-between px-5 py-4 border-b">
                            <h2 className="text-lg font-bold text-gray-800">
                                Other Receipts Transaction Details
                            </h2>

                            <button
                                type="button"
                                onClick={() => setViewingOtherReceipts(null)}
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="p-5 space-y-4 text-sm">

                            <div>
                                <p className="text-gray-500">
                                    Transaction Date
                                </p>

                                <p className="font-semibold">
                                    {viewingOtherReceipts.transaction_date}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">
                                    Transaction Type
                                </p>

                                <p className="font-semibold">
                                    {OTHER_RECEIPTS_TYPES.find(
                                        (type) =>
                                            type.value === viewingOtherReceipts.transaction_type
                                    )?.label || viewingOtherReceipts.transaction_type}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">
                                    Description
                                </p>

                                <p className="font-semibold whitespace-pre-wrap">
                                    {viewingOtherReceipts.description}
                                </p>
                            </div>

                            <div>
                                <p className="text-gray-500">
                                    Amount
                                </p>

                                <p className="text-lg font-bold text-blue-700">
                                    {'₱'} {money(viewingOtherReceipts.amount)}
                                </p>
                            </div>

                        </div>

                        <div className="flex justify-end px-5 py-4 border-t">
                            <button
                                type="button"
                                onClick={() => setViewingOtherReceipts(null)}
                                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-semibold"
                            >
                                Close
                            </button>
                        </div>

                    </div>
                </div>
            )}

            {/* =========================================================
                VIEW TRANSACTION
            ========================================================== */}
            {showViewModal && selectedTransaction && (
                <div className="fixed inset-0 z-50 flex items-center justify-center">

                    <div
                        className="absolute inset-0 bg-black/40"
                        onClick={() => setShowViewModal(false)}
                    />

                    <div className="relative bg-white rounded-lg shadow-xl w-full max-w-4xl mx-4 max-h-[90vh] flex flex-col">

                        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">

                            <div>
                                <h2 className="text-lg font-bold text-gray-800">
                                    Petty Cash Voucher
                                </h2>

                                <p className="text-xs text-gray-500">
                                    Voucher #{selectedTransaction.voucherNo}
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowViewModal(false)}
                                className="p-2 text-gray-400 hover:bg-gray-100 rounded-md"
                            >
                                <X className="w-5 h-5" />
                            </button>

                        </div>

                        <div className="p-6 overflow-y-auto">

                            <div className="flex items-center justify-center gap-3 mb-6">
                                <img
                                    src="/images/logo.png"
                                    alt="AmberCash Logo"
                                    className="w-16 h-16 object-contain"
                                />

                                <div className="text-center">
                                    <div className="text-lg font-extrabold text-gray-900">
                                        AmberCash PH Micro Lending Corp.
                                    </div>

                                    <div className="text-base font-black text-gray-900 tracking-wide">
                                        PETTY CASH VOUCHER
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">

                                <div>
                                    <span className="text-xs text-gray-500">
                                        Paid to
                                    </span>

                                    <div className="font-semibold text-gray-800">
                                        {selectedTransaction.paidTo}
                                    </div>
                                </div>

                                <div>
                                    <span className="text-xs text-gray-500">
                                        Date
                                    </span>

                                    <div className="font-semibold text-gray-800">
                                        {selectedTransaction.date}
                                    </div>
                                </div>

                                <div>
                                    <span className="text-xs text-gray-500">
                                        Address
                                    </span>

                                    <div className="font-semibold text-gray-800">
                                        {selectedTransaction.address || '-'}
                                    </div>
                                </div>

                                <div>
                                    <span className="text-xs text-gray-500">
                                        Voucher #
                                    </span>

                                    <div className="font-semibold text-gray-800">
                                        {selectedTransaction.voucherNo}
                                    </div>
                                </div>

                            </div>

                            <div className="overflow-x-auto">

                                <table className="w-full border-collapse">

                                    <thead>
                                        <tr className="bg-gray-50">

                                            <th className="border border-gray-300 p-2 text-xs">
                                                Code
                                            </th>

                                            <th className="border border-gray-300 p-2 text-xs">
                                                Account Title
                                            </th>

                                            <th className="border border-gray-300 p-2 text-xs">
                                                Description
                                            </th>

                                            <th className="border border-gray-300 p-2 text-xs text-right">
                                                Amount
                                            </th>

                                        </tr>
                                    </thead>

                                    <tbody>

                                        {selectedTransaction.items.map(
                                            (item, index) => (
                                                <tr key={index}>

                                                    <td className="border border-gray-300 p-2 text-sm">
                                                        {String(item.code || '').split(' - ')[0].trim()}
                                                    </td>

                                                    <td className="border border-gray-300 p-2 text-sm">
                                                        {item.accountTitle}
                                                    </td>

                                                    <td className="border border-gray-300 p-2 text-sm">
                                                        {item.description || '-'}
                                                    </td>

                                                    <td className="border border-gray-300 p-2 text-sm text-right">
                                                        {'₱'} {money(item.amount)}
                                                    </td>

                                                </tr>
                                            )
                                        )}

                                        <tr>
                                            <td
                                                colSpan={3}
                                                className="border border-gray-300 p-2 text-right font-bold"
                                            >
                                                TOTAL
                                            </td>

                                            <td className="border border-gray-300 p-2 text-right font-bold">
                                                {'₱'}{' '}
                                                {money(
                                                    selectedTransaction.totalAmount
                                                )}
                                            </td>
                                        </tr>

                                    </tbody>

                                </table>

                            </div>

                            <div className="mt-5 space-y-3 text-sm">

                                <div>
                                    <span className="font-bold">
                                        Total Peso (in word):
                                    </span>{' '}

                                    {selectedTransaction.totalAmountWords || '-'}
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4">

                                    <div>
                                        <div className="text-xs text-gray-500">
                                            Cashier in Charge
                                        </div>

                                        <div className="font-semibold">
                                            {selectedTransaction.cashierInCharge ||
                                                '-'}
                                        </div>
                                    </div>

                                    <div>
                                        <div className="text-xs text-gray-500">
                                            Branch Manager / Present Supervisor
                                        </div>

                                        <div className="font-semibold">
                                            {selectedTransaction.supervisor ||
                                                '-'}
                                        </div>
                                    </div>

                                    <div>
                                        <div className="text-xs text-gray-500">
                                            Received by
                                        </div>

                                        <div className="font-semibold">
                                            {selectedTransaction.receivedBy ||
                                                '-'}
                                        </div>
                                    </div>

                                </div>

                            </div>

                        </div>

                        <div className="flex justify-end gap-2 px-5 py-4 border-t border-gray-200">

                            <button
                                type="button"
                                onClick={() => setShowViewModal(false)}
                                className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700"
                            >
                                Close
                            </button>

                            <button
                                type="button"
                                onClick={() =>
                                    handlePrint(selectedTransaction)
                                }
                                className="inline-flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-md text-sm font-semibold"
                            >
                                <Printer className="w-4 h-4" />
                                Print Voucher
                            </button>

                        </div>
                    </div>
                </div>
            )}
        </>
    );
};

export default TransactionPanel;
