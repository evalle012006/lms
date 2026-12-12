// src/lib/support-branch-lookup.js
// Finds branches from what support types: a code (B14, b014, B0014) or part of a name (Taguig, san fernando).
// Why not `code ILIKE '%14'` with a small limit: that also matches B114, B214 ... and the real branch fell outside the limit,
// so the search "always said not found". Codes are matched against their exact padded variants instead.
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { normBranchCode } from '@/lib/support-case-parser';

export const BRANCH_TYPE = createGraphType('branches', '_id name code')('branches');
const esc = (s) => String(s ?? '').replace(/[%_\\]/g, '');
const digitsOf = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');

/** Pure: the code spellings a branch may be stored under (B14 -> B14, B014, B0014). */
export function codeVariants(input) {
    const code = normBranchCode(String(input ?? '').trim());
    const num = digitsOf(code);
    if (!num) return [];
    return ['', '0', '00', '000'].map((z) => `B${z}${num}`);
}

/** Pure: does the text look like a branch code (letter B + digits, or only digits) and not a name? */
export const looksLikeCode = (input) => /^\s*b?\s*0*\d{1,5}\s*$/i.test(String(input ?? ''));

/** Returns up to 15 branches; `scope` (array of branch ids or null) limits what the user may see. */
export async function findBranches(graph, input, scope = null) {
    const text = String(input ?? '').trim();
    if (!text) return [];
    const guard = scope ? [{ _id: { _in: scope } }] : [];
    let where;
    if (looksLikeCode(text)) where = { _and: [{ _or: codeVariants(text).map((c) => ({ code: { _ilike: c } })) }, ...guard] };
    else where = { _and: [{ _or: [{ name: { _ilike: `%${esc(text)}%` } }, { code: { _ilike: `%${esc(text)}%` } }] }, ...guard] };
    const rows = await graph.query(queryQl(BRANCH_TYPE, { where, order_by: [{ name: 'asc' }], limit: 15 })).then((r) => r.data?.branches ?? []);
    if (looksLikeCode(text)) { // keep only the exact branch (same number), never a look-alike
        const num = digitsOf(text);
        return rows.filter((b) => digitsOf(b.code) === num);
    }
    return rows;
}
