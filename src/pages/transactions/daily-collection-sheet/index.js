//src/pages/transactions/daily-collection-sheet/index.js
import React, { useState, useEffect, useCallback, useRef } from "react";
import { useSelector, useDispatch } from "react-redux";
import moment from "moment";
import { toast } from "react-toastify";
import {
  Download,
  Calendar,
  Building2,
  User,
  FileSpreadsheet,
  BookOpen,
  Sun,
  Printer,
} from "lucide-react";
import Select from "react-select";

import Layout from "@/components/Layout";
import Spinner from "@/components/Spinner";
import { fetchWrapper } from "@/lib/fetch-wrapper";
import { dcsGet, clearDcsCache } from "@/lib/dcs-request-cache";
import { parseRow, calculateTotals } from "@/lib/dcs-totals";
import { getApiBaseUrl, mapSummaryData } from "@/lib/constants";
import { DropdownIndicator, borderStyles } from "@/styles/select";
import { setBranchList } from "@/redux/actions/branchActions";
import {
  isDcsSupervisor,
  isDcsFinance,
  canSelectDcsBranch,
  canEditDcsBeginningBalanceRole,
  isBranchInDcsScope,
} from "@/lib/dcs-access";
import { getNonWorkingReason } from "@/lib/date-utils";

import DCSTable from "@/components/transactions/daily-collection-sheet/DCSTable";
import SummaryPanel from "@/components/transactions/daily-collection-sheet/SummaryPanel";
import TransactionPanel from "@/components/transactions/daily-collection-sheet/TransactionPanel";

import OtherReceiptPayment from "@/components/transactions/daily-collection-sheet/OtherReceipt&Payment";
import MngtExpenses from "@/components/transactions/daily-collection-sheet/MngtExpenses";
import Cashbook from "@/components/transactions/daily-collection-sheet/Cashbook";
import useCashbookRows from "@/hooks/useCashbookRows";
import Payroll from "@/components/transactions/daily-collection-sheet/Payroll";
import OtherIncomeMiscIncome from "@/components/transactions/daily-collection-sheet/OtherIncomeMiscIncome";
import MIS from "@/components/transactions/daily-collection-sheet/MIS";
import CBHB from "@/components/transactions/daily-collection-sheet/CBHB";
import CashInBank from "@/components/transactions/daily-collection-sheet/CashInBank";
import FundTransfer from "@/components/transactions/daily-collection-sheet/fundTransfer";
import WTaxEEER from "@/components/transactions/daily-collection-sheet/WTaxEEER";

// ── Separated export / print utilities ───────────────────────────────────────
import { exportDCSExcel } from "@/components/transactions/daily-collection-sheet/exportDCSExcel";
import { printDCS } from "@/components/transactions/daily-collection-sheet/printDCS";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const selectStyles = {
  ...borderStyles,

  control: (base, state) => ({
    ...base,
    minHeight: "38px",
    borderColor: state.isFocused ? "#14b8a6" : "#d1d5db",
    boxShadow: state.isFocused ? "0 0 0 1px #14b8a6" : "none",
    "&:hover": {
      borderColor: "#14b8a6",
    },
  }),

  menu: (base) => ({
    ...base,
    zIndex: 9999,
  }),

  menuPortal: (base) => ({
    ...base,
    zIndex: 9999,
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────────────────

const DailyCollectionSheet = () => {
  const dispatch = useDispatch();
  const currentUser = useSelector((state) => state.user.data);
  const currentBranch = useSelector((state) => state.branch.data);
  const branchList = useSelector((state) => state.branch.list);
  const holidayList = useSelector((state) => state.holidays?.list);

  // AM / RM / OD only see branches inside their own area / region / division.
  const selectableBranches = React.useMemo(
    () =>
      (branchList || []).filter(
        (b) => !currentUser || isBranchInDcsScope(currentUser, b)
      ),
    [branchList, currentUser]
  );
  // Ids only: branches/list re-sets the redux list with a new array identity, which must not refetch totals.
  const selectableBranchesKey = React.useMemo(
    () => (selectableBranches || []).map((b) => b._id).join(","),
    [selectableBranches]
  );

  const transactionSettings = useSelector((state) => state.transactionsSettings?.data);
  const passbookFee = Number(transactionSettings?.otherPassbookFee ?? NaN);
  const pictureFee = Number(transactionSettings?.otherPictureFee ?? NaN);

  const feesReady =
    Number.isFinite(passbookFee) &&
    Number.isFinite(pictureFee) &&
    passbookFee >= 0 &&
    pictureFee >= 0;

  const currentUserId = currentUser?._id;
  const designatedBranchId = currentUser?.designatedBranchId;
  const currentBranchId = currentBranch?._id;

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState([]);
  const [branchData, setBranchData] = useState([]);
  const [totals, setTotals] = useState(null);
  const [selectedDate, setSelectedDate] = useState(
    moment().format("YYYY-MM-DD")
  );
  // Until the user picks a date themselves, default to the latest working day
  // (today, or the last business day when today is a weekend / holiday).
  const dateTouchedRef = useRef(false);
  const [selectedLo, setSelectedLo] = useState(null);
  const [loanOfficers, setLoanOfficers] = useState([]);
  const [selectedBranch, setSelectedBranch] = useState(null);

  const [summaryData, setSummaryData] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const [cashbookData, setCashbookData] = useState({});
  const [cashbookLoading, setCashbookLoading] = useState(false);
  const [otherIncomeRefreshKey, setOtherIncomeRefreshKey] = useState(0);

  const [activeTab, setActiveTab] = useState("dcs");
  const roleRep = Number(currentUser?.role?.rep);
  const isAdmin = roleRep === 1;

  // "Supervisor" = AM / RM / OD (own area / region / division) or Finance (all branches, view only): they pick a branch.
  const isAreaManager =
    !isAdmin && (isDcsSupervisor(currentUser) || isDcsFinance(currentUser));

  const isLoanOfficer = roleRep === 4;
  const isBranchManager = roleRep === 3;
  const canSelectBranch = isAdmin || canSelectDcsBranch(currentUser);
  const isAdminAllBranches = isAdmin && !selectedBranch;

  const transactionBranchId =
    isLoanOfficer || isBranchManager
      ? currentUser?.designatedBranchId
      : canSelectBranch
      ? selectedBranch?._id
      : currentBranch?._id;

  const {
    rows: sharedCashbookRows,
    selectedDayBeginningBalance: sharedCashbookBeginningBalance,
    otherIncomeTransactions: sharedOtherIncome,
    otherReceiptsTransactions: sharedOtherReceipts,
    loading: sharedCashbookLoading,
  } = useCashbookRows({
    branchId: transactionBranchId,
    selectedDate,
    cashbookData,
    otherIncomeRefreshKey,
    passbookFee,
    feesReady,
  });

  const selectedCashbookRow = React.useMemo(() => {
    if (!selectedDate || !Array.isArray(sharedCashbookRows)) {
      return null;
    }

    return (
      sharedCashbookRows.find(
        (row) => row.dateKey === selectedDate
      ) || null
    );
  }, [sharedCashbookRows, selectedDate]);

  // ── Default date: latest working day ─────────────────────────────────────
  // Holidays load asynchronously (Layout), so this re-runs when they arrive.
  useEffect(() => {
    if (dateTouchedRef.current) return;

    const holidays = holidayList || [];
    const day = moment();
    for (let i = 0; i < 31 && getNonWorkingReason(day.format("YYYY-MM-DD"), holidays); i++) {
      day.subtract(1, "day");
    }

    const resolved = day.format("YYYY-MM-DD");
    setSelectedDate((prev) => {
      if (prev === resolved) return prev;
      setCashbookData({});
      return resolved;
    });
  }, [holidayList]);

  // ── Branch list ──────────────────────────────────────────────────────────
  const getListBranch = useCallback(async () => {
    if (!currentUser) return;
    try {
      let url = getApiBaseUrl() + "branches/list";
      if (currentUser.role.rep === 3 || currentUser.role.rep === 4) {
        url +=
          "?" +
          new URLSearchParams({ branchCode: currentUser.designatedBranch });
      }
      const response = await fetchWrapper.get(url);
      if (response.success) dispatch(setBranchList(response.branches || []));
    } catch (error) {
      console.error("Error fetching branches:", error);
    }
  }, [currentUser, dispatch]);

  useEffect(() => {
    if (!canSelectBranch || !currentUser?._id) return;

    getListBranch();
  }, [canSelectBranch, currentUser?._id, getListBranch]);

  // ── Loan officers ────────────────────────────────────────────────────────
  const fetchLoanOfficers = useCallback(async (branchId) => {
    if (!branchId) return;
    try {
      const response = await fetchWrapper.get(
        getApiBaseUrl() + "users/list?" + new URLSearchParams({ branchId })
      );
      if (response.success) {
        setLoanOfficers(
          (response.users || [])
            .filter((u) => u.role.rep === 4)
            .map((lo) => ({
              ...lo,
              value: lo._id,
              label: `${lo.firstName} ${lo.lastName}`,
            }))
            .sort((a, b) => (a.loNo || 0) - (b.loNo || 0))
        );
      }
    } catch (error) {
      console.error("Error fetching loan officers:", error);
    }
  }, []);

  useEffect(() => {
    if (isBranchManager && currentUser?.designatedBranchId) {
      fetchLoanOfficers(currentUser.designatedBranchId);
    } else if (canSelectBranch && selectedBranch?._id) {
      fetchLoanOfficers(selectedBranch._id);
    } else if (
      !canSelectBranch &&
      !isBranchManager &&
      !isLoanOfficer &&
      currentBranch?._id
    ) {
      fetchLoanOfficers(currentBranch._id);
    }
  }, [
    isBranchManager,
    isLoanOfficer,
    canSelectBranch,
    currentUser?.designatedBranchId,
    selectedBranch?._id,
    currentBranch?._id,
    fetchLoanOfficers,
  ]);

  // ── Fetch summary ────────────────────────────────────────────────────────
  const fetchSummary = useCallback(async (branchId, date, loId = null) => {
    setSummaryLoading(true);
    try {
      const params = new URLSearchParams({
        branch_id: branchId,
        selected_date: date,
      });
      if (loId) params.append("lo_id", loId);
      params.set("_name", "get_daily_collection_summary");

      const response = await dcsGet(
        getApiBaseUrl() + "dcs?" + params.toString()
      );
      const item = Array.isArray(response.data)
        ? response.data[0]
        : response.data;
      setSummaryData(item || null);
    } catch (error) {
      console.error("Error fetching summary data:", error);
      setSummaryData(null);
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  // Only the latest Cashbook month request may write state (date / branch / tab can change mid-flight).
  const cashbookRequestRef = useRef(0);

  const fetchCashbookMonth = useCallback(
    async (branchId, selectedMonthDate, loId = null) => {
      const requestId = ++cashbookRequestRef.current;
      const isStale = () => requestId !== cashbookRequestRef.current;

      if (!branchId || !selectedMonthDate || !feesReady) {
        setCashbookData({});
        setCashbookLoading(false);
        return;
      }

      try {
        setCashbookLoading(true);

        const monthStart = moment(selectedMonthDate).startOf("month");
        const monthEnd = moment(selectedMonthDate);
        const workingDates = [];
        const cursor = monthStart.clone();

        while (cursor.isSameOrBefore(monthEnd, "day")) {
          const dayOfWeek = cursor.day();

          if (dayOfWeek !== 0 && dayOfWeek !== 6) {
            workingDates.push(cursor.format("YYYY-MM-DD"));
          }

          cursor.add(1, "day");
        }

        // One request for the whole month (summary, loan releases, sheet rows, Beginning Balance per day).
        // If it fails, fall back to the old per-day calls so the Cashbook still loads.
        let monthPayload = null;

        if (!loId && workingDates.length > 0) {
          try {
            const monthParams = new URLSearchParams({
              branch_id: branchId,
              dates: workingDates.join(","),
            });

            const monthResponse = await dcsGet(
              getApiBaseUrl() + "dcs/cashbook-month?" + monthParams.toString(),
              { ttl: 10000 }
            );

            if (monthResponse?.success && monthResponse.days) {
              monthPayload = monthResponse.days;
            }
          } catch (error) {
            console.error("Cashbook month request failed, using per-day requests:", error);
          }
        }

        if (isStale()) return;

        // Returns the same response the single-purpose endpoint would have; throws like a failed call.
        const fromMonth = (date, key) => {
          const piece = monthPayload?.[date]?.[key];

          if (!piece?.ok) {
            throw new Error(piece?.message || `Unable to load ${key} for ${date}`);
          }

          return piece.response;
        };

        const entries = await Promise.all(
          workingDates.map(async (date) => {
            try {
              const params = new URLSearchParams({
                branch_id: branchId,
                selected_date: date,
              });

              if (loId) {
                params.append("lo_id", loId);
              }

              params.set("_name", "get_daily_collection_summary");

              const response = monthPayload
                ? fromMonth(date, "summary")
                : await dcsGet(getApiBaseUrl() + "dcs?" + params.toString());

              const raw = Array.isArray(response.data)
                ? response.data[0]
                : response.data;

              const mappedSummary = mapSummaryData(raw);
              const pictureLoanReleaseCount = Number(mappedSummary?.payLoanReleaseNo) || 0;
              const cashbookOtherIncomePicture = pictureLoanReleaseCount * pictureFee;

              let cashbookLoanReleases = {
                regularLoanReleasePersons: 0,
                regularLoanReleasePrincipal: 0,
                otherLoanReleasePersons: 0,
                otherLoanReleasePrincipal: 0,
              };

              try {
                const loanReleaseParams = new URLSearchParams({
                  branch_id: branchId,
                  selected_date: date,
                });

                loanReleaseParams.set("_name", "get_cashbook_loan_releases");

                const loanReleaseResponse = monthPayload
                  ? fromMonth(date, "loanReleases")
                  : await dcsGet(
                      getApiBaseUrl() + "dcs?" + loanReleaseParams.toString()
                    );

                const loanReleaseRaw = Array.isArray(loanReleaseResponse?.data)
                  ? loanReleaseResponse.data[0]
                  : loanReleaseResponse?.data;

                if (loanReleaseResponse?.success === false) {
                  throw new Error(
                    loanReleaseResponse?.message ||
                      "Unable to retrieve Cashbook loan releases"
                  );
                }

                if (!loanReleaseRaw) {
                  throw new Error(
                    `No Cashbook loan-release result for ${date}`
                  );
                }

                cashbookLoanReleases = {
                  regularLoanReleasePersons: Number(loanReleaseRaw.regular_loan_release_persons) || 0,
                  regularLoanReleasePrincipal: Number(loanReleaseRaw.regular_loan_release_principal) || 0,
                  otherLoanReleasePersons: Number(loanReleaseRaw.other_loan_release_persons) || 0,
                  otherLoanReleasePrincipal: Number(loanReleaseRaw.other_loan_release_principal) || 0,
                };
              } catch (error) {
                console.error(
                  `Cashbook loan releases error for ${date}:`,
                  error
                );

                cashbookLoanReleases = {
                  regularLoanReleasePersons: null,
                  regularLoanReleasePrincipal: null,
                  otherLoanReleasePersons: null,
                  otherLoanReleasePrincipal: null,
                  loanReleaseError: true,
                };
              }

              let cashbookCollectionTotals = null;

              try {
                const dcsParams = new URLSearchParams({
                  branch_id: branchId,
                  selected_date: date,
                });

                if (loId) {
                  dcsParams.append("lo_id", loId);
                }

                dcsParams.set("_name", "get_daily_collection_sheet_v2");

                const dcsResponse = monthPayload
                  ? fromMonth(date, "sheet")
                  : await dcsGet(
                      getApiBaseUrl() + "dcs?" + dcsParams.toString()
                    );

                if (
                  dcsResponse?.success === false ||
                  !Array.isArray(dcsResponse?.data)
                ) {
                  throw new Error(
                    dcsResponse?.message ||
                      `Unable to retrieve DCS collections for ${date}`
                  );
                }

                const dcsRows = dcsResponse.data.map(parseRow);

                cashbookCollectionTotals = calculateTotals(dcsRows);
              } catch (error) {
                console.error(
                  `Cashbook collection totals error for ${date}:`,
                  error
                );
              }

              let effectiveBeginningBalance = null;
              let beginningBalanceSource = "historical";
              let beginningBalanceError = null;

              if (mappedSummary) {
                try {
                  const balanceParams = new URLSearchParams({
                    branch_id: branchId,
                    selected_date: date,
                  });

                  const balanceResponse = monthPayload
                    ? fromMonth(date, "beginningBalance")
                    : await dcsGet(
                        `${getApiBaseUrl()}dcs/beginning-balance?${balanceParams.toString()}`
                      );

                  if (balanceResponse?.code === "DCS_CARRY_FORWARD_LIMIT") {
                    effectiveBeginningBalance = null;
                    beginningBalanceSource = "carry_forward_limit";
                    beginningBalanceError =
                      balanceResponse.message ||
                      "A more recent verified manual Beginning Balance is required.";
                  } else {
                    if (!balanceResponse?.success) {
                      throw new Error(
                        balanceResponse?.message ||
                          `Unable to load Beginning Balance for ${date}`
                      );
                    }

                    beginningBalanceSource =
                      balanceResponse.source || "historical";

                    if (
                      balanceResponse.beginningBalance !== null &&
                      balanceResponse.beginningBalance !== undefined
                    ) {
                      const parsedBalance = Number(
                        balanceResponse.beginningBalance
                      );

                      if (!Number.isFinite(parsedBalance)) {
                        throw new Error(
                          `Invalid Beginning Balance for ${date}`
                        );
                      }

                      effectiveBeginningBalance = parsedBalance;
                    }
                  }
                } catch (error) {
                  console.error(
                    `Beginning Balance error for ${date}:`,
                    error
                  );

                  effectiveBeginningBalance = null;
                  beginningBalanceSource = "error";
                  beginningBalanceError =
                    error?.message ||
                    `Unable to load Beginning Balance for ${date}`;
                }
              }

              return [
                date,
                mappedSummary
                  ? {
                      ...mappedSummary,

                      rcptOtherReceiptsPicture: cashbookOtherIncomePicture,
                      ...cashbookLoanReleases,

                      rcptOtherIncomeCsf:
                        Number(mappedSummary.rcptOtherIncomeCsf) || 0,

                      rcptFundTransferIn:
                        Number(mappedSummary.rcptFundTransferIn) || 0,

                      admissionNo:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.admissionNo) || 0
                          : Number(mappedSummary.rcptAdminFeesNo) || 0,

                      // Info only: shown in the Cashbook Other Receipts cell, NOT added to receipts totals
                      mcbuInterest:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.mcbuInterest) || 0
                          : 0,

                      rcptMcbu:
                        cashbookCollectionTotals !== null
                          ? cashbookCollectionTotals.mcbuActual
                          : mappedSummary.rcptMcbu,

                      rcptCsf:
                        cashbookCollectionTotals !== null
                          ? cashbookCollectionTotals.csfCollection
                          : mappedSummary.rcptCsf,

                      rcptRegularLoan:
                        cashbookCollectionTotals !== null
                          ? cashbookCollectionTotals.regularLoanActual
                          : mappedSummary.rcptRegularLoan,

                      rcptOtherLoan:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.otherLoanActual) ||
                            0
                          : Number(mappedSummary.rcptOtherLoan) || 0,

                      rcptWeekly12:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.weekly12Actual) || 0
                          : Number(mappedSummary.rcptWeekly12) || 0,

                      payMcbuWithdrawal:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.mcbuWithdrawal) || 0
                          : Number(mappedSummary.payMcbuWithdrawal) || 0,

                      payCsfWithdrawal:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.csfWithdrawal) || 0
                          : Number(mappedSummary.payCsfWithdrawal) || 0,

                      payMcbuReturn:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.mcbuReturnAmount) || 0
                          : null,

                      payMcbuReturnNo:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.mcbuReturnNo) || 0
                          : Number(mappedSummary.payMcbuReturnNo) || 0,

                      payCsfReturn:
                        cashbookCollectionTotals !== null
                          ? Number(cashbookCollectionTotals.csfReturnAmount) || 0
                          : null,

                      beginningBalance:
                      beginningBalanceError
                        ? null
                        : effectiveBeginningBalance !== null
                          ? effectiveBeginningBalance
                          : mappedSummary.beginningBalance,

                    beginningBalanceSource,
                    beginningBalanceError,

                    rawLoanReleaseData: raw,
                    }
                  : null,
              ];
            } catch (error) {
              console.error(`Cashbook summary error for ${date}:`, error);

              return [date, null];
            }
          })
        );

        if (isStale()) return;

        const monthData = {};

        entries.forEach(([date, summary]) => {
          monthData[date] = summary;
        });

        setCashbookData(monthData);
      } catch (error) {
        console.error("Error fetching Cashbook month:", error);
        if (!isStale()) setCashbookData({});
      } finally {
        if (!isStale()) setCashbookLoading(false);
      }
    },
    [pictureFee, passbookFee, feesReady]
  );

  useEffect(() => {
    if (activeTab !== "cashbook" && activeTab !== "dcs") return;

    let branchId = null;
    let loId = null;

    if (isLoanOfficer) {
      branchId = currentUser?.designatedBranchId;
      loId = currentUser?._id;
    } else if (isBranchManager) {
      branchId = currentUser?.designatedBranchId;
      loId = selectedLo?._id || null;
    } else if (canSelectBranch) {
      branchId = selectedBranch?._id || null;
      loId = selectedLo?._id || null;
    } else {
      branchId = currentBranch?._id;
      loId = selectedLo?._id || null;
    }

    if (!branchId) {
      setCashbookData({});
      return;
    }

    fetchCashbookMonth(branchId, selectedDate, null);
  }, [
    activeTab,
    selectedDate,
    selectedLo?._id,
    selectedBranch?._id,
    currentBranch?._id,
    currentUser?._id,
    currentUser?.designatedBranchId,
    isLoanOfficer,
    isBranchManager,
    canSelectBranch,
    fetchCashbookMonth,
  ]);

  // ── Main DCS data fetch ──────────────────────────────────────────────────
  const dcsRequestRef = useRef(0);

  useEffect(() => {
    const fetchData = async () => {
      if (!currentUser) return;
      if (
        isAdmin &&
        !selectedBranch &&
        (!branchList || branchList.length === 0)
      ) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setSummaryData(null);

      // Only the latest request may write state (date / branch can change while one is in flight).
      const requestId = ++dcsRequestRef.current;
      const isStale = () => requestId !== dcsRequestRef.current;

      try {
        if (isAdmin && !selectedBranch && branchList?.length > 0) {
          // One request: the server runs every branch (concurrently) and returns only the totals,
          // instead of ~300 sequential browser calls that each returned the full group rows.
          const branchIds = (selectableBranches || []).map((b) => b._id);
          const branchMeta = new Map(
            (selectableBranches || []).map((b) => [b._id, b])
          );
          const branchResults = [];

          if (branchIds.length > 0) {
            const response = await fetchWrapper.post(
              getApiBaseUrl() + "dcs/branches-summary",
              { selected_date: selectedDate, branch_ids: branchIds }
            );

            if (isStale()) return;

            if (!response?.success) {
              throw new Error(response?.message || "Unable to load branch totals");
            }

            (response.branches || []).forEach((item) => {
              const branch = branchMeta.get(item.branchId);
              if (!branch) return;
              branchResults.push({
                branchId: item.branchId,
                branchCode: branch.code || "-",
                branchName: branch.name,
                ...item.totals,
              });
            });
          }
          branchResults.sort((a, b) =>
            (a.branchCode || "").localeCompare(b.branchCode || "")
          );
          setBranchData(branchResults);
          setData([]);
          setTotals(calculateTotals(branchResults));
        } else {
          let branchId = null,
            loId = null;
          if (isLoanOfficer) {
            branchId = currentUser.designatedBranchId;
            loId = currentUser._id;
          } else if (isBranchManager) {
            branchId = currentUser.designatedBranchId;
            loId = selectedLo?._id || null;
          } else if (canSelectBranch) {
            branchId = selectedBranch?._id || null;
            loId = selectedLo?._id || null;
          } else {
            branchId = currentBranch?._id;
            loId = selectedLo?._id || null;
          }

          if (!branchId) {
            setData([]);
            setBranchData([]);
            setTotals(null);
            setSummaryData(null);
            return;
          }

          const params = new URLSearchParams({
            branch_id: branchId,
            selected_date: selectedDate,
          });
          if (loId) params.append("lo_id", loId);

          params.set("_name", "get_daily_collection_sheet_v2");

          const response = await dcsGet(
            getApiBaseUrl() + "dcs?" + params.toString()
          );
          if (isStale()) return;

          fetchSummary(branchId, selectedDate, loId);

          if (response.data?.length > 0) {
            const processed = response.data.map(parseRow);
            const loMap = {};
            processed.forEach((item) => {
              if (!loMap[item.loId])
                loMap[item.loId] = {
                  loId: item.loId,
                  loName: item.loName,
                  groups: [],
                };
              loMap[item.loId].groups.push(item);
            });
            const flat = [];
            Object.values(loMap).forEach((lo) => {
              lo.groups.forEach((group, idx) => {
                flat.push({
                  ...group,
                  groupNo: idx + 1,
                  isFirstInLo: idx === 0,
                  loRowSpan: lo.groups.length,
                });
              });
            });

            setBranchData([]);
            setData(flat);
            setTotals(calculateTotals(flat));
          } else {
            setData([]);
            setBranchData([]);
            setTotals(null);
          }
        }
      } catch (error) {
        if (isStale()) return;
        console.error("Error fetching DCS data:", error);
        toast.error("Error fetching daily collection data");
        setData([]);
        setBranchData([]);
        setTotals(null);
      } finally {
        if (!isStale()) setLoading(false);
      }
    };

    fetchData();
  }, [
    currentUserId,
    designatedBranchId,
    currentBranchId,
    selectedDate,
    selectedLo?._id,
    selectedBranch?._id,
    isAdmin,
    canSelectBranch,
    selectableBranchesKey,
    fetchSummary,
  ]);

  // ── Helpers ──────────────────────────────────────────────────────────────
  const getBranchName = () => {
    if (isLoanOfficer || isBranchManager) {
      return (
        currentUser?.designatedBranch?.name ||
        currentUser?.designatedBranchName ||
        "Branch"
      );
    }

    if (isAdmin) {return selectedBranch?.name || "All Branches";}
    if (isAreaManager) {return selectedBranch?.name || "Select a Branch";}

    return currentBranch?.name || "Branch";
  };

  const handleDateChange = (e) => {
    dateTouchedRef.current = true;
    setCashbookData({});
    setSelectedDate(e.target.value);
  };

  const handleLoChange = (lo) => setSelectedLo(lo);
  const handleBranchChange = (branch) => {
    setSelectedBranch(branch);
    setCashbookData({});
    setLoanOfficers([]);
    setSelectedLo(null);
    setSummaryData(null);
    setActiveTab("dcs");
    if (branch) setBranchData([]);
    else setData([]);
  };

  const hasDetailData = data?.length > 0;
  const hasBranchData = branchData?.length > 0;

  // ── Action handlers (delegate to utility files) ───────────────────────────
  const handleExport = () =>
    exportDCSExcel({
      data,
      branchData,
      totals,
      summaryData,
      selectedDate,
      getBranchName,
      isAdmin,
      selectedBranch,
      currentBranch,
    });

  const handlePrint = () =>
    printDCS({
      data,
      branchData,
      totals,
      summaryData,
      selectedDate,
      getBranchName,
      selectedLo,
      isLoanOfficer,
      currentUser,
    });

  // ── Tab button ───────────────────────────────────────────────────────────
  const TabBtn = ({ id, label, icon: Icon }) => (
    <button
      onClick={() => setActiveTab(id)}
      className={`flex flex-shrink-0 items-center space-x-1.5 px-4 py-2.5 text-sm whitespace-nowrap font-medium border-b-2 transition-colors ${
        activeTab === id
          ? "border-teal-500 text-teal-600"
          : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
      }`}
    >
      <Icon className="w-4 h-4" />
      <span>{label}</span>
    </button>
  );

  // ── Render ───────────────────────────────────────────────────────────────
  // After the first load, keep the page mounted behind the spinner. Unmounting it on every date / branch change
  // remounted every child and re-ran all of their fetches (SummaryPanel called other-income / other-receipts twice).
  const [pageReady, setPageReady] = useState(false);
  useEffect(() => {
    if (!loading) setPageReady(true);
  }, [loading]);
  const showPage = pageReady || !loading;

  return (
    <Layout header={false} noPad={true}>
      {loading && <Spinner />}
      {showPage && (
        <div
          className="h-[calc(100vh-64px)] flex flex-col bg-gray-50"
          style={loading ? { display: "none" } : undefined}
        >
          {/* ── Header ── */}
          <div className="bg-white px-6 py-4 shadow-sm border-b border-gray-200 flex-shrink-0">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center space-x-3">
                <FileSpreadsheet className="w-8 h-8 text-teal-600" />
                <div>
                  <h1 className="text-xl font-bold text-gray-800">
                    Daily Collection Sheet
                  </h1>
                  <p className="text-sm text-gray-500">
                    {isLoanOfficer
                      ? "View your daily collection report"
                      : "Daily collection reports by loan officer"}
                  </p>
                </div>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={handlePrint}
                  disabled={!hasDetailData && !hasBranchData}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print</span>
                </button>
                <button
                  onClick={handleExport}
                  disabled={!hasDetailData && !hasBranchData}
                  className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex items-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Excel</span>
                </button>
              </div>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-4 bg-gray-50 rounded-lg p-4">
              <div className="flex items-center space-x-2">
                <Calendar className="w-4 h-4 text-gray-600" />
                <span className="text-sm font-medium text-gray-700">Date:</span>
                <input
                  type="date"
                  value={selectedDate}
                  max={moment().format("YYYY-MM-DD")}
                  onChange={handleDateChange}
                  className="bg-white border border-gray-300 text-gray-900 text-sm rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 h-10 px-3 w-40"
                />
              </div>

              {canSelectBranch && (
                <div className="flex items-center space-x-2">
                  <Building2 className="w-4 h-4 text-gray-600" />
                  <span className="text-sm font-medium text-gray-700">
                    Branch:
                  </span>
                  <div className="w-52">
                    <Select
                      options={
                        selectableBranches.map((b) => ({
                          ...b,
                          value: b._id,
                          label: b.name,
                        })) || []
                      }
                      value={
                        selectedBranch
                          ? {
                              ...selectedBranch,
                              value: selectedBranch._id,
                              label: selectedBranch.name,
                            }
                          : null
                      }
                      styles={selectStyles}
                      components={{ DropdownIndicator }}
                      onChange={handleBranchChange}
                      isClearable={isAdmin}
                      placeholder={isAdmin ? "All Branches" : "Select a Branch"}
                      menuPortalTarget={
                        typeof document !== "undefined" ? document.body : null
                      }
                      menuPosition="fixed"
                    />
                  </div>
                </div>
              )}

              {(isBranchManager || (canSelectBranch && selectedBranch)) && (
                <div className="flex items-center space-x-2">
                  <User className="w-4 h-4 text-gray-600" />
                  <span className="text-sm font-medium text-gray-700">
                    Loan Officer:
                  </span>
                  <div className="w-48">
                    <Select
                      options={[
                        { value: "", label: "All Loan Officers", _id: null },
                        ...loanOfficers,
                      ]}
                      value={selectedLo}
                      styles={selectStyles}
                      components={{ DropdownIndicator }}
                      onChange={handleLoChange}
                      isClearable
                      placeholder="All Loan Officers"
                      menuPortalTarget={
                        typeof document !== "undefined" ? document.body : null
                      }
                      menuPosition="fixed"
                    />
                  </div>
                </div>
              )}

              {!canSelectBranch && (
                <div className="flex items-center space-x-2 ml-auto">
                  <Building2 className="w-4 h-4 text-gray-600" />
                  <span className="text-sm text-gray-600">
                    Branch:{" "}
                    <span className="font-semibold">{getBranchName()}</span>
                  </span>
                  {isLoanOfficer && (
                    <span className="text-sm text-gray-500 ml-2">
                      | LO:{" "}
                      <span className="font-semibold">
                        {currentUser?.firstName} {currentUser?.lastName}
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {!isAdminAllBranches && (!isAreaManager || selectedBranch) && (
              <div className="flex space-x-1 mt-3 border-b border-gray-200 overflow-x-auto">
                <TabBtn id="dcs" label="DCS Table" icon={FileSpreadsheet} />

                <TabBtn
                  id="other-receipts"
                  label="Other Receipts & Payments Summary"
                  icon={BookOpen}
                />

                <TabBtn
                  id="management-expenses"
                  label="Management Expenses"
                  icon={FileSpreadsheet}
                />

                <TabBtn id="transaction" label="Transaction" icon={BookOpen} />

                <TabBtn id="cashbook" label="Cashbook" icon={BookOpen} />

                <TabBtn id="mis" label="MIS" icon={FileSpreadsheet} />

                <TabBtn
                  id="cash-in-bank"
                  label="Cash in Bank"
                  icon={FileSpreadsheet}
                />

                <TabBtn id="cbhb" label="CBHB" icon={FileSpreadsheet} />

                <TabBtn id="payroll" label="Payroll" icon={FileSpreadsheet} />

                <TabBtn
                  id="fundtransfer"
                  label="Fund Transfer"
                  icon={FileSpreadsheet}
                />

                <TabBtn
                  id="other-income-misc"
                  label="Other Income - Misc Income"
                  icon={FileSpreadsheet}
                />

                <TabBtn
                  id="wtax-ee-er"
                  label="WTax, EE & ER"
                  icon={FileSpreadsheet}
                />
              </div>
            )}
          </div>

          {/* ── Content ── */}
          <div className="flex-1 overflow-auto min-h-0">
            {activeTab === "dcs" || isAdminAllBranches ? (
              <div className="flex h-full">
                <div className="flex-1 overflow-auto p-6 min-w-0">
                  <DCSTable
                    data={data}
                    branchData={branchData}
                    totals={totals}
                    isAdminAllBranches={isAdminAllBranches}
                    selectedDate={selectedDate}
                  />
                </div>

                {!isAdminAllBranches && (
                  <div className="w-80 flex-shrink-0 border-l border-gray-200 bg-white overflow-y-auto">
                    <div className="p-4">
                      <div className="flex items-center space-x-2 mb-3">
                        <BookOpen className="w-4 h-4 text-teal-600" />
                        <span className="text-sm font-bold text-gray-800">
                          Summary
                        </span>
                        {summaryLoading && (
                          <span className="text-xs text-gray-400 animate-pulse ml-1">
                            Loading…
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 mb-3">
                        {getBranchName()} —{" "}
                        {moment(selectedDate).format("MMM D, YYYY")} (
                        {moment(selectedDate).format("ddd")})
                      </div>

                      <SummaryPanel
                        summaryData={
                          summaryData
                            ? {
                                ...summaryData,
                                rcpt_csf:
                                  totals?.csfCollection ?? summaryData.rcpt_csf,
                              }
                            : summaryData
                        }
                        dcsTotals={totals}
                        passbookFee={passbookFee}
                        pictureFee={pictureFee}
                        feesReady={feesReady}
                        cashbookRow={selectedCashbookRow}
                        branchId={transactionBranchId}
                        selectedDate={selectedDate}
                        otherIncomeRefreshKey={otherIncomeRefreshKey}
                        monthOtherIncome={sharedOtherIncome}
                        monthOtherReceipts={sharedOtherReceipts}
                        cashbookBeginningBalance={
                          cashbookLoading || sharedCashbookLoading
                            ? null
                            : sharedCashbookBeginningBalance
                        }

                        canEditBeginningBalance={canEditDcsBeginningBalanceRole(currentUser) && Boolean(transactionBranchId) && !selectedLo}
                        onBeginningBalanceSaved={() => {
                          if (!transactionBranchId) return;

                          clearDcsCache();
                          fetchSummary(transactionBranchId, selectedDate, selectedLo?._id || null);
                          fetchCashbookMonth(transactionBranchId, selectedDate, null);
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : activeTab === "other-receipts" ? (
              <div className="p-6">
                <OtherReceiptPayment
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                />
              </div>
            ) : activeTab === "management-expenses" ? (
              <div className="p-6">
                <MngtExpenses
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                />
              </div>
            ) : activeTab === "transaction" ? (
              <div className="p-6">
                <TransactionPanel
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                  onOtherIncomeChanged={() => {
                    setOtherIncomeRefreshKey((previous) => previous + 1);

                    if (!transactionBranchId) return;

                    clearDcsCache();
                    fetchSummary(transactionBranchId, selectedDate, selectedLo?._id || null);
                    fetchCashbookMonth(transactionBranchId, selectedDate, null);
                  }}
                />
              </div>
            ) : activeTab === "cashbook" ? (
              <div className="p-6">
                {!feesReady ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                    Transaction fee settings are unavailable.
                    Cashbook calculations cannot be displayed.
                  </div>
                ) : (
                <Cashbook
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                  cashbookData={cashbookData}
                  loading={cashbookLoading || sharedCashbookLoading}
                  otherIncomeRefreshKey={otherIncomeRefreshKey}
                      rows={sharedCashbookRows}
              />
              )}
            </div>
            ) : activeTab === "mis" ? (
              <div className="p-6">
                <MIS
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                />
              </div>
            ) : activeTab === "cash-in-bank" ? (
              <div className="p-6">
                <CashInBank
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                  canEdit={isAdmin || isBranchManager || isDcsSupervisor(currentUser)}
                />
              </div>
            ) : activeTab === "cbhb" ? (
              <div className="p-6">
                <CBHB
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                />
              </div>
            ) : activeTab === "payroll" ? (
              <div className="p-6">
                {(isAdmin || isBranchManager) && transactionBranchId ? (
                  <Payroll
                    branchId={transactionBranchId}
                    branchName={getBranchName()}
                    currentUser={currentUser}
                    selectedDate={selectedDate}
                  />
                ) : (
                  <div className="rounded-lg border border-yellow-200 bg-yellow-50 p-6">
                    <h3 className="text-lg font-semibold text-yellow-800">
                      {isAdmin && !transactionBranchId
                        ? "Please Select a Branch"
                        : "Payroll Access Restricted"}
                    </h3>

                    <p className="mt-2 text-sm text-yellow-700">
                      {isAdmin && !transactionBranchId
                        ? "Please select a branch from the Branch filter above to view or edit its payroll."
                        : "Only Administrators and Branch Managers can manually enter and edit payroll."}
                    </p>
                  </div>
                )}
              </div>
            ) : activeTab === "fundtransfer" ? (
              <div className="p-6">
                <FundTransfer
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                />
              </div>
            ) : activeTab === "other-income-misc" ? (
              <div className="p-6">
                <OtherIncomeMiscIncome
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                />
              </div>
            ) : activeTab === "wtax-ee-er" ? (
              <div className="p-6">
                <WTaxEEER
                  branchId={transactionBranchId}
                  selectedDate={selectedDate}
                />
              </div>
            ) : null}
          </div>
        </div>
      )}
    </Layout>
  );
};

export default DailyCollectionSheet;