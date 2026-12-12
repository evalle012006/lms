// src/pages/api/v2/laf/sync.js
// Syncs a single offline LAF entry: uploads photos, inserts to DB.
// Called in a loop from the client-side sync panel for each pending entry.

import { publicApiHandler } from '@/services/public-api-handler';
import { GraphProvider }                      from '@/lib/graph/graph.provider';
import { createGraphType, insertQl, queryQl } from '@/lib/graph/graph.util';
import { TEMP_LOAN_APP_FIELDS }               from '@/lib/graph.fields';
import { generateUUID }                       from '@/lib/utils';
import { logAudit }                           from '@/lib/audit';
import { S3Client, PutObjectCommand }          from '@aws-sdk/client-s3';
import { isBlank }                            from '@/lib/validation-utils';
import { expiredQrGrace, staffFromAuthHeader } from '@/lib/laf/qr-grace';
import { findUserById }                       from '@/lib/graph.functions';
import getConfig                              from 'next/config';

const s3 = new S3Client({
    endpoint:       'https://sgp1.digitaloceanspaces.com',
    region:         'sgp1',
    credentials:    {
        accessKeyId:     process.env.SPACES_ACCESS_KEY,
        secretAccessKey: process.env.SPACES_SECRET_KEY,
    },
    forcePathStyle: false,
});

async function uploadBase64ToSpaces(base64String, key) {
    if (!base64String) return null;
    const buffer = Buffer.from(base64String, 'base64');
    await s3.send(new PutObjectCommand({
        Bucket:      process.env.SPACES_BUCKET,
        Key:         key,
        Body:        buffer,
        ContentType: 'image/jpeg',
        ACL:         'private',
    }));
    return key;
}
import moment                                 from 'moment';
import crypto                                 from 'crypto';

const SPACES_ROOT = process.env.SPACES_ROOT || 'lms';

const graph = new GraphProvider();

const TEMP_TYPE = createGraphType(
    'temporaryLoanApplications', TEMP_LOAN_APP_FIELDS
)('temporaryLoanApplications');

const BRANCH_FLAG_TYPE = createGraphType('branches', '_id skipClientFaceVerify skipClientFaceVerifyUntil')('branches');
const GROUP_TYPE = createGraphType('groups', `
    _id name branchId loanOfficerId qrToken qrExpiresAt
    branch { _id name code }
`)('groups');

import { withRequestReceipt } from '@/services/request-receipt-service';

// Resending the same offline entry (web queue or staff app outbox) returns the first answer
// instead of inserting the application again. Keyed by the entry's offlineId per QR token.
const offlineKey = (req) => {
    const id = req.body?.offlineId || req.headers['x-request-id'];
    return id && req.body?.qrToken ? { requestId: String(id), userId: `laf-offline:${req.body.qrToken}` } : null;
};

export default publicApiHandler({ post: withRequestReceipt('laf/sync', syncEntry, { key: offlineKey }) });

async function syncEntry(req, res) {
    const {
        qrToken, offlineId, groupId, loId, branchId,
        clientType, existingClientId, existingLoanId,
        firstName, lastName, middleName, birthdate, contactNumber,
        addressStreetNo, addressBarangayDistrict,
        addressMunicipalityCity, addressProvince, addressZipCode,
        landmark, distanceFromBranch,
        loanAmount, loanPurpose,
        guarantorFirstName, guarantorLastName,
        guarantorRelationship, guarantorContactNumber,
        governmentIdType, governmentIdNumber,
        lafPhotoBase64, idPhotoBase64, selfieBase64,
    } = req.body;

    // FIX: isBlank instead of truthiness — "   " is truthy and used to be stored as ''
    if (!qrToken || !groupId || isBlank(firstName) || isBlank(lastName)) {
        return res.status(200).json({ success: false, message: 'Missing required fields.' });
    }

    // Validate QR token
    const [group] = await graph.query(
        queryQl(GROUP_TYPE, { where: { qrToken: { _eq: qrToken } } })
    ).then(r => r.data?.groups ?? []);

    if (!group) return res.status(200).json({ success: false, message: 'QR token not found.' });
    if (group.qrExpiresAt && moment().isAfter(moment(group.qrExpiresAt))) {
        // Staff app grace (lib/laf/qr-grace.js): filled in while the QR was valid, synced late.
        const staffId = staffFromAuthHeader(req.headers.authorization, getConfig().serverRuntimeConfig.secret);
        const staff = staffId ? await findUserById(staffId).catch(() => null) : null;
        const branch = staff ? await graph.query(queryQl(BRANCH_FLAG_TYPE, { where: { _id: { _eq: group.branchId } } })).then(r => r.data?.branches?.[0] ?? null).catch(() => null) : null;
        const grace = expiredQrGrace({ group, staff, enteredAt: req.body.enteredAt || req.headers['x-entered-at'], branch });
        if (!grace.ok) {
            return res.status(200).json({ success: false, message: 'QR code expired. Ask LO to regenerate.' });
        }
        req.auth = { sub: staff._id };
        await logAudit(req, {
            action: 'LAF_QR_GRACE', category: 'LAF', severity: 'WARNING', branchId: group.branchId,
            description: `Offline LAF accepted after the group QR expired (${group.name}); entered ${req.body.enteredAt || req.headers['x-entered-at']}`,
            metadata: { offlineId, groupId: group._id, qrExpiresAt: group.qrExpiresAt },
        }).catch(() => undefined);
    }

    // Upload photos from base64
    const uuid = generateUUID();
    let lafPhotoKey = null, governmentIdPhotoKey = null, selfieWithIdPhotoKey = null;
    try {
        if (lafPhotoBase64) lafPhotoKey = await uploadBase64ToSpaces(lafPhotoBase64, `${SPACES_ROOT}/laf-photos/${uuid}/${Date.now()}-laf.jpg`);
        if (idPhotoBase64)  governmentIdPhotoKey = await uploadBase64ToSpaces(idPhotoBase64, `${SPACES_ROOT}/laf-id-photos/${uuid}/${Date.now()}-id.jpg`);
        if (selfieBase64)   selfieWithIdPhotoKey = await uploadBase64ToSpaces(selfieBase64, `${SPACES_ROOT}/laf-selfie-with-id/${uuid}/${Date.now()}-selfie.jpg`);
    } catch (err) {
        return res.status(200).json({ success: false, message: `Photo upload failed: ${err.message}` });
    }

    // Generate CI reference code
    const branchCode      = group.branch?.code || branchId?.slice(-4).toUpperCase() || 'XXXX';
    const dateStr         = moment().format('MMDDYY');
    const suffix          = crypto.randomBytes(3).toString('hex').toUpperCase();
    const ciReferenceCode = `CI-${branchCode}-${dateStr}-${suffix}`;
    const insertId        = generateUUID();

    await graph.mutation(
        insertQl(TEMP_TYPE, {
            objects: [{
                _id: insertId, ciReferenceCode,
                branchId: group.branchId, groupId: group._id, loId: group.loanOfficerId,
                firstName:  firstName?.trim().toUpperCase(),
                lastName:   lastName?.trim().toUpperCase(),
                middleName: middleName?.trim().toUpperCase() || '',
                birthdate, contactNumber,
                addressStreetNo, addressBarangayDistrict,
                addressMunicipalityCity, addressProvince,
                addressZipCode:         addressZipCode        || '',
                landmark:               landmark              || null,
                distanceFromBranch:     distanceFromBranch    || null,
                loanAmount:             parseFloat(loanAmount) || 0,
                loanPurpose:            loanPurpose            || null,
                // FIX: trim + uppercase to match submit.js; blank → null
                guarantorFirstName:     guarantorFirstName?.trim().toUpperCase() || null,
                guarantorLastName:      guarantorLastName?.trim().toUpperCase()  || null,
                guarantorRelationship:  guarantorRelationship  || null,
                guarantorContactNumber: guarantorContactNumber || null,
                lafPhotoKey,
                governmentIdType:       governmentIdType       || null,
                governmentIdNumber:     governmentIdNumber     || null,
                governmentIdPhotoKey:   governmentIdPhotoKey   || null,
                selfieWithIdPhotoKey:   selfieWithIdPhotoKey   || null,
                clientType:             clientType             || 'prospect',
                existingClientId:       existingClientId       || null,
                existingLoanId:         existingLoanId         || null,
                isOffline:              true,
                syncedAt:               moment().toISOString(),
                status:                 'pending',
                submittedAt:            moment().toISOString(),
                dateAdded:              moment().format('YYYY-MM-DD'),
                expiresAt:              moment().add(30, 'days').toISOString(),
            }],
        })
    );

    await logAudit(req, {
        action: 'LAF_OFFLINE_SYNCED', category: 'LAF', severity: 'INFO',
        entityType: 'temporaryLoanApplication', entityId: insertId,
        description: `Offline LAF synced for ${firstName} ${lastName} (public offline queue, loId: ${loId || 'unknown'})`,
        branchId: group.branchId, branchName: group.branch?.name,
        metadata: { offlineId, groupId: group._id, groupName: group.name, ciReferenceCode, clientType },
    });

    return res.status(200).json({
        success: true, ciReferenceCode, applicationId: insertId,
        message: 'Application synced successfully.',
    });
}