import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('shared UI foundation defines accessible controls and a separate touch-first APK layer', async () => {
  const [styles, nativeShell, workspaceView, phase2, startup] = await Promise.all([
    read('../shared/cabinets.css'),
    read('../shared/native-shell.mjs'),
    read('../shared/workspace-view.mjs'),
    read('../shared/phase2-panels.mjs'),
    read('../startup/index.template.html'),
  ]);

  assert.match(styles, /SmartMaktab UI foundation — shared desktop shell \+ touch-first Android layer/);
  assert.match(styles, /:root:not\(\[data-theme="dark"\]\)/);
  assert.match(styles, /--sm-focus:/);
  assert.match(styles, /\.button:focus-visible/);
  assert.match(styles, /prefers-reduced-motion:reduce/);
  assert.match(styles, /\.sm-workspace-shell \.sm-home-split-grid\{grid-template-columns:minmax\(220px,\.9fr\) minmax\(280px,1\.15fr\) minmax\(170px,\.72fr\)!important/);
  assert.match(styles, /@media screen and \(min-width:1280px\)/);
  assert.match(styles, /three work zones/);
  assert.match(styles, /Tajik-first desktop density/);
  assert.match(styles, /Phase 1 — PC dashboard and daily-work surfaces/);
  assert.match(styles, /grid-template-columns:minmax\(220px,\.9fr\) minmax\(280px,1\.15fr\) minmax\(170px,\.72fr\)!important/);
  assert.match(styles, /min-width:900px\) and \(max-width:1279px\)/);
  assert.match(styles, /white-space:normal;overflow-wrap:anywhere/);
  assert.match(styles, /html\.sm-native-android/);
  assert.match(styles, /html\.sm-native-android #workspaceSettingsToggle/);
  assert.match(styles, /html\.sm-native-android \.sm-aliya-header-btn/);
  assert.match(styles, /min-height:48px!important/);
  assert.match(styles, /Phase 2 — APK workspace/);
  assert.match(nativeShell, /bridge\|\|globalThis\.SmartMaktabNative\)document\.documentElement\.classList\.add\('sm-native-android'\)/);
  assert.match(workspaceView, /button\.setAttribute\('aria-current','page'\)/);
  assert.match(phase2, /tile\.setAttribute\('aria-controls', panelId\)/);

  assert.match(startup, /Shared SmartMaktab form and button rhythm/);
  assert.match(startup, /\.button,\.theme-toggle\{min-height:48px\}/);
});

test('shared dialogs provide Tajik mobile controls, labelled semantics and keyboard focus containment', async () => {
  const dialog = await read('../shared/sm-dialog.mjs');
  assert.match(dialog, /html\.sm-native-android \.sm-dlg-card \{ width: 100%; max-height: 90dvh/);
  assert.match(dialog, /html\.sm-native-android \.sm-dlg-btn \{ min-height: 48px/);
  assert.ok(dialog.includes("setAttribute('aria-labelledby', `${dialogId}Title`)"));
  assert.match(dialog, /aria-describedby/);
  assert.match(dialog, /document\.addEventListener\('keydown', trapFocus, true\)/);
  assert.match(dialog, /document\.removeEventListener\('keydown', trapFocus, true\)/);
  assert.match(dialog, /'Пӯшидан'/);
  assert.match(dialog, /okLabel = 'Хуб'/);
});

test('Android document drawers and editor toolbars use touch-sized controls and safe-area sheets', async () => {
  const [sidebar, editor] = await Promise.all([
    read('../shared/doc-sidebar.mjs'),
    read('../shared/doc-word-editor.mjs'),
  ]);
  assert.match(sidebar, /html\.sm-native-android \.sm-doc-dialog-backdrop\{align-items:flex-end/);
  assert.match(sidebar, /max-height:90dvh;overflow:auto;border-radius:22px 22px 0 0/);
  assert.match(sidebar, /\.sm-doc-dialog :is\(button,input,select,textarea\)\{min-height:48px;font-size:16px\}/);
  assert.match(editor, /html\.sm-native-android \.sm-we-tab,html\.sm-native-android \.sm-we-tj-btn\{min-height:44px\}/);
  assert.match(editor, /html\.sm-native-android \.sm-we-color\{width:44px;height:44px;min-width:44px\}/);
});

test('generated cabinet pages and startup carry the approved shared visual foundation', async () => {
  const [cabinet, startup] = await Promise.all([
    read('../cabinets/school/teacher.html'),
    read('../index.html'),
  ]);
  assert.match(cabinet, /SmartMaktab UI foundation — shared desktop shell/);
  assert.match(startup, /Shared SmartMaktab form and button rhythm/);
});
