import { useEffect, useMemo } from "react";

export const useCashbook = ({
  selectedDate,
  cashbookData = {},
  loading = false,
  onBeginningBalanceCalculated,
  transactions = [],
  otherIncomeTransactions = [],
  otherReceiptsTransactions = [],
}) => {
// CASHBOOK TRANSACTION CODE FORMATTER
// =========================================================

const formatTransactionCodes = (codes) => {
  if (!Array.isArray(codes) || codes.length === 0) {
    return "";
  }

  const uniqueCodes = [
    ...new Set(
      codes
        .map((value) => {
          const text = String(value ?? "").trim();
          const match = text.match(/^(\d{1,3})(?=\D|$)/);

          return match
            ? match[1].padStart(3, "0")
            : "";
        })
        .filter(Boolean)
    ),
  ];

  return uniqueCodes.join(" / ");
};

const emptyRow = (day) => ({
  day,

  /* RECEIPTS / DEBIT */
  description: "",
  receiptTransactionCodes: "",
  paymentTransactionCodes: "",

  beginningBalance: 0,
  mcbuCollection: 0,
  csfCollection: 0,

  regularLoanCollection: 0,
  otherLoanCollection: 0,
  weekly12Collection: 0,

  staffCbuCollection: 0,
  cashbondCollection: 0,
  salaryAdvanceCollection: 0,
  membershipFee: 0,

  lrfCollection: 0,
  cbhbCollection: 0,
  cbhbAdditional: 0,
  cbhbOther: 0,
  otherIncomePicture: 0,

  withholdingTax: 0,
  mcbuUnclaimReturn: 0,

  // LOR CSF In / DCS Other Income CSF W/o Agent (12c)
  csfIn: 0,

  receiptFundTransfer: 0,
  otherIncome: 0,
  otherReceipts: 0,
  bankWithdrawal: 0,

  /* PAYMENTS / CREDIT */
  managementExpenses: 0,

  regularLoanReleasePersons: 0,
  regularLoanReleasePrincipal: 0,

  otherLoanReleasePersons: 0,
  otherLoanReleasePrincipal: 0,

  mcbuWithdrawal: 0,
  csfWithdrawal: 0,

  mcbuReturnPersons: 0,
  mcbuReturnAmount: 0,
  csfReturnAmount: 0,

  staffCbuWithdrawal: 0,
  cashbondRefund: 0,
  salaryAdvanceRelease: 0,

  managementCostExpenses: 0,
  cbhbDisbursement: 0,

  unclaimReturnOut: 0,
  rebatesLoan: 0,
  otherPayment: 0,

    paymentFundTransfer: 0,
    bankDeposit: 0,
  });

  // =========================================================
  // OTHER RECEIPT MATCHING
  // Same enabled transactions as Other Receipts Summary
  // =========================================================

  const normalize = (value) =>
    String(value || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");

  const CASHBOOK_OTHER_RECEIPT_COLUMNS = [
    {
      code: "013",
      aliases: [
        "Motorcycle Advance",
        "Motor Loan Principal Collection",
      ],
    },
    {
      code: "014",
      aliases: [
        "Special Advance",
        "Special Advance Collection",
      ],
    },
    {
      code: "015",
      aliases: [
        "Cash Advance to Staff",
        "Cash Advance Collection",
      ],
    },
    {
      code: "016",
      aliases: [
        "Other Receivable",
        "Others/Account Receivables",
      ],
    },
    {
      code: "017",
      aliases: ["Office Rental Deposit"],
    },
    {
      code: "030",
      aliases: [
        "Staff Benevolent Fund (SBF)",
        "Staff Benevolent Fund",
      ],
    },
    {
      aliases: [
        "Accounts Payable (Payroll A/C)",
        "Accounts Payable - Payroll A/c",
      ],
    },
    {
      aliases: [
        "Accounts Payable (Others)",
        "Accounts Payable - Others",
      ],
    },
    {
      code: "033",
      aliases: [
        "Accrued Expenses (Picture Collection)",
        "Picture Collection",
      ],
    },
    {
      code: "048",
      aliases: [
        "Recovered from Bad debt Accounts Collection",
        "Recoverable from Badept Accounts",
        "Recoverable from Bad Debt Accounts",
        "Recovered from Bad Debt Accounts Collection",
      ],
    },
    {
      code: "052",
      aliases: [
        "Interest on Borrowed Funds / Investment Capital",
        "Borrowed Fund Accounts",
      ],
    },
  ];

  const isIncludedOtherReceipt = (item) => {
    const category = normalize(item?.category);
    const code = String(item?.code || "").trim();

    const accountTitle = normalize(
      item?.account_title ||
        item?.accountTitle ||
        ""
    );

    if (
      category !== "other receipts" &&
      code !== "048"
    ) {
      return false;
    }

    return CASHBOOK_OTHER_RECEIPT_COLUMNS.some(
      (column) => {
        if (
          column.code &&
          code === String(column.code)
        ) {
          return true;
        }

        return (column.aliases || []).some(
          (alias) =>
            normalize(alias) === accountTitle
        );
      }
    );
  };

  // =========================================================

  const selected = selectedDate
    ? new Date(`${selectedDate}T00:00:00`)
    : new Date();

  const year = selected.getFullYear();
  const monthIndex = selected.getMonth();

  const month = selected
    .toLocaleDateString("en-US", {
      month: "long",
    })
    .toUpperCase();

  const calculateTotalReceipts = (row) => {
    return (
      Number(row.beginningBalance || 0) +
      Number(row.mcbuCollection || 0) +
      Number(row.csfCollection || 0) +
      Number(row.regularLoanCollection || 0) +
      Number(row.otherLoanCollection || 0) +
      Number(row.weekly12Collection || 0) +
      Number(row.staffCbuCollection || 0) +
      Number(row.cashbondCollection || 0) +
      Number(row.salaryAdvanceCollection || 0) +
      Number(row.membershipFee || 0) +
      Number(row.lrfCollection || 0) +
      Number(row.cbhbCollection || 0) +
      Number(row.cbhbAdditional || 0) +
      Number(row.cbhbOther || 0) +
      Number(row.otherIncomePicture || 0) +
      Number(row.withholdingTax || 0) +
      Number(row.mcbuUnclaimReturn || 0) +
      Number(row.csfIn || 0) +
      Number(row.receiptFundTransfer || 0) +
      Number(row.otherIncome || 0) +
      Number(row.otherReceipts || 0) +
      Number(row.bankWithdrawal || 0)
    );
  };

  const calculateTotalPayments = (row) => {
    return (
      Number(row.regularLoanReleasePrincipal || 0) +
      Number(row.otherLoanReleasePrincipal || 0) +
      Number(row.mcbuWithdrawal || 0) +
      Number(row.csfWithdrawal || 0) +
      Number(row.mcbuReturnAmount || 0) +
      Number(row.csfReturnAmount || 0) +
      Number(row.staffCbuWithdrawal || 0) +
      Number(row.cashbondRefund || 0) +
      Number(row.salaryAdvanceRelease || 0) +
      Number(row.managementCostExpenses || 0) +
      Number(row.cbhbDisbursement || 0) +
      Number(row.unclaimReturnOut || 0) +
      Number(row.rebatesLoan || 0) +
      Number(row.otherPayment || 0) +
      Number(row.paymentFundTransfer || 0) +
      Number(row.bankDeposit || 0)
    );
  };

  const rows = useMemo(() => {
    const result = [];

    const selectedDay = selected.getDate();

    for (let day = 1; day <= selectedDay; day++) {
      const date = new Date(year, monthIndex, day);

      const dayOfWeek = date.getDay();

      // Skip Sunday and Saturday
      if (dayOfWeek === 0 || dayOfWeek === 6) {
        continue;
      }

      const dateKey =
        `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

      const summary = cashbookData[dateKey];

      let staffCbuCollection = 0;
      let cashbondCollection = 0;
      let salaryAdvanceCollection = 0;
      let receiptFundTransfer = 0;
      let paymentFundTransfer = 0;
      let otherReceiptsTotal = 0;
      let withholdingTax = 0;
      let managementExpensesTotal = 0;
      let cbhbDisbursementTotal = 0;
      let otherIncomeBankDeposit = 0;
      let otherIncomeBankWithdrawal = 0;
      let otherIncomePenalty = 0;
      let otherIncomeExcessRemittance = 0;
      let otherIncomePassbook = 0;

      otherReceiptsTransactions.forEach((transaction) => {
          const transactionDate = String(
              transaction?.transaction_date || ""
          ).slice(0, 10);

          if (transactionDate !== dateKey) {
              return;
          }

          const amount = Number(transaction?.amount || 0);

          if (!Number.isFinite(amount) || amount <= 0) {
              return;
          }

          switch (transaction.transaction_type) {
              case "staff_cbu_collection":
                  staffCbuCollection += amount;
                  break;

              case "staff_cashbond_collection":
                  cashbondCollection += amount;
                  break;

              case "staff_loan_collection":
                  salaryAdvanceCollection += amount;
                  break;

              case "staff_sbf_utility_collection":
              case "mpl_contribution":
              case "sss_contribution":
              case "ap_payroll":
                  otherReceiptsTotal += amount;
                  break;

              default:
                  break;
          }
      });

      otherIncomeTransactions.forEach((transaction) => {
          const transactionDate = String(
              transaction?.transaction_date || ""
          ).slice(0, 10);

          if (transactionDate !== dateKey) {
              return;
          }

          const amount = Number(transaction?.amount || 0);

          if (!Number.isFinite(amount) || amount <= 0) {
              return;
          }

          switch (transaction.transaction_type) {

            case "penalty":
                otherIncomePenalty += amount;
                break;

            case "excess_remittance":
                otherIncomeExcessRemittance += amount;
                break;

            case "passbook":
            case "passbook_new_client":
            case "passbook_replacement":
                otherIncomePassbook += amount;
                break;

            case "bank_deposit":
                otherIncomeBankDeposit += amount;
                break;

            case "bank_withdrawal":
                otherIncomeBankWithdrawal += amount;
                break;

            default:
                break;
        }
      });

      const receiptCodes = [];
      const paymentCodes = [];


      transactions.forEach((transaction) => {
        const transactionDate = String(
          transaction?.transaction_date ||
          transaction?.date ||
          ""
        ).slice(0, 10);

        if (transactionDate !== dateKey) {
          return;
        }

        const items =
          transaction?.dcs_transaction_items ||
          transaction?.items ||
          [];

        items.forEach((item) => {
          const category = String(
            item?.category || ""
          )
            .trim()
            .toLowerCase();

          const rawCode = String(
            item?.code || ""
          ).trim();

          const codeMatch = rawCode.match(/^(\d{1,3})(?=\D|$)/);

          const code = codeMatch
            ? codeMatch[1].padStart(3, "0")
            : rawCode;

          const accountTitle = String(
            item?.account_title ||
            item?.accountTitle ||
            ""
          )
            .trim()
            .toLowerCase();

          const amount = Number(item?.amount || 0);

          if (!Number.isFinite(amount) || amount <= 0) {
            return;
          }

          // =========================================================
          // AUTOMATIC RECEIPT TRANSACTION CODES
          // =========================================================

          if (
            code &&
            (
              category === "other receipts" ||
              category === "other income"
            )
          ) {
            receiptCodes.push(code);
          }

          // =========================================================
          // AUTOMATIC PAYMENT TRANSACTION CODES
          // =========================================================

          if (
            code &&
            (
              category === "management expenses" ||
              category === "other payments"
            )
          ) {
            paymentCodes.push(code);
          }

          // Existing Management Expenses calculation
          if (category === "management expenses") {
            managementExpensesTotal += amount;
          }

          // CBHB TOTAL DISBURSEMENT
          // Transaction > Other Payments > Code 023
          if (
            category === "other payments" &&
            code === "023"
          ) {
            cbhbDisbursementTotal += amount;
          }

          if (isIncludedOtherReceipt(item)) {
            otherReceiptsTotal += amount;
          }

          if (
            category === "other receipts" &&
            code === "028" &&
            accountTitle === "staff cbu collection"
          ) {
            staffCbuCollection += amount;
          }

          if (
            category === "other receipts" &&
            code === "029" &&
            accountTitle === "staff cashbond collection"
          ) {
            cashbondCollection += amount;
          }

          if (
            category === "other receipts" &&
            code === "012" &&
            accountTitle === "salary advance"
          ) {
            salaryAdvanceCollection += amount;
          }

          if (
              category === "other receipts" &&
              code === "036" &&
              accountTitle === "fund transfer (receiver)"
          ) {
              receiptFundTransfer += amount;
          }

          if (
              category === "other payments" &&
              code === "036" &&
              accountTitle === "fund transfer (giver)"
          ) {
              paymentFundTransfer += amount;
          }

          if (
            category === "management expenses" &&
            code === "055" &&
            (
              accountTitle === "employers contribution (er)" ||
              accountTitle === "employers contribution (ee)" ||
              accountTitle === "witheld tax"
            )
          ) {
            withholdingTax += amount;
          }

        });
      });

    result.push({
        ...emptyRow(day),

        date,
        dateKey,

        dayName: date.toLocaleDateString("en-US", {
          weekday: "long",
        }),

        receiptTransactionCodes: formatTransactionCodes(receiptCodes),
        paymentTransactionCodes: formatTransactionCodes(paymentCodes),

        beginningBalance: summary?.beginningBalance ?? 0,
        mcbuCollection: summary?.rcptMcbu ?? 0,
        csfCollection: summary?.rcptCsf ?? 0,
        managementCostExpenses: managementExpensesTotal,
        cbhbDisbursement: cbhbDisbursementTotal,

        regularLoanCollection: summary?.rcptRegularLoan ?? 0,
        otherLoanCollection: summary?.rcptOtherLoan ?? 0,
        weekly12Collection: summary?.rcptWeekly12 ?? 0,

        regularLoanReleasePersons:
          Number(summary?.regularLoanReleasePersons) || 0,

        regularLoanReleasePrincipal:
          Number(summary?.regularLoanReleasePrincipal) || 0,

        otherLoanReleasePersons:
          Number(summary?.otherLoanReleasePersons) || 0,

        otherLoanReleasePrincipal:
          Number(summary?.otherLoanReleasePrincipal) || 0,

        mcbuWithdrawal:
          Number(summary?.payMcbuWithdrawal) || 0,

        csfWithdrawal:
          Number(summary?.payCsfWithdrawal) || 0,

        mcbuReturnPersons:
          Number(summary?.payMcbuReturnNo) || 0,

        mcbuReturnAmount:
          Math.round(
            (
              (Number(summary?.payMcbuReturn) || 0) -
              (Number(summary?.payCsfReturn) || 0)
            ) * 100
          ) / 100,

        csfReturnAmount:
          Number(summary?.payCsfReturn) || 0,

        staffCbuCollection,
        cashbondCollection,
        salaryAdvanceCollection,
        membershipFee: summary?.rcptAdminFees ?? 0,
        lrfCollection: summary?.rcptLrf ?? 0,
        cbhbCollection: summary?.rcptCbhb ?? 0,
        cbhbAdditional: summary?.rcptAddHospi ?? 0,

        cbhbOther:
          (Number(summary?.admissionNo || 0) * 50) +
          otherIncomePassbook,

        otherIncomePicture:
          Number(summary?.rcptOtherReceiptsPicture || 0),

        withholdingTax,

        mcbuUnclaimReturn:
            Number(summary?.rcptMcbuUnclaimedIn) || 0,

        unclaimReturnOut:
            Number(summary?.payMcbuUnclaimedOut) || 0,

        csfIn:
          Number(summary?.rcptOtherIncomeCsf) || 0,

        receiptFundTransfer:
            Number(summary?.rcptFundTransferIn) || 0,

        paymentFundTransfer,

        otherIncome:
          Number(summary?.rcptOtherIncome || 0) +
          otherIncomePenalty +
          otherIncomeExcessRemittance,

        otherReceipts: otherReceiptsTotal,
        rebatesLoan: summary?.payRebates ?? 0,

        bankWithdrawal:
          Number(summary?.rcptBankWithdrawal || 0) +
          otherIncomeBankWithdrawal,

          bankDeposit:
          Number(summary?.payBankDeposits || 0) +
          otherIncomeBankDeposit,

        otherPayment: summary?.payOtherPayments ?? 0,

      });
    }

    let previousClosingBalance = null;

    result.forEach((row, index) => {
      const source = cashbookData[row.dateKey];

      const sourceType = String(
        source?.beginningBalanceSource || ""
      ).toLowerCase();

      const isFirstWorkingDay = index === 0;

      if (
        isFirstWorkingDay ||
        previousClosingBalance === null ||
        sourceType === "manual"
      ) {
        row.beginningBalance = Number(
          source?.beginningBalance || 0
        );
      } else {
        row.beginningBalance = previousClosingBalance;
      }

      const totalReceipts = calculateTotalReceipts(row);
      const totalPayments = calculateTotalPayments(row);

      previousClosingBalance =
        Math.round(
          (totalReceipts - totalPayments) * 100
        ) / 100;
    });

    return result;
  }, [
      selectedDate,
      year,
      monthIndex,
      cashbookData,
      transactions,
      otherIncomeTransactions,
      otherReceiptsTransactions,
  ]);

  const selectedDayBeginningBalance = useMemo(() => {
      if (loading || !selectedDate) {
          return null;
      }

      const selectedRow = rows.find(
          (row) => row.dateKey === selectedDate
      );

      if (!selectedRow) {
          return null;
      }

      if (!cashbookData[selectedDate]) {
          return null;
      }

      const amount = Number(selectedRow.beginningBalance);

      return Number.isFinite(amount) ? amount : null;
  }, [rows, selectedDate, cashbookData, loading]);

  useEffect(() => {
      if (typeof onBeginningBalanceCalculated !== "function") {
          return;
      }

      onBeginningBalanceCalculated(
          selectedDayBeginningBalance
      );
  }, [
      selectedDayBeginningBalance,
      onBeginningBalanceCalculated,
  ]);
  return {
    rows,
    calculateTotalReceipts,
    calculateTotalPayments,
    selectedDayBeginningBalance,
    month,
    year,
  };
};

export default useCashbook;