import {
  DEFAULT_PAGE_MARGINS_MM,
  TEMPLATE_AUTOFILL_TAGS,
  compressDocPayload,
  escapeHtml,
  htmlToPlainText,
  normalizePageMargins,
  sanitizeDocHtml,
} from './doc-template-engine.mjs';
import { smConfirm } from './sm-dialog.mjs';
import {
  checkAliyaPurchaseAccess,
  fetchRoleScopedAliyaContext,
  showAliyaPurchaseGateDialog,
} from './aliya-school-assistant.mjs';
import { ensureWordAliyaStyles, mountWordAliyaPanel } from './aliya-word-assistant.mjs';
import { downloadBytes } from './reader-doc-export.mjs';
import { smIcon, setBtnLoading } from './sm-icons.mjs';

const TAJIK_LETTERS = ['Ғ', 'ғ', 'Ӣ', 'ӣ', 'Қ', 'қ', 'Ӯ', 'ӯ', 'Ҳ', 'ҳ', 'Ҷ', 'ҷ'];
const THEME_STORAGE_KEY = 'smartmaktab.editor.theme';

const WORD_CSS = `
.sm-we-root{--we-bg:#edf4f0;--we-surface:#ffffff;--we-surface-2:#f5faf7;--we-border:#c8ddd1;--we-text:#152e24;--we-muted:#4b6358;--we-accent:#0f6248;--we-accent-soft:#e6f4ed;--we-sheet-bg:#ffffff;--we-sheet-fg:#111827;--we-tbl-border:#334155;--we-th-bg:#eef5f1;--we-ruler-bg:#f5faf7;--we-ruler-fg:#4b6358;--we-status-bg:#0f6248;--we-status-fg:#ffffff;display:flex;flex-direction:column;background:var(--we-bg);border:1px solid var(--we-border);border-radius:12px;overflow:hidden;font-family:var(--font-sans,'Segoe UI',system-ui,-apple-system,sans-serif);color:var(--we-text)}
.sm-we-root.night,.sm-we-modal.night,.sm-we-modal.night .sm-we-root{--we-bg:#0f1714;--we-surface:#16241f;--we-surface-2:#1c2e27;--we-border:#314d41;--we-text:#ebf6ef;--we-muted:#9fbdb0;--we-accent:#9ce2bd;--we-accent-soft:#213a30;--we-sheet-bg:#192822;--we-sheet-fg:#ebf6ef;--we-tbl-border:#3f5e50;--we-th-bg:#21362d;--we-ruler-bg:#14211c;--we-ruler-fg:#9fbdb0;--we-status-bg:#13201b;--we-status-fg:#ebf6ef}
.sm-we-modal{position:fixed;inset:0;z-index:12000;background:var(--we-bg,#edf4f0);display:flex;flex-direction:column;height:100dvh;width:100vw;color:var(--we-text,#152e24);font-family:var(--font-sans,'Segoe UI',system-ui,-apple-system,sans-serif)}
.sm-we-local-note{margin-left:auto;margin-right:8px;font-size:11.5px;color:#0f766e;background:#e6f4ef;border:1px solid #b7dcd0;border-radius:999px;padding:3px 9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46%}
.sm-we-topbar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 16px;background:linear-gradient(135deg,#0f6248,#157355);color:#fff;flex-wrap:wrap;box-shadow:0 2px 8px rgba(15,46,34,.18);z-index:2}
.sm-we-modal.night .sm-we-topbar{background:#14231d;border-bottom:1px solid #314d41}
.sm-we-modal.pdf-mode .sm-we-topbar{background:linear-gradient(135deg,#184f3d,#20634d)}
.sm-we-modal.pdf-mode{--we-status-bg:#184f3d;--we-status-fg:#ffffff}
.sm-we-modal.pdf-mode.night{--we-status-bg:#13201b;--we-status-fg:#ebf6ef}
.sm-we-modal.pdf-mode.night .sm-we-topbar{background:#14231d;border-bottom:1px solid #314d41}
.sm-we-title-wrap{display:flex;align-items:center;gap:9px;min-width:0;flex:1}
.sm-we-app-icon{width:28px;height:28px;border-radius:7px;background:#ffffff;color:#0f6248;font-weight:900;font-size:15px;display:inline-grid;place-items:center;flex:none;letter-spacing:-.02em;box-shadow:0 1px 3px rgba(0,0,0,.18)}
.sm-we-modal.pdf-mode .sm-we-app-icon{color:#184f3d;font-size:10.5px;width:32px}
.sm-we-doc-title{font-size:14.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0;color:#fff}
.sm-we-badge{font-size:11px;padding:2px 9px;border-radius:999px;background:rgba(255,255,255,.18);color:#fff;font-weight:600;white-space:nowrap}
.sm-we-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.sm-we-topbtn{border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.13);color:#fff;border-radius:8px;padding:5px 11px;font-size:12.5px;font-weight:600;cursor:pointer;font-family:inherit;display:inline-flex;align-items:center;gap:5px;transition:background .12s,transform .12s}
.sm-we-topbtn:hover{background:rgba(255,255,255,.24)}
.sm-we-topbtn:active{transform:translateY(1px)}
.sm-we-topbtn.primary{background:#ffffff;border-color:#ffffff;color:#0f6248;font-weight:700}
.sm-we-topbtn.primary:hover{background:#e6f4ed}
.sm-we-modal.night .sm-we-topbtn.primary{background:#246b53;border-color:#3a8b6f;color:#ffffff}
.sm-we-topbtn.print{background:#f59e0b;border-color:#d97706;color:#111827}
.sm-we-topbtn.print:hover{background:#d97706;color:#fff}
.sm-we-topbtn.theme{background:rgba(10,28,20,.26);border-color:rgba(255,255,255,.32)}
.sm-we-topbtn:disabled{opacity:.55;cursor:not-allowed}
.sm-we-topbtn.is-loading::before{content:'';width:13px;height:13px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:sm-spin .65s linear infinite;flex-shrink:0}
@media (max-width:720px){
  .sm-we-topbar{padding:7px 10px;gap:6px}
  .sm-we-doc-title{font-size:13px;max-width:46vw}
  .sm-we-topbtn{padding:5px 8px;font-size:11.5px}
  .sm-we-ribbon{overflow-x:auto;flex-wrap:nowrap;scrollbar-width:thin}
  .sm-we-group{flex-shrink:0}
  .sm-we-workspace{padding:10px 6px 24px}
}

.sm-we-tabs-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 12px;background:var(--we-surface);border-bottom:1px solid var(--we-border);font-size:12.5px}
.sm-we-tabs{display:flex;align-items:center;gap:2px}
.sm-we-tab{border:0;background:transparent;color:var(--we-muted);padding:7px 14px 6px;font-size:12.5px;font-weight:600;cursor:pointer;border-bottom:2.5px solid transparent;transition:color .12s,border-color .12s}
.sm-we-tab:hover{color:var(--we-text)}
.sm-we-tab.active{color:var(--we-accent);border-bottom-color:var(--we-accent);background:var(--we-surface-2)}
.sm-we-page-pill{font-size:11.5px;color:var(--we-muted);font-weight:600;padding:3px 8px;border-radius:6px;background:var(--we-surface-2);border:1px solid var(--we-border)}

.sm-we-ribbon{display:flex;flex-wrap:wrap;align-items:stretch;gap:4px;padding:6px 12px;background:var(--we-surface);border-bottom:1px solid var(--we-border);min-height:54px}
.sm-we-group{display:inline-flex;flex-direction:column;justify-content:space-between;gap:2px;padding:0 9px 0 3px;border-right:1px solid var(--we-border)}
.sm-we-group:last-child{border-right:0}
.sm-we-group[hidden]{display:none !important}
.sm-we-group-controls{display:flex;align-items:center;gap:3px;flex-wrap:wrap}
.sm-we-group-label{font-size:10px;color:var(--we-muted);text-align:center;line-height:1.1;user-select:none}
.sm-we-btn{border:1px solid transparent;background:transparent;color:var(--we-text);border-radius:5px;min-width:28px;height:28px;padding:0 7px;font-size:13px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:4px}
.sm-we-btn:hover{background:var(--we-accent-soft);border-color:var(--we-border)}
.sm-we-btn.active{background:var(--we-accent-soft);border-color:var(--we-accent);color:var(--we-accent)}
.sm-we-select{height:28px;border:1px solid var(--we-border);border-radius:5px;background:var(--we-surface-2);color:var(--we-text);font-size:12.5px;padding:0 6px;font-family:'Segoe UI',system-ui,-apple-system,sans-serif}
.sm-we-color{width:28px;height:28px;padding:2px;border:1px solid var(--we-border);border-radius:5px;background:var(--we-surface-2);cursor:pointer}

.sm-we-tajik-bar{display:flex;align-items:center;gap:4px;padding:4px 12px;background:var(--we-surface-2);border-bottom:1px solid var(--we-border);flex-wrap:wrap}
.sm-we-tajik-label{font-size:11.5px;color:var(--we-muted);font-weight:600;margin-right:4px}
.sm-we-tj-btn{border:1px solid var(--we-border);background:var(--we-surface);color:var(--we-text);border-radius:5px;min-width:27px;height:25px;font-size:13px;font-weight:700;cursor:pointer}
.sm-we-tj-btn:hover{background:var(--we-accent-soft);border-color:var(--we-accent)}
.sm-we-tags-bar{display:flex;align-items:center;gap:6px;padding:5px 12px;background:var(--we-accent-soft);border-bottom:1px solid var(--we-border);flex-wrap:wrap}

.sm-we-workspace{flex:1;overflow:auto;padding:18px 18px 34px;display:flex;flex-direction:column;align-items:center;position:relative;background:var(--we-bg);scroll-behavior:smooth}
.sm-we-sheet-wrap{position:relative;transform-origin:top center;transition:transform .2s cubic-bezier(.22,1,.36,1);display:flex;flex-direction:column;align-items:center}
.sm-we-stage-grid{display:grid;grid-template-columns:22px auto 22px;grid-template-rows:22px auto 22px;gap:0;align-items:stretch;justify-items:stretch}
.sm-we-stage-grid.rulers-hidden{grid-template-columns:0px auto 0px;grid-template-rows:0px auto 0px}
.sm-we-stage-grid.rulers-hidden .sm-we-ruler-h,.sm-we-stage-grid.rulers-hidden .sm-we-ruler-v,.sm-we-stage-grid.rulers-hidden .sm-we-ruler-corner{display:none !important}
.sm-we-ruler-corner{width:22px;height:22px;background:var(--we-ruler-bg);border:1px solid var(--we-border);display:grid;place-items:center;font-size:8.5px;font-weight:700;color:var(--we-ruler-fg);user-select:none;box-sizing:border-box;opacity:.9}
.sm-we-ruler-h,.sm-we-ruler{position:relative;height:22px;background:#ffffff;border:1px solid var(--we-border);user-select:none;box-sizing:border-box;overflow:visible;font-family:'Segoe UI',system-ui,monospace;color:var(--we-ruler-fg);touch-action:none}
.sm-we-modal.night .sm-we-ruler-h,.sm-we-modal.night .sm-we-ruler,.sm-we-modal.night .sm-we-ruler-v{background:#1e293b}
.sm-we-ruler-h.is-top{border-bottom:0}
.sm-we-ruler-h.is-bottom{border-top:0}
.sm-we-ruler-v{position:relative;width:22px;background:#ffffff;border:1px solid var(--we-border);user-select:none;box-sizing:border-box;overflow:visible;font-family:'Segoe UI',system-ui,monospace;color:var(--we-ruler-fg);touch-action:none}
.sm-we-ruler-v.is-left{border-right:0}
.sm-we-ruler-v.is-right{border-left:0}
.sm-we-ruler-margin-zone{position:absolute;background:var(--we-ruler-bg,#e2e8f0);pointer-events:none;opacity:.92}
.sm-we-modal.night .sm-we-ruler-margin-zone{background:#0f172a;opacity:.85}
.sm-we-ruler-ticks{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.sm-we-rtick-h{position:absolute;bottom:0;width:1px;background:var(--we-ruler-fg);opacity:.48}
.sm-we-ruler-h.is-bottom .sm-we-rtick-h{bottom:auto;top:0}
.sm-we-rtick-h.is-cm{height:9px;opacity:.82}
.sm-we-rtick-h.is-half{height:6px;opacity:.62}
.sm-we-rtick-h.is-mm{height:3.5px;opacity:.36}
.sm-we-rlbl-h{position:absolute;top:1px;transform:translateX(-50%);font-size:9px;font-weight:700;line-height:1;color:var(--we-ruler-fg);opacity:.9}
.sm-we-ruler-h.is-bottom .sm-we-rlbl-h{top:auto;bottom:1px}
.sm-we-rtick-v{position:absolute;right:0;height:1px;background:var(--we-ruler-fg);opacity:.48}
.sm-we-ruler-v.is-right .sm-we-rtick-v{right:auto;left:0}
.sm-we-rtick-v.is-cm{width:9px;opacity:.82}
.sm-we-rtick-v.is-half{width:6px;opacity:.62}
.sm-we-rtick-v.is-mm{width:3.5px;opacity:.36}
.sm-we-rlbl-v{position:absolute;left:2px;transform:translateY(-50%);font-size:8.5px;font-weight:700;line-height:1;color:var(--we-ruler-fg);opacity:.9}
.sm-we-ruler-v.is-right .sm-we-rlbl-v{left:auto;right:2px}
.sm-we-ruler-handle{position:absolute;z-index:8;background:var(--we-accent,#185abd);border:1.5px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,.32);transition:transform .12s ease,background .12s ease}
.sm-we-ruler-handle:hover,.sm-we-ruler-handle.dragging{background:#0f6248;transform:scale(1.16)}
.sm-we-ruler-h .sm-we-ruler-handle{top:1px;bottom:1px;width:7px;margin-left:-3.5px;border-radius:3px;cursor:ew-resize}
.sm-we-ruler-h .sm-we-ruler-handle.is-indent{top:0;bottom:auto;height:10px;width:10px;margin-left:-5px;border-radius:2px 2px 50% 50%;background:#0ea5e9;cursor:ew-resize}
.sm-we-ruler-v .sm-we-ruler-handle{left:1px;right:1px;height:7px;margin-top:-3.5px;border-radius:3px;cursor:ns-resize}
.sm-we-sheet-cell{position:relative;display:flex}
.sm-we-guide-line{position:absolute;z-index:15;pointer-events:none;display:none}
.sm-we-guide-line.is-v{top:0;bottom:0;border-left:1.5px dashed #185abd}
.sm-we-guide-line.is-h{left:0;right:0;border-top:1.5px dashed #185abd}
.sm-we-guide-tip{position:fixed;z-index:13500;pointer-events:none;display:none;background:#0f172a;color:#fff;font-family:'Segoe UI',system-ui,sans-serif;font-size:11.5px;font-weight:700;padding:4px 9px;border-radius:6px;box-shadow:0 6px 16px rgba(0,0,0,.28)}
.sm-we-modal{animation:smWeModalIn .2s cubic-bezier(.22,1,.36,1)}
@keyframes smWeModalIn{from{opacity:0;transform:scale(.988)}to{opacity:1;transform:scale(1)}}
.sm-we-btn,.sm-we-tj-btn,.sm-we-select{transition:background .15s ease,border-color .15s ease,color .15s ease,transform .12s ease}
.sm-we-btn:active,.sm-we-tj-btn:active{transform:scale(.96)}
.sm-we-sheet{position:relative;background:var(--we-sheet-bg);box-shadow:0 10px 32px rgba(15,23,42,.22);box-sizing:border-box;outline:none;color:var(--we-sheet-fg);font-family:'Times New Roman',Georgia,serif;font-size:14pt;line-height:1.35;overflow-wrap:break-word;user-select:text;border:1px solid var(--we-border);transition:padding .08s ease}
.sm-we-sheet p{margin:0 0 6pt}
.sm-we-sheet h1{font-size:18pt;margin:0 0 8pt;font-weight:700}
.sm-we-sheet h2{font-size:15pt;margin:0 0 6pt;font-weight:700}
.sm-we-sheet h3{font-size:14pt;margin:0 0 5pt;font-weight:700}
.sm-we-sheet table{width:100%;border-collapse:collapse;margin:6pt 0}
.sm-we-sheet td,.sm-we-sheet th{border:1px solid var(--we-tbl-border);padding:4pt 6pt;vertical-align:top;min-width:24px}
.sm-we-sheet th{background:var(--we-th-bg);font-weight:700}
.sm-we-sheet hr.sm-page-break{border:0;border-top:2px dashed #94a3b8;margin:14pt 0;page-break-before:always;break-before:page}
.sm-we-sheet .sm-doc-field{background:rgba(37,99,235,.12);border-bottom:1.5px dashed #3b82f6;padding:0 3px;border-radius:3px;min-width:24px;display:inline-block}
.sm-we-sheet .sm-doc-field:focus{outline:2px solid #3b82f6;background:rgba(37,99,235,.22)}
.sm-we-sheet .sm-doc-autofilled{border-bottom:1px dotted rgba(59,130,246,.4)}
.sm-we-privacy-veil{position:fixed;inset:0;z-index:30;background:rgba(15,23,42,.94);color:#fff;display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;font-family:'Segoe UI',system-ui,sans-serif}
.sm-we-privacy-veil.active{display:flex}
.sm-we-statusbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:5px 14px;background:var(--we-status-bg);color:var(--we-status-fg);font-size:12px;flex-wrap:wrap}
.sm-we-statusbar .sm-we-btn{color:#ffffff;border-color:rgba(255,255,255,.26)}
.sm-we-statusbar .sm-we-btn:hover{background:rgba(255,255,255,.16)}
.sm-we-toast{position:fixed;bottom:48px;left:50%;transform:translateX(-50%);z-index:13000;background:#0f172a;color:#fff;padding:8px 14px;border-radius:8px;font-family:'Segoe UI',system-ui,sans-serif;font-size:12.5px;box-shadow:0 8px 20px rgba(0,0,0,.28)}
.sm-we-table-pop{position:relative;display:inline-block}
.sm-we-popover{position:absolute;top:34px;left:0;z-index:50;background:var(--we-surface);color:var(--we-text);border:1px solid var(--we-border);border-radius:10px;padding:10px;box-shadow:0 10px 26px rgba(15,23,42,.24);min-width:220px;font-size:12.5px;display:flex;flex-direction:column;gap:8px}
.sm-we-popover label{display:flex;align-items:center;justify-content:space-between;gap:8px}
.sm-we-popover input{width:64px;padding:4px 6px;border:1px solid var(--we-border);border-radius:6px;background:var(--we-surface-2);color:var(--we-text)}
.sm-we-strict-block{margin:auto;max-width:480px;background:var(--we-surface,#fff);color:var(--we-text,#0f172a);border:1px solid var(--we-border,#cbd5e1);border-radius:14px;padding:24px;text-align:center;box-shadow:0 12px 32px rgba(15,23,42,.18)}

/* Protected read-only & printable PDF viewer */
.sm-pdf-pages{display:flex;flex-direction:column;align-items:center;gap:16px;width:100%;max-width:980px}
.sm-pdf-page-card{background:#fff;box-shadow:0 8px 26px rgba(15,23,42,.24);border-radius:4px;overflow:hidden;position:relative;user-select:none}
.sm-pdf-page-card canvas{display:block;max-width:100%;height:auto;pointer-events:none}
.sm-we-modal.night .sm-pdf-page-card canvas{filter:brightness(.88) contrast(.96)}
.sm-pdf-page-num{position:absolute;bottom:8px;right:10px;background:rgba(15,23,42,.68);color:#fff;font-size:11px;padding:2px 8px;border-radius:999px;pointer-events:none}
.sm-pdf-loading{margin:40px auto;text-align:center;color:var(--we-muted);font-size:14px}

/* Compact phone layout only. Keep the A4 geometry for export and printing. */
@media (max-width:720px){
  .sm-we-root{min-width:0;min-height:0}
  .sm-we-root>*{min-width:0}
  .sm-we-tabs,.sm-we-ribbon,.sm-we-tajik-bar,.sm-we-tags-bar{overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch}
  .sm-we-topbar{padding:5px 8px}
  .sm-we-actions{gap:4px}
  .sm-we-tabs-row{min-width:0;overflow-x:auto;padding:0 6px}
  .sm-we-page-pill{white-space:nowrap}
  .sm-we-ribbon{flex-wrap:nowrap;overflow-x:auto;padding:4px 6px;min-height:0}
  .sm-we-group{flex-shrink:0}
  .sm-we-tajik-bar,.sm-we-tags-bar{flex-wrap:nowrap;overflow-x:auto;padding:3px 6px}
  .sm-we-tajik-bar>*,.sm-we-tags-bar>*{flex-shrink:0}
  .sm-we-workspace{display:block;min-height:0;padding:8px 6px 24px;overscroll-behavior:contain}
  .sm-we-sheet-wrap{width:max-content;margin:0 auto;transform:none!important;transition:none}
  .sm-we-statusbar{padding:3px 8px;gap:4px;font-size:11px}
}

@media screen and (max-width:820px){
  .sm-we-tab,.sm-we-tj-btn,.sm-we-topbtn,.sm-we-btn,.sm-we-select{min-height:44px;height:auto}
  .sm-we-tj-btn,.sm-we-btn{min-width:44px}
  .sm-we-topbtn{white-space:normal}
  .sm-we-color{width:44px;height:44px;min-width:44px}
  .sm-we-popover input{min-height:44px;font-size:16px}
  .sm-we-ribbon,.sm-we-tajik-bar,.sm-we-tags-bar{-webkit-overflow-scrolling:touch;overscroll-behavior-x:contain}
}

@media screen and (max-width:820px){
 .sm-we-topbar{display:flex;flex-direction:column;align-items:stretch;gap:4px;padding:5px 7px}
 .sm-we-actions{display:flex;flex-wrap:wrap;min-width:0;max-width:100%;gap:4px;padding-bottom:3px}
 .sm-we-topbtn{flex:0 0 auto;min-height:30px;height:30px;padding:4px 7px;font-size:10px;white-space:nowrap}
 .sm-we-tab,.sm-we-tj-btn,.sm-we-btn,.sm-we-select{min-height:29px;height:29px;font-size:11px;padding:3px 6px}
 .sm-we-tj-btn,.sm-we-btn{min-width:29px}.sm-we-color{min-width:29px;width:29px;height:29px}
 .sm-we-doc-title{font-size:12px}.sm-we-group{padding:2px 4px}.sm-we-group-label{font-size:8px}
}
@media (prefers-reduced-motion:reduce){
  .sm-we-modal{animation:none}
}

/* Print frame: clean white A4, zero browser header/footer */
#smDocPrintHost{display:none}
@media print{
  @page{size:A4;margin:0mm !important}
  html,body{margin:0 !important;padding:0 !important;background:#fff !important}
  body>*:not(#smDocPrintHost){display:none !important}
  #smDocPrintHost{display:block !important;position:static !important;margin:0 !important;padding:0 !important;background:#fff !important;color:#111827 !important}
  #smDocPrintHost .sm-we-privacy-veil{display:none !important}
  table.sm-we-print-frame{width:100% !important;border-collapse:collapse !important;border:0 !important;margin:0 !important}
  table.sm-we-print-frame>thead>tr>td,table.sm-we-print-frame>tfoot>tr>td,table.sm-we-print-frame>tbody>tr>td{border:0 !important;margin:0 !important;vertical-align:top !important}
  #smDocPrintHost .sm-we-sheet{box-shadow:none !important;border:0 !important;width:100% !important;min-height:auto !important;margin:0 !important;padding:0 !important;background:#fff !important;color:#111827 !important}
  #smDocPrintHost .sm-we-sheet th{background:#f1f5f9 !important;color:#111827 !important}
  #smDocPrintHost .sm-we-sheet td,#smDocPrintHost .sm-we-sheet th{border-color:#334155 !important}
  #smDocPrintHost .sm-doc-field,#smDocPrintHost .sm-doc-autofilled{border:0 !important;background:transparent !important;padding:0 !important}
  #smDocPrintHost hr.sm-page-break{border:0 !important;height:0 !important;margin:0 !important;page-break-before:always !important;break-before:page !important}
  #smDocPrintHost img.sm-pdf-print-img{display:block !important;width:100% !important;height:auto !important;page-break-after:always !important;break-after:page !important}
  #smDocPrintHost img.sm-pdf-print-img:last-child{page-break-after:auto !important;break-after:auto !important}
}
`;

export function ensureWordEditorStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('sm-word-editor-styles')) return;
  const style = document.createElement('style');
  style.id = 'sm-word-editor-styles';
  style.textContent = WORD_CSS;
  (document.head || document.documentElement).appendChild(style);
}

export function isRunningInsideProtectedNativeApp() {
  if (typeof window === 'undefined') return false;
  if (window.smartmaktabDesktop?.isDesktopApp) return true;
  const nativeBridge = window.SmartMaktabNative;
  if (nativeBridge && (typeof nativeBridge.isAndroidApp === 'function' ? nativeBridge.isAndroidApp() : Boolean(nativeBridge.isAndroidApp))) return true;
  if (typeof navigator !== 'undefined' && /SmartMaktab/i.test(navigator.userAgent || '')) return true;
  return false;
}

export function getNativePlatformName() {
  if (typeof window !== 'undefined') {
    if (window.smartmaktabDesktop?.isDesktopApp) return 'windows';
    const nativeBridge = window.SmartMaktabNative;
    if (nativeBridge && (typeof nativeBridge.isAndroidApp === 'function' ? nativeBridge.isAndroidApp() : Boolean(nativeBridge.isAndroidApp))) return 'android';
  }
  return 'web';
}

function getStoredEditorTheme() {
  try {
    const explicit = localStorage.getItem(THEME_STORAGE_KEY);
    if (explicit === 'night' || explicit === 'day') return explicit;
    if (typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'dark') return 'night';
    return 'day';
  } catch {
    return 'day';
  }
}

function setStoredEditorTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme === 'night' ? 'night' : 'day');
  } catch {
    // ignore storage restriction
  }
}

function resolveAppRootUrl() {
  const path = String(globalThis.location?.pathname || '/');
  const m = path.match(/^(.*\/)(?:cabinets|admin)\//);
  const basePath = m ? m[1] : '/';
  return new URL(basePath, globalThis.location?.href || 'http://127.0.0.1/');
}

function getEditorTexts() {
  return {
    tabHome: 'Асосӣ',
    tabInsert: 'Воридкунӣ',
    tabLayout: 'Тарҳбандӣ',
    grpHistory: 'Бекор кардан',
    grpFont: 'Ҳуруф',
    grpParagraph: 'Сархат',
    grpStyles: 'Услубҳо',
    grpTables: 'Ҷадвал',
    grpPageBreak: 'Саҳифа',
    grpPageSetup: 'Танзими саҳифа',
    save: 'Сабт дар система',
    saving: 'Сабт шуда истодааст…',
    saved: 'Дар система сабт шуд ✓',
    deviceSaved: 'Нусхаи HTML ба дастгоҳ боргирӣ шуд (дар система сабт нашудааст).',
    unsaved: 'Тағйироти сабтнашуда мавҷуд аст',
    reset: 'Барқарор кардани қолаб',
    print: 'Чоп',
    close: 'Пӯшидан',
    themeDay: 'Рӯз',
    themeNight: 'Шаб',
    tajikChars: 'Ҳарфҳои тоҷикӣ:',
    insertTag: 'Ворид кардани барчаспи худкор…',
    insertTable: 'Ворид кардани ҷадвал',
    addTable: 'Сохтани ҷадвал',
    rows: 'Сатрҳо',
    cols: 'Сутунҳо',
    withHeader: 'Бо сарлавҳа',
    rowAdd: '+ Сатр',
    rowDel: '− Сатр',
    colAdd: '+ Сутун',
    colDel: '− Сутун',
    pageBreak: 'Гузариш ба саҳифаи нав',
    portrait: 'А4 амудӣ',
    landscape: 'А4 уфуқӣ',
    marginsNormal: 'Ҳошияҳо: муқаррарӣ',
    marginsNarrow: 'Ҳошияҳо: танг',
    marginsWide: 'Ҳошияҳо: васеъ',
    styleNormal: 'Матни одӣ',
    styleH1: 'Сарлавҳаи 1',
    styleH2: 'Сарлавҳаи 2',
    styleH3: 'Сарлавҳаи 3',
    words: 'Калимаҳо',
    chars: 'Аломатҳо',
    draftsQuota: 'Сиёҳнависҳо',
    printBlocked: 'Боргирӣ ва чопгарҳои маҷозии PDF мувофиқи қоидаҳои SmartMaktab иҷозат дода намешаванд.',
    copyBlocked: 'Нусхабардорӣ берун аз SmartMaktab иҷозат дода намешавад.',
    privacyTitle: 'Ҳуҷҷат барои муҳофизат аз акси экран пинҳон шуд',
    privacySub: 'Барои идомаи кор ба равзанаи SmartMaktab баргардед.',
    strictNativeTitle: 'Замимаи SmartMaktab лозим аст',
    strictNativeBody: 'Ин ҳуҷҷат танҳо дар замимаи муҳофизатшудаи SmartMaktab барои Windows ё Android кушода мешавад.',
    confirmCloseTitle: 'Ҳуҷҷат пӯшида шавад?',
    confirmClose: 'Тағйироти сабтнашуда мавҷуд аст. Муҳаррир бе сабт дар система пӯшида шавад?',
    confirmResetTitle: 'Барқарор кардани қолаб',
    confirmReset: 'Ҳуҷҷат ба қолаби аввалия баргардонда шавад? Ҳамаи тағйироти сиёҳнависи ҷорӣ нест мешаванд.',
    confirmYes: 'Бале, идома додан',
    confirmCancel: 'Бекор кардан',
    pdfReadOnlyBadge: 'Танҳо дидан ва чоп',
    pdfLoading: 'Ҳуҷҷати муҳофизатшудаи PDF бор шуда истодааст…',
    pdfPagesLabel: 'Саҳифаҳо',
    pdfError: 'Бор кардани ҳуҷҷати PDF муяссар нашуд.',
  };
}

function showEditorToast(msg) {
  if (typeof document === 'undefined') return;
  const old = document.getElementById('smWeToast');
  if (old) old.remove();
  const el = document.createElement('div');
  el.id = 'smWeToast';
  el.className = 'sm-we-toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => { if (el.parentNode) el.remove(); }, 2800);
}

function runProtectedWebPrint({ orientation = 'portrait', marginsMm = DEFAULT_PAGE_MARGINS_MM, contentEl }) {
  let printHost = document.getElementById('smDocPrintHost');
  if (printHost) printHost.remove();
  printHost = document.createElement('div');
  printHost.id = 'smDocPrintHost';

  const pageRule = document.createElement('style');
  pageRule.id = 'smDocPrintPageRule';
  pageRule.textContent = `@page { size: A4 ${orientation === 'landscape' ? 'landscape' : 'portrait'}; margin: 0mm !important; }`;
  printHost.appendChild(pageRule);

  if (marginsMm) {
    const frame = document.createElement('table');
    frame.className = 'sm-we-print-frame';
    const thead = document.createElement('thead');
    thead.innerHTML = `<tr><td style="height:${marginsMm.top}mm;padding:0"></td></tr>`;
    const tfoot = document.createElement('tfoot');
    tfoot.innerHTML = `<tr><td style="height:${marginsMm.bottom}mm;padding:0"></td></tr>`;
    const tbody = document.createElement('tbody');
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.style.padding = `0 ${marginsMm.right}mm 0 ${marginsMm.left}mm`;
    td.appendChild(contentEl);
    tr.appendChild(td);
    tbody.appendChild(tr);
    frame.append(thead, tbody, tfoot);
    printHost.appendChild(frame);
  } else {
    printHost.appendChild(contentEl);
  }

  document.body.appendChild(printHost);

  const prevTitle = document.title;
  document.title = ' ';
  let cleaned = false;
  const cleanupPrint = () => {
    if (cleaned) return;
    cleaned = true;
    document.title = prevTitle;
    printHost.remove();
    window.removeEventListener('afterprint', cleanupPrint);
  };
  window.addEventListener('afterprint', cleanupPrint, { once: true });
  window.print();
  setTimeout(cleanupPrint, 3000);
}

export function mountWordEditor(container, options = {}) {
  ensureWordEditorStyles();
  const t = getEditorTexts();
  const mode = options.mode === 'admin' ? 'admin' : 'cabinet';
  const editMode = options.editMode === 'fields_only' ? 'fields_only' : 'full';
  let pageOrientation = options.pageOrientation === 'landscape' ? 'landscape' : 'portrait';
  let pageMarginsMm = normalizePageMargins(options.pageMarginsMm || DEFAULT_PAGE_MARGINS_MM);
  let zoom = 1;
  let phoneAutoFit = true;
  let isDirty = false;
  let internalClipboardHtml = '';
  let savedRange = null;
  let theme = options.theme === 'night' || options.theme === 'day' ? options.theme : getStoredEditorTheme();
  let activeTab = 'home';

  const root = document.createElement('div');
  root.className = `sm-we-root${theme === 'night' ? ' night' : ''}`;
  if (options.minHeight) root.style.minHeight = options.minHeight;
  container.innerHTML = '';
  container.appendChild(root);

  // Word-style ribbon tab strip
  const tabsRow = document.createElement('div');
  tabsRow.className = 'sm-we-tabs-row';
  tabsRow.innerHTML = `
    <div class="sm-we-tabs">
      <button type="button" class="sm-we-tab active" data-we-tab="home">${escapeHtml(t.tabHome)}</button>
      <button type="button" class="sm-we-tab" data-we-tab="insert">${escapeHtml(t.tabInsert)}</button>
      <button type="button" class="sm-we-tab" data-we-tab="layout">${escapeHtml(t.tabLayout)}</button>
    </div>
    <span class="sm-we-page-pill" data-page-pill></span>
  `;
  root.appendChild(tabsRow);

  // Build MS Word Ribbon
  const ribbon = document.createElement('div');
  ribbon.className = 'sm-we-ribbon';
  ribbon.innerHTML = `
    <div class="sm-we-group" data-tab-grp="home">
      <div class="sm-we-group-controls">
        <button type="button" class="sm-we-btn" data-cmd="undo" title="Бекор кардан (Ctrl+Z)">↶</button>
        <button type="button" class="sm-we-btn" data-cmd="redo" title="Такрор кардан (Ctrl+Y)">↷</button>
      </div>
      <span class="sm-we-group-label">${escapeHtml(t.grpHistory)}</span>
    </div>
    <div class="sm-we-group" data-tab-grp="home">
      <div class="sm-we-group-controls">
        <select class="sm-we-select" data-select="fontName" title="Ҳуруф">
          <option value="Times New Roman">Times New Roman</option>
          <option value="Arial">Arial</option>
          <option value="Calibri">Calibri</option>
          <option value="Georgia">Georgia</option>
        </select>
        <select class="sm-we-select" data-select="fontSizePt" title="Андозаи ҳуруф">
          <option value="10">10</option>
          <option value="11">11</option>
          <option value="12">12</option>
          <option value="14" selected>14</option>
          <option value="16">16</option>
          <option value="18">18</option>
          <option value="20">20</option>
          <option value="24">24</option>
        </select>
        <button type="button" class="sm-we-btn" data-cmd="bold" title="Ғафс (Ctrl+B)"><b>Ғ</b></button>
        <button type="button" class="sm-we-btn" data-cmd="italic" title="Моил (Ctrl+I)"><i>М</i></button>
        <button type="button" class="sm-we-btn" data-cmd="underline" title="Зерхатдор (Ctrl+U)"><u>З</u></button>
        <button type="button" class="sm-we-btn" data-cmd="strikeThrough" title="Хатзадашуда"><s>S</s></button>
        <input type="color" class="sm-we-color" data-color="foreColor" value="#111827" title="Ранги матн">
        <input type="color" class="sm-we-color" data-color="hiliteColor" value="#fef08a" title="Ҷудокунӣ бо ранг">
        <button type="button" class="sm-we-btn" data-cmd="removeFormat" title="Тоза кардани формат">${smIcon('eraser', 15)}</button>
      </div>
      <span class="sm-we-group-label">${escapeHtml(t.grpFont)}</span>
    </div>
    <div class="sm-we-group" data-tab-grp="home">
      <div class="sm-we-group-controls">
        <button type="button" class="sm-we-btn" data-cmd="justifyLeft" title="Ба канори чап">${smIcon('alignLeft', 15)}</button>
        <button type="button" class="sm-we-btn" data-cmd="justifyCenter" title="Ба марказ">${smIcon('alignCenter', 15)}</button>
        <button type="button" class="sm-we-btn" data-cmd="justifyRight" title="Ба канори рост">${smIcon('alignRight', 15)}</button>
        <button type="button" class="sm-we-btn" data-cmd="justifyFull" title="Аз рӯйи паҳно">${smIcon('alignJustify', 15)}</button>
        <button type="button" class="sm-we-btn" data-cmd="insertUnorderedList" title="Рӯйхати нишонадор">•≡</button>
        <button type="button" class="sm-we-btn" data-cmd="insertOrderedList" title="Рӯйхати рақамдор">1.</button>
        <button type="button" class="sm-we-btn" data-cmd="outdent" title="Кам кардани фосила">⇤</button>
        <button type="button" class="sm-we-btn" data-cmd="indent" title="Зиёд кардани фосила">⇥</button>
        <select class="sm-we-select" data-select="lineHeight" title="Фосилаи байни сатрҳо">
          <option value="1.15">1.15</option>
          <option value="1.35" selected>1.35</option>
          <option value="1.5">1.5</option>
          <option value="2">2.0</option>
        </select>
      </div>
      <span class="sm-we-group-label">${escapeHtml(t.grpParagraph)}</span>
    </div>
    <div class="sm-we-group" data-tab-grp="home">
      <div class="sm-we-group-controls">
        <select class="sm-we-select" data-select="blockStyle" title="Услуби сархат">
          <option value="p">${escapeHtml(t.styleNormal)}</option>
          <option value="h1">${escapeHtml(t.styleH1)}</option>
          <option value="h2">${escapeHtml(t.styleH2)}</option>
          <option value="h3">${escapeHtml(t.styleH3)}</option>
        </select>
      </div>
      <span class="sm-we-group-label">${escapeHtml(t.grpStyles)}</span>
    </div>
    <div class="sm-we-group" data-tab-grp="insert" hidden>
      <div class="sm-we-group-controls">
        <div class="sm-we-table-pop">
          <button type="button" class="sm-we-btn" data-action="toggleTablePop">▦ ${escapeHtml(t.insertTable)}</button>
          <div class="sm-we-popover" hidden>
            <label>${escapeHtml(t.rows)} <input type="number" data-tbl-rows value="3" min="1" max="30"></label>
            <label>${escapeHtml(t.cols)} <input type="number" data-tbl-cols value="4" min="1" max="15"></label>
            <label>${escapeHtml(t.withHeader)} <input type="checkbox" data-tbl-head checked style="width:auto"></label>
            <button type="button" class="sm-we-btn active" data-action="createTable" style="width:100%">${escapeHtml(t.addTable)}</button>
          </div>
        </div>
        <button type="button" class="sm-we-btn" data-action="rowAdd">${escapeHtml(t.rowAdd)}</button>
        <button type="button" class="sm-we-btn" data-action="rowDel">${escapeHtml(t.rowDel)}</button>
        <button type="button" class="sm-we-btn" data-action="colAdd">${escapeHtml(t.colAdd)}</button>
        <button type="button" class="sm-we-btn" data-action="colDel">${escapeHtml(t.colDel)}</button>
      </div>
      <span class="sm-we-group-label">${escapeHtml(t.grpTables)}</span>
    </div>
    <div class="sm-we-group" data-tab-grp="insert" hidden>
      <div class="sm-we-group-controls">
        <button type="button" class="sm-we-btn" data-action="pageBreak">${smIcon('scissors', 14)}<span>${escapeHtml(t.pageBreak)}</span></button>
      </div>
      <span class="sm-we-group-label">${escapeHtml(t.grpPageBreak)}</span>
    </div>
    <div class="sm-we-group" data-tab-grp="layout" hidden>
      <div class="sm-we-group-controls">
        <select class="sm-we-select" data-select="orientation">
          <option value="portrait">${escapeHtml(t.portrait)}</option>
          <option value="landscape">${escapeHtml(t.landscape)}</option>
        </select>
        <select class="sm-we-select" data-select="marginsPreset">
          <option value="normal">${escapeHtml(t.marginsNormal)}</option>
          <option value="narrow">${escapeHtml(t.marginsNarrow)}</option>
          <option value="wide">${escapeHtml(t.marginsWide)}</option>
          <option value="custom">Ҳошияҳо (дастӣ бо хаткашак)</option>
        </select>
        <button type="button" class="sm-we-btn active" data-action="toggleRulers" title="Нишон додан ё пинҳон кардани хаткашакҳои чор тараф">📏 Хаткашакҳо (4)</button>
      </div>
      <span class="sm-we-group-label">${escapeHtml(t.grpPageSetup)}</span>
    </div>
  `;
  root.appendChild(ribbon);

  function switchTab(nextTab) {
    activeTab = nextTab;
    tabsRow.querySelectorAll('.sm-we-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.weTab === nextTab);
    });
    ribbon.querySelectorAll('[data-tab-grp]').forEach((grp) => {
      grp.hidden = grp.dataset.tabGrp !== nextTab;
    });
  }
  tabsRow.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-we-tab]');
    if (!btn) return;
    switchTab(btn.dataset.weTab);
  });

  // Tajik quick letters bar (always visible for rapid typing)
  const tjBar = document.createElement('div');
  tjBar.className = 'sm-we-tajik-bar';
  const tjLbl = document.createElement('span');
  tjLbl.className = 'sm-we-tajik-label';
  tjLbl.textContent = t.tajikChars;
  tjBar.appendChild(tjLbl);
  for (const ch of TAJIK_LETTERS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sm-we-tj-btn';
    b.textContent = ch;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => insertTextAtCursor(ch));
    tjBar.appendChild(b);
  }
  root.appendChild(tjBar);

  // Admin tags bar (insert {{...}} placeholders)
  if (mode === 'admin') {
    const tagsBar = document.createElement('div');
    tagsBar.className = 'sm-we-tags-bar';
    const sel = document.createElement('select');
    sel.className = 'sm-we-select';
    sel.innerHTML = `<option value="">${escapeHtml(t.insertTag)}</option>` +
      TEMPLATE_AUTOFILL_TAGS.map((tag) => (
        `<option value="{{${tag.key}}}">{{${tag.key}}} — ${escapeHtml(tag.labelRu || tag.labelTg)}</option>`
      )).join('');
    sel.addEventListener('change', () => {
      if (!sel.value) return;
      insertTextAtCursor(sel.value);
      sel.value = '';
    });
    tagsBar.appendChild(sel);

    for (const quick of ['school.name', 'director.full_name', 'user.full_name', 'date.today', 'stats.students_total', 'table.students']) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'sm-we-tj-btn';
      chip.style.padding = '0 7px';
      chip.style.fontSize = '11.5px';
      chip.textContent = `{{${quick}}}`;
      chip.addEventListener('mousedown', (e) => e.preventDefault());
      chip.addEventListener('click', () => insertTextAtCursor(`{{${quick}}}`));
      tagsBar.appendChild(chip);
    }
    root.appendChild(tagsBar);
  }

  // Workspace + 4-Sided Interactive MS Word Rulers (Top, Bottom, Left, Right) + Clean A4 Sheet
  const workspace = document.createElement('div');
  workspace.className = 'sm-we-workspace';
  const sheetWrap = document.createElement('div');
  sheetWrap.className = 'sm-we-sheet-wrap';

  const stageGrid = document.createElement('div');
  stageGrid.className = 'sm-we-stage-grid';

  const cornerTL = document.createElement('div');
  cornerTL.className = 'sm-we-ruler-corner';
  cornerTL.textContent = 'см';
  const ruler = document.createElement('div');
  ruler.className = 'sm-we-ruler sm-we-ruler-h is-top';
  ruler.dataset.rulerSide = 'top';
  const cornerTR = document.createElement('div');
  cornerTR.className = 'sm-we-ruler-corner';

  const rulerLeft = document.createElement('div');
  rulerLeft.className = 'sm-we-ruler-v is-left';
  rulerLeft.dataset.rulerSide = 'left';

  const sheetCell = document.createElement('div');
  sheetCell.className = 'sm-we-sheet-cell';
  const sheet = document.createElement('div');
  sheet.className = 'sm-we-sheet';
  sheet.setAttribute('spellcheck', 'true');
  sheet.contentEditable = editMode === 'fields_only' ? 'false' : 'true';
  sheet.innerHTML = sanitizeDocHtml(options.initialHtml || '<p><br></p>');
  const guideV = document.createElement('div');
  guideV.className = 'sm-we-guide-line is-v';
  const guideH = document.createElement('div');
  guideH.className = 'sm-we-guide-line is-h';
  sheetCell.append(sheet, guideV, guideH);

  const rulerRight = document.createElement('div');
  rulerRight.className = 'sm-we-ruler-v is-right';
  rulerRight.dataset.rulerSide = 'right';

  const cornerBL = document.createElement('div');
  cornerBL.className = 'sm-we-ruler-corner';
  const rulerBottom = document.createElement('div');
  rulerBottom.className = 'sm-we-ruler-h is-bottom';
  rulerBottom.dataset.rulerSide = 'bottom';
  const cornerBR = document.createElement('div');
  cornerBR.className = 'sm-we-ruler-corner';

  stageGrid.append(
    cornerTL, ruler, cornerTR,
    rulerLeft, sheetCell, rulerRight,
    cornerBL, rulerBottom, cornerBR,
  );
  sheetWrap.appendChild(stageGrid);

  const guideTip = document.createElement('div');
  guideTip.className = 'sm-we-guide-tip';
  root.appendChild(guideTip);

  let showRulers = true;
  let firstLineIndentMm = 12.5;

  const privacyVeil = document.createElement('div');
  privacyVeil.className = 'sm-we-privacy-veil';
  privacyVeil.innerHTML = `<strong style="display:inline-flex;align-items:center;gap:6px;">${smIcon('lock', 18)}<span>${escapeHtml(t.privacyTitle)}</span></strong><p style="opacity:.85;margin-top:8px">${escapeHtml(t.privacySub)}</p>`;
  if (mode === 'cabinet') {
    workspace.appendChild(privacyVeil);
  }

  workspace.appendChild(sheetWrap);
  root.appendChild(workspace);

  // MS Word blue status bar
  const statusBar = document.createElement('div');
  statusBar.className = 'sm-we-statusbar';
  const leftStatus = document.createElement('span');
  const rightStatus = document.createElement('div');
  rightStatus.style.display = 'flex';
  rightStatus.style.alignItems = 'center';
  rightStatus.style.gap = '6px';
  rightStatus.innerHTML = `
    <span data-save-state style="font-weight:600"></span>
    <button type="button" class="sm-we-btn" data-zoom="out" title="Хурд кардан">−</button>
    <span data-zoom-label style="min-width:42px;text-align:center">100%</span>
    <button type="button" class="sm-we-btn" data-zoom="in" title="Калон кардан">+</button>
  `;
  statusBar.appendChild(leftStatus);
  statusBar.appendChild(rightStatus);
  root.appendChild(statusBar);

  function buildHorizontalRulerHtml(wMm, withIndent = false) {
    const leftPct = Math.max(0, Math.min(48, (pageMarginsMm.left / wMm) * 100));
    const rightPct = Math.max(0, Math.min(48, (pageMarginsMm.right / wMm) * 100));
    const indentMm = Math.min(wMm - pageMarginsMm.right - 10, pageMarginsMm.left + firstLineIndentMm);
    const indentPct = Math.max(0, Math.min(95, (indentMm / wMm) * 100));
    const parts = [
      `<div class="sm-we-ruler-margin-zone" style="left:0;top:0;bottom:0;width:${leftPct.toFixed(3)}%"></div>`,
      `<div class="sm-we-ruler-margin-zone" style="right:0;top:0;bottom:0;width:${rightPct.toFixed(3)}%"></div>`,
      `<div class="sm-we-ruler-ticks">`,
    ];
    for (let mm = 2; mm < wMm; mm += 2) {
      const pct = (mm / wMm) * 100;
      const isCm = mm % 10 === 0;
      const isHalf = !isCm && (mm % 10 === 4 || mm % 10 === 6 ? false : mm % 5 === 0);
      const cls = isCm ? 'is-cm' : (isHalf ? 'is-half' : 'is-mm');
      parts.push(`<span class="sm-we-rtick-h ${cls}" style="left:${pct.toFixed(3)}%"></span>`);
      if (isCm) {
        parts.push(`<span class="sm-we-rlbl-h sm-we-ruler-tick" style="left:${pct.toFixed(3)}%">${mm / 10}</span>`);
      }
    }
    for (let cm = 0; cm * 10 + 5 < wMm; cm += 1) {
      const pct = ((cm * 10 + 5) / wMm) * 100;
      parts.push(`<span class="sm-we-rtick-h is-half" style="left:${pct.toFixed(3)}%"></span>`);
    }
    parts.push(`</div>`);
    parts.push(`<div class="sm-we-ruler-handle" data-ruler-drag="left" style="left:${leftPct.toFixed(3)}%" title="Ҳошияи чап: ${pageMarginsMm.left} мм"></div>`);
    parts.push(`<div class="sm-we-ruler-handle" data-ruler-drag="right" style="left:${(100 - rightPct).toFixed(3)}%" title="Ҳошияи рост: ${pageMarginsMm.right} мм"></div>`);
    if (withIndent) {
      parts.push(`<div class="sm-we-ruler-handle is-indent" data-ruler-drag="indent" style="left:${indentPct.toFixed(3)}%" title="Фосилаи сатри аввал: ${firstLineIndentMm} мм"></div>`);
    }
    return parts.join('');
  }

  function buildVerticalRulerHtml(hMm) {
    const topPct = Math.max(0, Math.min(45, (pageMarginsMm.top / hMm) * 100));
    const bottomPct = Math.max(0, Math.min(45, (pageMarginsMm.bottom / hMm) * 100));
    const parts = [
      `<div class="sm-we-ruler-margin-zone" style="top:0;left:0;right:0;height:${topPct.toFixed(3)}%"></div>`,
      `<div class="sm-we-ruler-margin-zone" style="bottom:0;left:0;right:0;height:${bottomPct.toFixed(3)}%"></div>`,
      `<div class="sm-we-ruler-ticks">`,
    ];
    for (let mm = 2; mm < hMm; mm += 2) {
      const pct = (mm / hMm) * 100;
      const isCm = mm % 10 === 0;
      const cls = isCm ? 'is-cm' : 'is-mm';
      parts.push(`<span class="sm-we-rtick-v ${cls}" style="top:${pct.toFixed(3)}%"></span>`);
      if (isCm) {
        parts.push(`<span class="sm-we-rlbl-v" style="top:${pct.toFixed(3)}%">${mm / 10}</span>`);
      }
    }
    for (let cm = 0; cm * 10 + 5 < hMm; cm += 1) {
      const pct = ((cm * 10 + 5) / hMm) * 100;
      parts.push(`<span class="sm-we-rtick-v is-half" style="top:${pct.toFixed(3)}%"></span>`);
    }
    parts.push(`</div>`);
    parts.push(`<div class="sm-we-ruler-handle" data-ruler-drag="top" style="top:${topPct.toFixed(3)}%" title="Ҳошияи боло: ${pageMarginsMm.top} мм"></div>`);
    parts.push(`<div class="sm-we-ruler-handle" data-ruler-drag="bottom" style="top:${(100 - bottomPct).toFixed(3)}%" title="Ҳошияи поён: ${pageMarginsMm.bottom} мм"></div>`);
    return parts.join('');
  }

  function renderRuler(wMm, hMm) {
    ruler.style.width = `${wMm}mm`;
    rulerBottom.style.width = `${wMm}mm`;
    ruler.innerHTML = buildHorizontalRulerHtml(wMm, true);
    rulerBottom.innerHTML = buildHorizontalRulerHtml(wMm, false);
    rulerLeft.style.minHeight = `${hMm}mm`;
    rulerRight.style.minHeight = `${hMm}mm`;
    rulerLeft.innerHTML = buildVerticalRulerHtml(hMm);
    rulerRight.innerHTML = buildVerticalRulerHtml(hMm);
  }

  function applyPageGeometry() {
    const wMm = pageOrientation === 'landscape' ? 297 : 210;
    const hMm = pageOrientation === 'landscape' ? 210 : 297;
    stageGrid.classList.toggle('rulers-hidden', !showRulers);
    sheet.style.width = `${wMm}mm`;
    sheet.style.minHeight = `${hMm}mm`;
    sheet.style.padding = `${pageMarginsMm.top}mm ${pageMarginsMm.right}mm ${pageMarginsMm.bottom}mm ${pageMarginsMm.left}mm`;
    renderRuler(wMm, hMm);
    const phone = window.matchMedia('(max-width:720px)').matches;
    if (phone && phoneAutoFit && workspace.clientWidth) {
      // CSS pixels per mm at the standard CSS reference resolution; include rulers.
      const pageWidth = wMm * 96 / 25.4 + (showRulers ? 44 : 0);
      zoom = Math.min(1, Math.max(0.2, (workspace.clientWidth - 12) / pageWidth));
    }
    // zoom affects layout as well as painting, so scrolling reaches the complete page.
    sheetWrap.style.zoom = phone ? String(zoom) : '';
    sheetWrap.style.transform = phone ? '' : `scale(${zoom})`;
    sheetWrap.style.marginBottom = !phone && zoom > 1 ? `${Math.round((zoom - 1) * 180)}px` : '0px';
    const orientSel = ribbon.querySelector('[data-select="orientation"]');
    if (orientSel) orientSel.value = pageOrientation;
    const pagePill = tabsRow.querySelector('[data-page-pill]');
    if (pagePill) {
      const oTxt = pageOrientation === 'landscape' ? 'A4 · Уфуқӣ' : 'A4 · Амудӣ';
      pagePill.textContent = `${oTxt} · Ҳошияҳо: ${pageMarginsMm.left}/${pageMarginsMm.right}/${pageMarginsMm.top}/${pageMarginsMm.bottom} мм`;
    }
    const zLbl = statusBar.querySelector('[data-zoom-label]');
    if (zLbl) zLbl.textContent = `${Math.round(zoom * 100)}%`;
  }

  // Interactive pointer drag on all 4 rulers (Top, Bottom, Left, Right)
  function bindRulerDrag(rulerEl) {
    rulerEl.addEventListener('pointerdown', (ev) => {
      const handle = ev.target.closest('[data-ruler-drag]');
      if (!handle) return;
      ev.preventDefault();
      ev.stopPropagation();
      const dragKind = handle.dataset.rulerDrag;
      handle.classList.add('dragging');
      try { rulerEl.setPointerCapture(ev.pointerId); } catch {}
      const wMm = pageOrientation === 'landscape' ? 297 : 210;
      const hMm = pageOrientation === 'landscape' ? 210 : 297;

      const updateFromPointer = (clientX, clientY) => {
        const rect = sheet.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        let tipText = '';
        if (dragKind === 'left' || dragKind === 'right' || dragKind === 'indent') {
          const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
          const mmFromLeft = Math.round((relX / rect.width) * wMm);
          guideV.style.display = 'block';
          guideV.style.left = `${(relX / rect.width) * 100}%`;
          if (dragKind === 'left') {
            pageMarginsMm.left = Math.max(5, Math.min(80, Math.min(wMm - pageMarginsMm.right - 40, mmFromLeft)));
            tipText = `Ҳошияи чап: ${pageMarginsMm.left} мм (${(pageMarginsMm.left / 10).toFixed(1)} см)`;
          } else if (dragKind === 'right') {
            const mmFromRight = wMm - mmFromLeft;
            pageMarginsMm.right = Math.max(5, Math.min(80, Math.min(wMm - pageMarginsMm.left - 40, mmFromRight)));
            tipText = `Ҳошияи рост: ${pageMarginsMm.right} мм (${(pageMarginsMm.right / 10).toFixed(1)} см)`;
          } else if (dragKind === 'indent') {
            firstLineIndentMm = Math.max(0, Math.min(50, mmFromLeft - pageMarginsMm.left));
            tipText = `Фосилаи сатр: ${firstLineIndentMm} мм (${(firstLineIndentMm / 10).toFixed(1)} см)`;
            const sel = window.getSelection();
            const anchorPara = sel?.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest?.('p') : null;
            if (anchorPara && sheet.contains(anchorPara)) {
              anchorPara.style.textIndent = `${firstLineIndentMm}mm`;
            } else {
              sheet.querySelectorAll('p').forEach(p => { p.style.textIndent = `${firstLineIndentMm}mm`; });
            }
          }
        } else {
          const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
          const effHMm = Math.max(hMm, Math.round((sheet.offsetHeight / Math.max(1, sheet.offsetWidth)) * wMm));
          const mmFromTop = Math.round((relY / rect.height) * effHMm);
          guideH.style.display = 'block';
          guideH.style.top = `${(relY / rect.height) * 100}%`;
          if (dragKind === 'top') {
            pageMarginsMm.top = Math.max(5, Math.min(80, mmFromTop));
            tipText = `Ҳошияи боло: ${pageMarginsMm.top} мм (${(pageMarginsMm.top / 10).toFixed(1)} см)`;
          } else if (dragKind === 'bottom') {
            const mmFromBottom = effHMm - mmFromTop;
            pageMarginsMm.bottom = Math.max(5, Math.min(80, mmFromBottom));
            tipText = `Ҳошияи поён: ${pageMarginsMm.bottom} мм (${(pageMarginsMm.bottom / 10).toFixed(1)} см)`;
          }
        }
        sheet.style.padding = `${pageMarginsMm.top}mm ${pageMarginsMm.right}mm ${pageMarginsMm.bottom}mm ${pageMarginsMm.left}mm`;
        const mSel = ribbon.querySelector('[data-select="marginsPreset"]');
        if (mSel) mSel.value = 'custom';
        guideTip.textContent = tipText;
        guideTip.style.display = 'block';
        guideTip.style.left = `${Math.min(window.innerWidth - 220, clientX + 14)}px`;
        guideTip.style.top = `${Math.max(12, clientY - 32)}px`;
      };

      updateFromPointer(ev.clientX, ev.clientY);

      const onMove = (me) => updateFromPointer(me.clientX, me.clientY);
      const onUp = () => {
        rulerEl.removeEventListener('pointermove', onMove);
        rulerEl.removeEventListener('pointerup', onUp);
        rulerEl.removeEventListener('pointercancel', onUp);
        guideV.style.display = 'none';
        guideH.style.display = 'none';
        guideTip.style.display = 'none';
        applyPageGeometry();
        isDirty = true;
        updateCounters();
        options.onChange?.();
      };
      rulerEl.addEventListener('pointermove', onMove);
      rulerEl.addEventListener('pointerup', onUp);
      rulerEl.addEventListener('pointercancel', onUp);
    });
  }
  [ruler, rulerBottom, rulerLeft, rulerRight].forEach(bindRulerDrag);
  if (typeof ResizeObserver === 'function') {
    const sheetRo = new ResizeObserver(() => {
      if (!showRulers || !sheet.offsetWidth) return;
      const wMm = pageOrientation === 'landscape' ? 297 : 210;
      const baseHMm = pageOrientation === 'landscape' ? 210 : 297;
      const actualHMm = Math.max(baseHMm, Math.round((sheet.offsetHeight / sheet.offsetWidth) * wMm));
      rulerLeft.innerHTML = buildVerticalRulerHtml(actualHMm);
      rulerRight.innerHTML = buildVerticalRulerHtml(actualHMm);
    });
    sheetRo.observe(sheet);
  }

  function updateCounters() {
    const plain = htmlToPlainText(sheet.innerHTML);
    const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
    leftStatus.textContent = `Саҳифаи A4 · ${t.words}: ${words} · ${t.chars}: ${plain.length}`;
    const saveEl = statusBar.querySelector('[data-save-state]');
    if (saveEl && isDirty) {
      saveEl.textContent = `• ${t.unsaved}`;
      saveEl.style.color = '#fde68a';
    }
  }

  function saveSelection() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && sheet.contains(sel.anchorNode)) {
      savedRange = sel.getRangeAt(0).cloneRange();
    }
  }

  function restoreSelection() {
    if (!savedRange) return;
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }

  function insertTextAtCursor(txt) {
    if (editMode === 'fields_only' && !document.activeElement?.closest?.('[data-sm-field]')) {
      const firstField = sheet.querySelector('[data-sm-field="1"]');
      if (firstField) firstField.focus();
    } else if (editMode !== 'fields_only') {
      sheet.focus();
    }
    restoreSelection();
    if (document.queryCommandSupported && document.queryCommandSupported('insertText')) {
      document.execCommand('insertText', false, txt);
    } else {
      const sel = window.getSelection();
      if (sel && sel.rangeCount) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        r.insertNode(document.createTextNode(txt));
        r.collapse(false);
      } else {
        sheet.appendChild(document.createTextNode(txt));
      }
    }
    isDirty = true;
    updateCounters();
    options.onChange?.();
  }

  function insertHtmlAtCursor(rawHtml) {
    if (editMode === 'fields_only') return;
    sheet.focus();
    restoreSelection();
    if (document.queryCommandSupported && document.queryCommandSupported('insertHTML')) {
      document.execCommand('insertHTML', false, sanitizeDocHtml(rawHtml));
    } else {
      sheet.insertAdjacentHTML('beforeend', sanitizeDocHtml(rawHtml));
    }
    isDirty = true;
    updateCounters();
    options.onChange?.();
  }

  function findActiveCell() {
    const sel = window.getSelection();
    const node = sel?.anchorNode || savedRange?.startContainer;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return el?.closest?.('td,th') || null;
  }

  ribbon.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) {
      saveSelection();
      e.preventDefault();
    }
  });

  ribbon.addEventListener('click', (e) => {
    const cmdBtn = e.target.closest('[data-cmd]');
    if (cmdBtn) {
      if (editMode === 'fields_only') return;
      sheet.focus();
      restoreSelection();
      document.execCommand(cmdBtn.dataset.cmd, false, null);
      isDirty = true;
      updateCounters();
      options.onChange?.();
      return;
    }

    const actBtn = e.target.closest('[data-action]');
    if (!actBtn) return;
    const act = actBtn.dataset.action;
    if (act === 'toggleRulers') {
      showRulers = !showRulers;
      actBtn.classList.toggle('active', showRulers);
      applyPageGeometry();
      return;
    }
    const pop = ribbon.querySelector('.sm-we-popover');
    if (act === 'toggleTablePop') {
      saveSelection();
      pop.hidden = !pop.hidden;
      return;
    }
    if (act === 'createTable') {
      const rows = Math.max(1, Math.min(30, Number(pop.querySelector('[data-tbl-rows]')?.value || 3)));
      const cols = Math.max(1, Math.min(15, Number(pop.querySelector('[data-tbl-cols]')?.value || 4)));
      const head = Boolean(pop.querySelector('[data-tbl-head]')?.checked);
      let html = '<table>';
      for (let r = 0; r < rows; r += 1) {
        html += '<tr>';
        for (let c = 0; c < cols; c += 1) {
          html += r === 0 && head ? '<th><br></th>' : '<td><br></td>';
        }
        html += '</tr>';
      }
      html += '</table><p><br></p>';
      pop.hidden = true;
      insertHtmlAtCursor(html);
      return;
    }
    if (act === 'pageBreak') {
      insertHtmlAtCursor('<hr class="sm-page-break"><p><br></p>');
      return;
    }

    const cell = findActiveCell();
    if (!cell) return;
    const tr = cell.closest('tr');
    const table = cell.closest('table');
    if (!tr || !table) return;
    const colIdx = cell.cellIndex;

    if (act === 'rowAdd') {
      const newTr = tr.cloneNode(true);
      for (const c of newTr.cells) c.innerHTML = '<br>';
      tr.after(newTr);
    } else if (act === 'rowDel') {
      if (table.rows.length > 1) tr.remove();
    } else if (act === 'colAdd') {
      for (const row of table.rows) {
        const tag = row.cells[0]?.tagName === 'TH' ? 'th' : 'td';
        const nc = document.createElement(tag);
        nc.innerHTML = '<br>';
        row.insertBefore(nc, row.cells[colIdx + 1] || null);
      }
    } else if (act === 'colDel') {
      if (tr.cells.length > 1) {
        for (const row of table.rows) {
          if (row.cells[colIdx]) row.deleteCell(colIdx);
        }
      }
    }
    isDirty = true;
    updateCounters();
    options.onChange?.();
  });

  ribbon.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-select]');
    if (sel) {
      const key = sel.dataset.select;
      if (key === 'orientation') {
        pageOrientation = sel.value === 'landscape' ? 'landscape' : 'portrait';
        applyPageGeometry();
        isDirty = true;
        options.onChange?.();
        return;
      }
      if (key === 'marginsPreset') {
        if (sel.value === 'narrow') pageMarginsMm = { top: 12, right: 12, bottom: 12, left: 12 };
        else if (sel.value === 'wide') pageMarginsMm = { top: 25, right: 25, bottom: 25, left: 25 };
        else if (sel.value === 'normal') pageMarginsMm = { ...DEFAULT_PAGE_MARGINS_MM };
        applyPageGeometry();
        isDirty = true;
        options.onChange?.();
        return;
      }
      if (key === 'lineHeight') {
        sheet.style.lineHeight = sel.value;
        isDirty = true;
        return;
      }
      if (editMode === 'fields_only') return;
      sheet.focus();
      restoreSelection();
      if (key === 'blockStyle') {
        document.execCommand('formatBlock', false, `<${sel.value}>`);
      } else if (key === 'fontName') {
        document.execCommand('fontName', false, sel.value);
      } else if (key === 'fontSizePt') {
        document.execCommand('fontSize', false, '4');
        const fonts = sheet.querySelectorAll('font[size="4"]');
        for (const f of fonts) {
          const sp = document.createElement('span');
          sp.style.fontSize = `${sel.value}pt`;
          sp.innerHTML = f.innerHTML;
          f.replaceWith(sp);
        }
      }
      isDirty = true;
      updateCounters();
      return;
    }

    const col = e.target.closest('[data-color]');
    if (col && editMode !== 'fields_only') {
      sheet.focus();
      restoreSelection();
      document.execCommand(col.dataset.color, false, col.value);
      isDirty = true;
    }
  });

  statusBar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-zoom]');
    if (!btn) return;
    phoneAutoFit = false;
    const minZoom = window.matchMedia('(max-width:720px)').matches ? 0.2 : 0.65;
    zoom = btn.dataset.zoom === 'in' ? Math.min(1.5, zoom + 0.15) : Math.max(minZoom, zoom - 0.15);
    applyPageGeometry();
  });

  sheet.addEventListener('keyup', saveSelection);
  sheet.addEventListener('mouseup', saveSelection);
  sheet.addEventListener('input', () => {
    isDirty = true;
    updateCounters();
    options.onChange?.();
  });

  sheet.addEventListener('keydown', (e) => {
    if (editMode === 'fields_only' && e.key === 'Tab') {
      const fields = [...sheet.querySelectorAll('[data-sm-field="1"]')];
      const idx = fields.indexOf(document.activeElement);
      if (fields.length) {
        e.preventDefault();
        const next = e.shiftKey
          ? fields[(idx - 1 + fields.length) % fields.length]
          : fields[(idx + 1) % fields.length];
        next?.focus();
      }
    }
  });

  if (mode === 'cabinet') {
    sheet.addEventListener('contextmenu', (e) => e.preventDefault());
    sheet.addEventListener('dragstart', (e) => e.preventDefault());
    sheet.addEventListener('copy', (e) => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const frag = sel.getRangeAt(0).cloneContents();
        const tmp = document.createElement('div');
        tmp.appendChild(frag);
        internalClipboardHtml = sanitizeDocHtml(tmp.innerHTML);
      }
      if (e.clipboardData) {
        e.preventDefault();
        e.clipboardData.setData('text/plain', t.copyBlocked);
        e.clipboardData.setData('text/html', '');
      }
      showEditorToast(t.copyBlocked);
    });
    sheet.addEventListener('cut', (e) => {
      if (e.clipboardData) {
        e.preventDefault();
        e.clipboardData.setData('text/plain', '');
      }
    });
    sheet.addEventListener('paste', (e) => {
      if (internalClipboardHtml && (!e.clipboardData?.getData('text/plain') || e.clipboardData.getData('text/plain') === t.copyBlocked)) {
        e.preventDefault();
        insertHtmlAtCursor(internalClipboardHtml);
      }
    });
  }

  applyPageGeometry();
  updateCounters();
  let lastWorkspaceWidth = 0;
  let lastPhoneLayout = window.matchMedia('(max-width:720px)').matches;
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const width = workspace.clientWidth;
    if (width === lastWorkspaceWidth) return;
    lastWorkspaceWidth = width;
    const phone = window.matchMedia('(max-width:720px)').matches;
    if (phone !== lastPhoneLayout) {
      lastPhoneLayout = phone;
      zoom = 1;
      phoneAutoFit = true;
      applyPageGeometry();
    } else if (phoneAutoFit && phone) applyPageGeometry();
  }) : null;
  resizeObserver?.observe(workspace);

  return {
    getHtml: () => sanitizeDocHtml(sheet.innerHTML),
    setHtml: (html) => {
      sheet.innerHTML = sanitizeDocHtml(html || '<p><br></p>');
      isDirty = false;
      updateCounters();
    },
    getPageSetup: () => ({ pageOrientation, pageMarginsMm: { ...pageMarginsMm } }),
    setPageSetup: (orient, margins) => {
      pageOrientation = orient === 'landscape' ? 'landscape' : 'portrait';
      pageMarginsMm = normalizePageMargins(margins);
      applyPageGeometry();
    },
    setTheme: (nextTheme) => {
      theme = nextTheme === 'night' ? 'night' : 'day';
      root.classList.toggle('night', theme === 'night');
      setStoredEditorTheme(theme);
    },
    getTheme: () => theme,
    isDirty: () => isDirty,
    markSaved: (customMsg) => {
      isDirty = false;
      const saveEl = statusBar.querySelector('[data-save-state]');
      if (saveEl) {
        saveEl.textContent = customMsg || t.saved;
        saveEl.style.color = '#bbf7d0';
      }
    },
    setPrivacyShield: (active) => {
      privacyVeil.classList.toggle('active', Boolean(active));
    },
    destroy: () => {
      resizeObserver?.disconnect();
      root.remove();
    },
  };
}

export function openDocumentEditorModal(options = {}) {
  ensureWordEditorStyles();
  const t = getEditorTexts();
  let currentTheme = getStoredEditorTheme();

  const modal = document.createElement('div');
  modal.className = `sm-we-modal${currentTheme === 'night' ? ' night' : ''}`;
  modal.id = 'smWordEditorModal';

  const topbar = document.createElement('div');
  topbar.className = 'sm-we-topbar';
  let titleText = String(options.title || 'Ҳуҷҷати SmartMaktab');
  let titleAsked = false;
  const quotaText = options.quota
    ? `${t.draftsQuota}: ${options.quota.drafts_used ?? 0}/${options.quota.drafts_limit ?? 50}`
    : '';

  const renderWeThemeLabel = (modeName) => modeName === 'night'
    ? `${smIcon('sun', 14)}<span>${escapeHtml(t.themeDay)}</span>`
    : `${smIcon('moon', 14)}<span>${escapeHtml(t.themeNight)}</span>`;

  topbar.innerHTML = `
    <div class="sm-we-title-wrap">
      <span class="sm-we-app-icon" aria-hidden="true">W</span>
      <h2 class="sm-we-doc-title">${escapeHtml(titleText)}</h2>
      ${quotaText ? `<span class="sm-we-badge" id="smWeQuotaBadge">${escapeHtml(quotaText)}</span>` : ''}
    </div>
    <div class="sm-we-actions">
      <button type="button" class="sm-we-topbtn" data-we-aliya style="background:linear-gradient(135deg,#e8c96d,#c89b3b);border-color:#b88939;color:#0f172a;font-weight:700;">${smIcon('sparkles', 14)}<span>Алия AI</span></button>
      <button type="button" class="sm-we-topbtn theme" data-we-theme aria-label="Рӯз / Шаб">${renderWeThemeLabel(currentTheme)}</button>
      ${options.onSave ? `<button type="button" class="sm-we-topbtn primary" data-we-save>${smIcon('save', 14)}<span>${escapeHtml(options.saveLabel || t.save)}</span></button>` : ''}
      ${!options.strictNativeOnly && options.editMode !== 'fields_only' ? `<button type="button" class="sm-we-topbtn" data-we-save-device title="HTML · офлайн">${smIcon('download',14)}<span>Сабт дар дастгоҳ</span></button>` : ''}
      ${options.onChooseTemplate ? `<button type="button" class="sm-we-topbtn" data-we-template>${smIcon('fileText', 14)}<span>${document.documentElement.lang === 'ru' ? 'Из шаблона' : 'Аз қолаб'}</span></button>` : ''}
      ${options.hasDraft && options.onReset ? `<button type="button" class="sm-we-topbtn" data-we-reset>${smIcon('refresh', 14)}<span>${escapeHtml(t.reset)}</span></button>` : ''}
      <button type="button" class="sm-we-topbtn print" data-we-print>${smIcon('printer', 14)}<span>${escapeHtml(t.print)}</span></button>
      <button type="button" class="sm-we-topbtn" data-we-close>${smIcon('x', 14)}<span>${escapeHtml(t.close)}</span></button>
    </div>
  `;
  modal.appendChild(topbar);

  if (options.strictNativeOnly && !isRunningInsideProtectedNativeApp()) {
    const block = document.createElement('div');
    block.className = 'sm-we-strict-block';
    block.innerHTML = `
      <div style="margin-bottom:10px;color:#185abd;">${smIcon('shieldCheck', 40)}</div>
      <h3 style="margin:0 0 8px">${escapeHtml(t.strictNativeTitle)}</h3>
      <p style="margin:0 0 16px;opacity:.82;line-height:1.45">${escapeHtml(t.strictNativeBody)}</p>
      <button type="button" class="sm-we-topbtn" style="background:#185abd;border-color:#185abd" data-we-close>${escapeHtml(t.close)}</button>
    `;
    modal.appendChild(block);
    document.body.appendChild(modal);
    const closeFn = () => modal.remove();
    modal.querySelectorAll('[data-we-close]').forEach((b) => b.addEventListener('click', closeFn));
    return { close: closeFn };
  }

  ensureWordAliyaStyles();
  const split = document.createElement('div');
  split.className = 'sm-we-body-split';
  const host = document.createElement('div');
  host.className = 'sm-we-editor-pane';
  const aliyaDrawer = document.createElement('aside');
  aliyaDrawer.className = 'sm-we-aliya-drawer';
  aliyaDrawer.hidden = true;
  split.append(host, aliyaDrawer);
  modal.appendChild(split);
  document.body.appendChild(modal);

  const editor = mountWordEditor(host, {
    mode: 'cabinet',
    theme: currentTheme,
    editMode: options.editMode || 'full',
    initialHtml: options.initialHtml || '<p><br></p>',
    pageOrientation: options.pageOrientation || 'portrait',
    pageMarginsMm: options.pageMarginsMm || DEFAULT_PAGE_MARGINS_MM,
    minHeight: '100%',
  });
  host.querySelector('.sm-we-root').style.flex = '1';
  host.querySelector('.sm-we-root').style.borderRadius = '0';
  host.querySelector('.sm-we-root').style.border = '0';

  let aliyaCtrl = null;
  const aliyaBtn = topbar.querySelector('[data-we-aliya]');
  aliyaBtn?.addEventListener('click', async () => {
    if (!aliyaDrawer.hidden) {
      aliyaDrawer.hidden = true;
      return;
    }
    const gate = checkAliyaPurchaseAccess({ orgId: options.orgId || '', activePosition: options.cabinetId || '' });
    if (!gate.allowed) {
      showAliyaPurchaseGateDialog({ reason: gate.reason, priceTjs: gate.priceTjs, trigger: aliyaBtn });
      return;
    }
    if (!gate.isSuperAdmin && gate.accessToken && gate.orgId) {
      const srv = await fetchRoleScopedAliyaContext(gate.orgId, gate.activePosition || options.cabinetId || '');
      if (!srv?.allowed) {
        showAliyaPurchaseGateDialog({ reason: srv?.reason || 'aliya_not_purchased', priceTjs: srv?.aliya_price_tjs || 30, trigger: aliyaBtn });
        return;
      }
    }
    if (!aliyaCtrl) {
      aliyaCtrl = mountWordAliyaPanel(aliyaDrawer, {
        editor,
        title: titleText,
        orgId: options.orgId || '',
        cabinetId: options.cabinetId || '',
        onClose: () => { aliyaDrawer.hidden = true; },
      });
    }
    aliyaDrawer.hidden = false;
  });

  const themeBtn = topbar.querySelector('[data-we-theme]');
  themeBtn?.addEventListener('click', () => {
    currentTheme = currentTheme === 'night' ? 'day' : 'night';
    modal.classList.toggle('night', currentTheme === 'night');
    editor.setTheme(currentTheme);
    themeBtn.innerHTML = renderWeThemeLabel(currentTheme);
  });

  // What this save will actually do, said plainly while the person is still working: a local
  // save works with no internet, a cloud save does not.
  if (options.localOnly) {
    const note = document.createElement('div');
    note.className = 'sm-we-local-note';
    note.id = 'smWeLocalNote';
    note.textContent = options.localNote || 'Захира дар ҳамин компютер · ин ҳуҷҷат бе интернет кор мекунад';
    topbar.querySelector('[data-we-save]')?.before(note);
  }

  const onSaveClick = async () => {
    if (!options.onSave) return;
    // A first save asks for the name once. The caller decides whether that matters
    // (`askTitle`), so cloud template drafts keep their existing behaviour.
    if (options.askTitle && !titleAsked) {
      const picked = await options.askTitle(titleText);
      if (picked === null) return;
      titleAsked = true;
      const clean = String(picked || '').trim().slice(0, 180);
      if (clean) {
        titleText = clean;
        const titleEl = topbar.querySelector('.sm-we-doc-title');
        if (titleEl) titleEl.textContent = clean;
      }
    }
    const btn = topbar.querySelector('[data-we-save]');
    if (btn) { setBtnLoading(btn, true); btn.innerHTML = `<span>${escapeHtml(t.saving)}</span>`; }
    try {
      const setup = editor.getPageSetup();
      const payload = compressDocPayload({
        title: titleText,
        html: editor.getHtml(),
        pageOrientation: setup.pageOrientation,
        pageMarginsMm: setup.pageMarginsMm,
      });
      const res = await options.onSave({
        ...payload,
        // The compressed payload carries no title (it is meant for the cloud template
        // draft), so the caller gets the one that is on screen right now.
        title: titleText,
        html: editor.getHtml(),
        ...setup,
      });
      // A save reports where the bytes actually are. The editor never turns a download
      // into "saved in the system": that sentence is only shown when a caller says so.
      const savedText = res?.savedText || t.saved;
      editor.markSaved(savedText);
      if (res?.quota) {
        const qb = topbar.querySelector('#smWeQuotaBadge');
        if (qb) qb.textContent = `${t.draftsQuota}: ${res.quota.drafts_used ?? 0}/${res.quota.drafts_limit ?? 50}`;
      }
      showEditorToast(savedText);
    } catch (err) {
      showEditorToast(err?.message || 'Хатои сабт');
    } finally {
      if (btn) { setBtnLoading(btn, false); btn.innerHTML = `${smIcon('save', 14)}<span>${escapeHtml(options.saveLabel || t.save)}</span>`; }
    }
  };

  const onResetClick = async () => {
    if (!options.onReset) return;
    const ok = await smConfirm({
      title: t.confirmResetTitle,
      message: t.confirmReset,
      confirmLabel: t.confirmYes,
      cancelLabel: t.confirmCancel,
      danger: true,
      night: currentTheme === 'night',
    });
    if (!ok) return;
    const freshHtml = await options.onReset();
    if (typeof freshHtml === 'string') {
      editor.setHtml(freshHtml);
    }
  };

  const onPrintClick = async () => {
    const setup = editor.getPageSetup();
    const html = editor.getHtml();
    try {
      await options.onPrint?.({ platform: getNativePlatformName(), title: titleText });
    } catch {
      // Audit failures never block printing
    }

    if (window.smartmaktabDesktop?.printProtected) {
      const res = await window.smartmaktabDesktop.printProtected({
        title: titleText,
        html,
        pageOrientation: setup.pageOrientation,
        pageMarginsMm: setup.pageMarginsMm,
      });
      if (!res?.ok && !res?.cancelled) showEditorToast(res?.error || t.printBlocked);
      return;
    }

    if (window.SmartMaktabNative?.printProtected) {
      window.SmartMaktabNative.printProtected(JSON.stringify({
        title: titleText,
        html,
        pageOrientation: setup.pageOrientation,
        pageMarginsMm: setup.pageMarginsMm,
      }));
      return;
    }

    const sheetCopy = document.createElement('div');
    sheetCopy.className = 'sm-we-sheet';
    sheetCopy.innerHTML = sanitizeDocHtml(html);
    runProtectedWebPrint({
      orientation: setup.pageOrientation,
      marginsMm: setup.pageMarginsMm,
      contentEl: sheetCopy,
    });
  };

  const cleanupFns = [];
  let closing = false;
  const closeFn = async () => {
    if (closing) return;
    if (editor.isDirty()) {
      closing = true;
      const ok = await smConfirm({
        title: t.confirmCloseTitle,
        message: options.localOnly
          ? (document.documentElement.lang === 'ru'
              ? 'Есть несохранённые изменения. Закрыть редактор без сохранения?'
              : 'Тағйироти сабтнашуда мавҷуд аст. Муҳаррир бе сабт пӯшида шавад?')
          : t.confirmClose,
        confirmLabel: t.confirmYes,
        cancelLabel: t.confirmCancel,
        danger: true,
        night: currentTheme === 'night',
      });
      closing = false;
      if (!ok) return;
    }
    for (const fn of cleanupFns) fn();
    aliyaCtrl?.destroy?.();
    editor.destroy();
    modal.remove();
    // A caller can refuse to let the editor go (for example when closing would hide a
    // document that was never saved anywhere). It runs after the interface is gone, so a
    // refusal must be able to re-open the same work instead of losing it.
    try { options.onClose?.(); } catch {}
  };

  topbar.querySelector('[data-we-template]')?.addEventListener('click', async () => {
    await closeFn();
    if (!modal.isConnected) options.onChooseTemplate?.();
  });
  topbar.querySelector('[data-we-save]')?.addEventListener('click', onSaveClick);
  topbar.querySelector('[data-we-save-device]')?.addEventListener('click', () => {
    const setup=editor.getPageSetup();
    const margins=setup.pageMarginsMm;
    const html=`<!doctype html><html lang="tg"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(titleText)}</title><style>@page{size:A4 ${setup.pageOrientation};margin:${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm}body{font-family:"Times New Roman",serif;font-size:14pt;color:#111;background:#fff;line-height:1.4}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #555;padding:4px}img{max-width:100%}</style></head><body>${sanitizeDocHtml(editor.getHtml())}</body></html>`;
    downloadBytes(new TextEncoder().encode(html),`SmartMaktab-document-${Date.now()}.html`,'text/html;charset=utf-8');
    showEditorToast(t.deviceSaved);
  });

  topbar.querySelector('[data-we-reset]')?.addEventListener('click', onResetClick);
  topbar.querySelector('[data-we-print]')?.addEventListener('click', onPrintClick);
  topbar.querySelectorAll('[data-we-close]').forEach((b) => b.addEventListener('click', closeFn));

  // The system "back" on Android and Escape on a computer must behave like the close
  // button: same unsaved-changes question, never a silent exit.
  const onSystemBack = (event) => {
    if (!event.cancelable) return;
    event.preventDefault();
    void closeFn();
  };
  document.addEventListener('sm:native-back', onSystemBack);
  cleanupFns.push(() => document.removeEventListener('sm:native-back', onSystemBack));

  const onKeyDown = (e) => {
    const key = String(e.key || '').toLowerCase();
    if (key === 'escape' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // A dialog opened from the editor owns Escape until it closes itself.
      if (document.querySelector('.sm-dlg-backdrop')) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      void closeFn();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key === 's') {
      e.preventDefault();
      onSaveClick();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key === 'p') {
      e.preventDefault();
      onPrintClick();
      return;
    }
    if (
      key === 'printscreen' ||
      e.key === 'F12' ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === 'i' || key === 'j' || key === 'c' || key === 's')) ||
      ((e.ctrlKey || e.metaKey) && key === 'u')
    ) {
      e.preventDefault();
      if (key === 'printscreen') {
        editor.setPrivacyShield(true);
        navigator.clipboard?.writeText?.(t.printBlocked).catch(() => {});
        setTimeout(() => editor.setPrivacyShield(false), 1800);
      }
      showEditorToast(t.printBlocked);
    }
  };
  const onBlur = () => editor.setPrivacyShield(true);
  const onFocus = () => editor.setPrivacyShield(false);
  const onVisibility = () => editor.setPrivacyShield(document.hidden);
  const onPayOpen = () => { void closeFn(); };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);
  window.addEventListener('sm:open-payment-wizard', onPayOpen);
  document.addEventListener('visibilitychange', onVisibility);
  cleanupFns.push(() => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('sm:open-payment-wizard', onPayOpen);
    document.removeEventListener('visibilitychange', onVisibility);
  });

  return { close: closeFn, editor };
}

export async function openPdfDocumentModal(options = {}) {
  ensureWordEditorStyles();
  const t = getEditorTexts();
  let currentTheme = getStoredEditorTheme();
  let zoom = 1;
  let pdfDoc = null;
  let destroyed = false;

  const modal = document.createElement('div');
  modal.className = `sm-we-modal pdf-mode${currentTheme === 'night' ? ' night' : ''}`;
  modal.id = 'smPdfViewerModal';

  const topbar = document.createElement('div');
  topbar.className = 'sm-we-topbar';
  const titleText = String(options.title || 'Ҳуҷҷати PDF');
  const renderPdfThemeLabel = (modeName) => modeName === 'night'
    ? `${smIcon('sun', 14)}<span>${escapeHtml(t.themeDay)}</span>`
    : `${smIcon('moon', 14)}<span>${escapeHtml(t.themeNight)}</span>`;
  topbar.innerHTML = `
    <div class="sm-we-title-wrap">
      <span class="sm-we-app-icon" aria-hidden="true">PDF</span>
      <h2 class="sm-we-doc-title">${escapeHtml(titleText)}</h2>
      <span class="sm-we-badge" style="display:inline-flex;align-items:center;gap:4px;">${smIcon('lock', 12)}<span>${escapeHtml(t.pdfReadOnlyBadge)}</span></span>
    </div>
    <div class="sm-we-actions">
      <button type="button" class="sm-we-topbtn theme" data-we-theme>${renderPdfThemeLabel(currentTheme)}</button>
      <button type="button" class="sm-we-topbtn print" data-we-print disabled>${smIcon('printer', 14)}<span>${escapeHtml(t.print)}</span></button>
      <button type="button" class="sm-we-topbtn" data-we-close>${smIcon('x', 14)}<span>${escapeHtml(t.close)}</span></button>
    </div>
  `;
  modal.appendChild(topbar);

  if (options.strictNativeOnly && !isRunningInsideProtectedNativeApp()) {
    const block = document.createElement('div');
    block.className = 'sm-we-strict-block';
    block.innerHTML = `
      <div style="margin-bottom:10px;color:#991b1b;">${smIcon('shieldCheck', 40)}</div>
      <h3 style="margin:0 0 8px">${escapeHtml(t.strictNativeTitle)}</h3>
      <p style="margin:0 0 16px;opacity:.82;line-height:1.45">${escapeHtml(t.strictNativeBody)}</p>
      <button type="button" class="sm-we-topbtn" style="background:#991b1b;border-color:#991b1b" data-we-close>${escapeHtml(t.close)}</button>
    `;
    modal.appendChild(block);
    document.body.appendChild(modal);
    const closeFn = () => modal.remove();
    modal.querySelectorAll('[data-we-close]').forEach((b) => b.addEventListener('click', closeFn));
    return { close: closeFn };
  }

  const workspace = document.createElement('div');
  workspace.className = 'sm-we-workspace';
  const pagesEl = document.createElement('div');
  pagesEl.className = 'sm-pdf-pages';
  pagesEl.innerHTML = `<div class="sm-pdf-loading">${escapeHtml(t.pdfLoading)}</div>`;

  const privacyVeil = document.createElement('div');
  privacyVeil.className = 'sm-we-privacy-veil';
  privacyVeil.innerHTML = `<strong style="display:inline-flex;align-items:center;gap:6px;">${smIcon('lock', 18)}<span>${escapeHtml(t.privacyTitle)}</span></strong><p style="opacity:.85;margin-top:8px">${escapeHtml(t.privacySub)}</p>`;

  workspace.append(privacyVeil, pagesEl);
  modal.appendChild(workspace);

  const statusBar = document.createElement('div');
  statusBar.className = 'sm-we-statusbar';
  const leftStatus = document.createElement('span');
  leftStatus.textContent = t.pdfReadOnlyBadge;
  const rightStatus = document.createElement('div');
  rightStatus.style.display = 'flex';
  rightStatus.style.alignItems = 'center';
  rightStatus.style.gap = '6px';
  rightStatus.innerHTML = `
    <button type="button" class="sm-we-btn" data-zoom="out">−</button>
    <span data-zoom-label style="min-width:42px;text-align:center">100%</span>
    <button type="button" class="sm-we-btn" data-zoom="in">+</button>
  `;
  statusBar.append(leftStatus, rightStatus);
  modal.appendChild(statusBar);

  document.body.appendChild(modal);

  // Anti-export / anti-contextmenu / anti-drag guards
  workspace.addEventListener('contextmenu', (e) => e.preventDefault());
  workspace.addEventListener('dragstart', (e) => e.preventDefault());

  const themeBtn = topbar.querySelector('[data-we-theme]');
  themeBtn?.addEventListener('click', () => {
    currentTheme = currentTheme === 'night' ? 'day' : 'night';
    modal.classList.toggle('night', currentTheme === 'night');
    setStoredEditorTheme(currentTheme);
    themeBtn.innerHTML = renderPdfThemeLabel(currentTheme);
  });

  async function renderAllPages() {
    if (!pdfDoc || destroyed) return;
    const zLbl = statusBar.querySelector('[data-zoom-label]');
    if (zLbl) zLbl.textContent = `${Math.round(zoom * 100)}%`;
    pagesEl.innerHTML = '';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const maxWidth = Math.max(320, Math.min(820, workspace.clientWidth - 48)) * zoom;

    for (let p = 1; p <= pdfDoc.numPages; p += 1) {
      if (destroyed) return;
      const page = await pdfDoc.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const fitScale = maxWidth / baseVp.width;
      const cssVp = page.getViewport({ scale: fitScale });
      const renderVp = page.getViewport({ scale: fitScale * dpr });

      const card = document.createElement('div');
      card.className = 'sm-pdf-page-card';
      card.style.width = `${Math.round(cssVp.width)}px`;

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(renderVp.width);
      canvas.height = Math.round(renderVp.height);
      canvas.style.width = `${Math.round(cssVp.width)}px`;
      canvas.style.height = `${Math.round(cssVp.height)}px`;

      const badge = document.createElement('span');
      badge.className = 'sm-pdf-page-num';
      badge.textContent = `${p} / ${pdfDoc.numPages}`;

      card.append(canvas, badge);
      pagesEl.appendChild(card);

      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
    }
    leftStatus.textContent = `${t.pdfPagesLabel}: ${pdfDoc.numPages} · ${t.pdfReadOnlyBadge}`;
  }

  statusBar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-zoom]');
    if (!btn || !pdfDoc) return;
    zoom = btn.dataset.zoom === 'in' ? Math.min(1.6, zoom + 0.15) : Math.max(0.6, zoom - 0.15);
    renderAllPages();
  });

  const onPrintClick = async () => {
    if (!pdfDoc) return;
    const printBtn = topbar.querySelector('[data-we-print]');
    if (printBtn) printBtn.disabled = true;
    try {
      await options.onPrint?.({ platform: getNativePlatformName(), title: titleText });
    } catch {
      // Audit failure must not block print
    }

    try {
      const container = document.createElement('div');
      const imgTags = [];
      let firstLandscape = false;
      for (let p = 1; p <= pdfDoc.numPages; p += 1) {
        const page = await pdfDoc.getPage(p);
        const vp = page.getViewport({ scale: 2.0 });
        if (p === 1 && vp.width > vp.height) firstLandscape = true;
        const off = document.createElement('canvas');
        off.width = Math.round(vp.width);
        off.height = Math.round(vp.height);
        await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
        const dataUrl = off.toDataURL('image/jpeg', 0.92);
        const img = document.createElement('img');
        img.className = 'sm-pdf-print-img sm-pdf-page-img';
        img.src = dataUrl;
        img.alt = '';
        container.appendChild(img);
        imgTags.push(`<img class="sm-pdf-page-img" src="${dataUrl}" alt="">`);
      }

      const orient = firstLandscape ? 'landscape' : 'portrait';
      if (window.smartmaktabDesktop?.printProtected) {
        const res = await window.smartmaktabDesktop.printProtected({
          title: titleText,
          html: imgTags.join(''),
          pageOrientation: orient,
          pageMarginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
        });
        if (!res?.ok && !res?.cancelled) showEditorToast(res?.error || t.printBlocked);
        return;
      }

      if (window.SmartMaktabNative?.printProtected) {
        window.SmartMaktabNative.printProtected(JSON.stringify({
          title: titleText,
          html: imgTags.join(''),
          pageOrientation: orient,
          pageMarginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
        }));
        return;
      }

      runProtectedWebPrint({
        orientation: orient,
        marginsMm: null,
        contentEl: container,
      });
    } finally {
      if (printBtn && !destroyed) printBtn.disabled = false;
    }
  };

  const cleanupFns = [];
  const closeFn = () => {
    if (destroyed) return;
    destroyed = true;
    for (const fn of cleanupFns) fn();
    try { pdfDoc?.destroy?.(); } catch {}
    modal.remove();
    options.onClose?.();
  };

  topbar.querySelector('[data-we-print]')?.addEventListener('click', onPrintClick);
  topbar.querySelectorAll('[data-we-close]').forEach((b) => b.addEventListener('click', closeFn));

  const onKeyDown = (e) => {
    const key = String(e.key || '').toLowerCase();
    if (key === 'escape') {
      e.preventDefault();
      closeFn();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key === 'p') {
      e.preventDefault();
      onPrintClick();
      return;
    }
    if (
      ((e.ctrlKey || e.metaKey) && (key === 's' || key === 'u' || key === 'c')) ||
      key === 'printscreen' ||
      e.key === 'F12' ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === 'i' || key === 'j' || key === 'c' || key === 's'))
    ) {
      e.preventDefault();
      if (key === 'printscreen') {
        privacyVeil.classList.add('active');
        navigator.clipboard?.writeText?.(t.printBlocked).catch(() => {});
        setTimeout(() => privacyVeil.classList.remove('active'), 1800);
      }
      showEditorToast(t.printBlocked);
    }
  };
  const onBlur = () => privacyVeil.classList.add('active');
  const onFocus = () => privacyVeil.classList.remove('active');
  const onVisibility = () => privacyVeil.classList.toggle('active', document.hidden);

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);
  cleanupFns.push(() => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
  });

  try {
    const rawBytes = options.pdfBytes instanceof Uint8Array
      ? options.pdfBytes
      : await options.loadPdfBytes?.();
    if (destroyed) return { close: closeFn };
    if (!rawBytes || !rawBytes.byteLength) throw new Error(t.pdfError);

    const rootUrl = resolveAppRootUrl();
    const engine = await import(new URL('vendor/pdf/pdf.min.mjs', rootUrl).href);
    engine.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf/pdf.worker.min.mjs', rootUrl).href;
    const task = engine.getDocument({
      data: rawBytes,
      isEvalSupported: false,
      enableXfa: false,
      useWasm: false,
      maxImageSize: 16000000,
      standardFontDataUrl: new URL('vendor/pdf/standard_fonts/', rootUrl).href,
    });
    pdfDoc = await task.promise;
    if (destroyed) return { close: closeFn };
    const printBtn = topbar.querySelector('[data-we-print]');
    if (printBtn) printBtn.disabled = false;
    await renderAllPages();
  } catch (err) {
    if (!destroyed) {
      pagesEl.innerHTML = `<div class="sm-pdf-loading" style="color:#dc2626">${escapeHtml(err?.message || t.pdfError)}</div>`;
    }
  }

  return { close: closeFn };
}
