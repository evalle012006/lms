//src/components/transactions/daily-collection-sheet/Cashbook.js
import React, { useRef } from "react";
import { Printer } from "lucide-react";
import { calculateCashbookReceipts, calculateCashbookPayments, calculateClosingBalance, } from "@/lib/dcs-calculations";

const money = (value) => {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(Number(value))
  ) {
    return "Unavailable";
  }

  const number = Number(value);

  return number.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const Cashbook = ({ branchId, selectedDate, cashbookData = {},
  loading = false, otherIncomeRefreshKey = 0, onBeginningBalanceCalculated, rows = [],
}) => {
  const cashbookPrintRef = useRef(null);

  const handlePrintCashbook = () => {
    const content = cashbookPrintRef.current;

    if (!content) return;

    const sourceTable = content.querySelector(".cashbook-table");
    const sourceHeader = content.querySelector(".cashbook-header");

    if (!sourceTable || !sourceHeader) {
      alert("Cashbook data is not available for printing.");
      return;
    }

    // Get the existing Receipts and Payments column counts.
    const receiptsHeader = sourceTable.querySelector(
      ".cb-receipts-title"
    );

    const paymentsHeader = sourceTable.querySelector(
      ".cb-payments-title"
    );

    if (!receiptsHeader || !paymentsHeader) {
      alert("Cashbook column headers are unavailable.");
      return;
    }

    const receiptColumns = receiptsHeader.colSpan;
    const paymentColumns = paymentsHeader.colSpan;
    const totalColumns = receiptColumns + paymentColumns;

    // Create a separate table for each printed page.
    const createPrintTable = (side) => {
      const table = sourceTable.cloneNode(true);
      const isReceipts = side === "receipts";

      const selectedColumns = isReceipts
        ? Array.from(
            { length: receiptColumns },
            (_, index) => index
          )
        : [
            0,
            1,
            ...Array.from(
              { length: paymentColumns },
              (_, index) => receiptColumns + index
            ),
          ];

      const selectedSet = new Set(selectedColumns);

      Array.from(table.rows).forEach((row) => {
        // Rebuild the main Receipts / Payments heading.
        if (row.classList.contains("cb-main-group")) {
          const heading = row.querySelector(
            isReceipts
              ? ".cb-receipts-title"
              : ".cb-payments-title"
          );

          const newHeading = heading.cloneNode(true);

          newHeading.colSpan = selectedColumns.length;

          row.replaceChildren(newHeading);

          return;
        }

        // Preserve the Weekly and Monthly Total labels.
        const isTotalRow =
          row.classList.contains("cb-total-row") ||
          row.classList.contains("cb-monthly-total");

        const originalCells = Array.from(row.cells);

        let columnIndex = 0;

        originalCells.forEach((cell, cellIndex) => {
          const span = cell.colSpan || 1;

          let retainedColumns = 0;

          for (
            let index = columnIndex;
            index < columnIndex + span;
            index++
          ) {
            if (
              index < totalColumns &&
              selectedSet.has(index)
            ) {
              retainedColumns++;
            }
          }

          columnIndex += span;

          if (retainedColumns === 0) {
            cell.remove();
          } else {
            cell.colSpan = retainedColumns;

            if (
              !isReceipts &&
              isTotalRow &&
              cellIndex === 0
            ) {
              cell.style.textAlign = "left";
            }
          }
        });
      });

      return table.outerHTML;
    };

    const receiptsTable = createPrintTable("receipts");
    const paymentsTable = createPrintTable("payments");

    // Preserve the existing Cashbook colors and styles.
    const originalStyles = Array.from(
      content.querySelectorAll("style")
    )
      .map((style) => style.outerHTML)
      .join("");

    const headerHTML = sourceHeader.outerHTML;

    const printWindow = window.open(
      "",
      "_blank",
      "width=1400,height=900"
    );

    if (!printWindow) {
      alert("Please allow pop-ups to print the Cashbook.");
      return;
    }

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="UTF-8" />

          <title>Cashbook - ${month} ${year}</title>

          ${originalStyles}

          <style>
            @page {
              size: 13in 8.5in;
              margin: 5mm;
            }

            * {
              box-sizing: border-box;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }

            html,
            body {
              margin: 0;
              padding: 0;
              background: white;
              font-family: Arial, Helvetica, sans-serif;
            }

            .cashbook-print-page {
              width: 100%;
            }

            .cashbook-print-page + .cashbook-print-page {
              break-before: page;
              page-break-before: always;
            }

            .cashbook-header {
              text-align: center;
              padding: 0 0 12px !important;
              border: none !important;
            }

            .cashbook-company {
              font-size: 20px !important;
              margin: 0 !important;
            }

            .cashbook-title {
              font-size: 24px !important;
              font-weight: 900 !important;
            }

            .cashbook-period {
              display: flex;
              justify-content: center;
              gap: 24px;
              font-size: 12px !important;
            }

            .cashbook-period strong {
              font-size: 14px !important;
            }

            .cashbook-table {
              width: 100% !important;
              min-width: 0 !important;
              max-width: 100% !important;
              table-layout: fixed !important;
              border-collapse: collapse !important;
              font-size: 9px !important;
              transform: none !important;
            }

            .cashbook-table th,
            .cashbook-table td {
              min-width: 0 !important;
              max-width: none !important;
              width: auto !important;
              height: auto !important;
              padding: 2px 1px !important;
              border: 0.6px solid #111 !important;
              white-space: normal !important;
              overflow-wrap: anywhere;
              vertical-align: middle;
              position: static !important;
            }

            .cashbook-table th {
              font-size: 7px !important;
              line-height: 1.1 !important;
              text-align: center;
            }

            .cashbook-table td {
              font-size: 8px !important;
              line-height: 1.1 !important;
            }

            .cashbook-table thead {
              position: static !important;
              display: table-header-group !important;
            }

            .cashbook-table tr {
              break-inside: avoid;
              page-break-inside: avoid;
            }

            .cb-main-group th {
              font-size: 13px !important;
              height: 25px !important;
              font-weight: bold !important;
            }

            .cb-total-row td {
              font-weight: bold !important;
              color: #dc2626 !important;
            }

            .cb-monthly-total td {
              font-weight: 900 !important;
              border-top: 3px double #111 !important;
              border-bottom: 3px double #111 !important;
            }

            .cashbook-print-footer {
              margin-top: 10px;
              text-align: right;
              font-size: 10px;
              color: #555;
            }

            .cb-scroll-note,
            .cashbook-print-actions {
              display: none !important;
            }
          </style>
        </head>

        <body>

          <!-- PAGE 1: RECEIPTS / DEBIT -->

          <section class="cashbook-print-page">

            ${headerHTML}

            ${receiptsTable}

            <div class="cashbook-print-footer">
              Receipts / Debit
            </div>

          </section>

          <!-- PAGE 2: PAYMENTS / CREDIT -->

          <section class="cashbook-print-page">

            ${headerHTML}

            ${paymentsTable}

            <div class="cashbook-print-footer">
              Payments / Credit
            </div>

          </section>

        </body>
      </html>
    `);

    printWindow.document.close();

    printWindow.onafterprint = () => {
      printWindow.close();
    };

    printWindow.focus();

    setTimeout(() => {
      printWindow.print();
    }, 500);
  };

  const selected = selectedDate
    ? new Date(`${selectedDate}T00:00:00`)
    : new Date();

  const year = selected.getFullYear();

  const month = selected
    .toLocaleDateString("en-US", {
      month: "long",
    })
    .toUpperCase();

  const calculateTotalReceipts = (row) => calculateCashbookReceipts(row);
  const calculateTotalPayments = (row) => calculateCashbookPayments(row);
  const isWeekEnd = (row, index) => {
    const nextRow = rows[index + 1];

    if (row.date.getDay() === 5) {
      return true;
    }

    if (!nextRow) {
      return true;
    }

    return false;
  };

  const sumField = (sourceRows, field) =>
    sourceRows.reduce((total, row) => total + Number(row[field] || 0), 0);

  const renderTotalRow = (sourceRows, label, className = "") => {
    const firstRow = sourceRows[0];
    const lastRow = sourceRows[sourceRows.length - 1];

    const hasUnavailableBalance = sourceRows.some(
      (row) =>
        row.beginningBalanceError ||
        row.beginningBalance === null ||
        row.beginningBalance === undefined ||
        !Number.isFinite(Number(row.beginningBalance))
    );

    const beginningBalance = hasUnavailableBalance
      ? null
      : Number(firstRow?.beginningBalance || 0);

    const operatingReceipts = hasUnavailableBalance
      ? null
      : sourceRows.reduce(
          (sum, row) =>
            sum +
            calculateTotalReceipts(row) -
            Number(row.beginningBalance || 0),
          0
        );

    const totalReceipts = hasUnavailableBalance
      ? null
      : beginningBalance + operatingReceipts;

    const totalPayments = sourceRows.reduce(
      (sum, row) => sum + calculateTotalPayments(row),
      0
    );

    const closingBalance = hasUnavailableBalance
      ? null
      : lastRow
        ? calculateClosingBalance({
            totalReceipts: calculateTotalReceipts(lastRow),
            totalPayments: calculateTotalPayments(lastRow),
          })
        : 0;

    return (
      <tr className={`cb-total-row ${className}`}>
        <td className="cb-sticky cb-total-label" colSpan={3}>
          {label}
        </td>
        <td>{money(beginningBalance)}</td>
        <td>{money(sumField(sourceRows, "mcbuCollection"))}</td>
        <td>{money(sumField(sourceRows, "csfCollection"))}</td>
        <td>{money(sumField(sourceRows, "regularLoanCollection"))}</td>
        <td>{money(sumField(sourceRows, "otherLoanCollection"))}</td>
        <td>{money(sumField(sourceRows, "weekly12Collection"))}</td>
        <td>{money(sumField(sourceRows, "staffCbuCollection"))}</td>
        <td>{money(sumField(sourceRows, "cashbondCollection"))}</td>
        <td>{money(sumField(sourceRows, "salaryAdvanceCollection"))}</td>
        <td>{money(sumField(sourceRows, "membershipFee"))}</td>
        <td>{money(sumField(sourceRows, "lrfCollection"))}</td>
        <td>{money(sumField(sourceRows, "cbhbCollection"))}</td>
        <td>{money(sumField(sourceRows, "cbhbAdditional"))}</td>
        <td>{money(sumField(sourceRows, "cbhbOther"))}</td>
        <td>{money(sumField(sourceRows, "otherIncomePicture"))}</td>
        <td>{money(sumField(sourceRows, "withholdingTax"))}</td>
        <td>{money(sumField(sourceRows, "mcbuUnclaimReturn"))}</td>
        <td>{money(sumField(sourceRows, "csfIn"))}</td>
        <td>{money(sumField(sourceRows, "receiptFundTransfer"))}</td>
        <td>{money(sumField(sourceRows, "otherIncome"))}</td>
        <td>{money(sumField(sourceRows, "otherReceipts") + sumField(sourceRows, "mcbuInterest"))}</td>
        <td>{money(sumField(sourceRows, "bankWithdrawal"))}</td>
        <td className="cb-important">{money(totalReceipts)}</td>
        <td className="cb-expense"></td>
        <td>{sumField(sourceRows, "regularLoanReleasePersons")}</td>
        <td>{money(sumField(sourceRows, "regularLoanReleasePrincipal"))}</td>
        <td>{sumField(sourceRows, "otherLoanReleasePersons")}</td>
        <td>{money(sumField(sourceRows, "otherLoanReleasePrincipal"))}</td>
        <td>{money(sumField(sourceRows, "mcbuWithdrawal"))}</td>
        <td>{money(sumField(sourceRows, "csfWithdrawal"))}</td>
        <td>{sumField(sourceRows, "mcbuReturnPersons")}</td>
        <td>{money(sumField(sourceRows, "mcbuReturnAmount"))}</td>
        <td>{money(sumField(sourceRows, "csfReturnAmount"))}</td>
        <td>{money(sumField(sourceRows, "staffCbuWithdrawal"))}</td>
        <td>{money(sumField(sourceRows, "cashbondRefund"))}</td>
        <td>{money(sumField(sourceRows, "salaryAdvanceRelease"))}</td>
        <td>{money(sumField(sourceRows, "managementCostExpenses"))}</td>
        <td>{money(sumField(sourceRows, "cbhbDisbursement"))}</td>
        <td>{money(sumField(sourceRows, "unclaimReturnOut"))}</td>
        <td>{money(sumField(sourceRows, "rebatesLoan"))}</td>
        <td>{money(sumField(sourceRows, "otherPayment"))}</td>
        <td>{money(sumField(sourceRows, "paymentFundTransfer"))}</td>
        <td>{money(sumField(sourceRows, "bankDeposit"))}</td>
        <td className="cb-important">{money(totalPayments)}</td>
        <td className="cb-closing">{money(closingBalance)}</td>
      </tr>
    );
  };

  return (
    <div className="cashbook-page" ref={cashbookPrintRef}>
      <style>{`
        .cashbook-page {
          width: 100%;
          background: #fff;
          color: #111827;
          font-family: Arial, Helvetica, sans-serif;
        }

        .cashbook-header {
          padding: 16px 20px 12px;
          border-bottom: 1px solid #d1d5db;
          text-align: center;
        }

        .cashbook-company {
          margin: 0;
          font-size: 22px;
          font-weight: 800;
          color: #315f96;
        }

        .cashbook-title {
          margin: 2px 0 10px;
          font-size: 28px;
          line-height: 1;
          font-weight: 900;
          color: #1f2937;
        }

        .cashbook-period {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 40px;
          font-size: 13px;
          font-weight: 700;
        }

        .cashbook-period strong {
          font-size: 17px;
        }

        .cashbook-scroll {
          width: 100%;
          overflow-x: auto;
          overflow-y: auto;
          max-height: calc(100vh - 310px);
          border: 1px solid #111827;
        }

        .cashbook-table {
          width: max-content;
          min-width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          font-size: 10px;
          background: white;
        }

        .cashbook-table th,
        .cashbook-table td {
          min-width: 86px;
          height: 29px;
          padding: 4px 5px;
          border-right: 1px solid #111;
          border-bottom: 1px solid #111;
          text-align: right;
          white-space: nowrap;
        }

        .cashbook-table th {
          text-align: center;
          font-weight: 800;
          white-space: normal;
          line-height: 1.1;
        }

        .cashbook-table thead {
          position: sticky;
          top: 0;
          z-index: 20;
        }

        .cb-main-group th {
          height: 32px;
          font-size: 12px;
          letter-spacing: .3px;
        }

        .cb-receipts-title {
          background: #d9f0ff;
        }

        .cb-payments-title {
          background: #d9f0ff;
        }

        .cb-date {
          min-width: 55px !important;
          width: 55px;
          text-align: center !important;
        }

        .cb-description {
          min-width: 180px !important;
          text-align: left !important;
          background: #fffca8;
        }

        .cb-beginning {
          background: #d8efff;
        }

        .cb-collection {
          background: #d7f8d7;
        }

        .cb-cbu {
          background: #d6efff;
        }

        .cb-special {
          background: #ebe6f1;
        }

        .cb-expense {
          background: #fffca8;
        }

        .cb-payment {
          background: #e8e2ed;
        }

        .cb-bank {
          background: #eef0ff;
        }

        .cb-total-receipts {
          background: #d7efff;
        }

        .cb-total-payments {
          background: #d7efff;
        }

        .cb-closing-column {
          background: #e5e7eb;
        }

        .cb-important {
          font-weight: 900;
          background: #d7efff;
        }

        .cb-closing {
          font-weight: 900;
          background: #f3f4f6;
        }

        .cb-sticky {
          position: sticky;
          left: 0;
          z-index: 10;
          background: white;
        }

        thead .cb-sticky {
          z-index: 30;
        }

        .cb-day-cell {
          text-align: center !important;
          font-weight: 700;
        }

        .cb-description-cell {
          text-align: center !important;
          background: #fffca8;
          font-weight: 700;
          min-width: 180px !important;
        }

        .cb-expense {
          background: #fffca8;
          text-align: center !important;
          font-weight: 700;
          min-width: 180px !important;
        }

        .cb-zero {
          color: #9ca3af;
        }

        .cb-total-row td {
          color: #ef4444;
          font-weight: 800;
          font-style: italic;
          border-top: 2px solid #111;
          border-bottom: 2px solid #111;
          background: #fff;
        }

        .cb-total-row .cb-important {
          background: #f9fafb;
        }

        .cb-total-label {
          text-align: left !important;
          color: #ef4444 !important;
          min-width: 235px !important;
        }

        .cb-monthly-total td {
          border-top: 3px double #111;
          border-bottom: 3px double #111;
          font-weight: 900;
        }

        .cb-scroll-note {
          padding: 8px 14px;
          font-size: 11px;
          color: #6b7280;
          background: #f9fafb;
          border: 1px solid #e5e7eb;
          border-top: 0;
        }

        @media print {
          .cashbook-scroll {
            overflow: visible;
            max-height: none;
            border: 0;
          }

          .cb-scroll-note {
            display: none;
          }

          .cashbook-table {
            transform-origin: top left;
            font-size: 6px;
          }

          .cashbook-table th,
          .cashbook-table td {
            min-width: 45px;
            padding: 2px;
          }
        }
      `}</style>

      {/* ===================================================
          HEADER
      =================================================== */}

      <div className="cashbook-print-actions flex justify-end px-4 pt-4">
        <button
          type="button"
          onClick={handlePrintCashbook}
          disabled={rows.length === 0}
          className="inline-flex items-center gap-2 rounded-md
                    bg-blue-600 px-4 py-2 text-sm font-semibold
                    text-white hover:bg-blue-700
                    disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Printer size={16} />
          Print Cashbook
        </button>
      </div>

      <div className="cashbook-header">
        <h2 className="cashbook-company">AmberCash PH Micro Lending Corp</h2>
        <div className="cashbook-title">CASHBOOK</div>
        <div className="cashbook-period">
          <div>Month: <strong>{month}</strong></div>
          <div>Year: <strong>{year}</strong></div>
        </div>
      </div>

      <div className="cashbook-scroll">
        <table className="cashbook-table">
          <thead>
            <tr className="cb-main-group">
              <th className="cb-receipts-title" colSpan={26}>RECEIPTS / DEBIT</th>
              <th className="cb-payments-title" colSpan={22}>PAYMENTS / CREDIT</th>
            </tr>

            <tr>
              <th className="cb-weekday">Day</th>
              <th className="cb-date">Date</th>
              <th className="cb-description">Description of Others Receipts<br />& Other Income</th>
              <th className="cb-beginning">Beginning<br />Balance</th>
              <th className="cb-collection">MCBU<br />Collection</th>
              <th className="cb-collection">CSF<br />Collection</th>
              <th className="cb-collection">Regular Loan Collection<br />(Daily / 60 Days)</th>
              <th className="cb-collection">Weekly Collection<br />(24 Weeks)</th>
              <th className="cb-collection">Weekly Collection<br />(12 Weeks)</th>
              <th className="cb-cbu">Staff CBU<br />Collection</th>
              <th className="cb-cbu">Cashbond<br />Collection</th>
              <th className="cb-cbu">Staff Principal<br />Loan Collection</th>
              <th className="cb-special">Membership<br />Fee</th>
              <th className="cb-special">LRF<br />Collection</th>
              <th className="cb-special">CBHB<br />Collection</th>
              <th className="cb-special">Add. Hospitalization<br />Collection</th>
              <th className="cb-special">Other Income<br />(Passbook)</th>
              <th className="cb-special">Other Income<br />(Picture)</th>
              <th className="cb-special">Withholding<br />Tax</th>
              <th className="cb-cbu">Client's MCBU<br />(IN)</th>
              <th className="cb-cbu">CSF<br />In</th>
              <th className="cb-special">Fund<br />Transfer</th>
              <th className="cb-special">Other<br />Income</th>
              <th className="cb-special">Other<br />Receipts</th>
              <th className="cb-bank">Bank<br />Withdrawal</th>
              <th className="cb-total-receipts">TOTAL<br />RECEIPTS</th>

              {/* ================= PAYMENTS ================= */}

              <th className="cb-expense">Management Expenses<br />& Other Payments</th>
              <th className="cb-collection">Regular Loan Release<br />Pers.</th>
              <th className="cb-collection">Regular Loan Release<br />Principal</th>
              <th className="cb-collection">Other Loan Release<br />Pers.</th>
              <th className="cb-collection">Other Loan Release<br />Principal</th>
              <th className="cb-collection">MCBU<br />Withdrawal</th>
              <th className="cb-collection">CSF<br />Withdrawal</th>
              <th className="cb-collection">MCBU Return<br />Pers.</th>
              <th className="cb-collection">MCBU Return /<br />Refund Amount</th>
              <th className="cb-collection">CSF Return /<br />Refund Amount</th>
              <th className="cb-cbu">Staff CBU<br />Withdrawal</th>
              <th className="cb-cbu">Cashbond<br />Refund</th>
              <th className="cb-cbu">Salary Advance<br />Release</th>
              <th className="cb-payment">Management Cost /<br />Expenses</th>
              <th className="cb-payment">CBHB Total<br />Disbursement</th>
              <th className="cb-cbu">Unclaim Return /<br />Refund OUT</th>
              <th className="cb-payment">Rebates /<br />Loan</th>
              <th className="cb-payment">Other<br />Payment</th>
              <th className="cb-payment">Fund<br />Transfer</th>
              <th className="cb-bank">Bank<br />Deposit</th>
              <th className="cb-total-payments">TOTAL<br />PAYMENTS</th>
              <th className="cb-closing-column">CLOSING<br />BALANCE</th>
            </tr>
          </thead>

          <tbody>
            {rows.map((row, index) => {
              const totalReceipts = calculateTotalReceipts(row);
              const totalPayments = calculateTotalPayments(row);
              const closingBalance = calculateClosingBalance({ totalReceipts, totalPayments, });
              const weekEnd = isWeekEnd(row, index);

              return (
                <React.Fragment key={row.day}>
                  <tr>
                    <td className="cb-weekday-cell">{row.dayName.slice(0, 3)}</td>
                    <td className="cb-date cb-day-cell">{row.day}</td>
                    <td className="cb-description-cell" title={row.receiptTransactionCodes || ""}>{row.receiptTransactionCodes || ""}</td>
                    <td
                      className="cb-beginning"
                      title={
                        cashbookData[row.dateKey]?.beginningBalanceSource ===
                        "manual"
                          ? "Manual Beginning Balance"
                          : cashbookData[row.dateKey]
                              ?.beginningBalanceSource === "carried_forward"
                          ? "Automatic Carry-Forward"
                          : "Historical Beginning Balance"
                      }
                    >
                      {row.beginningBalanceError ? (
                        <span
                          className="text-red-600 font-semibold"
                          title={row.beginningBalanceError}
                        >
                          Unavailable
                        </span>
                      ) : (
                        money(row.beginningBalance)
                      )}
                    </td>
                    <td className="cb-collection">{money(row.mcbuCollection)}</td>
                    <td className="cb-collection">{money(row.csfCollection)}</td>
                    <td className="cb-collection">{money(row.regularLoanCollection)}</td>
                    <td className="cb-collection">{money(row.otherLoanCollection)}</td>
                    <td className="cb-collection">{money(row.weekly12Collection)}</td>
                    <td className="cb-cbu">{money(row.staffCbuCollection)}</td>
                    <td className="cb-cbu">{money(row.cashbondCollection)}</td>
                    <td className="cb-cbu">{money(row.salaryAdvanceCollection)}</td>
                    <td className="cb-special">{money(row.membershipFee)}</td>
                    <td className="cb-special">{money(row.lrfCollection)}</td>
                    <td className="cb-special">{money(row.cbhbCollection)}</td>
                    <td className="cb-special">{money(row.cbhbAdditional)}</td>
                    <td className="cb-special">{money(row.cbhbOther)}</td>
                    <td className="cb-special">{money(row.otherIncomePicture)}</td>
                    <td className="cb-special">{money(row.withholdingTax)}</td>
                    <td className="cb-cbu">{money(row.mcbuUnclaimReturn)}</td>
                    <td className="cb-cbu">{money(row.csfIn)}</td>
                    <td className="cb-special">{money(row.receiptFundTransfer)}</td>
                    <td className="cb-special">{money(row.otherIncome)}</td>
                    <td className="cb-special">{money(Number(row.otherReceipts || 0) + Number(row.mcbuInterest || 0))}</td>
                    <td className="cb-bank">{money(row.bankWithdrawal)}</td>
                    <td className="cb-important">{money(totalReceipts)}</td>
                    <td className="cb-expense" title={row.paymentTransactionCodes || ""}>{row.paymentTransactionCodes || ""}</td>
                    <td className="cb-collection">{row.regularLoanReleasePersons}</td>
                    <td className="cb-collection">{money(row.regularLoanReleasePrincipal)}</td>
                    <td className="cb-collection">{row.otherLoanReleasePersons}</td>
                    <td className="cb-collection">{money(row.otherLoanReleasePrincipal)}</td>
                    <td className="cb-collection">{money(row.mcbuWithdrawal)}</td>
                    <td className="cb-collection">{money(row.csfWithdrawal)}</td>
                    <td className="cb-collection">{row.mcbuReturnPersons}</td>
                    <td className="cb-collection">{money(row.mcbuReturnAmount)}</td>
                    <td className="cb-collection">{money(row.csfReturnAmount)}</td>
                    <td className="cb-cbu">{money(row.staffCbuWithdrawal)}</td>
                    <td className="cb-cbu">{money(row.cashbondRefund)}</td>
                    <td className="cb-cbu">{money(row.salaryAdvanceRelease)}</td>
                    <td className="cb-payment">{money(row.managementCostExpenses)}</td>
                    <td className="cb-payment">{money(row.cbhbDisbursement)}</td>
                    <td className="cb-cbu">{money(row.unclaimReturnOut)}</td>
                    <td className="cb-payment">{money(row.rebatesLoan)}</td>
                    <td className="cb-payment">{money(row.otherPayment)}</td>
                    <td className="cb-payment">{money(row.paymentFundTransfer)}</td>
                    <td className="cb-bank">{money(row.bankDeposit)}</td>
                    <td className="cb-important">{money(totalPayments)}</td>
                    <td className="cb-closing">{money(closingBalance)}</td>
                  </tr>

                  {weekEnd &&
                    renderTotalRow(
                      rows.filter((item) => {
                        const currentDate = row.date;

                        const monday = new Date(currentDate);
                        monday.setDate(
                          currentDate.getDate() -
                            ((currentDate.getDay() + 6) % 7)
                        );

                        const friday = new Date(monday);
                        friday.setDate(monday.getDate() + 4);

                        return item.date >= monday && item.date <= friday;
                      }),
                      "Weekly Total"
                    )}
                </React.Fragment>
              );
            })}

            {renderTotalRow(rows, "Monthly Total", "cb-monthly-total")}
          </tbody>
        </table>
      </div>

      <div className="cb-scroll-note">
        ← Scroll horizontally to view the complete Cashbook. Receipts and
        Payments are part of one continuous table.
      </div>
    </div>
  );
};

export default Cashbook;
