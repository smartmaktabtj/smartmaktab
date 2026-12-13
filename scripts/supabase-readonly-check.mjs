// A read-only check of the real Supabase project, for a machine that can reach it.
//
// It only reads: the public registration bootstrap (the same call a phone makes when it shows
// the school list), the public price lists, and one refused write. Nothing is created, changed
// or deleted, and no key is printed. The sandbox this report was written in cannot open a TLS
// connection to *.supabase.co, so the request that proves it works has to be made from a
// normal workstation:
//
//   node scripts/supabase-readonly-check.mjs
//   node scripts/supabase-readonly-check.mjs --write-probe   # also proves a write is refused
//
// Exit code 0 means every read answered and nothing unexpected was allowed.
import { getCloudConfig } from '../shared/cloud-config.mjs';

const storedConfig = getCloudConfig(null);
// A local test can point the same code at a stand-in address; production is the default.
const config = process.env.SM_CLOUD_URL
  ? { ...storedConfig, url: process.env.SM_CLOUD_URL.replace(/\/+$/, '') }
  : storedConfig;
const withWriteProbe = process.argv.includes('--write-probe');
const timeoutMs = Number(process.env.SM_READONLY_TIMEOUT_MS || 15000);

async function request(path, { method = 'GET', body = null, publishable = true } = {}) {
  const headers = { apikey: config.publishableKey, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (!publishable) headers.Prefer = 'return=representation';
  const res = await fetch(`${config.url}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text.slice(0, 200); }
  return { status: res.status, data };
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

console.log(`Project: ${config.url}`);
console.log(`Publishable key: ${config.publishableKey.slice(0, 18)}… (not printed in full)\n`);

// 1. The school list a registering phone reads. This does not need a signed-in person.
try {
  const { status, data } = await request('/rest/v1/rpc/get_registration_bootstrap', { method: 'POST', body: {} });
  const schools = Array.isArray(data?.schools) ? data.schools.length : -1;
  const authorities = Array.isArray(data?.authorities) ? data.authorities.length : -1;
  record('public registration bootstrap is readable', status === 200 && schools >= 0,
    `HTTP ${status}, ${schools} schools, ${authorities} authorities`);
} catch (error) {
  record('public registration bootstrap is readable', false, error.message);
}

// 2. The two public price lists, exactly as the subscription screen asks for them.
for (const [name, table, query] of [
  ['subscription plans are readable', 'subscription_plans', 'select=code,title_tg,price_tjs,duration_days&order=price_tjs.asc'],
  ['role tariffs are readable', 'role_tariffs', 'select=position_code,title_tg,base_price_tjs&order=sort_order.asc'],
]) {
  try {
    const { status, data } = await request(`/rest/v1/${table}?${query}`);
    record(name, status === 200 && Array.isArray(data), `HTTP ${status}, ${Array.isArray(data) ? data.length : 'no'} rows`);
  } catch (error) {
    record(name, false, error.message);
  }
}

// 3. A named private table must not be readable with the publishable key alone. RLS makes the
//    answer empty or refused; a list of rows here would be a real leak.
try {
  const { status, data } = await request('/rest/v1/user_local_documents?select=id&limit=1');
  const leaked = Array.isArray(data) && data.length > 0;
  record('private document table is not readable with the publishable key', !leaked,
    `HTTP ${status}, ${Array.isArray(data) ? data.length : 'no'} rows`);
} catch (error) {
  // No answer says nothing about permissions. Never count a network error as a pass.
  record('private document table is not readable with the publishable key', false, `no answer: ${error.message}`);
}

// 4. Optional: a write without a session must be refused, not stored.
if (withWriteProbe) {
  try {
    const { status } = await request('/rest/v1/user_local_documents', {
      method: 'POST',
      body: { client_doc_id: 'readonly-check-never-stored', title: 'readonly check' },
    });
    record('a write without a signed-in session is refused', status >= 400, `HTTP ${status}`);
  } catch (error) {
    // A network failure proves nothing either way; say so instead of calling it a pass.
    record('a write without a signed-in session is refused', false, `no answer: ${error.message}`);
  }
}

const failed = results.filter(item => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length === results.length) {
  // Nothing could be reached at all, which is a different answer from "the project said no".
  // This is the expected result inside a sandbox with no route to *.supabase.co.
  console.log('This machine cannot reach the project at all. Run the script from a normal network.');
  process.exit(2);
}
if (failed.length) {
  console.log('The project answered something unexpected. Nothing was written by this script.');
  process.exit(1);
}
