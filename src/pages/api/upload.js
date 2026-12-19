import { S3Client, ListObjectsV2Command, DeleteObjectCommand, CopyObjectCommand } from "@aws-sdk/client-s3";
import multer from 'multer';
import multerS3 from 'multer-s3';
import { serverRuntimeConfig } from '@/lib/runtime-config';
import jwt from 'jsonwebtoken';
import { loadAuthUser } from '@/services/auth-access';

const s3Client = new S3Client({
    endpoint: "https://sgp1.digitaloceanspaces.com",
    region: "sgp1",
    credentials: {
        accessKeyId: process.env.SPACES_ACCESS_KEY,
        secretAccessKey: process.env.SPACES_SECRET_KEY,
    },
    forcePathStyle: false,
});

const deleteExistingFile = async (bucket, prefix) => {
    const listResponse = await s3Client.send(new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        MaxKeys: 1,
    }));
    if (listResponse.Contents?.length > 0) {
        await s3Client.send(new DeleteObjectCommand({
            Bucket: bucket,
            Key: listResponse.Contents[0].Key,
        }));
    }
};

// ── Sanitize filename: remove spaces and special chars ────────────────
const sanitizeFilename = (name) =>
    name
        .replace(/\s+/g, '_')
        .replace(/[^\w.\-]/g, '')
        .toLowerCase();

// Origins the PUBLIC pages (PublicLAFForm / FaceLivenessStep) may upload to without a login.
// Anonymous uploads: images only, never replace an existing file, tiny/short ids only.
const PUBLIC_ORIGINS = new Set(['laf-photos', 'laf-id-photos', 'laf-selfie-with-id', 'face-enroll-thumbnail']);
// Every other origin needs a staff login. Origins are a fixed list, never a free-form path.
const STAFF_ORIGINS = new Set([
    'clients', 'client-programs', 'client-program-attachments', 'profiles', 'ci-selfies', 'unclaimed-transactions',
    'face-verify-debug', 'disbursement', 'guarantor-photos', 'guarantor-id-photos', 'branch-closing-documents',
]);
const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ANON_MAX_FILE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = /^image\/(jpeg|jpg|png|webp|gif|heic|heif)$/i;
const DOC_TYPES = new Set([
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);


// Token is optional here: returns the active user, or null when there is no valid login.
async function getStaffUser(req) {
    const header = req.headers['authorization'] || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return null;
    try {
        const payload = jwt.verify(token, serverRuntimeConfig.secret, { algorithms: ['HS256'] });
        return await loadAuthUser(payload.sub);
    } catch {
        return null;
    }
}

const upload = multer({
    limits: { fileSize: MAX_FILE_BYTES, files: 1 },
    fileFilter: (req, file, cb) => {
        const type = String(file.mimetype || '');
        if (IMAGE_TYPES.test(type) || DOC_TYPES.has(type)) return cb(null, true);
        cb(new Error('File type not allowed'));
    },
    storage: multerS3({
        s3: s3Client,
        bucket: process.env.SPACES_BUCKET,
        key: function (req, file, cb) {
            // Sanitize at upload time — covers all origins globally
            const sanitized = sanitizeFilename(file.originalname);
            cb(null, `temp/${Date.now()}-${sanitized}`);
        },
    }),
}).single('file');

const dropTemp = (key) =>
    key ? s3Client.send(new DeleteObjectCommand({ Bucket: process.env.SPACES_BUCKET, Key: key })).catch(() => {}) : null;

export const config = {
    api: { bodyParser: false },
};

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', ['POST']);
        return res.status(405).end(`Method ${req.method} Not Allowed`);
    }

    try {
        await new Promise((resolve, reject) => {
            upload(req, res, async function (err) {
                if (err) return reject(err);
                if (!req.file) return reject(new Error('No file uploaded'));

                try {
                    const origin = String(req.body.origin || '');
                    const uuid   = String(req.body.uuid   || '');

                    // Who is allowed to write where (see PUBLIC_ORIGINS / STAFF_ORIGINS above)
                    const staff = await getStaffUser(req);
                    const isPublicOrigin = PUBLIC_ORIGINS.has(origin);
                    const fail = (status, message) => { const e = new Error(message); e.status = status; return e; };
                    // branch-closing-documents uses `${branchId}/${date}/${docType}/v${n}`; every segment must still be safe
                    const idOk = origin === 'branch-closing-documents'
                        ? uuid.split('/').length <= 6 && uuid.split('/').every((seg) => SAFE_ID.test(seg))
                        : SAFE_ID.test(uuid);
                    if (!idOk) throw fail(400, 'Invalid upload id');
                    if (!staff && !isPublicOrigin) throw fail(401, 'Please sign in to upload');
                    if (!isPublicOrigin && !STAFF_ORIGINS.has(origin)) throw fail(400, 'Invalid upload origin');
                    if (!staff) {
                        // anonymous: image only, small, never overwrites/deletes anything
                        if (!IMAGE_TYPES.test(String(req.file.mimetype || ''))) throw fail(400, 'Images only');
                        if (req.file.size > ANON_MAX_FILE_BYTES) throw fail(400, 'File too large');
                    }
                    const prefix = `${process.env.SPACES_ROOT}/${origin}/${uuid}/`;
                    const keepExisting = !staff || req.body.keepExisting === 'true';

                    // Delete existing file in destination folder, unless the caller
                    // wants to remove old files itself later (e.g. only after ALL
                    // new files uploaded successfully).
                    if (!keepExisting) {
                        await deleteExistingFile(process.env.SPACES_BUCKET, prefix);
                    }

                    // Final key — reuse sanitized filename from temp key
                    const filename = req.file.key.split('/').pop();
                    const newKey   = `${prefix}${filename}`;

                    // Copy from temp → final (encode each path segment)
                    const encodedSource = req.file.key
                        .split('/')
                        .map(seg => encodeURIComponent(seg))
                        .join('/');

                    await s3Client.send(new CopyObjectCommand({
                        Bucket:     process.env.SPACES_BUCKET,
                        CopySource: `${process.env.SPACES_BUCKET}/${encodedSource}`,
                        Key:        newKey,
                    }));

                    // Delete temp file
                    await s3Client.send(new DeleteObjectCommand({
                        Bucket: process.env.SPACES_BUCKET,
                        Key:    req.file.key,
                    }));

                    req.file.key = newKey;
                    resolve();
                } catch (innerErr) {
                    await dropTemp(req.file?.key);
                    reject(innerErr);
                }
            });
        });

        // Return only the storage key — never a public URL
        res.status(200).json({ fileKey: req.file.key });

    } catch (error) {
        if (error.status === 400 || error.status === 401) {
            return res.status(error.status).json({ error: error.message });
        }
        console.error('Upload error:', error);
        // Return 200 so fetchWrapper/fetch doesn't throw on status
        // Client checks for absence of fileKey to detect failure
        res.status(200).json({ error: 'Failed to upload file', details: error.message });
    }
}