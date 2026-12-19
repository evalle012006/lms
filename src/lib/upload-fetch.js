// POST to /api/upload with the staff token when there is one.
// Staff screens upload with their login; the public LAF pages have no token and are only
// accepted by the server for the public LAF origins (see pages/api/upload.js).
import { userService } from '@/services/user-service';

export function uploadFetch(init = {}) {
    let user = userService.userValue;
    if (user && Object.prototype.hasOwnProperty.call(user, 'user')) user = user.user;
    const headers = { ...(init.headers || {}) };
    if (user?.token) headers.Authorization = `Bearer ${user.token}`;
    return fetch('/api/upload', { ...init, headers });
}
