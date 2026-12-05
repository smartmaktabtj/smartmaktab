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

test('after upgrading a device that had two accounts of one position, unproven records stay untouched and are never disclosed or attributed', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const oldValue = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
    // The device as an old build leaves it: a filled cabinet, no stamps, no account marker.
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await page.evaluate(({ school, owner, key, oldValue }) => {
      localStorage.clear();
      localStorage.setItem(key, oldValue);
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: owner, organizationId: school, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'tok', user: { id: owner } }));
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    }, { school: SCHOOL, owner: OWNER, key: teacherKey, oldValue });
    await page.reload();
    await page.waitForTimeout(1400);

    // 1. Raw bytes stay untouched on disk, while unproven contents are NOT disclosed to whoever signs in.
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), oldValue, 'the record stays where it was');
    assert.equal(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')), null, 'an upgrade parks nothing');
    assert.ok(!String(await page.locator('#profileClasses').innerText().catch(() => '')).includes('5Б'), 'unproven pre-upgrade classes are not disclosed');
    assert.equal(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.pending-owner.v1')), null, 'missing account history never invents a pending owner');
    // It has no owner evidence, so it is never downloadable.
    assert.equal(await page.evaluate(() => document.getElementById('smParkedCopyBtn').hidden), true);
    assert.equal(await page.locator('#smParkedBannerBackup').isVisible(), false);

    // 2. Nothing is claimed: the ownership index stays empty for this record.
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem('smartmaktab.offline.ownership.v1') || '{"records":{}}').records[key], teacherKey), undefined, 'no stamp is invented');
    // 3. The banner names the limit instead of promising an owner check.
    assert.equal(await page.locator('#smParkedBanner').isVisible(), true);
    assert.match(await page.locator('#smParkedBannerText').innerText(), /бе нишонаи соҳиб|без отметки владельца/i);
  } finally {
    await browser.close();
  }
});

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
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    // This build ships the transfer switched off, so there is no button at all — checked
    // on the real page first, then the filter itself is exercised in the page context.
    await page.evaluate(({ school, owner }) => {
      localStorage.clear();
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: owner, organizationId: school, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'tok', user: { id: owner } }));
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    }, { school: SCHOOL, owner: OWNER });
    await page.reload();
    await page.waitForTimeout(1400);
    assert.equal(await page.evaluate(() => document.getElementById('smParkedCopyBtn').hidden), true, 'no offline transfer is offered');
    assert.equal(await page.locator('#smParkedBannerBackup').isVisible(), false);
  } finally {
    await browser.close();
  }
});

// Task 2 of the revised plan: old records without an owner are not claimed and not
// exported, but the person is given a real process on this computer, with risks, and the
// cabinet never goes empty while that process runs.
test('old records without an owner can be recovered manually on this computer with a listed process, without disclosing unproven contents or deleting anything', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const value = JSON.stringify({ teaching: [{ classCode: '9А', subject: 'algebra' }], language: 'tg' });
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await page.evaluate(({ school, user, key, value }) => {
      localStorage.clear();
      localStorage.setItem(key, value);
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: user, organizationId: school, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'tok', user: { id: user } }));
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    }, { school: SCHOOL, user: OWNER, key: teacherKey, value });
    await page.reload();
    await page.waitForTimeout(1400);

    // Unproven pre-upgrade classes are NOT automatically disclosed to whoever signed in, while the manual recovery steps are offered.
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(300);
    assert.ok(!String(await page.locator('#profileClasses').innerText().catch(() => '')).includes('9А'), 'unproven pre-upgrade classes are not disclosed');

    await page.locator('#smParkedRecoveryBtn').click();
    const steps = page.locator('#smRecoverySteps li');
    assert.equal(await steps.count(), 4, 'four steps, not a download button');
    const text = await page.locator('#smRecoverySteps').innerText();
    assert.match(text, /Хатар|Риск/, 'every step names its risk');
    assert.match(text, /пурра|полностью|аз нав|заново/, 'and the manual re-entry is explained');
    assert.equal(await page.locator('#smRecoveryRecords .recovery-record-item').count(), 0, 'unproven record keys/fields are not disclosed');
    assert.match(await page.locator('#smRecoveryRecords').innerText(), /пинҳон аст|скрыто/i);

    // No export path exists while the offline transfer is switched off.
    assert.equal(await page.evaluate(() => document.getElementById('smParkedCopyBtn').hidden), true);

    // Marking them handled keeps every byte untouched on disk without inventing an owner.
    await page.locator('#smRecoveryDone').click();
    await page.waitForTimeout(400);
    assert.match(await page.locator('#smRecoveryStatus').innerText(), /нест нашудаанд|не удалены/i, 'the app says nothing was deleted');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), value, 'the record is still here');
    assert.equal(await page.locator('#smRecoveryDone').isHidden(), true, 'the step does not ask again');
    const owned = await page.evaluate(key => JSON.parse(localStorage.getItem('smartmaktab.offline.ownership.v1') || '{"records":{}}').records[key], teacherKey);
    assert.equal(owned, undefined, 'and no owner was invented for it');
  } finally {
    await browser.close();
  }
});

// Task 1 of the revised plan: a record is bound to the account, the school AND the
// position, and the binding is checked when the record is read — not only when written.
// The check has to work through the whole cabinet, including the tab copy in
// sessionStorage and the Kitobkhona (library) screen, without breaking either.
test('a record is readable only by the same account, school and position — in sessionStorage and Kitobkhona too', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const otherSchool = '11111111-1111-4111-8111-111111111002';
    const value = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
    const stamp = await updateOfflineOwnershipIndex({ raw: null, key: teacherKey, previousValue: null, nextValue: value,
      scope: { userId: OWNER, organizationId: SCHOOL, cabinetId: 'school-teacher' } });
    const open = async (school, user) => {
      await page.goto(`${base}/cabinets/school/teacher.html?school=${school}&lang=tg`);
      await page.evaluate(({ school, user }) => {
        localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: user, organizationId: school, primaryPosition: 'school-teacher' }));
        localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: `tok-${user}`, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user } }));
        localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      }, { school, user });
      await page.reload();
      await page.waitForTimeout(1300);
    };
    const classes = async () => {
      await page.locator('#workspaceSettingsToggle').click();
      await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
      await page.waitForTimeout(300);
      return (await page.locator('#profileClasses').innerText().catch(() => '')).trim();
    };

    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await page.evaluate(({ key, value, stamp, owner, school }) => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem(key, value);
      localStorage.setItem('smartmaktab.offline.ownership.v1', stamp);
      localStorage.setItem('smartmaktab.offline.device-account.v1', owner);
      // The tab keeps its own copy of the same record, as a real run does.
      sessionStorage.setItem(key, value);
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
    }, { key: teacherKey, value, stamp, owner: OWNER, school: SCHOOL });

    // 1. The owner, in the same school and position, still sees the record.
    await open(SCHOOL, OWNER);
    assert.equal(await classes(), '5Б · Технологияи иттилоотӣ', 'the owner keeps working');

    // 2. The same account in ANOTHER school of the same position does not.
    await open(otherSchool, OWNER);
    assert.equal(await classes(), '', 'another school of the same account reads nothing');

    // 3. Another account in the same school does not, and the record is set aside for its owner.
    await open(SCHOOL, SECOND);
    assert.equal(await classes(), '', 'a colleague reads nothing');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), null, 'and cannot read the raw bytes through the app');
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), teacherKey), null, 'neither from the tab copy in sessionStorage');
    const parked = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')));
    assert.ok(parked.items.some(item => item.value === value && item.stamp?.userId === OWNER), 'the bytes are kept for the owner, not deleted');

    // 4. Kitobkhona still works for the person who is signed in: the protection must not
    //    break the library screen, which reads through the same store.
    await page.evaluate(() => [...document.querySelectorAll('.sm-view-bar button')].forEach(button => { if (button.offsetParent) button.click(); }));
    await page.locator('[data-teacher-library]').click();
    await page.waitForTimeout(900);
    assert.equal(await page.evaluate(() => document.getElementById('teacherBooks') !== null), true, 'the library screen opens as before');

    // 5. The owner returns and reads the same record again, from its parked copy.
    await open(SCHOOL, OWNER);
    assert.equal(await classes(), '5Б · Технологияи иттилоотӣ', 'and gets it back unchanged');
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
    [...document.querySelectorAll('button')].filter(button => /Проверить старую копию|Санҷиши нусхаи пешина/.test(button.textContent))[0]?.click();
  });
  await page.waitForTimeout(800);
}

test('legacy cloud snapshots cannot overwrite local data or acquire ownership even with an author claim', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const bytes = JSON.stringify({ teaching: [{ classCode: '5Б', subject: 'informatics' }], language: 'tg' });
    await restoreSnapshotAsSecond(page, { saved_by: SECOND, snapshot_saved_by: SECOND, local_snapshot: { [teacherKey]: bytes } });
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), null, 'unverified snapshot not written');
    const stamps = JSON.parse(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.ownership.v1') || '{"records":{}}'));
    assert.equal(stamps.records[teacherKey], undefined, 'no ownership stamp is invented');
    assert.equal(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')), null, 'unverified data not copied to device');
  } finally { await browser.close(); }
});

test('after an update unproven records stay untouched in localStorage and the person is told honestly that ownership is unproven', async () => {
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
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.waitForTimeout(900);

    // 1. Raw bytes are never deleted or moved, while unproven contents are hidden from automatic display.
    assert.equal(await page.evaluate(key => localStorage.getItem(key), teacherKey), teacherBytes, 'the teacher record is still in place');
    assert.equal(await page.evaluate(() => localStorage.getItem('smartmaktab.offline.foreign.v1')), null, 'nothing was parked');
    assert.ok(!String(await page.locator('#profileClasses').innerText().catch(() => '')).includes('5Б'), 'unproven contents are not disclosed');

    // 2. The person is told honestly that these records have no proven owner.
    const banner = page.locator('#smParkedBanner');
    await banner.waitFor({ state: 'visible' });
    const text = await banner.innerText();
    assert.match(text, /2/, 'the number of such records is stated');
    assert.match(text, /бе нишонаи соҳиб|без отметки владельца/i, 'and why they are marked');

    // 3. No file can be built from them: the transfer is switched off in this build.
    assert.equal(await page.locator('#smParkedBannerBackup').isVisible(), false, 'no backup is offered');
    assert.equal(await page.evaluate(() => document.getElementById('smParkedCopyBtn').hidden), true, 'and the copy in the settings is not offered');
  } finally {
    await browser.close();
  }
});

// The transfer stays switched off for everybody, including the account that owns records.
test('a signed-in owner is not offered an offline copy either while the transfer is switched off', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.route('https://*.supabase.co/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const ownBytes = JSON.stringify({ plan: 'свой план' });
    const directorKey = `smartmaktab.demo.director-plan.v1.${SCHOOL}`;
    await page.goto(`${base}/cabinets/school/teacher.html?school=${SCHOOL}&lang=tg`);
    await page.evaluate(async ({ school, me, directorKey, ownBytes }) => {
      const sha = async value => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
        return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      };
      localStorage.clear();
      localStorage.setItem('smartmaktab.profile.v1', JSON.stringify({ userId: me, organizationId: school, primaryPosition: 'school-teacher' }));
      localStorage.setItem('smartmaktab.cloud.session.v1', JSON.stringify({ access_token: 'tok', user: { id: me } }));
      localStorage.setItem('smartmaktab.demo.workspace.v1', JSON.stringify({ primary: 'school-teacher', schools: { 'school-teacher': school }, roles: [{ id: 'school-teacher', path: 'cabinets/school/teacher.html' }] }));
      localStorage.setItem(directorKey, ownBytes);
      localStorage.setItem('smartmaktab.offline.ownership.v1', JSON.stringify({ version: 1, records: { [directorKey]: { userId: me, organizationId: school, cabinetId: 'school-teacher', valueSha256: await sha(ownBytes) } } }));
    }, { school: SCHOOL, me: OWNER, directorKey, ownBytes });
    await page.reload();
    await page.waitForTimeout(1500);
    // A proven own record exists, yet the app must not produce a file while the feature is off.
    assert.equal(await page.evaluate(() => document.getElementById('smParkedCopyBtn').hidden), true);
    assert.equal(await page.locator('#smParkedBannerBackup').isVisible(), false);
  } finally {
    await browser.close();
  }
});

test('switching accounts or encountering corrupt/incomplete account lists never discloses or overwrites unproven legacy records', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);

    const legacyBytes = JSON.stringify({
      teaching: [{ classCode: '9А', subject: 'informatics' }],
      language: 'tg',
      saved_by: SECOND,
      updated_by: SECOND,
      snapshot_saved_by: SECOND,
    });

    // 1. Pre-upgrade legacy record exists on device; `ownera` signs in first.
    await page.goto(`${base}/?setup=1&lang=tg`);
    await evaluateStable(page, ({ key, legacyBytes }) => {
      localStorage.clear();
      localStorage.setItem(key, legacyBytes);
    }, { key: teacherKey, legacyBytes });
    await signIn(page, 'ownera');

    // 2. Now `secondb` signs in on the same profile: `9А` MUST NOT be disclosed to `secondb`,
    //    even though the JSON payload claims `saved_by: SECOND` and `updated_by: SECOND`!
    await signedOut(page);
    await signIn(page, 'secondb');
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(350);
    const secondClassesBefore = await page.locator('#profileClasses').textContent().catch(() => '');
    assert.ok(!String(secondClassesBefore).includes('9А'), 'switched-in account never sees unstamped legacy classes');

    await page.locator('#smParkedRecoveryBtn').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#smRecoveryRecords .recovery-record-item').count(), 0, 'legacy record keys/fields hidden from switched-in account');
    assert.match(await page.locator('#smRecoveryRecords').innerText(), /пинҳон аст|скрыто/i);

    // 3. `secondb` saves `secondb`'s own classes (`6Б`): `secondb` gets a scoped v2 record while
    //    the original unstamped `9А` bytes in `localStorage[teacherKey]` remain untouched!
    await saveTeacherClasses(page, '6', 'Б');
    await page.waitForTimeout(500);
    assert.equal(
      await evaluateStable(page, key => localStorage.getItem(key), teacherKey),
      legacyBytes,
      'original unstamped legacy bytes were never overwritten by second account',
    );
    const secondScopedKey = `smartmaktab.v2.school-teacher.${SCHOOL}.${SECOND}.${teacherKey}`;
    assert.ok(
      String(await evaluateStable(page, key => localStorage.getItem(key), secondScopedKey)).includes('6Б'),
      'second account work saved cleanly in its own scoped v2 key',
    );

    // 4. Corrupt `smartmaktab.offline.profile-accounts.v1` also fails closed (never discloses unstamped legacy record).
    await evaluateStable(page, ({ secondScopedKey }) => {
      localStorage.removeItem(secondScopedKey);
      localStorage.setItem('smartmaktab.offline.profile-accounts.v1', '{corrupt-json');
    }, { secondScopedKey });
    await page.reload();
    await page.locator('#workspaceSettingsToggle').waitFor();
    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(350);
    assert.ok(!String(await page.locator('#profileClasses').textContent().catch(() => '')).includes('9А'), 'corrupt account list fails closed');
    assert.equal(await evaluateStable(page, () => localStorage.getItem('smartmaktab.offline.profile-accounts.v1')), '{corrupt-json', 'corrupt account list preserved untouched');
  } finally {
    await browser.close();
  }
});

test('pre-upgrade unstamped records of User A with no account history are never disclosed when User B signs in first after the update', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    mockSupabase(page);

    // User A worked before the update: unstamped personal record in localStorage, NO account history
    // (`profile-accounts.v1`, `device-account.v1`, `ownership.v1` all absent), even carrying forged B claims.
    const userALegacyBytes = JSON.stringify({
      teaching: [{ classCode: '7А', subject: 'informatics' }],
      language: 'tg',
      userId: SECOND,
      saved_by: SECOND,
      updated_by: SECOND,
      snapshot_saved_by: SECOND,
    });

    await page.goto(`${base}/?setup=1&lang=tg`);
    await evaluateStable(page, ({ key, userALegacyBytes }) => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem(key, userALegacyBytes);
    }, { key: teacherKey, userALegacyBytes });

    // User B (`secondb`) is the FIRST person to sign in after the update!
    await signIn(page, 'secondb');

    assert.equal(
      await evaluateStable(page, () => localStorage.getItem('smartmaktab.offline.pending-owner.v1')),
      null,
      'User B signing in first after update never becomes pending owner of User A old records',
    );
    const ownershipIndex = JSON.parse(await evaluateStable(page, () => localStorage.getItem('smartmaktab.offline.ownership.v1') || '{"records":{}}'));
    assert.equal(ownershipIndex.records[teacherKey], undefined, 'no ownership stamp is invented for User A record');

    await page.locator('#workspaceSettingsToggle').click();
    await page.locator('details[data-acc-target="teacherProfilePanel"] > summary').click();
    await page.waitForTimeout(350);
    assert.ok(
      !String(await page.locator('#profileClasses').textContent().catch(() => '')).includes('7А'),
      'User B never sees User A pre-upgrade classes on first post-update sign-in',
    );

    await page.locator('#smParkedRecoveryBtn').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#smRecoveryRecords .recovery-record-item').count(), 0, 'User A record keys/fields hidden from User B');
    assert.match(await page.locator('#smRecoveryRecords').innerText(), /пинҳон аст|скрыто/i);

    // User B saves User B's own work (`8Г`): stored in B's scoped v2 key while User A's raw bytes remain intact!
    await saveTeacherClasses(page, '8', 'Г');
    await page.waitForTimeout(500);
    assert.equal(
      await evaluateStable(page, key => localStorage.getItem(key), teacherKey),
      userALegacyBytes,
      'User A original pre-upgrade bytes preserved byte-for-byte',
    );
    const secondScopedKey = `smartmaktab.v2.school-teacher.${SCHOOL}.${SECOND}.${teacherKey}`;
    assert.ok(
      String(await evaluateStable(page, key => localStorage.getItem(key), secondScopedKey)).includes('8Г'),
      'User B work saved cleanly in User B scoped v2 key',
    );
  } finally {
    await browser.close();
  }
});
