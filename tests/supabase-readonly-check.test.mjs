// The read-only check must tell three answers apart: the project answered and the answer was
// right, the project answered and something was wrong, and the machine could not reach the
// project at all. Only the middle one is a finding. A sandbox without a route must look like
// "cannot reach", never like a pass and never like a leak.
//
// This runs the real script against a local stand-in, so the wiring is tested rather than a
// copy of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/supabase-readonly-check.mjs', import.meta.url));

function run(url) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, SM_READONLY_TIMEOUT_MS: '4000', SM_CLOUD_URL: url },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('close', code => resolve({ code, output }));
  });
}

async function withStandIn(handler, runTest) {
  const server = createServer(handler);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  try {
    return await runTest(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise(done => server.close(done));
  }
}

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

test('a healthy project answers every read and the private table stays closed', async () => {
  await withStandIn((req, res) => {
    if (req.url.startsWith('/rest/v1/rpc/get_registration_bootstrap')) {
      return json(res, 200, { schools: [{ id: 'a', name: 'МТМУ № 1' }], authorities: [] });
    }
    if (req.url.startsWith('/rest/v1/subscription_plans')) return json(res, 200, [{ code: 'm1', title_tg: 'Моҳона', price_tjs: 30 }]);
    if (req.url.startsWith('/rest/v1/role_tariffs')) return json(res, 200, [{ position_code: 'school-director', title_tg: 'Директор', base_price_tjs: 60 }]);
    // A private table with RLS and no policy answers with an empty list, not rows.
    if (req.url.startsWith('/rest/v1/user_local_documents')) return json(res, 200, []);
    return json(res, 404, { message: 'not found' });
  }, async url => {
    const { code, output } = await run(url);
    assert.equal(code, 0, output);
    assert.match(output, /4\/4 checks passed/);
  });
});

test('a leak in the private table is reported, not ignored', async () => {
  await withStandIn((req, res) => {
    if (req.url.startsWith('/rest/v1/rpc/get_registration_bootstrap')) {
      return json(res, 200, { schools: [], authorities: [] });
    }
    if (req.url.startsWith('/rest/v1/subscription_plans')) return json(res, 200, []);
    if (req.url.startsWith('/rest/v1/role_tariffs')) return json(res, 200, []);
    if (req.url.startsWith('/rest/v1/user_local_documents')) return json(res, 200, [{ id: 'private-row' }]);
    return json(res, 404, {});
  }, async url => {
    const { code, output } = await run(url);
    assert.equal(code, 1, output);
    assert.match(output, /FAIL private document table is not readable with the publishable key/);
  });
});

test('a machine that cannot reach the project says so instead of passing or failing silently', async () => {
  // Port 9 on loopback refuses connections: nothing is reachable.
  const { code, output } = await run('http://127.0.0.1:9');
  assert.equal(code, 2, output);
  assert.match(output, /cannot reach the project at all/);
  // A total outage is not a pass: the count must not read as success.
  assert.match(output, /0\/4 checks passed/);
});
