// src/lib/support-case-parser.js
// Turns a pasted support report (Tagalog / English) into short-form fields. Heuristic: the page always shows the
// result for confirmation, nothing is applied from the text alone.

export const CONCERN_TYPES = {
    'csf-in': 'CSF In is wrong',
    mcbu: 'MCBU is wrong / remove a deposit',
    'csf-adjust': 'CSF adjustment',
    'revert-offset': 'Revert offset',
    lock: 'Cannot lock / no denomination',
    'branch-money': 'Branch money or report (beginning balance, EE/ER, Wtax, DCS)',
    other: 'Other',
};
// concerns the case page can fix on a client row
export const HANDLED = ['csf-in', 'mcbu', 'csf-adjust', 'revert-offset'];
export const NOT_HANDLED_MESSAGE = {
    lock: 'Lock / denomination (day-closing) problems cannot be fixed in this page yet. Pass this case to the developer team.',
    'branch-money': 'Branch money and report problems (beginning balance, EE/ER, Wtax, DCS) cannot be fixed in this page. Pass this case to the developer team.',
    other: 'This concern is not one the case page can fix. Use the Transaction editor, or pass it to the developer team.',
};

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function detectConcern(text) {
    const t = String(text ?? '').toLowerCase();
    if (/revert\s*offset|offset/.test(t)) return 'revert-offset';
    if (/(not|can'?t|cannot|unable|hindi).{0,20}lock|denomination|\bno lock/.test(t)) return 'lock';
    if (/beginning\s*balance|management\s*expense|\bee\s*\/?\s*er\b|wtax|\bdcs\b/.test(t)) return 'branch-money';
    if (/csf\s*(adjust|adj)|adjust.{0,15}csf/.test(t)) return 'csf-adjust';
    if (/csf\s*in|csf\s*turn(ed)?\s*off/.test(t)) return 'csf-in';
    if (/mcbu/.test(t)) return 'mcbu';
    return 'other';
}

export function parseReport(text) {
    const raw = String(text ?? '');
    const out = { branchCode: '', branchName: '', lo: '', group: '', slot: '', client: '', date: '', concern: detectConcern(raw) };
    // "B023 Lamitan" / "B0160 Santiago" / "[B023] Lamitan"
    const b = raw.match(/\bB\s?0*(\d{1,4})\b[\s:\-–\]]*([A-Za-z][A-Za-z .'-]{1,30}?)(?=\s*(?:[\n,;|]|LMS|Concern|$))/i);
    if (b) { out.branchCode = 'B' + b[1].padStart(3, '0'); out.branchName = clean(b[2]); }
    else { const c = raw.match(/\bB\s?0*(\d{1,4})\b/i); if (c) out.branchCode = 'B' + c[1].padStart(3, '0'); }
    const lo = raw.match(/\b(?:LO|L)\s?0*(\d{1,2})\b/i);
    if (lo) out.lo = 'LO' + lo[1];
    const grp = raw.match(/\bgroup\s*[:#-]?\s*([A-Za-z0-9 _-]{1,25}?)(?=\s*(?:[\n,;|]|SL|slot|client|name|$))/i);
    if (grp) out.group = clean(grp[1]);
    const sl = raw.match(/\b(?:SL|slot)\s*(?:#|no\.?|number)?\s*[:#-]?\s*(\d{1,3})\b/i);
    if (sl) out.slot = sl[1];
    const cl = raw.match(/\b(?:client|name|pangalan)\s*[:\-]\s*([^\n,;|]{3,60})/i);
    if (cl) out.client = clean(cl[1]);
    const d = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/) || raw.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})\b/);
    if (d) out.date = d[1].length === 4 ? `${d[1]}-${d[2]}-${d[3]}` : `${d[3]}-${d[1].padStart(2, '0')}-${d[2].padStart(2, '0')}`;
    return out;
}
