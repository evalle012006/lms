// src/lib/dcs-totals.js
// Pure DCS row mapping + totals. Shared by the DCS page and the server-side branch totals
// (/api/v2/dcs/branches-summary), so both produce identical numbers.

export const parseRow = (item) => {
  const d = item.data || item;

  return {
    loId: item.lo_id || item.loId,
    loName: item.lo_name || item.loName,
    groupId: item.group_id || item.groupId,
    groupName: item.group_name || item.groupName,

    releaseWithoutSCNo: Number(
      d.releaseWithoutSCNo ??
        d.release_without_sc_no ??
        d.releaseWithoutSCCount ??
        d.release_without_sc_count ??
        0
    ),

    releaseWithoutSC: Number(d.releaseWithoutSC ?? d.release_without_sc ?? 0),

    morningRemittance:
      parseFloat(item.morning_remittance || item.morningRemittance) || 0,
    afternoonRemittance:
      parseFloat(item.afternoon_remittance || item.afternoonRemittance) || 0,
    denomNetCollection:
      parseFloat(item.denom_net_collection || item.denomNetCollection) || 0,
    mcbuTarget: parseFloat(d.mcbuTarget || d.mcbu_target) || 0,
    mcbuActual: parseFloat(d.mcbuActual || d.mcbu_actual) || 0,
    csfCollection:
      Number(item.csf_collection ?? d.csfCollection ?? d.csf_collection ?? 0) ||
      0,

    csfIn: Number(item.csf_in ?? item.csfIn ?? d.csfIn ?? d.csf_in ?? 0) || 0,

    regularLoanTarget:
      parseFloat(d.regularLoanTarget || d.regular_loan_target) || 0,
    regularLoanAdvance:
      parseFloat(d.regularLoanAdvance || d.regular_loan_advance) || 0,
    regularLoanActual:
      parseFloat(d.regularLoanActual || d.regular_loan_actual) || 0,
    otherLoanTarget: parseFloat(d.otherLoanTarget || d.other_loan_target) || 0,
    otherLoanAdvance:
      parseFloat(d.otherLoanAdvance || d.other_loan_advance) || 0,
    otherLoanActual: parseFloat(d.otherLoanActual || d.other_loan_actual) || 0,
    // Weekly (12 Weeks)
    weekly12Target: Number(d.weekly12Target ?? d.weekly12_target ?? 0),

    weekly12Advance: Number(d.weekly12Advance ?? d.weekly12_advance ?? 0),

    weekly12Actual: Number(d.weekly12Actual ?? d.weekly12_actual ?? 0),
    admissionNo: parseInt(d.admissionNo || d.admission_no) || 0,
    admissionAmount: parseFloat(d.admissionAmount || d.admission_amount) || 0,
    lrfCollection: parseFloat(d.lrfCollection || d.lrf_collection) || 0,
    cbhbNo: parseInt(d.cbhbNo || d.cbhb_no) || 0,
    cbhbAmount: parseFloat(d.cbhbAmount || d.cbhb_amount) || 0,
    addHospitalization:
      parseFloat(d.addHospitalization || d.add_hospitalization) || 0,
    otherIncome: parseFloat(d.otherIncome || d.other_income) || 0,
    totalCollection:
      parseFloat(
        item.total_collection ?? d.totalCollection ?? d.total_collection
      ) || 0,
    mcbuWithdrawal: parseFloat(d.mcbuWithdrawal || d.mcbu_withdrawal) || 0,
    mcbuReturnNo: parseInt(d.mcbuReturnNo || d.mcbu_return_no) || 0,
    mcbuReturnAmount:
      parseFloat(d.mcbuReturnAmount || d.mcbu_return_amount) || 0,
    mcbuInterest: parseFloat(d.mcbuInterest || d.mcbu_interest) || 0,
    csfWithdrawal:
      parseFloat(item.csf_withdrawal || d.csfWithdrawal || d.csf_withdrawal) ||
      0,
    csfReturnNo:
      parseInt(item.csf_return_no || d.csfReturnNo || d.csf_return_no) || 0,
    csfReturnAmount:
      parseFloat(
        item.csf_return_amount || d.csfReturnAmount || d.csf_return_amount
      ) || 0,
    netCollection:
      parseFloat(item.net_collection ?? d.netCollection ?? d.net_collection) ||
      0,
    renewalNo: parseInt(d.renewalNo || d.renewal_no) || 0,
    renewalAmount: parseFloat(d.renewalAmount || d.renewal_amount) || 0,
    offsetNo: parseInt(d.offsetNo || d.offset_no) || 0,
    offsetAmount: parseFloat(d.offsetAmount || d.offset_amount) || 0,
    fullPaymentClients:
      parseInt(d.fullPaymentClients || d.full_payment_clients) || 0,
    activeClients: parseInt(d.activeClients || d.active_clients) || 0,
    activeBorrowers: parseInt(d.activeBorrowers || d.active_borrowers) || 0,
    totalLoanBalance:
      parseFloat(d.totalLoanBalance || d.total_loan_balance) || 0,
    mcbuBalance: parseFloat(d.mcbuBalance || d.mcbu_balance) || 0,
    csfBalance:
      parseFloat(item.csf_balance || d.csfBalance || d.csf_balance) || 0,
    pastDueNo: parseInt(d.pastDueNo || d.past_due_no) || 0,
    pastDueAmount: parseFloat(d.pastDueAmount || d.past_due_amount) || 0,
    mispayCount: parseInt(d.mispayCount || d.mispay_count) || 0,
    pendingClients: parseInt(d.pendingClients || d.pending_clients) || 0,
    transferClients: parseInt(d.transferClients || d.transfer_clients) || 0,
  };
};

export const calculateTotals = (rows) => {
  const num = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const int = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  return {
    releaseWithoutSCNo: int("releaseWithoutSCNo"),
    releaseWithoutSC: num("releaseWithoutSC"),

    mcbuTarget: num("mcbuTarget"),
    mcbuActual: num("mcbuActual"),

    csfCollection: num("csfCollection"),
    csfIn: num("csfIn"),
    regularLoanTarget: num("regularLoanTarget"),
    regularLoanAdvance: num("regularLoanAdvance"),
    regularLoanActual: num("regularLoanActual"),
    otherLoanTarget: num("otherLoanTarget"),
    otherLoanAdvance: num("otherLoanAdvance"),
    otherLoanActual: num("otherLoanActual"),
    weekly12Target: num("weekly12Target"),
    weekly12Advance: num("weekly12Advance"),
    weekly12Actual: num("weekly12Actual"),
    admissionNo: int("admissionNo"),
    admissionAmount: num("admissionAmount"),
    lrfCollection: num("lrfCollection"),
    cbhbNo: int("cbhbNo"),
    cbhbAmount: num("cbhbAmount"),
    addHospitalization: num("addHospitalization"),
    otherIncome: num("otherIncome"),
    totalCollection: num("totalCollection"),
    mcbuWithdrawal: num("mcbuWithdrawal"),
    mcbuReturnNo: int("mcbuReturnNo"),
    mcbuReturnAmount: num("mcbuReturnAmount"),
    mcbuInterest: num("mcbuInterest"),
    csfWithdrawal: num("csfWithdrawal"),
    csfReturnNo: int("csfReturnNo"),
    csfReturnAmount: num("csfReturnAmount"),
    netCollection: num("netCollection"),
    renewalNo: int("renewalNo"),
    renewalAmount: num("renewalAmount"),
    offsetNo: int("offsetNo"),
    offsetAmount: num("offsetAmount"),
    fullPaymentClients: int("fullPaymentClients"),
  };
};
