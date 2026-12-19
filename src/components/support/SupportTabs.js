// Navigation shared by the support pages: one menu entry ("Support Tools"), five pages.
// Pill tabs with a one-line "what is this for" under the bar, so a new support person knows where to start.
import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';

const TABS = [
    { href: '/tickets', label: 'Ticket inbox', icon: '🎫', help: 'Tickets raised by branches and staff. Take one, reply, and close it.' },
    { href: '/support/cases', label: 'Reported cases', icon: '📨', help: 'Start here. Paste what the branch sent and follow the steps.' },
    { href: '/support/transaction-editor', label: 'Manual Editor', icon: '✏️', help: 'Open any client, loan or collection and correct it, with checks and an edit trail.' },
    { href: '/support/other-transactions', label: 'Other transactions', icon: '🔁', help: 'Fund transfers, client transfers and management transactions.' },
    { href: '/support/bulk-check', label: 'Bulk Manual Editor', icon: '🔎', help: 'Scan a branch for one kind of problem and fix many records at once.' },
    { href: '/support/fix-patterns', label: 'Support Summary', icon: '📊', help: 'What the team keeps fixing, to spot problems that need a permanent fix.' },
];

const SupportTabs = () => {
    const path = (useRouter().asPath ?? '').split('?')[0];
    const current = TABS.find((t) => path === t.href || path.startsWith(`${t.href}/`));
    return (
        <div className="mb-5">
            <div className="flex gap-1.5 overflow-x-auto rounded-xl bg-gray-100 p-1.5" role="tablist" aria-label="Support tools">
                {TABS.map((t) => {
                    const on = current?.href === t.href;
                    return (
                        <Link key={t.href} href={t.href} role="tab" aria-selected={on}
                            className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm transition-colors ${on ? 'bg-white text-primary-2 font-semibold shadow-sm' : 'text-gray-600 hover:bg-white/60 hover:text-gray-900'}`}>
                            <span aria-hidden="true">{t.icon}</span>{t.label}
                        </Link>
                    );
                })}
            </div>
            {current && <p className="mt-2 px-1 text-sm text-gray-500">{current.help}</p>}
        </div>
    );
};

export default SupportTabs;
