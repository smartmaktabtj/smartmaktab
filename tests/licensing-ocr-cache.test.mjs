import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  evaluateLicenseState,
  cacheVerifiedLicense,
  readCachedLicense,
  readCachedLicenseForUser,
} from '../shared/license-guard.mjs';
import {
  DEFAULT_PAYMENT_TARIFF,
  hashReceiptBytes,
  parseReceiptText,
  submitReceiptForVerification,
} from '../shared/ocr-receipt.mjs';
import {
  saveBookOffline,
  getCachedBook,
  listCachedBooks,
  deleteCachedBook,
} from '../shared/book-cache.mjs';
import { createCloudClient } from '../shared/cloud-client.mjs';
import { getCloudConfig } from '../shared/cloud-config.mjs';
import {
  POSITION_CATALOG,
  USER_MANAGER_POSITIONS,
  canPositionManageUsers,
  computeAllowedDeviceQuota,
  computePositionTariffTotal,
  getPositionsForOrg,
  getRoleForPosition,
  isCabinetPermitted,
} from '../shared/position-catalog.mjs';
import { subjectLabels } from '../shared/subjects.mjs';
import { detectDeviceKind } from '../shared/license-guard.mjs';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  };
}

test('30-day offline grace license guard evaluates active, grace window, expiry, suspension, and clock tampering', () => {
  const day = 86_400_000;
  const start = Date.UTC(2026, 10, 1, 0, 0, 0);
  const expires = new Date(start + 10 * day).toISOString();

  assert.equal(evaluateLicenseState(null, start).allowed, true);
  assert.equal(evaluateLicenseState(null, start).status, 'unconfigured');

  const active = evaluateLicenseState({ configured: true, status: 'active', expires_at: expires, grace_days: 30 }, start + 2 * day);
  assert.equal(active.status, 'active');
  assert.equal(active.allowed, true);
  assert.equal(active.daysLeft, 8);

  // At expiry the cabinet is closed, for every kind of account. The grace window stays
  // visible only as the time left to renew, and it never re-opens offline access.
  const atExpiry = evaluateLicenseState({ configured: true, status: 'active', expires_at: expires, grace_days: 30 }, start + 10 * day);
  assert.equal(atExpiry.allowed, false, 'now >= expires_at is a lock, not a grace pass');
  assert.equal(atExpiry.status, 'locked');
  assert.equal(atExpiry.renewWithinGrace, true);

  const graceDay1 = evaluateLicenseState({ configured: true, status: 'active', expires_at: expires, grace_days: 30 }, start + 11 * day);
  assert.equal(graceDay1.allowed, false);
  assert.equal(graceDay1.status, 'locked');
  assert.equal(graceDay1.graceDaysLeft, 29, 'the time left to renew is still reported');

  const graceDay30 = evaluateLicenseState({ configured: true, status: 'active', expires_at: expires, grace_days: 30 }, start + 40 * day);
  assert.equal(graceDay30.status, 'locked');
  assert.equal(graceDay30.allowed, false, 'the grace window does not keep the cabinet open');

  const lockedDay31 = evaluateLicenseState({ configured: true, status: 'active', expires_at: expires, grace_days: 30 }, start + 40 * day + 60_000);
  assert.equal(lockedDay31.status, 'locked');
  assert.equal(lockedDay31.allowed, false);
  assert.equal(lockedDay31.reason, 'grace_expired');

  const suspended = evaluateLicenseState({ configured: true, status: 'suspended', expires_at: expires, grace_days: 30 }, start + day);
  assert.equal(suspended.allowed, false);
  assert.equal(suspended.reason, 'suspended');

  const storage = makeMemoryStorage();
  cacheVerifiedLicense('org-1', { configured: true, status: 'active', expires_at: expires, grace_days: 30, server_now: new Date(start + 5 * day).toISOString() }, storage, start + 5 * day);
  const stored = readCachedLicense('org-1', storage, start + 5 * day);
  const tampered = evaluateLicenseState(stored, start + 1 * day);
  assert.equal(tampered.allowed, false);
  assert.equal(tampered.clockTampered, true);
  assert.equal(tampered.reason, 'clock_tampered');
});

test('strict personal subscriptions stop exactly at expiry without an offline grace period', () => {
  const now = Date.UTC(2026, 10, 29);
  const record = { strict_personal: true, configured: true, status: 'active', expires_at: new Date(now + 86400000).toISOString(), grace_days: 30 };
  assert.equal(evaluateLicenseState(record, now).daysLeft, 1);
  assert.equal(evaluateLicenseState(record, now + 86400000 - 1).allowed, true);
  assert.equal(evaluateLicenseState(record, now + 86400000).allowed, false);
  assert.equal(evaluateLicenseState(record, now + 2 * 86400000).allowed, false);
  assert.equal(evaluateLicenseState({ ...record, configured: false }, now).allowed, false);
  assert.equal(evaluateLicenseState({ ...record, expires_at: null }, now).allowed, false);
  assert.equal(evaluateLicenseState({ ...record, status: 'suspended' }, now).allowed, false);
  assert.equal(evaluateLicenseState({ ...record, expires_at: new Date(now + 31 * 86400000).toISOString() }, now + 86400000).allowed, true);
});

test('cached personal subscriptions cannot be reused by another user of the same organisation', () => {
  const now = Date.UTC(2026, 10, 29);
  const storage = makeMemoryStorage();
  assert.equal(evaluateLicenseState(readCachedLicenseForUser('school', 'user-a', storage, now, true), now).allowed, false);
  cacheVerifiedLicense('school', { configured: true, strict_personal: true, owner_user_id: 'user-a', status: 'active', expires_at: new Date(now + 86400000).toISOString(), grace_days: 0, server_now: new Date(now).toISOString() }, storage, now);
  assert.equal(evaluateLicenseState(readCachedLicenseForUser('school', 'user-a', storage, now), now).allowed, true);
  assert.equal(evaluateLicenseState(readCachedLicenseForUser('school', 'user-b', storage, now), now).allowed, false);
  assert.equal(evaluateLicenseState(readCachedLicenseForUser('school', '', storage, now), now).allowed, false);
  cacheVerifiedLicense('school', { configured: true, strict_personal: true, owner_user_id: 'user-b', status: 'active', expires_at: null, server_now: new Date(now).toISOString() }, storage, now);
  assert.equal(evaluateLicenseState(readCachedLicenseForUser('school', 'user-b', storage, now), now).allowed, false);
});

test('receipt parser, SHA-256 hash, and Edge Function submission format correctly', async () => {
  const bytes = new TextEncoder().encode('fake-receipt-image-payload');
  const h1 = await hashReceiptBytes(bytes);
  const h2 = await hashReceiptBytes(bytes);
  assert.equal(h1, h2);
  assert.match(h1, /^[a-f0-9]{64}$/);

  const parsed = parseReceiptText('Пардохт бомуваффақият: 150.50 сомонӣ Сана: 25.11.2026 Чек № TRX998877 Корт **** 4321');
  assert.equal(parsed.detectedAmount, 150.5);
  assert.equal(parsed.detectedDate, '25.11.2026');
  assert.equal(parsed.detectedReference, 'TRX998877');
  assert.equal(parsed.cardLast4, '4321');
  assert.equal(parsed.statusConfirmed, true);

  const dcityParsed = parseReceiptText(
    'ЗАО "Душанбе Сити Банк" ИНН: 510022404 Дата операции: 25.11.2026 Время операции: 23:10:06 ' +
    'Номер операции: 2248620182 Поставщик: DC (по номеру телефона) Счет получателя: 992907972295 ' +
    'Сумма операции: 10.00 Комиссия:: 0.00 Статус: Успешный ОПЕРАЦИЯ ВЫПОЛНЕНА',
  );
  assert.equal(dcityParsed.detectedProvider, 'dcity');
  assert.equal(dcityParsed.detectedAmount, 10);
  assert.equal(dcityParsed.detectedReference, '2248620182');
  assert.equal(dcityParsed.detectedRecipient, '992907972295');
  assert.equal(dcityParsed.detectedDate, '25.11.2026');
  assert.equal(dcityParsed.statusConfirmed, true);

  const amonatParsed = parseReceiptText(
    'ГУП СБ РТ «Амонатбонк» Дата : 10.11.2026 00:41 Номер транзакции : 105053221 ' +
    'Название услуги : DC Кошелек Счет зачисления : 992907972295 ' +
    'Сумма списания : 10.00 TJS Комиссия : 0.10 TJS Итого : 10.10 TJS Исполнен Чек №105053221',
  );
  assert.equal(amonatParsed.detectedProvider, 'amonat');
  assert.equal(amonatParsed.detectedAmount, 10);
  assert.equal(amonatParsed.detectedReference, '105053221');
  assert.equal(amonatParsed.detectedRecipient, '992907972295');
  assert.equal(amonatParsed.detectedDate, '10.11.2026');
  assert.equal(amonatParsed.statusConfirmed, true);

  const yoParsed = parseReceiptText('Душанбе Сити Номер операции: 2248620183 Счёт получателя: +992 90 797 22 95 Сумма операции: 10.00 ОПЕРАЦИЯ ВЫПОЛНЕНА');
  assert.equal(yoParsed.detectedProvider, 'dcity');
  assert.equal(yoParsed.detectedRecipient, '992907972295');
  assert.equal(yoParsed.detectedAmount, 10);

  let called = null;
  const result = await submitReceiptForVerification({
    accessToken: 'jwt-test',
    organizationId: '11111111-1111-1111-1111-111111111111',
    bytes,
    ocrText: parsed.normalized,
    fetchImpl: async (url, init) => {
      called = { url, init };
      return new Response(JSON.stringify({ submission_id: 'sub-1', ocr_source: 'client_tesseract' }), { status: 200 });
    },
  });
  assert.equal(result.submission_id, 'sub-1');
  assert.ok(called.url.endsWith('/functions/v1/verify-payment-receipt'));
  assert.equal(JSON.parse(called.init.body).receipt_hash, h1);
});

test('manual offline book cache saves, reads, lists, and deletes PDFs cleanly', async () => {
  const storage = makeMemoryStorage();
  const url = 'https://raw.githubusercontent.com/sharipovip/books/main/test-book.pdf';
  const pdf = new TextEncoder().encode('%PDF-1.7\nhello');
  await saveBookOffline({ id: url, title: 'Алгебра 7' }, pdf, { cachesApi: null, storage });

  const loaded = await getCachedBook(url, { cachesApi: null });
  assert.deepEqual(loaded, pdf);
  assert.equal((await listCachedBooks({ cachesApi: null, storage })).length, 1);

  assert.equal(await deleteCachedBook(url, { cachesApi: null, storage }), true);
  assert.equal(await getCachedBook(url, { cachesApi: null }), null);
  assert.equal((await listCachedBooks({ cachesApi: null, storage })).length, 0);
});

test('cloud client authenticates and invokes RPCs with publishable key only', async () => {
  const requests = [];
  const client = createCloudClient({
    config: { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_demo' },
    fetchImpl: async (url, init) => {
      requests.push({ url, headers: init.headers, body: init.body });
      if (url.endsWith('/auth/v1/token?grant_type=password')) {
        return new Response(JSON.stringify({ access_token: 'tok-123', user: { id: 'u1' } }), { status: 200 });
      }
      if (url.endsWith('/rest/v1/rpc/get_my_workspace_context')) {
        return new Response(JSON.stringify({ is_super_admin: true, memberships: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });

  await client.signIn('admin@example.tj', 'secret');
  const ctx = await client.getWorkspaceContext();
  assert.equal(ctx.is_super_admin, true);
  assert.equal(requests[1].headers.apikey, 'sb_publishable_demo');
  assert.equal(requests[1].headers.Authorization, 'Bearer tok-123');
});

test('cloud client persists session in storage and refreshes expired tokens automatically', async () => {
  const storage = makeMemoryStorage();
  let calls = 0;
  const fetchMock = async url => {
    calls++;
    if (url.endsWith('/auth/v1/token?grant_type=password')) {
      return new Response(JSON.stringify({ access_token: 'old-tok', refresh_token: 'ref-1', expires_at: 1 }), { status: 200 });
    }
    if (url.endsWith('/auth/v1/token?grant_type=refresh_token')) {
      return new Response(JSON.stringify({ access_token: 'new-tok', refresh_token: 'ref-2', expires_at: Math.floor(Date.now() / 1000) + 3600 }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const client1 = createCloudClient({
    config: { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_demo' },
    fetchImpl: fetchMock,
    storage,
    storageKey: 'test.session',
  });
  await client1.signIn('a@b.tj', 'pass');
  assert.ok(storage.getItem('test.session'));

  const client2 = createCloudClient({
    config: { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_demo' },
    fetchImpl: fetchMock,
    storage,
    storageKey: 'test.session',
  });
  await client2.getWorkspaceContext();
  assert.equal(client2.session.access_token, 'new-tok');
  assert.ok(calls >= 3);
  await client2.signOut();
  assert.equal(storage.getItem('test.session'), null);
});

test('cloud UI and license helpers survive sandboxed frames without localStorage access', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevOpt = globalThis.Option;
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('SecurityError: sandboxed'); },
    });
    const makeEl = tag => {
      const el = {
        tagName: tag.toUpperCase(),
        children: [],
        dataset: {},
        options: [],
        hidden: false,
        _className: '',
        set className(v) { this._className = v; },
        get className() { return this._className; },
        style: {},
        setAttribute() {},
        addEventListener() {},
        prepend(...n) { this.children.unshift(...n); },
        append(...n) {
          for (const x of n) {
            this.children.push(x);
            if (this.tagName === 'SELECT' && x?.value !== undefined) this.options.push(x);
          }
        },
        after() {},
        replaceChildren(...n) {
          this.children = [...n];
          if (this.tagName === 'SELECT') this.options = [...n];
        },
      };
      return el;
    };
    const docs = makeEl('section');
    const article = makeEl('article');
    article.dataset.cabinetId = 'school-director';
    globalThis.Option = function Option(text, value) { return { textContent: text, value, text }; };
    globalThis.window = { origin: 'null' };
    globalThis.location = { protocol: 'about:', href: 'about:srcdoc' };
    globalThis.document = {
      documentElement: { lang: 'tg' },
      createElement: makeEl,
      getElementById: id => (id === 'workspaceDocs' ? docs : null),
      querySelector: () => null,
      addEventListener() {},
    };
    const { setupCloudWorkspace } = await import('../shared/cloud-workspace-ui.mjs');
    const cfg = getCloudConfig();
    assert.equal(cfg.projectRef, 'waorfkkavzzpbrsvjjln');
    assert.equal(DEFAULT_PAYMENT_TARIFF.code, 'trial_10');
    setupCloudWorkspace(article, docs, () => ({ id: 'demo-88', name: 'МТМУ № 88' }));
    assert.equal(docs.children.length, 1);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.Option = prevOpt;
    if (prevDesc) Object.defineProperty(globalThis, 'localStorage', prevDesc);
    else delete globalThis.localStorage;
  }
});

test('position catalog covers all 24 positions, tariff calculation, and anti-sharing cabinet checks', async () => {
  assert.equal(POSITION_CATALOG.length, 24);
  assert.equal(getRoleForPosition('school-director'), 'school_admin');
  assert.equal(getRoleForPosition('school-library-head'), 'staff');
  assert.equal(getRoleForPosition('office-head'), 'maorif');
  assert.equal(getRoleForPosition('office-clerk'), 'maorif');
  assert.equal(getRoleForPosition('raesat-head'), 'authority_viewer');
  assert.equal(getRoleForPosition('raesat-clerk'), 'authority_viewer');

  const schoolPositions = getPositionsForOrg({ kind: 'school' });
  assert.equal(schoolPositions.length, 20);
  const maorifPositions = getPositionsForOrg({ kind: 'education_authority', authority_tier: 'maorif' });
  assert.equal(maorifPositions.length, 2);
  const raesatPositions = getPositionsForOrg({ kind: 'education_authority', authority_tier: 'raesat' });
  assert.equal(raesatPositions.length, 4);

  assert.equal(isCabinetPermitted({ primary_position: 'school-teacher', extra_positions: ['school-class-teacher'], account_active: true }, 'school-teacher'), true);
  assert.equal(isCabinetPermitted({ primary_position: 'school-teacher', extra_positions: ['school-class-teacher'], account_active: true }, 'school-class-teacher'), true);
  assert.equal(isCabinetPermitted({ primary_position: 'school-teacher', extra_positions: ['school-class-teacher'], account_active: true }, 'school-director'), false);
  assert.equal(isCabinetPermitted({ primary_position: 'school-teacher', extra_positions: ['school-class-teacher'], account_active: false }, 'school-teacher'), false);

  const customTariffs = [
    { position_code: 'school-director', base_price_tjs: 25, extra_price_tjs: 10 },
    { position_code: 'school-deputy-academic', base_price_tjs: 15, extra_price_tjs: 8 },
  ];
  const calc = computePositionTariffTotal('school-director', ['school-deputy-academic'], customTariffs);
  assert.equal(calc.baseTjs, 25);
  assert.equal(calc.extraTjs, 8);
  assert.equal(calc.totalTjs, 33);

  const now = Date.parse('2026-11-26T12:00:00Z');
  const active = { configured: true, status: 'active', expires_at: '2026-12-26T00:00:00Z', grace_days: 30, primary_position: 'school-teacher', extra_positions: ['school-class-teacher'] };
  assert.equal(evaluateLicenseState({ ...active, deviceBlocked: true }, now, 'school-teacher').reason, 'device_limit_reached');
  assert.equal(evaluateLicenseState({ ...active, accountDisabled: true }, now, 'school-teacher').reason, 'account_disabled');
  assert.equal(evaluateLicenseState(active, now, 'school-director').reason, 'position_not_allowed');
  assert.equal(evaluateLicenseState(active, now, 'school-class-teacher').allowed, true);

  let lastPayload = null;
  await submitReceiptForVerification({
    accessToken: 'jwt-test',
    organizationId: '11111111-1111-1111-1111-111111111111',
    bytes: new TextEncoder().encode('receipt'),
    ocrText: 'Сумма операции: 33.00',
    primaryPosition: 'school-director',
    extraPositions: ['school-deputy-academic'],
    fetchImpl: async (_url, init) => {
      lastPayload = JSON.parse(init.body);
      return new Response(JSON.stringify({ submission_id: 'sub-2' }), { status: 200 });
    },
  });
  assert.equal(lastPayload.primary_position, 'school-director');
  assert.deepEqual(lastPayload.extra_positions, ['school-deputy-academic']);

  // Stage 2 additions: device quotas, manager roles, 33 Tajik subjects, device kind detection
  assert.equal(computeAllowedDeviceQuota(0), 2);
  assert.equal(computeAllowedDeviceQuota(2), 6);
  assert.equal(USER_MANAGER_POSITIONS.includes('school-director'), true);
  assert.equal(canPositionManageUsers('school-director'), true);
  assert.equal(canPositionManageUsers('office-head'), true);
  assert.equal(canPositionManageUsers('raesat-clerk'), true);
  assert.equal(canPositionManageUsers('school-teacher'), false);
  assert.equal(Object.keys(subjectLabels).length, 33);
  assert.ok(Boolean(subjectLabels.informatics?.[0]));
  assert.equal(detectDeviceKind('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'), 'mobile');
  assert.equal(detectDeviceKind('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'desktop');
});

test('cloud client reads JWT exp without expires_at, deduplicates concurrent refresh calls, and keeps session on network error', async () => {
  const makeJwt = expSec => {
    const header = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 'u-1', exp: expSec })).toString('base64url');
    return `${header}.${payload}.sig`;
  };
  const expiredJwt = makeJwt(Math.floor(Date.now() / 1000) - 30);
  const freshJwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);

  const storage = makeMemoryStorage();
  storage.setItem('dedup.session', JSON.stringify({ access_token: expiredJwt, refresh_token: 'ref-old' }));

  let refreshCalls = 0;
  const authHeadersSeen = [];
  const client = createCloudClient({
    config: { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_demo' },
    storage,
    storageKey: 'dedup.session',
    fetchImpl: async (url, init) => {
      if (url.endsWith('/auth/v1/token?grant_type=refresh_token')) {
        refreshCalls += 1;
        await new Promise(r => setTimeout(r, 15));
        return new Response(JSON.stringify({
          access_token: freshJwt,
          refresh_token: 'ref-new',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        }), { status: 200 });
      }
      authHeadersSeen.push(init?.headers?.Authorization);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });

  await Promise.all([
    client.adminUsers({ action: 'list_users' }),
    client.adminUsers({ action: 'create_or_update_admin_manager' }),
    client.adminUsers({ action: 'assign_or_create' }),
  ]);

  assert.equal(refreshCalls, 1);
  assert.deepEqual(authHeadersSeen, [`Bearer ${freshJwt}`, `Bearer ${freshJwt}`, `Bearer ${freshJwt}`]);
  assert.equal(client.session.refresh_token, 'ref-new');

  // Transient network failure during refresh must NOT clear stored session
  const storageNet = makeMemoryStorage();
  storageNet.setItem('net.session', JSON.stringify({ access_token: expiredJwt, refresh_token: 'ref-keep' }));
  const clientNet = createCloudClient({
    config: { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_demo' },
    storage: storageNet,
    storageKey: 'net.session',
    fetchImpl: async url => {
      if (url.endsWith('/auth/v1/token?grant_type=refresh_token')) {
        throw new TypeError('Failed to fetch');
      }
      return new Response(JSON.stringify({ users: [] }), { status: 200 });
    },
  });
  await clientNet.adminUsers({ action: 'list_users' });
  assert.equal(clientNet.session?.refresh_token, 'ref-keep');
});

test('all Edge Functions are zero-import with CORS headers and config.toml sets verify_jwt=false', async () => {
  const cfg = await readFile(new URL('../supabase/config.toml', import.meta.url), 'utf8');
  for (const slug of ['register-user', 'admin-users', 'doc-storage', 'verify-payment-receipt']) {
    const src = await readFile(new URL(`../supabase/functions/${slug}/index.ts`, import.meta.url), 'utf8');
    assert.equal(/esm\.sh|@supabase\/supabase-js/i.test(src), false, `${slug} must be zero-import without esm.sh`);
    assert.match(src, /Access-Control-Allow-Origin/, `${slug} must emit CORS headers`);
    assert.match(src, /SUPABASE_PUBLISHABLE_KEY|SUPABASE_SECRET_KEY/, `${slug} must support new publishable/secret env vars`);
    assert.match(cfg, new RegExp(`\\[functions\\.${slug}\\]\\s*\\nverify_jwt\\s*=\\s*false`), `config.toml missing verify_jwt=false for ${slug}`);
  }
});
