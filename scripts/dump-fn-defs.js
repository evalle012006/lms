// Read-only backup of ALL public functions (excluding extension-owned ones).
// Usage (from the lms folder):  node scripts/dump-fn-defs.js
// Output: database/function-backups/<YYYY-MM-DD>/
//   all_functions.sql         every definition in one file (restorable with psql -f)
//   <name>[__N].sql           one file per function (overloads get __2, __3 ...)
//   _transferred_index.txt    which functions/views mention "transferred"
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync('.env', 'utf8').split('\n')
    .filter(l => /^(HASURA_URL|HASURA_ADMIN_SECRET)=/.test(l))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; })
);
const base = env.HASURA_URL.replace(/\/v1\/graphql\/?$/, '').replace(/\/$/, '');
async function sql(q) {
  const r = await fetch(base + '/v2/query', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': env.HASURA_ADMIN_SECRET },
    body: JSON.stringify({ type: 'run_sql', args: { source: 'default', read_only: true, sql: q } }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(j));
  return j.result.slice(1);
}
(async () => {
  const fns = await sql(`select p.proname, p.oid::regprocedure::text, pg_get_functiondef(p.oid),
      (pg_get_functiondef(p.oid) ~* 'transferred')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    order by p.proname, p.oid::regprocedure::text`);
  const views = await sql(`select viewname from pg_views where schemaname = 'public' and definition ~* 'transferred'`);
  const stamp = new Date().toISOString().slice(0, 10);
  const dir = path.join('database', 'function-backups', stamp);
  fs.mkdirSync(dir, { recursive: true });
  const seen = {};
  let all = `-- Backup of public functions, ${stamp}\n\n`;
  for (const [name, sig, def, mentions] of fns) {
    seen[name] = (seen[name] || 0) + 1;
    const file = seen[name] === 1 ? `${name}.sql` : `${name}__${seen[name]}.sql`;
    const body = `-- ${sig}\n${def.trim()};\n`;
    fs.writeFileSync(path.join(dir, file), body);
    all += body + '\n';
  }
  fs.writeFileSync(path.join(dir, 'all_functions.sql'), all);
  fs.writeFileSync(path.join(dir, '_transferred_index.txt'),
    'Functions mentioning "transferred":\n' + fns.filter(f => f[3]).map(f => '  ' + f[1]).join('\n') +
    '\n\nViews mentioning "transferred":\n' + views.map(v => '  ' + v[0]).join('\n') + '\n');
  console.log(`wrote ${fns.length} functions to ${dir}`);
})().catch(e => { console.error('failed:', e.message); process.exit(1); });
