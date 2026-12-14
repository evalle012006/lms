// Floating "Report a problem" button + slide-over panel, mounted once in the header so it is on every page.
// Raises the same ticket as /tickets/new and attaches the page the user is on.
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import TicketForm from '@/components/tickets/TicketForm';

export default function QuickTicket() {
    const router = useRouter();
    const user = useSelector((s) => s.user.data);
    const [open, setOpen] = useState(false);
    const [formKey, setFormKey] = useState(0); // remount = blank form after a send

    useEffect(() => { setOpen(false); }, [router.asPath]);
    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open]);

    // the ticket pages have their own "new ticket" flow
    if (!user?._id || router.pathname.startsWith('/tickets')) return null;

    const pageUrl = (router.asPath || '').split('#')[0].slice(0, 150);
    const done = (msg, t) => {
        setOpen(false); setFormKey((k) => k + 1);
        toast.success(<span>{msg} <Link href={`/tickets/${t._id}`} className="font-medium underline">View ticket</Link></span>);
    };

    const ui = (
        <>
            <button type="button" onClick={() => setOpen(true)} aria-label="Report a problem"
                style={{ zIndex: 9000 }} className="fixed bottom-5 right-5 inline-flex items-center gap-2 rounded-full bg-primary-1 px-4 py-3 text-sm font-medium text-white shadow-lg hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary-1/50">
                <span aria-hidden>?</span> Report a problem
            </button>
            {open && (
                <div className="fixed inset-0" style={{ zIndex: 10000 }} role="dialog" aria-modal="true" aria-label="Report a problem">
                    <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
                    <aside className="absolute right-0 top-0 flex h-full flex-col bg-gray-50 shadow-2xl" style={{ width: 'min(480px, 100vw)' }}>
                        <header className="flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3">
                            <h2 className="text-lg font-semibold text-gray-900">Report a problem</h2>
                            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-md px-2 py-1 text-xl leading-none text-gray-500 hover:bg-gray-100">×</button>
                        </header>
                        <div className="flex-1 overflow-y-auto p-4">
                            <TicketForm key={formKey} compact pageUrl={pageUrl}
                                onCreated={(t) => done(`Ticket ${t.ticket_no} sent to the support team.`, t)}
                                onFollowed={(t) => done(`You will get updates from ${t.ticket_no}.`, t)}
                                onCancel={() => setOpen(false)} />
                        </div>
                    </aside>
                </div>
            )}
        </>
    );
    return typeof document === 'undefined' ? null : createPortal(ui, document.body);
}
