// src/pages/api/v2/clients/files.js
// GET ?clientId=xxx
// Returns every file we hold for this client, each tagged with the stage it was
// uploaded in (Client profile, Application/LAF, CI, Loan, Face enrollment, Program).
//
// Sources (all private Spaces keys, signed on the client via useSignedUrl):
//   client                       profile, governmentIdPhotoKey, selfieWithIdPhotoKey, faceEnrollPhotoKey
//   temporaryLoanApplications    lafPhotoKey, governmentIdPhotoKey, selfieWithIdPhotoKey, faceEnrollPhotoKey
//                                (linked by existingClientId OR promotedClientId, same as laf-ci-history)
//   ciInvestigations             selfieKey (by ciReferenceCode of the linked applications)
//   loans                        disbursementPhotoKey, guarantorPhotoKey, guarantorIdPhotoKey
//   disbursement_client_photos   photo_key
//   client_face_enrollments      photo_key
//   client_program_attachments   file_key / file_name / file_type (via client_programs)
//
// The same key often lives on more than one row (a promoted application's photos become
// the client's profile photos), so keys are de-duplicated and the EARLIEST stage wins.
// Scope: same gate as the rest of the client page (resolveClientInScope), not CI-only.

import { apiHandler }               from '@/services/api-handler';
import { GraphProvider }            from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { findUserById }             from '@/lib/graph.functions';
import { resolveClientInScope }     from '@/lib/client-scope';
import { extractKeyFromValue }      from '@/lib/fileUtils';

const graph = new GraphProvider();

const CLIENT_TYPE = createGraphType('client', `
    _id profile governmentIdPhotoKey selfieWithIdPhotoKey faceEnrollPhotoKey
    governmentIdType dateAdded
`);
const APP_TYPE = createGraphType('temporaryLoanApplications', `
    _id ciReferenceCode status submittedAt dateAdded
    lafPhotoKey governmentIdPhotoKey selfieWithIdPhotoKey faceEnrollPhotoKey
`);
const CI_TYPE = createGraphType('ciInvestigations', `
    _id ciReferenceCode selfieKey decision investigatedAt
`);
const LOAN_TYPE = createGraphType('loans', `
    _id loanCycle dateGranted status
    disbursementPhotoKey disbursementPhotoAt guarantorPhotoKey guarantorIdPhotoKey
`);
const DISB_TYPE = createGraphType('disbursement_client_photos', `
    _id loan_id photo_key captured_at
`);
const FACE_TYPE = createGraphType('client_face_enrollments', `
    _id photo_key source version enrolled_at created_at loan_id
`);
const PROGRAM_TYPE = createGraphType('client_programs', `
    _id program_type scholar_name
    client_program_attachments { _id file_name file_key file_type uploaded_at }
`);

// Order = priority when the same key is found on several rows (earliest stage first).
const STAGES = ['application', 'ci', 'loan', 'face', 'program', 'client'];

export default apiHandler({ get: getClientFiles });

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|heic|heif|avif)$/i;

function kindOf(key, mime) {
    const m = (mime || '').toLowerCase();
    const k = (key || '').split('?')[0];
    if (m.startsWith('image/') || IMAGE_EXT.test(k)) return 'image';
    if (m === 'application/pdf' || /\.pdf$/i.test(k)) return 'pdf';
    if (/\.(docx?|xlsx?|pptx?|csv|txt|rtf)$/i.test(k) || m.includes('word') || m.includes('sheet') || m.includes('officedocument')) return 'document';
    // Photo-key columns hold images even when the stored name has no extension.
    return 'unknown';
}

function nameFromKey(key) {
    try { return decodeURIComponent(key.split('/').pop() || key); } catch { return key.split('/').pop() || key; }
}

async function getClientFiles(req, res) {
    const { clientId } = req.query;
    if (typeof clientId !== 'string' || !clientId) {
        return res.status(200).json({ success: false, message: 'clientId required.' });
    }

    const user = await findUserById(req.auth?.sub);
    if (!user) return res.status(200).json({ success: false, message: 'Not allowed.' });
    if (!(await resolveClientInScope(user, clientId))) {
        return res.status(200).json({ success: false, message: 'Client not found.' });
    }

    const run = (type, alias, opts) =>
        graph.query(queryQl(type(alias), opts)).then(r => r.data?.[alias] ?? []);

    const [clients, apps, loans, disb, faces, programs] = await Promise.all([
        run(CLIENT_TYPE,  'c',  { where: { _id: { _eq: clientId } }, limit: 1 }),
        run(APP_TYPE,     'a',  { where: { _or: [
            { existingClientId: { _eq: clientId } },
            { promotedClientId: { _eq: clientId } },
        ] }, order_by: [{ dateAdded: 'desc' }] }),
        run(LOAN_TYPE,    'l',  { where: { clientId: { _eq: clientId } }, order_by: [{ dateGranted: 'desc' }] }),
        run(DISB_TYPE,    'd',  { where: { client_id: { _eq: clientId } } }),
        run(FACE_TYPE,    'f',  { where: { client_id: { _eq: clientId } } }),
        run(PROGRAM_TYPE, 'p',  { where: { client_id: { _eq: clientId } } }),
    ]);

    const refCodes = apps.map(a => a.ciReferenceCode).filter(Boolean);
    const cis = refCodes.length
        ? await run(CI_TYPE, 'ci', { where: { ciReferenceCode: { _in: refCodes } } })
        : [];

    const loanById = {};
    loans.forEach(l => { loanById[l._id] = l; });

    const files = [];
    const seen = new Map(); // normalized key -> index in files

    const add = ({ key, mime, label, stage, source, date, name }) => {
        const k = extractKeyFromValue(key);
        if (!k || k.includes('..')) return;
        const entry = {
            id: `${stage}:${source?.id || 'client'}:${label}`,
            key: k,
            name: name || nameFromKey(k),
            label,
            kind: kindOf(k, mime),
            mime: mime || null,
            stage,
            source: source || null, // { id, ref, text } — what it was uploaded under
            date: date || null,
        };
        if (seen.has(k)) {
            const i = seen.get(k);
            if (STAGES.indexOf(stage) < STAGES.indexOf(files[i].stage)) files[i] = entry;
            return;
        }
        seen.set(k, files.length);
        files.push(entry);
    };

    const client = clients[0] || {};
    add({ key: client.profile,              label: 'Profile photo',   stage: 'client', date: client.dateAdded });
    add({ key: client.governmentIdPhotoKey, label: 'Government ID',   stage: 'client' });
    add({ key: client.selfieWithIdPhotoKey, label: 'Selfie with ID',  stage: 'client' });
    add({ key: client.faceEnrollPhotoKey,   label: 'Face enrollment', stage: 'client' });

    apps.forEach(a => {
        const source = { id: a._id, ref: a.ciReferenceCode, text: a.ciReferenceCode ? `Application ${a.ciReferenceCode}` : 'Application' };
        const date = a.submittedAt || a.dateAdded;
        add({ key: a.lafPhotoKey,           label: 'LAF photo',       stage: 'application', source, date });
        add({ key: a.governmentIdPhotoKey,  label: 'Government ID',   stage: 'application', source, date });
        add({ key: a.selfieWithIdPhotoKey,  label: 'Selfie with ID',  stage: 'application', source, date });
        add({ key: a.faceEnrollPhotoKey,    label: 'Face enrollment', stage: 'application', source, date });
    });

    cis.forEach(c => {
        const source = { id: c._id, ref: c.ciReferenceCode, text: c.ciReferenceCode || 'CI' };
        add({ key: c.selfieKey, label: 'CI selfie', stage: 'ci', source, date: c.investigatedAt });
    });

    loans.forEach(l => {
        const source = { id: l._id, ref: null, text: `Loan cycle ${l.loanCycle ?? '-'}` };
        const date = l.dateGranted;
        add({ key: l.disbursementPhotoKey, label: 'Disbursement photo', stage: 'loan', source, date: l.disbursementPhotoAt || date });
        add({ key: l.guarantorPhotoKey,    label: 'Guarantor photo',    stage: 'loan', source, date });
        add({ key: l.guarantorIdPhotoKey,  label: 'Guarantor ID',       stage: 'loan', source, date });
    });

    disb.forEach(d => {
        const loan = loanById[d.loan_id];
        const source = { id: d.loan_id, ref: null, text: `Loan cycle ${loan?.loanCycle ?? '-'}` };
        add({ key: d.photo_key, label: 'Disbursement photo', stage: 'loan', source, date: d.captured_at });
    });

    faces.forEach(f => {
        const source = { id: f._id, ref: null, text: f.source ? `Face enrollment (${f.source})` : 'Face enrollment' };
        add({ key: f.photo_key, label: 'Face enrollment', stage: 'face', source, date: f.enrolled_at || f.created_at });
    });

    programs.forEach(p => {
        const source = { id: p._id, ref: null, text: `Program: ${p.program_type || '-'}${p.scholar_name ? ` · ${p.scholar_name}` : ''}` };
        (p.client_program_attachments || []).forEach(a => {
            add({ key: a.file_key, mime: a.file_type, name: a.file_name, label: 'Program attachment', stage: 'program', source, date: a.uploaded_at });
        });
    });

    files.sort((x, y) => new Date(y.date || 0) - new Date(x.date || 0));

    return res.status(200).json({ success: true, files });
}
