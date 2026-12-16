// A small pop-up (top of the screen) when one of your tickets has an update. Renders nothing itself.
//   * checks for unread ticket notifications every 45 s while the tab is visible, and as soon as you come back to it
//   * each notification pops up once per update (a refreshed reply pops up again); what was shown is remembered for the tab session
//   * right after login / a page load, several waiting updates are shown as one "You have N ticket updates" pop-up
import { useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useRouter } from 'next/router';
import { toast } from 'react-toastify';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { fetchUnreadCount } from '@/redux/actions/notificationActions';
import { notifData } from '@/components/tickets/ticket-ui';
import { TICKET_TYPE_LIST } from '@/lib/notification-types';

const POLL_MS = 45000;
const MAX_SINGLE = 3;

const readSeen = (key) => { try { return new Set(JSON.parse(sessionStorage.getItem(key) || '[]')); } catch (e) { return new Set(); } };
const writeSeen = (key, set) => { try { sessionStorage.setItem(key, JSON.stringify([...set].slice(-200))); } catch (e) { /* storage blocked: the pop-up may repeat, nothing else */ } };

const Body = ({ title, message }) => (
    <div>
        <div className="text-sm font-semibold text-gray-900">🎫 {title}</div>
        {message ? <div className="mt-0.5 text-sm text-gray-700">{message}</div> : null}
        <div className="mt-1 text-xs text-primary-2">Click to open</div>
    </div>
);

export default function TicketToaster() {
    const user = useSelector((s) => s.user.data);
    const dispatch = useDispatch();
    const router = useRouter();
    const first = useRef(true);
    const busy = useRef(false);
    const routerRef = useRef(router);
    routerRef.current = router;

    useEffect(() => {
        if (!user?._id) return undefined;
        const seenKey = `ticketToastSeen:${user._id}`;
        let stopped = false;

        async function check() {
            if (stopped || busy.current || document.visibilityState !== 'visible') return;
            busy.current = true;
            try {
                const res = await fetchWrapper.get(`${getApiBaseUrl()}notifications/list?limit=10&offset=0&unreadOnly=true&types=${TICKET_TYPE_LIST.join(',')}`);
                const list = res?.success ? (res.notifications ?? []) : [];
                const seen = readSeen(seenKey);
                const fresh = list.filter((n) => !seen.has(`${n._id}|${n.date_added}`));
                if (fresh.length) {
                    const open = (n) => routerRef.current.push(notifData(n).url || '/tickets');
                    if (first.current && fresh.length > 1) {
                        toast.info(<Body title={`You have ${fresh.length} ticket updates`} message="Open the bell to see them." />, { toastId: 'ticket-summary', autoClose: 9000, onClick: () => routerRef.current.push('/notifications') });
                    } else if (fresh.length > MAX_SINGLE) {
                        toast.info(<Body title={`${fresh.length} new ticket updates`} message="Open the bell to see them." />, { toastId: 'ticket-summary', autoClose: 9000, onClick: () => routerRef.current.push('/notifications') });
                    } else {
                        fresh.slice().reverse().forEach((n) => toast.info(<Body title={n.title} message={n.message} />, { toastId: `${n._id}|${n.date_added}`, autoClose: 9000, onClick: () => open(n) }));
                    }
                    fresh.forEach((n) => seen.add(`${n._id}|${n.date_added}`));
                    writeSeen(seenKey, seen);
                    dispatch(fetchUnreadCount()); // the bell number follows at once
                }
                first.current = false;
            } catch (e) { /* the next check tries again */ } finally { busy.current = false; }
        }

        check();
        const timer = setInterval(check, POLL_MS);
        const onVisible = () => { if (document.visibilityState === 'visible') check(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
    }, [user?._id, dispatch]);

    return null;
}
