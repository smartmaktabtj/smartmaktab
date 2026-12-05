// The scope-bound store (`smartmaktab.v2.*`) in a real browser: a real sign-in, the real
// teacher cabinet, the real store of the page. Nothing here is proved by a timestamp the
// page compares before writing — every case ends with bytes that were read back.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OTHER_SCHOOL = '11111111-1111-4111-8111-111111111004';
const OWNER = '33333333-3333-4333-8333-33333333300a';
const SECOND = '33333333-3333-4333-8333-33333333300b';
const teacherKey = `smartmaktab.demo.teacher.v1.${SCHOOL}`;
const USERS = {
  ownera: { id: OWNER, first: 'Якум', last: 'Омӯзгор' },
  secondb: { id: SECOND, first: 'Дуюм', last: 'Омӯзгор' },
};

// The same mock as the two-accounts suite: only Supabase is answered here.
function mockSupabase(page) {
  page.route('https://*.supabase.co/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const token = (request.headers().authorization || '').replace(/^Bearer /, '');
    const who = Object.values(USERS).find(user => token === `tok-${user.id}`) || null;
    if (url.pathname.endsWith('/auth/v1/token')) {
      const body = request.postDataJSON() || {};
      const login = String(body.email || '').split('@')[0];
      const user = USERS[login];
      if (!user || body.password !== 'Password123') return json({ error: 'invalid_grant', error_description: 'Invalid login credentials' }, 400);
      return json({ access_token: `tok-${user.id}`, refresh_token: 'refresh', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user.id } });
    }
    if (url.pathname.endsWith('/rest/v1/rpc/get_my_workspace_context')) {
      if (!who) return json({ error: 'unauthorized' }, 401);
      return json({
        user_id: who.id, is_super_admin: false,
        profile: { full_name: `${who.last} ${who.first}`, preferred_lang: 'tg', login_name: Object.keys(USERS).find(key => USERS[key] === who), profile_details: { first: who.first, last: who.last, birthDate: '15.05.1985', education: 'higher', gender: 'male', languages: ['tg'], specialty: 'Педагогика', eduYears: '10' } },
        memberships: [{ membership_id: '44444444-4444-4444-8444-444444444001', organization_id: SCHOOL, organization_name: 'МТМУ № 1', kind: 'school', role: 'staff', primary_position: 'school-teacher', extra_positions: [], account_active: true, verification_status: 'verified', subscription_status: 'trial', subscription_days_left: 30, max_devices: 2, position_profiles: {} }],
      });
    }
    if (url.pathname.endsWith('/rest/v1/rpc/get_license_status')) {
      return json({ configured: true, organization_id: SCHOOL, status: 'trial', effective_status: 'trial', plan_code: 'trial', expires_at: new Date(Date.now() + 30 * 864e5).toISOString(), server_now: new Date().toISOString(), grace_days: 30, access_allowed: true, days_left: 30, grace_days_left: 30, verification_status: 'verified' });
    }
    if (url.pathname.endsWith('/rest/v1/rpc/claim_device_session')) {
      return json({ allowed: true, reason: 'registered', verification_status: 'verified', primary_position: 'school-teacher', extra_positions: [] });
    }
    return json([]);
  });
}

async function evaluateStable(page, fn, arg) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      return await page.evaluate(fn, arg);
    } catch (error) {
      if (!/Execution context was destroyed|navigation/i.test(String(error?.message))) throw error;
      await page.waitForTimeout(150);
    }
  }
  return page.evaluate(fn, arg);
}

async function signIn(page, login) {
  await page.goto(`${base}/?setup=1&lang=tg`);
  await page.locator('#loginIdentifier').fill(login);
  await page.locator('#loginPassword').fill('Password123');
  await page.locator('#loginSubmit').click();
  await page.waitForURL('**/teacher.html**');
  await page.locator('#workspaceSettingsToggle').waitFor();
  await page.waitForLoadState('domcontentloaded').catch(() => {});
}

async function signedOut(page) {
  await page.goto(`${base}/?setup=1&lang=tg`).catch(() => {});
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await evaluateStable(page, () => {
    for (const key of ['smartmaktab.cloud.session.v1', 'smartmaktab.profile.v1', 'smartmaktab.demo.workspace.v1', 'smartmaktab.active-cabinet.v1']) localStorage.removeItem(key);
    sessionStorage.removeItem('smartmaktab.profile.v1');
  });
  await page.waitForLoadState('domcontentloaded').catch(() => {});
}

// The real teacher profile form, the same one a teacher uses.
async function saveTeacherClasses(page, grade, letter) {
  if (!await page.locator('#workspaceSettings').isVisible()) await page.locator('#workspaceSettingsToggle').click();
  if (!await page.locator('#teacherProfileClasses').isVisible()) await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
  if (await page.locator('#teacherEditProfile').isVisible()) await page.locator('#teacherEditProfile').click();
  await page.locator('#teacherProfileClasses [data-class-grade]').selectOption(grade);
  await page.locator('#teacherProfileClasses [data-class-letter]').selectOption(letter);
  await page.locator('#teacherProfileClasses [data-teaching-subject]').selectOption('informatics');
  await page.locator('#teacherProfileClasses [data-add-class]').click();
  await page.locator('#instructionLanguage').selectOption('tg');
  await page.locator('#teacherProfile').getByRole('button', { name: 'Сабти профил' }).click();
  await page.locator('#teacherProfileSummary').waitFor();
}

// The store writes the scope-bound record asynchronously (the cabinet must not block on a
// verification round-trip), so a check has to wait for the bytes instead of racing them.
async function waitForScopedValue(page, key, { timeout = 6000 } = {}) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    last = await evaluateStable(page, name => localStorage.getItem(name), key);
    if (typeof last === 'string' && last.length) return last;
    await page.waitForTimeout(100);
  }
  return last;
}

const scopedKeys = page => evaluateStable(page, () => Object.keys(localStorage)
  .filter(key => key.startsWith('smartmaktab.v2.') && !key.includes('.lock.')));

function scopedKeyFor(scope, legacyKey) {
  return `smartmaktab.v2.${scope.cabinetId}.${scope.organizationId}.${scope.userId}.${legacyKey}`;
}

test('a real save writes a verified scope-bound record beside the legacy key, and only that scope reads it', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    mockSupabase(page);

    await signIn(page, 'ownera');
    await saveTeacherClasses(page, '5', 'Б');

    const legacy = await evaluateStable(page, key => localStorage.getItem(key), teacherKey);
    assert.ok(legacy.includes('5Б'), 'the legacy record is still written for an older build');
    const expected = scopedKeyFor({ cabinetId: 'school-teacher', organizationId: SCHOOL, userId: OWNER }, teacherKey);
    const scopedRaw = await waitForScopedValue(page, expected);
    assert.ok(scopedRaw, 'the scope-bound record was written');
    const keys = await scopedKeys(page);
    assert.deepEqual(keys, [expected], 'exactly one scope-bound record, named by account, school and position');

    const record = JSON.parse(await evaluateStable(page, key => localStorage.getItem(key), expected));
    assert.equal(record.format, 'smartmaktab.scoped-record.v1');
    assert.deepEqual(record.scope, { cabinetId: 'school-teacher', organizationId: SCHOOL, userId: OWNER }, 'the scope is inside the value too');
    assert.equal(record.data, legacy, 'the scoped copy holds exactly the bytes of the legacy copy');
    assert.match(record.sha256, /^[0-9a-f]{64}$/);
    assert.match(record.revision, /^[0-9a-f]{64}$/);

    // The page reads its own record from the scope-bound copy.
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    assert.equal(await page.locator('#profileClasses').textContent(), '5Б · Технологияи иттилоотӣ');
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await browser.close();
  }
});

test('a second account of the same school and position reads none of the first account scope-bound record', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);

    await signIn(page, 'ownera');
    await saveTeacherClasses(page, '5', 'Б');
    const ownerKey = scopedKeyFor({ cabinetId: 'school-teacher', organizationId: SCHOOL, userId: OWNER }, teacherKey);
    const ownerRecord = await waitForScopedValue(page, ownerKey);
    assert.ok(ownerRecord, 'the owner has a scope-bound record');

    await signedOut(page);
    await signIn(page, 'secondb');
    // The colleague's cabinet shows an empty profile, and nothing of the owner is copied
    // into the colleague's scope or read back from the owner's record.
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(400);
    const shown = await page.locator('#profileClasses').textContent().catch(() => '');
    assert.ok(!String(shown).includes('5Б'), 'the colleague does not see the owner classes');
    const secondKey = scopedKeyFor({ cabinetId: 'school-teacher', organizationId: SCHOOL, userId: SECOND }, teacherKey);
    assert.equal(await evaluateStable(page, key => localStorage.getItem(key), secondKey), null, 'nothing was attributed to the colleague');
    assert.equal(await evaluateStable(page, key => localStorage.getItem(key), ownerKey), ownerRecord, 'the owner record is untouched');
  } finally {
    await browser.close();
  }
});

test('a delayed save from a page that changed account is refused, not stamped with the new account', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);

    await signIn(page, 'ownera');
    await page.locator('#workspaceSettingsToggle').waitFor();
    // The real store of the page, used exactly as a cabinet uses it. The write is
    // captured for the account that is on screen, the account is then replaced before the
    // bytes land, and the store is asked to write with the captured writer.
    // The cabinet saves the profile of the account it started with, and the save runs
    // late: by the time the bytes are committed, another account is signed in.
    const outcome = await evaluateStable(page, async ({ teacherKey, SECOND }) => {
      const scope = window.SmartMaktabStore.scope();
      const result = await window.SmartMaktabStore.writeLate(teacherKey, '{"teaching":[{"classCode":"9А"}]}', scope, SECOND);
      // The page is back on the account that started the save, so the assertions below
      // read the storage of that account rather than of the one that arrived and left.
      const profile = JSON.parse(localStorage.getItem('smartmaktab.profile.v1') || '{}');
      profile.userId = scope.userId;
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify(profile));
      return { result };
    }, { teacherKey, SECOND });

    assert.equal(outcome.result.ok, false);
    assert.equal(outcome.result.reason, 'writer_changed', 'the write is refused because the page is no longer that account');
    const ownerKey = scopedKeyFor({ cabinetId: 'school-teacher', organizationId: SCHOOL, userId: OWNER }, teacherKey);
    const secondKey = scopedKeyFor({ cabinetId: 'school-teacher', organizationId: SCHOOL, userId: SECOND }, teacherKey);
    const stored = await evaluateStable(page, ({ ownerKey, secondKey, teacherKey }) => ({
      owner: localStorage.getItem(ownerKey),
      second: localStorage.getItem(secondKey),
      legacy: localStorage.getItem(teacherKey),
    }), { ownerKey, secondKey, teacherKey });
    assert.equal(stored.second, null, 'nothing was written for the account that arrived late');
    assert.ok(!String(stored.owner).includes('9А'), 'the first account record was not given the late bytes either');
    assert.ok(!String(stored.legacy).includes('9А'), 'and the legacy key did not receive them');
  } finally {
    await browser.close();
  }
});

test('two tabs that save different content at once leave one verified record and report the divergence', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    const other = await context.newPage();
    page.setDefaultTimeout(9000);
    other.setDefaultTimeout(9000);
    mockSupabase(page);
    mockSupabase(other);

    await signIn(page, 'ownera');
    // The first save gives both tabs a record to share, written the normal way.
    await saveTeacherClasses(page, '5', 'Б');
    await other.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await other.locator('#workspaceSettingsToggle').waitFor();

    const scope = { cabinetId: 'school-teacher', organizationId: SCHOOL, userId: OWNER };
    const key = scopedKeyFor(scope, teacherKey);
    // Both tabs read the same revision through the real store first.
    const before = await evaluateStable(page, () => window.SmartMaktabStore.record('smartmaktab.demo.teacher.v1.11111111-1111-4111-8111-111111111001'));
    assert.ok(before?.revision, 'the page has a scope-bound record to start from');
    const writes = await Promise.all([page, other].map((target, index) => evaluateStable(target, async ({ revision, value }) => {
      await new Promise(resolve => setTimeout(resolve, 30));
      return window.SmartMaktabStore.writeExpected('smartmaktab.demo.teacher.v1.11111111-1111-4111-8111-111111111001', value, revision);
    }, { revision: before.revision, value: index === 0 ? '{"plan":"tab1"}' : '{"plan":"tab2"}' })));

    // One tab wins, the other is told the record moved on; the stored record is one intact
    // version, never a blend of the two.
    const accepted = writes.filter(entry => entry.ok);
    const refused = writes.filter(entry => !entry.ok);
    assert.equal(accepted.length, 1, 'only one tab of a shared revision is accepted');
    assert.equal(refused.length, 1);
    assert.equal(refused[0].reason, 'revision_conflict');
    assert.notEqual(refused[0].existing, undefined);
    const record = JSON.parse(await evaluateStable(page, name => localStorage.getItem(name), key));
    assert.equal(record.format, 'smartmaktab.scoped-record.v1');
    assert.ok(record.data === '{"plan":"tab1"}' || record.data === '{"plan":"tab2"}', 'one of the two writes is the record');
    assert.equal(JSON.parse(record.data).plan, accepted[0].key && record.data.includes('tab1') ? 'tab1' : 'tab2');
    // The record still verifies: the losing tab did not leave half of its bytes behind.
    const reread = await evaluateStable(page, () => window.SmartMaktabStore.record('smartmaktab.demo.teacher.v1.11111111-1111-4111-8111-111111111001'));
    assert.equal(reread.revision, accepted[0].revision, 'the revision on disk is the one the winning tab reported');
    assert.equal(reread.data, record.data);
    // The legacy mirror holds the winning bytes, so an older build sees the same record.
    assert.equal(await evaluateStable(page, () => localStorage.getItem('smartmaktab.demo.teacher.v1.11111111-1111-4111-8111-111111111001')), record.data);
  } finally {
    await browser.close();
  }
});

test('a second account on the same Windows profile is told the rule and never gets the first account data', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);

    // The owner works on this profile first.
    await signIn(page, 'ownera');
    await saveTeacherClasses(page, '5', 'Б');
    assert.equal(await page.locator('#smProfileRule').isHidden(), true, 'the only account on the profile sees no warning');

    // A colleague signs in on the same Windows profile.
    await signedOut(page);
    await signIn(page, 'secondb');
    await page.locator('#smProfileRule').waitFor({ state: 'visible' });
    const text = await page.locator('#smProfileRuleText').textContent();
    assert.match(text, /Один аккаунт SmartMaktab — один профиль Windows|Як ҳисоби SmartMaktab — як профили Windows/, 'the rule is stated in the page');
    assert.match(text, /отдельный профиль|профили алоҳида/i, 'and it says what to do instead');
    assert.equal(await page.locator('#smProfileRuleCopy').isHidden(), true, 'no copy of the other account records is offered');

    // The colleague cabinet shows nothing of the owner, and the owner data is still there
    // for the owner: nothing was deleted or reassigned.
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.ok(!String(await page.locator('#profileClasses').textContent().catch(() => '')).includes('5Б'));
    const ownerKey = scopedKeyFor({ cabinetId: 'school-teacher', organizationId: SCHOOL, userId: OWNER }, teacherKey);
    assert.ok(String(await evaluateStable(page, key => localStorage.getItem(key), ownerKey)).includes('5Б'), 'the owner record was not touched');

    // The owner comes back: the warning goes away and the work is still there.
    await signedOut(page);
    await signIn(page, 'ownera');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '5Б · Технологияи иттилоотӣ', 'the owner gets the cabinet back');
  } finally {
    await browser.close();
  }
});

test('unstamped records written by a previous build stay untouched on disk and are never disclosed or claimed by a signed-in account', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);

    // Exactly what an older build leaves behind: a record with no ownership stamp, no
    // scoped copies, no account history, and then an account signs in after the update.
    const legacy = JSON.stringify({ teaching: [{ classCode: '7В', subject: 'informatics' }], language: 'tg' });
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await evaluateStable(page, ({ SCHOOL, OWNER, key, legacy }) => {
      localStorage.clear();
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': SCHOOL }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      localStorage.setItem(key, legacy);
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: OWNER, organizationId: SCHOOL, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 't', user: { id: OWNER } }));
    }, { SCHOOL, OWNER, key: teacherKey, legacy });
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();

    // Unstamped pre-upgrade data is NOT disclosed to the signed-in account (could belong to an earlier colleague).
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(400);
    assert.ok(!String(await page.locator('#profileClasses').textContent().catch(() => '')).includes('7В'), 'unproven pre-upgrade classes are not disclosed');

    // Nothing was rewritten, claimed or copied into a scope.
    assert.equal(await evaluateStable(page, key => localStorage.getItem(key), teacherKey), legacy, 'the legacy bytes are untouched');
    assert.deepEqual(await scopedKeys(page), [], 'no scoped record was invented for old bytes');
    const index = JSON.parse(await evaluateStable(page, () => localStorage.getItem('smartmaktab.offline.ownership.v1') || '{"records":{}}'));
    assert.deepEqual(index.records, {}, 'the old record was not assigned to the account that happens to be signed in');

    // Saving new work writes only to the signed-in account's scoped v2 key and preserves the old legacy bytes untouched.
    await saveTeacherClasses(page, '5', 'Б');
    const ownerKey = scopedKeyFor({ cabinetId: 'school-teacher', organizationId: SCHOOL, userId: OWNER }, teacherKey);
    const ownerScoped = await waitForScopedValue(page, ownerKey);
    assert.ok(String(ownerScoped).includes('5Б'), 'new work is saved in the account scoped store');
    assert.equal(await evaluateStable(page, key => localStorage.getItem(key), teacherKey), legacy, 'protected legacy bytes remain untouched');
  } finally {
    await browser.close();
  }
});
