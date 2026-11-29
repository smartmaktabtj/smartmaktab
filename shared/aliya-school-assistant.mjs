import { appRoot, persistentStore } from './cabinet-runtime.mjs';
import { createCloudClient } from './cloud-client.mjs';
import { getCloudConfig } from './cloud-config.mjs';
import { smIcon } from './sm-icons.mjs';

const DEFAULT_ALIYA_PRICE_TJS = 30;
const SESSION_KEY = 'smartmaktab.cloud.session.v1';
const LAST_ORG_KEY = 'smartmaktab.cloud.last_org.v1';
const PROFILE_KEY = 'smartmaktab.profile.v1';

const isRu = () => document.documentElement.lang === 'ru';
const txt = (tg, ru) => (isRu() ? ru : tg);

function safeJson(raw) {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

function readLocalAccessSnapshot(explicitOrgId = '') {
  const sess = safeJson(persistentStore.getItem(SESSION_KEY));
  const orgId = explicitOrgId || persistentStore.getItem(LAST_ORG_KEY) || '';
  const prof = safeJson(persistentStore.getItem(PROFILE_KEY)) || {};
  const lic = orgId ? safeJson(persistentStore.getItem(`smartmaktab.license.v1.${orgId}`)) : null;
  const accessToken = sess?.access_token || '';
  const isSuperAdmin = Boolean(lic?.is_super_admin || prof?.isSuperAdmin);
  const aliyaEnabled = Boolean(isSuperAdmin || lic?.aliya_enabled === true || prof?.aliyaEnabled === true);
  return {
    accessToken,
    orgId,
    activePosition: prof?.activePosition || prof?.primaryPosition || prof?.positionKey || '',
    isSuperAdmin,
    aliyaEnabled,
    schoolName: prof?.organizationName || '',
    verificationStatus: prof?.verificationStatus || (isSuperAdmin ? 'verified' : 'unverified'),
  };
}

export function resolveKitobkhonaBaseUrl() {
  try {
    if (typeof location !== 'undefined' && /\/admin(?:\/|$)/.test(location.pathname)) {
      const prefix = location.pathname.replace(/\/admin(?:\/.*)?$/, '/');
      return new URL(`${prefix}kitobkhona/`, location.origin).href.replace(/\/+$/, '');
    }
    return new URL('kitobkhona/', appRoot).href.replace(/\/+$/, '');
  } catch {
    return '/kitobkhona';
  }
}

export function isHttpRuntime() {
  return /^https?:$/i.test(location.protocol || '');
}

/**
 * Fail-closed purchase gate check for Aliya AI.
 * Never trusts client flags unless a valid cloud session + server-synced license or super_admin flag exists.
 */
export function checkAliyaPurchaseAccess(explicitCtx = {}) {
  const snap = readLocalAccessSnapshot(explicitCtx.orgId || explicitCtx.organizationId || '');
  const hasSession = Boolean(explicitCtx.accessToken || snap.accessToken);
  const isSuperAdmin = Boolean(explicitCtx.isSuperAdmin || snap.isSuperAdmin);
  if (isSuperAdmin) {
    return { allowed: true, reason: 'super_admin', priceTjs: DEFAULT_ALIYA_PRICE_TJS, ...snap };
  }
  if (!hasSession) {
    return { allowed: false, reason: 'auth_required', priceTjs: DEFAULT_ALIYA_PRICE_TJS, ...snap };
  }
  const aliyaEnabled = explicitCtx.aliyaEnabled !== undefined ? Boolean(explicitCtx.aliyaEnabled) : snap.aliyaEnabled;
  if (!aliyaEnabled) {
    return { allowed: false, reason: 'aliya_not_purchased', priceTjs: DEFAULT_ALIYA_PRICE_TJS, ...snap };
  }
  return { allowed: true, reason: 'ok', priceTjs: DEFAULT_ALIYA_PRICE_TJS, ...snap };
}

export function formatAliyaContextForAi(ctx) {
  if (!ctx || !ctx.allowed) return '';
  const lines = [];
  const school = ctx.school || {};
  const self = ctx.self || {};
  const scope = String(ctx.scope || 'teacher');
  lines.push('КОНТЕКСТИ РАСМИИ SMARTMAKTAB:');
  if (school.name) lines.push(`• Муассиса: ${school.name}`);
  if (typeof school.total_students === 'number') {
    lines.push(`• Хонандагон: ${school.total_students} (писар: ${school.total_boys || 0}, духтар: ${school.total_girls || 0}), синфҳо: ${school.classes_count || 0}`);
  }
  if (typeof school.total_staff_count === 'number') {
    lines.push(`• Кормандон: ${school.total_staff_count}, омӯзгорон: ${school.active_teachers_count || 0}`);
  }
  if (self.full_name || self.active_position) {
    lines.push(`• Корбар: ${self.full_name || self.login_name || ''} | Вазифа: ${self.active_position || ''} | Сатҳ: ${scope}`);
  }
  if (Array.isArray(self.my_workloads) && self.my_workloads.length) {
    lines.push('• Сарбории шахсӣ: ' + self.my_workloads.map(w => `${w.subject} (${w.weekly_hours} соат, ${(w.class_codes || []).join(', ')})`).join('; '));
  }
  if (scope === 'director' || scope === 'accountant' || scope === 'academic_deputy') {
    if (ctx.payroll && (scope === 'director' || scope === 'accountant')) {
      lines.push(`• Ставкаи 18 соат: ${ctx.payroll.base_rate_18h_tjs} сом., роҳбарии синф: ${ctx.payroll.class_leadership_tjs} сом., дафтар: ${ctx.payroll.notebook_check_tjs} сом.`);
    }
    if (Array.isArray(ctx.staff_workloads) && ctx.staff_workloads.length) {
      lines.push('• Сарбории омӯзгорон:\n' + ctx.staff_workloads.slice(0, 50).map(w => {
        let s = `  - ${w.teacher_name} · ${w.subject} · ${w.weekly_hours} соат (${(w.class_codes || []).join(', ')})`;
        if ((scope === 'director' || scope === 'accountant') && w.gross_tjs !== undefined) {
          s += ` · ҳисоб: ${w.gross_tjs} сом. / даст: ${w.net_tjs} сом.`;
        }
        return s;
      }).join('\n'));
    }
  }
  if (scope === 'teacher') {
    lines.push('ҚОИДАИ МАХФИЯТ: Ба ғайр аз маълумоти умумии мактаб ва соатҳои шахсии корбар, ҳеҷ маош, соат ё маълумоти шахсии директор, муовинон ва омӯзгорони дигарро нагӯед ва тахмин накунед.');
  }
  return lines.join('\n');
}

export async function fetchRoleScopedAliyaContext(orgId, activePosition) {
  const snap = readLocalAccessSnapshot(orgId);
  if (!snap.accessToken || !(orgId || snap.orgId)) {
    return { allowed: false, reason: 'auth_required', aliya_price_tjs: DEFAULT_ALIYA_PRICE_TJS };
  }
  const client = createCloudClient({ config: getCloudConfig(persistentStore), storage: persistentStore, storageKey: SESSION_KEY });
  if (!client.session?.access_token) return { allowed: false, reason: 'auth_required', aliya_price_tjs: DEFAULT_ALIYA_PRICE_TJS };
  try {
    return await client.getAliyaSchoolContext(orgId || snap.orgId, activePosition || snap.activePosition || null);
  } catch (err) {
    return { allowed: false, reason: 'server_error', error: err?.message || '', aliya_price_tjs: DEFAULT_ALIYA_PRICE_TJS };
  }
}

function ensureModalStyles() {
  if (document.getElementById('smAliyaAssistantStyles')) return;
  const st = document.createElement('style');
  st.id = 'smAliyaAssistantStyles';
  st.textContent = `
    .sm-aliya-dialog{border:1px solid rgba(232,201,109,.4);border-radius:20px;padding:0;max-width:480px;width:min(94vw,480px);background:#0f1b2e;color:#f8fafc;box-shadow:0 24px 64px rgba(0,0,0,.6);}
    .sm-aliya-dialog::backdrop{background:rgba(4,9,18,.72);backdrop-filter:blur(6px);}
    .sm-aliya-dialog-body{padding:24px;}
    .sm-aliya-badge{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;background:rgba(232,201,109,.14);color:#e8c96d;font-size:12px;font-weight:700;margin-bottom:10px;}
    .sm-aliya-dialog h3{margin:0 0 8px;font-size:1.25rem;color:#fff;}
    .sm-aliya-dialog p{margin:0 0 12px;font-size:.92rem;line-height:1.5;color:#cbd5e1;}
    .sm-aliya-perks{margin:0 0 18px;padding:0 0 0 18px;font-size:.88rem;line-height:1.6;color:#e2e8f0;}
    .sm-aliya-dialog-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;}
    .sm-aliya-iframe-dialog{border:0;border-radius:16px;padding:0;width:min(1180px,96vw);height:min(860px,92dvh);max-width:none;max-height:none;background:#0b1729;box-shadow:0 24px 64px rgba(0,0,0,.65);overflow:hidden;}
    .sm-aliya-iframe-dialog::backdrop{background:rgba(4,9,18,.78);backdrop-filter:blur(6px);}
    .sm-aliya-iframe-shell{display:flex;flex-direction:column;height:100%;width:100%;}
    .sm-aliya-iframe-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#0e1b30;border-bottom:1px solid rgba(255,255,255,.12);color:#f1f5f9;}
    .sm-aliya-iframe-bar strong{font-size:.95rem;display:flex;align-items:center;gap:8px;}
    .sm-aliya-iframe-frame{flex:1;width:100%;border:0;background:#0e1726;}
    .sm-aliya-header-btn{display:inline-flex;align-items:center;gap:6px;min-height:36px;background:linear-gradient(135deg,#1d3557,#0f2036);color:#f5d57a;border:1px solid rgba(232,201,109,.5);border-radius:10px;padding:5px 11px;font-size:.83rem;font-weight:700;cursor:pointer;box-shadow:0 2px 6px rgba(15,32,54,.2);transition:transform .13s ease,box-shadow .16s ease,border-color .16s ease;}
    .sm-aliya-header-btn:hover{border-color:#e8c96d;box-shadow:0 4px 12px rgba(15,32,54,.28);transform:translateY(-.5px);}
    .sm-aliya-header-btn:active{transform:translateY(1px);}
    .sm-aliya-header-btn .sm-aliya-lock{display:inline-flex;align-items:center;gap:4px;font-size:11px;opacity:.92;background:rgba(232,201,109,.18);padding:2px 7px;border-radius:999px;}
    @media (max-width:820px){
      .sm-aliya-header-btn{min-height:38px;}
    }
    @media (max-width:720px){
      .sm-aliya-iframe-dialog{width:100vw;height:100dvh;border-radius:0;}
    }
  `;
  document.head.append(st);
}

export function showAliyaPurchaseGateDialog({ reason = 'aliya_not_purchased', priceTjs = DEFAULT_ALIYA_PRICE_TJS, trigger } = {}) {
  ensureModalStyles();
  const dlg = document.createElement('dialog');
  dlg.className = 'sm-aliya-dialog';
  const authNeeded = reason === 'auth_required';
  const title = authNeeded
    ? txt('Воридшавӣ ба абр лозим аст', 'Требуется вход в облачный аккаунт')
    : txt('Алия AI — Ёвари зеҳнии мактаб', 'Алия ИИ — Умный помощник школы');
  const lead = authNeeded
    ? txt(
      'Барои истифодаи Алия AI аввал ба ҳисоби абрии SmartMaktab ворид шавед.',
      'Для работы с Алия ИИ сначала войдите в облачный аккаунт SmartMaktab.'
    )
    : txt(
      `Модули Алия AI (${priceTjs} сомонӣ / моҳ) барои корбар харидорӣ нашудааст. Пас аз харид тамоми абзорҳои зеҳнии зерин фаъол мешаванд:`,
      `Модуль Алия ИИ (${priceTjs} сомони / мес.) не оплачен для вашего аккаунта. После подключения открываются все возможности:`
    );

  dlg.innerHTML = `
    <div class="sm-aliya-dialog-body">
      <div class="sm-aliya-badge">${smIcon('sparkles', 14)}<span>SMARTMAKTAB · АЛИЯ AI</span></div>
      <h3>${title}</h3>
      <p>${lead}</p>
      <ul class="sm-aliya-perks">
        <li>${txt('Чат бо назардошти вазифаи шумо ва маълумоти иҷозатдодашудаи мактаб', 'Чат с учётом вашей должности и разрешённых данных школы')}</li>
        <li>${txt('Муҳаррири Word бо Алия: нақшаи солона → нақшаи моҳона, таҳлил, протокол ва хатогирӣ', 'Помощник в Word: годовой план → месячный план, анализ, протоколы и проверка орфографии')}</li>
        <li>${txt('Китобхона: хулоса, тест, конспекти дарс, тарҷума ва OCR-и китобҳои сканшуда', 'Библиотека: выжимка, тесты, конспекты уроков, перевод и OCR сканов')}</li>
      </ul>
      <div class="sm-aliya-dialog-actions">
        <button type="button" class="button alt" data-close-gate>${txt('Пӯшидан', 'Закрыть')}</button>
        <button type="button" class="button" data-buy-aliya>
          ${authNeeded ? txt('Воридшавӣ / Пардохт', 'Войти / Оплатить') : txt(`Харидани Алия (${priceTjs} сом./моҳ)`, `Купить Алия (${priceTjs} сом./мес.)`)}
        </button>
      </div>
    </div>
  `;
  const close = () => {
    try { dlg.close(); } catch {}
    dlg.remove();
    trigger?.focus?.();
  };
  dlg.querySelector('[data-close-gate]').addEventListener('click', close);
  dlg.querySelector('[data-buy-aliya]').addEventListener('click', () => {
    close();
    document.dispatchEvent(new CustomEvent('sm:open-payment-wizard', { detail: { preselectAliya: true } }));
  });
  dlg.addEventListener('cancel', close);
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

function registerHostBridge(extra = {}, onClose = null) {
  const snap = readLocalAccessSnapshot(extra.orgId || '');
  const state = {
    accessToken: extra.accessToken || snap.accessToken,
    orgId: extra.orgId || snap.orgId,
    activePosition: extra.activePosition || snap.activePosition,
    aliyaEnabled: extra.aliyaEnabled ?? snap.aliyaEnabled,
    isSuperAdmin: extra.isSuperAdmin ?? snap.isSuperAdmin,
    schoolName: extra.schoolName || snap.schoolName,
    closeModal: onClose,
    openPurchaseWizard: () => {
      if (onClose) onClose();
      document.dispatchEvent(new CustomEvent('sm:open-payment-wizard', { detail: { preselectAliya: true } }));
    },
  };
  window.__smGetAliyaHostState = () => state;
  window.__smOpenAliyaPurchase = state.openPurchaseWizard;
  window.__smCloseAliyaModal = onClose;
}

export async function openAliyaSchoolModal(options = {}) {
  const trigger = options.trigger || null;
  const gate = checkAliyaPurchaseAccess(options);
  if (!gate.allowed) {
    showAliyaPurchaseGateDialog({ reason: gate.reason, priceTjs: gate.priceTjs, trigger });
    return false;
  }

  // Verify live with server if authenticated and not super_admin
  if (!gate.isSuperAdmin && gate.accessToken && gate.orgId) {
    const serverCtx = await fetchRoleScopedAliyaContext(gate.orgId, gate.activePosition);
    if (!serverCtx?.allowed) {
      showAliyaPurchaseGateDialog({
        reason: serverCtx?.reason || 'aliya_not_purchased',
        priceTjs: serverCtx?.aliya_price_tjs || DEFAULT_ALIYA_PRICE_TJS,
        trigger,
      });
      return false;
    }
  }

  ensureModalStyles();
  const dlg = document.createElement('dialog');
  dlg.className = 'sm-aliya-iframe-dialog';

  const closeModal = () => {
    try { dlg.close(); } catch {}
    dlg.remove();
    trigger?.focus?.();
  };

  registerHostBridge({
    orgId: gate.orgId,
    activePosition: gate.activePosition,
    accessToken: gate.accessToken,
    aliyaEnabled: true,
    isSuperAdmin: gate.isSuperAdmin,
    schoolName: gate.schoolName,
  }, closeModal);

  const hubUrl = new URL(`${resolveKitobkhonaBaseUrl()}/aliya/index.html`, location.href);
  if (gate.orgId) hubUrl.searchParams.set('orgId', gate.orgId);
  if (gate.activePosition) hubUrl.searchParams.set('pos', gate.activePosition);
  if (options.tab) hubUrl.searchParams.set('tab', options.tab);
  if (options.prompt) hubUrl.searchParams.set('prompt', options.prompt);

  dlg.innerHTML = `
    <div class="sm-aliya-iframe-shell">
      <div class="sm-aliya-iframe-bar">
        <strong>${smIcon('sparkles', 16)}<span>${txt('Алия AI · SmartMaktab', 'Алия ИИ · SmartMaktab')}</span></strong>
        <button type="button" class="button alt" data-close-iframe>${smIcon('x', 15)}<span>${txt('Пӯшидан', 'Закрыть')}</span></button>
      </div>
      <iframe class="sm-aliya-iframe-frame" title="Алия AI" allow="clipboard-write" src="${hubUrl.toString()}"></iframe>
    </div>
  `;
  dlg.querySelector('[data-close-iframe]').addEventListener('click', closeModal);
  dlg.addEventListener('cancel', closeModal);
  document.body.append(dlg);
  dlg.showModal();
  return true;
}

export function openKitobkhonaBookModal(book, options = {}) {
  if (!book?.url) return false;
  ensureModalStyles();
  const snap = readLocalAccessSnapshot(options.orgId || '');
  const dlg = document.createElement('dialog');
  dlg.className = 'sm-aliya-iframe-dialog';
  const closeModal = () => {
    try { dlg.close(); } catch {}
    dlg.remove();
    options.trigger?.focus?.();
  };
  registerHostBridge({
    orgId: options.orgId || snap.orgId,
    activePosition: options.activePosition || snap.activePosition,
    accessToken: snap.accessToken,
    aliyaEnabled: snap.aliyaEnabled,
    isSuperAdmin: snap.isSuperAdmin,
    schoolName: snap.schoolName,
  }, closeModal);
  window.__smCloseReaderModal = closeModal;

  const readerUrl = new URL(`${resolveKitobkhonaBaseUrl()}/reader.html`, location.href);
  readerUrl.searchParams.set('url', book.url);
  if (book.title) readerUrl.searchParams.set('name', book.title);
  if (snap.orgId) readerUrl.searchParams.set('orgId', snap.orgId);
  if (snap.activePosition) readerUrl.searchParams.set('pos', snap.activePosition);

  dlg.innerHTML = `
    <div class="sm-aliya-iframe-shell">
      <div class="sm-aliya-iframe-bar">
        <strong>${smIcon('bookOpen', 16)}<span>${String(book.title || txt('Китобхона', 'Читалка')).replace(/[<>]/g, '')}</span></strong>
        <button type="button" class="button alt" data-close-reader>${smIcon('x', 15)}<span>${txt('Пӯшидан', 'Закрыть')}</span></button>
      </div>
      <iframe class="sm-aliya-iframe-frame" title="Kitobkhona Reader" allow="clipboard-write" src="${readerUrl.toString()}"></iframe>
    </div>
  `;
  dlg.querySelector('[data-close-reader]').addEventListener('click', closeModal);
  dlg.addEventListener('cancel', closeModal);
  document.body.append(dlg);
  dlg.showModal();
  return true;
}

export function mountAliyaHeaderTrigger(actionsEl, getActiveCtx) {
  if (!actionsEl || actionsEl.querySelector('#smAliyaHeaderBtn')) return null;
  ensureModalStyles();
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'smAliyaHeaderBtn';
  btn.className = 'sm-aliya-header-btn';
  const sync = (detail = null) => {
    const ext = detail || (typeof getActiveCtx === 'function' ? getActiveCtx() : {}) || {};
    const access = checkAliyaPurchaseAccess(ext);
    btn.innerHTML = access.allowed
      ? `${smIcon('sparkles', 15)}<span>${txt('Алия AI', 'Алия ИИ')}</span>`
      : `${smIcon('sparkles', 15)}<span>${txt('Алия AI', 'Алия ИИ')}</span><span class="sm-aliya-lock">${smIcon('lock', 11)}<span>${DEFAULT_ALIYA_PRICE_TJS} сом.</span></span>`;
    btn.title = access.allowed
      ? txt('Кушодани ёвари зеҳнии Алия AI', 'Открыть умного помощника Алия ИИ')
      : txt('Алия AI харидорӣ нашудааст — барои харид пахш кунед', 'Алия ИИ не оплачена — нажмите для подключения');
  };
  btn.addEventListener('click', () => {
    const ext = typeof getActiveCtx === 'function' ? getActiveCtx() : {};
    void openAliyaSchoolModal({ ...ext, trigger: btn });
  });
  document.addEventListener('sm:cloud-context-changed', ev => sync(ev?.detail || {}));
  document.addEventListener('cabinet:language', () => sync());
  sync();
  actionsEl.prepend(btn);
  return btn;
}
