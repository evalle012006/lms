// Served at /.well-known/assetlinks.json (next.config rewrite): lets the Android staff app use
// passkeys for this domain. Built from env (lib/staff-passkey.js).
import { assetLinks } from '@/lib/staff-passkey';
export default function handler(req, res) {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(JSON.stringify(assetLinks()));
}
