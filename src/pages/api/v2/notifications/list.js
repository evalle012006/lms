import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { apiHandler } from '@/services/api-handler';
import logger from '@/logger';
import { NOTIFICATION_FIELDS } from '@/lib/graph.fields';
import { findUserById } from '@/lib/graph.functions';
import { isGeneralNotificationsOn, scopeWhere, allowedTypes } from '@/lib/notification-scope';
import moment from 'moment-timezone';

const graph = new GraphProvider();
const NOTIFICATION_TYPE = createGraphType('notifications', NOTIFICATION_FIELDS);

const TIMEZONE = 'Asia/Manila';

export default apiHandler({
    get: list
});

async function list(req, res) {
    const user_id = req?.auth?.sub;
    let statusCode = 200;
    let response = {};

    try {
        const { 
            limit = 10, 
            offset = 0, 
            unreadOnly = false,
            types,
            date,
            branchId:  filterBranchId,
            loId:      filterLoId,
            groupId:   filterGroupId,
        } = req.query;

        const currentUser = await findUserById(user_id);
        if (!currentUser) {
            return res.status(200).json({ success: true, notifications: [], total: 0, unreadCount: 0 });
        }

        const requestedTypes = types ? types.split(',').map(t => t.trim()).filter(Boolean) : [];

        // General switch OFF: only the always-on types (support tickets) come back; delinquent alerts are still read by the dashboard modal.
        const generalOn = await isGeneralNotificationsOn();
        const typeFilter = allowedTypes({ generalOn, requested: requestedTypes });
        if (Array.isArray(typeFilter) && typeFilter.length === 0) {
            return res.status(200).json({ success: true, notifications: [], total: 0, unreadCount: 0 });
        }

        const where = scopeWhere(currentUser);
        if (unreadOnly === 'true' || unreadOnly === true) where.is_read = { _eq: false };
        if (Array.isArray(typeFilter)) where.type = { _in: typeFilter };

        if (date) {
            const startOfDay = moment.tz(date, TIMEZONE).startOf('day').format('YYYY-MM-DD HH:mm:ss');
            const endOfDay   = moment.tz(date, TIMEZONE).endOf('day').format('YYYY-MM-DD HH:mm:ss');
            where.date_added = { _gte: startOfDay, _lte: endOfDay };
        }

        // ── Additional filters from modal (override/narrow role-based scope) ─
        // Only apply if within the user's allowed scope (they can't filter
        // outside what buildWhereClause already restricts them to)
        if (filterBranchId) where.branch_id = { _eq: filterBranchId };
        if (filterLoId)     where.lo_id     = { _eq: filterLoId };
        if (filterGroupId)  where.group_id  = { _eq: filterGroupId };

        logger.debug({ user_id, page: 'Notifications List', message: 'Fetching notifications', where, limit, offset });

        const [notifications, totalCountResult, unreadCountResult] = await Promise.all([
            graph.query(
                queryQl(NOTIFICATION_TYPE('notifications'), {
                    where,
                    order_by: [{ date_added: 'desc' }],
                    limit:  parseInt(limit),
                    offset: parseInt(offset)
                })
            ).then(res => res.data.notifications || []),

            graph.query(
                queryQl(createGraphType('notifications', '_id')('notificationsCount'), { where })
            ).then(res => res.data.notificationsCount || []),

            graph.query(
                queryQl(createGraphType('notifications', '_id')('notificationsUnread'), {
                    where: { ...where, is_read: { _eq: false } }
                })
            ).then(res => res.data.notificationsUnread || []),
        ]);

        response = {
            success: true,
            notifications,
            total:       totalCountResult.length,
            unreadCount: unreadCountResult.length,
            limit:  parseInt(limit),
            offset: parseInt(offset)
        };

    } catch (error) {
        logger.error({
            user_id,
            page: 'Notifications List',
            message: 'Error fetching notifications',
            error: error.message
        });
        
        statusCode = 500;
        response = {
            success: false,
            error: true,
            message: 'Failed to fetch notifications'
        };
    }

    res.status(statusCode)
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify(response));
}
