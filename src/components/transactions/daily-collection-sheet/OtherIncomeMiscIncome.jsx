import React, { useEffect, useMemo, useState } from "react";
import { fetchWrapper } from "@/lib/fetch-wrapper";
import { getApiBaseUrl } from "@/lib/constants";

const OtherIncomeMiscIncome = ({
  branchId,
  selectedDate,
}) => {
  const [sourceData, setSourceData] = useState({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  // =========================================================
  // COLUMNS
  // =========================================================

  const columns = [
    {
      key: "othersAmount",
      label: "Others",
    },
    {
      key: "interestFromBank",
      label: "Interest From Bank",
    },
    {
      key: "ackpNonAgentCsf",
      label: "ACKP Non-Agent CSF",
    },
    {
      key: "badDebtCollection",
      label: "Bad Debt Collection",
    },
    {
      key: "motorcycleAdvance",
      label: "Motorcycle Advance",
    },
    {
      key: "salaryAdvance",
      label: "Salary Advance",
    },
    {
      key: "newClientPassbook",
      label: "New Client Passbook",
    },
    {
      key: "replacementPassbook",
      label: "Replacement Passbook",
    },
    {
      key: "staffExcessRemittance",
      label: "Staff Excess Remittance",
    },
    {
      key: "penalties",
      label: "Penalties",
    },
  ];

  // =========================================================
  // CURRENT MONTH
  // =========================================================

  const currentDate = useMemo(() => {
    if (selectedDate) {
      const parsed = new Date(`${selectedDate}T00:00:00`);

      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }

    return new Date();
  }, [selectedDate]);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const monthName = currentDate.toLocaleString("en-US", {
    month: "long",
  });

  const daysInMonth = new Date(
    year,
    month + 1,
    0
  ).getDate();

  // =========================================================
  // DATE HELPER
  // =========================================================

  const getDateKey = (day) => {
    return [
      year,
      String(month + 1).padStart(2, "0"),
      String(day).padStart(2, "0"),
    ].join("-");
  };

  // Use the saved DCS voucher and Other Income records displayed in Transaction.
  useEffect(() => {
    if (!branchId) {
      setSourceData({});
      setLoadError("");
      setLoading(false);
      return undefined;
    }

    let active = true;
    const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
    const branchQuery = `branch_id=${encodeURIComponent(branchId)}`;

    const load = async () => {
      setLoading(true);
      setLoadError("");
      setSourceData({});
      const results = await Promise.allSettled([
        fetchWrapper.get(`${getApiBaseUrl()}transactions/dcs?${branchQuery}&month=${monthKey}`),
        fetchWrapper.get(`${getApiBaseUrl()}transactions/dcs/other-income?${branchQuery}&month=${monthKey}`),
      ]);
      if (!active) return;

      const issues = [];
      const readRows = (result, label) => {
        if (result.status !== "fulfilled") {
          issues.push(`${label} could not be loaded.`);
          return [];
        }
        const response = result.value;
        if (response?.error || response?.success === false) {
          issues.push(response?.message || `${label} could not be loaded.`);
          return [];
        }
        const rows = response?.transactions ?? response?.data ?? [];
        return Array.isArray(rows) ? rows : [];
      };

      const vouchers = readRows(results[0], "Transaction tab vouchers");
      const otherIncome = readRows(results[1], "Other Income transactions");
      const byDate = {};
      const getDay = (dateKey) => {
        if (!byDate[dateKey]) {
          byDate[dateKey] = {
            description: "",
            othersAmount: 0,
            badDebtCollection: 0,
            motorcycleAdvance: 0,
            salaryAdvance: 0,
            newClientPassbook: 0,
            replacementPassbook: 0,
            unclassifiedPassbook: 0,
            staffExcessRemittance: 0,
            penalties: 0,
          };
        }
        return byDate[dateKey];
      };

      vouchers.forEach((transaction) => {
        const dateKey = String(transaction?.transaction_date || "").slice(0, 10);
        if (!dateKey.startsWith(monthKey)) return;
        (transaction?.dcs_transaction_items || []).forEach((item) => {
          if (String(item?.category || "").trim().toLowerCase() !== "other receipts") return;
          const code = String(item?.code || "").match(/\d{3}/)?.[0];
          const amount = Number(item?.amount || 0);
          if (!Number.isFinite(amount)) return;
          const day = getDay(dateKey);

          if (code === "012") day.salaryAdvance += amount;
          if (code === "013") day.motorcycleAdvance += amount;
          if (code === "016") {
            day.othersAmount += amount;
            const description = String(item?.description || item?.account_title || "Other Receivable").trim();
            if (description && !day.description.split("; ").includes(description)) {
              day.description = [day.description, description].filter(Boolean).join("; ");
            }
          }
          if (code === "048") day.badDebtCollection += amount;
        });
      });

      otherIncome.forEach((transaction) => {
        const dateKey = String(transaction?.transaction_date || "").slice(0, 10);
        if (!dateKey.startsWith(monthKey)) return;
        const type = String(transaction?.transaction_type || "").trim().toLowerCase();
        const amount = Number(transaction?.amount || 0);
        if (!Number.isFinite(amount)) return;
        const day = getDay(dateKey);

        if (type === "penalty") day.penalties += amount;
        if (type === "excess_remittance") day.staffExcessRemittance += amount;
        if (type === "passbook") {
          day.unclassifiedPassbook += amount;
        }
        if (type === "passbook_new_client") day.newClientPassbook += amount;
        if (type === "passbook_replacement") day.replacementPassbook += amount;
      });

      if (active) {
        setSourceData(byDate);
        setLoadError([...new Set(issues)].join(" "));
        setLoading(false);
      }
    };

    load().catch((error) => {
      console.error("Load Misc Income Transaction sources error:", error);
      if (active) {
        setSourceData({});
        setLoadError(error?.message || "Unable to load Transaction tab records.");
        setLoading(false);
      }
    });

    return () => { active = false; };
  }, [branchId, year, month]);

  // =========================================================
  // BUILD MONTH ROWS
  // =========================================================

  const rows = useMemo(() => {
    return Array.from(
      { length: daysInMonth },
      (_, index) => {
        const day = index + 1;

        const date = new Date(
          year,
          month,
          day
        );

        const dateKey = getDateKey(day);

        return {
          day,
          dateKey,
          weekday: date.toLocaleDateString(
            "en-US",
            {
              weekday: "short",
            }
          ),
          values: sourceData[dateKey] || {},
        };
      }
    );
  }, [
    sourceData,
    daysInMonth,
    year,
    month,
  ]);

  // =========================================================
  // MONDAY - FRIDAY ONLY
  // =========================================================

  const weekdayRows = useMemo(() => {
    return rows.filter((row) => {
      const date = new Date(
        year,
        month,
        row.day
      );

      const dayOfWeek = date.getDay();

      return dayOfWeek >= 1 && dayOfWeek <= 5;
    });
  }, [rows, year, month]);

  // =========================================================
  // WEEKLY GROUPS
  // Monday - Friday, matching the Excel report
  // =========================================================

  const weeklyGroups = useMemo(() => {
    const groups = [];
    let currentWeek = [];

    weekdayRows.forEach((row) => {
      const date = new Date(
        year,
        month,
        row.day
      );

      const dayOfWeek = date.getDay();

      currentWeek.push(row);

      // Friday = end of reporting week
      if (dayOfWeek === 5) {
        groups.push(currentWeek);
        currentWeek = [];
      }
    });

    // Last partial week of the month
    if (currentWeek.length > 0) {
      groups.push(currentWeek);
    }

    return groups;
  }, [weekdayRows, year, month]);

  const getCellValue = (row, key) => Number(row.values?.[key] || 0);
  const unclassifiedPassbookTotal = weekdayRows.reduce(
    (total, row) => total + Number(row.values?.unclassifiedPassbook || 0),
    0
  );

  // =========================================================
  // TOTALS
  // =========================================================

  const getRowTotal = (row) => {
    return columns.reduce(
      (total, column) =>
        total +
        getCellValue(row, column.key),
      0
    ) + Number(row.values?.unclassifiedPassbook || 0);
  };

  const getWeeklyTotal = (weekRows, key) => {
    return weekRows.reduce(
      (total, row) =>
        total + getCellValue(row, key),
      0
    );
  };

  const getWeeklyGrandTotal = (weekRows) => {
    return columns.reduce(
      (total, column) =>
        total +
        getWeeklyTotal(weekRows, column.key),
      0
    ) + weekRows.reduce(
      (total, row) => total + Number(row.values?.unclassifiedPassbook || 0),
      0
    );
  };

  const getMonthlyTotal = (key) => {
    return weekdayRows.reduce(
      (total, row) =>
        total + getCellValue(row, key),
      0
    );
  };

  const getMonthlyGrandTotal = () => {
    return columns.reduce(
      (total, column) =>
        total +
        getMonthlyTotal(column.key),
      0
    ) + unclassifiedPassbookTotal;
  };

  const formatAmount = (value) => {
    return Number(value || 0).toLocaleString(
      "en-PH",
      {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }
    );
  };

  // =========================================================
  // RENDER
  // =========================================================

  return (
    <div className="w-full">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-gray-900">
            Other Income - Misc Income
          </h2>

          <p className="mt-1 text-sm text-gray-500">
            Automatically summarized from Transaction tab records. Interest From Bank and ACKP Non-Agent CSF still need a confirmed transaction mapping.
          </p>
        </div>

        <div className="text-right">
          <div className="text-sm font-semibold text-gray-700">
            {monthName} {year}
          </div>

          <div className="mt-1 text-xs text-gray-500">
            Monthly Total
          </div>

          <div className="text-lg font-bold text-red-600">
            ₱ {formatAmount(getMonthlyGrandTotal())}
          </div>
        </div>
      </div>

      {!branchId && (
        <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
          Select a branch to load its Transaction tab records.
        </div>
      )}

      {loading && <div className="mb-3 text-sm text-gray-500">Loading Transaction tab records...</div>}

      {!loading && loadError && (
        <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
          Some Transaction tab records could not be loaded. {loadError}
        </div>
      )}

      {!loading && unclassifiedPassbookTotal > 0 && (
        <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
          ₱ {formatAmount(unclassifiedPassbookTotal)} in older Passbook transactions are hidden from the category columns but remain included in the daily, weekly, and monthly totals. Edit each transaction and select New Client Passbook or Replacement Passbook after confirming its category.
        </div>
      )}

      <div className="oimi-page">
        <div className="oimi-report-header">
          <div className="oimi-company-name">
            AmberCash PH Micro Lending Corp
          </div>

          <div className="oimi-title">
            OTHER INCOME - MISC INCOME
          </div>
        </div>

        <div className="oimi-table-scroll">
          <table className="oimi-table">
            <thead>
              {/* GROUP HEADER */}
              <tr className="oimi-group-row">
                <th
                  rowSpan="2"
                  className="oimi-date-header sticky-left"
                >
                  Date
                </th>

                <th
                  colSpan="2"
                  className="oimi-group-header"
                >
                  OTHERS
                </th>

                <th
                  rowSpan="2"
                  className="oimi-column-header"
                >
                  INTEREST
                  <br />
                  from
                  <br />
                  BANK
                </th>

                <th
                  rowSpan="2"
                  className="oimi-column-header"
                >
                  ACKP NONE
                  <br />
                  AGENT CSF
                </th>

                <th
                  rowSpan="2"
                  className="oimi-column-header"
                >
                  BAD DEBT
                  <br />
                  Collection
                </th>

                <th
                  colSpan="2"
                  className="oimi-group-header"
                >
                  INTEREST / SERVICE CHARGE
                </th>

                <th
                  colSpan="2"
                  className="oimi-group-header"
                >
                  CLIENT PASSBOOK
                </th>

                <th
                  colSpan="2"
                  className="oimi-group-header"
                >
                  STAFFS (LOs &amp; BMs)
                </th>

                <th
                  rowSpan="2"
                  className="oimi-total-header"
                >
                  TOTAL
                </th>

              </tr>

              {/* SUB HEADER */}
              <tr className="oimi-subheader-row">
                <th className="oimi-description-header">
                  Description
                </th>

                <th className="oimi-column-header">
                  AMOUNT
                </th>

                <th className="oimi-column-header">
                  Motorcycle
                  <br />
                  Advance
                </th>

                <th className="oimi-column-header">
                  Salary
                  <br />
                  Advance
                </th>

                <th className="oimi-column-header">
                  New Client
                  <br />
                  Passbook
                </th>

                <th className="oimi-column-header">
                  Replacement
                  <br />
                  Passbook
                </th>

                <th className="oimi-column-header">
                  Excess /
                  <br />
                  Remittances
                </th>

                <th className="oimi-column-header">
                  PENALTIES
                </th>
              </tr>
            </thead>

            <tbody>
              {weeklyGroups.map((weekRows, weekIndex) => (
                <React.Fragment key={`week-${weekIndex}`}>
                  {weekRows.map((row) => (
                    <tr
                      key={row.dateKey}
                      className="oimi-day-row"
                    >
                      <td className="oimi-date-cell sticky-left">
                        <span className="oimi-weekday">
                          {row.weekday}-
                        </span>

                        <strong>{row.day}</strong>
                      </td>

                      <td className="oimi-description-cell">
                        {row.values?.description || ""}
                      </td>

                      {columns.map((column) => (
                        <td
                          key={column.key}
                          className="oimi-amount-cell"
                        >
                          {getCellValue(row, column.key) ? formatAmount(getCellValue(row, column.key)) : ""}
                        </td>
                      ))}

                      <td className="oimi-row-total">
                        {formatAmount(
                          getRowTotal(row)
                        )}
                      </td>

                    </tr>
                  ))}

                  {/* WEEKLY TOTAL */}
                  <tr className="oimi-weekly-row">
                    <td className="oimi-weekly-label sticky-left">
                      Weekly total =
                    </td>

                    <td className="oimi-weekly-description" />

                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className="oimi-weekly-value"
                      >
                        {formatAmount(
                          getWeeklyTotal(
                            weekRows,
                            column.key
                          )
                        )}
                      </td>
                    ))}

                    <td className="oimi-weekly-grand">
                      {formatAmount(
                        getWeeklyGrandTotal(weekRows)
                      )}
                    </td>

                  </tr>
                </React.Fragment>
              ))}

              <tr className="oimi-monthly-row">
                <td className="oimi-monthly-label sticky-left">
                  Monthly Total
                </td>

                <td className="oimi-monthly-description" />

                {columns.map((column) => (
                  <td
                    key={column.key}
                    className="oimi-monthly-value"
                  >
                    {formatAmount(
                      getMonthlyTotal(column.key)
                    )}
                  </td>
                ))}

                <td className="oimi-monthly-grand">
                  {formatAmount(
                    getMonthlyGrandTotal()
                  )}
                </td>

              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <style jsx>{`
        .oimi-page {
          width: 100%;
          background: #ffffff;
          border: 1px solid #cbd5e1;
          overflow: hidden;
        }

        .oimi-report-header {
          padding: 8px 10px 10px;
          text-align: center;
          background: #ffffff;
          border-bottom: 0;
        }

        .oimi-company-name {
          color: #315f91;
          font-size: 25px;
          line-height: 1.1;
          font-weight: 700;
        }

        .oimi-title {
          margin-top: 5px;
          color: #ff0000;
          font-size: 23px;
          line-height: 1.1;
          font-weight: 900;
        }

        .oimi-table-scroll {
          width: 100%;
          overflow-x: auto;
        }

        .oimi-table {
          width: max-content;
          min-width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
          font-size: 14px;
        }

        .oimi-table th,
        .oimi-table td {
          border: 1px solid #94a3b8;
          box-sizing: border-box;
        }

        .oimi-date-header {
          width: 75px;
          min-width: 75px;
          height: 55px;
          background: #ffffff;
          font-weight: 900;
          z-index: 10;
        }

        .oimi-weekly-row td {
          height: 30px;
          background: #ffffff !important;
          border-top: 2px solid #111827;
          border-bottom: 2px solid #111827;
        }

        .oimi-weekly-label {
          min-width: 75px;
          padding: 4px 5px;
          color: #ff0000;
          font-weight: 900;
          font-style: italic;
          white-space: nowrap;
        }

        .oimi-weekly-value {
          padding: 4px 5px;
          color: #ff0000;
          text-align: right;
          font-weight: 900;
          font-style: italic;
        }

        .oimi-weekly-grand {
          padding: 4px 5px;
          color: #ff0000;
          text-align: right;
          font-weight: 900;
          font-style: italic;
        }

        .oimi-weekly-label,
        .oimi-weekly-value,
        .oimi-weekly-grand {
          font-size: 13px;
        }

        .oimi-monthly-label,
        .oimi-monthly-value,
        .oimi-monthly-grand {
          font-size: 13px;
        }

        .oimi-date-header,
        .oimi-total-header {
          font-size: 14px;
          font-weight: 900;
        }

        .oimi-row-total {
          font-size: 14px;
        }

        .oimi-group-row th {
          border-top: 2px solid #111827;
          border-bottom: 1px solid #111827;
        }

        .oimi-group-header {
          height: 36px;
          padding: 5px 8px;
          background: #ffffff;
          color: #111827;
          text-align: center;
          font-size: 15px;
          font-weight: 900;
          line-height: 1.2;
          white-space: nowrap;
        }

        .oimi-subheader-row th {
          height: 42px;
          border-bottom: 2px solid #111827;
        }

        .oimi-group-row .oimi-date-header,
        .oimi-group-row .oimi-total-header {
          border-bottom: 2px solid #111827;
        }

        .oimi-description-header {
          width: 220px;
          min-width: 220px;
          max-width: 220px;
          height: 65px;
          padding: 6px;
          background: #ffff99;
          text-align: center;
          font-size: 14px;
          line-height: 1.2;
          font-weight: 900;
        }

        .oimi-description-cell {
          width: 220px;
          min-width: 220px;
          max-width: 220px;
          padding: 3px;
          background: #ffff99 !important;
        }

        .oimi-weekly-description,
        .oimi-monthly-description {
          width: 220px;
          min-width: 220px;
          max-width: 220px;
          background: #ffffff !important;
        }
        .oimi-column-header {
          width: 125px;
          min-width: 125px;
          max-width: 125px;
          height: 65px;
          padding: 6px;
          background: #f8fafc;
          text-align: center;
          font-size: 13px;
          line-height: 1.25;
          font-weight: 900;
          white-space: normal;
        }

        .oimi-total-header {
          width: 110px;
          min-width: 110px;
          background: #ffffff;
          font-weight: 900;
        }

        .oimi-day-row td {
          height: 42px;
          background: #c9eafa;
        }

        .oimi-date-cell {
          width: 75px;
          min-width: 75px;
          padding: 3px 5px;
          background: #ffffff !important;
          white-space: nowrap;
        }

        .oimi-weekday {
          display: inline-block;
          width: 45px;
          color: #374151;
          font-size: 13px;
          font-style: italic;
        }

        .oimi-date-cell strong {
          font-size: 14px;
          font-weight: 900;
        }

        .oimi-amount-cell {
          width: 125px;
          min-width: 125px;
          padding: 3px;
        }

        .oimi-row-total {
          width: 110px;
          min-width: 110px;
          padding: 3px 6px;
          background: #ffffff !important;
          color: #dc2626;
          text-align: right;
          font-weight: 900;
        }

        .oimi-monthly-row td {
          height: 30px;
          background: #ffffff !important;
          border-top: 2px solid #111827;
          border-bottom: 2px solid #111827;
        }

        .oimi-monthly-label {
          padding: 4px 5px;
          color: #dc2626;
          font-weight: 900;
          font-style: italic;
          white-space: nowrap;
        }

        .oimi-monthly-value,
        .oimi-monthly-grand {
          padding: 4px 5px;
          color: #dc2626;
          text-align: right;
          font-weight: 900;
          font-style: italic;
        }

        .sticky-left {
          position: sticky;
          left: 0;
          z-index: 5;
        }
      `}</style>
    </div>
  );
};

export default OtherIncomeMiscIncome;
