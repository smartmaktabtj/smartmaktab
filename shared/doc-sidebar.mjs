import { viewerContext } from './cabinet-runtime.mjs';
import { createCloudClient } from './cloud-client.mjs';
import { getCloudConfig } from './cloud-config.mjs';
import {
  DEFAULT_PAGE_MARGINS_MM,
  decompressDocPayload,
  escapeHtml,
  renderTemplateWithAutofill,
} from './doc-template-engine.mjs';
import { openDocumentEditorModal, openPdfDocumentModal } from './doc-word-editor.mjs';
import { createLocalDocs } from './local-docs.mjs';
import { createLocalDocsSync } from './local-docs-sync.mjs';
import { smAlert, smConfirm, smPrompt } from './sm-dialog.mjs';
import { smIcon } from './sm-icons.mjs';

const RECENT_DOCS_KEY = 'smartmaktab.ui.recent_docs.v1';
const SIDEBAR_TAB_KEY = 'smartmaktab.ui.doc_tab.v1';
const SIDEBAR_PIN_KEY = 'smartmaktab.ui.doc_pin.v1';
const OPEN_CATS_KEY = 'smartmaktab.ui.doc_open_cats.v1';

const SIDEBAR_CSS = `
.sm-workspace-shell{flex:1;min-height:0;min-width:0;display:flex;flex-direction:row;align-items:stretch;overflow:hidden;position:relative}
.sm-workspace-center{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.sm-home-layout{display:block;min-width:0}
.sm-home-main{min-width:0;display:flex;flex-direction:column;gap:12px}

.sm-doc-sidebar{width:clamp(330px,25.5vw,360px);flex:0 0 auto;background:var(--paper,#ffffff);border-right:1px solid var(--line,#c8ddd1);display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;transition:width .2s cubic-bezier(.2,.8,.2,1),background .18s ease;z-index:6}
[data-theme="dark"] .sm-doc-sidebar{background:#16231e;border-right-color:var(--line,#355044)}

.sm-workspace-shell.sm-doc-collapsed .sm-doc-sidebar{width:54px}
.sm-workspace-shell.sm-doc-collapsed .sm-doc-sidebar-body,
.sm-workspace-shell.sm-doc-collapsed .sm-doc-head h2,
.sm-workspace-shell.sm-doc-collapsed .sm-doc-footer-zone{display:none}
.sm-workspace-shell.sm-doc-collapsed .sm-doc-top-zone{padding:10px 8px;border-bottom:0;align-items:center}
.sm-workspace-shell.sm-doc-collapsed .sm-doc-head{justify-content:center;width:100%}
.sm-doc-rail-nav{display:none;flex-direction:column;align-items:center;gap:8px;padding:4px 0 12px;width:100%}
.sm-workspace-shell.sm-doc-collapsed .sm-doc-rail-nav{display:flex}
.sm-doc-rail-btn{width:36px;height:36px;border-radius:10px;border:1px solid transparent;background:transparent;color:var(--muted,#4b6358);display:grid;place-items:center;cursor:pointer;transition:background .15s,color .15s,border-color .15s}
.sm-doc-rail-btn:hover,.sm-doc-rail-btn.active{background:var(--tint,#e6f4ed);color:var(--brand,#0f6248);border-color:var(--line,#c8ddd1)}
[data-theme="dark"] .sm-doc-rail-btn:hover,[data-theme="dark"] .sm-doc-rail-btn.active{background:rgba(156,226,189,.12);color:var(--brand,#9ce2bd);border-color:rgba(156,226,189,.24)}

.sm-doc-top-zone{flex:none;padding:12px 14px 10px;border-bottom:1px solid var(--line,#c8ddd1);display:flex;flex-direction:column;gap:9px;background:var(--paper,#ffffff)}
[data-theme="dark"] .sm-doc-top-zone{background:#16231e}
.sm-doc-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.sm-doc-head h2{margin:0;font-size:15px;font-weight:760;letter-spacing:-.015em;display:flex;align-items:center;gap:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ink,#152e24)}
.sm-doc-head h2 .sm-ico{color:var(--brand,#0f6248)}
.sm-doc-head-btns{display:inline-flex;align-items:center;gap:5px;flex-shrink:0}
.sm-doc-collapse-btn,.sm-doc-mobile-close{border:1px solid var(--line,#c8ddd1);background:var(--surface-alt,#f6faf7);color:var(--ink,#152e24);border-radius:9px;width:32px;height:32px;cursor:pointer;display:grid;place-items:center;flex-shrink:0;transition:background .14s,border-color .14s,color .14s}
.sm-doc-collapse-btn:hover,.sm-doc-mobile-close:hover{background:var(--tint,#e6f4ed);border-color:var(--brand,#0f6248);color:var(--brand,#0f6248)}
[data-theme="dark"] .sm-doc-collapse-btn,[data-theme="dark"] .sm-doc-mobile-close{background:#1e3029;border-color:var(--line,#355044);color:var(--ink,#ebf6ef)}
.sm-doc-mobile-close{display:none}

.sm-doc-sidebar-body{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.sm-doc-controls-sub{flex:none;padding:10px 14px 8px;display:flex;flex-direction:column;gap:8px;border-bottom:1px solid rgba(15,98,72,.08)}
[data-theme="dark"] .sm-doc-controls-sub{border-bottom-color:rgba(255,255,255,.06)}

.sm-doc-search-wrap{position:relative;display:flex;align-items:center}
.sm-doc-search-ico{position:absolute;left:10px;color:var(--muted,#4b6358);display:inline-flex;pointer-events:none}
.sm-doc-search{width:100%;height:36px;border:1px solid var(--line,#c8ddd1);border-radius:10px;padding:0 30px 0 32px;font-size:13px;background:var(--surface-alt,#f6faf7);color:var(--ink,#152e24);box-sizing:border-box;transition:border-color .15s,background .15s,box-shadow .15s}
.sm-doc-search:focus{outline:none;border-color:var(--brand,#0f6248);background:var(--paper,#fff);box-shadow:0 0 0 3px rgba(15,98,72,.12)}
[data-theme="dark"] .sm-doc-search{background:#111c18;border-color:var(--line,#355044);color:var(--ink,#ebf6ef)}
[data-theme="dark"] .sm-doc-search:focus{background:#182822;border-color:var(--brand,#9ce2bd);box-shadow:0 0 0 3px rgba(156,226,189,.14)}
.sm-doc-search-clear{position:absolute;right:6px;border:0;background:transparent;color:var(--muted,#4b6358);width:22px;height:22px;border-radius:6px;display:grid;place-items:center;cursor:pointer;padding:0}
.sm-doc-search-clear:hover{background:rgba(0,0,0,.06);color:var(--ink)}

.sm-doc-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;padding:3px;border-radius:10px;background:var(--surface-alt,#f1f6f3);border:1px solid var(--line,#c8ddd1)}
[data-theme="dark"] .sm-doc-tabs{background:#111c18;border-color:var(--line,#355044)}
.sm-doc-tab{border:0;background:transparent;color:var(--muted,#4b6358);border-radius:7px;padding:6px 4px;font-size:12px;font-weight:700;cursor:pointer;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background .14s,color .14s,box-shadow .14s}
.sm-doc-tab:hover{color:var(--ink,#152e24)}
.sm-doc-tab.active{background:var(--brand,#0f6248);color:#fff;box-shadow:0 1px 3px rgba(15,46,34,.18)}
[data-theme="dark"] .sm-doc-tab.active{background:var(--brand,#9ce2bd);color:#0f241c}

.sm-doc-scroll-zone{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:10px 12px 14px;scrollbar-width:thin}

.sm-doc-local,.sm-doc-recent{border:1px solid var(--line,#c8ddd1);border-radius:11px;padding:7px 9px;margin-bottom:9px;background:linear-gradient(180deg,rgba(15,98,72,.04),transparent)}
[data-theme="dark"] .sm-doc-local,[data-theme="dark"] .sm-doc-recent{background:rgba(156,226,189,.04);border-color:var(--line,#355044)}
.sm-doc-recent-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;font-size:11.5px;font-weight:750;color:var(--muted,#4b6358);text-transform:uppercase;letter-spacing:.03em}
.sm-doc-recent-head span{display:inline-flex;align-items:center;gap:5px}
.sm-doc-recent-clear{border:0;background:transparent;color:var(--muted,#4b6358);font-size:11px;cursor:pointer;padding:2px 5px;border-radius:5px}
.sm-doc-recent-clear:hover{background:var(--tint,#e6f4ed);color:var(--brand,#0f6248)}

.sm-doc-cat{border:1px solid var(--line,#c8ddd1);border-radius:12px;padding:6px 9px;margin-bottom:8px;background:var(--surface-alt,#f9fcfa);transition:border-color .14s}
.sm-doc-cat[open]{background:var(--paper,#ffffff);box-shadow:0 2px 8px rgba(15,46,34,.04)}
[data-theme="dark"] .sm-doc-cat{background:#182721;border-color:var(--line,#355044)}
[data-theme="dark"] .sm-doc-cat[open]{background:#1b2c25}
.sm-doc-cat>summary{cursor:pointer;font-weight:730;font-size:13.2px;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 2px;user-select:none;border-bottom:0}
.sm-doc-cat>summary::-webkit-details-marker{display:none}
.sm-doc-cat-title{display:inline-flex;align-items:center;gap:7px;min-width:0;flex:1}
.sm-doc-cat-title span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-doc-cat-title .sm-ico{color:var(--brand,#0f6248)}
.sm-doc-cat-meta{display:inline-flex;align-items:center;gap:5px;flex-shrink:0}
.sm-doc-count-pill{font-size:11px;font-weight:700;padding:1px 6px;border-radius:999px;background:var(--tint,#e6f4ed);color:var(--brand,#0f6248)}
[data-theme="dark"] .sm-doc-count-pill{background:rgba(156,226,189,.14);color:var(--brand,#9ce2bd)}
.sm-doc-cat>summary::after{content:'▸';font-size:12px;opacity:.65;transition:transform .15s;flex-shrink:0}
.sm-doc-cat[open]>summary::after{content:'▾';opacity:1}

.sm-doc-sub{margin:5px 0 2px 5px;padding-left:9px;border-left:2px solid var(--line,#c8ddd1)}
.sm-doc-sub-details{margin:4px 0;padding:0;border-bottom:0}
.sm-doc-sub-details>summary{cursor:pointer;font-size:12.3px;font-weight:700;color:var(--muted,#4b6358);list-style:none;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 6px;border-radius:7px;user-select:none}
.sm-doc-sub-details>summary::-webkit-details-marker{display:none}
.sm-doc-sub-details>summary:hover{background:var(--tint,#e6f4ed);color:var(--brand,#0f6248)}
[data-theme="dark"] .sm-doc-sub-details>summary:hover{background:rgba(156,226,189,.1);color:var(--brand,#9ce2bd)}
.sm-doc-sub-details>summary::after{content:'▸';font-size:11px;opacity:.7;flex-shrink:0}
.sm-doc-sub-details[open]>summary::after{content:'▾';opacity:1}
.sm-doc-sub-list{padding-top:2px}

.sm-doc-file,.sm-doc-recent-item{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 7px;border-radius:9px;margin:2px 0;border:1px solid transparent;transition:background .12s,border-color .12s}
.sm-doc-file:hover,.sm-doc-recent-item:hover{background:var(--tint,#e6f4ed);border-color:var(--line,#c8ddd1)}
[data-theme="dark"] .sm-doc-file:hover,[data-theme="dark"] .sm-doc-recent-item:hover{background:rgba(156,226,189,.08);border-color:rgba(156,226,189,.2)}
.sm-doc-file-open,.sm-doc-recent-open{border:0;background:transparent;color:inherit;text-align:left;cursor:pointer;flex:1;min-width:0;font-size:12.8px;font-weight:600;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:2px 0;line-height:1.32}
.sm-doc-file-open span,.sm-doc-recent-open span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-doc-fmt-tag{font-size:10px;font-weight:750;padding:1px 5px;border-radius:4px;background:#fee2e2;color:#991b1b;flex-shrink:0;text-transform:uppercase}
[data-theme="dark"] .sm-doc-fmt-tag{background:#451a1a;color:#fca5a5}
.sm-doc-file-actions{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;opacity:.85;transition:opacity .12s}
.sm-doc-file:hover .sm-doc-file-actions,.sm-doc-recent-item:hover .sm-doc-file-actions{opacity:1}
.sm-doc-mini-btn{border:1px solid var(--line,#c8ddd1);background:var(--paper,#fff);color:var(--muted,#4b6358);border-radius:7px;min-width:27px;height:27px;padding:0 5px;font-size:12px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;white-space:nowrap;transition:background .12s,border-color .12s,color .12s}
[data-theme="dark"] .sm-doc-mini-btn{background:#15221d;border-color:var(--line,#355044);color:var(--muted,#9cb7a9)}
.sm-doc-mini-btn:hover{background:var(--tint,#e6f4ed);border-color:var(--brand,#0f6248);color:var(--brand,#0f6248)}
.sm-doc-mini-btn.fav-on{background:#fef3c7;border-color:#f59e0b;color:#b45309}
[data-theme="dark"] .sm-doc-mini-btn.fav-on{background:rgba(245,158,11,.18);border-color:rgba(245,158,11,.5);color:#fbbf24}
.sm-inline-a11y{display:inline;position:static;font-style:normal;font-size:.1px;line-height:0;opacity:.001;pointer-events:none;user-select:none}

.sm-doc-folder-row{border:1px solid var(--line,#c8ddd1);border-radius:11px;padding:7px 9px;margin-bottom:7px;background:var(--surface-alt,#f9fcfa)}
[data-theme="dark"] .sm-doc-folder-row{background:#182721}
.sm-doc-folder-row>summary{border-bottom:0;padding:2px 0}
.sm-doc-folder-row>summary::-webkit-details-marker{display:none}
.sm-doc-folder-head{display:flex;align-items:center;justify-content:space-between;gap:6px}

.sm-doc-footer-zone{flex:none;padding:9px 12px;border-top:1px solid var(--line,#c8ddd1);background:var(--surface-alt,#f6faf7)}
[data-theme="dark"] .sm-doc-footer-zone{background:#131f1a;border-top-color:var(--line,#355044)}
.sm-doc-quota{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;font-weight:650;color:var(--ink,#152e24)}
.sm-doc-quota-info{min-width:0;flex:1;display:flex;flex-direction:column;gap:4px}
.sm-doc-quota-info span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-doc-quota-bar{height:4px;border-radius:999px;background:rgba(15,98,72,.14);overflow:hidden}
[data-theme="dark"] .sm-doc-quota-bar{background:rgba(255,255,255,.1)}
.sm-doc-quota-fill{height:100%;border-radius:999px;background:var(--brand,#0f6248);transition:width .25s ease}
.sm-doc-pro-link{border:0;background:var(--brand,#0f6248);color:#fff;border-radius:8px;padding:5px 10px;font-size:11.5px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;transition:filter .14s,transform .12s}
.sm-doc-pro-link:hover{filter:brightness(1.06)}
.sm-doc-pro-link:active{transform:translateY(1px)}
[data-theme="dark"] .sm-doc-pro-link{background:var(--brand,#9ce2bd);color:#0f241c}

.sm-doc-main-folders{background:var(--paper,#fff);border:1px solid var(--line,#c8ddd1);border-radius:14px;padding:8px 13px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;box-shadow:var(--sm-shadow-xs,0 1px 2px rgba(15,46,34,.04))}
[data-theme="dark"] .sm-doc-main-folders{background:#1b2a24}
[data-in-switcher="1"] .sm-doc-main-folders{background:transparent !important;border:0 !important;border-radius:0 !important;box-shadow:none !important;padding:2px 0 !important}
.sm-doc-folder-chips{display:flex;flex-wrap:wrap;align-items:center;gap:7px;flex:1;min-width:0}
.sm-doc-chip{border:1px solid var(--line,#c8ddd1);background:var(--tint,#e6f4ed);color:var(--brand,#0f6248);border-radius:999px;padding:5px 12px;font-size:12.5px;font-weight:650;cursor:pointer;transition:border-color .14s,transform .12s}
.sm-doc-chip:hover{border-color:var(--brand,#0f6248)}
[data-theme="dark"] .sm-doc-chip{background:rgba(156,226,189,.12);color:var(--brand,#9ce2bd)}

.sm-doc-mobile-trigger{display:none;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:10px 14px;border-radius:13px;border:1px solid var(--line,#c8ddd1);background:var(--paper,#fff);color:var(--ink,#152e24);font-size:13.5px;font-weight:700;cursor:pointer;box-shadow:var(--sm-shadow-xs)}
[data-theme="dark"] .sm-doc-mobile-trigger{background:#1b2a24;color:var(--ink,#ebf6ef)}
.sm-doc-mobile-backdrop{display:none}

.sm-doc-empty{font-size:12.5px;color:var(--muted,#4b6358);padding:10px 6px;margin:0;line-height:1.45}
.sm-doc-dialog-backdrop{position:fixed;inset:0;z-index:11500;background:rgba(15,23,42,.55);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px}
.sm-doc-dialog{background:var(--paper,#fff);color:var(--ink,#0f172a);border-radius:16px;padding:20px;max-width:420px;width:100%;box-shadow:0 20px 48px rgba(0,0,0,.26);display:flex;flex-direction:column;gap:12px;border:1px solid var(--line,#c8ddd1)}
[data-theme="dark"] .sm-doc-dialog{background:#1b2a24;color:#f1f5f9;border-color:#355044}

@media(max-width:960px){
  .sm-doc-sidebar{position:fixed;inset:0 auto 0 0;width:min(88vw,350px) !important;height:100dvh;z-index:1200;transform:translateX(-104%);visibility:hidden;pointer-events:none;transition:transform .24s cubic-bezier(.2,.8,.2,1),visibility 0s linear .24s;box-shadow:0 20px 50px rgba(0,0,0,.32)}
  .sm-workspace-shell.sm-doc-mobile-open .sm-doc-sidebar{transform:translateX(0);visibility:visible;pointer-events:auto;transition:transform .24s cubic-bezier(.2,.8,.2,1),visibility 0s}
  .sm-workspace-shell.sm-doc-collapsed .sm-doc-sidebar{width:min(88vw,350px) !important}
  .sm-workspace-shell.sm-doc-collapsed .sm-doc-sidebar-body,
  .sm-workspace-shell.sm-doc-collapsed .sm-doc-head h2,
  .sm-workspace-shell.sm-doc-collapsed .sm-doc-footer-zone{display:flex}
  .sm-workspace-shell.sm-doc-collapsed .sm-doc-rail-nav{display:none}
  .sm-doc-collapse-btn{display:none}
  .sm-doc-mobile-close{display:grid}
  .sm-doc-mobile-trigger{display:flex}
  .sm-workspace-shell.sm-doc-mobile-open .sm-doc-mobile-backdrop{display:block;position:fixed;inset:0;z-index:1190;background:rgba(9,18,14,.52);backdrop-filter:blur(2px)}
  .sm-doc-file{padding:8px 8px}
  .sm-doc-mini-btn{min-width:34px;height:34px}
}

@media screen and (max-width:820px){
  html.sm-native-android .sm-doc-mobile-trigger,html.sm-native-android .sm-doc-file{min-height:48px}
  html.sm-native-android .sm-doc-chip{min-height:44px;display:inline-flex;align-items:center}
  html.sm-native-android .sm-doc-mini-btn{min-width:44px;height:44px}
  html.sm-native-android .sm-doc-dialog-backdrop{align-items:flex-end;padding:0}
  html.sm-native-android .sm-doc-dialog{width:100%;max-width:none;max-height:90dvh;overflow:auto;border-radius:22px 22px 0 0;padding:22px 18px calc(18px + env(safe-area-inset-bottom,0px))}
  html.sm-native-android .sm-doc-dialog :is(button,input,select,textarea){min-height:48px;font-size:16px}
}

`;

function ensureSidebarStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('sm-doc-sidebar-styles')) return;
  const s = document.createElement('style');
  s.id = 'sm-doc-sidebar-styles';
  s.textContent = SIDEBAR_CSS;
  (document.head || document.documentElement).appendChild(s);
}

function readLocalUiJson(key, fallback) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalUiJson(key, val) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(val));
  } catch {}
}

function decodeBase64Bytes(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function getTexts(lang = 'tg') {
  if (lang === 'ru') {
    return {
      docsTitle: 'Документы',
      tabCategories: 'Документы',
      tabBooks: 'Мои книги',
      tabFavorites: 'Избранное',
      tabFolders: 'Папки',
      recentTitle: 'Недавние',
      clearRecent: 'Очистить',
      searchPlaceholder: 'Поиск документа…',
      createFolder: '+ Создать папку',
      folderTitle: 'Новая папка',
      folderPrompt: 'Введите название новой папки:',
      folderPlaceholder: 'Например: Планы уроков',
      renameTitle: 'Переименовать папку',
      renamePrompt: 'Новое название папки:',
      deleteFolderTitle: 'Удаление папки',
      deleteFolderConfirm: 'Удалить эту папку и все её файлы?',
      signInTitle: 'Требуется вход в систему',
      signInHint: 'Войдите в аккаунт системы, чтобы открывать документы, избранное и личные папки.',
      emptyCats: 'Для этой должности пока нет шаблонов документов.',
      emptyFavs: 'Пока нет избранных документов. Нажмите звёздочку рядом с файлом.',
      emptyFolders: 'У вас пока нет папок. Создайте первую папку.',
      emptyFolderFiles: 'Папка пуста. Скопируйте сюда документ из категории.',
      quotaLabel: (fU, fL, dU, dL) => `Папки: ${fU}/${fL} · Файлы: ${dU}/${dL}`,
      proBtn: '+10 TJS Pro',
      mainFoldersTitle: 'Мои папки и документы',
      mobileOpenDocs: 'Открыть библиотеку документов',
      copyModalTitle: 'Сохранить копию в папку',
      copyCreateNew: '+ Новая папка и сохранить туда',
      cancel: 'Отмена',
      save: 'Сохранить',
      confirmDelete: 'Удалить',
      folderLimitTitle: 'Расширение места в системе',
      folderLimitMsg: 'Достигнут лимит (20 папок или 50 сохранённых документов). Подключить Pro-пакет +10 TJS/мес (+20 папок и +50 документов)?',
      openUpgrade: 'Подключить +10 TJS/мес',
      errorTitle: 'Ошибка',
      expandDocs: 'Раскрыть документы',
      collapseDocs: 'Свернуть документы',
      closeDrawer: 'Закрыть панель',
    };
  }
  return {
    docsTitle: 'Ҳуҷҷатҳо',
    tabCategories: 'Ҳуҷҷатҳо',
    tabBooks: 'Китобҳои ман',
    tabFavorites: 'Интихобшуда',
    tabFolders: 'Папкаҳо',
    recentTitle: 'Охирин ҳуҷҷатҳо',
    clearRecent: 'Тоза',
    searchPlaceholder: 'Ҷустуҷӯи ҳуҷҷат…',
    createFolder: '+ Сохтани папка',
    folderTitle: 'Папкаи нав',
    folderPrompt: 'Номи папкаи навро нависед:',
    folderPlaceholder: 'Масалан: Нақшаҳои дарсӣ',
    renameTitle: 'Тағйири номи папка',
    renamePrompt: 'Номи нави папка:',
    deleteFolderTitle: 'Нест кардани папка',
    deleteFolderConfirm: 'Ин папка ва ҳамаи файлҳои даруни онро нест мекунед?',
    signInTitle: 'Вуруд ба система зарур аст',
    signInHint: 'Барои дастрасӣ ба китобхонаи ҳуҷҷатҳо, интихобшудаҳо ва папкаҳои система ба ҳисоби худ ворид шавед.',
    emptyCats: 'Барои ин вазифа ҳоло қолаби ҳуҷҷат илова нашудааст.',
    emptyFavs: 'Ҳоло ҳуҷҷати интихобшуда нест. Ситорачаро дар назди файл пахш кунед.',
    emptyFolders: 'Шумо ҳоло папка надоред. Папкаи аввалинро созед.',
    emptyFolderFiles: 'Ин папка холӣ аст. Ҳуҷҷатро аз категория ба ин ҷо нусхабардорӣ кунед.',
    quotaLabel: (fU, fL, dU, dL) => `Папка: ${fU}/${fL} · Лоиҳа: ${dU}/${dL}`,
    proBtn: '+10 смн Pro',
    mainFoldersTitle: 'Папкаҳои ман ва ҳуҷҷатҳо',
    mobileOpenDocs: 'Кушодани китобхонаи ҳуҷҷатҳо',
    copyModalTitle: 'Нусхабардорӣ ба папка',
    copyCreateNew: '+ Папкаи нав созед ва гузоред',
    cancel: 'Бекор кардан',
    save: 'Захира',
    confirmDelete: 'Нест кардан',
    folderLimitTitle: 'Васеъ кардани ҷой дар система',
    folderLimitMsg: 'Лимит пур шуд (20 папка ё 50 ҳуҷҷати захирашуда). Барои +20 папка ва +50 ҳуҷҷат бастаи Pro (+10 сомонӣ/моҳ)-ро фаъол мекунед?',
    openUpgrade: 'Фаъол кардани +10 сомонӣ',
    errorTitle: 'Хато',
    expandDocs: 'Кушодани ҳуҷҷатҳо',
    collapseDocs: 'Пӯшидани паҳлӯпанел',
    closeDrawer: 'Пӯшидани паҳлӯпанел',
  };
}

export function setupDocumentSidebar({
  shellHost,
  layoutHost,
  sidebarHost,
  homeFolderBarHost,
  cabinetId,
  getSchool,
  persistentStore,
}) {
  ensureSidebarStyles();

  const savedTabs = readLocalUiJson(SIDEBAR_TAB_KEY, {});
  const savedPins = readLocalUiJson(SIDEBAR_PIN_KEY, {});
  const savedOpenCats = readLocalUiJson(OPEN_CATS_KEY, {});

  // Retire the standalone "On this computer" pane. Its old records remain in storage and the
  // background sync worker may still deliver queued records; nothing is cleared here.
  let activeTab = ['categories', 'favorites', 'folders', 'books'].includes(savedTabs?.[cabinetId]) ? savedTabs[cabinetId] : 'categories';
  // Stable host: sidebar refreshes must not recreate the data-bound book shelf.
  const booksHost = document.createElement('div');
  booksHost.id = 'smDocBooksHost';
  let searchQuery = '';
  let userPinnedState = typeof savedPins?.[cabinetId] === 'boolean' ? savedPins[cabinetId] : null; // null = auto, true = collapsed, false = expanded
  let collapsed = userPinnedState === true;
  let mobileOpen = false;
  let activeFolderId = '';
  let library = null;
  let loading = false;
  let loadError = '';
  // Documents and folders that live on this computer. They work with no network at all, and
  // they are kept apart from the cloud library: an offline save cannot overwrite a cloud
  // document, and a cloud document is never deleted because a cabinet opened offline.
  let localDocs = null;
  let localError = '';
  let activeLocalFolder = '';
  function localScope() {
    if (viewerContext?.personal === true && /^[0-9a-f-]{36}$/i.test(viewerContext.userId || '') &&
        /^[0-9a-f-]{36}$/i.test(viewerContext.organizationId || '') && viewerContext.cabinetId === cabinetId) {
      return { userId: viewerContext.userId, organizationId: viewerContext.organizationId, cabinetId };
    }
    const profile = (() => { try { return JSON.parse(persistentStore?.getItem?.('smartmaktab.profile.v1') || 'null'); } catch { return null; } })();
    const session = (() => { try { return JSON.parse(persistentStore?.getItem?.('smartmaktab.cloud.session.v1') || 'null'); } catch { return null; } })();
    const userId = profile?.userId || session?.user?.id || '';
    const organizationId = resolveCloudOrgId() || profile?.organizationId || '';
    if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^[0-9a-f-]{36}$/i.test(organizationId) || !cabinetId) return null;
    return { userId, organizationId, cabinetId };
  }
  function getLocalDocs() {
    if (localDocs) return localDocs;
    const scope = localScope();
    if (!scope) return null;
    try {
      // The same persistent store as the rest of the cabinet: localStorage plus the SQLite
      // mirror where the shell provides one.
      localDocs = createLocalDocs({ storage: {
        getItem: key => persistentStore?.getItem?.(key) ?? null,
        setItem: (key, value) => persistentStore?.setItem?.(key, value),
        removeItem: key => persistentStore?.removeItem?.(key),
      }, scope });
    } catch (err) {
      localError = err?.message || 'local_store_unavailable';
      localDocs = null;
    }
    return localDocs;
  }
  // Sending to the account. The client is created once the scope and a session are known; it
  // is null when there is nothing to send with, and the interface then says so instead of
  // pretending the documents are on their way.
  let localSync = null;
  let automaticSyncInFlight = false;
  function getLocalSync() {
    const docs = getLocalDocs();
    if (!docs) return null;
    const { client, hasSession } = getCloudSessionAndClient();
    if (!hasSession) return null;
    if (localSync && localSync.client === client) return localSync.sync;
    const sync = createLocalDocsSync({
      docs,
      storage: {
        getItem: key => persistentStore?.getItem?.(key) ?? null,
        setItem: (key, value) => persistentStore?.setItem?.(key, value),
        removeItem: key => persistentStore?.removeItem?.(key),
      },
      scope: docs.scope,
      rpc: (fnName, params) => client.rpc(fnName, params),
    });
    localSync = { client, sync };
    return sync;
  }

  const openCategoryState = new Map(Object.entries(savedOpenCats?.[cabinetId] || {}));
  const openSubcategoryState = new Map();

  const effectiveShell = shellHost || sidebarHost?.parentElement || layoutHost;
  const getLang = () => (document.documentElement.lang === 'ru' ? 'ru' : 'tg');

  // Mobile backdrop inside shell
  let mobileBackdrop = effectiveShell?.querySelector('.sm-doc-mobile-backdrop');
  if (effectiveShell && !mobileBackdrop) {
    mobileBackdrop = document.createElement('div');
    mobileBackdrop.className = 'sm-doc-mobile-backdrop no-print';
    mobileBackdrop.addEventListener('click', () => {
      mobileOpen = false;
      syncShellClasses();
    });
    effectiveShell.appendChild(mobileBackdrop);
  }

  function syncShellClasses() {
    effectiveShell?.classList.toggle('sm-doc-collapsed', collapsed);
    effectiveShell?.classList.toggle('sm-doc-mobile-open', mobileOpen);
    layoutHost?.classList.toggle('sm-doc-collapsed', collapsed);
    document.dispatchEvent(new CustomEvent('sm:doc-sidebar-state', {
      detail: { collapsed, mobileOpen, activeTab },
    }));
  }

  function saveTabPref(tab) {
    const map = readLocalUiJson(SIDEBAR_TAB_KEY, {});
    map[cabinetId] = tab;
    writeLocalUiJson(SIDEBAR_TAB_KEY, map);
  }

  function savePinPref(isCollapsed) {
    userPinnedState = isCollapsed;
    const map = readLocalUiJson(SIDEBAR_PIN_KEY, {});
    map[cabinetId] = isCollapsed;
    writeLocalUiJson(SIDEBAR_PIN_KEY, map);
  }

  function saveOpenCatPref(catId, isOpen) {
    openCategoryState.set(catId, isOpen);
    const map = readLocalUiJson(OPEN_CATS_KEY, {});
    map[cabinetId] = Object.fromEntries(openCategoryState.entries());
    writeLocalUiJson(OPEN_CATS_KEY, map);
  }

  function getRecentDocIds() {
    const map = readLocalUiJson(RECENT_DOCS_KEY, {});
    return Array.isArray(map?.[cabinetId]) ? map[cabinetId] : [];
  }

  function recordRecentDoc(templateId) {
    if (!templateId) return;
    const map = readLocalUiJson(RECENT_DOCS_KEY, {});
    const prev = Array.isArray(map?.[cabinetId]) ? map[cabinetId] : [];
    map[cabinetId] = [templateId, ...prev.filter(id => id !== templateId)].slice(0, 5);
    writeLocalUiJson(RECENT_DOCS_KEY, map);
  }

  function clearRecentDocs() {
    const map = readLocalUiJson(RECENT_DOCS_KEY, {});
    delete map[cabinetId];
    writeLocalUiJson(RECENT_DOCS_KEY, map);
  }

  function getCloudSessionAndClient() {
    const cfg = getCloudConfig(persistentStore);
    if (!cfg?.url || !cfg?.publishableKey) return { client: null, hasSession: false };
    const client = createCloudClient({
      config: cfg,
      storage: persistentStore,
      storageKey: 'smartmaktab.cloud.session.v1',
    });
    const hasSession = Boolean(client.session?.access_token);
    return { client, hasSession };
  }

  function resolveCloudOrgId() {
    const s = typeof getSchool === 'function' ? getSchool() : null;
    const candidate = s?.id || persistentStore?.getItem?.('smartmaktab.cloud.last_org.v1') || '';
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)
      ? candidate
      : null;
  }

  async function promptStoragePackUpgrade(t) {
    const ok = await smConfirm({
      title: t.folderLimitTitle,
      message: t.folderLimitMsg,
      confirmLabel: t.openUpgrade,
      cancelLabel: t.cancel,
    });
    if (ok) {
      mobileOpen = false;
      syncShellClasses();
      document.dispatchEvent(new CustomEvent('sm:open-payment-wizard', {
        detail: { preselectStoragePack: 1 },
      }));
    }
  }

  function resolveTeacherSubjectCodes() {
    if (cabinetId !== 'school-teacher') return null;
    const s = typeof getSchool === 'function' ? getSchool() : null;
    const schoolId = s?.id || persistentStore?.getItem?.('smartmaktab.cloud.last_org.v1') || '';
    const out = new Set();
    const collectFromTeaching = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const row of arr) {
        const sub = typeof row === 'string' ? row : row?.subject;
        if (sub && typeof sub === 'string') out.add(sub.trim());
      }
    };
    const readJson = (key) => {
      if (!key) return null;
      for (const store of [
        typeof sessionStorage !== 'undefined' ? sessionStorage : null,
        persistentStore || null,
        typeof localStorage !== 'undefined' ? localStorage : null,
      ]) {
        try {
          const raw = store?.getItem?.(key);
          if (raw) return JSON.parse(raw);
        } catch {}
      }
      return null;
    };

    if (schoolId) {
      const tProf = readJson(`smartmaktab.demo.teacher.v1.${schoolId}`);
      collectFromTeaching(tProf?.teaching);
    }
    if (!out.size) {
      const uProf = readJson('smartmaktab.profile.v1');
      collectFromTeaching(uProf?.teacherSubjects);
      collectFromTeaching(uProf?.teacherTeaching);
      const tPos = uProf?.positions?.['school-teacher'];
      collectFromTeaching(tPos?.teacherSubjects);
      collectFromTeaching(tPos?.teacherTeaching);
    }
    if (!out.size) {
      const ctx = readJson('smartmaktab.cloud.context.v1');
      const pd = ctx?.profile?.profile_details;
      collectFromTeaching(pd?.teacherSubjects);
      collectFromTeaching(pd?.teacherTeaching);
      const memPos = Array.isArray(ctx?.memberships) ? ctx.memberships[0]?.position_profiles?.['school-teacher'] : null;
      collectFromTeaching(memPos?.teacherSubjects);
      collectFromTeaching(memPos?.teacherTeaching);
    }
    return [...out].filter(Boolean);
  }

  async function refreshLibrary() {
    const { client, hasSession } = getCloudSessionAndClient();
    if (!client || !hasSession) {
      library = null;
      loadError = '';
      render();
      return;
    }
    loading = true;
    loadError = '';
    render();
    try {
      const orgId = resolveCloudOrgId();
      const subjectCodes = resolveTeacherSubjectCodes();
      const res = await client.getPositionDocumentLibrary(cabinetId, orgId, subjectCodes);
      const nextLib = res && typeof res === 'object'
        ? res
        : { categories: [], subcategories: [], templates: [], folders: [], items: [], quota: {} };
      if (cabinetId === 'school-teacher') {
        const subjectSet = new Set(subjectCodes || []);
        nextLib.templates = (Array.isArray(nextLib.templates) ? nextLib.templates : []).filter((tpl) => {
          const targets = Array.isArray(tpl?.target_subjects) ? tpl.target_subjects.filter(Boolean) : [];
          if (!targets.length) return true;
          return targets.some((code) => subjectSet.has(code));
        });
      }
      library = nextLib;
    } catch (err) {
      loadError = err?.message || 'load_failed';
    } finally {
      loading = false;
      render();
    }
  }

  async function handleCreateFolder() {
    const lang = getLang();
    const t = getTexts(lang);
    const { client, hasSession } = getCloudSessionAndClient();
    if (!client || !hasSession) {
      await smAlert({ title: t.signInTitle, message: t.signInHint });
      return null;
    }
    const name = await smPrompt({
      title: t.folderTitle,
      label: t.folderPrompt,
      placeholder: t.folderPlaceholder,
      confirmLabel: t.save,
      cancelLabel: t.cancel,
      maxLength: 80,
    });
    if (!name || !name.trim()) return null;
    try {
      const res = await client.createUserDocumentFolder(name.trim());
      if (res?.folder && library) {
        library.folders = [...(library.folders || []), res.folder];
        if (res.quota) library.quota = res.quota;
        activeTab = 'folders';
        saveTabPref(activeTab);
        activeFolderId = res.folder.id;
        collapsed = false;
        render();
        return res.folder;
      }
      await refreshLibrary();
    } catch (err) {
      if (String(err?.message || '').includes('folder_quota_exceeded')) {
        await promptStoragePackUpgrade(t);
      } else {
        await smAlert({ title: t.errorTitle, message: err?.message || 'Error' });
      }
    }
    return null;
  }

  async function openCopyToFolderModal(template) {
    const lang = getLang();
    const t = getTexts(lang);
    const { client, hasSession } = getCloudSessionAndClient();
    if (!client || !hasSession) {
      await smAlert({ title: t.signInTitle, message: t.signInHint });
      return;
    }
    const folders = library?.folders || [];
    const backdrop = document.createElement('div');
    backdrop.className = 'sm-doc-dialog-backdrop';
    const dlg = document.createElement('div');
    dlg.className = 'sm-doc-dialog';
    const titleStr = lang === 'ru' && template.title_ru ? template.title_ru : template.title_tg;
    dlg.innerHTML = `
      <h3 style="margin:0;font-size:16px">${escapeHtml(t.copyModalTitle)}</h3>
      <p style="margin:0;font-size:13px;opacity:.78">${escapeHtml(titleStr)}</p>
      <div style="display:flex;flex-direction:column;gap:6px;max-height:220px;overflow:auto" data-folder-list></div>
      <button type="button" class="button alt" data-new-folder>${escapeHtml(t.copyCreateNew)}</button>
      <div style="display:flex;justify-content:flex-end;gap:8px">
        <button type="button" class="button alt" data-cancel>${escapeHtml(t.cancel)}</button>
      </div>
    `;
    const listBox = dlg.querySelector('[data-folder-list]');
    for (const f of folders) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'button alt';
      b.style.justifyContent = 'flex-start';
      b.innerHTML = `${smIcon('folder', 15)}<span>${escapeHtml(f.name)}</span>`;
      b.addEventListener('click', async () => {
        try {
          await client.copyTemplateToUserFolder(template.id, f.id, '');
          backdrop.remove();
          activeTab = 'folders';
          saveTabPref(activeTab);
          activeFolderId = f.id;
          await refreshLibrary();
        } catch (err) {
          await smAlert({ title: t.errorTitle, message: err?.message || 'Copy failed' });
        }
      });
      listBox.appendChild(b);
    }
    dlg.querySelector('[data-new-folder]')?.addEventListener('click', async () => {
      const created = await handleCreateFolder();
      if (created?.id) {
        await client.copyTemplateToUserFolder(template.id, created.id, '');
        backdrop.remove();
        await refreshLibrary();
      }
    });
    dlg.querySelector('[data-cancel]')?.addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
    backdrop.appendChild(dlg);
    document.body.appendChild(backdrop);
  }

  async function openDocumentTemplate(template, existingItem = null) {
    const lang = getLang();
    const t = getTexts(lang);
    const { client } = getCloudSessionAndClient();
    const orgId = resolveCloudOrgId();
    const title = existingItem?.custom_title
      || (lang === 'ru' && template.title_ru ? template.title_ru : template.title_tg)
      || 'SmartMaktab';

    mobileOpen = false;
    recordRecentDoc(template.id);
    render();

    if (template.doc_format === 'pdf' || (!template.storage_path && !template.content_json?.html && template.pdf_storage_path)) {
      await openPdfDocumentModal({
        title,
        strictNativeOnly: Boolean(template.strict_native_only),
        loadPdfBytes: async () => {
          if (!client) throw new Error(t.signInHint);
          const res = await client.docStorage({
            action: 'load_template_pdf',
            template_id: template.id,
            pdf_storage_path: template.pdf_storage_path || '',
          });
          if (!res?.pdf_b64) throw new Error(res?.error || 'PDF not found');
          return decodeBase64Bytes(res.pdf_b64);
        },
        onPrint: client ? async ({ platform, title: pTitle }) => {
          await client.logDocumentPrint({
            p_template_id: template.id,
            p_org_id: orgId,
            p_folder_item_id: existingItem?.id || null,
            p_title: pTitle,
            p_platform: platform,
          });
        } : null,
      });
      return;
    }

    let initialHtml = '';
    let pageOrientation = template.page_orientation || 'portrait';
    let pageMarginsMm = template.page_margins_mm || DEFAULT_PAGE_MARGINS_MM;

    async function loadFreshTemplateHtml() {
      let rawHtml = template.content_json?.html || '';
      if (!rawHtml && template.storage_path && client) {
        try {
          const blob = await client.docStorage({
            action: 'load_template_blob',
            template_id: template.id,
            storage_path: template.storage_path,
          });
          if (blob?.gzip_b64) {
            const parsed = decompressDocPayload(blob.gzip_b64);
            rawHtml = parsed.html;
          }
        } catch {
          rawHtml = '';
        }
      }
      return renderTemplateWithAutofill(rawHtml || '<p><br></p>', library?.autofill || {}, {
        lang,
        editMode: template.edit_mode || 'full',
      });
    }

    if (existingItem?.has_draft) {
      let loadedDraft = null;
      if (existingItem.draft_storage_path && client) {
        try {
          const blob = await client.docStorage({
            action: 'load_draft',
            storage_path: existingItem.draft_storage_path,
          });
          if (blob?.gzip_b64) loadedDraft = decompressDocPayload(blob.gzip_b64);
        } catch {
          loadedDraft = null;
        }
      }
      if (!loadedDraft && existingItem.draft_gzip_b64) {
        try {
          loadedDraft = decompressDocPayload(existingItem.draft_gzip_b64);
        } catch {
          loadedDraft = null;
        }
      }
      if (loadedDraft) {
        initialHtml = loadedDraft.html;
        pageOrientation = loadedDraft.pageOrientation || pageOrientation;
        pageMarginsMm = loadedDraft.pageMarginsMm || pageMarginsMm;
      }
    }
    if (!initialHtml) {
      initialHtml = await loadFreshTemplateHtml();
    }

    openDocumentEditorModal({
      title,
      orgId,
      cabinetId,
      initialHtml,
      pageOrientation,
      pageMarginsMm,
      editMode: template.edit_mode || 'full',
      strictNativeOnly: Boolean(template.strict_native_only),
      hasDraft: Boolean(existingItem?.has_draft),
      quota: library?.quota || null,
      onSave: client ? async ({ gzipB64, compressedBytes }) => {
        const folderId = existingItem?.folder_id || null;
        let saved = null;
        try {
          const fnRes = await client.docStorage({
            action: 'save_draft',
            template_id: template.id,
            folder_id: folderId,
            custom_title: existingItem?.custom_title || '',
            gzip_b64: gzipB64,
            size_bytes: compressedBytes,
          });
          if (fnRes?.ok || fnRes?.storage_path) saved = fnRes;
        } catch (err) {
          if (String(err?.message || '').includes('draft_quota_exceeded')) {
            await promptStoragePackUpgrade(t);
            throw err;
          }
          saved = await client.saveUserDocumentDraft({
            p_template_id: template.id,
            p_folder_id: folderId,
            p_custom_title: existingItem?.custom_title || '',
            p_draft_storage_path: '',
            p_draft_gzip_b64: gzipB64,
            p_size_bytes: compressedBytes,
          });
        }
        await refreshLibrary();
        return saved ? { ...saved, quota: saved.quota || library?.quota } : { quota: library?.quota };
      } : null,
      onReset: (client && existingItem?.id) ? async () => {
        try {
          await client.docStorage({
            action: 'delete_draft',
            item_id: existingItem.id,
            storage_path: existingItem.draft_storage_path || '',
          });
        } catch {
          await client.resetUserDocumentDraft(existingItem.id);
        }
        await refreshLibrary();
        return loadFreshTemplateHtml();
      } : null,
      onPrint: client ? async ({ platform, title: pTitle }) => {
        await client.logDocumentPrint({
          p_template_id: template.id,
          p_org_id: orgId,
          p_folder_item_id: existingItem?.id || null,
          p_title: pTitle,
          p_platform: platform,
        });
      } : null,
    });
  }

  function renderFileRow(tpl, item = null, insideFolder = false, isRecent = false) {
    const lang = getLang();
    const title = item?.custom_title || (lang === 'ru' && tpl.title_ru ? tpl.title_ru : tpl.title_tg);
    const allItems = library?.items || [];
    const rootItem = item && !item.folder_id
      ? item
      : allItems.find((x) => x.template_id === tpl.id && !x.folder_id) || null;
    const isFav = Boolean(rootItem?.is_favorite);
    const hasDraft = Boolean((item || rootItem)?.has_draft);
    const isPdf = tpl.doc_format === 'pdf';

    const row = document.createElement('div');
    row.className = isRecent ? 'sm-doc-recent-item' : 'sm-doc-file';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = isRecent ? 'sm-doc-recent-open' : 'sm-doc-file-open';
    const iconName = isRecent ? 'fileText' : (tpl.strict_native_only ? 'shieldCheck' : (isPdf ? 'filePdf' : (hasDraft ? 'edit' : 'fileText')));
    openBtn.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px;min-width:0;">${smIcon(iconName, 14)}<span>${escapeHtml(title)}</span></span>${isPdf ? '<span class="sm-doc-fmt-tag">PDF</span>' : ''}`;
    openBtn.title = title;
    openBtn.addEventListener('click', () => openDocumentTemplate(tpl, item || rootItem));
    row.appendChild(openBtn);

    const actions = document.createElement('div');
    actions.className = 'sm-doc-file-actions';

    if (!insideFolder) {
      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      favBtn.className = `sm-doc-mini-btn${isFav ? ' fav-on' : ''}`;
      favBtn.innerHTML = `${smIcon(isFav ? 'starFilled' : 'star', 13)}<i class="sm-inline-a11y">${isFav ? '★' : '☆'}</i>`;
      favBtn.title = isFav ? 'Интихобшуда' : 'Ба интихобшудаҳо';
      favBtn.addEventListener('click', async () => {
        const { client } = getCloudSessionAndClient();
        if (!client) return;
        await client.toggleUserDocumentFavorite(tpl.id, !isFav);
        await refreshLibrary();
      });
      actions.appendChild(favBtn);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'sm-doc-mini-btn';
      copyBtn.innerHTML = `${smIcon('folderPlus', 13)}<i class="sm-inline-a11y">📁+</i>`;
      copyBtn.title = '+';
      copyBtn.addEventListener('click', () => openCopyToFolderModal(tpl));
      actions.appendChild(copyBtn);
    } else if (item?.id) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'sm-doc-mini-btn';
      delBtn.innerHTML = smIcon('x', 13);
      delBtn.setAttribute('aria-label', 'Нест кардан');
      delBtn.addEventListener('click', async () => {
        const { client } = getCloudSessionAndClient();
        if (!client) return;
        await client.removeUserDocumentItem(item.id);
        await refreshLibrary();
      });
      actions.appendChild(delBtn);
    }
    row.appendChild(actions);
    return row;
  }

  function renderMainFolderBar(t) {
    if (!homeFolderBarHost) return;
    homeFolderBarHost.replaceChildren();

    const inSwitcher = homeFolderBarHost.dataset.inSwitcher === '1' || !!homeFolderBarHost.closest('#smHomeDualGrid');
    const { hasSession } = getCloudSessionAndClient();
    if (!hasSession && !inSwitcher) {
      // No cloud session, but the local folder bar is still useful: it is what a person uses
      // to work offline. With neither, the bar stays hidden.
      if (!getLocalDocs()) {
        homeFolderBarHost.hidden = true;
        return;
      }
    }
    // The local folder bar is only shown where the cloud bar is shown. Hidden inside the
    // home split grid the cloud bar keeps being hidden, so the cabinet layout is unchanged.
    if (!inSwitcher) {
      homeFolderBarHost.hidden = false;
    }

    const bar = document.createElement('section');
    bar.className = 'sm-doc-main-folders no-print';
    bar.id = 'smMainFoldersBar';

    const topRow = document.createElement('div');
    topRow.className = 'sm-doc-main-folders-top';

    const left = document.createElement('div');
    left.className = 'sm-doc-folder-chips';
    if (!inSwitcher) {
      const titleEl = document.createElement('strong');
      titleEl.style.cssText = 'font-size:13.5px;display:inline-flex;align-items:center;gap:6px;';
      titleEl.innerHTML = `${smIcon('folder', 15)}<span>${escapeHtml(t.mainFoldersTitle)}</span>`;
      left.appendChild(titleEl);
    }

    if (hasSession && library?.folders?.length) {
      for (const f of library.folders.slice(0, 8)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'sm-doc-chip';
        chip.style.cssText = 'display:inline-flex;align-items:center;gap:5px;';
        chip.innerHTML = `${smIcon('folder', 13)}<span>${escapeHtml(f.name)}</span>`;
        chip.addEventListener('click', () => {
          collapsed = false;
          mobileOpen = window.innerWidth <= 960;
          activeTab = 'folders';
          saveTabPref(activeTab);
          activeFolderId = f.id;
          render();
        });
        left.appendChild(chip);
      }
    }

    if (hasSession) {
      const createBtn = document.createElement('button');
      createBtn.type = 'button';
      createBtn.className = 'button alt sm-compact-btn';
      createBtn.id = 'smMainCreateFolderBtn';
      createBtn.textContent = t.createFolder;
      createBtn.addEventListener('click', () => { void handleCreateFolder(); });
      topRow.append(left, createBtn);
    } else {
      topRow.append(left);
    }
    bar.append(topRow);

    if (inSwitcher) {
      const detailBox = document.createElement('div');
      detailBox.className = 'sm-right-folders-body';
      if (!hasSession) {
        const hint = document.createElement('p');
        hint.className = 'sm-doc-empty';
        hint.textContent = t.signInHint;
        detailBox.append(hint);
      } else {
        const foldersList = library?.folders || [];
        const itemsList = library?.items || [];
        const tplMap = new Map((library?.templates || []).map(x => [x.id, x]));
        if (!foldersList.length) {
          const ep = document.createElement('p');
          ep.className = 'sm-doc-empty';
          ep.textContent = t.emptyFolders;
          detailBox.append(ep);
        } else {
          for (const f of foldersList) {
            const fBox = document.createElement('details');
            fBox.className = 'sm-doc-folder-row';
            fBox.open = f.id === activeFolderId || foldersList.length === 1;
            const sum = document.createElement('summary');
            sum.style.cssText = 'list-style:none;cursor:pointer;font-weight:700;font-size:13px;display:flex;align-items:center;gap:6px;';
            sum.innerHTML = `${smIcon('folder', 14)}<span>${escapeHtml(f.name)}</span>`;
            fBox.appendChild(sum);
            const fItems = itemsList.filter(i => i.folder_id === f.id);
            let cnt = 0;
            for (const it of fItems) {
              const tpl = tplMap.get(it.template_id);
              if (tpl) {
                fBox.appendChild(renderFileRow(tpl, it, true));
                cnt += 1;
              }
            }
            if (!cnt) {
              const ep = document.createElement('p');
              ep.className = 'sm-doc-empty';
              ep.textContent = t.emptyFolderFiles;
              fBox.appendChild(ep);
            }
            detailBox.append(fBox);
          }
        }
      }
      bar.append(detailBox);
    }

    homeFolderBarHost.appendChild(bar);
  }

  function render() {
    if (!sidebarHost) return;
    const lang = getLang();
    const t = getTexts(lang);
    syncShellClasses();
    renderMainFolderBar(t);

    booksHost.hidden = activeTab !== 'books';
    sidebarHost.replaceChildren(booksHost);

    const topZone = document.createElement('div');
    topZone.className = 'sm-doc-top-zone';
    const head = document.createElement('div');
    head.className = 'sm-doc-head';
    const h2 = document.createElement('h2');
    h2.innerHTML = `${smIcon('folder', 17)}<span>${escapeHtml(t.docsTitle)}</span>`;

    const headBtns = document.createElement('div');
    headBtns.className = 'sm-doc-head-btns';

    const cBtn = document.createElement('button');
    cBtn.type = 'button';
    cBtn.className = 'sm-doc-collapse-btn';
    cBtn.innerHTML = smIcon(collapsed ? 'panelLeftOpen' : 'panelLeftClose', 16);
    cBtn.title = collapsed ? t.expandDocs : t.collapseDocs;
    cBtn.setAttribute('aria-label', collapsed ? t.expandDocs : t.collapseDocs);
    cBtn.addEventListener('click', () => {
      collapsed = !collapsed;
      savePinPref(collapsed);
      render();
    });

    const mClose = document.createElement('button');
    mClose.type = 'button';
    mClose.className = 'sm-doc-mobile-close';
    mClose.innerHTML = `${smIcon('arrowLeft', 15)}<span>${lang === 'ru' ? 'Назад' : 'Бозгашт'}</span>`;
    mClose.title = t.closeDrawer;
    mClose.setAttribute('aria-label', t.closeDrawer);
    mClose.addEventListener('click', () => {
      mobileOpen = false;
      syncShellClasses();
    });

    headBtns.append(cBtn, mClose);
    head.append(h2, headBtns);
    topZone.appendChild(head);

    // Compact icon rail shown when collapsed on PC
    const railNav = document.createElement('div');
    railNav.className = 'sm-doc-rail-nav';
    for (const [tabId, ico, lbl] of [
      ['categories', 'library', t.tabCategories],
      ['favorites', 'star', t.tabFavorites],
      ['folders', 'folder', t.tabFolders],
      ['books', 'bookOpen', t.tabBooks],
      ['search', 'search', t.searchPlaceholder],
    ]) {
      const rb = document.createElement('button');
      rb.type = 'button';
      rb.className = `sm-doc-rail-btn${activeTab === tabId ? ' active' : ''}`;
      rb.innerHTML = smIcon(ico, 16);
      rb.title = lbl;
      rb.setAttribute('aria-label', lbl);
      rb.addEventListener('click', () => {
        collapsed = false;
        savePinPref(false);
        if (tabId !== 'search') {
          activeTab = tabId;
          saveTabPref(activeTab);
        }
        render();
        if (tabId === 'search') {
          sidebarHost.querySelector('.sm-doc-search')?.focus();
        }
      });
      railNav.appendChild(rb);
    }
    topZone.appendChild(railNav);
    sidebarHost.appendChild(topZone);
    const newDocument = document.createElement('button');
    newDocument.type = 'button';
    newDocument.className = 'sm-v5-new-document';
    newDocument.innerHTML = `${smIcon('plus', 15)}<span>${lang === 'ru' ? 'Новый документ' : 'Ҳуҷҷати нав'}</span>`;
    newDocument.addEventListener('click', () => {
      mobileOpen = false;
      syncShellClasses();
      document.dispatchEvent(new CustomEvent('sm:new-blank-document'));
    });
    sidebarHost.append(newDocument);

    const body = document.createElement('div');
    body.className = 'sm-doc-sidebar-body';

    const controlsSub = document.createElement('div');
    controlsSub.className = 'sm-doc-controls-sub';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'sm-doc-search-wrap';
    const searchIco = document.createElement('span');
    searchIco.className = 'sm-doc-search-ico';
    searchIco.innerHTML = smIcon('search', 14);
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'sm-doc-search';
    search.placeholder = activeTab === 'books' ? `${t.tabBooks}…` : t.searchPlaceholder;
    search.value = searchQuery;
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'sm-doc-search-clear';
    clearBtn.innerHTML = smIcon('x', 13);
    clearBtn.hidden = !searchQuery;
    clearBtn.addEventListener('click', () => {
      searchQuery = '';
      search.value = '';
      clearBtn.hidden = true;
      renderContentPane(contentHost, t, lang);
      search.focus();
    });

    const contentHost = document.createElement('div');
    contentHost.className = 'sm-doc-scroll-zone';

    search.addEventListener('input', () => {
      searchQuery = search.value;
      clearBtn.hidden = !searchQuery;
      renderContentPane(contentHost, t, lang);
    });
    searchWrap.append(searchIco, search, clearBtn);
    controlsSub.appendChild(searchWrap);

    const tabs = document.createElement('div');
    tabs.className = 'sm-doc-tabs';
    for (const [id, lbl] of [['categories', t.tabCategories], ['favorites', t.tabFavorites], ['folders', t.tabFolders], ['books', t.tabBooks]]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `sm-doc-tab${activeTab === id ? ' active' : ''}`;
      b.textContent = lbl;
      b.dataset.docTab = id;
      b.setAttribute('aria-pressed', String(activeTab === id));
      b.addEventListener('click', () => {
        activeTab = id;
        saveTabPref(activeTab);
        render();
      });
      tabs.appendChild(b);
    }
    controlsSub.appendChild(tabs);
    body.appendChild(controlsSub);

    renderContentPane(contentHost, t, lang);
    body.appendChild(contentHost);
    sidebarHost.appendChild(body);

    const q = library?.quota || { folders_used: 0, folders_limit: 20, drafts_used: 0, drafts_limit: 50 };
    const footerZone = document.createElement('div');
    footerZone.className = 'sm-doc-footer-zone';
    const quotaBox = document.createElement('div');
    quotaBox.className = 'sm-doc-quota';
    const dUsed = q.drafts_used ?? 0;
    const quotaInfo = document.createElement('div');
    quotaInfo.className = 'sm-doc-quota-info';
    const quotaTitle = document.createElement('b');
    quotaTitle.className = 'sm-doc-usage-heading';
    quotaTitle.textContent = lang === 'ru' ? 'Лимит хранения' : 'Ҳадди нигаҳдорӣ';
    quotaInfo.append(quotaTitle);
    for (const [kind, label, used, limit] of [
      ['folders', 'Пакет', q.folders_used ?? 0, q.folders_limit ?? 20],
      ['drafts', lang === 'ru' ? 'Черновик' : 'Лоиҳа', dUsed, q.drafts_limit ?? 50],
    ]) {
      const percent = limit > 0 ? Math.min(100, Math.max(0, Math.round(used / limit * 100))) : 0;
      const usage = document.createElement('div');
      usage.className = 'sm-doc-usage-row';
      usage.dataset.quotaKind = kind;
      usage.innerHTML = `<span>${escapeHtml(label)}: ${Number(used)}/${Number(limit)}</span><em>${percent}%</em><div class="sm-doc-quota-bar" role="progressbar" aria-label="${escapeHtml(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><div class="sm-doc-quota-fill" style="width:${percent}%"></div></div>`;
      quotaInfo.append(usage);
    }
    const proBtn = document.createElement('button');
    proBtn.type = 'button';
    proBtn.className = 'sm-doc-pro-link';
    proBtn.textContent = t.proBtn;
    proBtn.addEventListener('click', () => {
      mobileOpen = false;
      syncShellClasses();
      document.dispatchEvent(new CustomEvent('sm:open-payment-wizard', { detail: { preselectStoragePack: 1 } }));
    });
    quotaBox.append(quotaInfo, proBtn);
    footerZone.appendChild(quotaBox);
    sidebarHost.appendChild(footerZone);
    renderRecentDocuments();
  }

  // Send pre-existing local drafts through the cloud sync pipeline only. The retired
  // local-documents pane is no longer rendered; its persisted records are left untouched.
  async function syncPendingWhenOnline() {
    if (automaticSyncInFlight || globalThis.navigator?.onLine === false) return;
    const sync = getLocalSync();
    if (!sync || sync.status().pending < 1) return;
    automaticSyncInFlight = true;
    try { await sync.sendPending(); } catch {}
    finally { automaticSyncInFlight = false; }
  }

  globalThis.window?.addEventListener?.('online', () => { void syncPendingWhenOnline(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncPendingWhenOnline();
  });
  document.addEventListener('sm:cloud-context-changed', () => { void syncPendingWhenOnline(); });
  void syncPendingWhenOnline();

  function renderRecentDocuments() {
    const lang = getLang(), t = getTexts(lang);
    const templates = new Map((library?.templates || []).map(tpl => [tpl.id, tpl]));
    const recent = getRecentDocIds().map(id => templates.get(id)).filter(Boolean).slice(0, 5);
    let zone = sidebarHost.querySelector('.sm-doc-recent');
    if (!zone) {
      zone = document.createElement('section');
      zone.className = 'sm-doc-recent';
      sidebarHost.append(zone);
    }
    zone.replaceChildren();
    const heading = document.createElement('div');
    heading.className = 'sm-doc-recent-head';
    const title = document.createElement('b');
    title.textContent = t.recentTitle;
    heading.append(title);
    if (recent.length) {
      const clear = document.createElement('button');
      clear.type = 'button';clear.className = 'sm-doc-recent-clear';clear.textContent = t.clearRecent;
      clear.addEventListener('click', () => { clearRecentDocs();renderRecentDocuments(); });
      heading.append(clear);
    }
    zone.append(heading);
    for (const tpl of recent) zone.append(renderFileRow(tpl, null, false, true));
    if (!recent.length) {
      const empty = document.createElement('p');empty.className = 'sm-doc-recent-empty';
      empty.textContent = lang === 'ru' ? 'Вы ещё не открывали документы.' : 'Ҳанӯз ҳуҷҷат накушодаед.';
      zone.append(empty);
    }
  }

  // Documents written on this device. They are listed before anything from the cloud:
  // what a person typed here must be reachable without a network and without hunting.
  function renderLocalDocuments() {
    const lang = getLang();
    let zone = sidebarHost.querySelector('.sm-doc-local');
    const docs = localBlankDocuments();
    if (!docs.length) {
      zone?.remove();
      return;
    }
    if (!zone) {
      zone = document.createElement('section');
      zone.className = 'sm-doc-local';
      sidebarHost.querySelector('.sm-doc-recent')?.before(zone) || sidebarHost.append(zone);
    }
    zone.replaceChildren();
    const heading = document.createElement('div');
    heading.className = 'sm-doc-recent-head';
    const title = document.createElement('b');
    title.textContent = lang === 'ru' ? 'На этом устройстве' : 'Дар ҳамин дастгоҳ';
    const count = document.createElement('span');
    count.className = 'sm-doc-count-pill';
    count.textContent = String(docs.length);
    heading.append(title, count);
    zone.append(heading);
    for (const doc of docs.slice(0, 8)) {
      const row = document.createElement('div');
      row.className = 'sm-doc-recent-item';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'sm-doc-recent-open';
      open.dataset.localDocId = doc.id;
      open.setAttribute('aria-label', doc.title);
      const onlyHere = !doc.remoteId;
      open.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px;min-width:0;">${smIcon(onlyHere ? 'fileText' : 'shieldCheck', 14)}<span>${escapeHtml(doc.title)}</span></span>`;
      open.title = doc.title;
      open.addEventListener('click', () => {
        mobileOpen = false;
        syncShellClasses();
        let documentId = doc.id;
        openDocumentEditorModal({
          title: doc.title,
          initialHtml: doc.html,
          editMode: 'full',
          cabinetId,
          localOnly: true,
          saveLabel: lang === 'ru' ? 'Сохранить в системе' : 'Сабт дар система',
          localNote: lang === 'ru'
            ? 'Этот документ хранится на этом устройстве.'
            : 'Ин ҳуҷҷат дар ҳамин дастгоҳ нигоҳ дошта мешавад.',
          onSave: async ({ html, title: typedTitle }) => {
            const res = await saveBlankDocumentHere({ title: typedTitle || doc.title, html, documentId });
            if (!res?.ok) throw new Error(lang === 'ru' ? 'Не удалось сохранить на устройстве.' : 'Дар дастгоҳ сабт нашуд.');
            documentId = res.documentId;
            renderLocalDocuments();
            return { savedText: lang === 'ru' ? 'Сохранено на устройстве ✓' : 'Дар дастгоҳ сабт шуд ✓' };
          },
        });
      });
      row.append(open);
      zone.append(row);
    }
  }

  function renderContentPane(host, t, lang) {
    host.replaceChildren();
    booksHost.hidden = activeTab !== 'books';
    host.append(booksHost);
    if (activeTab === 'books') {
      booksHost.querySelector('[data-right-tab=books]')?.click();
      const needle = searchQuery.trim().toLocaleLowerCase();
      for (const row of booksHost.querySelectorAll('.sm-center-book-row, #teacherShelf>ul>li')) row.hidden = !!needle && !row.textContent.toLocaleLowerCase().includes(needle);
      return;
    }
    const { hasSession } = getCloudSessionAndClient();
    if (!hasSession || (loading && !library)) {
      // Documents on this device are exactly what a person without a session can still
      // open, so they are listed before the sign-in hint instead of behind it.
      renderLocalDocuments();
      const hint = document.createElement('p');hint.className = 'sm-doc-empty';
      hint.textContent = hasSession ? '…' : t.signInHint;host.append(hint);return;
    }
    if (loadError) {
      const err = document.createElement('p');
      err.className = 'sm-doc-empty';
      err.textContent = loadError;
      host.appendChild(err);
      return;
    }

    renderLocalDocuments();
    renderRecentDocuments();
    const cats = library?.categories || [];
    const subs = library?.subcategories || [];
    const tpls = library?.templates || [];
    const folders = library?.folders || [];
    const items = library?.items || [];
    const tplById = new Map(tpls.map((x) => [x.id, x]));
    const needle = searchQuery.trim().toLowerCase();
    const matchesSearch = (tpl, extraTitle = '') => {
      if (!needle) return true;
      const hay = `${tpl.title_tg || ''} ${tpl.title_ru || ''} ${tpl.description_tg || ''} ${extraTitle}`.toLowerCase();
      return hay.includes(needle);
    };

    if (activeTab === 'categories') {
      if (!cats.length || !tpls.length) {
        const p = document.createElement('p');
        p.className = 'sm-doc-empty';
        if (cabinetId === 'school-teacher' && !(resolveTeacherSubjectCodes() || []).length) {
          p.textContent = lang === 'ru'
            ? 'Чтобы увидеть материалы и документы по своему предмету, сначала выберите и сохраните свой предмет в разделе «Настройка работы».'
            : 'Барои дидани мавод ва ҳуҷҷатҳои фанни худ, аввал дар бахши «Танзими корӣ» фан ва синфҳои худро интихоб карда сабт намоед.';
        } else {
          p.textContent = t.emptyCats;
        }
        host.appendChild(p);
        return;
      }
      let shown = 0;
      for (const cat of cats) {
        const catSubs = subs.filter((s) => s.category_id === cat.id);
        const subBlocks = [];
        let catFileTotal = 0;
        for (const sub of catSubs) {
          const files = tpls.filter((x) => x.subcategory_id === sub.id && matchesSearch(x));
          if (!files.length) continue;
          catFileTotal += files.length;

          const subDet = document.createElement('details');
          subDet.className = 'sm-doc-sub-details';
          const defaultSubOpen = Boolean(needle) || catSubs.length <= 2;
          subDet.open = needle ? true : (openSubcategoryState.has(sub.id) ? openSubcategoryState.get(sub.id) : defaultSubOpen);
          subDet.addEventListener('toggle', () => {
            if (!needle) openSubcategoryState.set(sub.id, subDet.open);
          });

          const subSum = document.createElement('summary');
          subSum.className = 'sm-doc-sub-summary';
          const sTitle = lang === 'ru' && sub.title_ru ? sub.title_ru : sub.title_tg;
          subSum.innerHTML = `<span class="sm-doc-cat-title">${smIcon('folder', 14)}<span>${escapeHtml(sTitle)}</span></span><span class="sm-doc-count-pill">${files.length}</span>`;
          subDet.appendChild(subSum);

          const subList = document.createElement('div');
          subList.className = 'sm-doc-sub-list';
          for (const f of files) {
            subList.appendChild(renderFileRow(f, null, false));
          }
          subDet.appendChild(subList);

          const subWrap = document.createElement('div');
          subWrap.className = 'sm-doc-sub';
          subWrap.appendChild(subDet);
          subBlocks.push(subWrap);
        }
        if (!subBlocks.length) continue;
        shown += 1;
        const det = document.createElement('details');
        det.className = 'sm-doc-cat';
        const defaultCatOpen = Boolean(needle) || cats.length <= 2;
        det.open = needle ? true : (openCategoryState.has(cat.id) ? Boolean(openCategoryState.get(cat.id)) : defaultCatOpen);
        det.addEventListener('toggle', () => {
          if (!needle) saveOpenCatPref(cat.id, det.open);
        });
        const sum = document.createElement('summary');
        const cTitle = lang === 'ru' && cat.title_ru ? cat.title_ru : cat.title_tg;
        sum.innerHTML = `<span class="sm-doc-cat-title">${smIcon('folder', 15)}<span>${escapeHtml(cTitle)}</span></span><span class="sm-doc-cat-meta"><span class="sm-doc-count-pill">${catFileTotal}</span></span>`;
        det.appendChild(sum);
        for (const sb of subBlocks) det.appendChild(sb);
        host.appendChild(det);
      }
      if (!shown) {
        const p = document.createElement('p');
        p.className = 'sm-doc-empty';
        if (cabinetId === 'school-teacher' && !(resolveTeacherSubjectCodes() || []).length) {
          p.textContent = lang === 'ru'
            ? 'Чтобы увидеть материалы и документы по своему предмету, сначала выберите и сохраните свой предмет в разделе «Настройка работы».'
            : 'Барои дидани мавод ва ҳуҷҷатҳои фанни худ, аввал дар бахши «Танзими корӣ» фан ва синфҳои худро интихоб карда сабт намоед.';
        } else {
          p.textContent = t.emptyCats;
        }
        host.appendChild(p);
      }
      return;
    }

    if (activeTab === 'favorites') {
      const favItems = items.filter((i) => !i.folder_id && i.is_favorite);
      const rows = [];
      for (const it of favItems) {
        const tpl = tplById.get(it.template_id);
        if (tpl && matchesSearch(tpl, it.custom_title)) rows.push(renderFileRow(tpl, it, false));
      }
      if (!rows.length) {
        const p = document.createElement('p');
        p.className = 'sm-doc-empty';
        p.textContent = t.emptyFavs;
        host.appendChild(p);
        return;
      }
      for (const r of rows) host.appendChild(r);
      return;
    }

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'button';
    createBtn.id = 'smSidebarCreateFolderBtn';
    createBtn.style.width = '100%';
    createBtn.style.justifyContent = 'center';
    createBtn.style.marginBottom = '8px';
    createBtn.textContent = t.createFolder;
    createBtn.addEventListener('click', () => { void handleCreateFolder(); });
    host.appendChild(createBtn);

    if (!folders.length) {
      const p = document.createElement('p');
      p.className = 'sm-doc-empty';
      p.textContent = t.emptyFolders;
      host.appendChild(p);
      return;
    }

    const { client } = getCloudSessionAndClient();
    for (const f of folders) {
      const fBox = document.createElement('details');
      fBox.className = 'sm-doc-folder-row';
      fBox.open = f.id === activeFolderId || Boolean(needle) || folders.length === 1;
      const sum = document.createElement('summary');
      sum.style.listStyle = 'none';
      sum.style.cursor = 'pointer';
      const fHead = document.createElement('div');
      fHead.className = 'sm-doc-folder-head';
      const fName = document.createElement('span');
      fName.style.cssText = 'font-weight:700;font-size:13px;display:inline-flex;align-items:center;gap:6px;';
      fName.innerHTML = `${smIcon('folder', 15)}<span>${escapeHtml(f.name)}</span>`;

      const fBtns = document.createElement('div');
      fBtns.style.display = 'flex';
      fBtns.style.gap = '4px';
      const renBtn = document.createElement('button');
      renBtn.type = 'button';
      renBtn.className = 'sm-doc-mini-btn';
      renBtn.innerHTML = smIcon('edit', 13);
      renBtn.title = t.renameTitle;
      renBtn.setAttribute('aria-label', t.renameTitle);
      renBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const next = await smPrompt({
          title: t.renameTitle,
          label: t.renamePrompt,
          defaultValue: f.name,
          confirmLabel: t.save,
          cancelLabel: t.cancel,
          maxLength: 80,
        });
        if (!next || !next.trim() || !client) return;
        await client.renameUserDocumentFolder(f.id, next.trim());
        await refreshLibrary();
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'sm-doc-mini-btn';
      delBtn.innerHTML = smIcon('trash', 13);
      delBtn.title = t.deleteFolderTitle;
      delBtn.setAttribute('aria-label', t.deleteFolderTitle);
      delBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const ok = await smConfirm({
          title: t.deleteFolderTitle,
          message: t.deleteFolderConfirm,
          confirmLabel: t.confirmDelete,
          cancelLabel: t.cancel,
          danger: true,
        });
        if (!ok || !client) return;
        await client.deleteUserDocumentFolder(f.id);
        await refreshLibrary();
      });
      fBtns.append(renBtn, delBtn);
      fHead.append(fName, fBtns);
      sum.appendChild(fHead);
      fBox.appendChild(sum);

      const fItems = items.filter((i) => i.folder_id === f.id);
      let renderedCount = 0;
      for (const it of fItems) {
        const tpl = tplById.get(it.template_id);
        if (tpl && matchesSearch(tpl, it.custom_title)) {
          fBox.appendChild(renderFileRow(tpl, it, true));
          renderedCount += 1;
        }
      }
      if (!renderedCount && !needle) {
        const ep = document.createElement('p');
        ep.className = 'sm-doc-empty';
        ep.textContent = t.emptyFolderFiles;
        fBox.appendChild(ep);
      }
      host.appendChild(fBox);
    }
  }

  // Auto-adapt width when entering wide data sub-screens unless manually pinned by user
  const articleEl = document.querySelector('article[data-cabinet-id]');
  if (articleEl) {
    new MutationObserver(() => {
      const screenId = articleEl.dataset.smScreen || '';
      if (userPinnedState !== null) return; // Respect user's explicit preference
      const wideScreens = new Set([
        'smStudentsPanel',
        'smTahlilPanel',
        'smPayrollPanel',
        'smTeacherWorkloadPanel',
        'smUsersPanel',
        'schoolOperations',
      ]);
      const shouldCollapse = wideScreens.has(screenId);
      if (collapsed !== shouldCollapse) {
        collapsed = shouldCollapse;
        syncShellClasses();
        const cBtn = sidebarHost?.querySelector('.sm-doc-collapse-btn');
        if (cBtn) {
          cBtn.innerHTML = smIcon(collapsed ? 'panelLeftOpen' : 'panelLeftClose', 16);
        }
      }
    }).observe(articleEl, { attributes: true, attributeFilter: ['data-sm-screen'] });
  }

  // Event listeners for Mobile Bottom Bar & Quick Search
  document.addEventListener('sm:toggle-doc-sidebar', (ev) => {
    const explicit = typeof ev?.detail?.open === 'boolean' ? ev.detail.open : null;
    if (window.innerWidth <= 960) {
      mobileOpen = explicit !== null ? explicit : !mobileOpen;
      syncShellClasses();
    } else {
      collapsed = explicit !== null ? !explicit : !collapsed;
      savePinPref(collapsed);
      render();
    }
  });
  document.addEventListener('sm:close-mobile-drawers', () => {
    if (mobileOpen) {
      mobileOpen = false;
      syncShellClasses();
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && mobileOpen) {
      mobileOpen = false;
      syncShellClasses();
    }
  });

  // ---------------------------------------------------------------------------
  // Documents written on this device. The store already existed and enforced the
  // scope rules (one account, one school, one position); it had no way in from the
  // interface once the old "on this computer" pane was retired. This window is that
  // way in: it saves a blank document here, optionally sends it to the account, and
  // reports where the bytes actually are.
  // ---------------------------------------------------------------------------
  async function saveBlankDocumentHere({ title, html, documentId = '' }) {
    const docs = getLocalDocs();
    if (!docs) return { ok: false, reason: 'no_scope' };
    const cleanTitle = String(title || '').trim().replace(/\s+/g, ' ').slice(0, 180) || 'Ҳуҷҷати нав';
    let saved = null;
    if (documentId && docs.documents().some(doc => doc.id === documentId)) {
      saved = docs.saveDocument({ documentId, html, title: cleanTitle });
      if (!saved?.ok) {
        // The document might have been removed on this device while the editor was open.
        // Writing it again as a new record is better than refusing to keep the text.
        saved = docs.createDocument({ title: cleanTitle, html });
      }
    } else {
      saved = docs.createDocument({ title: cleanTitle, html });
    }
    if (!saved?.ok) return { ok: false, reason: saved?.reason || 'write_failed' };
    const doc = saved.document;
    revealSidebar();
    // The upload attempt happens in the background and is not part of the answer: the
    // answer only says the bytes are on this device. A failed upload never undoes them.
    const sync = getLocalSync();
    if (sync) void syncPendingWhenOnline();
    return {
      ok: true,
      documentId: doc.id,
      title: doc.title,
      onDevice: true,
      hasAccount: Boolean(sync),
      savedText: 'Дар дастгоҳ сабт шуд ✓',
    };
  }

  function localBlankDocuments() {
    const docs = getLocalDocs();
    return docs ? docs.documents() : [];
  }

  // The sidebar is a drawer on a phone. After a save the document must be somewhere the
  // person can see and open it again, so the drawer is brought back into view.
  function revealSidebar() {
    if (typeof window === 'undefined') return;
    if (window.innerWidth <= 960) {
      mobileOpen = true;
    } else {
      collapsed = false;
      savePinPref(false);
    }
    syncShellClasses();
    render();
  }

  // Expose searchable catalog for Global Quick Search (Ctrl+K)
  if (typeof window !== 'undefined') {
    window.__smDocSidebarApi = {
      isMobileOpen: () => mobileOpen,
      saveLocalDocument: options => saveBlankDocumentHere(options),
      localDocuments: () => localBlankDocuments(),
      openBooks: () => {
        activeTab = 'books';saveTabPref(activeTab);
        if (window.innerWidth <= 960) mobileOpen = true;
        else { collapsed = false;savePinPref(false); }
        render();
      },
      getEntries: () => {
        const lang = getLang();
        const tpls = library?.templates || [];
        const cats = new Map((library?.categories || []).map(c => [c.id, lang === 'ru' && c.title_ru ? c.title_ru : c.title_tg]));
        const out = tpls.map(tpl => ({
          id: `doc:${tpl.id}`,
          kind: 'doc',
          icon: tpl.doc_format === 'pdf' ? 'filePdf' : 'fileText',
          title: (lang === 'ru' && tpl.title_ru ? tpl.title_ru : tpl.title_tg) || 'Ҳуҷҷат',
          subtitle: cats.get(tpl.category_id) || (lang === 'ru' ? 'Документы' : 'Ҳуҷҷатҳо'),
          run: () => openDocumentTemplate(tpl, null),
        }));
        for (const f of library?.folders || []) {
          out.push({
            id: `folder:${f.id}`,
            kind: 'folder',
            icon: 'folder',
            title: f.name,
            subtitle: lang === 'ru' ? 'Личная папка' : 'Папкаи шахсӣ',
            run: () => {
              activeTab = 'folders';
              saveTabPref(activeTab);
              activeFolderId = f.id;
              if (window.innerWidth <= 960) mobileOpen = true;
              else collapsed = false;
              render();
            },
          });
        }
        return out;
      },
    };
  }

  document.addEventListener('cabinet:language', () => render());
  document.addEventListener('cabinet:school', () => refreshLibrary());
  document.addEventListener('sm:cloud-context-changed', () => refreshLibrary());
  document.addEventListener('sm:teacher-profile-updated', () => refreshLibrary());

  refreshLibrary();
  return { refresh: refreshLibrary, render };
}
