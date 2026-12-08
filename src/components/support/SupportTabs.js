// Tab bar shared by the support pages: one menu entry ("Support Tools"), three pages.
import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';

const TABS = [
    { href: '/support/cases', label: 'Reported cases' },
    { href: '/support/transaction-editor', label: 'Transaction editor' },
    { href: '/support/bulk-check', label: 'Bulk check' },
    { href: '/support/fix-patterns', label: 'Fix patterns' },
];

const SupportTabs = () => {
    const path = (useRouter().asPath ?? '').split('?')[0];
    return (
        <div className="mb-4 flex gap-1 border-b border-gray-200 overflow-x-auto overflow-y-hidden" role="tablist">
            {TABS.map((t) => (
                <Link key={t.href} href={t.href} role="tab" aria-selected={path === t.href}
                    className={`px-4 py-2 text-sm whitespace-nowrap -mb-px border-b-2 ${path === t.href ? 'border-primary-1 text-primary-2 font-semibold' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>{t.label}</Link>
            ))}
        </div>
    );
};

export default SupportTabs;
