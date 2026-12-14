import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, updateQl, queryQl } from '@/lib/graph/graph.util';
import { apiHandler } from '@/services/api-handler';
import logger from '@/logger';
import moment from 'moment';
import { NOTIFICATION_FIELDS } from '@/lib/graph.fields';
import { findUserById } from '@/lib/graph.functions';
import { isGeneralNotificationsOn, scopeWhere, allowedTypes } from '@/lib/notification-scope';

const graph = new GraphProvider();
const NOTIFICATION_TYPE = createGraphType('notifications', NOTIFICATION_FIELDS);

export default apiHandler({
    post: markRead
});

/**
 * Mark notification(s) as read
 * 
 * Request body:
 * {
 *   notificationIds: string[] | string - single ID or array of IDs
 *   userId: string - user marking as read
 *   markAll: boolean - if true, mark all user's notifications as read
 *   userRole: object - user's role for filtering (required if markAll is true)
 *   branchId: string - user's branch (required if markAll is true)
 *   areaId: string - user's area (optional)
 *   regionId: string - user's region (optional)
 *   divisionId: string - user's division (optional)
 * }
 */
async function markRead(req, res) {
    const user_id = req?.auth?.sub;
    let statusCode = 200;
    let response = {};

    try {
        const { notificationIds, markAll = false } = req.body;

        // Who is marking, and what they may mark, comes from the session. The userId / userRole / branchId the browser
        // sends are ignored (they used to decide the scope, so a loan officer could claim an admin role).
        const currentUser = await findUserById(user_id);
        if (!currentUser) {
            return res.status(200).json({ success: false, error: true, message: 'User not found' });
        }
        const userId = currentUser._id;

        const currentDateTime = moment().format('YYYY-MM-DD HH:mm:ss');
        const scope = scopeWhere(currentUser);
        let where = {};

        if (markAll) {
            // only what the bell can show: with the general switch off that is the support tickets
            const generalOn = await isGeneralNotificationsOn();
            const types = allowedTypes({ generalOn, requested: [] });
            where = { _and: [scope, { is_read: { _eq: false } }, ...(Array.isArray(types) ? [{ type: { _in: types } }] : [])] };
        } else {
            // Mark specific notifications (only ones this user can see)
            if (!notificationIds) {
                return res.status(400).json({
                    success: false,
                    error: true,
                    message: 'notificationIds is required when markAll is false'
                });
            }

            const ids = Array.isArray(notificationIds) ? notificationIds : [notificationIds];
            where = { _and: [{ _id: { _in: ids } }, scope] };
        }

        logger.debug({
            user_id,
            page: 'Notifications Mark Read',
            message: markAll ? 'Marking all as read' : 'Marking notifications as read',
            where
        });

        // Get current notifications to update read_by array
        const currentNotifications = await graph.query(
            queryQl(NOTIFICATION_TYPE('currentNotifications'), {
                where
            })
        ).then(res => res.data.currentNotifications || []);

        // Update each notification
        const updates = currentNotifications.map(async (notification) => {
            let readBy = [];
            try {
                readBy = JSON.parse(notification.read_by || '[]');
            } catch (e) {
                readBy = [];
            }

            if (!readBy.includes(userId)) {
                readBy.push(userId);
            }

            return graph.mutation(
                updateQl(NOTIFICATION_TYPE('updateNotification'), {
                    set: {
                        is_read: true,
                        read_by: JSON.stringify(readBy),
                        date_modified: currentDateTime
                    },
                    where: { _id: { _eq: notification._id } }
                })
            );
        });

        await Promise.all(updates);

        response = {
            success: true,
            message: `${currentNotifications.length} notification(s) marked as read`,
            count: currentNotifications.length
        };

    } catch (error) {
        logger.error({
            user_id,
            page: 'Notifications Mark Read',
            message: 'Error marking notifications as read',
            error: error.message
        });
        
        statusCode = 500;
        response = {
            success: false,
            error: true,
            message: 'Failed to mark notifications as read'
        };
    }

    res.status(statusCode)
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify(response));
}
