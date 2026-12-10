import { appRoot, persistentStore } from './cabinet-runtime.mjs';
import { createCloudClient } from './cloud-client.mjs';
import { getCloudConfig } from './cloud-config.mjs';
import { smIcon } from './sm-icons.mjs';

const DEFAULT_ALIYA_PRICE_TJS = 30;
const SESSION_KEY = 'smartmaktab.cloud.session.v1';
const LAST_ORG_KEY = 'smartmaktab.cloud.last_org.v1';
const PROFILE_KEY = 'smartmaktab.profile.v1';
const ALIYA_MODE_KEY = 'smartmaktab.ui.aliya_mode.v1';

const isRu = () => document.documentElement.lang === 'ru';
const txt = (tg, ru) => (isRu() ? ru : tg);

function safeJson(raw) {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

function getCurrentSmTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function readAliyaModePref() {
  try {
    return globalThis.localStorage?.getItem(ALIYA_MODE_KEY) === 'expanded' ? 'expanded' : 'split';
  } catch {
    return 'split';
  }
}

function writeAliyaModePref(mode) {
  try {
    globalThis.localStorage?.setItem(ALIYA_MODE_KEY, mode === 'expanded' ? 'expanded' : 'split');
  } catch {}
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
    .sm-aliya-dialog{border:1px solid var(--line,#c8ddd1);border-radius:20px;padding:0;max-width:500px;width:min(94vw,500px);background:var(--paper,#ffffff);color:var(--ink,#152e24);box-shadow:0 24px 64px rgba(15,46,34,.24);}
    [data-theme="dark"] .sm-aliya-dialog{background:#182721;color:#ebf6ef;border-color:#355044;box-shadow:0 24px 64px rgba(0,0,0,.58);}
    .sm-aliya-dialog::backdrop{background:rgba(10,24,18,.52);backdrop-filter:blur(5px);}
    .sm-aliya-dialog-body{padding:24px;}
    .sm-aliya-badge{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;background:var(--tint,#e6f4ed);color:var(--brand,#0f6248);border:1px solid var(--line,#c8ddd1);font-size:12px;font-weight:750;margin-bottom:12px;}
    [data-theme="dark"] .sm-aliya-badge{background:rgba(156,226,189,.12);color:#9ce2bd;border-color:rgba(156,226,189,.25);}
    .sm-aliya-dialog h3{margin:0 0 8px;font-size:1.25rem;letter-spacing:-.02em;color:inherit;}
    .sm-aliya-dialog p{margin:0 0 14px;font-size:.92rem;line-height:1.55;color:var(--muted,#4b6358);}
    .sm-aliya-perks{margin:0 0 20px;padding:0;list-style:none;display:grid;gap:8px;font-size:.88rem;line-height:1.5;}
    .sm-aliya-perks li{display:flex;align-items:flex-start;gap:9px;padding:9px 11px;border-radius:11px;background:var(--surface-alt,#f6faf7);border:1px solid var(--line,#c8ddd1);}
    [data-theme="dark"] .sm-aliya-perks li{background:#13201b;border-color:#2d453b;}
    .sm-aliya-perks li .sm-ico{color:var(--brand,#0f6248);margin-top:2px;}
    .sm-aliya-dialog-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;}

    /* Seamless workspace-integrated Aliya & Reader panels */
    .sm-aliya-iframe-dialog{border:0;padding:0;margin:0;max-width:none;max-height:none;background:var(--paper,#ffffff);color:var(--ink,#152e24);overflow:hidden;}
    .sm-aliya-iframe-dialog:not([open]){display:none !important;}
    [data-theme="dark"] .sm-aliya-iframe-dialog{background:#14211c;color:#ebf6ef;}

    /* Docked Right Split-View inside .sm-workspace-shell on PC */
    .sm-workspace-shell>.sm-aliya-iframe-dialog.is-split[open]{position:relative;flex:0 0 auto;width:clamp(385px,33vw,450px);height:100%;border-left:1px solid var(--line,#c8ddd1);border-radius:0;box-shadow:-6px 0 24px rgba(15,46,34,.07);display:flex;z-index:12;}
    [data-theme="dark"] .sm-workspace-shell>.sm-aliya-iframe-dialog.is-split[open]{border-left-color:#355044;box-shadow:-6px 0 24px rgba(0,0,0,.32);}

    /* Full Workspace Seamless View inside .sm-workspace-shell */
    .sm-workspace-shell>.sm-aliya-iframe-dialog.is-expanded[open]{position:absolute;inset:0;width:100%;height:100%;border-radius:0;display:flex;z-index:25;box-shadow:none;}
    .sm-aliya-iframe-dialog.is-reader[open],
    body>.sm-aliya-iframe-dialog.is-reader[open]{position:fixed !important;inset:0 !important;width:100vw !important;height:100dvh !important;margin:0 !important;border-radius:0 !important;border:0 !important;display:flex !important;z-index:1500 !important;box-shadow:none !important;background:#ffffff !important;}
    .sm-aliya-iframe-dialog.is-reader .sm-aliya-iframe-shell{position:relative;}
    .sm-aliya-iframe-dialog.is-reader .sm-aliya-iframe-bar{position:absolute !important;top:9px !important;right:134px !important;z-index:10 !important;background:transparent !important;border:0 !important;padding:0 !important;pointer-events:none !important;}
    .sm-aliya-iframe-dialog.is-reader .sm-aliya-iframe-bar>strong{display:none !important;}
    .sm-aliya-iframe-dialog.is-reader .sm-aliya-iframe-bar [data-close-reader]{pointer-events:auto !important;min-height:33px !important;padding:4px 11px !important;font-size:.77rem !important;background:rgba(255,255,255,.95) !important;color:#152e24 !important;border:1px solid rgba(15,46,34,.22) !important;box-shadow:0 4px 14px rgba(0,0,0,.12) !important;backdrop-filter:blur(8px);}
    @media (max-width:820px){
      .sm-aliya-iframe-dialog.is-reader .sm-aliya-iframe-bar{top:auto !important;bottom:68px !important;left:10px !important;right:auto !important;}
    }
    .sm-aliya-iframe-dialog.is-reader .sm-aliya-iframe-frame{width:100% !important;height:100% !important;background:#ffffff !important;}
    html.sm-reading-book header.top{display:none !important;}

    /* Modal fallback when outside .sm-workspace-shell (e.g., Admin portal) */
    body>.sm-aliya-iframe-dialog[open]{width:min(1180px,96vw);height:min(860px,92dvh);margin:auto;border-radius:16px;border:1px solid var(--line,#c8ddd1);box-shadow:0 24px 64px rgba(15,46,34,.28);}
    body>.sm-aliya-iframe-dialog::backdrop{background:rgba(10,24,18,.58);backdrop-filter:blur(5px);}

    .sm-aliya-iframe-shell{display:flex;flex-direction:column;height:100%;width:100%;min-width:0;min-height:0;}
    .sm-aliya-iframe-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 14px;background:var(--surface-alt,#f6faf7);border-bottom:1px solid var(--line,#c8ddd1);color:var(--ink,#152e24);flex:none;}
    [data-theme="dark"] .sm-aliya-iframe-bar{background:#182721;border-bottom-color:#355044;color:#ebf6ef;}
    .sm-aliya-iframe-bar strong{font-size:.92rem;font-weight:750;display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
    .sm-aliya-bar-emblem{width:26px;height:26px;border-radius:8px;background:var(--tint,#e6f4ed);color:var(--brand,#0f6248);display:inline-grid;place-items:center;flex-shrink:0;}
    [data-theme="dark"] .sm-aliya-bar-emblem{background:rgba(156,226,189,.15);color:#9ce2bd;}
    .sm-aliya-bar-actions{display:inline-flex;align-items:center;gap:6px;flex-shrink:0;}
    .sm-aliya-bar-btn{border:1px solid var(--line,#c8ddd1);background:var(--paper,#ffffff);color:var(--ink,#152e24);border-radius:9px;min-height:32px;padding:4px 10px;font:inherit;font-size:.81rem;font-weight:660;display:inline-flex;align-items:center;gap:5px;cursor:pointer;transition:background .14s,border-color .14s,color .14s;}
    .sm-aliya-bar-btn:hover{background:var(--tint,#e6f4ed);border-color:var(--brand,#0f6248);color:var(--brand,#0f6248);}
    [data-theme="dark"] .sm-aliya-bar-btn{background:#13201b;border-color:#355044;color:#ebf6ef;}
    [data-theme="dark"] .sm-aliya-bar-btn:hover{background:#1f352c;border-color:#9ce2bd;color:#9ce2bd;}
    .sm-aliya-iframe-frame{flex:1;width:100%;height:100%;border:0;background:var(--paper,#ffffff);}
    [data-theme="dark"] .sm-aliya-iframe-frame{background:#111a17;}

    .sm-aliya-header-btn{display:inline-flex;align-items:center;gap:6px;min-height:36px;background:linear-gradient(135deg,#0f6248,#197a5b);color:#ffffff;border:1px solid rgba(15,98,72,.85);border-radius:10px;padding:5px 12px;font-size:.83rem;font-weight:700;cursor:pointer;box-shadow:0 2px 6px rgba(15,98,72,.2);transition:transform .13s ease,box-shadow .16s ease,filter .16s ease;}
    .sm-aliya-header-btn:hover{filter:brightness(1.06);box-shadow:0 4px 12px rgba(15,98,72,.28);transform:translateY(-.5px);}
    .sm-aliya-header-btn:active{transform:translateY(1px);}
    [data-theme="dark"] .sm-aliya-header-btn{background:linear-gradient(135deg,#1d5c46,#144232);color:#e9fbf1;border-color:rgba(156,226,189,.45);}
    .sm-aliya-header-btn .sm-aliya-lock{display:inline-flex;align-items:center;gap:4px;font-size:11px;background:rgba(255,255,255,.18);color:#fff;padding:2px 7px;border-radius:999px;}

    @media (max-width:960px){
      .sm-workspace-shell>.sm-aliya-iframe-dialog.is-split[open]{position:fixed;inset:0;width:100vw;height:100dvh;z-index:1300;border-left:0;}
      .sm-workspace-shell>.sm-aliya-iframe-dialog.is-expanded[open],
      .sm-workspace-shell>.sm-aliya-iframe-dialog.is-reader[open]{position:fixed;inset:0;width:100vw;height:100dvh;z-index:1300;}
      .sm-aliya-bar-btn[data-toggle-aliya-mode]{display:none;}
    }
    @media (max-width:720px){
      body>.sm-aliya-iframe-dialog[open]{width:100vw;height:100dvh;border-radius:0;}
      .sm-aliya-dialog-body{padding:18px;}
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
    ? txt('Воридшавӣ ба система лозим аст', 'Требуется вход в аккаунт системы')
    : txt('Алия AI — Ёвари зеҳнии мактаб', 'Алия ИИ — Умный помощник школы');
  const lead = authNeeded
    ? txt(
      'Барои истифодаи Алия AI аввал ба ҳисоби SmartMaktab ворид шавед.',
      'Для работы с Алия ИИ сначала войдите в аккаунт SmartMaktab.'
    )
    : txt(
      `Модули Алия AI (${priceTjs} сомонӣ / моҳ) барои корбар фаъол нашудааст. Пас аз пайвасткунӣ тамоми абзорҳои зеҳнӣ кушода мешаванд:`,
      `Модуль Алия ИИ (${priceTjs} сомони / мес.) не подключён для вашего аккаунта. После подключения открываются все возможности:`
    );

  dlg.innerHTML = `
    <div class="sm-aliya-dialog-body">
      <div class="sm-aliya-badge">${smIcon('sparkles', 14)}<span>SMARTMAKTAB · АЛИЯ AI</span></div>
      <h3>${title}</h3>
      <p>${lead}</p>
      <ul class="sm-aliya-perks">
        <li>${smIcon('messageSquare', 16)}<span>${txt('Чат бо назардошти вазифаи шумо ва маълумоти иҷозатдодашудаи мактаб', 'Чат с учётом вашей должности и разрешённых данных школы')}</span></li>
        <li>${smIcon('fileText', 16)}<span>${txt('Муҳаррири Word бо Алия: нақшаи солона → нақшаи моҳона, таҳлил, протокол ва хатогирӣ', 'Помощник в Word: годовой план → месячный план, анализ, протоколы и проверка орфографии')}</span></li>
        <li>${smIcon('bookOpen', 16)}<span>${txt('Китобхона: хулоса, тест, конспекти дарс, тарҷума ва OCR-и китобҳои сканшуда', 'Библиотека: выжимка, тесты, конспекты уроков, перевод и OCR сканов')}</span></li>
      </ul>
      <div class="sm-aliya-dialog-actions">
        <button type="button" class="button alt" data-close-gate>${txt('Пӯшидан', 'Закрыть')}</button>
        <button type="button" class="button" data-buy-aliya>
          ${authNeeded ? txt('Воридшавӣ / Пардохт', 'Войти / Оплатить') : txt(`Пайваст кардани Алия (${priceTjs} сом./моҳ)`, `Подключить Алия (${priceTjs} сом./мес.)`)}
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
    theme: getCurrentSmTheme(),
    closeModal: onClose,
    openPurchaseWizard: () => {
      if (onClose) onClose();
      document.dispatchEvent(new CustomEvent('sm:open-payment-wizard', { detail: { preselectAliya: true } }));
    },
  };
  window.__smGetAliyaHostState = () => ({ ...state, theme: getCurrentSmTheme() });
  window.__smOpenAliyaPurchase = state.openPurchaseWizard;
  window.__smCloseAliyaModal = onClose;
}

function bindLiveThemeForwarder(frameEl) {
  const obs = new MutationObserver(() => {
    try {
      frameEl?.contentWindow?.postMessage({ type: 'sm-theme', theme: getCurrentSmTheme() }, '*');
    } catch {}
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => obs.disconnect();
}

export async function openAliyaSchoolModal(options = {}) {
  const trigger = options.trigger || null;

  // Toggle if already open and no specific prompt/tab was requested
  const existing = document.querySelector('dialog.sm-aliya-iframe-dialog.is-aliya-hub[open]');
  if (existing && !options.prompt && !options.tab) {
    existing.querySelector('[data-close-iframe]')?.click();
    return true;
  }
  if (existing) {
    existing.querySelector('[data-close-iframe]')?.click();
  }

  const gate = checkAliyaPurchaseAccess(options);
  if (!gate.allowed) {
    showAliyaPurchaseGateDialog({ reason: gate.reason, priceTjs: gate.priceTjs, trigger });
    return false;
  }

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
  const shellHost = document.querySelector('.sm-workspace-shell');
  let mode = readAliyaModePref();
  const dlg = document.createElement('dialog');
  dlg.className = `sm-aliya-iframe-dialog is-aliya-hub ${mode === 'expanded' ? 'is-expanded' : 'is-split'}`;

  let stopThemeObs = null;
  const onEsc = (ev) => {
    if (ev.key === 'Escape' && dlg.open && !document.querySelector('.sm-dlg-backdrop')) {
      closeModal();
    }
  };
  const closeModal = () => {
    document.removeEventListener('keydown', onEsc);
    stopThemeObs?.();
    try { dlg.close(); } catch {}
    dlg.remove();
    document.dispatchEvent(new CustomEvent('sm:aliya-state', { detail: { open: false } }));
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
  hubUrl.searchParams.set('embed', '1');
  hubUrl.searchParams.set('smTheme', getCurrentSmTheme());
  if (gate.orgId) hubUrl.searchParams.set('orgId', gate.orgId);
  if (gate.activePosition) hubUrl.searchParams.set('pos', gate.activePosition);
  if (options.tab) hubUrl.searchParams.set('tab', options.tab);
  if (options.prompt) hubUrl.searchParams.set('prompt', options.prompt);

  const renderModeBtnLabel = () => {
    const isExp = mode === 'expanded';
    return `${smIcon(isExp ? 'panelRight' : 'maximize', 14)}<span>${isExp ? txt('Ба паҳлӯ', 'Боковая панель') : txt('Васеъ кардан', 'Во весь экран')}</span>`;
  };

  dlg.innerHTML = `
    <div class="sm-aliya-iframe-shell">
      <div class="sm-aliya-iframe-bar">
        <strong><span class="sm-aliya-bar-emblem">${smIcon('sparkles', 15)}</span><span>${txt('Алия AI · Ёвари мактаб', 'Алия ИИ · Помощник школы')}</span></strong>
        <div class="sm-aliya-bar-actions">
          ${shellHost ? `<button type="button" class="sm-aliya-bar-btn" data-toggle-aliya-mode>${renderModeBtnLabel()}</button>` : ''}
          <button type="button" class="sm-aliya-bar-btn" data-close-iframe>${smIcon('x', 15)}<span>${txt('Пӯшидан', 'Закрыть')}</span></button>
        </div>
      </div>
      <iframe class="sm-aliya-iframe-frame" title="Алия AI" allow="clipboard-write" src="${hubUrl.toString()}"></iframe>
    </div>
  `;

  const modeBtn = dlg.querySelector('[data-toggle-aliya-mode]');
  if (modeBtn) {
    modeBtn.addEventListener('click', () => {
      mode = mode === 'expanded' ? 'split' : 'expanded';
      writeAliyaModePref(mode);
      dlg.classList.toggle('is-expanded', mode === 'expanded');
      dlg.classList.toggle('is-split', mode !== 'expanded');
      modeBtn.innerHTML = renderModeBtnLabel();
    });
  }

  dlg.querySelector('[data-close-iframe]').addEventListener('click', closeModal);
  dlg.addEventListener('cancel', closeModal);

  const frameEl = dlg.querySelector('iframe');
  stopThemeObs = bindLiveThemeForwarder(frameEl);
  document.addEventListener('keydown', onEsc);

  if (shellHost && !window.matchMedia('(max-width:960px)').matches) {
    shellHost.appendChild(dlg);
    dlg.show();
  } else {
    document.body.append(dlg);
    dlg.showModal();
  }
  document.dispatchEvent(new CustomEvent('sm:aliya-state', { detail: { open: true, mode } }));
  return true;
}

export function openKitobkhonaBookModal(book, options = {}) {
  if (!book?.url) return false;
  ensureModalStyles();

  // Close any open reader panel first
  document.querySelector('dialog.sm-aliya-iframe-dialog.is-reader[open]')?.querySelector('[data-close-reader]')?.click();

  const snap = readLocalAccessSnapshot(options.orgId || '');
  const shellHost = document.querySelector('.sm-workspace-shell');
  const dlg = document.createElement('dialog');
  dlg.className = 'sm-aliya-iframe-dialog is-reader';

  let stopThemeObs = null;
  const onEsc = (ev) => {
    if (ev.key === 'Escape' && dlg.open) closeModal();
  };
  const closeModal = () => {
    document.removeEventListener('keydown', onEsc);
    document.documentElement.classList.remove('sm-reading-book');
    stopThemeObs?.();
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
  readerUrl.searchParams.set('embed', '1');
  readerUrl.searchParams.set('smTheme', 'light');
  if (book.title) readerUrl.searchParams.set('name', book.title);
  if (book.cover && !/^data:/i.test(String(book.cover))) readerUrl.searchParams.set('cover', String(book.cover));
  if (snap.orgId) readerUrl.searchParams.set('orgId', snap.orgId);
  if (snap.activePosition) readerUrl.searchParams.set('pos', snap.activePosition);

  dlg.innerHTML = `
    <div class="sm-aliya-iframe-shell">
      <div class="sm-aliya-iframe-bar">
        <strong><span class="sm-aliya-bar-emblem">${smIcon('bookOpen', 15)}</span><span>${String(book.title || txt('Китобхона', 'Учебник')).replace(/[<>]/g, '')}</span></strong>
        <div class="sm-aliya-bar-actions">
          <button type="button" class="sm-aliya-bar-btn" data-close-reader>${smIcon('arrowLeft', 15)}<span>${txt('Бозгашт ба утоқ', 'Назад в кабинет')}</span></button>
        </div>
      </div>
      <iframe class="sm-aliya-iframe-frame" title="Kitobkhona Reader" allow="clipboard-write" src="${readerUrl.toString()}"></iframe>
    </div>
  `;
  dlg.querySelector('[data-close-reader]').addEventListener('click', closeModal);
  dlg.addEventListener('cancel', closeModal);
  document.addEventListener('keydown', onEsc);
  document.documentElement.classList.add('sm-reading-book');

  document.body.append(dlg);
  try { dlg.showModal(); } catch { dlg.show(); }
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
