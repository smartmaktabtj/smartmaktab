import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createAliyaDocxBytes, safeSlug } from '../shared/reader-doc-export.mjs';
import { buildSimpleDocxBytes } from '../shared/spreadsheet-import.mjs';

if (!globalThis.location) globalThis.location = { protocol: 'https:', hostname: 'smartmaktabtj.github.io', href: 'https://smartmaktabtj.github.io/smartmaktab/cabinets/school/teacher.html' };
if (!globalThis.window) globalThis.window = { origin: 'https://smartmaktabtj.github.io' };
if (!globalThis.document) {
  globalThis.document = {
    baseURI: 'https://smartmaktabtj.github.io/smartmaktab/cabinets/school/teacher.html',
    getElementById: () => null,
    querySelector: () => null,
    documentElement: { lang: 'tg' },
  };
}

const gw = await import('../shared/reader-gateway.mjs');
const aliyaSchool = await import('../shared/aliya-school-assistant.mjs');
const aliyaWord = await import('../shared/aliya-word-assistant.mjs');

test('MiniZip DOCX exporter creates valid OOXML archive with Tajik/Russian markdown', () => {
  const bytes = createAliyaDocxBytes({
    title: 'Хулосаи мавзӯъ',
    bookName: 'Информатика — синфи 7',
    pageLabel: 'Саҳифаи 12',
    markdown: '## Мавзӯи нав\n\n[[Муҳаммад Хоразмӣ]] асосгузори **алгоритм** мебошад.\n\n- Нуктаи <1> & "2"\n\n| Мафҳум | Маъно |\n| --- | --- |\n| Алгоритм | Пайдарпайии амалҳо |\n\n@@МАВЗӮЪ: Таърихи алгоритм',
  });
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.includes('[Content_Types].xml'));
  assert.ok(text.includes('word/document.xml'));
  assert.ok(text.includes('word/header1.xml'));
  assert.ok(text.includes('Муҳаммад Хоразмӣ'));
  assert.ok(text.includes('алгоритм'));
  assert.ok(text.includes('&lt;1&gt; &amp; &quot;2&quot;'));
  assert.ok(!text.includes('@@МАВЗӮЪ'));
  assert.equal(safeSlug('Информатика — синфи 7!'), 'Информатика_синфи_7');
});

test('Aliya gateway defaults to sharipovip-aliya-gateway.hf.space in production and extracts topics', () => {
  assert.equal(gw.DEFAULT_ALIYA_GATEWAY, 'https://sharipovip-aliya-gateway.hf.space');
  assert.equal(gw.gatewayEnabled, true);
  assert.equal(gw.gatewayEndpoint(), 'https://sharipovip-aliya-gateway.hf.space');
  const parsed = gw.extractAliyaTopic('## Мавзӯъ\nМатни асосӣ.\n@@МАВЗӮЪ: Алгоритмҳо');
  assert.equal(parsed.topic, 'Алгоритмҳо');
  assert.equal(parsed.body, '## Мавзӯъ\nМатни асосӣ.');
});

test('pdf-reader defines 12 paper colors and curl module is bundled into teacher cabinet', async () => {
  const src = await readFile(new URL('../shared/pdf-reader.mjs', import.meta.url), 'utf8');
  const matches = src.match(/\{\s*id:\s*'[a-z]+'/g) || [];
  assert.equal(matches.length, 12);
  const teacherHtml = await readFile(new URL('../cabinets/school/teacher.html', import.meta.url), 'utf8');
  assert.ok(teacherHtml.includes('reader-paper-tint'));
  assert.ok(teacherHtml.includes('reader-curl-layer'));
  const m = teacherHtml.match(/id="sm-inline-source"\s+data-code="([^"]+)"/);
  assert.ok(m, 'inline script bundle missing in teacher.html');
  const decodedJs = Buffer.from(m[1], 'base64').toString('utf8');
  assert.ok(decodedJs.includes('sharipovip-aliya-gateway.hf.space'));
  assert.ok(decodedJs.includes('word/header1.xml'));
  assert.ok(decodedJs.includes('reader-curl-surface'));
});

test('Aliya purchase gate fails closed without session or license and formats role-scoped school context', () => {
  const noAuth = aliyaSchool.checkAliyaPurchaseAccess({});
  assert.equal(noAuth.allowed, false);
  assert.equal(noAuth.reason, 'auth_required');

  const noAddon = aliyaSchool.checkAliyaPurchaseAccess({ accessToken: 'tok', aliyaEnabled: false });
  assert.equal(noAddon.allowed, false);
  assert.equal(noAddon.reason, 'aliya_not_purchased');

  const paid = aliyaSchool.checkAliyaPurchaseAccess({ accessToken: 'tok', aliyaEnabled: true });
  assert.equal(paid.allowed, true);

  const superAdmin = aliyaSchool.checkAliyaPurchaseAccess({ isSuperAdmin: true, aliyaEnabled: false });
  assert.equal(superAdmin.allowed, true);
  assert.equal(superAdmin.reason, 'super_admin');

  const teacherPrompt = aliyaSchool.formatAliyaContextForAi({
    allowed: true,
    scope: 'teacher',
    school: { name: 'МТМУ № 88', total_students: 600, total_boys: 310, total_girls: 290, classes_count: 24 },
    self: { full_name: 'Устод Карим', active_position: 'school-teacher', my_workloads: [{ subject: 'Математика', weekly_hours: 18, class_codes: ['5А'] }] },
  });
  assert.ok(teacherPrompt.includes('МТМУ № 88'));
  assert.ok(teacherPrompt.includes('ҚОИДАИ МАХФИЯТ'));

  const dirPrompt = aliyaSchool.formatAliyaContextForAi({
    allowed: true,
    scope: 'director',
    school: { name: 'МТМУ № 88', total_students: 600 },
    payroll: { base_rate_18h_tjs: 2000, class_leadership_tjs: 200, notebook_check_tjs: 100 },
    staff_workloads: [{ teacher_name: 'Каримов А.', subject: 'Физика', weekly_hours: 18, class_codes: ['9А'], gross_tjs: 2400, net_tjs: 2088 }],
  });
  assert.ok(dirPrompt.includes('2400 сом.'));
  assert.ok(!dirPrompt.includes('ҚОИДАИ МАХФИЯТ'));
});

test('Aliya Word assistant extracts .docx text, converts Markdown tables cleanly, and Kitobkhona reader is stripped of ratings', async () => {
  const docxBytes = buildSimpleDocxBytes('Нақшаи солона', ['№', 'Чорабинӣ'], [['1', 'Маҷлиси омӯзгорон']]);
  const extracted = aliyaWord.extractDocxText(docxBytes);
  assert.ok(extracted.includes('Нақшаи солона'));
  assert.ok(extracted.includes('Маҷлиси омӯзгорон'));

  const html = aliyaWord.markdownReplyToWordHtml('## Нақшаи моҳи ноябр\n\n| № | Чорабинӣ |\n| --- | --- |\n| 1 | **Дарси кушод** |');
  const compact = html.replace(/\s*\n\s*/g, '');
  assert.ok(compact.includes('<h2>Нақшаи моҳи ноябр</h2>'));
  assert.ok(compact.includes('<table><thead><tr><th>№</th><th>Чорабинӣ</th></tr></thead>'));
  assert.ok(compact.includes('<td><strong>Дарси кушод</strong></td>'));

  const readerHtml = await readFile(new URL('../kitobkhona/reader.html', import.meta.url), 'utf8');
  assert.ok(!readerHtml.includes('id="ratingRow"'));
  assert.ok(!readerHtml.includes('id="btnFav"'));
  assert.ok(!readerHtml.includes('id="btnLike"'));
  assert.ok(!readerHtml.includes('function rateBook'));

  const bridgeJs = await readFile(new URL('../kitobkhona/aliya/smartmaktab-bridge.js', import.meta.url), 'utf8');
  assert.ok(bridgeJs.includes('SmartMaktabAliyaBridge'));
  assert.ok(bridgeJs.includes('get_aliya_school_context'));
});

test('Unified book cache, Day-default reader, 4-sided Word rulers, restricted workload roles, and Rohbari sinf permissions', async () => {
  const { saveBookOffline, getCachedBook, isBookCached, deleteCachedBook } = await import('../shared/book-cache.mjs');
  const testUrl = 'https://raw.githubusercontent.com/sharipovip/books/main/test-cache-unit.pdf';
  const payload = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  await saveBookOffline(testUrl, payload);
  assert.equal(await isBookCached(testUrl), true);
  const loaded = await getCachedBook(testUrl);
  assert.ok(loaded instanceof Uint8Array);
  assert.equal(loaded.byteLength, payload.byteLength);
  await deleteCachedBook(testUrl);
  assert.equal(await isBookCached(testUrl), false);

  const readerHtml = await readFile(new URL('../kitobkhona/reader.html', import.meta.url), 'utf8');
  assert.ok(readerHtml.includes("setTheme('light'"), 'reader.html must default to Day/Light mode');
  assert.ok(readerHtml.includes('@media (min-width: 821px)'), 'reader.html must include desktop side-rail layout');

  const wordEditorSrc = await readFile(new URL('../shared/doc-word-editor.mjs', import.meta.url), 'utf8');
  for (const side of ['top', 'bottom', 'left', 'right']) {
    assert.ok(wordEditorSrc.includes(`dataset.rulerSide = '${side}'`), `doc-word-editor.mjs missing ${side} ruler`);
  }
  assert.ok(wordEditorSrc.includes('data-action="toggleRulers"'));

  const panelsSrc = await readFile(new URL('../shared/phase2-panels.mjs', import.meta.url), 'utf8');
  assert.match(
    panelsSrc,
    /const canWorkload = !isAuthority && \['school-accountant', 'school-director', 'school-academic-deputy', 'school-upbringing-deputy'\]\.includes\(cabinetId\)/,
  );
  assert.ok(panelsSrc.includes('id="smRohSaveMatrixBtn"'), 'Rohbari sinf inline quarter-grade matrix save button missing');
  assert.ok(panelsSrc.includes('id="smRohImportFile"'), 'Rohbari sinf PC student import input missing');

  const { resolvePhase2Context } = await import('../shared/phase2-store.mjs');
  const rohCtx = resolvePhase2Context({ cabinetId: 'school-class-teacher', organizationId: 'demo-88', organizationName: 'МТМУ № 88' });
  assert.equal(rohCtx.canApproveStudentUpdates, true, 'school-class-teacher must write/approve students directly without approval');
});


