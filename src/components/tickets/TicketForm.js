// The "raise a ticket" form, shared by the /tickets/new page and the floating quick panel.
// Parent decides what happens afterwards: onCreated(ticket) / onFollowed(ticket) / onCancel().
import React, { useState } from 'react';
import moment from 'moment';
import { Btn } from '@/components/support/ui';
import { StatusChip, tpost, fieldCls, ago } from '@/components/tickets/ticket-ui';
import { CATEGORIES, LIMITS } from '@/lib/support-ticket-config';

const MIN_TITLE = 5;
const MIN_DETAILS = 10;

export default function TicketForm({ onCreated, onFollowed, onCancel, compact = false, pageUrl = null }) {
    const [f, setF] = useState({ category: '', subcategory: '', title: '', description: '', caseDate: moment().format('YYYY-MM-DD'), lo: '', group: '', slot: '', client: '' });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [similar, setSimilar] = useState(null);
    const [more, setMore] = useState(false);
    const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
    const cat = CATEGORIES[f.category];
    const titleLen = f.title.trim().length;
    const descLen = f.description.trim().length;
    const missing = [
        !f.category && 'pick a category',
        titleLen < MIN_TITLE && `title needs ${MIN_TITLE - titleLen} more character${MIN_TITLE - titleLen === 1 ? '' : 's'}`,
        descLen < MIN_DETAILS && `details need ${MIN_DETAILS - descLen} more character${MIN_DETAILS - descLen === 1 ? '' : 's'}`,
    ].filter(Boolean);
    const hint = (len, min) => <span className={`ml-2 text-xs ${len >= min ? 'text-green-700' : 'text-gray-500'}`}>{len >= min ? '✓' : `${len}/${min} characters minimum`}</span>;
    const card = 'rounded-xl border border-gray-200 bg-white p-4 shadow-sm';

    async function submit(force = false) {
        setBusy(true); setError(null);
        try {
            const r = await tpost({ action: 'create', ...f, force, pageUrl });
            if (r.success) { onCreated?.(r.ticket); return; }
            if (r.similar?.length) { setSimilar(r.similar); return; }
            setError(r.message || 'The ticket could not be sent.');
        } catch (e) { setError(e?.message || 'The ticket could not be sent.'); } finally { setBusy(false); }
    }
    async function follow(t) {
        setBusy(true);
        try {
            const r = await tpost({ action: 'follow', id: t._id });
            if (r.success) onFollowed?.(t); else setError(r.message || 'Could not follow that ticket.');
        } finally { setBusy(false); }
    }

    return (
        <div className="space-y-4">
            <section className={card}>
                <h2 className="mb-3 text-sm font-semibold text-gray-900">1. What kind of problem is it?</h2>
                <div className={`grid gap-2 ${compact ? '' : 'lg:grid-cols-2'}`}>
                    {Object.entries(CATEGORIES).map(([k, c]) => (
                        <button type="button" key={k} onClick={() => setF((p) => ({ ...p, category: k, subcategory: '' }))}
                            className={`rounded-lg border p-3 text-left transition-colors ${f.category === k ? 'border-primary-1 bg-primary-4/30' : 'border-gray-200 hover:bg-gray-50'}`}>
                            <div className="text-sm font-medium text-gray-900">{c.label}</div>
                            <div className="mt-0.5 text-xs text-gray-500">{c.help}</div>
                        </button>
                    ))}
                </div>
                {cat && (
                    <label className="mt-3 block text-sm text-gray-700">More exactly (optional)
                        <select className={fieldCls} value={f.subcategory} onChange={set('subcategory')}>
                            <option value="">Choose…</option>
                            {Object.entries(cat.subs).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                        </select>
                    </label>
                )}
            </section>

            <section className={card}>
                <h2 className="mb-3 text-sm font-semibold text-gray-900">2. Tell us what happened</h2>
                <label className="block text-sm text-gray-700">Short title{hint(titleLen, MIN_TITLE)}
                    <input className={fieldCls} value={f.title} maxLength={LIMITS.title} onChange={set('title')} placeholder="Example: CSF In shows 100 for a client with CSF off" />
                </label>
                <label className="mt-3 block text-sm text-gray-700">Details{hint(descLen, MIN_DETAILS)}
                    <textarea className={`${fieldCls} min-h-[130px]`} value={f.description} maxLength={LIMITS.description} onChange={set('description')}
                        placeholder="Which client, group, LO and day? What do you see, and what should it be?" />
                </label>
                <label className="mt-3 block text-sm text-gray-700">Which day is it about?
                    <input type="date" className={`${fieldCls} max-w-[200px]`} value={f.caseDate} max={moment().format('YYYY-MM-DD')} onChange={set('caseDate')} />
                </label>
                <button type="button" onClick={() => setMore((v) => !v)} className="mt-3 text-sm text-primary-2 hover:underline">{more ? '− Hide' : '+ Add'} client / group details (helps us find the record faster)</button>
                {more && (
                    <div className={`mt-2 grid gap-3 ${compact ? 'grid-cols-2' : 'lg:grid-cols-2'}`}>
                        <label className="text-sm text-gray-700">Client name<input className={fieldCls} value={f.client} onChange={set('client')} /></label>
                        <label className="text-sm text-gray-700">Loan officer<input className={fieldCls} value={f.lo} onChange={set('lo')} /></label>
                        <label className="text-sm text-gray-700">Group<input className={fieldCls} value={f.group} onChange={set('group')} /></label>
                        <label className="text-sm text-gray-700">Slot no.<input className={fieldCls} value={f.slot} onChange={set('slot')} /></label>
                    </div>
                )}
                {pageUrl && <p className="mt-3 text-xs text-gray-500">The page you are on ({pageUrl}) will be attached so support can see where it happened.</p>}
            </section>

            {similar && (
                <section className="rounded-xl border border-amber-300 bg-amber-50 p-4">
                    <h2 className="text-sm font-semibold text-amber-900">Someone in your branch may have reported this already</h2>
                    <p className="mt-1 text-sm text-amber-900">Open tickets for the same kind of problem{f.caseDate ? ' on the same day' : ''}. If yours is the same, follow one of them instead and you will get every update.</p>
                    <ul className="mt-3 space-y-2">
                        {similar.map((t) => (
                            <li key={t._id} className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-white p-2.5 text-sm">
                                <span className="font-mono text-xs text-gray-500">{t.ticket_no}</span><span className="font-medium text-gray-900">{t.title}</span>
                                <StatusChip status={t.status} /><span className="text-xs text-gray-500">{t.requester_name} · {ago(t.created_at)}</span>
                                <Btn variant="outline" className="ml-auto" disabled={busy} onClick={() => follow(t)}>Follow this ticket</Btn>
                            </li>
                        ))}
                    </ul>
                    <div className="mt-3"><Btn variant="secondary" disabled={busy} onClick={() => submit(true)}>Mine is different - send it anyway</Btn></div>
                </section>
            )}

            {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
            {missing.length > 0 && <p className="text-xs text-gray-500">To send: {missing.join(', ')}.</p>}
            <div className="flex gap-2">
                <Btn onClick={() => submit(false)} disabled={busy || !f.category || titleLen < MIN_TITLE || descLen < MIN_DETAILS}>{busy ? 'Sending…' : 'Send ticket'}</Btn>
                {onCancel && <button type="button" onClick={onCancel} className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50">Cancel</button>}
            </div>
        </div>
    );
}
