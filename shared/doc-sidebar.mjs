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
import { makeAccessCode, normalizeAccessCode } from './pc-to-phone.mjs';
import { decryptDirectDocSnapshot, encryptDirectDocSnapshot, mergeDirectDocSnapshot } from './direct-doc-sync.mjs';
import { smAlert, smConfirm, smPrompt } from './sm-dialog.mjs';
import { smIcon, resolveCategoryIconName } from './sm-icons.mjs';
import qrcode from 'qrcode-generator';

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

.sm-doc-recent{border:1px solid var(--line,#c8ddd1);border-radius:11px;padding:7px 9px;margin-bottom:9px;background:linear-gradient(180deg,rgba(15,98,72,.04),transparent)}
[data-theme="dark"] .sm-doc-recent{background:rgba(156,226,189,.04);border-color:var(--line,#355044)}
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

.sm-doc-local-head{display:flex;justify-content:flex-end;padding:4px 0 8px}
.sm-doc-local-new{border:1px solid var(--sm-border,#ced9d2);background:#0f766e;color:#fff;border-radius:8px;padding:6px 10px;font-size:12.5px;cursor:pointer}
.sm-doc-local-new.ghost{background:#fff;color:#0f766e;margin-right:6px}
.sm-doc-local-sync{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid var(--sm-border,#e3e9e5)}
.sm-doc-local-new.sync{background:#0b5d57}
.sm-doc-local-new.sync:disabled{background:#e6ebe8;color:#7b8a83;border-color:#dbe3df;cursor:not-allowed}
.sm-doc-local-sync-note{margin:0;font-size:11.5px;line-height:1.35;color:#5b6b64}
.sm-doc-sync-progress{flex:1 0 100%;height:7px;accent-color:#0f766e;border-radius:999px}
.sm-doc-local-sync-note[data-state="no-session"]{color:#8a5a1c}
.sm-doc-local-sync-note[data-state="pending"]{color:#0f766e}
.sm-phone-code-overlay{position:fixed;inset:0;z-index:2147483200;display:flex;align-items:center;justify-content:center;background:#04231dcc;padding:18px}
.sm-phone-code-card{background:#fff;color:#18332a;border-radius:14px;padding:20px 22px;max-width:420px;width:100%;box-shadow:0 20px 60px #0006;font:14px/1.45 system-ui,sans-serif}
.sm-phone-code-card h4{margin:0 0 6px;font-size:16px}
.sm-phone-code-card p{margin:0 0 10px;color:#4b5b54}
.sm-phone-code-value{font:600 26px/1.3 ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:.14em;text-align:center;background:#f2f7f4;border:1px dashed #9dbfb2;border-radius:10px;padding:12px 8px;margin:6px 0 12px;user-select:all}
.sm-phone-code-warn{font-size:12px;color:#8a5a1c}
.sm-phone-code-card button{margin-top:4px}
.sm-doc-local-folders{display:flex;flex-wrap:wrap;gap:6px;padding-bottom:8px}
.sm-doc-local-folder{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--sm-border,#ced9d2);background:#fff;border-radius:999px;padding:4px 10px;font-size:12px;cursor:pointer;max-width:100%}
.sm-doc-local-folder b{color:#0f766e}
.sm-doc-local-folder.active{border-color:#0f766e;background:#e6f4ef}
.sm-doc-local-list{display:flex;flex-direction:column;gap:6px}
.sm-doc-local-row{display:flex;align-items:center;gap:6px;border:1px solid var(--sm-border,#e2e8e4);border-radius:9px;padding:6px 8px;background:#fff}
.sm-doc-local-open{flex:1;display:inline-flex;align-items:center;gap:6px;border:0;background:none;text-align:left;font-size:13px;cursor:pointer;color:inherit;min-width:0}
.sm-doc-local-open span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-doc-local-meta{font-size:11px;padding:2px 7px;border-radius:999px;white-space:nowrap}
.sm-doc-local-meta[data-state="local"]{background:#fef3c7;color:#92400e}
.sm-doc-local-meta[data-state="synced"]{background:#dcfce7;color:#166534}
.sm-doc-local-meta[data-state="conflict"]{background:#fee2e2;color:#991b1b}
.sm-doc-local-meta[data-state="deleted"]{background:#ffedd5;color:#9a3412}
.sm-doc-local-choice{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:2px 0 8px 4px}
.sm-doc-local-choice-note{flex:1 1 100%;margin:0;font-size:11.5px;color:#7f1d1d}
.sm-doc-local-pending{margin:0 0 8px;font-size:11.5px;color:#92400e;background:#fef3c7;border-radius:8px;padding:5px 9px}
.sm-doc-local-delete{border:0;background:none;color:#991b1b;cursor:pointer;padding:2px;display:inline-flex}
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
      tabCategories: 'Категории',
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
      tabLocal: 'На этом компьютере',
      localTitle: 'Документы на этом компьютере',
      localEmpty: 'На этом компьютере пока нет документов. Создайте папку и документ — они сохранятся без интернета.',
      localNewDoc: '+ Новый документ',
      localNewDocTitle: 'Новый документ',
      localNewDocPrompt: 'Название документа:',
      localSaved: 'Сохранено на этом компьютере',
      localSavedHint: 'Документ сохранён на этом компьютере и отправится в систему, когда появится интернет.',
      localOpenFolder: 'Открыть папку',
      localConflict: 'Есть две версии — нужно выбрать',
      localDelete: 'Удалить',
      localDeleteConfirm: 'Удалить документ с этого компьютера? Если он синхронизирован и есть соединение, он также будет удалён из облака. Предыдущая версия останется в истории.',
      localVersions: 'Версии',
      localKeepLocal: 'Оставить версию с компьютера',
      localKeepRemote: 'Взять версию из системы',
      localConflictNote: 'Обе версии сохранены на этом компьютере. Ничего не перезаписано.',
      localPending: 'не отправлено: ',
      localOnly: 'только на этом компьютере',
      localSyncSending: 'Отправляю…',
      localSyncDone: 'Всё отправлено. Копия есть в системе.',
      localSyncPending: 'осталось отправить: ',
      localSyncConflictCount: 'нужно выбрать версию: ',
      localSyncFailed: 'не удалось отправить: ',
      localSyncSignIn: 'Отправка станет доступна после входа в аккаунт. Документы остаются на компьютере.',
      localSyncOffline: 'Нет связи. Документы сохранены и будут отправлены при подключении.',
      directSyncButton: 'Ҳамоҳангсозӣ / Синхронизация',
      directSyncPcButton: 'Ҳамоҳангсозӣ / Синхронизация',
      directSyncPhoneButton: 'Ҳамоҳангсозӣ / Синхронизация',
      syncSendChoice: 'Отправить',
      syncReceiveChoice: 'Получить',
      syncDirectionHint: 'Выберите направление. Подключите устройства к одной локальной сети или USB-модему; доступ к данным не передаётся вместе с файлами.',
      syncScan: 'Сканировать QR-код',
      syncCameraUnavailable: 'Сканирование недоступно в этой версии. Введите данные подключения вручную.',
      syncCameraDenied: 'Разрешите камеру для сканирования QR-кода.',
      syncCameraClose: 'Закрыть камеру',
      syncInterfacePrompt: 'Выберите сетевой интерфейс, к которому подключён телефон.',
      directSyncStart: 'Запустить на ПК',
      directSyncJoin: 'Подключиться с телефона',
      directSyncHostPrompt: 'Введите IPv4-адрес и порт, показанные на ПК (например, 192.168.42.10:53124). USB-модем должен быть включён.',
      directSyncCodePrompt: 'Введите код с экрана компьютера',
      directSyncCodeFormatHint: 'Можно сканировать QR-код или ввести код вручную. Буквы станут заглавными, дефисы добавятся автоматически.',
      directSyncCodeInvalid: 'Проверьте код: нужно 9 символов, например ABC-234-DEF.',
      directSyncPreparing: 'Подготовка защищённой синхронизации…',
      directSyncTransferring: 'Передача зашифрованных данных…',
      directSyncCodeHint: 'На телефоне отсканируйте QR-код: адрес и код заполнятся автоматически. Если сканирование недоступно, введите их вручную. Код нужен для защиты синхронизации и не передаётся открыто по сети.',
      directSyncIncoming: 'Телефон просит синхронизировать локальные документы и папки. Данные передаются зашифрованно. При расхождениях обе версии сохраняются отдельно; удаления между устройствами не передаются. Подтвердите, если это ваш телефон.',
      directSyncDone: 'Синхронизация завершена. Добавлено: ',
      directSyncConflicts: ' · сохранено конфликтных копий: ',
      directSyncFailed: 'Синхронизация не завершена: ',
      directSyncStopped: 'Ожидание синхронизации остановлено.',
      directSyncNoInterface: 'Не найден локальный IPv4-адрес. Включите USB-модем и подключите телефон к кабелю.',
      directSyncNotSupported: 'Для синхронизации по USB-модему откройте обновлённое приложение SmartMaktab для Windows или Android. В браузере и старой версии эта функция недоступна.',
      directSyncClose: 'Закрыть',
      localDeletedEdited: 'Документ удалён из облака, но на этом компьютере сохранились новые правки. Выберите: восстановить его как новый документ в системе или удалить локальную копию.',
      localServerDeletedBadge: 'Удалён в облаке — есть правки',
      localServerDeletedNote: 'Облачная копия была удалена, но локальные изменения сохранены на этом компьютере. Восстановить как новый документ или удалить локальную копию?',
      localRecoverAsNew: 'Восстановить как новый документ',
      localRecoverDone: 'Документ восстановлен как новый и сохранён.',
      localRecoverSavedOffline: 'Документ подготовлен как новый на этом компьютере и отправится при подключении.',
      localDiscardDeleted: 'Удалить локальную копию',
      localDiscardDeletedConfirm: 'Удалить локальную копию с несохранёнными в облаке правками? Предыдущая версия останется только в локальной истории этого компьютера.',
      localDeleteConflict: 'В системе есть более новая версия этого документа. Удаление отменено — сначала откройте документ и выберите нужную версию.',
    };
  }
  return {
    docsTitle: 'Ҳуҷҷатҳо',
    tabCategories: 'Категорияҳо',
    tabFavorites: 'Интихобшуда',
    tabFolders: 'Папкаҳо',
    recentTitle: 'Ба наздикӣ',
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
    tabLocal: 'Дар ин компютер',
    localTitle: 'Ҳуҷҷатҳо дар ин компютер',
    localEmpty: 'Дар ин компютер ҳоло ҳуҷҷат нест. Папка ва ҳуҷҷат созед — онҳо бе интернет захира мешаванд.',
    localNewDoc: '+ Ҳуҷҷати нав',
    localNewDocTitle: 'Ҳуҷҷати нав',
    localNewDocPrompt: 'Номи ҳуҷҷат:',
    localSaved: 'Дар ин компютер захира шуд',
    localSavedHint: 'Ҳуҷҷат дар ин компютер захира шуд ва ҳангоми пайдо шудани интернет ба система фиристода мешавад.',
    localOpenFolder: 'Кушодани папка',
    localConflict: 'Ду нусха ҳаст — интихоб лозим аст',
    localDelete: 'Нест кардан',
    localDeleteConfirm: 'Ҳуҷҷатро аз ин компютер нест мекунед? Агар он ҳамоҳанг шуда бошад ва пайвастшавӣ дастрас бошад, аз абр ҳам нест мешавад. Нусхаи қаблӣ дар таърих мемонад.',
    localVersions: 'Нусхаҳо',
    localKeepLocal: 'Нусхаи компютерро нигоҳ доред',
    localKeepRemote: 'Нусхаи системаро гиред',
    localConflictNote: 'Ҳар ду нусха дар ин компютер нигоҳ дошта шуданд. Ҳеҷ чиз аз нав навишта нашуд.',
    localPending: 'фиристода нашуда: ',
    localOnly: 'танҳо дар ин компютер',
    localSyncSending: 'Мефиристам…',
    localSyncDone: 'Ҳама фиристода шуд. Нусха дар система ҳаст.',
    localSyncPending: 'боқӣ мондааст фиристодан: ',
    localSyncConflictCount: 'нусха интихоб кардан лозим: ',
    localSyncFailed: 'фиристода нашуд: ',
    localSyncSignIn: 'Фиристодан баъди ба аккаунт даромадан дастрас мешавад. Ҳуҷҷатҳо дар компютер мемонанд.',
    localSyncOffline: 'Алоқа нест. Ҳуҷҷатҳо захира шудаанд ва ҳангоми пайваст шудан фиристода мешаванд.',
    directSyncButton: 'Ҳамоҳангсозӣ / Синхронизация',
    directSyncPcButton: 'Ҳамоҳангсозӣ / Синхронизация',
    directSyncPhoneButton: 'Ҳамоҳангсозӣ / Синхронизация',
    syncSendChoice: 'Фиристодан / Отправить',
    syncReceiveChoice: 'Гирифтан / Получить',
    syncDirectionHint: 'Самтро интихоб кунед. Дастгоҳҳоро ба як шабакаи маҳаллӣ ё USB-модем пайваст кунед; иҷозати дастрасӣ бо файлҳо дода намешавад.',
    syncScan: 'QR-рамзро скан кардан',
    syncCameraUnavailable: 'Сканкунӣ дар ин версия дастрас нест. Маълумоти пайвастшавиро дастӣ ворид кунед.',
    syncCameraDenied: 'Барои скан кардани QR-рамз иҷозати камера диҳед.',
    syncCameraClose: 'Камераро пӯшидан',
    syncInterfacePrompt: 'Интерфейси шабакаеро интихоб кунед, ки телефон ба он пайваст аст.',
    directSyncStart: 'Дар компютер оғоз кардан',
    directSyncJoin: 'Аз телефон пайваст шудан',
    directSyncHostPrompt: 'Суроғаи IPv4 ва портро аз компютер нависед (масалан, 192.168.42.10:53124). USB-модем бояд фаъол бошад.',
    directSyncCodePrompt: 'Рамзи дар компютер нишон додашударо ворид кунед',
    directSyncCodeFormatHint: 'QR-рамзро скан кунед ё рамзро дастӣ нависед. Ҳарфҳо калон ва дефисҳо худкор мешаванд.',
    directSyncCodeInvalid: 'Рамзро санҷед: 9 аломат лозим аст, мисол ABC-234-DEF.',
    directSyncPreparing: 'Ҳамоҳангсозии рамзгузоришуда омода мешавад…',
    directSyncTransferring: 'Маълумоти рамзгузоришуда фиристода мешавад…',
    directSyncCodeHint: 'Дар телефон QR-рамзро скан кунед: суроға ва рамз худкор ворид мешаванд. Агар скан дастрас набошад, онҳоро дастӣ ворид кунед. Рамз ҳамоҳангсозиро муҳофизат мекунад ва кушода аз шабака фиристода намешавад.',
    directSyncIncoming: 'Телефон ҳамоҳангсозии ҳуҷҷатҳоро дархост мекунад. Маълумот рамзгузорӣ шудааст; агар ин телефони шумо бошад, тасдиқ кунед.',
    directSyncDone: 'Ҳамоҳангсозӣ анҷом ёфт. Илова шуд: ',
    directSyncConflicts: ' · нусхаҳои баҳсӣ нигоҳ дошта шуд: ',
    directSyncFailed: 'Ҳамоҳангсозӣ анҷом нашуд: ',
    directSyncStopped: 'Интизории ҳамоҳангсозӣ қатъ шуд.',
    directSyncNoInterface: 'Суроғаи маҳаллии IPv4 ёфт нашуд. USB-модемро фаъол карда, телефонро бо кабел пайваст кунед.',
    directSyncNotSupported: 'Барои ҳамоҳангсозӣ тавассути USB-модем барномаи навшудаи SmartMaktab барои Windows ё Android-ро кушоед. Дар браузер ва нусхаи кӯҳна ин амал дастрас нест.',
    directSyncClose: 'Пӯшидан',
    localDeletedEdited: 'Ҳуҷҷат аз абр нест шуд, вале дар ин компютер тағйироти нав нигоҳ дошта шуданд. Интихоб кунед: онро ҳамчун ҳуҷҷати нав дар система барқарор кунед ё нусхаи маҳаллиро нест намоед.',
    localServerDeletedBadge: 'Дар абр нест шуд — тағйирот ҳаст',
    localServerDeletedNote: 'Нусхаи абрӣ нест карда шуд, вале тағйироти маҳаллӣ дар ин компютер нигоҳ дошта шуданд. Ҳамчун ҳуҷҷати нав барқарор кунем ё нусхаи маҳаллиро нест кунем?',
    localRecoverAsNew: 'Барқарор кардан ҳамчун ҳуҷҷати нав',
    localRecoverDone: 'Ҳуҷҷат ҳамчун ҳуҷҷати нав барқарор ва захира шуд.',
    localRecoverSavedOffline: 'Ҳуҷҷат дар ин компютер ҳамчун нав омода шуд ва ҳангоми пайваст шудан фиристода мешавад.',
    localDiscardDeleted: 'Нест кардани нусхаи маҳаллӣ',
    localDiscardDeletedConfirm: 'Нусхаи маҳаллиро бо тағйироти ба абр нафиристода нест мекунед? Нусхаи қаблӣ танҳо дар таърихи ҳамин компютер мемонад.',
    localDeleteConflict: 'Дар система нусхаи навтари ин ҳуҷҷат ҳаст. Нест кардан бекор шуд — аввал ҳуҷҷатро кушоед ва нусхаи лозимиро интихоб кунед.',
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

  let activeTab = ['categories', 'favorites', 'folders', 'local'].includes(savedTabs?.[cabinetId]) ? savedTabs[cabinetId] : 'categories';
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
  let directSyncSession = null;
  let directSyncUnsubscribe = null;
  let directSyncDialogResolve = null;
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
  function directSyncDesktopBridge() {
    return globalThis.SmartMaktabWindows?.startDirectDocSync ? globalThis.SmartMaktabWindows
      : globalThis.SmartMaktabOffline?.startDirectDocSync ? globalThis.SmartMaktabOffline : null;
  }
  function directSyncPhoneBridge() {
    return typeof globalThis.SmartMaktabPhoneTransfer?.exchangeDirectDocSync === 'function'
      ? globalThis.SmartMaktabPhoneTransfer : null;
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
  let localSyncNote = '';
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
    // The local tab lives on this computer and must not wait for, or fail because of, the
    // cloud request. It is rendered straight away and keeps working if that request fails.
    if (activeTab === 'local') render();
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
    const iconName = isRecent ? 'history' : (tpl.strict_native_only ? 'shieldCheck' : (isPdf ? 'filePdf' : (hasDraft ? 'edit' : 'fileText')));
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
      favBtn.title = isFav ? 'Избранное' : 'В избранное';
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
      delBtn.setAttribute('aria-label', 'Удалить');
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

    // Without a cloud session the bar shows the folders that live on this computer, and the
    // button creates one here. This is the path that works with no internet.
    if (!hasSession) {
      const local = getLocalDocs();
      for (const f of (local?.folders() || []).slice(0, 8)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'sm-doc-chip';
        chip.dataset.localFolderId = f.id;
        chip.style.cssText = 'display:inline-flex;align-items:center;gap:5px;';
        chip.innerHTML = `${smIcon('folder', 13)}<span>${escapeHtml(f.name)}</span>`;
        chip.addEventListener('click', () => {
          collapsed = false;
          activeTab = 'local';
          saveTabPref(activeTab);
          activeLocalFolder = f.id;
          render();
        });
        left.appendChild(chip);
      }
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

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'button alt sm-compact-btn';
    createBtn.id = 'smMainCreateFolderBtn';
    createBtn.textContent = t.createFolder;
    // Offline, a folder is created here; online, the cloud is asked as before.
    createBtn.addEventListener('click', () => { void (hasSession ? handleCreateFolder() : createLocalFolder()); });

    topRow.append(left, createBtn);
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

    sidebarHost.replaceChildren();

    const topZone = document.createElement('div');
    topZone.className = 'sm-doc-top-zone';
    const head = document.createElement('div');
    head.className = 'sm-doc-head';
    const h2 = document.createElement('h2');
    h2.innerHTML = `${smIcon('library', 17)}<span>${escapeHtml(t.docsTitle)}</span>`;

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
    mClose.innerHTML = smIcon('x', 16);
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
      ['local', 'save', t.tabLocal],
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

    const body = document.createElement('div');
    body.className = 'sm-doc-sidebar-body';

    const { hasSession } = getCloudSessionAndClient();
    if (!hasSession) {
      const scrollZone = document.createElement('div');
      scrollZone.className = 'sm-doc-scroll-zone';
      // Local documents need the account on this computer, not a cloud session: an offline
      // cabinet must still be able to open and create its own documents.
      if (getLocalDocs()) {
        const localSwitch = document.createElement('button');
        localSwitch.type = 'button';
        localSwitch.className = 'sm-doc-tab active';
        localSwitch.id = 'smLocalTabOffline';
        localSwitch.textContent = t.tabLocal;
        scrollZone.appendChild(localSwitch);
        const localHost = document.createElement('div');
        localHost.className = 'sm-doc-local-pane';
        localHost.id = 'smLocalPane';
        scrollZone.appendChild(localHost);
        renderLocalPane(localHost, t, getLang());
        body.appendChild(scrollZone);
        sidebarHost.appendChild(body);
        return;
      }
      const hint = document.createElement('p');
      hint.className = 'sm-doc-empty';
      hint.textContent = t.signInHint;
      scrollZone.appendChild(hint);
      body.appendChild(scrollZone);
      sidebarHost.appendChild(body);
      return;
    }

    if (loading && !library) {
      const scrollZone = document.createElement('div');
      scrollZone.className = 'sm-doc-scroll-zone';
      const p = document.createElement('p');
      p.className = 'sm-doc-empty';
      p.textContent = '…';
      scrollZone.appendChild(p);
      body.appendChild(scrollZone);
      sidebarHost.appendChild(body);
      return;
    }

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
    search.placeholder = t.searchPlaceholder;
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
    for (const [id, lbl] of [['categories', t.tabCategories], ['favorites', t.tabFavorites], ['folders', t.tabFolders], ['local', t.tabLocal]]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `sm-doc-tab${activeTab === id ? ' active' : ''}`;
      b.textContent = lbl;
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
    const dLim = Math.max(1, q.drafts_limit ?? 50);
    const pct = Math.min(100, Math.round((dUsed / dLim) * 100));
    const quotaInfo = document.createElement('div');
    quotaInfo.className = 'sm-doc-quota-info';
    quotaInfo.innerHTML = `<span>${escapeHtml(t.quotaLabel(q.folders_used ?? 0, q.folders_limit ?? 20, dUsed, dLim))}</span><div class="sm-doc-quota-bar"><div class="sm-doc-quota-fill" style="width:${pct}%"></div></div>`;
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
  }

  // ---------------------------------------------------------------------------
  // The local tab: folders and documents that live on this computer. Everything here works
  // with no network. A save that cannot be verified is reported as a failure, never as a
  // success, and no local action ever deletes or rewrites a cloud document.
  // ---------------------------------------------------------------------------
  async function openLocalDocument(documentId) {
    const docs = getLocalDocs();
    const lang = getLang();
    const t = getTexts(lang);
    if (!docs) { await smAlert({ title: t.errorTitle, message: t.signInHint }); return; }
    const doc = docs.documents().find(item => item.id === documentId);
    if (!doc) { await smAlert({ title: t.errorTitle, message: t.errorTitle }); return; }
    openDocumentEditorModal({
      title: doc.title,
      orgId: resolveCloudOrgId(),
      cabinetId,
      initialHtml: doc.html,
      pageOrientation: doc.pageOrientation || 'portrait',
      pageMarginsMm: doc.pageMarginsMm || DEFAULT_PAGE_MARGINS_MM,
      editMode: 'full',
      localOnly: true,
      // The local save path: written to this computer, verified by reading back, and only
      // then reported. The cloud is not involved, so it works with no internet at all.
      onSave: async ({ html, title }) => {
        const result = docs.saveDocument({ documentId: doc.id, html, title: title || doc.title });
        if (!result.ok) throw new Error(localSaveError(lang, result.reason));
        // A save can happen with the sidebar hidden behind the editor, so redrawing the pane is
        // not enough: the tab has to be told that what is waiting to be sent has changed.
        afterLocalChange();
        return { local: true, revision: result.document?.revision ?? doc.revision, quota: null };
      },
      onReset: () => {
        const current = docs.documents().find(item => item.id === doc.id);
        return current ? current.html : doc.html;
      },
    });
  }

  function localSaveError(lang, reason) {
    const map = lang === 'ru'
      ? { write_diverged: 'Не удалось проверить запись: документ не сохранён. Освободите место и повторите.', unreadable: 'Хранилище этого компьютера недоступно или повреждено. Документ не сохранён.', too_large: 'Документ слишком большой для этого компьютера.' }
      : { write_diverged: 'Сабт тасдиқ нашуд: ҳуҷҷат захира нашудааст. Ҷой озод кунед ва такрор кунед.', unreadable: 'Анбори ин компютер дастрас нест ё вайрон шудааст. Ҳуҷҷат захира нашудааст.', too_large: 'Ҳуҷҷат барои ин компютер хеле калон аст.' };
    return map[reason] || (lang === 'ru' ? 'Документ не сохранён.' : 'Ҳуҷҷат захира нашудааст.');
  }

  async function createLocalDocument() {
    const lang = getLang();
    const t = getTexts(lang);
    const docs = getLocalDocs();
    if (!docs) { await smAlert({ title: t.signInTitle, message: t.signInHint }); return; }
    const name = await smPrompt({
      title: t.localNewDocTitle,
      label: t.localNewDocPrompt,
      placeholder: lang === 'ru' ? 'Например: План урока' : 'Масалан: Нақшаи дарс',
      confirmLabel: t.save,
      cancelLabel: t.cancel,
      maxLength: 180,
    });
    if (!name || !name.trim()) return;
    const created = docs.createDocument({ title: name.trim(), folderId: activeLocalFolder, html: '<p><br></p>' });
    if (created.ok) afterLocalChange();
    if (!created.ok) {
      await smAlert({ title: t.errorTitle, message: localSaveError(lang, created.reason) });
      return;
    }
    render();
    await openLocalDocument(created.document.id);
  }

  async function createLocalFolder() {
    const lang = getLang();
    const t = getTexts(lang);
    const docs = getLocalDocs();
    if (!docs) { await smAlert({ title: t.signInTitle, message: t.signInHint }); return; }
    const name = await smPrompt({
      title: t.folderTitle, label: t.folderPrompt, placeholder: t.folderPlaceholder,
      confirmLabel: t.save, cancelLabel: t.cancel, maxLength: 80,
    });
    if (!name || !name.trim()) return;
    const created = docs.createFolder(name.trim());
    if (!created.ok) { await smAlert({ title: t.errorTitle, message: localSaveError(lang, created.reason) }); return; }
    activeLocalFolder = created.folder?.id || '';
    render();
  }

  async function deleteLocalDocument(documentId) {
    const lang = getLang();
    const t = getTexts(lang);
    const docs = getLocalDocs();
    if (!docs) return;
    const doc = docs.documents().find(item => item.id === documentId);
    if (doc?.serverDeleted && !doc.serverDeleted.resolvedAt) {
      await discardLocalDeletedDocument(documentId);
      return;
    }
    const ok = await smConfirm({ title: t.localDelete, message: t.localDeleteConfirm, confirmLabel: t.localDelete, cancelLabel: t.cancel, danger: true });
    if (!ok) return;
    const sync = getLocalSync();
    // A document that already exists in the account is deleted there too, and only then here:
    // if the server holds a newer version the deletion is refused instead of destroying it.
    if (sync && doc?.remoteId) {
      const remote = await sync.deleteEverywhere(documentId);
      if (!remote.ok) {
        render();
        await smAlert({ title: t.errorTitle, message: remote.reason === 'server_deleted_local_changed' ? t.localDeletedEdited : remote.status === 'conflict' ? t.localDeleteConflict : localSaveError(lang, remote.reason || remote.status) });
        return;
      }
      refreshLocalQueue();
      render();
      return;
    }
    const result = docs.deleteDocument(documentId);
    if (!result.ok) { await smAlert({ title: t.errorTitle, message: localSaveError(lang, result.reason) }); return; }
    refreshLocalQueue();
    render();
  }

  // The queue is derived from the documents themselves, so it is rebuilt on every change and
  // cannot drift from them. Writing it down keeps "not sent" visible after a restart; a queue
  // that cannot be written does not make a save fail, because the documents are already on the
  // computer and the plan can be rebuilt at any time.
  // Every local change rebuilds the pending queue and refreshes the shared sync status. The
  // sidebar may be closed at that moment, so it is re-rendered for when it is opened again.
  function afterLocalChange() {
    refreshLocalQueue();
    const docs = getLocalDocs();
    const lang = getLang();
    if (!docs) return;
    try {
      const pending = localSyncState().pending;
      const note = document.getElementById('smLocalSyncNote');
      if (note && !localSyncNote) {
        note.textContent = sync ? `${getTexts(lang).localPending}${pending}` : getTexts(lang).localSyncSignIn;
        note.dataset.state = sync ? 'pending' : 'no-session';
      }
    } catch {}
    render();
  }

  function refreshLocalQueue() {
    const docs = getLocalDocs();
    if (!docs) return;
    try {
      const plan = docs.planSync();
      docs.setQueue(plan.upload.map(item => ({ documentId: item.documentId, title: item.title, reason: item.reason, addedAt: new Date().toISOString() })));
    } catch {}
  }

  function privateEndpoint(value) {
    const match = /^(10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}):(\d{4,5})$/.exec(String(value || '').trim());
    if (!match) return null;
    const octets = match[1].split('.');
    if (octets.some(part => !/^(?:0|[1-9]\d{0,2})$/.test(part))) return null;
    const ip = octets.map(Number);
    if (ip.some(part => part > 255)) return null;
    const port = Number(match[2]);
    if (port < 1024 || port > 65535) return null;
    return { host: match[1], port };
  }

  async function handleDirectSyncRequest(payload) {
    const session = directSyncSession;
    const desktop = directSyncDesktopBridge();
    const docs = getLocalDocs();
    const t = getTexts(getLang());
    if (!session || !desktop || !docs || !payload?.requestId || !payload?.envelope) return;
    const accepted = await smConfirm({ title: t.directSyncButton, message: t.directSyncIncoming, confirmLabel: t.directSyncStart, cancelLabel: t.cancel });
    if (!accepted) {
      await desktop.replyDirectDocSync(payload.requestId, { ok: false, reason: 'refused' });
      directSyncSession = null;
      closeDirectSyncDialog(false);
      localSyncNote = t.directSyncStopped;
      render();
      return;
    }
    try {
      localSyncNote = t.directSyncTransferring; render();
      const opened = await decryptDirectDocSnapshot(payload.envelope, docs.scope, session.code);
      if (!opened.ok) throw new Error(opened.reason);
      const phoneDirection = session.direction === 'send' ? 'receive' : 'send';
      if (opened.direction !== phoneDirection) throw new Error('direction_mismatch');
      const current = docs.read();
      if (!current.ok) throw new Error(current.reason || 'local_store_unreadable');
      if (session.direction === 'send') {
        const outgoing = await encryptDirectDocSnapshot(current.store, docs.scope, 'windows-device', { code: session.code, direction: 'send' });
        if (!outgoing.ok) throw new Error(outgoing.reason);
        const replied = await desktop.replyDirectDocSync(payload.requestId, outgoing.envelope);
        if (!replied?.ok) throw new Error(replied?.reason || 'reply_failed');
        localSyncNote = `${t.directSyncDone}${current.store.documents.length}`;
        render();
        return;
      }
      const before = JSON.stringify(current.store);
      const merged = mergeDirectDocSnapshot(current.store, opened.envelope.snapshot, { scope: docs.scope, peerLabel: 'телефон' });
      if (!merged.ok) throw new Error(merged.reason);
      const sealed = await encryptDirectDocSnapshot(merged.store, docs.scope, 'windows-device', { code: session.code });
      if (!sealed.ok) throw new Error(sealed.reason);
      const latest = docs.read();
      if (!latest.ok || JSON.stringify(latest.store) !== before) throw new Error('local_changed_during_sync_retry');
      const saved = docs.replaceStore(merged.store);
      if (!saved.ok) throw new Error(saved.reason);
      const replied = await desktop.replyDirectDocSync(payload.requestId, sealed.envelope);
      if (!replied?.ok) throw new Error(replied?.reason || 'reply_failed');
      localSyncNote = `${t.directSyncDone}${merged.summary.imported}${merged.summary.conflicts ? `${t.directSyncConflicts}${merged.summary.conflicts}` : ''}`;
      refreshLocalQueue();
      render();
    } catch (error) {
      await desktop.replyDirectDocSync(payload.requestId, { ok: false, reason: 'sync_refused' }).catch?.(() => {});
      localSyncNote = `${t.directSyncFailed}${error?.message || 'error'}`;
      render();
    } finally {
      directSyncSession = null;
      closeDirectSyncDialog(false);
    }
  }

  function chooseSyncInterface(interfaces, t) {
    if (interfaces.length === 1) return Promise.resolve(interfaces[0]);
    return new Promise(resolve => {
      const overlay = document.createElement('div'); overlay.className = 'sm-phone-code-overlay';
      const card = document.createElement('div'); card.className = 'sm-phone-code-card';
      const title = document.createElement('h4'); title.textContent = t.directSyncButton;
      const hint = document.createElement('p'); hint.textContent = t.syncInterfacePrompt;
      const controls = document.createElement('div'); controls.style.cssText = 'display:flex;flex-direction:column;gap:8px';
      const finish = value => { overlay.remove(); resolve(value); };
      for (const item of interfaces) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'sm-doc-local-new';
        button.textContent = `${item.name} · ${item.address}`; button.addEventListener('click', () => finish(item)); controls.append(button);
      }
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'sm-doc-local-new ghost'; cancel.textContent = t.cancel;
      cancel.addEventListener('click', () => finish(null)); card.append(title, hint, controls, cancel); overlay.append(card); document.body.append(overlay);
    });
  }

  async function startDesktopDirectSync(direction = 'send') {
    const bridge = directSyncDesktopBridge();
    const docs = getLocalDocs();
    const t = getTexts(getLang());
    if (!bridge || !docs) return { ok: false, reason: 'unavailable' };
    const interfaces = await bridge.directDocSyncInterfaces().catch(() => []);
    if (!interfaces.length) {
      localSyncNote = t.directSyncNoInterface;
      render();
      return { ok: false, reason: 'no_interface' };
    }
    const selectedInterface = await chooseSyncInterface(interfaces, t);
    if (!selectedInterface) return { ok: false, reason: 'cancelled' };
    const host = selectedInterface.address;
    const code = makeAccessCode();
    const started = await bridge.startDirectDocSync(host, code);
    if (started?.status !== 'listening') {
      localSyncNote = `${t.directSyncFailed}${started?.reason || started?.status || 'listen_failed'}`;
      render();
      return { ok: false, reason: started?.reason || started?.status };
    }
    directSyncSession = { code, host: started.host, port: started.port, direction };
    if (!directSyncUnsubscribe && typeof bridge.onDirectDocSyncRequest === 'function') {
      directSyncUnsubscribe = bridge.onDirectDocSyncRequest(payload => { void handleDirectSyncRequest(payload); });
    }
    localSyncNote = `${t.directSyncPreparing} ${started.host}:${started.port}`;
    render();
    const pairing = { format: 'smartmaktab.direct-sync-pair.v1', host: started.host, port: started.port, code, direction };
    await showDirectSyncCode(pairing, `${started.host}:${started.port}`, code, t);
    return { ok: true, status: 'listening', host: started.host, port: started.port };
  }

  function promptDirectSyncCode(t, initial = '', endpoint = '') {
    return new Promise(resolve => {
      const overlay = document.createElement('div'); overlay.className = 'sm-phone-code-overlay'; overlay.id = 'smDirectSyncCodePrompt';
      const card = document.createElement('div'); card.className = 'sm-phone-code-card';
      const title = document.createElement('h4'); title.textContent = t.directSyncCodePrompt;
      const hint = document.createElement('p'); hint.textContent = t.directSyncCodeFormatHint;
      const endpointHint = document.createElement('p'); endpointHint.textContent = endpoint ? `${t.directSyncJoin}: ${endpoint}` : '';
      const input = document.createElement('input'); input.type = 'text'; input.inputMode = 'text'; input.autocomplete = 'off';
      input.autocapitalize = 'characters'; input.spellcheck = false; input.maxLength = 11;
      input.placeholder = 'ABC-234-DEF'; input.setAttribute('aria-label', t.directSyncCodePrompt);
      input.style.cssText = 'width:100%;box-sizing:border-box;padding:12px 14px;border:1px solid #9bb9a8;border-radius:10px;font:700 22px/1.2 ui-monospace,monospace;letter-spacing:.08em;text-align:center;text-transform:uppercase';
      const error = document.createElement('p'); error.setAttribute('role', 'alert'); error.style.color = '#b42318';
      const buttons = document.createElement('div'); buttons.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap';
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'sm-doc-local-new ghost'; cancel.textContent = t.cancel;
      const submit = document.createElement('button'); submit.type = 'button'; submit.className = 'sm-doc-local-new'; submit.textContent = t.directSyncJoin;
      let done = false;
      const finish = value => { if (done) return; done = true; overlay.remove(); resolve(value); };
      const format = value => {
        const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 9);
        return raw.match(/.{1,3}/g)?.join('-') || '';
      };
      input.value = format(initial);
      input.addEventListener('input', () => { const formatted = format(input.value); if (input.value !== formatted) input.value = formatted; error.textContent = ''; });
      submit.addEventListener('click', () => {
        const code = normalizeAccessCode(input.value);
        if (!code) { error.textContent = t.directSyncCodeInvalid; input.focus(); return; }
        finish(code);
      });
      cancel.addEventListener('click', () => finish(null));
      input.addEventListener('keydown', event => { if (event.key === 'Enter') submit.click(); if (event.key === 'Escape') finish(null); });
      buttons.append(cancel, submit); card.append(title, endpointHint, hint, input, error, buttons); overlay.append(card); document.body.append(overlay);
      requestAnimationFrame(() => { input.focus(); input.select(); });
    });
  }

  async function scanDirectSyncQr(t, phoneDirection) {
    if (typeof globalThis.BarcodeDetector === 'function' && globalThis.navigator?.mediaDevices?.getUserMedia) {
      const overlay = document.createElement('div');
      overlay.className = 'sm-phone-code-overlay';
      const card = document.createElement('div'); card.className = 'sm-phone-code-card';
      const title = document.createElement('h4'); title.textContent = t.syncScan;
      const video = document.createElement('video'); video.autoplay = true; video.playsInline = true;
      video.style.cssText = 'width:100%;max-height:55vh;object-fit:cover;border-radius:10px;background:#10231c';
      const status = document.createElement('p'); status.textContent = t.syncDirectionHint;
      const close = document.createElement('button'); close.type = 'button'; close.className = 'sm-doc-local-new'; close.textContent = t.syncCameraClose;
      card.append(title, video, status, close); overlay.append(card); document.body.append(overlay);
      let stream = null, stopped = false;
      const finish = value => { stopped = true; stream?.getTracks().forEach(track => track.stop()); overlay.remove(); resolve(value); };
      let resolve;
      const result = new Promise(done => { resolve = done; });
      close.addEventListener('click', () => finish(null));
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        video.srcObject = stream;
        await video.play().catch(() => {});
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        const scan = async () => {
          if (stopped) return;
          try {
            const codes = await detector.detect(video);
            if (codes.length) {
              const parsed = JSON.parse(codes[0].rawValue);
              if (parsed?.format === 'smartmaktab.direct-sync-pair.v1' && privateEndpoint(`${parsed.host}:${parsed.port}`)) {
                const scannedCode = typeof parsed.code === 'string' ? normalizeAccessCode(parsed.code) : null;
                return finish({ ...parsed, code: scannedCode || '' });
              }
            }
          } catch {}
          if (!stopped) requestAnimationFrame(scan);
        };
        requestAnimationFrame(scan);
      } catch {
        status.textContent = t.syncCameraDenied;
        setTimeout(() => finish(null), 1600);
      }
      return result;
    }
    const endpointText = await smPrompt({ title: t.directSyncButton, message: t.syncCameraUnavailable, label: 'IPv4:порт', placeholder: '192.168.42.10:53124', maxLength: 32, required: true, requiredError: t.directSyncFailed, confirmLabel: t.directSyncJoin, cancelLabel: t.cancel });
    const endpoint = privateEndpoint(endpointText);
    if (!endpoint) return null;
    const code = await promptDirectSyncCode(t);
    return code ? { ...endpoint, code, direction: phoneDirection === 'receive' ? 'send' : 'receive' } : null;
  }

  async function joinDesktopDirectSync(phoneDirection = 'receive') {
    const bridge = directSyncPhoneBridge();
    const docs = getLocalDocs();
    const t = getTexts(getLang());
    if (!bridge || !docs) return { ok: false, reason: 'unavailable' };
    const pairing = await scanDirectSyncQr(t, phoneDirection);
    if (!pairing) return { ok: false, reason: 'cancelled' };
    const expectedPhoneDirection = pairing.direction === 'send' ? 'receive' : pairing.direction === 'receive' ? 'send' : '';
    if (phoneDirection !== expectedPhoneDirection) {
      localSyncNote = `${t.directSyncFailed}direction_mismatch`;
      render();
      return { ok: false, reason: 'direction_mismatch' };
    }
    const endpoint = privateEndpoint(`${pairing.host}:${pairing.port}`);
    if (!endpoint) return { ok: false, reason: 'invalid_pairing' };
    const codeInput = await promptDirectSyncCode(t, pairing.code || '', `${endpoint.host}:${endpoint.port}`);
    if (!codeInput) return { ok: false, reason: 'refused' };
    const current = docs.read();
    if (!current.ok) {
      localSyncNote = `${t.directSyncFailed}${current.reason}`;
      render();
      return { ok: false, reason: current.reason };
    }
    const before = JSON.stringify(current.store);
    try {
      localSyncNote = t.directSyncPreparing; render();
      const outgoing = await encryptDirectDocSnapshot(current.store, docs.scope, globalThis.crypto?.randomUUID?.() || `android-${Date.now()}`, { code: codeInput, direction: phoneDirection });
      if (!outgoing.ok) throw new Error(outgoing.reason);
      localSyncNote = t.directSyncTransferring; render();
      let raw;
      let packageSent = false;
      if (phoneDirection === 'send' && typeof bridge.hasOfflinePackageForSync === 'function' &&
          bridge.hasOfflinePackageForSync() && typeof bridge.exchangeDirectSyncBundle === 'function') {
        const includePackage = await smConfirm({ title: t.directSyncButton,
          message: 'Дар хотираи хусусии телефон бастаи ZIP/SIG-и имзошуда ҳаст. Онро дар ҳамин QR-сеанс ба компютер фиристода, дар Windows санҷидан ва марҳилабандӣ кунед?',
          confirmLabel: 'ZIP/SIG-ро ҳам фиристодан', cancelLabel: 'Танҳо ҳуҷҷатҳо' });
        if (includePackage) {
          raw = await bridge.exchangeDirectSyncBundle(endpoint.host, endpoint.port, JSON.stringify(outgoing.envelope), codeInput);
          packageSent = true;
        }
      }
      if (!raw) raw = await bridge.exchangeDirectDocSync(endpoint.host, endpoint.port, JSON.stringify(outgoing.envelope));
      const answer = JSON.parse(raw || '{}');
      if (!answer || answer.ok === false) throw new Error(answer?.reason || 'connection_failed');
      const documentResponse = packageSent ? answer.documents : answer;
      if (!documentResponse || documentResponse.ok === false) throw new Error(documentResponse?.reason || 'connection_failed');
      const opened = await decryptDirectDocSnapshot(documentResponse, docs.scope, codeInput);
      if (!opened.ok) throw new Error(opened.reason);
      const latest = docs.read();
      if (!latest.ok || JSON.stringify(latest.store) !== before) throw new Error('local_changed_during_sync_retry');
      const saved = docs.replaceStore(opened.envelope.snapshot);
      if (!saved.ok) throw new Error(saved.reason);
      const imported = Math.max(0, opened.envelope.snapshot.documents.length - current.store.documents.length);
      const priorConflictIds = new Set(current.store.documents.filter(doc => doc.directSyncConflict).map(doc => doc.id));
      const conflicts = opened.envelope.snapshot.documents.filter(doc => doc.directSyncConflict && !priorConflictIds.has(doc.id)).length;
      const packageStatus = packageSent ? answer.offlinePackage?.status : '';
      const packageNote = packageStatus === 'staged'
        ? (getLang() === 'ru' ? ' ZIP/SIG проверены и подготовлены, но не активированы.' : ' ZIP/SIG санҷида ва омода шуд, вале фаъол нашуд.')
        : packageStatus === 'declined'
          ? (getLang() === 'ru' ? ' ZIP/SIG отклонены на ПК.' : ' ZIP/SIG дар компютер рад шуд.')
          : packageSent ? (getLang() === 'ru' ? ' ZIP/SIG не прошли проверку импорта.' : ' ZIP/SIG аз санҷиши воридот нагузашт.') : '';
      localSyncNote = `${t.directSyncDone}${imported}${conflicts ? `${t.directSyncConflicts}${conflicts}` : ''}${packageNote}`;
      refreshLocalQueue();
      render();
      return { ok: true, status: 'synced', imported, conflicts };
    } catch (error) {
      localSyncNote = `${t.directSyncFailed}${error?.message || 'error'}`;
      render();
      return { ok: false, reason: error?.message || 'error' };
    }
  }

  function closeDirectSyncDialog(stop = false) {
    const overlay = document.getElementById('smDirectSyncDialog');
    if (overlay) {
      overlay.querySelectorAll('.sm-phone-code-value').forEach(node => { node.textContent = ''; });
      overlay.remove();
    }
    if (stop) void directSyncDesktopBridge()?.stopDirectDocSync?.();
    if (directSyncDialogResolve) {
      const resolve = directSyncDialogResolve;
      directSyncDialogResolve = null;
      resolve(false);
    }
  }

  function showDirectSyncCode(pairing, endpoint, code, t) {
    return new Promise(resolve => {
      directSyncDialogResolve = resolve;
      const overlay = document.createElement('div');
      overlay.className = 'sm-phone-code-overlay';
      overlay.id = 'smDirectSyncDialog';
      const card = document.createElement('div');
      card.className = 'sm-phone-code-card';
      const title = document.createElement('h4');
      title.textContent = t.directSyncButton;
      const instructions = document.createElement('p');
      instructions.textContent = t.directSyncCodeHint;
      const qr = document.createElement('canvas');
      qr.id = 'smDirectSyncQr';
      qr.width = 240; qr.height = 240;
      qr.style.cssText = 'display:block;width:min(240px,70vw);height:auto;margin:8px auto;background:white;padding:8px;border-radius:10px';
      const endpointValue = document.createElement('div');
      endpointValue.className = 'sm-phone-code-value'; endpointValue.textContent = endpoint;
      const codeValue = document.createElement('div');
      codeValue.className = 'sm-phone-code-value'; codeValue.textContent = code;
      const close = document.createElement('button');
      close.type = 'button'; close.className = 'sm-doc-local-new'; close.textContent = t.directSyncClose;
      close.addEventListener('click', () => {
        directSyncSession = null; closeDirectSyncDialog(true); localSyncNote = t.directSyncStopped; render();
      });
      card.append(title, instructions, qr, endpointValue, codeValue, close);
      overlay.appendChild(card); document.body.appendChild(overlay);
      try {
        const matrix = qrcode(0, 'M'); matrix.addData(JSON.stringify(pairing)); matrix.make();
        const ctx = qr.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, qr.width, qr.height);
        const count = matrix.getModuleCount(), cell = Math.floor(qr.width / (count + 8)), offset = Math.floor((qr.width - count * cell) / 2);
        ctx.fillStyle = '#10231c';
        for (let row = 0; row < count; row += 1) for (let col = 0; col < count; col += 1) {
          if (matrix.isDark(row, col)) ctx.fillRect(offset + col * cell, offset + row * cell, cell, cell);
        }
      } catch { instructions.textContent = t.directSyncFailed + 'qr_generation_failed'; }
    });
  }

  function chooseSyncDirection(t) {
    return new Promise(resolve => {
      const overlay = document.createElement('div'); overlay.className = 'sm-phone-code-overlay'; overlay.id = 'smSyncDirectionDialog';
      const card = document.createElement('div'); card.className = 'sm-phone-code-card';
      const title = document.createElement('h4'); title.textContent = t.directSyncButton;
      const hint = document.createElement('p'); hint.textContent = t.syncDirectionHint;
      const choices = document.createElement('div'); choices.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
      const send = document.createElement('button'); send.type = 'button'; send.className = 'sm-doc-local-new'; send.textContent = t.syncSendChoice;
      const receive = document.createElement('button'); receive.type = 'button'; receive.className = 'sm-doc-local-new'; receive.textContent = t.syncReceiveChoice;
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'sm-doc-local-new ghost'; cancel.textContent = t.cancel;
      const finish = value => { overlay.remove(); resolve(value); };
      send.addEventListener('click', () => finish('send')); receive.addEventListener('click', () => finish('receive'));
      cancel.addEventListener('click', () => finish(null));
      choices.append(send, receive); card.append(title, hint, choices, cancel); overlay.append(card); document.body.append(overlay);
    });
  }

  async function runSimpleSyncWorkflow() {
    const desktopBridge = directSyncDesktopBridge();
    const phoneBridge = directSyncPhoneBridge();
    const docs = getLocalDocs();
    const t = getTexts(getLang());
    const hasDirect = Boolean(desktopBridge || phoneBridge);
    const hasCloud = Boolean(getLocalSync());
    if (!docs) { localSyncNote = t.localSyncSignIn; render(); return { ok: false, reason: 'no_scope' }; }
    if (!hasDirect && !hasCloud) { localSyncNote = t.directSyncNotSupported; render(); return { ok: false, reason: 'unavailable' }; }
    const direction = await chooseSyncDirection(t);
    if (!direction) return { ok: false, reason: 'cancelled' };
    if (direction === 'send' && !hasDirect && hasCloud) return sendLocalDocuments();
    if (!hasDirect) { localSyncNote = t.directSyncNotSupported; render(); return { ok: false, reason: 'unavailable' }; }
    if (desktopBridge) return startDesktopDirectSync(direction);
    return joinDesktopDirectSync(direction);
  }

  async function sendLocalDocuments() {
    const docs = getLocalDocs();
    const lang = getLang();
    const t = getTexts(lang);
    if (!docs) return { ok: false, status: 'no_scope' };
    const sync = getLocalSync();
    if (!sync) {
      localSyncNote = t.localSyncSignIn;
      render();
      return { ok: false, status: 'no_session' };
    }
    localSyncNote = t.localSyncSending;
    render();
    let result;
    try {
      result = await sync.sendPending();
    } catch (error) {
      localSyncNote = `${t.localSyncFailed}${error?.message || ''}`;
      render();
      return { ok: false, status: 'error', reason: error?.message || 'error' };
    }
    const state = sync.status();
    localSyncNote = state.pending === 0 && state.conflicts === 0
      ? t.localSyncDone
      : `${t.localSyncPending}${state.pending}${state.conflicts ? ` · ${t.localSyncConflictCount}${state.conflicts}` : ''}${state.lastError ? ` · ${t.localSyncFailed}${state.lastError}` : ''}`;
    refreshLocalQueue();
    render();
    return result;
  }

  async function resolveLocalConflict(documentId, choice) {
    const docs = getLocalDocs();
    const lang = getLang();
    const t = getTexts(lang);
    if (!docs) return;
    const sync = getLocalSync();
    // With an account, the choice is recorded on the server as well, and the version the person
    // kept still has to be sent. Offline, the choice is kept here and the text stays queued.
    if (sync) {
      const result = await sync.resolveConflict({ documentId, choice });
      if (!result.ok && result.status === 'network_error') {
        localSyncNote = `${t.localSyncFailed}${result.reason || ''}`;
        render();
        return;
      }
      if (!result.ok) { void smAlert({ title: t.errorTitle, message: localSaveError(lang, result.reason || result.status) }); return; }
      localSyncNote = result.status === 'kept_server' ? t.localSyncDone : t.localSyncPending + (sync.status().pending || 0);
      refreshLocalQueue();
      render();
      return;
    }
    const result = docs.resolveConflict({ documentId, choice });
    if (!result.ok) { void smAlert({ title: t.errorTitle, message: localSaveError(lang, result.reason) }); return; }
    render();
  }

  async function recoverLocalDeletedDocument(documentId) {
    const docs = getLocalDocs();
    const lang = getLang();
    const t = getTexts(lang);
    if (!docs) return;
    const sync = getLocalSync();
    if (sync) {
      const result = await sync.recoverDeletedDocument(documentId);
      if (!result.ok && result.localRecovered) {
        localSyncNote = `${t.localRecoverSavedOffline} (${result.reason || ''})`;
        refreshLocalQueue();
        render();
        return;
      }
      if (!result.ok) {
        await smAlert({ title: t.errorTitle, message: localSaveError(lang, result.reason || result.status) });
        return;
      }
      localSyncNote = t.localRecoverDone;
      refreshLocalQueue();
      render();
      return;
    }
    const localResult = docs.reidentifyDeletedDocument({ documentId });
    if (!localResult.ok) {
      await smAlert({ title: t.errorTitle, message: localSaveError(lang, localResult.reason) });
      return;
    }
    localSyncNote = t.localRecoverSavedOffline;
    refreshLocalQueue();
    render();
  }

  async function discardLocalDeletedDocument(documentId) {
    const docs = getLocalDocs();
    const lang = getLang();
    const t = getTexts(lang);
    if (!docs) return;
    const doc = docs.documents().find(item => item.id === documentId);
    if (!doc) return;
    const ok = await smConfirm({
      title: t.localDiscardDeleted,
      message: t.localDiscardDeletedConfirm,
      confirmLabel: t.localDiscardDeleted,
      cancelLabel: t.cancel,
      danger: true,
    });
    if (!ok) return;
    const sync = getLocalSync();
    const result = sync
      ? sync.discardDeletedDocument(documentId, { expectedRevision: doc.revision })
      : docs.deleteDocument(documentId);
    if (!result.ok) {
      await smAlert({
        title: t.errorTitle,
        message: result.reason === 'local_version_changed' ? t.localDeletedEdited : localSaveError(lang, result.reason || result.status),
      });
      render();
      return;
    }
    refreshLocalQueue();
    render();
  }

  // What still has to go to the cloud, counted from the local store only. Nothing is sent
  // here: the plan is a statement, not an action.
  // What the pane counts as waiting. It is the same list the sender uses, so the counter and
  // the button can never disagree: a document the account never had, or one whose text changed
  // since the account last acknowledged it. A document with an unresolved conflict is counted
  // separately — it is not sent until a person chooses, so it must not inflate the queue.
  function localSyncState() {
    const docs = getLocalDocs();
    if (!docs) return { pending: 0, conflicts: 0, deletedOnServer: 0 };
    try {
      const sync = getLocalSync();
      if (sync) return sync.status();
      const state = docs.read();
      if (!state.ok) return { pending: 0, conflicts: 0, deletedOnServer: 0 };
      const documents = state.store.documents;
      const conflicts = documents.filter(doc => doc.conflict && !doc.conflict.resolvedAt).length;
      const deletedOnServer = documents.filter(doc => doc.serverDeleted && !doc.serverDeleted.resolvedAt).length;
      const pending = documents
        .filter(doc => !(doc.conflict && !doc.conflict.resolvedAt))
        .filter(doc => !(doc.serverDeleted && !doc.serverDeleted.resolvedAt))
        .filter(doc => !doc.remoteId || doc.contentHash !== doc.remoteHash || typeof doc.remoteTitle !== 'string' || doc.title !== doc.remoteTitle).length;
      return { pending, conflicts, deletedOnServer };
    } catch {
      return { pending: 0, conflicts: 0, deletedOnServer: 0 };
    }
  }

  function localPendingCount() {
    return localSyncState().pending;
  }

  function renderLocalPane(host, t, lang) {
    if (localError || !getLocalDocs()) {
      const p = document.createElement('p');
      p.className = 'sm-doc-empty';
      p.id = 'smLocalDocsError';
      p.textContent = localError || t.signInHint;
      host.appendChild(p);
      return;
    }
    const docs = getLocalDocs();
    const state = docs.read();
    if (!state.ok) {
      // A store that cannot be read is never shown as an empty one: saying "no documents"
      // here would invite a save that overwrites somebody's work.
      const p = document.createElement('p');
      p.className = 'sm-doc-empty';
      p.id = 'smLocalDocsError';
      p.textContent = localSaveError(lang, state.reason);
      host.appendChild(p);
      return;
    }

    const head = document.createElement('div');
    head.className = 'sm-doc-local-head';
    const newDoc = document.createElement('button');
    newDoc.type = 'button';
    newDoc.className = 'sm-doc-local-new';
    newDoc.id = 'smLocalNewDoc';
    newDoc.textContent = t.localNewDoc;
    newDoc.addEventListener('click', () => { void createLocalDocument(); });
    const newFolder = document.createElement('button');
    newFolder.type = 'button';
    newFolder.className = 'sm-doc-local-new ghost';
    newFolder.id = 'smLocalNewFolder';
    newFolder.textContent = t.createFolder;
    newFolder.addEventListener('click', () => { void createLocalFolder(); });
    head.append(newFolder, newDoc);
    host.appendChild(head);

    // Native users launch sync from the always-visible top-bar shortcut. The local-pane button
    // remains only as a browser fallback for cloud sync.
    const syncState = localSyncState();
    const waiting = syncState.pending;
    const syncBar = document.createElement('div');
    syncBar.className = 'sm-doc-local-sync';
    syncBar.id = 'smLocalSyncBar';
    const desktopBridge = directSyncDesktopBridge();
    const phoneBridge = directSyncPhoneBridge();
    const direct = document.createElement('button');
    direct.type = 'button';
    direct.className = 'sm-doc-local-new sync';
    direct.id = 'smDirectDocSync';
    direct.dataset.platform = desktopBridge ? 'desktop' : phoneBridge ? 'phone' : 'unsupported';
    direct.textContent = desktopBridge ? t.directSyncPcButton : phoneBridge ? t.directSyncPhoneButton : t.directSyncButton;
    direct.title = direct.textContent;
    direct.addEventListener('click', () => { void runSimpleSyncWorkflow(); });
    if (!desktopBridge && !phoneBridge) syncBar.appendChild(direct);

    if (localSyncNote || waiting > 0) {
      const note = document.createElement('p');
      note.className = 'sm-doc-local-sync-note';
      note.id = 'smLocalSyncNote';
      // Without a session the reason is said plainly instead of leaving a dead button.
      note.textContent = localSyncNote || (getLocalSync() ? `${t.localPending}${waiting}` : t.localSyncSignIn);
      note.dataset.state = getLocalSync() ? (localSyncNote ? 'info' : 'pending') : 'no-session';
      syncBar.appendChild(note);
      if ([t.localSyncSending, t.directSyncPreparing, t.directSyncTransferring].includes(localSyncNote)) {
        const progress = document.createElement('progress'); progress.className = 'sm-doc-sync-progress';
        progress.id = 'smLocalSyncProgress'; progress.max = 100; progress.setAttribute('aria-label', localSyncNote);
        syncBar.appendChild(progress);
      }
    }
    if (syncBar.childNodes.length) host.appendChild(syncBar);

    const folders = docs.folders();
    if (folders.length) {
      const box = document.createElement('div');
      box.className = 'sm-doc-local-folders';
      box.id = 'smLocalFolders';
      for (const folder of folders) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `sm-doc-local-folder${activeLocalFolder === folder.id ? ' active' : ''}`;
        row.dataset.folderId = folder.id;
        const count = docs.contents(folder.id).length;
        row.innerHTML = `${smIcon('folder', 14)}<span>${escapeHtml(folder.name)}</span><b>${count}</b>`;
        row.addEventListener('click', () => {
          activeLocalFolder = activeLocalFolder === folder.id ? '' : folder.id;
          render();
        });
        box.appendChild(row);
      }
      const root = document.createElement('button');
      root.type = 'button';
      root.className = `sm-doc-local-folder${activeLocalFolder === '' ? ' active' : ''}`;
      root.dataset.localRoot = '1';
      root.textContent = lang === 'ru' ? 'Все документы' : 'Ҳамаи ҳуҷҷатҳо';
      root.addEventListener('click', () => { activeLocalFolder = ''; render(); });
      box.appendChild(root);
      host.appendChild(box);
    }

    const pending = localPendingCount();
    if (pending > 0) {
      const note = document.createElement('p');
      note.className = 'sm-doc-local-pending';
      note.id = 'smLocalPending';
      note.textContent = `${t.localPending}${pending}`;
      host.appendChild(note);
    }

    const items = docs.contents(activeLocalFolder);
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'sm-doc-empty';
      p.id = 'smLocalEmpty';
      p.textContent = t.localEmpty;
      host.appendChild(p);
      return;
    }
    const list = document.createElement('div');
    list.className = 'sm-doc-local-list';
    list.id = 'smLocalList';
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'sm-doc-local-row';
      row.dataset.docId = item.id;
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'sm-doc-local-open';
      open.dataset.openDoc = item.id;
      open.innerHTML = `${smIcon('doc', 14)}<span>${escapeHtml(item.title)}</span>`;
      open.addEventListener('click', () => { void openLocalDocument(item.id); });
      const meta = document.createElement('span');
      meta.className = 'sm-doc-local-meta';
      // The truth about this document, in one word: only here, or already sent.
      meta.textContent = item.hasConflict
        ? t.localConflict
        : item.hasServerDeleted
          ? t.localServerDeletedBadge
          : (item.localOnly ? t.localOnly : t.localSaved);
      meta.dataset.state = item.hasConflict
        ? 'conflict'
        : item.hasServerDeleted
          ? 'deleted'
          : (item.localOnly ? 'local' : 'synced');
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'sm-doc-local-delete';
      del.title = t.localDelete;
      del.setAttribute('aria-label', t.localDelete);
      del.innerHTML = smIcon('x', 13);
      del.addEventListener('click', () => { void deleteLocalDocument(item.id); });
      row.append(open, meta, del);
      list.appendChild(row);
      if (item.hasConflict) {
        // Both texts are already kept as versions. This only records the person's choice,
        // and the other text stays in the history either way.
        const choiceBox = document.createElement('div');
        choiceBox.className = 'sm-doc-local-choice';
        choiceBox.dataset.conflictFor = item.id;
        const note = document.createElement('p');
        note.className = 'sm-doc-local-choice-note';
        note.textContent = t.localConflictNote;
        const keepLocal = document.createElement('button');
        keepLocal.type = 'button';
        keepLocal.className = 'sm-doc-local-new ghost';
        keepLocal.dataset.resolve = 'local';
        keepLocal.textContent = t.localKeepLocal;
        keepLocal.addEventListener('click', () => resolveLocalConflict(item.id, 'local'));
        const keepRemote = document.createElement('button');
        keepRemote.type = 'button';
        keepRemote.className = 'sm-doc-local-new';
        keepRemote.dataset.resolve = 'remote';
        keepRemote.textContent = t.localKeepRemote;
        keepRemote.addEventListener('click', () => resolveLocalConflict(item.id, 'remote'));
        choiceBox.append(note, keepLocal, keepRemote);
        list.appendChild(choiceBox);
      } else if (item.hasServerDeleted) {
        const deletedBox = document.createElement('div');
        deletedBox.className = 'sm-doc-local-choice';
        deletedBox.dataset.serverDeletedFor = item.id;
        const note = document.createElement('p');
        note.className = 'sm-doc-local-choice-note';
        note.textContent = t.localServerDeletedNote;
        const recoverBtn = document.createElement('button');
        recoverBtn.type = 'button';
        recoverBtn.className = 'sm-doc-local-new';
        recoverBtn.dataset.recoverDeleted = 'new';
        recoverBtn.textContent = t.localRecoverAsNew;
        recoverBtn.addEventListener('click', () => { void recoverLocalDeletedDocument(item.id); });
        const discardBtn = document.createElement('button');
        discardBtn.type = 'button';
        discardBtn.className = 'sm-doc-local-new ghost';
        discardBtn.dataset.recoverDeleted = 'discard';
        discardBtn.textContent = t.localDiscardDeleted;
        discardBtn.addEventListener('click', () => { void discardLocalDeletedDocument(item.id); });
        deletedBox.append(note, recoverBtn, discardBtn);
        list.appendChild(deletedBox);
      }
    }
    host.appendChild(list);
  }

  function renderContentPane(host, t, lang) {
    host.replaceChildren();
    // The local tab never depends on the cloud request: a cloud failure is not shown there,
    // and a person's own documents stay reachable with no internet.
    if (activeTab === 'local') {
      renderLocalPane(host, t, lang);
      return;
    }
    if (loadError) {
      const err = document.createElement('p');
      err.className = 'sm-doc-empty';
      err.textContent = loadError;
      host.appendChild(err);
      return;
    }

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
      // Recent documents quick strip when not searching
      if (!needle) {
        const recentIds = getRecentDocIds();
        const recentTpls = recentIds.map(id => tplById.get(id)).filter(Boolean);
        if (recentTpls.length) {
          const recBox = document.createElement('div');
          recBox.className = 'sm-doc-recent';
          const recHead = document.createElement('div');
          recHead.className = 'sm-doc-recent-head';
          recHead.innerHTML = `<span>${smIcon('history', 13)}<b>${escapeHtml(t.recentTitle)}</b></span>`;
          const clr = document.createElement('button');
          clr.type = 'button';
          clr.className = 'sm-doc-recent-clear';
          clr.textContent = t.clearRecent;
          clr.addEventListener('click', () => {
            clearRecentDocs();
            renderContentPane(host, t, lang);
          });
          recHead.appendChild(clr);
          recBox.appendChild(recHead);
          for (const rt of recentTpls) {
            recBox.appendChild(renderFileRow(rt, null, false, true));
          }
          host.appendChild(recBox);
        }
      }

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
          subSum.textContent = `${sTitle} (${files.length})`;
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
        sum.innerHTML = `<span class="sm-doc-cat-title">${smIcon(resolveCategoryIconName(cat.icon), 15)}<span>${escapeHtml(cTitle)}</span></span><span class="sm-doc-cat-meta"><span class="sm-doc-count-pill">${catFileTotal}</span></span>`;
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
    // Offline, a folder is created here; online, the cloud is asked as before.
    createBtn.addEventListener('click', () => { void (hasSession ? handleCreateFolder() : createLocalFolder()); });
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

  // The same two-choice flow is reachable from the permanent top-bar shortcut.
  document.addEventListener('sm:launch-direct-sync', () => { void runSimpleSyncWorkflow(); });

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

  // Expose searchable catalog for Global Quick Search (Ctrl+K)
  if (typeof window !== 'undefined') {
    window.__smDocSidebarApi = {
      isMobileOpen: () => mobileOpen,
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
