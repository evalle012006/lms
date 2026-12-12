// POST /api/mobile/group-collection/submit
// body: { clientId, paymentCollection, mcbuCol?, csfCollection? }
// A group leader records a collection for a member of their OWN group (or
// themselves). It lands in qr_cash_collection_entries as 'pending', exactly
// like a staff QR scan, and the office merges it later. Nothing is posted here.

import { clientApiHandler } from '@/services/client-api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, insertQl, updateQl } from '@/lib/graph/graph.util';
import { CLIENT_FIELDS, GROUP_FIELDS, LOAN_FIELDS, QR_CASH_COLLECTION_ENTRY_FIELDS } from '@/lib/graph.fields';
import { loadSettingsSystemDate } from '@/lib/graph.functions';
import { holidayType } from '@/pages/api/v2/settings/holidays/common';
import { offlineLockMessageForGroups } from '@/lib/offline-lock';
import { loadCsfEnabled } from '@/lib/csf-config-server';
import { buildCollectionPayload, checkCollectionDay } from '@/lib/group-leader-collection';
import { logAudit } from '@/lib/audit';
import { generateUUID } from '@/lib/utils';
import moment from 'moment-timezone';
import crypto from 'crypto';

const graph = new GraphProvider();

const CLIENT_TYPE = createGraphType('client', `
    ${CLIENT_FIELDS}
    group { ${GROUP_FIELDS} }
    loans (where: { status: { _eq: "active" } }, order_by: [{ insertedDateTime: desc, loanCycle: desc }], limit: 1) {
        ${LOAN_FIELDS}
    }
`)('clients');
const QR_ENTRY_TYPE = createGraphType('qr_cash_collection_entries', QR_CASH_COLLECTION_ENTRY_FIELDS)('qrEntries');
const CASH_COLLECTION_CHECK_TYPE = createGraphType('cashCollections', '_id draft origin')('cashCollectionCheck');
const SETTINGS_TYPE = createGraphType('transactionSettings', 'minDailyMcbuCollection minWeeklyMcbuCollection minWeeklyMcbuCollectionAccelerated minCsfCollection')('txSettings');

export default clientApiHandler({ post: submit });

const reject = (res, status, code, message) => res.status(status).json({ success: false, code, message });

async function submit(req, res) {
    try {
        const leaderId = req.auth.clientId;
        const { clientId: targetId, paymentCollection, mcbuCol, csfCollection } = req.body || {};

        if (!targetId) return reject(res, 400, 'CLIENT_REQUIRED', 'clientId required.');

        const [leader] = await graph.query(
            queryQl(CLIENT_TYPE, { where: { _id: { _eq: leaderId } }, limit: 1 })
        ).then(r => r.data?.clients ?? []);

        if (!leader || !leader.groupLeader || leader.status !== 'active' || !leader.groupId) {
            return reject(res, 403, 'NOT_GROUP_LEADER', 'Only active group leaders can use this.');
        }

        // Scope: the member must be in the leader's own group. Enforced in the
        // query itself so another group's client is simply "not found".
        const [target] = await graph.query(
            queryQl(CLIENT_TYPE, { where: { _id: { _eq: targetId }, groupId: { _eq: leader.groupId } }, limit: 1 })
        ).then(r => r.data?.clients ?? []);

        if (!target) return reject(res, 403, 'NOT_IN_YOUR_GROUP', 'This client is not in your group.');

        // The LO is working offline in the staff app: no other entries for this group until they sync.
        const offlineMsg = await offlineLockMessageForGroups([target.groupId], null).catch(() => null);
        if (offlineMsg) return reject(res, 200, 'LO_OFFLINE', offlineMsg);
        if (target.status !== 'active') return reject(res, 200, 'CLIENT_INACTIVE', 'This client is no longer active.');

        const loan = target.loans?.[0];
        if (!loan || loan.status !== 'active') return reject(res, 200, 'NO_ACTIVE_LOAN', 'This client has no active loan.');

        const group = target.group;
        const today = moment(await loadSettingsSystemDate()).tz('Asia/Manila');
        const dateStr = today.format('YYYY-MM-DD');

        const holidays = group?.occurence === 'daily'
            ? await graph.query(queryQl(holidayType, {})).then(r => r.data?.holidays ?? [])
            : [];
        const day = checkCollectionDay({
            occurence: group?.occurence, groupDay: group?.day,
            dayName: today.format('dddd'), monthDay: today.format('MM-DD'), holidays,
        });
        if (!day.ok) return reject(res, 200, day.code, day.message);

        const [[settings], csfEnabled] = await Promise.all([
            graph.query(queryQl(SETTINGS_TYPE, { limit: 1 })).then(r => r.data?.txSettings ?? []).then(x => [x[0]]),
            loadCsfEnabled(target.groupId),
        ]);

        const built = buildCollectionPayload({
            paymentCollection, mcbuCol, csfCollection,
            isLeaderRow: target._id === leader._id,
            loan, group, settings, csfEnabled,
        });
        if (!built.ok) return reject(res, 200, built.code, built.message);

        // Already recorded by the office today?
        const [realRow] = await graph.query(
            queryQl(CASH_COLLECTION_CHECK_TYPE, {
                where: { clientId: { _eq: target._id }, dateAdded: { _eq: dateStr } }, limit: 1,
            })
        ).then(r => r.data?.cashCollectionCheck ?? []);
        if (realRow && realRow.draft !== true && realRow.origin !== 'pre-save') {
            return reject(res, 200, 'ALREADY_PROCESSED', "This client's collection for today has already been recorded by the office.");
        }

        const [existing] = await graph.query(
            queryQl(QR_ENTRY_TYPE, {
                where: { clientId: { _eq: target._id }, collectionDate: { _eq: dateStr } },
                order_by: [{ insertedDateTime: 'desc' }], limit: 1,
            })
        ).then(r => r.data?.qrEntries ?? []);

        if (existing?.status === 'merged') {
            return reject(res, 200, 'ALREADY_PROCESSED', "This client's collection for today has already been recorded by the office.");
        }
        // A leader may amend their own pending entry, never one the loan officer submitted.
        if (existing && existing.scannedBy !== leader._id) {
            return reject(res, 200, 'SUBMITTED_BY_OFFICE', 'Your loan officer already submitted this one. Ask them to change it.');
        }

        const leaderName = leader.fullName || `${leader.firstName} ${leader.lastName}`;
        const nowIso = moment().toISOString();
        let referenceCode = existing?.referenceCode;
        const isAmendment = !!existing;

        if (isAmendment) {
            await graph.mutation(updateQl(QR_ENTRY_TYPE, {
                where: { _id: { _eq: existing._id } },
                set: { payload: built.payload, lastEditBy: leader._id, lastEditedByName: leaderName, updatedDateTime: nowIso },
            }));
        } else {
            const branchCode = target.branchId?.slice(-4).toUpperCase() || 'XXXX';
            referenceCode = `QR-${branchCode}-${today.format('MMDDYY')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            await graph.mutation(insertQl(QR_ENTRY_TYPE, {
                objects: [{
                    _id: generateUUID(),
                    clientId: target._id,
                    groupId: target.groupId,
                    branchId: target.branchId,
                    loanId: loan._id,
                    collectionDate: dateStr,
                    payload: built.payload,
                    referenceCode,
                    status: 'pending',
                    scannedBy: leader._id,
                    scannedByName: `${leaderName} (Group Leader)`,
                    scannedAt: nowIso,
                    qrTokenUsed: 'group-leader-app',
                    insertedDateTime: nowIso,
                    updatedDateTime: nowIso,
                }],
            }));
        }

        await logAudit(req, {
            action: isAmendment ? 'QR_DRAFT_AMENDED' : 'QR_DRAFT_SUBMITTED',
            category: 'QR',
            entityType: 'client',
            entityId: target._id,
            userId: leader._id,
            userName: leaderName,
            userRole: 'Group Leader',
            description: `Group leader ${leaderName} ${isAmendment ? 'amended' : 'submitted'} collection for "${target.fullName}" via client app`,
            afterData: { referenceCode, payload: built.payload },
            branchId: target.branchId,
            branchName: target.branchName,
        });

        return res.status(200).json({
            success: true,
            referenceCode,
            payload: built.payload,
            message: isAmendment ? 'Collection updated.' : 'Collection sent to your loan officer.',
        });
    } catch (error) {
        console.error('mobile group-collection submit error:', error);
        return res.status(500).json({ success: false, message: 'Failed to submit collection' });
    }
}
