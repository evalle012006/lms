// /mobile/ci-investigation — the CI Investigation page for the staff mobile app's web view.
// It is the web page itself (pages/transactions/ci-investigation), served under /mobile/ so
// it opens inside the app without the web's passkey-setup redirect (see RouteGuard).
// Sign-in: the app puts the staff user (with token) in localStorage 'acuser'.
export { default } from '../transactions/ci-investigation';
