// src/lib/wtax-code.js
// Single definition of "is this a Code 055 transaction item" for the DCS.
// Stored codes look like "055 - Employers Contribution (ER)", so an exact "055" match never hits.
// Matches "055" or "055" followed by a non-digit; rejects "0550", "1055".
// The SQL side (025_fix_dcs_wtax_code_055.sql, v_wtax_code_re) must use WTAX_CODE_SQL_PATTERN.
export const WTAX_CODE_SQL_PATTERN = '^055([^0-9]|$)';

export const WTAX_CODE_REGEX = new RegExp(WTAX_CODE_SQL_PATTERN);

export const isWTaxCode055 = (code) => WTAX_CODE_REGEX.test(String(code ?? '').trim());
