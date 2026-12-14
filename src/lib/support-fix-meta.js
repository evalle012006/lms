// src/lib/support-fix-meta.js  (pure)
// What the editor tells the server about suggestions (Analyze / loan sync) that ended up in a save, turned into the
// support_edits.fix_source / fix_meta columns. The client is trusted only for analytics: nothing here affects what is saved.
import { sameValue } from './support-edit-config';

export const FIX_SOURCES = ['analyze', 'loan-sync', 'bulk-analyze', 'batch-adjust'];

/**
 * @param {{field:string, before:any, after:any}[]} changes the changes actually saved
 * @param {{source?:string, fields?:Record<string,{rule?:string, suggested?:any}>}|undefined} fix from the request body
 * @param {Record<string,object>} defs ENTITIES[entity].fields
 * @returns {{ fix_source: string, fix_meta: object|null }}
 */
export function buildFixMeta(changes, fix, defs) {
    const source = FIX_SOURCES.includes(fix?.source) ? fix.source : null;
    if (!source || typeof fix?.fields !== 'object' || fix.fields === null) return { fix_source: 'manual', fix_meta: null };
    const meta = {};
    for (const c of changes) {
        const f = fix.fields[c.field];
        if (!f || typeof f !== 'object' || !('suggested' in f)) continue;
        meta[c.field] = {
            rule: typeof f.rule === 'string' ? f.rule.slice(0, 100) : `${source}.${c.field}`,
            suggested: f.suggested ?? null,
            accepted: sameValue(defs[c.field] ?? { type: 'text' }, c.after, f.suggested),
        };
    }
    return Object.keys(meta).length ? { fix_source: source, fix_meta: meta } : { fix_source: 'manual', fix_meta: null };
}
