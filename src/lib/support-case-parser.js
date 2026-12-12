// src/lib/support-case-parser.js
// Turns a pasted support report (Tagalog / English) into short-form fields. Heuristic: the page always shows the
// result for confirmation, nothing is applied from the text alone.

export const CONCERN_TYPES = {
    'csf-in': 'CSF In is wrong',
    mcbu: 'MCBU is wrong / remove a deposit',
    'csf-adjust': 'CSF adjustment',
    'mcbu-interest': 'MCBU interest is wrong / missing',
    'loan-balance': 'Loan balance is wrong',
    'missing-record': 'Client account / loan release is missing',
    'loan-fees': 'Loan release fees are wrong (admission, LRF, CBHB, AD HOS)',
    remarks: 'Remark / matured past due cannot be changed',
    'revert-offset': 'Revert offset',
    lock: 'Cannot lock / no denomination',
    'branch-money': 'Branch money or report (beginning balance, EE/ER, Wtax, DCS)',
    other: 'Other',
};
// concerns the case page can fix on a client row
export const HANDLED = ['csf-in', 'mcbu', 'csf-adjust', 'revert-offset', 'mcbu-interest'];
export const NOT_HANDLED_MESSAGE = {
    lock: 'Lock / denomination (day-closing) problems cannot be fixed in this page yet. Pass this case to the developer team.',
    'branch-money': 'Branch money and report problems (beginning balance, EE/ER, Wtax, DCS) cannot be fixed in this page. Pass this case to the developer team.',
    'loan-balance': 'Loan balance corrections are not in the case page yet. Use the Transaction editor (Loan tab) or pass this to the developer team.',
    'loan-fees': 'Loan release fee corrections (admission fee, LRF, CBHB, AD HOS, cancelled release) are not handled in the case page yet. Pass this to the developer team.',
    remarks: 'Changing a remark or the matured past due flag is not in the case page yet. Use the Transaction editor (Cash collections tab > Remarks), or pass this to the developer team.',
    'missing-record': 'Missing accounts and loan releases need a developer to investigate. Log the case and pass the reference on.',
    other: 'This concern is not one the case page can fix. Use the Transaction editor, or pass it to the developer team.',
};

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function detectConcern(text) {
    const t = String(text ?? '').toLowerCase();
    if (/(not|can'?t|cannot|unable|hindi).{0,20}lock|denomination|\bno lock/.test(t)) return 'lock';
    if (/beginning\s*balance|management\s*expense|\bee\s*\/?\s*er\b|wtax|\bdcs\b/.test(t)) return 'branch-money';
    if (/matured\s*past\s*due|\bremarks?\b/.test(t)) return 'remarks';
    if (/\b(lfr|lrf|cbhb|ad\s*hos\w*|adhos|admission|addmis\w*)\b/.test(t)) return 'loan-fees';
    if (/mcbu\s*interest/.test(t)) return 'mcbu-interest'; // before "offset": "MCBU interest ran for an offset client" is an interest problem
    if (/revert\s*offset|offset/.test(t)) return 'revert-offset';
    if (/csf\s*(adjust|adj)|adjust.{0,15}csf/.test(t)) return 'csf-adjust';
    if (/csf\s*in|csf\s*turn(ed)?\s*off/.test(t)) return 'csf-in';
    if (/mcbu/.test(t)) return 'mcbu';
    if (/\bcsf\b/.test(t)) return 'csf-adjust'; // any other wrong CSF
    if (/loan\s*release|(na\s*wla|nawala|undisplayed|not display|missing|hindi\s*(po\s*)?(nakikita|lumalabas)).{0,40}(account|client|pangalan|name|loan|release)|(account|pangalan).{0,20}nawala/.test(t)) return 'missing-record';
    if (/loan\s*balance/.test(t)) return 'loan-balance';
    return 'other';
}

export function parseReport(text) {
    const raw = String(text ?? '');
    const out = { branchCode: '', branchName: '', lo: '', group: '', slot: '', client: '', date: '', concern: detectConcern(raw) };
    // "B023 Lamitan" / "B0160 Santiago" / "[B023] Lamitan"
    const b = raw.match(/\bB\s?0*(\d{1,4})\b[\s:\-–\]]*([A-Za-z][A-Za-z0-9 .'-]{1,30}?)(?=\s*(?:[\n,;|]|LMS|Concern|$))/i);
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

/** B0244 / B044 / b44 -> B244 / B044 / B044: leading zeros are noise, the system code is always 3 digits at least. */
export function normBranchCode(s) {
    const d = String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');
    return d ? 'B' + d.padStart(3, '0') : '';
}

const RIGHT = '✅✔✓☑'; const WRONG = '❌❎✗×✘'; const MARK = `[${RIGHT}${WRONG}]`;
const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)';
const labelOf = (line) => (/loan\s*bal/i.test(line) ? 'loanBalance' : /csf\s*in/i.test(line) ? 'csfIn' : /csf\s*collection/i.test(line) ? 'csfCollection' : /\bcsf\b/i.test(line) ? 'csf' : /mcbu\s*interest/i.test(line) ? 'mcbuInterest' : /mcbu/i.test(line) ? 'mcbu' : null);
const KEYWORDS = /^(good|thank|lms|manual|mcbu|loan|csf|name|group|slot|sl\b|lo\s?\d|l\d)/i;

/** Pull "label: wrong x / right y" pairs out of a line. Returns [{label, wrong?, right?}] using the tick marks. */
function readValues(lines, startLabel) {
    const out = {}; let label = startLabel;
    for (const line of lines) {
        label = labelOf(line) ?? label;
        for (const m of line.matchAll(new RegExp(NUM + '\\s*(' + MARK + ')', 'g'))) {
            if (!label) continue;
            const v = Number(m[1].replace(/,/g, ''));
            (out[label] ||= {})[RIGHT.includes(m[2]) ? 'right' : 'wrong'] = v;
        }
    }
    return out;
}

/**
 * One report can hold several clients: shared header (branch, date, concern, reporter) and one block per client.
 * Returns { branchCode, branchName, date, reportedBy, concern, items: [{ lo, group, slot, client, concern, targets, note }] }.
 * targets = { mcbu?: {wrong, right}, mcbuInterest?: {...}, loanBalance?: {...} } (the tick marks in the report).
 */
export function parseReports(text) {
    const raw = String(text ?? '');
    const head = parseReport(raw);
    const lines = raw.split(/\r?\n/).map((l) => l.trim());
    const months = 'january|february|march|april|may|june|july|august|september|october|november|december';
    const md = raw.match(new RegExp('\\b(' + months + ')\\s+(\\d{1,2})\\s*,?\\s*(\\d{4})', 'i'));
    if (md && !head.date) head.date = `${md[3]}-${String(months.split('|').indexOf(md[1].toLowerCase()) + 1).padStart(2, '0')}-${md[2].padStart(2, '0')}`;
    const dated = raw.match(/dated\s+(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})/i); // "MCBU ADJUSTMENT DATED 12-07-26" = the day of the problem (month-day-year)
    if (dated) head.date = `${dated[3].length === 2 ? '20' + dated[3] : dated[3]}-${dated[1].padStart(2, '0')}-${dated[2].padStart(2, '0')}`;
    const sig = raw.match(/\n\s*([A-Za-z][A-Za-z .'-]{2,40})\s*\n\s*(?:acting\s+)?(?:branch manager|area manager|aam|bm|am)\b/i);
    const reportedBy = sig ? sig[1].trim() : '';

    const items = []; let cur = null; let lo = ''; let group = ''; let headerLines = []; let pendingClient = '';
    const firstConcern = raw.match(/^.*concern.*$/im)?.[0] ?? ''; let concernText = firstConcern;
    const startItem = () => { cur = { lo, group, slot: '', client: pendingClient, concernText, lines: [] }; pendingClient = ''; items.push(cur); };
    for (const line of lines) {
        if (!line) continue;
        if (/^(thank|good (morning|afternoon|evening))/i.test(line)) { if (/^thank/i.test(line)) break; continue; }
        if (items.length && /^lms\s*concern/i.test(line)) { concernText = line; cur = null; continue; } // a later "LMS concern" line belongs to the clients below it
        const loM = line.match(/^(?:lo|l)\s?0*(\d{1,2})\b[\s:.-]*(.*)$/i);
        if (loM) { lo = 'LO' + loM[1]; group = ''; cur = null; const rest = loM[2].trim(); if (rest) group = rest.replace(/\bgroup\b[\s:]*/i, '').trim(); continue; }
        const gM = line.match(/^(?:group(?:\s*name)?\s*[:\-]?\s*)(.+)$/i) || line.match(/^(.+?)\s+group$/i);
        if (gM && !/^(mcbu|loan)/i.test(line)) { group = gM[1].trim(); cur = null; continue; }
        const sM = line.match(/^(?:slot|sl|#)\s*(?:#|no\.?)?\s*[:#-]?\s*(\d{1,3})\b[\s:.-]*(.*)$/i);
        if (sM) { startItem(); cur.slot = sM[1]; const rest = sM[2].trim(); if (rest && !labelOf(rest) && !/[✅❌❎✔✓☑✗×✘]/.test(rest)) cur.client = rest; else if (rest) cur.lines.push(rest); continue; }
        const nM = line.match(/^(?:name(?:\s*client)?|client)\s*[:\-]\s*(.+)$/i);
        if (nM) { if (cur && !cur.client) cur.client = nM[1].trim(); else pendingClient = nM[1].trim(); continue; }
        if (cur) {
            // bare line = group name before the slot, or the client's name after it
            const bare = !labelOf(line) && !KEYWORDS.test(line) && !/[\d✅❌❎✔✓☑✗×✘]/.test(line) && /^[A-Za-z][A-Za-z ,.'-]{2,50}$/.test(line);
            if (cur.client && bare) { group = line; cur = null; continue; } // a new group name after a finished client
            if (!cur.client && !labelOf(line) && !KEYWORDS.test(line) && !/[\d✅❌❎✔✓☑✗×✘]/.test(line) && /^[A-Za-z][A-Za-z ,.'-]{2,50}$/.test(line)) { cur.client = line; continue; }
            cur.lines.push(line); continue;
        }
        if (!items.length && !/^(b\s?\d)/i.test(line) && !labelOf(line) && !/[\d✅❌❎✔✓☑✗×✘]/.test(line) && !/concern/i.test(line) && !KEYWORDS.test(line) && /^[A-Za-z][A-Za-z ]{2,30}$/.test(line) && lo) { group = line; continue; }
        if (!items.length) headerLines.push(line);
    }
    const fromHeader = readValues(headerLines, labelOf(raw.match(/concern[^\n]*/i)?.[0] ?? ''));
    const prio = ['mcbuInterest', 'mcbu', 'csfIn', 'csfCollection', 'csf', 'loanBalance'];
    const headConcern = (() => { const c = detectConcern(firstConcern); return c !== 'other' ? c : head.concern; })();
    const itemConcern = (txt) => { const c = detectConcern(txt); return c !== 'other' ? c : headConcern; };
    const result = items.map((it, i) => {
        const targets = readValues(it.lines, null);
        if (i === 0 && !Object.keys(targets).length) Object.assign(targets, fromHeader);
        const main = prio.find((k) => targets[k]);
        const concern = main === 'mcbuInterest' ? 'mcbu-interest' : main === 'mcbu' ? 'mcbu' : main === 'loanBalance' ? 'loan-balance' : main === 'csfIn' ? 'csf-in' : (main === 'csf' || main === 'csfCollection') ? 'csf-adjust' : itemConcern(it.concernText);
        const notes = [];
        if (targets.loanBalance && main !== 'loanBalance') notes.push(`Also: loan balance should be ${targets.loanBalance.right ?? '?'} (not fixed here).`);
        if (/withdraw/i.test(it.concernText) && concern !== 'missing-record') notes.push('Also reported: cannot withdraw the group leader release (not fixed here).');
        const extra = it.concernText.match(/csf\s*in\s*[-:]\s*(\d+)/i);
        return { lo: it.lo, group: it.group, slot: it.slot, client: it.client, concern, targets, note: notes.join(' ') };
    });
    // reports without any slot line (single client written as key: value lines) fall back to the one-client parse
    if (!result.length) {
        const extra = raw.match(/csf\s*in\s*[-:]\s*(\d+)/i);
        const notes = [];
        if (/withdraw/i.test(firstConcern)) notes.push('Also reported: cannot withdraw the group leader release (not fixed here).');
        result.push({ lo: lo || head.lo, group: group || head.group, slot: head.slot, client: head.client, concern: headConcern, targets: fromHeader, note: notes.join(' '), extra: extra ? Number(extra[1]) : null });
    }
    return { branchCode: head.branchCode ? normBranchCode(head.branchCode) : '', branchName: head.branchName, date: head.date, reportedBy, concern: headConcern, items: result };
}

/**
 * Several reports can be pasted together (each starts with its own branch line). Returns the same shape as parseReports,
 * but every item carries its own branchCode / branchName / date / reportedBy.
 */
export function parseBatch(text) {
    const lines = String(text ?? '').split(/\r?\n/);
    const starts = lines.map((l, i) => (/^\s*B\s?0*\d{2,4}\b/i.test(l) ? i : -1)).filter((i) => i >= 0);
    const sections = [];
    (starts.length ? starts : [0]).forEach((st, k, arr) => {
        const chunk = lines.slice(st, arr[k + 1] ?? lines.length).join('\n');
        // a trailing signature line ("B013 Taguig I" after the name) has no concern of its own: it belongs to the report above
        if (!/concern/i.test(chunk) && sections.length) sections[sections.length - 1] += '\n' + chunk; else sections.push(chunk);
    });
    const items = []; let first = null;
    for (const sec of sections) {
        const r = parseReports(sec);
        first ||= r;
        for (const it of r.items) items.push({ ...it, branchCode: r.branchCode, branchName: r.branchName, date: r.date, reportedBy: r.reportedBy });
    }
    return { ...(first ?? { branchCode: '', branchName: '', date: '', reportedBy: '', concern: 'other' }), items };
}
