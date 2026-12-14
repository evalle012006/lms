// src/lib/support-case-reply.js  (pure)
// The short message the support team posts back in the branch chat after a case is fixed, built from what was really saved.
const peso = (n) => `₱${Number(n ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmt = (def, v) => (v === null || v === undefined || v === '' ? '(blank)' : def?.type === 'money' ? peso(v) : def?.type === 'datetime' ? String(v).slice(0, 10) : typeof v === 'object' ? (v.label ?? v.value ?? JSON.stringify(v)) : String(v));

/**
 * @param {{lang:'en'|'tl', client:string, group?:string, slot?:any, date?:string, changes:{field,before,after}[], defs:Record<string,{label:string,type:string}>, reason?:string, caseId?:string}} p
 */
export function buildReply({ lang = 'en', client, group, slot, date, changes, defs = {}, reason, caseId }) {
    const who = `${client}${slot != null || group ? ` (${[slot != null ? `Slot ${slot}` : null, group].filter(Boolean).join(', ')})` : ''}`;
    const lines = (changes ?? []).map((c) => `- ${defs[c.field]?.label ?? c.field}: ${fmt(defs[c.field], c.before)} → ${fmt(defs[c.field], c.after)}`);
    const why = String(reason ?? '').trim();
    if (lang === 'tl') {
        return [`Naayos na po: ${who}${date ? ` noong ${date}` : ''}.`, ...lines, why ? `Dahilan: ${why}` : null, 'Pakitingnan po ulit ang LOR/DCS at ipaalam kung may mali pa rin.', caseId ? `Ref: ${caseId}` : null].filter(Boolean).join('\n');
    }
    return [`Fixed: ${who}${date ? ` on ${date}` : ''}.`, ...lines, why ? `What was wrong: ${why}` : null, 'Please check the LOR / DCS again and tell us if anything still looks off.', caseId ? `Ref: ${caseId}` : null].filter(Boolean).join('\n');
}
