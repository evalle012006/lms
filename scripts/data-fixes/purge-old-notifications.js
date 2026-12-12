#!/usr/bin/env node
/**
 * ONE-TIME backlog purge for the `notifications` table (same rules as the nightly clean-up-logs cron,
 * see src/lib/log-retention.js). Run it once so the cron only has to handle one day of data afterwards.
 *
 *   read                                         older than 14 days
 *   unread, not delinquent alerts                older than 30 days
 *   successive_delinquent_transaction /
 *   delinquent_client_as_reloaner (any status)   older than 60 days
 *
 * No archive. Deletes in small batches (own transaction each) with a pause, so it never holds a long lock.
 *
 * Setup (pg is already installed under scripts/branch-dump):  cd scripts/branch-dump && npm install
 *
 *   Preview (counts only, deletes nothing):
 *     DB_URL=postgres://... node scripts/data-fixes/purge-old-notifications.js
 *   Delete:
 *     DB_URL=postgres://... node scripts/data-fixes/purge-old-notifications.js --yes
 *
 * Options: --batch <n> (default 5000)  --sleep <ms> (default 200)  --no-verify-ssl (DigitalOcean managed Postgres)
 *
 * AFTER the delete, DELETE only marks rows dead; disk shrinks only after vacuum. Run in off-hours:
 *   VACUUM (ANALYZE, VERBOSE) notifications;            -- reuses space, no lock (table file stays big)
 *   -- or, to actually give the 1GB back to the OS (takes an exclusive lock for the duration):
 *   VACUUM FULL notifications;                           -- or pg_repack if available
 */
'use strict';
let Client;
try { ({ Client } = require('pg')); } catch { ({ Client } = require('../branch-dump/node_modules/pg')); }

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : (process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? true : process.argv[i + 1]); };
const URL = arg('url', process.env.DB_URL);
const YES = process.argv.includes('--yes');
const BATCH = Number(arg('batch', 5000));
const SLEEP = Number(arg('sleep', 200));
if (!URL) { console.error('ERROR: set DB_URL (or --url)'); process.exit(1); }

const COMPLIANCE = ['successive_delinquent_transaction', 'delinquent_client_as_reloaner'];
const RULES = [
  { name: 'read (14d)',                 days: 14, where: 'is_read = true AND type <> ALL($2)' },
  { name: 'unread/general (30d)',       days: 30, where: 'type <> ALL($2)' },
  { name: 'delinquent alerts (60d)',    days: 60, where: 'type = ANY($2)' },
];

// date_added is a 'YYYY-MM-DD HH:mm:ss' string in Manila time: cutoff = start of today (Manila) minus N days, same format.
function cutoff(days) {
  const manila = new Date(Date.now() + 8 * 3600e3);
  manila.setUTCHours(0, 0, 0, 0);
  manila.setUTCDate(manila.getUTCDate() - days);
  return manila.toISOString().slice(0, 19).replace('T', ' ');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const client = new Client({ connectionString: URL, ssl: process.argv.includes('--no-verify-ssl') ? { rejectUnauthorized: false } : undefined });
  await client.connect();
  const total = (await client.query('SELECT count(*)::bigint AS n, pg_size_pretty(pg_total_relation_size(\'notifications\')) AS size FROM notifications')).rows[0];
  console.log(`notifications: ${total.n} rows, ${total.size} on disk`);
  console.log('by type:', (await client.query('SELECT type, count(*)::bigint AS n FROM notifications GROUP BY 1 ORDER BY 2 DESC')).rows.map(r => `${r.type}=${r.n}`).join(', '));

  let grand = 0;
  for (const r of RULES) {
    const cut = cutoff(r.days);
    const base = `FROM notifications WHERE date_added < $1 AND ${r.where}`;
    const n = Number((await client.query(`SELECT count(*)::bigint AS n ${base}`, [cut, COMPLIANCE])).rows[0].n);
    console.log(`\n[${r.name}] cutoff ${cut}: ${n} rows to delete`);
    if (!YES || n === 0) continue;
    let done = 0;
    for (;;) {
      const res = await client.query(
        `DELETE FROM notifications WHERE _id IN (SELECT _id ${base} LIMIT ${BATCH})`, [cut, COMPLIANCE]);
      done += res.rowCount;
      process.stdout.write(`\r  deleted ${done}/${n}`);
      if (res.rowCount < BATCH) break;
      await sleep(SLEEP);
    }
    process.stdout.write('\n');
    grand += done;
  }
  console.log(YES ? `\nDeleted ${grand} rows. Now run VACUUM (see header) to reclaim disk.` : '\nDry run only. Re-run with --yes to delete.');
  await client.end();
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
