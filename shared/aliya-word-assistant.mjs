import { unzipSync, strFromU8 } from './vendor/fflate.mjs';
import { appRoot } from './cabinet-runtime.mjs';
import { DEFAULT_ALIYA_GATEWAY } from './reader-gateway.mjs';
import { escapeHtml, sanitizeDocHtml } from './doc-template-engine.mjs';
import {
  checkAliyaPurchaseAccess,
  fetchRoleScopedAliyaContext,
  formatAliyaContextForAi,
  showAliyaPurchaseGateDialog,
} from './aliya-school-assistant.mjs';
import { smIcon, setBtnLoading } from './sm-icons.mjs';

const ASSISTANT_CSS = `
@keyframes smWeAliyaSlideIn{from{opacity:0;transform:translateX(20px)}to{opacity:1;transform:translateX(0)}}
.sm-we-body-split{flex:1;min-height:0;display:flex;width:100%;overflow:hidden;position:relative}
.sm-we-editor-pane{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;transition:width .24s cubic-bezier(.22,1,.36,1)}
.sm-we-aliya-drawer{width:min(400px,42vw);min-width:310px;border-left:1px solid var(--we-border,#d1d9e6);background:var(--we-surface,#fff);color:var(--we-text,#1e293b);display:flex;flex-direction:column;height:100%;overflow:hidden;box-shadow:-8px 0 28px rgba(15,23,42,.12);z-index:5;animation:smWeAliyaSlideIn .24s cubic-bezier(.22,1,.36,1)}
.sm-we-modal.night .sm-we-aliya-drawer{background:#131d2b;border-left-color:#2d3b50;color:#e2e8f0}
.sm-we-aliya-drawer[hidden]{display:none !important}
.sm-we-aliya-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--we-border,#d1d9e6);background:linear-gradient(135deg,rgba(232,201,109,.16),rgba(24,90,189,.08))}
.sm-we-modal.night .sm-we-aliya-head{background:linear-gradient(135deg,rgba(232,201,109,.12),rgba(15,23,42,.8))}
.sm-we-aliya-head strong{font-size:13.5px;display:flex;align-items:center;gap:6px}
.sm-we-aliya-scroll{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;scroll-behavior:smooth}
.sm-we-aliya-box{border:1px solid var(--we-border,#d1d9e6);border-radius:10px;padding:9px 10px;background:var(--we-surface-2,#f8fafc);display:flex;flex-direction:column;gap:7px;transition:border-color .18s ease,box-shadow .18s ease}
.sm-we-modal.night .sm-we-aliya-box{background:#1b2637;border-color:#2d3b50}
.sm-we-aliya-box label{font-size:11.5px;font-weight:700;color:var(--we-muted,#64748b)}
.sm-we-aliya-chips{display:flex;flex-wrap:wrap;gap:6px}
.sm-we-aliya-chip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--we-border,#cbd5e1);background:var(--we-surface,#fff);color:var(--we-text,#1e293b);border-radius:8px;padding:6px 9px;font-size:11.5px;font-weight:600;cursor:pointer;text-align:left;transition:background .16s ease,border-color .16s ease,transform .14s cubic-bezier(.22,1,.36,1),box-shadow .16s ease}
.sm-we-aliya-chip.is-loading::before{content:'';width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:sm-spin .65s linear infinite;flex-shrink:0}
.sm-we-aliya-chip:hover:not(:disabled){background:var(--we-accent-soft,#e8f0fe);border-color:var(--we-accent,#185abd);transform:translateY(-1px)}
.sm-we-aliya-chip:active:not(:disabled){transform:translateY(0) scale(.98)}
.sm-we-aliya-chip:disabled{opacity:.55;cursor:not-allowed}
.sm-we-aliya-input{width:100%;box-sizing:border-box;border:1px solid var(--we-border,#cbd5e1);border-radius:8px;padding:7px 9px;font-size:12.5px;background:var(--we-surface,#fff);color:var(--we-text,#1e293b);font-family:inherit;resize:vertical}
.sm-we-modal.night .sm-we-aliya-input,.sm-we-modal.night .sm-we-aliya-chip{background:#0f172a;color:#e2e8f0;border-color:#334155}
.sm-we-aliya-btn-gold{background:linear-gradient(135deg,#e8c96d,#c89b3b) !important;color:#0f172a !important;border-color:#b88939 !important;font-weight:700 !important}
.sm-we-aliya-preview{border:1px solid var(--we-border,#cbd5e1);border-radius:10px;padding:10px;background:var(--we-surface,#fff);max-height:260px;overflow-y:auto;font-size:12.5px;line-height:1.45}
.sm-we-modal.night .sm-we-aliya-preview{background:#0f172a;border-color:#334155}
.sm-we-aliya-preview table{width:100%;border-collapse:collapse;margin:6px 0;font-size:11.5px}
.sm-we-aliya-preview th,.sm-we-aliya-preview td{border:1px solid var(--we-tbl-border,#475569);padding:4px 6px}
.sm-we-aliya-status{font-size:11.5px;color:var(--we-muted,#64748b);min-height:16px}
@media(max-width:860px){
  .sm-we-aliya-drawer{position:absolute;right:0;top:0;bottom:0;width:min(100%,390px);z-index:20}
}
`;

export function ensureWordAliyaStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('sm-word-aliya-styles')) return;
  const st = document.createElement('style');
  st.id = 'sm-word-aliya-styles';
  st.textContent = ASSISTANT_CSS;
  (document.head || document.documentElement).append(st);
}

const isRu = () => document.documentElement.lang === 'ru';
const txt = (tg, ru) => (isRu() ? ru : tg);

function decodeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

export function extractDocxText(bytes) {
  const files = unzipSync(new Uint8Array(bytes));
  const docXml = files['word/document.xml'];
  if (!docXml) return '';
  const xml = strFromU8(docXml);
  const blocks = [];
  const paragraphs = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
  for (const p of paragraphs) {
    const runs = [...p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(m => decodeXml(m[1]));
    const line = runs.join('').replace(/\s+/g, ' ').trim();
    if (line) blocks.push(line);
  }
  return blocks.join('\n').trim();
}

function resolvePdfAssetsRoot() {
  try {
    if (typeof location !== 'undefined' && /\/admin(?:\/|$)/.test(location.pathname)) {
      const prefix = location.pathname.replace(/\/admin(?:\/.*)?$/, '/');
      return new URL(prefix, location.origin);
    }
    return appRoot;
  } catch {
    return new URL('/', location.href);
  }
}

async function visionOcrDataUrl(dataUrl, promptHint = '') {
  const res = await fetch(`${DEFAULT_ALIYA_GATEWAY}/v1/vision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      image_base64: dataUrl,
      prompt: promptHint || 'Извлеки весь текст и таблицы с изображения максимально точно, сохраняя структуру строк и столбцов.',
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.detail || body?.error || `Vision HTTP ${res.status}`);
  return String(body?.reply || body?.text || '').trim();
}

function fileToImageDataUrl(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const maxSide = 1600;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.86));
      } catch (e) {
        reject(e);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('Image load failed'));
    };
    img.src = objUrl;
  });
}

export async function extractSourcePlanDocument(file, onProgress = null) {
  if (!file) return { text: '', kind: 'empty', name: '' };
  const name = String(file.name || 'document');
  const lower = name.toLowerCase();

  if (file.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower)) {
    onProgress?.(txt('Тасвир бо OCR Алия хонда мешавад…', 'Распознавание изображения через OCR Алия…'));
    const dataUrl = await fileToImageDataUrl(file);
    const text = await visionOcrDataUrl(dataUrl);
    return { text, kind: 'image-ocr', name };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  if (lower.endsWith('.docx')) {
    onProgress?.(txt('Хондани файли Word (.docx)…', 'Чтение файла Word (.docx)…'));
    const text = extractDocxText(bytes);
    return { text, kind: 'docx', name };
  }

  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
    onProgress?.(txt('Хондани саҳифаҳои PDF…', 'Чтение страниц PDF…'));
    const rootUrl = resolvePdfAssetsRoot();
    const pdfjs = await import(new URL('vendor/pdf/pdf.min.mjs', rootUrl).href);
    if (pdfjs.GlobalWorkerOptions) {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf/pdf.worker.min.mjs', rootUrl).href;
    }
    const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false, useWasm: false }).promise;
    const chunks = [];
    const maxPages = Math.min(10, doc.numPages);
    for (let p = 1; p <= maxPages; p += 1) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const pageText = (content.items || []).map(x => x.str || '').join(' ').replace(/\s+/g, ' ').trim();
      if (pageText.length >= 24) {
        chunks.push(`--- Саҳифаи ${p} ---\n${pageText}`);
      } else {
        onProgress?.(txt(`OCR-и саҳифаи сканшудаи ${p}/${maxPages}…`, `OCR скана страницы ${p}/${maxPages}…`));
        const vp = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        const ocr = await visionOcrDataUrl(canvas.toDataURL('image/jpeg', 0.84)).catch(() => '');
        if (ocr) chunks.push(`--- Саҳифаи ${p} (OCR) ---\n${ocr}`);
      }
    }
    return { text: chunks.join('\n\n').trim(), kind: 'pdf', name };
  }

  const rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return { text: rawText.slice(0, 60000).trim(), kind: 'text', name };
}

export function markdownReplyToWordHtml(markdown) {
  const lines = String(markdown || '').replace(/\r/g, '').split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;
  let tableRows = [];

  const formatInline = (str) => escapeHtml(str)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[\[([^\]]+)\]\]/g, '<em><strong>$1</strong></em>');

  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };
  const flushTable = () => {
    if (!tableRows.length) return;
    out.push('<table>');
    tableRows.forEach((cells, idx) => {
      out.push(idx === 0 ? '<thead><tr>' : '<tr>');
      cells.forEach(c => {
        out.push(idx === 0 ? `<th>${formatInline(c)}</th>` : `<td>${formatInline(c)}</td>`);
      });
      out.push(idx === 0 ? '</tr></thead><tbody>' : '</tr>');
    });
    out.push('</tbody></table>');
    tableRows = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      closeLists();
      flushTable();
      continue;
    }
    if (line.startsWith('|') && line.endsWith('|')) {
      closeLists();
      const cells = line.slice(1, -1).split('|').map(c => c.trim());
      if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue;
      tableRows.push(cells);
      continue;
    }
    flushTable();

    if (/^###\s+/.test(line)) {
      closeLists();
      out.push(`<h3>${formatInline(line.replace(/^###\s+/, ''))}</h3>`);
    } else if (/^##\s+/.test(line)) {
      closeLists();
      out.push(`<h2>${formatInline(line.replace(/^##\s+/, ''))}</h2>`);
    } else if (/^#\s+/.test(line)) {
      closeLists();
      out.push(`<h1>${formatInline(line.replace(/^#\s+/, ''))}</h1>`);
    } else if (/^[-•*]\s+/.test(line)) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push(`<li>${formatInline(line.replace(/^[-•*]\s+/, ''))}</li>`);
    } else if (/^\d+[.)]\s+/.test(line)) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push(`<li>${formatInline(line.replace(/^\d+[.)]\s+/, ''))}</li>`);
    } else {
      closeLists();
      out.push(`<p>${formatInline(line)}</p>`);
    }
  }
  closeLists();
  flushTable();
  return sanitizeDocHtml(out.join('\n') || '<p><br></p>');
}

async function callAliyaChat({ systemPrompt, userPrompt, signal }) {
  const res = await fetch(`${DEFAULT_ALIYA_GATEWAY}/v1/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      reasoning_mode: 'medium',
      temperature: 0.45,
      max_tokens: 2600,
    }),
    signal,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.detail || data?.error || `HTTP ${res.status}`);
  const reply = String(data?.reply || data?.choices?.[0]?.message?.content || '').trim();
  if (!reply) throw new Error(txt('Ҷавоби холӣ аз Алия.', 'Пустой ответ от Алия.'));
  return reply;
}

export function mountWordAliyaPanel(drawerEl, { editor, title, orgId = '', cabinetId = '', onClose } = {}) {
  ensureWordAliyaStyles();
  let sourcePlanText = '';
  let sourcePlanName = '';
  let lastReplyMarkdown = '';
  let lastReplyHtml = '';
  let undoHtmlStack = [];
  let cachedSchoolContextText = '';
  let busy = false;
  let activeCtrl = null;

  drawerEl.innerHTML = `
    <div class="sm-we-aliya-head">
      <strong>${smIcon('sparkles', 15)}<span>${escapeHtml(txt('Алия AI дар муҳаррири Word', 'Алия ИИ в редакторе Word'))}</span></strong>
      <button type="button" class="sm-we-btn" data-aliya-close aria-label="${escapeHtml(txt('Пӯшидан', 'Закрыть'))}">${smIcon('x', 15)}</button>
    </div>
    <div class="sm-we-aliya-scroll">
      <div class="sm-we-aliya-box">
        <label>${escapeHtml(txt('1. Нақшаи солона / ҳуҷҷати асосӣ (ихтиёрӣ)', '1. Годовой план / базовый документ (необязательно)'))}</label>
        <input type="file" data-aliya-file accept=".docx,.pdf,.txt,.md,.csv,.png,.jpg,.jpeg,.webp" style="font-size:11.5px;">
        <div class="sm-we-aliya-status" data-aliya-file-status>${escapeHtml(txt('PDF (ҳам сканшуда), Word (.docx), акс ё TXT-ро бор кунед.', 'Загрузите PDF (в т.ч. скан), Word (.docx), фото или TXT.'))}</div>
      </div>

      <div class="sm-we-aliya-box">
        <label>${escapeHtml(txt('2. Амалҳои зуд барои мактаб', '2. Быстрые действия для школы'))}</label>
        <div class="sm-we-aliya-chips">
          <button type="button" class="sm-we-aliya-chip" data-aliya-act="monthly">${smIcon('calendar', 14)}<span>${escapeHtml(txt('Нақшаи моҳона / чорабинӣ', 'Месячный план / мероприятия'))}</span></button>
          <button type="button" class="sm-we-aliya-chip" data-aliya-act="adapt">${smIcon('layers', 14)}<span>${escapeHtml(txt('Мутобиқ кардани шаблон', 'Адаптировать шаблон'))}</span></button>
          <button type="button" class="sm-we-aliya-chip" data-aliya-act="protocol">${smIcon('clipboard', 14)}<span>${escapeHtml(txt('Протокол / Маълумотнома', 'Протокол / Справка'))}</span></button>
          <button type="button" class="sm-we-aliya-chip" data-aliya-act="orthography">${smIcon('checkCircle', 14)}<span>${escapeHtml(txt('Имлои тоҷикӣ (ҒӢҚӮҲҶ)', 'Таджикская орфография'))}</span></button>
          <button type="button" class="sm-we-aliya-chip" data-aliya-act="translate">${smIcon('globe', 14)}<span>${escapeHtml(txt('Тарҷума (ТҶ ⇄ РУ)', 'Перевод (ТГ ⇄ РУ)'))}</span></button>
          <button type="button" class="sm-we-aliya-chip" data-aliya-act="summary">${smIcon('fileText', 14)}<span>${escapeHtml(txt('Хулоса ва назорат', 'Анализ и резюме'))}</span></button>
        </div>
      </div>

      <div class="sm-we-aliya-box">
        <label>${escapeHtml(txt('3. Фармони озод ба Алия', '3. Произвольный запрос для Алии'))}</label>
        <textarea class="sm-we-aliya-input" rows="3" data-aliya-prompt placeholder="${escapeHtml(txt('Масалан: Аз нақшаи солона нақшаи моҳи ноябрро бо ҷадвал ва масъулон тартиб деҳ…', 'Например: Составь из годового плана таблицу мероприятий на ноябрь с ответственными…'))}"></textarea>
        <div style="display:flex;gap:6px;align-items:center;justify-content:space-between">
          <button type="button" class="sm-we-aliya-chip sm-we-aliya-btn-gold" data-aliya-send>${smIcon('sparkles', 14)}<span>${escapeHtml(txt('Иҷро кардан', 'Выполнить'))}</span></button>
          <button type="button" class="sm-we-aliya-chip" data-aliya-undo hidden>↶ ${escapeHtml(txt('Бозгардон', 'Отменить вставку'))}</button>
        </div>
        <div class="sm-we-aliya-status" data-aliya-status></div>
      </div>

      <div class="sm-we-aliya-box" data-aliya-result-box hidden>
        <label>${escapeHtml(txt('Натиҷаи Алия', 'Результат Алии'))}</label>
        <div class="sm-we-aliya-preview" data-aliya-preview></div>
        <div class="sm-we-aliya-chips">
          <button type="button" class="sm-we-aliya-chip sm-we-aliya-btn-gold" data-aliya-apply="append">${smIcon('plus', 13)}<span>${escapeHtml(txt('Ба охир илова', 'Вставить в конец'))}</span></button>
          <button type="button" class="sm-we-aliya-chip" data-aliya-apply="replace">${smIcon('refresh', 13)}<span>${escapeHtml(txt('Иваз кардани саҳифа', 'Заменить документ'))}</span></button>
        </div>
      </div>
    </div>
  `;

  const fileInput = drawerEl.querySelector('[data-aliya-file]');
  const fileStatus = drawerEl.querySelector('[data-aliya-file-status]');
  const promptEl = drawerEl.querySelector('[data-aliya-prompt]');
  const statusEl = drawerEl.querySelector('[data-aliya-status]');
  const resBox = drawerEl.querySelector('[data-aliya-result-box]');
  const previewEl = drawerEl.querySelector('[data-aliya-preview]');
  const undoBtn = drawerEl.querySelector('[data-aliya-undo]');
  const sendBtn = drawerEl.querySelector('[data-aliya-send]');

  drawerEl.querySelector('[data-aliya-close]')?.addEventListener('click', () => {
    activeCtrl?.abort();
    onClose?.();
  });

  async function ensureAllowedAndContext() {
    const gate = checkAliyaPurchaseAccess({ orgId, activePosition: cabinetId });
    if (!gate.allowed) {
      showAliyaPurchaseGateDialog({ reason: gate.reason, priceTjs: gate.priceTjs });
      return false;
    }
    if (!cachedSchoolContextText && !gate.isSuperAdmin && gate.accessToken && gate.orgId) {
      const serverCtx = await fetchRoleScopedAliyaContext(gate.orgId, gate.activePosition || cabinetId);
      if (!serverCtx?.allowed) {
        showAliyaPurchaseGateDialog({
          reason: serverCtx?.reason || 'aliya_not_purchased',
          priceTjs: serverCtx?.aliya_price_tjs || 30,
        });
        return false;
      }
      cachedSchoolContextText = formatAliyaContextForAi(serverCtx);
    }
    return true;
  }

  fileInput?.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    if (!(await ensureAllowedAndContext())) {
      fileInput.value = '';
      return;
    }
    try {
      const parsed = await extractSourcePlanDocument(f, (msg) => { fileStatus.textContent = msg; });
      if (!parsed.text) {
        fileStatus.textContent = txt('Аз ин файл матн гирифта нашуд.', 'Не удалось извлечь текст из файла.');
        return;
      }
      sourcePlanText = parsed.text;
      sourcePlanName = parsed.name;
      fileStatus.textContent = `${parsed.name} (${sourcePlanText.length} ${txt('аломат', 'симв.')})`;
    } catch (err) {
      fileStatus.textContent = String(err?.message || err);
    }
  });

  async function runTask(promptText) {
    if (busy) return;
    if (!(await ensureAllowedAndContext())) return;
    const cleanPrompt = String(promptText || '').trim();
    if (!cleanPrompt) return;

    busy = true;
    setBtnLoading(sendBtn, true);
    drawerEl.querySelectorAll('[data-aliya-act]').forEach(b => { b.disabled = true; });
    statusEl.textContent = txt('Алия фикр карда истодааст…', 'Алия готовит документ…');
    activeCtrl = new AbortController();

    try {
      const currentEditorPlain = (editor?.getHtml ? editor.getHtml() : '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      let sys = [
        'Шумо Алия — ёвари расмии ҳуҷҷатгузории мактабӣ дар SmartMaktab ҳастед.',
        'Бо забони дархост (тоҷикӣ ё русӣ) бо риояи имлои дақиқ (аз ҷумла ҳарфҳои Ғ, Ӣ, Қ, Ӯ, Ҳ, Ҷ) ва услуби расмӣ-коргузорӣ нависед.',
        'Агар ҷадвал лозим бошад, ҷадвали Markdown (| ... | ... |) истифода баред.',
        `Номи ҳуҷҷати кушода: «${title || 'Ҳуҷҷат'}».`,
      ].join('\n');
      if (cachedSchoolContextText) sys += '\n\n' + cachedSchoolContextText.slice(0, 5000);
      if (sourcePlanText) {
        sys += `\n\n[ҲУҶҶАТИ АСОСӢ / НАҚШАИ СОЛОНА: ${sourcePlanName}]:\n${sourcePlanText.slice(0, 18000)}`;
      }
      if (currentEditorPlain) {
        sys += `\n\n[МАТНИ ҶОРИИ ШАБЛОН ДАР МУҲАРРИР]:\n${currentEditorPlain.slice(0, 9000)}`;
      }

      const reply = await callAliyaChat({ systemPrompt: sys, userPrompt: cleanPrompt, signal: activeCtrl.signal });
      lastReplyMarkdown = reply;
      lastReplyHtml = markdownReplyToWordHtml(reply);
      previewEl.innerHTML = lastReplyHtml;
      resBox.hidden = false;
      statusEl.textContent = txt('Натиҷа омода шуд. Тугмаи воридкуниро интихоб кунед.', 'Готово. Выберите способ вставки в документ.');
    } catch (err) {
      if (err?.name !== 'AbortError') {
        statusEl.textContent = String(err?.message || err);
      }
    } finally {
      busy = false;
      activeCtrl = null;
      setBtnLoading(sendBtn, false);
      drawerEl.querySelectorAll('[data-aliya-act]').forEach(b => { b.disabled = false; });
    }
  }

  const presetPrompts = {
    monthly: () => txt(
      'Дар асоси нақшаи солона ё мавзӯи ҳуҷҷат нақшаи кории моҳона / нақшаи чорабиниҳоро бо ҷадвал (№, Номгӯи чорабинӣ, Сана/Муҳлат, Масъул, Шакли иҷро/Ҳисобот) тартиб деҳ.',
      'На основе годового плана или текущего документа составь месячный план / план мероприятий в виде таблицы (№, Мероприятие, Срок, Ответственный, Форма отчётности).'
    ),
    adapt: () => txt(
      'Ҳуҷҷат ё шаблони кушодаро ба маълумоти расмии мактаби мо ва нақшаи замимашуда мутобиқ карда, нусхаи пурра ва тайёри онро баргардон.',
      'Адаптируй открытый шаблон документа под официальные данные нашей школы и приложенный план, вернув готовый заполненный текст.'
    ),
    protocol: () => txt(
      'Дар асоси маводи додашуда лоиҳаи расмии протокол (рӯзнома, масъалаҳои баррасишуда, қарорҳо) ё маълумотномаро тартиб деҳ.',
      'На основе приведённых материалов составь проект официального протокола (повестка, обсуждение, решения) или справки.'
    ),
    orthography: () => txt(
      'Матни ҷории ҳуҷҷатро аз лиҳози имлои адабии тоҷикӣ (ҳарфҳои ғ, ӣ, қ, ӯ, ҳ, ҷ ва услуби расмӣ) ё русӣ санҷида, варианти бехато ва таҳриршударо пурра баргардон.',
      'Проверь текущий текст документа на орфографию (включая таджикские буквы ғ, ӣ, қ, ӯ, ҳ, ҷ и деловой стиль) и верни исправленный чистый вариант.'
    ),
    translate: () => txt(
      'Матни ҷории ҳуҷҷатро ба забони дигар (агар тоҷикӣ бошад ба русӣ, агар русӣ бошад ба тоҷикӣ бо имлои дуруст) бо нигоҳ доштани сохтори ҷадвалҳо тарҷума кун.',
      'Переведи текущий документ (с таджикского на русский или с русского на таджикский с сохранением структуры и таблиц).'
    ),
    summary: () => txt(
      'Аз нақшаи солона ё матни ҷорӣ хулосаи таҳлилӣ, нуктаҳои асосӣ ва рӯйхати супоришҳои назоратиро барор.',
      'Сделай аналитическую выжимку из годового плана или текущего документа со списком ключевых сроков и поручений.'
    ),
  };

  drawerEl.querySelectorAll('[data-aliya-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      const fn = presetPrompts[btn.dataset.aliyaAct];
      if (!fn) return;
      const p = fn();
      promptEl.value = p;
      void runTask(p);
    });
  });

  sendBtn?.addEventListener('click', () => void runTask(promptEl.value));

  drawerEl.querySelectorAll('[data-aliya-apply]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!lastReplyHtml || !editor) return;
      const cur = editor.getHtml();
      undoHtmlStack.push(cur);
      if (undoBtn) undoBtn.hidden = false;
      if (btn.dataset.aliyaApply === 'replace') {
        editor.setHtml(lastReplyHtml);
      } else {
        editor.setHtml(`${cur}\n${lastReplyHtml}`);
      }
      statusEl.textContent = txt('Ба ҳуҷҷат ворид шуд.', 'Добавлено в документ.');
    });
  });

  undoBtn?.addEventListener('click', () => {
    if (!undoHtmlStack.length || !editor) return;
    const prev = undoHtmlStack.pop();
    editor.setHtml(prev);
    if (!undoHtmlStack.length) undoBtn.hidden = true;
    statusEl.textContent = txt('↶ Тағйири охирини Алия бекор шуд.', '↶ Последняя вставка Алии отменена.');
  });

  return {
    checkAccess: ensureAllowedAndContext,
    destroy: () => activeCtrl?.abort(),
  };
}
