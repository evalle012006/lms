// src/lib/api/spaces-access.js  (server only)
// Which Spaces objects may this user get a signed URL for?
//  - key must live under SPACES_ROOT, no traversal, and never the upload staging area (temp/)
//  - keys whose folder id points at a record (client, loan, branch closing documents, CI / LAF application) are only
//    given to users whose branch scope covers that record. Records that cannot be found (a photo uploaded just before
//    its record is saved) and shared folders (staff profile photos) stay open to any logged-in user, as before.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { getBranchScope, branchInScope, branchesOf } from '@/lib/api/access-scope';

const graph = new GraphProvider();
export const SPACES_ROOT = process.env.SPACES_ROOT || 'lms';

const LAF_ORIGINS = new Set(['laf-photos', 'laf-id-photos', 'face-enroll-thumbnail', 'laf-selfie-with-id']);
const LAF_KEY_COLUMNS = ['lafPhotoKey', 'governmentIdPhotoKey', 'faceEnrollPhotoKey', 'selfieWithIdPhotoKey'];
const APPLICATION_TYPE = createGraphType('temporaryLoanApplications', `_id branchId status ${LAF_KEY_COLUMNS.join(' ')}`)('applications');

/** false when the key can never be served (outside root, traversal, staging). */
export function isServableKey(objectKey) {
    if (typeof objectKey !== 'string' || !objectKey || objectKey.includes('..') || objectKey.includes('\\')) return false;
    if (!objectKey.startsWith(`${SPACES_ROOT}/`)) return false;
    return !objectKey.startsWith(`${SPACES_ROOT}/temp/`) && !objectKey.startsWith('temp/');
}

const parts = (objectKey) => {
    const [, origin, id, ...rest] = objectKey.split('/');
    return { origin, id, rest };
};

/** Returns the Set of object keys (from `objectKeys`) the user may be signed for. */
export async function filterAllowedKeys(user, objectKeys) {
    const keys = [...new Set(objectKeys)].filter(isServableKey);
    const scope = await getBranchScope(user);
    if (scope.all) return new Set(keys);

    const byKind = { client: new Map(), loan: new Map() };   // recordId -> [keys]
    const closing = [];                                       // [key, branchId]
    const lafKeys = [];
    const ciKeys = new Map();                                 // applicationId -> [keys]
    const add = (map, id, key) => { if (!map.has(id)) map.set(id, []); map.get(id).push(key); };

    for (const key of keys) {
        const { origin, id } = parts(key);
        if (!origin || !id) continue;
        if (origin === 'clients' || origin === 'guarantor-photos' || origin === 'guarantor-id-photos') add(byKind.client, id, key);
        else if (origin === 'disbursement') add(byKind.loan, id.replace(/^client-/, ''), key);
        else if (origin === 'branch-closing-documents') closing.push([key, id]);
        else if (origin === 'ci-selfies') add(ciKeys, id, key);
        else if (LAF_ORIGINS.has(origin)) lafKeys.push(key);
    }

    const denied = new Set();
    const deny = (ks) => ks.forEach((k) => denied.add(k));

    for (const kind of ['client', 'loan']) {
        if (!byKind[kind].size) continue;
        const owners = await branchesOf(kind, [...byKind[kind].keys()]);
        for (const [id, ks] of byKind[kind]) if (owners.has(id) && !branchInScope(scope, owners.get(id))) deny(ks);
    }
    for (const [key, branchId] of closing) if (!branchInScope(scope, branchId)) denied.add(key);

    if (ciKeys.size || lafKeys.length) {
        const where = { _or: [] };
        if (ciKeys.size) where._or.push({ _id: { _in: [...ciKeys.keys()] } });
        if (lafKeys.length) LAF_KEY_COLUMNS.forEach((c) => where._or.push({ [c]: { _in: lafKeys } }));
        const apps = await graph.query(queryQl(APPLICATION_TYPE, { where })).then((r) => r.data?.applications ?? []);
        for (const app of apps) {
            // promoted applications' photos are now client photos shown across the app: only the CI working set is scoped
            if (app.status === 'promoted') continue;
            if (branchInScope(scope, app.branchId)) continue;
            if (ciKeys.has(app._id)) deny(ciKeys.get(app._id));
            LAF_KEY_COLUMNS.forEach((c) => app[c] && lafKeys.includes(app[c]) && denied.add(app[c]));
        }
    }

    return new Set(keys.filter((k) => !denied.has(k)));
}
