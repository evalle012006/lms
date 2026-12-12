// Served at /.well-known/apple-app-site-association (next.config rewrite): iOS passkeys.
import { appleAppSite } from '@/lib/staff-passkey';
export default function handler(req, res) {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(JSON.stringify(appleAppSite()));
}
