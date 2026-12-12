// Makes a save safe to resend. The staff mobile app sends X-Request-Id (one id per save,
// reused when it resends the same save). The first request runs; any resend gets the first
// answer back, marked replayed, instead of posting the same money again.
// Requests without the header (the web) pass straight through.

import moment from 'moment';

import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, insertQl, queryQl, updateQl, deleteQl } from '@/lib/graph/graph.util';
import { getClientInfo } from '@/lib/client-info';

const graph = new GraphProvider();
export const requestReceiptGraph = graph;

const RECEIPT_TYPE = createGraphType('request_receipts', `
  request_id user_id endpoint status http_status response created_at finished_at
`)('request_receipts');

// A receipt stuck in 'processing' this long (server crash mid-save) no longer blocks a resend.
const STALE_PROCESSING_MINUTES = 10;

const keyWhere = (requestId, userId) => ({ request_id: { _eq: requestId }, user_id: { _eq: userId } });

async function findReceipt(requestId, userId) {
    const r = await graph.query(queryQl(RECEIPT_TYPE, { where: keyWhere(requestId, userId), limit: 1 }));
    return r?.data?.request_receipts?.[0] ?? null;
}

// Wraps the res so the first answer can be stored.
function captureResponse(res) {
    const captured = { statusCode: 200, body: undefined };
    const origStatus = res.status.bind(res);
    const origJson = res.json.bind(res);
    const origSend = typeof res.send === 'function' ? res.send.bind(res) : null;
    res.status = (code) => { captured.statusCode = code; origStatus(code); return res; };
    res.json = (body) => { captured.body = body; return origJson(body); };
    // Some handlers (loans/save) answer with res.send(object).
    if (origSend) {
        res.send = (body) => {
            if (body && typeof body === 'object' && !Buffer.isBuffer(body)) captured.body = body;
            return origSend(body);
        };
    }
    return captured;
}

/**
 * @param {string} endpoint  name stored on the receipt, e.g. 'cash-collections/saveV2'
 * @param {(req, res) => Promise<any>} handler
 */
// opts.key(req) -> { requestId, userId } for public endpoints with no signed-in user (offline LAF sync).
export const withRequestReceipt = (endpoint, handler, opts = {}) => async (req, res) => {
    const custom = opts.key ? opts.key(req) : null;
    const requestId = custom?.requestId ?? getClientInfo(req)?.requestId;
    const userId = custom?.userId ?? req?.auth?.sub;
    if (!requestId || !userId) return handler(req, res);

    const existing = await findReceipt(requestId, userId);
    if (existing) {
        if (existing.status === 'done') {
            const body = existing.response && typeof existing.response === 'object'
                ? { ...existing.response, replayed: true }
                : { success: true, replayed: true };
            return res.status(existing.http_status || 200).json(body);
        }
        const startedMinutesAgo = moment().diff(moment(existing.created_at), 'minutes');
        if (startedMinutesAgo < STALE_PROCESSING_MINUTES) {
            return res.status(409).json({
                success: false, error: true, errorCode: 'REQUEST_IN_PROGRESS',
                message: 'This save is still being processed. Please wait a moment, then reload to check it.',
            });
        }
        await graph.mutation(deleteQl(RECEIPT_TYPE, keyWhere(requestId, userId)));
    }

    try {
        await graph.mutation(insertQl(RECEIPT_TYPE, {
            objects: [{ request_id: requestId, user_id: userId, endpoint, status: 'processing' }],
        }));
    } catch (e) {
        // Another copy of the same request got in first.
        return res.status(409).json({
            success: false, error: true, errorCode: 'REQUEST_IN_PROGRESS',
            message: 'This save is still being processed. Please wait a moment, then reload to check it.',
        });
    }

    const captured = captureResponse(res);
    let kept = false;
    try {
        const out = await handler(req, res);
        // Keep the receipt only when the save went through; a refused or failed save may be
        // fixed and resent with the same id.
        if (captured.statusCode >= 200 && captured.statusCode < 300 && captured.body?.success !== false && !captured.body?.error) {
            await graph.mutation(updateQl(RECEIPT_TYPE, {
                set: { status: 'done', http_status: captured.statusCode, response: captured.body ?? null, finished_at: moment().toISOString() },
                where: keyWhere(requestId, userId),
            }));
            kept = true;
        }
        return out;
    } finally {
        if (!kept) {
            await graph.mutation(deleteQl(RECEIPT_TYPE, keyWhere(requestId, userId))).catch(() => {});
        }
    }
};
