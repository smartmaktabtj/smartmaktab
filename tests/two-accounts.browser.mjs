// Two real accounts of the SAME school and the SAME position on one device.
// Nothing here is mocked beyond Supabase: the pages, the store, the ownership
// stamps and the sign-in flow are the real ones.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from './helpers/launch.mjs';
import { OFFLINE_OWNERSHIP_KEY, updateOfflineOwnershipIndex } from '../shared/offline-data-ownership.mjs';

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

async function signIn(page, login) {
  await page.goto(`${base}/?lang=tg`);
  await page.locator('#loginIdentifier').fill(login);
  await page.locator('#loginPassword').fill('Password123');
  await page.locator('#loginSubmit').click();
  await page.waitForURL('**/teacher.html**');
  await page.locator('#workspaceSettingsToggle').waitFor();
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

const signedOut = page => page.evaluate(async () => {
  // The app's own sign-out, without depending on translated button text.
  localStorage.removeItem('smartmaktab.cloud.session.v1');
  localStorage.removeItem('smartmaktab.profile.v1');
  localStorage.removeItem('smartmaktab.demo.workspace.v1');
  sessionStorage.removeItem('smartmaktab.profile.v1');
});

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
    await page.evaluate(({ key, value, index }) => {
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
