// Two real accounts of the SAME school and the SAME position on one device.
// Nothing here is mocked beyond Supabase: the pages, the store, the ownership
// stamps and the sign-in flow are the real ones.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';
import { fillStartupProfile, installMockSupabase } from './onboarding-fixtures.mjs';

const base = process.env.SM_BASE_URL ?? 'http://localhost:4180';
const SCHOOL = '11111111-1111-4111-8111-111111111001';
const OWNER = '33333333-3333-4333-8333-33333333300a';
const SECOND = '33333333-3333-4333-8333-33333333300b';
const THIRD = '33333333-3333-4333-8333-33333333300c';
const teacherKey = `smartmaktab.demo.teacher.v1.${SCHOOL}`;
const USERS = {
  ownera: { id: OWNER, first: 'Якум', last: 'Омӯзгор' },
  secondb: { id: SECOND, first: 'Дуюм', last: 'Омӯзгор' },
  thirdc: { id: THIRD, first: 'Сеюм', last: 'Омӯзгор' },
};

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

// A page can still be finishing a redirect when a test reads it, which destroys the
// evaluation context. Reads are retried on the settled page instead of failing.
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
  // `setup=1` disables the resume shortcut so the real login form is always shown; it is
  // the same screen a user sees after an update or after signing out.
  await page.goto(`${base}/?setup=1&lang=tg`);
  await page.locator('#loginIdentifier').fill(login);
  await page.locator('#loginPassword').fill('Password123');
  await page.locator('#loginSubmit').click();
  await page.waitForURL('**/teacher.html**');
  await page.locator('#workspaceSettingsToggle').waitFor();
  await page.waitForLoadState('domcontentloaded').catch(() => {});
}

async function saveTeacherClasses(page, grade, letter) {
  if (!await page.locator('#workspaceSettings').isVisible()) await page.locator('#workspaceSettingsToggle').click();
  if (!await page.locator('#teacherProfileClasses').isVisible()) await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
  // The editor may still show the saved summary: open the editor first.
  if (await page.locator('#teacherEditProfile').isVisible()) await page.locator('#teacherEditProfile').click();
  await page.locator('#teacherProfileClasses [data-class-grade]').selectOption(grade);
  await page.locator('#teacherProfileClasses [data-class-letter]').selectOption(letter);
  await page.locator('#teacherProfileClasses [data-teaching-subject]').selectOption('informatics');
  await page.locator('#teacherProfileClasses [data-add-class]').click();
  await page.locator('#instructionLanguage').selectOption('tg');
  await page.locator('#teacherProfile').getByRole('button', { name: 'Сабти профил' }).click();
  await page.locator('#teacherProfileSummary').waitFor();
}

// The app's own sign-out, without depending on translated button text. It first parks
// the browser on the start screen so a redirect cannot destroy the evaluation context.
async function signedOut(page) {
  await page.goto(`${base}/?setup=1&lang=tg`).catch(() => {});
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await evaluateStable(page, () => {
    for (const key of ['smartmaktab.cloud.session.v1', 'smartmaktab.profile.v1', 'smartmaktab.demo.workspace.v1', 'smartmaktab.active-cabinet.v1']) localStorage.removeItem(key);
    sessionStorage.removeItem('smartmaktab.profile.v1');
  });
  await page.waitForLoadState('domcontentloaded').catch(() => {});
}

test('a second account of the same school and position never inherits the first account records', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 420, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    mockSupabase(page);

    // 1. The owner signs in and saves the real teacher profile.
    await signIn(page, 'ownera');
    await saveTeacherClasses(page, '5', 'Б');
    assert.equal(await page.locator('#profileClasses').textContent(), '5Б · Технологияи иттилоотӣ');
    const ownerRecord = await page.evaluate(key => localStorage.getItem(key), teacherKey);
    assert.ok(ownerRecord.includes('5Б'), 'the owner record is stored');
    const ownerStamp = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.ownership.v1')));
    assert.equal(ownerStamp.records[teacherKey].userId, OWNER, 'the record is stamped for the account that wrote it');

    // 2. A restart of the app keeps the owner record for the owner.
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '5Б · Технологияи иттилоотӣ', 'a reload keeps the owner record');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), ownerRecord, 'the reload does not rewrite the record');

    // 3. A colleague with the same school and the same position signs in.
    await signedOut(page);
    await signIn(page, 'secondb');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '', 'the second account is not shown the first account classes');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), null, 'the first account record is not left readable in the shared store');
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), teacherKey), null, 'not even as a tab copy');
    const parked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.equal(parked.items.length, 1);
    assert.equal(parked.items[0].value, ownerRecord, 'the first account bytes are preserved exactly');
    assert.equal(parked.items[0].stamp.userId, OWNER, 'the parked copy keeps its owner');

    // 4. The second account writes its own work; the two sets stay separate.
    await saveTeacherClasses(page, '9', 'А');
    assert.equal(await page.locator('#profileClasses').textContent(), '9А · Технологияи иттилоотӣ');
    const secondRecord = await page.evaluate(key => localStorage.getItem(key), teacherKey);
    assert.notEqual(secondRecord, ownerRecord);

    // 5. The owner comes back and gets exactly the previous bytes, no merge.
    await signedOut(page);
    await signIn(page, 'ownera');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '5Б · Технологияи иттилоотӣ');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), ownerRecord);
    const ownerStampAgain = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.ownership.v1')));
    assert.equal(ownerStampAgain.records[teacherKey].userId, OWNER, 'the owner stamp is restored, not re-invented');

    // 6. A third account on the same device sees neither of them.
    await signedOut(page);
    await signIn(page, 'thirdc');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '');
    const parkedThree = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.deepEqual(parkedThree.items.map(item => item.stamp.userId).sort(), [OWNER, SECOND].sort(), 'both colleagues keep their own parked bytes');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('a different account cannot delete or overwrite parked records, and the profile it shows is its own', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 420, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);
    await signIn(page, 'ownera');
    await saveTeacherClasses(page, '5', 'Б');
    const ownerRecord = await page.evaluate(key => localStorage.getItem(key), teacherKey);
    await signedOut(page);
    await signIn(page, 'secondb');

    // The second account changes its own profile: it must never be the first account's name.
    const profile = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.profile.v1')));
    assert.equal(profile.userId, SECOND);
    assert.equal(profile.fullName, 'Омӯзгор Дуюм');
    // A direct hit on the shared store must not remove the parked owner record.
    await page.evaluate(key => { localStorage.removeItem(key); localStorage.removeItem('smartmaktab.offline.ownership.v1'); }, teacherKey);
    const parked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.equal(parked.items[0].value, ownerRecord, 'the owner record survives a delete attempt by another account');

    // Restarting while signed in must not resurrect it into this account either.
    await page.reload();
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), null);
  } finally {
    await browser.close();
  }
});

test('a write that was queued for the previous account cannot appear for the account that switched in', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 420, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);
    await signIn(page, 'ownera');
    await signedOut(page);
    await signIn(page, 'secondb');

    // The owner's save finishes late, after the switch: its bytes and stamp are the owner's.
    const lateValue = JSON.stringify({ teaching: [{ classCode: '7В', subject: 'algebra' }], language: 'tg' });
    const lateIndex = await updateOfflineOwnershipIndex({ raw: null, key: teacherKey, previousValue: null, nextValue: lateValue,
      scope: { userId: OWNER, organizationId: SCHOOL, cabinetId: 'school-teacher' } });
    await evaluateStable(page, ({ key, value, index }) => {
      localStorage.setItem(key, value);
      localStorage.setItem('smartmaktab.offline.ownership.v1', index);
    }, { key: teacherKey, value: lateValue, index: lateIndex });

    // The second account restarts: the late record must be set aside, not shown.
    await page.reload();
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '', 'the late record is not shown to the second account');
    const parked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.ok(parked.items.some(item => item.value === lateValue && item.stamp?.userId === OWNER), 'it is parked for its owner');

    // And the owner still receives it on the next sign-in.
    await signedOut(page);
    await signIn(page, 'ownera');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '7В · Алгебра');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), lateValue);
  } finally {
    await browser.close();
  }
});

// The device as an OLD build left it: no account marker, no ownership index, records
// written by two colleagues of one school and one position, and the profile/session of
// whoever signed in last. This is what an upgrade actually starts from.
const OLD_BUILD_DEVICE = {
  [`smartmaktab.demo.teacher.v1.${SCHOOL}`]: JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' }),
  'smartmaktab.demo.role-setup.v3.school-teacher': JSON.stringify({ school: SCHOOL, fields: { teacherBirth: '01.01.1985' }, first: 'Якум', last: 'Омӯзгор', expires: Date.now() + 864e5 }),
  'smartmaktab.demo.workspace.v1': JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': SCHOOL }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }),
  'smartmaktab.demo.teacher-school-names.v1': JSON.stringify({ [SCHOOL]: 'МТМУ № 1' }),
  'smartmaktab.profile.v1': JSON.stringify({ userId: OWNER, organizationId: SCHOOL, primaryPosition: 'school-teacher', fullName: 'Омӯгр Якум' }),
  'smartmaktab.cloud.session.v1': JSON.stringify({ access_token: `tok-${OWNER}`, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: OWNER } }),
  'smartmaktab.active-cabinet.v1': JSON.stringify({ role: 'school-teacher', school: SCHOOL, lang: 'tg', route: `cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`, savedAt: Date.now() }),
};

test('after upgrading a device that had two accounts of one position, the second account never sees the first one records — not even for a moment', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 420, height: 900 } });
    // Record every value a page could have rendered before any interaction.
    await context.addInitScript(() => {
      // Two independent witnesses: the shared store, and what the page actually renders.
      window.__seenRecords = [];
      window.__seenText = [];
      const snapshot = () => {
        try {
          const value = localStorage.getItem(window.__watchKey || '');
          if (typeof value === 'string' && !window.__seenRecords.includes(value)) window.__seenRecords.push(value);
        } catch {}
        try {
          const text = document.body ? document.body.innerText : '';
          if (text && text.includes('5Б') && !window.__seenText.includes(text.slice(0, 400))) window.__seenText.push(text.slice(0, 400));
        } catch {}
      };
      document.addEventListener('DOMContentLoaded', snapshot, { once: true });
      setInterval(snapshot, 25);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);

    // Old build state, in place before the first app script runs: two accounts used this
    // PC, nobody stamped anything.
    await context.addInitScript(({ device, key }) => {
      window.__watchKey = key;
      if (sessionStorage.getItem('__oldBuildSeeded')) return;
      sessionStorage.setItem('__oldBuildSeeded', '1');
      localStorage.clear();
      for (const [k, v] of Object.entries(device)) localStorage.setItem(k, v);
    }, { device: OLD_BUILD_DEVICE, key: teacherKey });

    // 1. The first sign-in after the upgrade belongs to the OTHER colleague.
    await signIn(page, 'secondb');
    const beforeOpening = await evaluateStable(page, key => ({ value: localStorage.getItem(key), seen: window.__seenRecords.slice(), text: window.__seenText.slice() }), teacherKey);
    assert.equal(beforeOpening.value, null, 'the unproven record is not visible in the shared store');
    assert.deepEqual(beforeOpening.seen.filter(value => value.includes('5Б')), [], 'the old record was never readable on any page');
    assert.deepEqual(beforeOpening.text, [], 'and never rendered, not even for one frame');

    // 2. The cabinet is opened and the profile panel inspected: still nothing.
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('#profileClasses').textContent(), '', 'the second account sees no classes of the first one');
    const parked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.ok(parked.items.length >= 1, 'the old records are held, not dropped');
    assert.deepEqual(parked.items.map(item => item.stamp), parked.items.map(() => null), 'the old bytes are parked unowned, not attributed');
    const parkedTeacher = parked.items.find(item => item.key === teacherKey);
    assert.equal(parkedTeacher.value, OLD_BUILD_DEVICE[teacherKey], 'byte-for-byte, nothing deleted');

    // 3. The interface states the limit honestly and offers NO copy at all: an unstamped
    // record cannot be proven to belong to the person sitting at this computer.
    const notice = page.locator('#smParkedRecords');
    await notice.waitFor({ state: 'visible' });
    assert.match(await notice.textContent(), /нет отметки владельца|нишонаи соҳиб нест/);
    assert.match(await notice.textContent(), /не может доказать|исбот карда наметавонад/);
    assert.match(await notice.textContent(), /не присваивается автоматически|худкор нисбат намедиҳад/);
    assert.match(await notice.textContent(), /восстановить их отсюда нельзя|барқарор кардан мумкин нест/);
    assert.equal(await page.locator('#smParkedCopyBtn').isEnabled(), false, 'an unproven record is not offered for download');
    await page.locator('#smParkedCopyBtn').click({ force: true });
    assert.equal(await page.locator('#smParkedCopyBtn').isEnabled(), false, 'and it stays unavailable');
    assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /5Б/, 'no content of the parked records is shown');

    // 4. Restart: the second account still sees nothing, and still cannot download.
    await page.reload();
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '');
    assert.equal(await page.locator('#smParkedRecords').isVisible(), true);
    assert.deepEqual(await page.evaluate(() => window.__seenRecords.filter(value => value.includes('5Б'))), [], 'the store copy was never readable');
    assert.deepEqual(await page.evaluate(() => window.__seenText), [], 'and the classes were never painted');

    // 5. The first account returns: the unproven record is not handed to it either.
    await signedOut(page);
    await signIn(page, 'ownera');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#profileClasses').textContent(), '', 'an unproven record is never adopted, not even by its likely author');
    const stillParked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.ok(stillParked.items.some(item => item.key === teacherKey && item.value === OLD_BUILD_DEVICE[teacherKey]), 'the bytes are still kept on this device');
    assert.ok(stillParked.items.every(item => item.stamp === null), 'and still belong to nobody, so they are handed to nobody');
  } finally {
    await browser.close();
  }
});

// The other side of the isolation: a person who creates their own workspace must never
// be told that their own fresh data "waits for an owner". This guards the fix where the
// cabinet learned the signed-in account only from the profile, which is filled in after
// the page has already written its own records.
test('a person who sets up the workspace on this device keeps every record they just made', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 420, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await installMockSupabase(page);
    await page.goto(`${base}/?lang=tg`);
    await page.locator('#goToRegister').click();
    await page.locator('#primaryChoices input[value=school-teacher]').check();
    await page.locator('#toExtras').click();
    await page.locator('#toProfile').click();
    await fillStartupProfile(page, { first: 'Демо', last: 'Омӯзгор', teacherClass: '5Б', login: 'selfsetup', password: 'Password123' });
    await page.locator('#toSchoolStep').click();
    await page.locator('#schoolChoice').selectOption(SCHOOL);
    await page.locator('#begin').click();
    await page.waitForURL('**/teacher.html**');
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.waitForTimeout(600);

    assert.deepEqual(
      JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1') || 'null')),
      null,
      'nothing of the person who is setting up was set aside'
    );
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.match(await page.locator('#profileClasses').textContent(), /5Б/, 'their own class is visible right away');
    assert.equal(await page.locator('#smParkedRecords').isVisible(), false, 'and no "waiting for an owner" notice is shown');
  } finally {
    await browser.close();
  }
});

// An account switch inside one window: the session of the next account is already stored
// while the profile still names the previous one. Nothing may be rendered in that window,
// and the previous records are parked as soon as the profile catches up.
test('while one account replaces another in the same window, the previous records are never rendered', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 420, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    // No cloud answers here: the cabinet paints whatever the device holds, which is the
    // worst case for a device that switched accounts while it was offline.
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    // The device as it looks between the two sign-ins: A owns the record, the session
    // already belongs to B, the profile has not been refreshed yet.
    await page.evaluate(async ({ school, owner, next }) => {
      localStorage.clear();
      const value = JSON.stringify({ teaching: [{ classCode: '9А', subject: 'physics' }], language: 'tg' });
      localStorage.setItem(`smartmaktab.demo.teacher.v1.${school}`, value);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      const valueSha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('smartmaktab.offline.ownership.v1', JSON.stringify({
        version: 1,
        records: { [`smartmaktab.demo.teacher.v1.${school}`]: { userId: owner, organizationId: school, cabinetId: 'school-teacher', valueSha256 } },
      }));
      localStorage.setItem('smartmaktab.offline.device-account.v1', owner);
      // The old profile still holds the classes of the previous account, which is exactly
      // what a cabinet would paint if it trusted the profile during the switch.
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({
        userId: owner, organizationId: school, primaryPosition: 'school-teacher', fullName: 'Якум Омӯзгор',
        teacherClasses: [{ classCode: '9А', subject: 'physics' }],
      }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: `tok-${next}`, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: next } }));
    }, { school: SCHOOL, owner: OWNER, next: SECOND });
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.waitForTimeout(600);
    assert.doesNotMatch(await page.locator('body').innerText(), /9А/, 'the previous account classes are not painted during the switch');
    // The main panel of the cabinet paints the profile right after start-up.
    const rendered = await evaluateStable(page, () => {
      const panel = document.getElementById('teacherProfileSummary');
      return panel && panel.hidden === false ? panel.innerText : '';
    });
    assert.doesNotMatch(rendered || '', /9А/, 'the profile panel of the cabinet shows nothing of the previous account');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#profileClasses').textContent(), '', 'and the profile panel stays empty');

    // The profile catches up with the session: now the record is parked for its owner.
    await page.evaluate(next => {
      const profile = JSON.parse(localStorage.getItem('smartmaktab.profile.v1'));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ ...profile, userId: next }));
    }, SECOND);
    await page.reload();
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), null, 'the record of the previous account is no longer visible');
    const parked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.ok(parked.items.some(item => item.key === teacherKey && item.stamp?.userId === OWNER), 'it is parked with its real owner, ready to be restored');
  } finally {
    await browser.close();
  }
});

// The download button is a real UI path to the bytes of the previous account, so it is
// tested like one: the second person on a shared PC clicks it and the file is inspected.
test('the parked records button cannot hand the previous account data to the second person', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 420, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);

    // 1. The owner works on this PC and also leaves one old build record without a stamp.
    await signIn(page, 'ownera');
    await saveTeacherClasses(page, '5', 'Б');
    const ownerRecord = await page.evaluate(key => localStorage.getItem(key), teacherKey);
    const legacyKey = `smartmaktab.demo.library-plan.v1.${SCHOOL}`;
    await page.evaluate(({ key, school }) => {
      localStorage.setItem(key, JSON.stringify({ school, plan: '5Б — кӯҳна' }));
    }, { key: legacyKey, school: SCHOOL });

    // 2. A colleague signs in on the same PC.
    await signedOut(page);
    await signIn(page, 'secondb');
    await page.locator('#workspaceSettingsToggle').click();
    await page.waitForTimeout(300);
    await page.locator('#smParkedRecords').waitFor({ state: 'visible' });

    // 3. The colleague uses the button the interface offers.
    const button = page.locator('#smParkedCopyBtn');
    const enabled = await button.isEnabled();
    let downloaded = null;
    if (enabled) {
      const download = page.waitForEvent('download').catch(() => null);
      await button.click();
      const file = await download;
      downloaded = file ? await readFile(await file.path(), 'utf8') : null;
    }

    // 4. Nothing of the first person may be in that file, and nothing may be offered.
    assert.equal(downloaded, null, 'the second person is never offered a file with records of someone else');
    assert.equal(enabled, false, 'the button is disabled for records the app cannot attribute');
    assert.ok(!downloaded || !downloaded.includes(ownerRecord), 'the previous account bytes are not in the copy');
    assert.ok(!downloaded || !downloaded.includes('5Б'), 'and no content of the previous account is in the copy');
  } finally {
    await browser.close();
  }
});

// The copy is not forbidden altogether: a person may download the records this device can
// prove are theirs. What it must never contain is a colleague's bytes — checked on the
// file itself, not only on the button state.
test('the copy of proven records contains only the records of the account that asked', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 420, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);
    const libraryKey = `smartmaktab.demo.library-plan.v1.${SCHOOL}`;
    const ownerLibrary = JSON.stringify({ school: SCHOOL, plan: 'чужой план' });
    const ownLibrary = JSON.stringify({ school: SCHOOL, plan: 'мой старый план' });
    const newerLibrary = JSON.stringify({ school: SCHOOL, plan: 'мой новый план' });
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await page.evaluate(async ({ school, owner, me, teacherKey, libraryKey, ownerLibrary, ownLibrary, newerLibrary }) => {
      const sha = async value => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
        return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      };
      localStorage.clear();
      const teacher = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
      localStorage.setItem(teacherKey, teacher);
      localStorage.setItem(libraryKey, newerLibrary);
      localStorage.setItem('smartmaktab.offline.ownership.v1', JSON.stringify({
        version: 1,
        records: {
          [teacherKey]: { userId: owner, organizationId: school, cabinetId: 'school-teacher', valueSha256: await sha(teacher) },
          [libraryKey]: { userId: me, organizationId: school, cabinetId: 'school-teacher', valueSha256: await sha(newerLibrary) },
        },
      }));
      localStorage.setItem('smartmaktab.offline.device-account.v1', me);
      localStorage.setItem('smartmaktab.offline.foreign.v1', JSON.stringify({
        version: 1,
        items: [
          { key: teacherKey, value: teacher, movedAt: new Date().toISOString(), stamp: { userId: owner, organizationId: school, cabinetId: 'school-teacher', valueSha256: await sha(teacher) } },
          { key: libraryKey, value: ownerLibrary, movedAt: new Date().toISOString(), stamp: { userId: owner, organizationId: school, cabinetId: 'school-teacher', valueSha256: await sha(ownerLibrary) } },
          { key: libraryKey, value: ownLibrary, movedAt: new Date().toISOString(), stamp: { userId: me, organizationId: school, cabinetId: 'school-teacher', valueSha256: await sha(ownLibrary) } },
          { key: `${libraryKey}.legacy`, value: 'no stamp at all', movedAt: new Date().toISOString(), stamp: null },
        ],
      }));
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: me, organizationId: school, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: `tok-${me}`, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: me } }));
    }, { school: SCHOOL, owner: OWNER, me: SECOND, teacherKey, libraryKey, ownerLibrary, ownLibrary, newerLibrary });
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('#smParkedRecords').waitFor({ state: 'visible' });
    await page.waitForTimeout(300);

    const button = page.locator('#smParkedCopyBtn');
    assert.equal(await button.isEnabled(), true, 'a person may still download what is provably theirs');
    const download = page.waitForEvent('download');
    await button.click();
    const copy = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    assert.equal(copy.format, 'smartmaktab-offline-evidence-v1');
    assert.equal(copy.ownerVerified, true);
    assert.ok(copy.records.length >= 1, 'the own record is offered');
    assert.ok(copy.records.some(record => record.value === ownLibrary), 'the own parked bytes are in the copy');
    assert.ok(copy.records.every(record => record.ownerProven === true), 'every record in the copy is proven');
    assert.ok(!copy.records.some(record => record.value === ownerLibrary), 'no record of the colleague is in the copy');
    assert.ok(!copy.records.some(record => record.value.includes('5Б')), 'and nothing of the colleague teacher record either');
    assert.ok(!copy.records.some(record => record.value === 'no stamp at all'), 'and nothing without owner evidence');
  } finally {
    await browser.close();
  }
});

// A cloud copy is readable by every member of the school, and the client writes its
// payload, so nothing inside the payload can prove who saved it. The author comes from the
// server column `updated_by`, exposed only to that account as `snapshot_saved_by`.
async function restoreSnapshotAsSecond(page, payload) {
  await page.route('https://*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/rpc/get_my_workspace_context')) {
      return json({ user_id: SECOND, is_super_admin: false, profile: { full_name: 'Д Д', preferred_lang: 'tg', profile_details: {} }, memberships: [{ membership_id: '44444444-4444-4444-8444-444444444001', organization_id: SCHOOL, organization_name: 'МТМУ № 1', kind: 'school', role: 'staff', primary_position: 'school-teacher', extra_positions: [], account_active: true, verification_status: 'verified', subscription_status: 'trial', subscription_days_left: 30, max_devices: 2, position_profiles: {} }] });
    }
    if (url.pathname.endsWith('/rpc/get_license_status')) return json({ configured: true, organization_id: SCHOOL, status: 'trial', effective_status: 'trial', access_allowed: true, days_left: 30, verification_status: 'verified' });
    if (url.pathname.endsWith('/rpc/claim_device_session')) return json({ allowed: true, reason: 'registered', verification_status: 'verified', primary_position: 'school-teacher' });
    if (url.pathname.endsWith('/rpc/get_school_records_detail_owned')) {
      return json([{ id: '55555555-5555-4555-8555-555555555001', record_type: 'plan', title: 'МТМУ № 1 · school-teacher', payload }]);
    }
    return json([]);
  });
  await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
  await page.evaluate(({ school, user }) => {
    localStorage.clear();
    localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: user, organizationId: school, primaryPosition: 'school-teacher' }));
    localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: `tok-${user}`, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user } }));
    localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
  }, { school: SCHOOL, user: SECOND });
  await page.reload();
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].filter(button => /Восстановить|Барқарор/.test(button.textContent))[0]?.click();
  });
  await page.waitForTimeout(800);
}

test('a cloud snapshot is restored as own only when the server says this account saved it', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const ownerBytes = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
    // 1. The server says the snapshot is not this account's (older build, colleague, or a
    //    forged `saved_by` inside the payload, which is written by the client).
    await restoreSnapshotAsSecond(page, { saved_by: SECOND, snapshot_saved_by: null, local_snapshot: { [teacherKey]: ownerBytes } });
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), null, 'a forged saved_by restores nothing');
    const parked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.ok(parked.items.some(item => item.value === ownerBytes && item.stamp === null), 'the bytes are parked as unproven');
    const stamps = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.ownership.v1') || '{"records":{}}'));
    assert.equal(stamps.records[teacherKey], undefined, 'no ownership stamp is invented');
  } finally {
    await browser.close();
  }
});

test('a person can still bring back a cloud snapshot that the server attributes to this account', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const ownBytes = JSON.stringify({ teaching: [{ classCode: '7В', subject: 'algebra' }], language: 'tg' });
    await restoreSnapshotAsSecond(page, { snapshot_saved_by: SECOND, local_snapshot: { [teacherKey]: ownBytes } });
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), ownBytes, 'the own snapshot is restored');
    const stamps = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.ownership.v1')));
    assert.equal(stamps.records[teacherKey].userId, SECOND, 'and it is stamped for the account the server named');
  } finally {
    await browser.close();
  }
});

test('after an update the person is told at once which records are hidden and what can no longer be downloaded', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const teacherBytes = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
    const libraryBytes = JSON.stringify({ school: SCHOOL, plan: 'план китобхона' });
    // The device exactly as an old build leaves it: records, no owner index, no marker.
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await page.evaluate(({ school, user, teacherBytes, libraryBytes }) => {
      localStorage.clear();
      localStorage.setItem(`smartmaktab.demo.teacher.v1.${school}`, teacherBytes);
      localStorage.setItem(`smartmaktab.demo.library-plan.v1.${school}`, libraryBytes);
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: user, organizationId: school, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'tok', user: { id: user } }));
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    }, { school: SCHOOL, user: OWNER, teacherBytes, libraryBytes });
    // Two records is an ordinary update; the mass gate is covered by its own test.
    await page.evaluate(() => localStorage.setItem('smartmaktab.offline.update-pilot.browser.v1', 'on'));
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.waitForTimeout(900);

    // 1. The records are no longer shown, and the bytes are still on the device.
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), null);
    const parked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.equal(parked.items.length, 2, 'both records are kept on the device');
    assert.ok(parked.items.every(item => item.stamp === null), 'and are not attributed to anybody');

    // 2. The person sees it immediately, without opening the settings.
    const banner = page.locator('#smParkedBanner');
    await banner.waitFor({ state: 'visible' });
    const text = await banner.innerText();
    assert.match(text, /2/, 'the number of hidden records is stated');
    assert.match(text, /нест нашудааст|не удалены/i, 'and that nothing was deleted');

    // 3. No file can be downloaded for these records: nobody can prove whose they are, and
    //    anybody at this computer could press the button.
    assert.equal(await page.locator('#smParkedBannerBackup').isVisible(), false, 'no backup is offered');
    assert.equal(await page.evaluate(() => document.getElementById('smParkedCopyBtn').disabled), true, 'and the copy in the settings is disabled');
    const status = await page.evaluate(() => document.getElementById('smParkedStatus').textContent);
    assert.equal(status, '', 'no download was attempted');
  } finally {
    await browser.close();
  }
});

// The backup button is a real path to bytes, so it is checked on the downloaded file: with
// the second person signed in, it must never contain the first person's records (proven or
// not) and must never be offered when nothing of the signed-in account is proven.
test('the device backup never contains unattributed or colleague records', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const ownerBytes = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
    const unprovenBytes = JSON.stringify({ plan: 'неподтверждённый план 9А' });
    const ownBytes = JSON.stringify({ plan: 'свой план' });
    const directorKey = `smartmaktab.demo.director-plan.v1.${SCHOOL}`;
    const libraryKey = `smartmaktab.demo.library-plan.v1.${SCHOOL}`;
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await page.evaluate(async ({ school, owner, me, teacherKey, directorKey, libraryKey, ownerBytes, unprovenBytes, ownBytes }) => {
      const sha = async value => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
        return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      };
      const stampOf = async userId => ({ userId, organizationId: school, cabinetId: 'school-teacher', valueSha256: await sha('x') });
      localStorage.clear();
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: me, organizationId: school, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: `tok-${me}`, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: me } }));
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      const mineStamp = await stampOf(me);
      localStorage.setItem('smartmaktab.offline.ownership.v1', JSON.stringify({ version: 1, records: { [directorKey]: mineStamp } }));
      localStorage.setItem(directorKey, ownBytes);
      localStorage.setItem('smartmaktab.offline.foreign.v1', JSON.stringify({ version: 1, items: [
        { key: teacherKey, value: ownerBytes, movedAt: new Date().toISOString(), stamp: { userId: owner, organizationId: school, cabinetId: 'school-teacher', valueSha256: await sha(ownerBytes) } },
        { key: libraryKey, value: unprovenBytes, movedAt: new Date().toISOString(), stamp: null },
      ] }));
    }, { school: SCHOOL, owner: OWNER, me: SECOND, teacherKey, directorKey, libraryKey, ownerBytes, unprovenBytes, ownBytes });
    await page.reload();
    await page.waitForTimeout(1400);
    await page.locator('#workspaceSettingsToggle').waitFor();

    const button = page.locator('#smParkedBannerBackup');
    assert.equal(await button.isVisible(), true, 'a person with proven records can still make a backup');
    const download = page.waitForEvent('download');
    await button.click();
    const raw = await readFile(await (await download).path(), 'utf8');
    const copy = JSON.parse(raw);
    assert.equal(copy.format, 'smartmaktab-local-data-backup-v1');
    assert.equal(copy.exportedBy, SECOND);
    assert.ok(!raw.includes(ownerBytes), 'no bytes of the colleague are in the backup');
    assert.ok(!raw.includes('9А'), 'and nothing without owner evidence is in the backup');
    assert.ok(copy.records.some(record => record.value === ownBytes), 'only the proven own record is exported');
    assert.ok(copy.records.every(record => record.ownerProven === true && record.owner === 'thisAccount'));

    // A device where nothing of this account is proven: the button is not offered at all.
    await page.evaluate(() => { localStorage.removeItem('smartmaktab.offline.ownership.v1'); });
    await page.reload();
    await page.waitForTimeout(1400);
    assert.equal(await page.locator('#smParkedBannerBackup').isVisible(), false, 'nothing to back up means no button');
    assert.equal(await page.locator('#smParkedCopyBtn').isEnabled(), false, 'and no other download of unattributed records');
  } finally {
    await browser.close();
  }
});

// The mass update gate, checked on the real screen: an old device (many working records,
// no account marker, no stamps) must not lose them until the person says so here.
test('an update that would hide many records stops and asks first', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const keys = ['teacher', 'library-plan', 'director-plan', 'ops-draft', 'form-draft'].map(name => `smartmaktab.demo.${name}.v1.${SCHOOL}`);
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await page.evaluate(({ school, user, keys }) => {
      localStorage.clear();
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: user, organizationId: school, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: `tok-${user}`, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user } }));
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      // Written by a build that kept no owner marks: five working records, no marker.
      for (const key of keys) localStorage.setItem(key, JSON.stringify({ plan: '9А' }));
    }, { school: SCHOOL, user: OWNER, keys });

    await page.reload();
    await page.waitForTimeout(1600);
    const gate = page.locator('#smUpdateGate');
    assert.equal(await gate.isVisible(), true, 'the update stops instead of hiding the work');
    const warning = await page.locator('#smUpdateGateText').innerText();
    assert.match(warning, /5/, 'the warning counts the records at risk');
    assert.match(warning, /не удаляются|нест намешаванд/, 'and says nothing is deleted');
    assert.equal(await page.evaluate(list => list.filter(key => localStorage.getItem(key) !== null).length, keys), 5, 'not one record moved yet');
    assert.equal(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')), null, 'and nothing was parked before consent');

    await page.locator('#smUpdateGateContinue').click();
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForTimeout(1600);
    assert.equal(await page.evaluate(list => list.filter(key => localStorage.getItem(key) === null).length, keys), 5, 'after consent the records are set aside');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('smartmaktab.offline.foreign.v1')).items.length), 5, 'and kept, not deleted');
    assert.equal(await page.locator('#smUpdateGate').isVisible(), false, 'the gate does not come back on this computer');
    assert.equal(await page.locator('#smParkedBanner').isVisible(), true, 'the person is told where the records went');
  } finally {
    await browser.close();
  }
});
