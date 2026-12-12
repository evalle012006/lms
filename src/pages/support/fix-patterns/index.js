// src/pages/support/fix-patterns/index.js
// Read-only report on the support edit trail: what support fixes, how often Analyze's suggestion is accepted as-is,
// and which fields are fixed by hand again and again with no Analyze rule behind them.
import React, { useEffect, useState, useCallback } from 'react';
import { useSelector } from 'react-redux';
import { useRouter } from 'next/router';
import moment from 'moment';
import SupportTabs from '@/components/support/SupportTabs';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import { Btn } from '@/components/support/ui';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { canUseSupportEditor } from '@/lib/support-edit-config';

const SOURCE_LABEL = { manual: 'Typed by support', analyze: 'Analyze → Repair/Sync', 'loan-sync': 'Loan sync (next step)', 'bulk-analyze': 'Bulk check fix', restore: 'Restored collection', revert: 'Reverted transaction' };
const Card = ({ title, hint, children }) => (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 lg:p-5">
        <h2 className="font-semibold text-gray-900">{title}</h2>
        {hint && <p className="text-xs text-gray-500 mt-0.5 mb-3">{hint}</p>}
        {children}
    </section>
);
const Th = ({ children, right }) => <th className={`py-1.5 pr-3 text-xs font-medium text-gray-500 ${right ? 'text-right' : 'text-left'}`}>{children}</th>;
const Td = ({ children, right, className = '' }) => <td className={`py-1.5 pr-3 text-sm text-gray-800 tabular-nums ${right ? 'text-right' : ''} ${className}`}>{children}</td>;
const rate = (v) => (v === null || v === undefined ? '—' : `${v}%`);

const FixPatternsPage = () => {
    const currentUser = useSelector((s) => s.user.data);
    const router = useRouter();
    const [from, setFrom] = useState(moment().subtract(30, 'days').format('YYYY-MM-DD'));
    const [to, setTo] = useState(moment().format('YYYY-MM-DD'));
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    useEffect(() => { if (currentUser && !canUseSupportEditor(currentUser)) router.replace('/'); }, [currentUser, router]);

    const load = useCallback(async () => {
        setLoading(true); setError(null);
        try {
            const res = await fetchWrapper.get(getApiBaseUrl() + 'support/patterns?from=' + from + '&to=' + to);
            if (!res.success) { setError(res.message || 'Could not load the report.'); setData(null); } else setData(res);
        } catch (e) { setError(e?.message || 'Could not load the report.'); } finally { setLoading(false); }
    }, [from, to]);
    useEffect(() => { if (currentUser && canUseSupportEditor(currentUser)) load(); }, [currentUser]); // eslint-disable-line react-hooks/exhaustive-deps

    if (currentUser && !canUseSupportEditor(currentUser)) return null;

    return (
        <Layout>
            <div className="w-full max-w-[1700px] mx-auto space-y-4">
                <SupportTabs />
                <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Support Summary</h1>
                    <div className="ml-auto flex flex-wrap items-center gap-2 text-sm text-gray-700">
                        <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                        <span>to</span>
                        <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                        <Btn onClick={load} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</Btn>
                    </div>
                </div>
                {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
                {loading && !data && <Spinner />}
                {data && (
                    <>
                        {data.truncated && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{data.total} edits match; showing the newest {data.totals.edits}. Narrow the date range for the full picture.</p>}
                        <Card title="Overview" hint="Edits made through the Transaction Editor in this range (Manila dates).">
                            <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
                                <div><div className="text-2xl font-semibold tabular-nums">{data.totals.edits}</div><div className="text-gray-500">edits</div></div>
                                <div><div className="text-2xl font-semibold tabular-nums">{data.totals.fieldChanges}</div><div className="text-gray-500">field changes</div></div>
                                <div><div className="text-2xl font-semibold tabular-nums">{data.totals.users}</div><div className="text-gray-500">support users</div></div>
                                {Object.entries(data.totals.sources).filter(([, n]) => n > 0).map(([k, n]) => (
                                    <div key={k}><div className="text-2xl font-semibold tabular-nums">{n}</div><div className="text-gray-500">{SOURCE_LABEL[k] ?? k}</div></div>
                                ))}
                            </div>
                        </Card>

                        <Card title="Fixed by hand, never suggested by Analyze" hint="Fields support keeps changing manually (3+ times) with no Analyze rule behind them. These are the best candidates for a new Analyze check.">
                            {data.uncovered.length === 0 ? <p className="text-sm text-gray-500">None in this range.</p> : (
                                <table className="w-full"><thead><tr><Th>Field</Th><Th right>Edits</Th><Th>Most common change (before → after)</Th></tr></thead><tbody>
                                    {data.uncovered.map((f) => (
                                        <tr key={f.key} className="border-t border-gray-100"><Td className="font-medium">{f.key}</Td><Td right>{f.edits}</Td>
                                            <Td>{f.topPairs.slice(0, 2).map((p) => `${p.before} → ${p.after} (×${p.count})`).join('  ·  ')}</Td></tr>
                                    ))}
                                </tbody></table>
                            )}
                        </Card>

                        <Card title="Analyze suggestions: accepted as suggested?" hint="Per rule: how often the saved value equals what Analyze filled in. High = safe to make a one-click fix; low = the rule is often wrong or needs context.">
                            {data.byRule.length === 0 ? <p className="text-sm text-gray-500">No Analyze-sourced saves in this range yet.</p> : (
                                <table className="w-full"><thead><tr><Th>Rule</Th><Th right>Used</Th><Th right>Accepted as-is</Th></tr></thead><tbody>
                                    {data.byRule.map((r) => <tr key={r.rule} className="border-t border-gray-100"><Td className="font-medium">{r.rule}</Td><Td right>{r.uses}</Td><Td right>{rate(r.acceptedRate)} ({r.accepted}/{r.uses})</Td></tr>)}
                                </tbody></table>
                            )}
                        </Card>

                        <Card title="Most edited fields" hint="Every field support changed, with the most common before → after values. Avg change is the mean (after − before) for numeric fields.">
                            <div className="overflow-x-auto"><table className="w-full"><thead><tr><Th>Field</Th><Th right>Edits</Th><Th right>By hand</Th><Th right>From Analyze</Th><Th right>Accepted</Th><Th right>Avg change</Th><Th>Top before → after</Th></tr></thead><tbody>
                                {data.byField.map((f) => (
                                    <tr key={f.key} className="border-t border-gray-100 align-top"><Td className="font-medium">{f.key}</Td><Td right>{f.edits}</Td><Td right>{f.manual}</Td><Td right>{f.suggested}</Td><Td right>{rate(f.acceptedRate)}</Td><Td right>{f.avgDelta ?? '—'}</Td>
                                        <Td>{f.topPairs.slice(0, 3).map((p) => `${p.before} → ${p.after} (×${p.count})`).join('  ·  ')}</Td></tr>
                                ))}
                            </tbody></table></div>
                        </Card>

                        <div className="grid gap-5 lg:grid-cols-2">
                            <Card title="By support user" hint="Share of edits that started from an Analyze suggestion.">
                                <table className="w-full"><thead><tr><Th>User</Th><Th right>Edits</Th><Th right>From Analyze</Th></tr></thead><tbody>
                                    {data.byUser.map((u) => <tr key={u.user_id} className="border-t border-gray-100"><Td>{u.user_name || u.user_id}</Td><Td right>{u.edits}</Td><Td right>{u.suggested}</Td></tr>)}
                                </tbody></table>
                            </Card>
                            <Card title="By branch" hint="Top 15 branches by number of edits.">
                                <table className="w-full"><thead><tr><Th>Branch</Th><Th right>Edits</Th></tr></thead><tbody>
                                    {data.byBranch.map((b) => <tr key={b.branch_id} className="border-t border-gray-100"><Td>{b.name || b.branch_id}</Td><Td right>{b.edits}</Td></tr>)}
                                </tbody></table>
                            </Card>
                        </div>
                    </>
                )}
            </div>
        </Layout>
    );
};

export default FixPatternsPage;
