// src/components/transactions/daily-collection-sheet/SummaryPanel.jsx
import React, { useEffect, useMemo, useState } from 'react';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { dcsGet } from '@/lib/dcs-request-cache';
import { getApiBaseUrl } from '@/lib/constants';
import { BookOpen } from 'lucide-react';
import { formatPricePhp } from '@/lib/utils';
import { SUMMARY_RECEIPTS, SUMMARY_PAYMENTS, mapSummaryData } from '@/lib/constants';
import { calculateCashbookReceipts, calculateCashbookPayments, calculateClosingBalance, roundMoney, } from '@/lib/dcs-calculations';

const SummaryRow = ({ label, value, bold = false, highlight = false, no = null }) => (
    <tr className={`${highlight ? 'bg-amber-50 font-bold' : ''} ${bold ? 'font-semibold' : ''}`}>
        {no !== null ? (
            <td className="border border-gray-300 px-2 py-1 text-center text-xs text-gray-500 w-8">{no}</td>
        ) : null}
        <td className="border border-gray-300 px-3 py-1 text-xs" colSpan={no === null ? 2 : 1}>
            {label}
        </td>
        <td
            className={`border border-gray-300 px-3 py-1 text-right text-xs min-w-[100px] ${
                value < 0 ? 'text-red-600' : value > 0 ? 'text-gray-900' : 'text-gray-400'
            }`}
        >
            {value !== 0 ? formatPricePhp(Math.abs(value)) : '—'}
        </td>
    </tr>
);

// ── Main component ───────────────────────────────────────────
const SummaryPanel = ({
    summaryData: rawData,
    dcsTotals,
    passbookFee,
    pictureFee,
    feesReady = false,
    cashbookMcbuIn,
    cashbookRow = null,
    branchId,
    selectedDate,
    otherIncomeRefreshKey = 0,
    monthOtherIncome = [],
    monthOtherReceipts = [],
    canEditBeginningBalance = false,
    onBeginningBalanceSaved,
    cashbookBeginningBalance = null,
}) => {
    const d = mapSummaryData(rawData);

    const totalLoanReleases = Number(d?.payLoanReleaseNo) || 0;
    const otherIncomePicture = totalLoanReleases * pictureFee;

    const [beginningBalanceOverride, setBeginningBalanceOverride] = useState(null);
    const [hasOverride, setHasOverride] = useState(false);
    const [balanceSource, setBalanceSource] = useState('historical');
    const [editingBalance, setEditingBalance] = useState(false);
    const [balanceInput, setBalanceInput] = useState('');
    const [balanceLoading, setBalanceLoading] = useState(false);
    const [balanceSaving, setBalanceSaving] = useState(false);
    const [balanceError, setBalanceError] = useState('');
    // Day totals come from the month lists the Cashbook hook already loads (same endpoints, same rows),
    // so the panel no longer makes its own other-income / other-receipts calls (which also fired twice on remount).
    const isSelectedDay = (transaction) =>
        String(transaction?.transaction_date || '').slice(0, 10) === selectedDate;

    const {
        otherIncomeBankDeposit,
        otherIncomeBankWithdrawal,
        otherIncomeReceipts,
        otherIncomePassbook,
    } = useMemo(() => {
        const totals = {
            otherIncomeBankDeposit: 0,
            otherIncomeBankWithdrawal: 0,
            otherIncomeReceipts: 0,
            otherIncomePassbook: 0,
        };

        if (!branchId || !selectedDate) return totals;

        (Array.isArray(monthOtherIncome) ? monthOtherIncome : []).forEach((transaction) => {
            if (!isSelectedDay(transaction)) return;

            const amount = Number(transaction?.amount || 0);

            if (!Number.isFinite(amount) || amount <= 0) return;

            switch (transaction.transaction_type) {
                case 'bank_deposit':
                    totals.otherIncomeBankDeposit += amount;
                    break;

                case 'bank_withdrawal':
                    totals.otherIncomeBankWithdrawal += amount;
                    break;

                case 'penalty':
                case 'excess_remittance':
                    totals.otherIncomeReceipts += amount;
                    break;

                case 'passbook':
                case 'passbook_new_client':
                case 'passbook_replacement':
                    totals.otherIncomePassbook += amount;
                    break;

                default:
                    break;
            }
        });

        return totals;
    }, [monthOtherIncome, branchId, selectedDate]);

    const {
        staffCbuCollection,
        staffCashbondCollection,
        staffLoanCollection,
        staffLoanInterest,
        otherReceiptsCollections,
        wtaxCollections,
    } = useMemo(() => {
        const totals = {
            staffCbuCollection: 0,
            staffCashbondCollection: 0,
            staffLoanCollection: 0,
            staffLoanInterest: 0,
            otherReceiptsCollections: 0,
            wtaxCollections: 0,
        };

        if (!branchId || !selectedDate) return totals;

        (Array.isArray(monthOtherReceipts) ? monthOtherReceipts : []).forEach((transaction) => {
            if (!isSelectedDay(transaction)) return;

            const amount = Number(transaction?.amount || 0);

            if (!Number.isFinite(amount) || amount <= 0) return;

            switch (transaction.transaction_type) {
                case 'staff_cbu_collection':
                    totals.staffCbuCollection += amount;
                    break;

                case 'staff_cashbond_collection':
                    totals.staffCashbondCollection += amount;
                    break;

                // 5 - Staff Principal Loan Collection
                case 'staff_loan_collection':
                case 'cash_advance':
                case 'special_advance':
                    totals.staffLoanCollection += amount;
                    break;

                // Staff Loan Interest
                case 'staff_loan_interest':
                    totals.staffLoanInterest += amount;
                    break;

                // 10 - W/Tax, EE&ER
                case 'employers_contribution_sss_ph_hdmf':
                case 'witheld_tax':
                    totals.wtaxCollections += amount;
                    break;

                // 14 - Other Receipts
                case 'office_rental_deposit':
                case 'pag_ibig_loan_collection':
                case 'sss_loan_collection':
                case 'bad_debt_collection':
                case 'salary_advance':
                case 'motorcycle_loan':
                case 'staff_sbf_utility_collection':
                case 'mpl_contribution':
                case 'sss_contribution':
                case 'ap_payroll':
                case 'overstated_management_expenses':
                    totals.otherReceiptsCollections += amount;
                    break;

                default:
                    break;
            }
        });

        return totals;
    }, [monthOtherReceipts, branchId, selectedDate]);

    useEffect(() => {
        let cancelled = false;

        setBeginningBalanceOverride(null);
        setHasOverride(false);
        setBalanceSource('historical');
        setEditingBalance(false);
        setBalanceError('');

        if (!branchId || !selectedDate) return;

        const loadBeginningBalance = async () => {
            setBalanceLoading(true);

            try {
                const params = new URLSearchParams({
                    branch_id: branchId,
                    selected_date: selectedDate,
                });

                const response = await dcsGet(`${getApiBaseUrl()}dcs/beginning-balance?${params.toString()}`);

                if (cancelled) return;

                  if (response?.code === 'DCS_CARRY_FORWARD_LIMIT') {
                    setBeginningBalanceOverride(null);
                    setHasOverride(false);
                    setBalanceSource('carry_forward_limit');
                    setBalanceError(response.message);
                    return;
                }

                if (!response?.success) {
                    throw new Error(response?.message || 'Failed to load Beginning Balance.');
                }

                setHasOverride(Boolean(response.hasOverride));

                setBalanceSource(response.source || 'historical');

                setBeginningBalanceOverride(
                    response.beginningBalance !== null && response.beginningBalance !== undefined
                        ? Number(response.beginningBalance)
                        : null
                );
            } catch (error) {
                if (!cancelled) {
                    console.error('Beginning Balance load error:', error);
                    setBalanceSource('error');
                    setBalanceError(
                        error?.message || 'Unable to load Beginning Balance.'
                    );
                }
            } finally {
                if (!cancelled) setBalanceLoading(false);
            }
        };

        loadBeginningBalance();

        return () => {
            cancelled = true;
        };
    }, [branchId, selectedDate]);

    const effectiveBeginningBalance = (() => {
      if (
          balanceSource === 'carry_forward_limit' ||
          balanceSource === 'error'
      ) {
          return null;
      }

      if (
          balanceSource === 'manual' &&
          beginningBalanceOverride !== null &&
          Number.isFinite(Number(beginningBalanceOverride))
      ) {
          return roundMoney(beginningBalanceOverride);
      }

      if (cashbookRow?.beginningBalanceError) {
          return null;
      }
        // Use the exact Beginning Balance from the selected Cashbook row.
        if (
            cashbookRow &&
            cashbookRow.beginningBalance !== null &&
            cashbookRow.beginningBalance !== undefined &&
            Number.isFinite(Number(cashbookRow.beginningBalance))
        ) {
            return roundMoney(cashbookRow.beginningBalance);
        }

        // Fallback while Cashbook data is loading.
        if (
            cashbookBeginningBalance !== null &&
            cashbookBeginningBalance !== undefined &&
            Number.isFinite(Number(cashbookBeginningBalance))
        ) {
            return roundMoney(cashbookBeginningBalance);
        }

        // Preserve saved manual overrides when Cashbook data is unavailable.
        if (balanceSource === 'manual' && beginningBalanceOverride !== null) {
            return roundMoney(beginningBalanceOverride);
        }

        if (beginningBalanceOverride !== null) {
            return roundMoney(beginningBalanceOverride);
        }

        return roundMoney(d?.beginningBalance || 0);
    })();

    const handleSaveBeginningBalance = async () => {
        if (!canEditBeginningBalance || !branchId || !selectedDate) {
            setBalanceError('You cannot edit this Beginning Balance.');
            return;
        }

        const value = balanceInput.trim();

        if (!/^\d+(\.\d{1,2})?$/.test(value)) {
            setBalanceError('Enter a valid amount with up to two decimal places.');
            return;
        }

        setBalanceSaving(true);
        setBalanceError('');

        try {
            const response = await fetchWrapper.post(`${getApiBaseUrl()}dcs/beginning-balance`, {
                branch_id: branchId,
                selected_date: selectedDate,
                beginning_balance: value,
            });

            if (!response?.success) {
                throw new Error(response?.message || 'Failed to save Beginning Balance.');
            }

            setBeginningBalanceOverride(Number(response.beginningBalance));
            setHasOverride(true);
            setBalanceSource('manual');
            setEditingBalance(false);

            if (onBeginningBalanceSaved) {
                onBeginningBalanceSaved();
            }
        } catch (error) {
            console.error('Beginning Balance save error:', error);
            setBalanceError(error?.message || 'Unable to save Beginning Balance.');
        } finally {
            setBalanceSaving(false);
        }
    };

    if (!feesReady) {
        return (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                Transaction fee settings are unavailable.
                Summary calculations cannot be displayed.
            </div>
        );
    }

    if (!d)
        return (
            <div className="flex flex-col items-center justify-center h-64 text-gray-400">
                <BookOpen className="w-10 h-10 mb-2" />
                <p className="text-sm">No summary data available</p>
            </div>
        );

    const mcbuInterestReceipt = dcsTotals ? Number(dcsTotals.mcbuInterest) || 0 : 0;

    const amounts = {
        rcptMcbu: dcsTotals ? Number(dcsTotals.mcbuActual) || 0 : d.rcptMcbu,
        rcptCsf: dcsTotals ? Number(dcsTotals.csfCollection) || 0 : Number(d.rcptCsf) || 0,
        rcptRegularLoan: dcsTotals ? Number(dcsTotals.regularLoanActual) || 0 : Number(d.rcptRegularLoan) || 0,
        rcptOtherLoan: dcsTotals ? Number(dcsTotals.otherLoanActual) || 0 : Number(d.rcptOtherLoan) || 0,
        rcptWeekly12: dcsTotals ? Number(dcsTotals.weekly12Actual) || 0 : Number(d.rcptWeekly12) || 0,
        rcptStaffCbu: Number(d.rcptStaffCbu || 0) + staffCbuCollection + staffCashbondCollection,
        rcptStaffPrincipal: Number(d.rcptStaffPrincipal || 0) + staffLoanCollection,
        rcptAdminFees: d.rcptAdminFees,
        rcptLrf: d.rcptLrf,
        rcptCbhb: d.rcptCbhb,
        rcptAddHospi: d.rcptAddHospi,
        rcptWtax: (Number(d.rcptWtax) || 0) + wtaxCollections,
        rcptMcbuUnclaimedIn: Number(d.rcptMcbuUnclaimedIn) || 0,
        rcptOtherIncomePassbook: (Number(dcsTotals?.admissionNo) || 0) * passbookFee + otherIncomePassbook,
        rcptOtherIncome: Number(d.rcptOtherIncome || 0) + otherIncomeReceipts + staffLoanInterest,
        rcptOtherIncomeCsf: d.rcptOtherIncomeCsf,
        rcptOtherReceiptsPicture: otherIncomePicture,
        // MCBU Interest is part of Other Receipts and is included in Total Receipts / closing balance (screen only).
        rcptOtherReceiptsGl:
            Number(d.rcptOtherReceiptsGl || 0) +
            otherReceiptsCollections +
            mcbuInterestReceipt,
        rcptFundTransferIn: Number(d.rcptFundTransferIn) || 0,
        rcptBankWithdrawal: Number(d.rcptBankWithdrawal || 0) + otherIncomeBankWithdrawal,
        payLoanRelease: d.payLoanRelease,
        payMcbuWithdrawal: d.payMcbuWithdrawal,
        payCsfWithdrawal: d.payCsfWithdrawal,
        payMcbuReturn: dcsTotals ? Number(dcsTotals.mcbuReturnAmount) || 0 : Number(d.payMcbuReturn) || 0,
        payCsfReturn: dcsTotals ? Number(dcsTotals.csfReturnAmount) || 0 : Number(d.payCsfReturn) || 0,

        payStaffLoanRelease: cashbookRow
            ? (Number(cashbookRow.salaryAdvanceRelease) || 0) + (Number(cashbookRow.staffCbuWithdrawal) || 0)
            : Number(d.payStaffLoanRelease) || 0,

        payMngtExpenses: roundMoney(d.payMngtExpenses),
        payCbhbDisbursed: cashbookRow ? Number(cashbookRow.cbhbDisbursement) || 0 : Number(d.payCbhbDisbursed) || 0,
        payMcbuUnclaimedOut: d.payMcbuUnclaimedOut,
        payRebates: d.payRebates,
        payOtherPayments: cashbookRow ? Number(cashbookRow.otherPayment) || 0 : Number(d.payOtherPayments) || 0,
        payFundTransferOut: cashbookRow
          ? Number(cashbookRow.paymentFundTransfer) || 0
          : Number(d.payFundTransferOut) || 0,
        payBankDeposits: Number(d.payBankDeposits || 0) + otherIncomeBankDeposit,
    };

    // ── RECEIPTS DIFFERENCES ─────────────────────────────

    const mcbuDifference = amounts.rcptMcbu - d.rcptMcbu;
    const csfDifference = amounts.rcptCsf - d.rcptCsf;
    const regularLoanDifference = amounts.rcptRegularLoan - d.rcptRegularLoan;
    const otherLoanDifference = amounts.rcptOtherLoan - d.rcptOtherLoan;
    const weekly12Difference = amounts.rcptWeekly12 - (Number(d.rcptWeekly12) || 0);
    const mcbuUnclaimedInDifference = amounts.rcptMcbuUnclaimedIn - d.rcptMcbuUnclaimedIn;

    const fundTransferInDifference = amounts.rcptFundTransferIn - Number(d.rcptFundTransferIn || 0);

    const totalCollectionDifference =
        mcbuDifference +
        csfDifference +
        regularLoanDifference +
        otherLoanDifference +
        weekly12Difference +
        mcbuUnclaimedInDifference +
        fundTransferInDifference;

    // ── PAYMENTS DIFFERENCES ─────────────────────────────

    const mcbuReturnDifference = amounts.payMcbuReturn - d.payMcbuReturn;
    const csfReturnDifference = amounts.payCsfReturn - d.payCsfReturn;
    const fundTransferOutDifference =
        amounts.payFundTransferOut -
        (Number(d.payFundTransferOut) || 0);

    const otherPaymentsDifference =
        amounts.payOtherPayments -
        (Number(d.payOtherPayments) || 0);

    const staffLoanReleaseDifference =
        amounts.payStaffLoanRelease -
        (Number(d.payStaffLoanRelease) || 0);

    const totalPaymentDifference =
        mcbuReturnDifference +
        csfReturnDifference +
        fundTransferOutDifference +
        otherPaymentsDifference +
        staffLoanReleaseDifference;

    // ── UPDATED TOTALS ───────────────────────────────────

    const updatedTotalReceipts = roundMoney(
        effectiveBeginningBalance +
            Number(d.totalReceipts || 0) +
            totalCollectionDifference +
            otherIncomeReceipts +
            otherIncomeBankWithdrawal +
            staffCbuCollection +
            staffCashbondCollection +
            staffLoanCollection +
            staffLoanInterest +
            otherReceiptsCollections +
            wtaxCollections +
            mcbuInterestReceipt +
            (amounts.rcptOtherIncomePassbook - Number(d.rcptOtherIncomePassbook || 0)) +
            (otherIncomePicture - Number(d.rcptOtherReceiptsPicture || 0))
    );

    const updatedTotalPayments = roundMoney(
        Number(d.totalPayments || 0) + totalPaymentDifference + otherIncomeBankDeposit
    );

    const beginningBalanceUnavailable =
        balanceLoading ||
        effectiveBeginningBalance === null ||
        effectiveBeginningBalance === undefined ||
        !Number.isFinite(Number(effectiveBeginningBalance));

    const cashbookBalanceMatches =
        !beginningBalanceUnavailable &&
        cashbookRow &&
        !cashbookRow.beginningBalanceError &&
        cashbookRow.beginningBalance !== null &&
        cashbookRow.beginningBalance !== undefined &&
        roundMoney(cashbookRow.beginningBalance) ===
            roundMoney(effectiveBeginningBalance);

    const finalTotalReceipts = beginningBalanceUnavailable
        ? null
        : cashbookBalanceMatches
            ? calculateCashbookReceipts(cashbookRow)
            : updatedTotalReceipts;

    const finalTotalPayments = cashbookBalanceMatches
        ? calculateCashbookPayments(cashbookRow)
        : updatedTotalPayments;

    const updatedClosingBalance = beginningBalanceUnavailable
        ? null
        : calculateClosingBalance({
            totalReceipts: finalTotalReceipts,
            totalPayments: finalTotalPayments,
        });

    return (
        <div id="dcs-print-summary" className="space-y-4">
            <div className="border border-orange-300 rounded-lg overflow-hidden">
                <table className="w-full border-collapse text-sm">
                    <tbody>
                        <tr className="bg-orange-50">
                            <td className="border border-orange-300 px-3 py-2 font-bold text-orange-800 text-sm">
                                <div className="flex items-center justify-between gap-2">
                                    <span>Beginning Balance</span>

                                    {canEditBeginningBalance && !editingBalance && (
                                        <button
                                            type="button"
                                            disabled={balanceLoading || balanceSaving}
                                            onClick={() => {
                                                setBalanceInput(
                                                    effectiveBeginningBalance === null
                                                        ? ''
                                                        : String(effectiveBeginningBalance)
                                                );
                                                setBalanceError('');
                                                setEditingBalance(true);
                                            }}
                                            className="px-2 py-1 text-xs rounded bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-50"
                                        >
                                            Edit
                                        </button>
                                    )}
                                </div>

                                {!editingBalance && (
                                    <>
                                        {hasOverride && (
                                            <span className="text-[10px] text-orange-600">Manual Override</span>
                                        )}

                                        {balanceSource === 'carried_forward' && (
                                            <span className="text-[10px] text-green-600">Auto Carry-Forward</span>
                                        )}
                                    </>
                                )}
                            </td>

                            <td className="border border-orange-300 px-3 py-2 text-right font-bold text-orange-700 text-sm min-w-[110px]">
                                {editingBalance ? (
                                    <div className="flex flex-col gap-2">
                                        <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={balanceInput}
                                            onChange={(e) => setBalanceInput(e.target.value)}
                                            className="w-full border border-orange-300 rounded px-2 py-1 text-right text-sm"
                                        />

                                        <div className="flex justify-end gap-1">
                                            <button
                                                type="button"
                                                disabled={balanceSaving}
                                                onClick={handleSaveBeginningBalance}
                                                className="px-2 py-1 bg-green-600 text-white rounded text-xs disabled:opacity-50"
                                            >
                                                {balanceSaving ? 'Saving...' : 'Save'}
                                            </button>

                                            <button
                                                type="button"
                                                disabled={balanceSaving}
                                                onClick={() => {
                                                    setEditingBalance(false);

                                                    setBalanceError(
                                                        balanceSource === 'carry_forward_limit'
                                                            ? 'A more recent verified manual Beginning Balance is required.'
                                                            : balanceSource === 'error'
                                                                ? 'Unable to load Beginning Balance.'
                                                                : ''
                                                    );
                                                }}
                                                className="px-2 py-1 bg-gray-500 text-white rounded text-xs"
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                    </div>
                                ) : balanceLoading ? (
                                    'Loading...'
                                ) : (
                                    beginningBalanceUnavailable
                                        ? 'Unavailable'
                                        : formatPricePhp(effectiveBeginningBalance)
                                )}
                            </td>
                        </tr>

                        {balanceError && (
                            <tr>
                                <td colSpan={2} className="px-3 py-2 text-xs text-red-600 bg-red-50">
                                    {balanceError}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <div className="border border-green-300 rounded-lg overflow-hidden">
                <div className="bg-green-600 px-3 py-1.5">
                    <span className="text-white font-bold text-xs tracking-wide">RECEIPTS</span>
                </div>
                <table className="w-full border-collapse text-sm">
                    <tbody>
                        {SUMMARY_RECEIPTS.map((item) => (
                            <SummaryRow key={item.key} no={item.no} label={item.label} value={amounts[item.key] || 0} />
                        ))}
                        {beginningBalanceUnavailable ? (
                          <tr className="bg-amber-50 font-bold">
                              <td
                                  colSpan={2}
                                  className="border border-gray-300 px-3 py-1 text-xs"
                              >
                                  Total Receipts
                              </td>

                              <td className="border border-gray-300 px-3 py-1 text-right text-xs text-red-600">
                                  Unavailable
                              </td>
                          </tr>
                      ) : (
                          <SummaryRow
                              label="Total Receipts"
                              value={finalTotalReceipts}
                              highlight
                          />
                      )}
                    </tbody>
                </table>
            </div>

            <div className="border border-red-300 rounded-lg overflow-hidden">
                <div className="bg-red-600 px-3 py-1.5">
                    <span className="text-white font-bold text-xs tracking-wide">PAYMENTS</span>
                </div>
                <table className="w-full border-collapse text-sm">
                    <tbody>
                        {SUMMARY_PAYMENTS
                            .filter((item) => item.key !== 'payCsfReturn')
                            .map((item) => {
                                let label = item.label;
                                let value = Number(amounts[item.key]) || 0;

                                if (item.key === 'payMcbuReturn') {
                                    label = 'MCBU/CSF Return';

                                    value = roundMoney(
                                        (Number(amounts.payMcbuReturn) || 0) +
                                        (Number(amounts.payCsfReturn) || 0)
                                    );
                                }

                                if (item.key === 'payLoanRelease' && d.payLoanReleaseNo) {
                                    label = `${label} ........ ${d.payLoanReleaseNo}`;
                                }

                                return (
                                    <SummaryRow
                                        key={item.key}
                                        no={item.no}
                                        label={label}
                                        value={value}
                                    />
                                );
                            })}
                        <SummaryRow label="Total Payments" value={finalTotalPayments} highlight />
                    </tbody>
                </table>
            </div>

            <div className="border border-blue-400 rounded-lg overflow-hidden">
                <table className="w-full border-collapse text-sm">
                    <tbody>
                        <tr className="bg-blue-50">
                            <td className="border border-blue-300 px-3 py-2 font-bold text-blue-800 text-sm">
                                Closing Balance
                            </td>
                            <td
                                className={`border border-blue-300 px-3 py-2 text-right font-bold text-sm min-w-[110px] ${
                                    updatedClosingBalance < 0 ? 'text-red-600' : 'text-blue-700'
                                }`}
                            >
                                {updatedClosingBalance === null
                                    ? 'Unavailable'
                                    : formatPricePhp(updatedClosingBalance)}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default SummaryPanel;