/**
 * printDCS.js
 * Standalone print utility for the Daily Collection Sheet.
 * Generates a multi-page HTML document (DCS + Summary + Morning/Afternoon)
 * and opens it in a new window for printing.
 *
 * Call: printDCS({ data, branchData, totals, summaryData, selectedDate,
 *                  getBranchName, selectedLo, isLoanOfficer, currentUser })
 */

import moment from "moment";
import { toast } from "react-toastify";

export function printDCS({
  selectedDate,
  getBranchName,
  selectedLo,
  isLoanOfficer,
  currentUser,
}) {
  const tableSource = document.querySelector(
    "#dcs-print-table"
  );

  const summarySource = document.querySelector(
    "#dcs-print-summary"
  );

  if (!tableSource || !summarySource) {
    toast.warning("DCS report is not available for printing.");
    return;
  }

  const branchLabel = getBranchName?.() || "";
  const dateLabel = moment(selectedDate).format("MMMM D, YYYY");
  const dayLabel = moment(selectedDate).format("dddd");

  const selectedLoLabel =
    selectedLo?.label ||
    (isLoanOfficer
      ? `${currentUser?.firstName || ""} ${currentUser?.lastName || ""}`
      : "All Loan Officers");

  // Copy the actual rendered elements and their styles.
  const cloneWithStyles = (source) => {
    const clone = source.cloneNode(true);

    const originalElements = [
      source,
      ...source.querySelectorAll("*"),
    ];

    const clonedElements = [
      clone,
      ...clone.querySelectorAll("*"),
    ];

    originalElements.forEach((element, index) => {
      const computed = window.getComputedStyle(element);
      const target = clonedElements[index];

      if (!target) return;

      const properties = [
        "background-color",
        "color",
        "font-family",
        "font-size",
        "font-weight",
        "text-align",
        "vertical-align",
        "border-top",
        "border-bottom",
        "border-left",
        "border-right",
        "border-radius",
        "padding-top",
        "padding-bottom",
        "padding-left",
        "padding-right",
        "margin-top",
        "margin-bottom",
        "display",
        "align-items",
        "justify-content",
        "gap",
      ];

      properties.forEach((property) => {
        target.style.setProperty(
          property,
          computed.getPropertyValue(property)
        );
      });
    });

    clone.querySelectorAll(
      "button, input, select, textarea, [data-print-hide]"
    ).forEach((element) => element.remove());

    return clone.outerHTML;
  };

  const tableHTML = cloneWithStyles(tableSource);
  const summaryHTML = cloneWithStyles(summarySource);

  const escapeHTML = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]));

  const printWindow = window.open(
    "",
    "_blank",
    "width=1400,height=900"
  );

  if (!printWindow) {
    toast.error("Please allow pop-ups to print the DCS.");
    return;
  }

  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="UTF-8" />

        <title>DCS - ${escapeHTML(dateLabel)}</title>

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

          html, body {
            margin: 0;
            padding: 0;
            background: white;
            font-family: Arial, Helvetica, sans-serif;
            color: #111827;
          }

          .print-header {
            text-align: center;
            margin-bottom: 8px;
          }

          .company-name {
            font-size: 16px;
            font-weight: 800;
            color: #315f96;
          }

          .report-title {
            font-size: 18px;
            font-weight: 900;
            margin: 3px 0 6px;
          }

          .report-meta {
            display: flex;
            justify-content: space-between;
            font-size: 9px;
            margin-bottom: 8px;
          }

          .print-layout {
            display: table;
            table-layout: fixed;
            width: 100%;
          }

          .print-table-section {
            display: table-cell;
            width: 84%;
            vertical-align: top;
            padding-right: 5px;
          }

          /* All Loan Officer Signatures - Print Only */

          #dcs-print-table .dcs-signatures-footer {
              display: flex !important;
              flex-direction: row !important;
              flex-wrap: nowrap !important;
              justify-content: space-between !important;
              align-items: flex-start !important;

              width: 100% !important;
              gap: 12px !important;

              margin-top: 12px !important;
              padding: 10px 8px 5px !important;

              background: #ffffff !important;

              break-inside: avoid !important;
              page-break-inside: avoid !important;
          }

          #dcs-print-table .dcs-signature-block {
              display: block !important;
              flex: 1 1 0 !important;
              min-width: 0 !important;
              max-width: 200px !important;

              padding-top: 22px !important;

              text-align: center !important;
              color: #000000 !important;
          }

          #dcs-print-table .dcs-signature-line {
              display: block !important;
              border-top: 1px solid #000000 !important;

              padding-top: 4px !important;

              font-size: 9px !important;
              font-weight: bold !important;
              text-transform: uppercase !important;
              text-align: center !important;
              overflow-wrap: anywhere !important;
          }

          #dcs-print-table .dcs-signature-label {
              font-size: 8px !important;
              font-style: italic !important;
              text-align: center !important;
              margin-top: 2px !important;
          }

          #dcs-print-table .dcs-signature-id {
              font-size: 8px !important;
              margin-top: 3px !important;
              text-align: center !important;
          }

          .print-summary-section {
            display: table-cell;
            width: 16%;
            vertical-align: top;
            padding-left: 3px;
          }

          #dcs-print-table,
          #dcs-print-summary,
          #dcs-print-table div,
          #dcs-print-summary div {
            max-height: none !important;
            min-height: 0 !important;
            height: auto !important;
            overflow: visible !important;
            position: static !important;
            max-width: 100% !important;
          }

          #dcs-print-table table {
            width: 100% !important;
            min-width: 0 !important;
            table-layout: fixed !important;
            border-collapse: collapse !important;
            border-spacing: 0 !important;
          }

          #dcs-print-table col {
            width: auto !important;
            min-width: 0 !important;
          }

          #dcs-print-table th,
          #dcs-print-table td {
            font-size: 6px !important;
            padding: 2px 1px !important;
            line-height: 1.15 !important;
            min-width: 0 !important;
            max-width: none !important;
            width: auto !important;
            height: auto !important;
            white-space: normal !important;
            overflow-wrap: anywhere !important;
            position: static !important;
            border: 0.5px solid #b8b8b8 !important;
          }

          #dcs-print-table th {
            font-size: 6.5px !important;
            font-weight: bold !important;
          }

          #dcs-print-table thead {
            display: table-header-group !important;
            position: static !important;
          }

          #dcs-print-table tbody {
            display: table-row-group !important;
          }

          #dcs-print-table tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }

          #dcs-print-summary {
            font-size: 7px !important;
            width: 100% !important;
          }

          #dcs-print-summary > div {
            margin-top: 0 !important;
            margin-bottom: 5px !important;
          }

          #dcs-print-summary div,
          #dcs-print-summary span {
            font-size: 7px !important;
          }

          #dcs-print-summary td {
            min-width: 0 !important;
            max-width: none !important;
          }

          #dcs-print-summary td:last-child {
            white-space: nowrap !important;
          }

          #dcs-print-table tfoot {
            display: table-row-group !important;
          }

          #dcs-print-summary table {
            width: 100% !important;
            min-width: 0 !important;
            border-collapse: collapse !important;
            table-layout: auto !important;
          }

          #dcs-print-summary th,
          #dcs-print-summary td {
            font-size: 7px !important;
            padding: 2px !important;
            line-height: 1.15 !important;
            white-space: normal !important;
            overflow-wrap: anywhere !important;
          }

          #dcs-print-summary h1,
          #dcs-print-summary h2,
          #dcs-print-summary h3,
          #dcs-print-summary h4 {
            font-size: 9px !important;
            margin: 3px 0 !important;
          }

          button,
          input,
          select,
          textarea,
          [data-print-hide] {
            display: none !important;
          }

          .print-footer {
            margin-top: 8px;
            font-size: 7px;
            text-align: right;
            color: #666;
          }
        </style>
      </head>

      <body>
        <div class="print-header">
          <div class="company-name">
            AmberCash PH Micro Lending Corp
          </div>

          <div class="report-title">
            DAILY COLLECTION SHEET
          </div>
        </div>

        <div class="report-meta">
          <span>
            <strong>Branch:</strong>
            ${escapeHTML(branchLabel)}
          </span>

          <span>
            <strong>Date:</strong>
            ${escapeHTML(dateLabel)}
            (${escapeHTML(dayLabel)})
          </span>

          <span>
            <strong>Loan Officer:</strong>
            ${escapeHTML(selectedLoLabel)}
          </span>
        </div>

        <div class="print-layout">
          <div class="print-table-section">
            ${tableHTML}
          </div>

          <div class="print-summary-section">
            ${summaryHTML}
          </div>
        </div>

        <div class="print-footer">
          Printed: ${escapeHTML(new Date().toLocaleString())}
        </div>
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
}