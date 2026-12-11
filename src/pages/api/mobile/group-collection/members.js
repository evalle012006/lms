// GET /api/mobile/group-collection/members
// For a group leader only: the members of THEIR OWN group, with today's
// pending entry (if any) so the app can show what was already submitted.
// The group comes from the leader's own record, never from the request.

import { clientApiHandler } from '@/services/client-api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { CLIENT_FIELDS, GROUP_FIELDS, LOAN_FIELDS, QR_CASH_COLLECTION_ENTRY_FIELDS } from '@/lib/graph.fields';
import { loadSettingsSystemDate } from '@/lib/graph.functions';
import { holidayType } from '@/pages/api/v2/settings/holidays/common';
import { loadCsfEnabled } from '@/lib/csf-config-server';
import { resolveWeeklyMcbuMinimum } from '@/lib/mcbu-target-utils';
import { checkCollectionDay } from '@/lib/group-leader-collection';
import moment from 'moment-timezone';

const graph = new GraphProvider();

const CLIENT_TYPE = createGraphType('client', `
    ${CLIENT_FIELDS}
    group { ${GROUP_FIELDS} }
    loans (where: { status: { _eq: "active" } }, order_by: [{ insertedDateTime: desc, loanCycle: desc }], limit: 1) {
        ${LOAN_FIELDS}
    }
`)('clients');
const QR_ENTRY_TYPE = createGraphType('qr_cash_collection_entries', QR_CASH_COLLECTION_ENTRY_FIELDS)('qrEntries');
const SETTINGS_TYPE = createGraphType('transactionSettings', 'minDailyMcbuCollection minWeeklyMcbuCollection minWeeklyMcbuCollectionAccelerated minCsfCollection')('txSettings');

export default clientApiHandler({ get: listMembers });

async function listMembers(req, res) {
    try {
        const { clientId } = req.auth;

        const [leader] = await graph.query(
            queryQl(CLIENT_TYPE, { where: { _id: { _eq: clientId } }, limit: 1 })
        ).then(r => r.data?.clients ?? []);

        if (!leader || !leader.groupLeader || leader.status !== 'active' || !leader.groupId) {
            return res.status(403).json({ success: false, code: 'NOT_GROUP_LEADER', message: 'Only active group leaders can use this.' });
        }

        const group = leader.group;
        const today = moment(await loadSettingsSystemDate()).tz('Asia/Manila');
        const dateStr = today.format('YYYY-MM-DD');

        const [members, entries, [settings], holidays, csfEnabled] = await Promise.all([
            graph.query(queryQl(CLIENT_TYPE, {
                where: { groupId: { _eq: leader.groupId }, status: { _eq: 'active' } },
                order_by: [{ lastName: 'asc' }],
            })).then(r => r.data?.clients ?? []),
            graph.query(queryQl(QR_ENTRY_TYPE, {
                where: { groupId: { _eq: leader.groupId }, collectionDate: { _eq: dateStr } },
            })).then(r => r.data?.qrEntries ?? []),
            graph.query(queryQl(SETTINGS_TYPE, { limit: 1 })).then(r => r.data?.txSettings ?? []).then(x => [x[0]]),
            group?.occurence === 'daily'
                ? graph.query(queryQl(holidayType, {})).then(r => r.data?.holidays ?? [])
                : Promise.resolve([]),
            loadCsfEnabled(leader.groupId),
        ]);

        const day = checkCollectionDay({
            occurence: group?.occurence,
            groupDay: group?.day,
            dayName: today.format('dddd'),
            monthDay: today.format('MM-DD'),
            holidays,
        });

        const entryByClient = new Map(entries.map(e => [e.clientId, e]));

        const rows = members
            .filter(m => m.loans?.[0]?.status === 'active')
            .map(m => {
                const loan = m.loans[0];
                const e = entryByClient.get(m._id);
                const isLeader = m._id === leader._id;
                return {
                    clientId: m._id,
                    fullName: m.fullName || `${m.lastName}, ${m.firstName}`,
                    isLeader,
                    activeLoan: loan.activeLoan,
                    loanBalance: loan.loanBalance,
                    entry: e ? {
                        status: e.status,
                        referenceCode: e.referenceCode,
                        payload: e.payload,
                        // editable only while pending AND it was the leader's own submission
                        editable: e.status === 'pending' && e.scannedBy === leader._id,
                        submittedByOffice: e.scannedBy !== leader._id,
                    } : null,
                };
            });

        return res.status(200).json({
            success: true,
            data: {
                group: { name: group?.name, occurence: group?.occurence, day: group?.day },
                collectionDate: dateStr,
                dayValidity: day.ok ? { allowed: true } : { allowed: false, reason: day.message },
                csfAllowed: !!csfEnabled,
                limits: {
                    minMcbuPerInstallment: group?.occurence === 'weekly'
                        ? resolveWeeklyMcbuMinimum(settings, group?.weeklyScheduleType)
                        : (settings?.minDailyMcbuCollection ?? 0),
                    minCsfCollection: settings?.minCsfCollection ?? 0,
                },
                members: rows,
            },
        });
    } catch (error) {
        console.error('mobile group-collection members error:', error);
        return res.status(500).json({ success: false, message: 'Failed to load group members' });
    }
}
