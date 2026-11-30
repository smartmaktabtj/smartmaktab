import {
  POSITION_CATALOG,
} from '../shared/position-catalog.mjs';
import { subjectLabels } from '../shared/subjects.mjs';
import {
  DEFAULT_PAGE_MARGINS_MM,
  compressDocPayload,
  decompressDocPayload,
  escapeHtml,
  parseDocxBytesToDocModel,
  parsePlainTextToDocModel,
} from '../shared/doc-template-engine.mjs';
import { mountWordEditor, openPdfDocumentModal } from '../shared/doc-word-editor.mjs';
import { smConfirm } from '../shared/sm-dialog.mjs';
import { smIcon, resolveCategoryIconName, setBtnLoading } from '../shared/sm-icons.mjs';

const MAX_PDF_BYTES = 15 * 1024 * 1024;

const SORTED_POSITIONS = [...POSITION_CATALOG].sort((a, b) => (a.sortOrder || 99) - (b.sortOrder || 99));

const POSITION_GROUPS = [
  { key: 'school', titleTg: '1. Мактаб (20 вазифа)' },
  { key: 'office', titleTg: '2. Шӯъбаи маориф (2 вазифа)' },
  { key: 'raesat', titleTg: '3. Раёсати маориф (2 вазифа)' },
];

const PREFERRED_SUBJECT_ORDER = [
  'mathematics',
  'algebra',
  'geometry',
  'informatics',
  'tajik',
  'literature',
  'russian',
  'english',
  'german',
  'french',
  'physics',
  'chemistry',
  'biology',
  'botany',
  'geography',
  'tajik_history',
  'world_history',
  'state_and_law',
  'human_rights',
  'economics',
  'ecology',
  'military_prep',
  'ethics',
  'drawing',
  'nature',
  'alphabet',
  'native_language',
  'art',
  'music',
  'physical_education',
  'technology',
  'astronomy',
  'other',
];

const ORDERED_SUBJECTS = (() => {
  const seen = new Set();
  const out = [];
  for (const code of PREFERRED_SUBJECT_ORDER) {
    if (Object.hasOwn(subjectLabels, code)) {
      seen.add(code);
      out.push({ code, titleTg: subjectLabels[code][0] });
    }
  }
  for (const [code, pair] of Object.entries(subjectLabels)) {
    if (!seen.has(code)) {
      seen.add(code);
      out.push({ code, titleTg: Array.isArray(pair) ? pair[0] : String(pair || code) });
    }
  }
  return out;
})();

function posTitleTg(posId) {
  const row = POSITION_CATALOG.find((p) => p.id === posId);
  return row ? row.titleTg : posId;
}

function subjectTitleTg(code) {
  return subjectLabels[code]?.[0] || code;
}

function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '0 КБ';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / (1024 * 1024)).toFixed(2)} МБ`;
}

export function setupAdminDocumentsPanel({ client, setStatus }) {
  const $ = (id) => document.getElementById(id);
  let catalog = { categories: [], subcategories: [], templates: [] };
  let editingCatId = null;
  let editingSubId = null;
  let editingTplId = null;
  let editingTplVersion = 1;
  let pendingPdfBytes = null;
  let pendingPdfFileName = '';
  let existingPdfStoragePath = '';
  let existingPdfSizeBytes = 0;
  let wordEditor = null;

  function ensureWordEditor() {
    const host = $('docTplEditorHost');
    if (!host) return null;
    if (!wordEditor) {
      wordEditor = mountWordEditor(host, {
        lang: 'tg',
        mode: 'admin',
        editMode: 'full',
        initialHtml: '<p style="text-align:center"><strong>{{school.name}}</strong></p><p><br></p><p>Сана: {{date.today}}</p>',
        minHeight: '500px',
      });
    }
    return wordEditor;
  }

  function syncDocFormatUi() {
    const fmt = $('docTplFormat')?.value === 'pdf' ? 'pdf' : 'word';
    const isPdf = fmt === 'pdf';
    const editorHost = $('docTplEditorHost');
    const pdfBox = $('docTplPdfBox');
    const editModeField = $('docTplEditModeField');
    if (editorHost) editorHost.hidden = isPdf;
    if (pdfBox) pdfBox.hidden = !isPdf;
    if (editModeField) editModeField.hidden = isPdf;

    if (isPdf) {
      const statusEl = $('docTplPdfStatus');
      const metaEl = $('docTplPdfMeta');
      const prevBtn = $('docTplPdfPreviewBtn');
      const setPdfStatusText = (txt) => {
        if (!statusEl) return;
        statusEl.innerHTML = `${smIcon('filePdf', 16)}<span>${escapeHtml(txt)}</span>`;
      };
      if (pendingPdfBytes) {
        setPdfStatusText(pendingPdfFileName || 'document.pdf');
        if (metaEl) metaEl.textContent = `Омода барои нашр · ${formatFileSize(pendingPdfBytes.byteLength)} · Танҳо хондан ва чоп`;
        if (prevBtn) prevBtn.disabled = false;
      } else if (existingPdfStoragePath) {
        setPdfStatusText(`PDF (${existingPdfStoragePath.split('/').pop()})`);
        if (metaEl) metaEl.textContent = `Боргузорӣ шудааст · ${formatFileSize(existingPdfSizeBytes)} · Танҳо хондан ва чоп`;
        if (prevBtn) prevBtn.disabled = false;
      } else {
        setPdfStatusText('Файли PDF / Скан ҳанӯз интихоб нашудааст');
        if (metaEl) {
          metaEl.textContent = 'Файли .pdf ё сканро (то 15 МБ) дар боло интихоб кунед. Корбарон танҳо хонда ва чоп карда метавонанд (бе таҳрир ва боргирӣ).';
        }
        if (prevBtn) prevBtn.disabled = true;
      }
    }
  }

  function renderPositionChecks(containerId, prefix, defaultCheckedCodes = []) {
    const box = $(containerId);
    if (!box) return;
    const checkedSet = new Set(defaultCheckedCodes);
    const groupCards = [];
    let ordinal = 0;

    for (const grp of POSITION_GROUPS) {
      const grpPositions = SORTED_POSITIONS.filter((p) => p.group === grp.key);
      if (!grpPositions.length) continue;

      const card = document.createElement('div');
      card.className = 'adm-pos-group-card';

      const head = document.createElement('div');
      head.className = 'adm-pos-group-head';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = grp.titleTg;
      head.append(titleSpan);
      card.append(head);

      const itemsGrid = document.createElement('div');
      itemsGrid.className = 'adm-pos-group-items';

      for (const pos of grpPositions) {
        ordinal += 1;
        const lbl = document.createElement('label');
        lbl.className = `adm-pos-check${pos.id === 'school-teacher' ? ' is-teacher-role' : ''}`;
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = pos.id;
        cb.dataset.posGroup = pos.group;
        cb.checked = checkedSet.has(pos.id);
        if (prefix === 'cat') {
          cb.addEventListener('change', () => syncCategoryTargetUi());
        } else if (prefix === 'tpl') {
          cb.addEventListener('change', () => syncTemplateTargetUi());
        }
        const numSpan = document.createElement('span');
        numSpan.className = 'adm-pos-num';
        numSpan.textContent = `${ordinal}.`;
        const span = document.createElement('span');
        span.textContent = pos.titleTg;
        lbl.append(cb, numSpan, span);
        itemsGrid.append(lbl);
      }

      card.append(itemsGrid);
      groupCards.push(card);
    }

    box.replaceChildren(...groupCards);
  }

  function getSelectedPositions(containerId) {
    const box = $(containerId);
    if (!box) return [];
    return [...box.querySelectorAll('input[type="checkbox"]:checked')].map((el) => el.value);
  }

  function setSelectedPositions(containerId, codes = []) {
    const box = $(containerId);
    if (!box) return;
    const set = new Set(codes || []);
    for (const cb of box.querySelectorAll('input[type="checkbox"]')) {
      cb.checked = set.has(cb.value);
    }
    if (containerId === 'docCatPositionsBox') {
      syncCategoryTargetUi();
    } else if (containerId === 'docTplPositionsBox') {
      syncTemplateTargetUi();
    }
  }

  function createSubjectPicker({ sectionId, boxId, searchId, badgeId, errorId, pickAllId, clearId }) {
    let touchedByUser = false;

    function getSelected() {
      const box = $(boxId);
      if (!box) return [];
      return [...box.querySelectorAll('input[type="checkbox"]:checked')].map((el) => el.value);
    }

    function syncCounterAndError(forceShowError = false) {
      const selected = getSelected();
      const badge = $(badgeId);
      if (badge) {
        badge.textContent = selected.length === ORDERED_SUBJECTS.length
          ? `Интихоб шуд: ҳамаи ${selected.length} фан`
          : `Интихоб шуд: ${selected.length} фан`;
        badge.className = `pill${selected.length > 0 ? '' : ' warn'}`;
      }
      const sec = $(sectionId);
      const errEl = $(errorId);
      const showErr = forceShowError && selected.length === 0;
      if (sec) sec.classList.toggle('has-error', showErr);
      if (errEl) errEl.hidden = !showErr;
    }

    function filterCheckboxes() {
      const box = $(boxId);
      if (!box) return;
      const q = ($(searchId)?.value || '').trim().toLowerCase();
      for (const lbl of box.querySelectorAll('label.adm-pos-check')) {
        const txt = lbl.dataset.subjectSearchText || '';
        lbl.hidden = Boolean(q && !txt.includes(q));
      }
    }

    function render(defaultCheckedSubjects = []) {
      const box = $(boxId);
      if (!box) return;
      const checkedSet = new Set(defaultCheckedSubjects);
      box.replaceChildren(...ORDERED_SUBJECTS.map((sub, idx) => {
        const lbl = document.createElement('label');
        lbl.className = 'adm-pos-check';
        lbl.dataset.subjectSearchText = sub.titleTg.toLowerCase();
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = sub.code;
        cb.checked = checkedSet.has(sub.code);
        cb.addEventListener('change', () => {
          touchedByUser = true;
          syncCounterAndError(false);
        });
        const numSpan = document.createElement('span');
        numSpan.className = 'adm-pos-num';
        numSpan.textContent = `${idx + 1}.`;
        const span = document.createElement('span');
        span.textContent = sub.titleTg;
        lbl.append(cb, numSpan, span);
        return lbl;
      }));
      syncCounterAndError(false);
      filterCheckboxes();
    }

    function setSelected(codes = [], { markTouched = false } = {}) {
      const box = $(boxId);
      if (!box) return;
      touchedByUser = Boolean(markTouched);
      const set = new Set(codes || []);
      for (const cb of box.querySelectorAll('input[type="checkbox"]')) {
        cb.checked = set.has(cb.value);
      }
      syncCounterAndError(false);
    }

    function setSectionVisible(visible) {
      const sec = $(sectionId);
      if (!sec) return;
      sec.hidden = !visible;
      if (!visible) {
        sec.classList.remove('has-error');
        if ($(errorId)) $(errorId).hidden = true;
      }
      syncCounterAndError(false);
    }

    $(searchId)?.addEventListener('input', filterCheckboxes);
    $(pickAllId)?.addEventListener('click', () => {
      setSelected(ORDERED_SUBJECTS.map((s) => s.code), { markTouched: true });
    });
    $(clearId)?.addEventListener('click', () => {
      setSelected([], { markTouched: true });
    });

    return {
      render,
      getSelected,
      setSelected,
      filterCheckboxes,
      syncCounterAndError,
      setSectionVisible,
      isTouched: () => touchedByUser,
      resetSearch: () => {
        if ($(searchId)) $(searchId).value = '';
        filterCheckboxes();
      },
    };
  }

  const catSubjectPicker = createSubjectPicker({
    sectionId: 'docCatSubjectsSection',
    boxId: 'docCatSubjectsBox',
    searchId: 'docCatSubjectSearch',
    badgeId: 'docCatSubjectsCountBadge',
    errorId: 'docCatSubjectsError',
    pickAllId: 'docCatPickAllSubjects',
    clearId: 'docCatClearSubjects',
  });

  const subSubjectPicker = createSubjectPicker({
    sectionId: 'docSubSubjectsSection',
    boxId: 'docSubSubjectsBox',
    searchId: 'docSubSubjectSearch',
    badgeId: 'docSubSubjectsCountBadge',
    errorId: 'docSubSubjectsError',
    pickAllId: 'docSubPickAllSubjects',
    clearId: 'docSubClearSubjects',
  });

  const tplSubjectPicker = createSubjectPicker({
    sectionId: 'docTplSubjectsSection',
    boxId: 'docTplSubjectsBox',
    searchId: 'docTplSubjectSearch',
    badgeId: 'docTplSubjectsCountBadge',
    errorId: 'docTplSubjectsError',
    pickAllId: 'docTplPickAllSubjects',
    clearId: 'docTplClearSubjects',
  });

  function formatSubjectPillHtml(subjects = []) {
    const arr = Array.isArray(subjects) ? subjects.filter(Boolean) : [];
    if (!arr.length) return '';
    const subLabel = arr.length >= ORDERED_SUBJECTS.length
      ? 'Фан: ҳамаи фанҳо'
      : `Фан: ${arr.slice(0, 3).map(subjectTitleTg).join('، ')}${arr.length > 3 ? ` +${arr.length - 3}` : ''}`;
    return `<span class="pill">${smIcon('bookOpen', 12)}<span>${escapeHtml(subLabel)}</span></span>`;
  }

  function syncCategoryTargetUi() {
    const posCodes = getSelectedPositions('docCatPositionsBox');
    catSubjectPicker.setSectionVisible(posCodes.includes('school-teacher'));
  }

  function getParentCategoryForSubForm() {
    const catId = $('docSubCatSelect')?.value || '';
    return (catalog.categories || []).find((c) => c.id === catId) || null;
  }

  function syncSubcategoryTargetUi({ inheritIfFresh = false } = {}) {
    const parentCat = getParentCategoryForSubForm();
    const targetsTeacher = Array.isArray(parentCat?.position_codes) && parentCat.position_codes.includes('school-teacher');
    subSubjectPicker.setSectionVisible(targetsTeacher);
    if (targetsTeacher && inheritIfFresh && !editingSubId && !subSubjectPicker.isTouched()) {
      const inherited = Array.isArray(parentCat?.target_subjects) ? parentCat.target_subjects : [];
      if (inherited.length > 0) {
        subSubjectPicker.setSelected(inherited, { markTouched: false });
      }
    }
  }

  function getEffectiveTemplatePositions() {
    const overrides = getSelectedPositions('docTplPositionsBox');
    if (overrides.length > 0) return overrides;
    const catId = $('docTplCatSelect')?.value || '';
    const cat = (catalog.categories || []).find((c) => c.id === catId);
    return Array.isArray(cat?.position_codes) ? cat.position_codes : [];
  }

  function syncTemplateTargetUi({ inheritIfFresh = false } = {}) {
    const overrides = getSelectedPositions('docTplPositionsBox');
    const effective = getEffectiveTemplatePositions();
    const summaryEl = $('docTplEffectivePosSummary');
    if (summaryEl) {
      if (!effective.length) {
        summaryEl.textContent = 'Аввал категорияро интихоб кунед ё вазифаҳои ин қолабро дар поён қайд намоед.';
      } else {
        const names = effective.slice(0, 6).map(posTitleTg).join('، ')
          + (effective.length > 6 ? ` ва боз ${effective.length - 6} вазифа` : '');
        summaryEl.textContent = overrides.length > 0
          ? `Вазифаҳои интихобшуда барои ҳамин қолаб (${overrides.length}): ${names}`
          : `Аз категория гирифта мешавад (${effective.length}): ${names}`;
      }
    }

    const targetsTeacher = effective.includes('school-teacher');
    tplSubjectPicker.setSectionVisible(targetsTeacher);
    if (targetsTeacher && inheritIfFresh && !editingTplId && !tplSubjectPicker.isTouched()) {
      const subId = $('docTplSubSelect')?.value || '';
      const catId = $('docTplCatSelect')?.value || '';
      const subObj = (catalog.subcategories || []).find((s) => s.id === subId);
      const catObj = (catalog.categories || []).find((c) => c.id === catId);
      const inherited = (Array.isArray(subObj?.target_subjects) && subObj.target_subjects.length > 0)
        ? subObj.target_subjects
        : (Array.isArray(catObj?.target_subjects) ? catObj.target_subjects : []);
      if (inherited.length > 0) {
        tplSubjectPicker.setSelected(inherited, { markTouched: false });
      }
    }
  }

  function renderCatalogFilterSelects() {
    const posFilter = $('docCatalogPosFilter');
    if (posFilter) {
      const prev = posFilter.value;
      posFilter.replaceChildren(
        new Option('Ҳамаи 24 вазифа', ''),
        ...SORTED_POSITIONS.map((p, idx) => new Option(`${idx + 1}. ${p.titleTg}`, p.id)),
      );
      posFilter.value = prev;
    }

    const subFilter = $('docCatalogSubjectFilter');
    if (subFilter) {
      const prev = subFilter.value;
      subFilter.replaceChildren(
        new Option('Ҳамаи фанҳо', ''),
        ...ORDERED_SUBJECTS.map((s, idx) => new Option(`${idx + 1}. ${s.titleTg}`, s.code)),
      );
      subFilter.value = prev;
    }

    const cats = catalog.categories || [];
    const catOpts = cats.map((c) => new Option(c.title_tg || c.title_ru || '—', c.id));

    const subCatSel = $('docSubCatSelect');
    if (subCatSel) {
      const prev = subCatSel.value;
      subCatSel.replaceChildren(...catOpts.map((o) => o.cloneNode(true)));
      if (cats.some((c) => c.id === prev)) subCatSel.value = prev;
    }
    syncSubcategoryTargetUi({ inheritIfFresh: true });

    const tplCatSel = $('docTplCatSelect');
    if (tplCatSel) {
      const prev = tplCatSel.value;
      tplCatSel.replaceChildren(...catOpts.map((o) => o.cloneNode(true)));
      if (cats.some((c) => c.id === prev)) tplCatSel.value = prev;
      syncTplSubcategorySelect();
    }
    syncTemplateTargetUi({ inheritIfFresh: true });
  }

  function syncTplSubcategorySelect() {
    const catId = $('docTplCatSelect')?.value || '';
    const subSel = $('docTplSubSelect');
    if (subSel) {
      const prev = subSel.value;
      const matching = (catalog.subcategories || []).filter((s) => s.category_id === catId);
      subSel.replaceChildren(...matching.map((s) => new Option(s.title_tg || s.title_ru || '—', s.id)));
      if (matching.some((s) => s.id === prev)) subSel.value = prev;
    }
    syncTemplateTargetUi({ inheritIfFresh: true });
  }

  function resetCategoryForm() {
    editingCatId = null;
    $('docCatForm')?.reset();
    $('docCatIcon').value = 'folder';
    $('docCatSort').value = '100';
    $('docCatActive').checked = true;
    catSubjectPicker.resetSearch();
    catSubjectPicker.setSelected([], { markTouched: false });
    setSelectedPositions('docCatPositionsBox', []);
    $('docCatCancelBtn').hidden = true;
  }

  function resetSubcategoryForm() {
    editingSubId = null;
    $('docSubTitleTg').value = '';
    $('docSubTitleRu').value = '';
    $('docSubSort').value = '100';
    $('docSubActive').checked = true;
    subSubjectPicker.resetSearch();
    subSubjectPicker.setSelected([], { markTouched: false });
    syncSubcategoryTargetUi({ inheritIfFresh: true });
    $('docSubCancelBtn').hidden = true;
  }

  function resetTemplateForm() {
    editingTplId = null;
    editingTplVersion = 1;
    pendingPdfBytes = null;
    pendingPdfFileName = '';
    existingPdfStoragePath = '';
    existingPdfSizeBytes = 0;
    $('docTplTitleTg').value = '';
    $('docTplTitleRu').value = '';
    $('docTplDescTg').value = '';
    $('docTplLang').value = 'both';
    $('docTplSchoolType').value = 'all';
    $('docTplShift').value = 'all';
    if ($('docTplFormat')) $('docTplFormat').value = 'word';
    $('docTplEditMode').value = 'full';
    $('docTplStatus').value = 'published';
    $('docTplSort').value = '100';
    $('docTplStrictNative').checked = false;
    $('docTplFileInput').value = '';
    tplSubjectPicker.resetSearch();
    setSelectedPositions('docTplPositionsBox', []);
    tplSubjectPicker.setSelected([], { markTouched: false });
    $('docTplCancelBtn').hidden = true;
    const ed = ensureWordEditor();
    if (ed) {
      ed.setPageSetup('portrait', DEFAULT_PAGE_MARGINS_MM);
      ed.setHtml('<p style="text-align:center"><strong>{{school.name}}</strong></p><p><br></p>');
    }
    syncDocFormatUi();
    syncTemplateTargetUi({ inheritIfFresh: true });
  }

  function renderCatalogTree() {
    const host = $('docCatalogTree');
    if (!host) return;
    const posFilter = $('docCatalogPosFilter')?.value || '';
    const subFilter = $('docCatalogSubjectFilter')?.value || '';
    const needle = ($('docCatalogSearch')?.value || '').trim().toLowerCase();
    const cats = catalog.categories || [];
    const subs = catalog.subcategories || [];
    const tpls = catalog.templates || [];

    if (!cats.length) {
      host.innerHTML = '<p class="adm-hint">Ҳоло ягон категория сохта нашудааст.</p>';
      return;
    }

    const nodes = [];
    for (const cat of cats) {
      const catPos = cat.position_codes || [];
      if (posFilter && !catPos.includes(posFilter)) {
        const hasMatchingTpl = tpls.some((t) => t.category_id === cat.id && (t.position_codes || []).includes(posFilter));
        if (!hasMatchingTpl) continue;
      }

      const catLabelText = cat.title_tg || cat.title_ru || '—';
      const catIconSvg = smIcon(resolveCategoryIconName(cat.icon), 16);
      const catMatchesSearch = !needle || `${cat.title_tg} ${cat.title_ru}`.toLowerCase().includes(needle);
      const catSubs = subs.filter((s) => s.category_id === cat.id);

      const det = document.createElement('details');
      det.className = 'adm-tree-node';
      det.open = true;

      const sum = document.createElement('summary');
      const left = document.createElement('span');
      left.style.cssText = 'display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;';
      const posNames = catPos.slice(0, 3).map(posTitleTg).join('، ')
        + (catPos.length > 3 ? ` +${catPos.length - 3}` : '');
      const catSubjectPill = formatSubjectPillHtml(cat.target_subjects);
      left.innerHTML = `${catIconSvg}<span>${escapeHtml(catLabelText)}</span> <span class="pill">${escapeHtml(posNames || '—')}</span> ${catSubjectPill}`;
      if (!cat.is_active) left.innerHTML += ' <span class="pill warn">ғайрифаъол</span>';

      const catBtns = document.createElement('span');
      catBtns.className = 'adm-row';
      catBtns.style.marginTop = '0';
      const editCatBtn = document.createElement('button');
      editCatBtn.type = 'button';
      editCatBtn.className = 'btn alt sm';
      editCatBtn.setAttribute('aria-label', 'Таҳрир');
      editCatBtn.innerHTML = smIcon('edit', 14);
      editCatBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        editingCatId = cat.id;
        $('docCatTitleTg').value = cat.title_tg || '';
        $('docCatTitleRu').value = cat.title_ru || '';
        $('docCatIcon').value = cat.icon || 'folder';
        $('docCatSort').value = String(cat.sort_order ?? 100);
        $('docCatActive').checked = cat.is_active !== false;
        setSelectedPositions('docCatPositionsBox', catPos);
        catSubjectPicker.setSelected(cat.target_subjects || [], { markTouched: true });
        $('docCatCancelBtn').hidden = false;
        $('docCatForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });

      const delCatBtn = document.createElement('button');
      delCatBtn.type = 'button';
      delCatBtn.className = 'btn danger sm';
      delCatBtn.setAttribute('aria-label', 'Нест кардан');
      delCatBtn.innerHTML = smIcon('trash', 14);
      delCatBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const ok = await smConfirm({
          title: 'Нест кардани категория',
          message: 'Категория ва ҳамаи зеркатегорияву қолабҳои дохили онро нест мекунед?',
          confirmLabel: 'Нест кардан',
          cancelLabel: 'Бекор кардан',
          danger: true,
        });
        if (!ok) return;
        try {
          await client.adminDeleteDocumentCategory(cat.id);
          await refreshCatalog();
          setStatus('Категория нест карда шуд');
        } catch (err) {
          setStatus(err.message, 'error');
        }
      });
      catBtns.append(editCatBtn, delCatBtn);
      sum.append(left, catBtns);
      det.appendChild(sum);

      const childrenBox = document.createElement('div');
      childrenBox.className = 'adm-tree-children';
      let visibleSubCount = 0;

      for (const sub of catSubs) {
        const subSubjects = Array.isArray(sub.target_subjects) ? sub.target_subjects : [];
        const catSubjects = Array.isArray(cat.target_subjects) ? cat.target_subjects : [];
        const subTpls = tpls.filter((t) => {
          if (t.subcategory_id !== sub.id) return false;
          const effPos = (t.position_codes && t.position_codes.length) ? t.position_codes : catPos;
          if (posFilter && !effPos.includes(posFilter)) return false;
          if (subFilter) {
            const tSubs = Array.isArray(t.target_subjects) ? t.target_subjects : [];
            const matchesSubject = tSubs.includes(subFilter)
              || (!tSubs.length && subSubjects.includes(subFilter))
              || (!tSubs.length && !subSubjects.length && catSubjects.includes(subFilter));
            if (!matchesSubject) return false;
          }
          if (needle && !catMatchesSearch && !`${t.title_tg} ${t.title_ru} ${sub.title_tg} ${sub.title_ru}`.toLowerCase().includes(needle)) return false;
          return true;
        });
        const subDirectlyMatchesSubject = subFilter && (subSubjects.includes(subFilter) || (!subSubjects.length && catSubjects.includes(subFilter)));
        if ((needle || subFilter) && !subTpls.length && !subDirectlyMatchesSubject && (subFilter || (!catMatchesSearch && !`${sub.title_tg} ${sub.title_ru}`.toLowerCase().includes(needle)))) {
          continue;
        }
        visibleSubCount += 1;

        const subRow = document.createElement('div');
        subRow.className = 'adm-tree-node';
        const subHead = document.createElement('div');
        subHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:650;font-size:0.88rem;';
        const subLbl = document.createElement('span');
        subLbl.style.cssText = 'display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;';
        const subSubjectPill = formatSubjectPillHtml(subSubjects);
        subLbl.innerHTML = `${smIcon('folderOpen', 15)}<span>${escapeHtml(`${sub.title_tg || sub.title_ru || '—'}${sub.is_active ? '' : ' (ғайрифаъол)'}`)}</span> ${subSubjectPill}`;
        const subBtns = document.createElement('span');
        subBtns.className = 'adm-row';
        subBtns.style.marginTop = '0';

        const editSubBtn = document.createElement('button');
        editSubBtn.type = 'button';
        editSubBtn.className = 'btn alt sm';
        editSubBtn.setAttribute('aria-label', 'Таҳрир');
        editSubBtn.innerHTML = smIcon('edit', 14);
        editSubBtn.addEventListener('click', () => {
          editingSubId = sub.id;
          $('docSubCatSelect').value = sub.category_id;
          $('docSubTitleTg').value = sub.title_tg || '';
          $('docSubTitleRu').value = sub.title_ru || '';
          $('docSubSort').value = String(sub.sort_order ?? 100);
          $('docSubActive').checked = sub.is_active !== false;
          syncSubcategoryTargetUi({ inheritIfFresh: false });
          subSubjectPicker.setSelected(sub.target_subjects || [], { markTouched: true });
          $('docSubCancelBtn').hidden = false;
          $('docSubForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
        });

        const delSubBtn = document.createElement('button');
        delSubBtn.type = 'button';
        delSubBtn.className = 'btn danger sm';
        delSubBtn.setAttribute('aria-label', 'Нест кардан');
        delSubBtn.innerHTML = smIcon('trash', 14);
        delSubBtn.addEventListener('click', async () => {
          const ok = await smConfirm({
            title: 'Нест кардани зеркатегория',
            message: 'Зеркатегория ва қолабҳои дохили онро нест мекунед?',
            confirmLabel: 'Нест кардан',
            cancelLabel: 'Бекор кардан',
            danger: true,
          });
          if (!ok) return;
          try {
            await client.adminDeleteDocumentSubcategory(sub.id);
            await refreshCatalog();
          } catch (err) {
            setStatus(err.message, 'error');
          }
        });
        subBtns.append(editSubBtn, delSubBtn);
        subHead.append(subLbl, subBtns);
        subRow.appendChild(subHead);

        const tplList = document.createElement('div');
        tplList.className = 'adm-tree-children';
        for (const tpl of subTpls) {
          const leaf = document.createElement('div');
          leaf.className = 'adm-tree-leaf';
          const tTitle = tpl.title_tg || tpl.title_ru || '—';
          const isPdf = tpl.doc_format === 'pdf';
          const tplSubjects = Array.isArray(tpl.target_subjects) ? tpl.target_subjects : [];
          let subjectBadge = '';
          if (tplSubjects.length > 0) {
            const subLabel = tplSubjects.length >= ORDERED_SUBJECTS.length
              ? 'Фан: ҳамаи фанҳо'
              : `Фан: ${tplSubjects.slice(0, 3).map(subjectTitleTg).join('، ')}${tplSubjects.length > 3 ? ` +${tplSubjects.length - 3}` : ''}`;
            subjectBadge = `<span class="pill">${smIcon('bookOpen', 12)}<span>${escapeHtml(subLabel)}</span></span>`;
          }

          const badges = [
            subjectBadge,
            isPdf
              ? `<span class="pill warn">${smIcon('filePdf', 12)}<span>PDF · ${escapeHtml(formatFileSize(tpl.pdf_size_bytes))}</span></span>`
              : `<span class="pill">${escapeHtml(tpl.page_orientation === 'landscape' ? 'A4 уфуқӣ' : 'A4 амудӣ')}</span>`,
            isPdf
              ? '<span class="pill">танҳо хондан</span>'
              : `<span class="pill">${escapeHtml(tpl.edit_mode === 'fields_only' ? 'танҳо {{...}}' : 'таҳрири пурра')}</span>`,
            tpl.strict_native_only ? `<span class="pill warn">${smIcon('shieldCheck', 12)}<span>Танҳо барнома</span></span>` : '',
            tpl.status !== 'published' ? '<span class="pill warn">лоиҳа</span>' : '',
          ].filter(Boolean).join(' ');

          const info = document.createElement('span');
          info.style.cssText = 'display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;';
          info.innerHTML = `${smIcon(isPdf ? 'filePdf' : 'fileText', 15)}<strong>${escapeHtml(tTitle)}</strong><span>(v${tpl.version || 1})</span> ${badges}`;

          const leafBtns = document.createElement('span');
          leafBtns.className = 'adm-row';
          leafBtns.style.marginTop = '0';

          const editTplBtn = document.createElement('button');
          editTplBtn.type = 'button';
          editTplBtn.className = 'btn alt sm';
          editTplBtn.setAttribute('aria-label', 'Таҳрир');
          editTplBtn.innerHTML = smIcon('edit', 14);
          editTplBtn.addEventListener('click', async () => {
            editingTplId = tpl.id;
            editingTplVersion = Number(tpl.version || 1);
            pendingPdfBytes = null;
            pendingPdfFileName = '';
            existingPdfStoragePath = tpl.pdf_storage_path || '';
            existingPdfSizeBytes = Number(tpl.pdf_size_bytes || 0);

            $('docTplCatSelect').value = tpl.category_id;
            syncTplSubcategorySelect();
            $('docTplSubSelect').value = tpl.subcategory_id;
            $('docTplTitleTg').value = tpl.title_tg || '';
            $('docTplTitleRu').value = tpl.title_ru || '';
            $('docTplDescTg').value = tpl.description_tg || '';
            $('docTplLang').value = tpl.lang || 'both';
            $('docTplSchoolType').value = tpl.school_type_filter || 'all';
            $('docTplShift').value = tpl.shift_filter || 'all';
            if ($('docTplFormat')) $('docTplFormat').value = isPdf ? 'pdf' : 'word';
            $('docTplEditMode').value = tpl.edit_mode || 'full';
            $('docTplStatus').value = tpl.status || 'published';
            $('docTplSort').value = String(tpl.sort_order ?? 100);
            $('docTplStrictNative').checked = Boolean(tpl.strict_native_only);
            setSelectedPositions('docTplPositionsBox', tpl.position_codes || []);
            tplSubjectPicker.setSelected(tpl.target_subjects || [], { markTouched: true });
            syncTemplateTargetUi({ inheritIfFresh: false });
            $('docTplCancelBtn').hidden = false;

            if (!isPdf) {
              const ed = ensureWordEditor();
              let html = tpl.content_json?.html || '';
              if (!html && tpl.storage_path) {
                try {
                  const res = await client.docStorage({
                    action: 'load_template_blob',
                    template_id: tpl.id,
                    storage_path: tpl.storage_path,
                  });
                  if (res?.gzip_b64) html = decompressDocPayload(res.gzip_b64).html;
                } catch {}
              }
              if (ed) {
                ed.setPageSetup(tpl.page_orientation || 'portrait', tpl.page_margins_mm || DEFAULT_PAGE_MARGINS_MM);
                ed.setHtml(html || '<p><br></p>');
              }
            }
            syncDocFormatUi();
            $('docTplForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
          });

          const delTplBtn = document.createElement('button');
          delTplBtn.type = 'button';
          delTplBtn.className = 'btn danger sm';
          delTplBtn.setAttribute('aria-label', 'Нест кардан');
          delTplBtn.innerHTML = smIcon('trash', 14);
          delTplBtn.addEventListener('click', async () => {
            const ok = await smConfirm({
              title: 'Нест кардани қолаб',
              message: `Қолаби «${tTitle}»-ро нест мекунед?`,
              confirmLabel: 'Нест кардан',
              cancelLabel: 'Бекор кардан',
              danger: true,
            });
            if (!ok) return;
            try {
              if (tpl.storage_path || tpl.pdf_storage_path) {
                await client.docStorage({
                  action: 'delete_template_blob',
                  template_id: tpl.id,
                  storage_path: tpl.storage_path || '',
                  pdf_storage_path: tpl.pdf_storage_path || '',
                }).catch(() => {});
              }
              await client.adminDeleteDocumentTemplate(tpl.id);
              await refreshCatalog();
            } catch (err) {
              setStatus(err.message, 'error');
            }
          });
          leafBtns.append(editTplBtn, delTplBtn);
          leaf.append(info, leafBtns);
          tplList.appendChild(leaf);
        }
        subRow.appendChild(tplList);
        childrenBox.appendChild(subRow);
      }

      if (subFilter && visibleSubCount === 0) {
        continue;
      }

      det.appendChild(childrenBox);
      nodes.push(det);
    }

    host.replaceChildren(...(nodes.length ? nodes : [
      Object.assign(document.createElement('p'), { className: 'adm-hint', textContent: 'Мувофиқи филтр ягон ҳуҷҷат ёфт нашуд.' }),
    ]));
  }

  async function refreshCatalog() {
    if (!client.session?.access_token) return;
    try {
      const res = await client.adminListDocumentCatalog();
      catalog = {
        categories: Array.isArray(res?.categories) ? res.categories : [],
        subcategories: Array.isArray(res?.subcategories) ? res.subcategories : [],
        templates: Array.isArray(res?.templates) ? res.templates : [],
      };
      renderCatalogFilterSelects();
      renderCatalogTree();
    } catch (err) {
      setStatus(err.message, 'error');
    }
  }

  $('docCatPickTeacher')?.addEventListener('click', () => {
    setSelectedPositions('docCatPositionsBox', ['school-teacher']);
  });
  $('docCatPickSchool')?.addEventListener('click', () => {
    setSelectedPositions('docCatPositionsBox', SORTED_POSITIONS.filter((p) => p.group === 'school').map((p) => p.id));
  });
  $('docCatPickMaorif')?.addEventListener('click', () => {
    setSelectedPositions('docCatPositionsBox', SORTED_POSITIONS.filter((p) => p.group === 'office').map((p) => p.id));
  });
  $('docCatPickRaesat')?.addEventListener('click', () => {
    setSelectedPositions('docCatPositionsBox', SORTED_POSITIONS.filter((p) => p.group === 'raesat').map((p) => p.id));
  });
  $('docCatPickClear')?.addEventListener('click', () => setSelectedPositions('docCatPositionsBox', []));

  $('docTplPickTeacher')?.addEventListener('click', () => {
    setSelectedPositions('docTplPositionsBox', ['school-teacher']);
  });
  $('docTplPickSchool')?.addEventListener('click', () => {
    setSelectedPositions('docTplPositionsBox', SORTED_POSITIONS.filter((p) => p.group === 'school').map((p) => p.id));
  });
  $('docTplPickMaorif')?.addEventListener('click', () => {
    setSelectedPositions('docTplPositionsBox', SORTED_POSITIONS.filter((p) => p.group === 'office').map((p) => p.id));
  });
  $('docTplPickRaesat')?.addEventListener('click', () => {
    setSelectedPositions('docTplPositionsBox', SORTED_POSITIONS.filter((p) => p.group === 'raesat').map((p) => p.id));
  });
  $('docTplPickClear')?.addEventListener('click', () => setSelectedPositions('docTplPositionsBox', []));

  $('docCatCancelBtn')?.addEventListener('click', resetCategoryForm);
  $('docSubCancelBtn')?.addEventListener('click', resetSubcategoryForm);
  $('docTplCancelBtn')?.addEventListener('click', resetTemplateForm);
  $('docSubCatSelect')?.addEventListener('change', () => syncSubcategoryTargetUi({ inheritIfFresh: true }));
  $('docTplCatSelect')?.addEventListener('change', syncTplSubcategorySelect);
  $('docTplSubSelect')?.addEventListener('change', () => syncTemplateTargetUi({ inheritIfFresh: true }));
  $('docTplFormat')?.addEventListener('change', syncDocFormatUi);
  $('docCatalogPosFilter')?.addEventListener('change', renderCatalogTree);
  $('docCatalogSubjectFilter')?.addEventListener('change', renderCatalogTree);
  $('docCatalogSearch')?.addEventListener('input', renderCatalogTree);
  $('docCatalogRefreshBtn')?.addEventListener('click', refreshCatalog);

  $('docTplPdfPreviewBtn')?.addEventListener('click', async () => {
    const title = $('docTplTitleTg').value.trim() || pendingPdfFileName || 'PDF';
    await openPdfDocumentModal({
      title,
      pdfBytes: pendingPdfBytes || undefined,
      loadPdfBytes: (!pendingPdfBytes && editingTplId && existingPdfStoragePath) ? async () => {
        const res = await client.docStorage({
          action: 'load_template_pdf',
          template_id: editingTplId,
          pdf_storage_path: existingPdfStoragePath,
        });
        if (!res?.pdf_b64) throw new Error(res?.error || 'PDF ёфт нашуд');
        return base64ToBytes(res.pdf_b64);
      } : undefined,
    });
  });

  // Import .docx, .txt, or .pdf (including scanned PDFs up to 15 MB)
  $('docTplFileInput')?.addEventListener('change', async (e) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    try {
      const nameNoExt = file.name.replace(/\.[^.]+$/, '');
      if (!$('docTplTitleTg').value.trim()) $('docTplTitleTg').value = nameNoExt;
      const lowName = file.name.toLowerCase();

      if (lowName.endsWith('.pdf') || file.type === 'application/pdf') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.byteLength < 8 || bytes.byteLength > MAX_PDF_BYTES) {
          setStatus('Андозаи файли PDF бояд то 15 МБ бошад', 'error');
          e.target.value = '';
          return;
        }
        const isPdfHeader = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
        if (!isPdfHeader) {
          setStatus('Файли интихобшуда PDF-и дуруст нест', 'error');
          e.target.value = '';
          return;
        }
        pendingPdfBytes = bytes;
        pendingPdfFileName = file.name;
        if ($('docTplFormat')) $('docTplFormat').value = 'pdf';
        syncDocFormatUi();
        setStatus(`Файли PDF «${file.name}» барои нашр омода аст`);
        return;
      }

      if ($('docTplFormat')) $('docTplFormat').value = 'word';
      pendingPdfBytes = null;
      pendingPdfFileName = '';
      syncDocFormatUi();
      const ed = ensureWordEditor();
      if (lowName.endsWith('.docx')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const model = parseDocxBytesToDocModel(bytes);
        ed?.setPageSetup(model.pageOrientation, model.pageMarginsMm);
        ed?.setHtml(model.html);
      } else {
        const text = await file.text();
        const model = parsePlainTextToDocModel(text);
        ed?.setPageSetup(model.pageOrientation, model.pageMarginsMm);
        ed?.setHtml(model.html);
      }
      setStatus('Файл ба редактор ворид шуд');
    } catch (err) {
      setStatus(err?.message || 'Хатои вориди файл', 'error');
    }
  });

  $('docCatForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const posCodes = getSelectedPositions('docCatPositionsBox');
    if (!posCodes.length) {
      setStatus('Ақаллан як вазифаро интихоб намоед', 'error');
      return;
    }
    const requiresTeacherSubject = posCodes.includes('school-teacher');
    const targetSubjects = requiresTeacherSubject ? catSubjectPicker.getSelected() : [];
    if (requiresTeacherSubject && targetSubjects.length === 0) {
      catSubjectPicker.setSectionVisible(true);
      catSubjectPicker.syncCounterAndError(true);
      $('docCatSubjectsSection')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setStatus('Барои вазифаи «Омӯзгор» дар категория ҳадди ақал як фанро (ё «Ҳамаи фанҳо»-ро) интихоб намоед!', 'error');
      return;
    }
    const saveBtn = $('docCatSaveBtn');
    setBtnLoading(saveBtn, true);
    try {
      await client.adminUpsertDocumentCategory({
        p_id: editingCatId,
        p_position_codes: posCodes,
        p_title_tg: $('docCatTitleTg').value.trim(),
        p_title_ru: $('docCatTitleRu').value.trim(),
        p_icon: $('docCatIcon').value.trim() || 'folder',
        p_sort_order: Number($('docCatSort').value || 100),
        p_is_active: Boolean($('docCatActive').checked),
        p_target_subjects: targetSubjects,
      });
      resetCategoryForm();
      await refreshCatalog();
      setStatus('Категория бо муваффақият захира шуд');
    } catch (err) {
      setStatus(err.message, 'error');
    } finally {
      setBtnLoading(saveBtn, false);
    }
  });

  $('docSubForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const parentCat = getParentCategoryForSubForm();
    const requiresTeacherSubject = Array.isArray(parentCat?.position_codes) && parentCat.position_codes.includes('school-teacher');
    const targetSubjects = requiresTeacherSubject ? subSubjectPicker.getSelected() : [];
    if (requiresTeacherSubject && targetSubjects.length === 0) {
      subSubjectPicker.setSectionVisible(true);
      subSubjectPicker.syncCounterAndError(true);
      $('docSubSubjectsSection')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setStatus('Барои зеркатегорияи «Омӯзгор» ҳадди ақал як фанро (ё «Ҳамаи фанҳо»-ро) интихоб намоед!', 'error');
      return;
    }
    const saveBtn = $('docSubSaveBtn');
    setBtnLoading(saveBtn, true);
    try {
      await client.adminUpsertDocumentSubcategory({
        p_id: editingSubId,
        p_category_id: $('docSubCatSelect').value,
        p_title_tg: $('docSubTitleTg').value.trim(),
        p_title_ru: $('docSubTitleRu').value.trim(),
        p_sort_order: Number($('docSubSort').value || 100),
        p_is_active: Boolean($('docSubActive').checked),
        p_target_subjects: targetSubjects,
      });
      resetSubcategoryForm();
      await refreshCatalog();
      setStatus('Зеркатегория бо муваффақият захира шуд');
    } catch (err) {
      setStatus(err.message, 'error');
    } finally {
      setBtnLoading(saveBtn, false);
    }
  });

  $('docTplForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fmt = $('docTplFormat')?.value === 'pdf' ? 'pdf' : 'word';
    const titleTg = $('docTplTitleTg').value.trim();
    const posOverrides = getSelectedPositions('docTplPositionsBox');
    const effectivePos = getEffectiveTemplatePositions();
    const requiresTeacherSubject = effectivePos.includes('school-teacher');
    const targetSubjects = requiresTeacherSubject ? tplSubjectPicker.getSelected() : [];
    const saveBtn = $('docTplSaveBtn');

    if (requiresTeacherSubject && targetSubjects.length === 0) {
      tplSubjectPicker.setSectionVisible(true);
      tplSubjectPicker.syncCounterAndError(true);
      $('docTplSubjectsSection')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setStatus('Интихоби фанни омӯзгор ҳатмист! Лутфан ҳадди ақал як фанро интихоб намоед.', 'error');
      return;
    }

    if (fmt === 'pdf') {
      if (!pendingPdfBytes && !existingPdfStoragePath) {
        setStatus('Барои нашр файли PDF ё сканро интихоб намоед', 'error');
        return;
      }
      setBtnLoading(saveBtn, true);
      try {
        const targetSize = pendingPdfBytes ? pendingPdfBytes.byteLength : existingPdfSizeBytes;
        const tplId = await client.adminUpsertDocumentTemplate({
          p_id: editingTplId,
          p_category_id: $('docTplCatSelect').value,
          p_subcategory_id: $('docTplSubSelect').value,
          p_position_codes: posOverrides,
          p_target_subjects: targetSubjects,
          p_title_tg: titleTg,
          p_title_ru: $('docTplTitleRu').value.trim(),
          p_description_tg: $('docTplDescTg').value.trim(),
          p_page_orientation: 'portrait',
          p_page_margins_mm: DEFAULT_PAGE_MARGINS_MM,
          p_lang: $('docTplLang').value,
          p_school_type_filter: $('docTplSchoolType').value,
          p_shift_filter: $('docTplShift').value,
          p_edit_mode: 'fields_only',
          p_strict_native_only: Boolean($('docTplStrictNative').checked),
          p_status: $('docTplStatus').value,
          p_sort_order: Number($('docTplSort').value || 100),
          p_storage_path: '',
          p_content_json: {},
          p_doc_format: 'pdf',
          p_pdf_storage_path: existingPdfStoragePath,
          p_pdf_size_bytes: targetSize,
        });

        if (tplId && pendingPdfBytes) {
          const uploadRes = await client.docStorage({
            action: 'save_template_pdf',
            template_id: tplId,
            version: editingTplId ? editingTplVersion + 1 : 1,
            pdf_b64: bytesToBase64(pendingPdfBytes),
          });
          if (!uploadRes?.pdf_storage_path) {
            throw new Error(uploadRes?.error || 'Хатои боргузории PDF');
          }
          await client.adminUpsertDocumentTemplate({
            p_id: tplId,
            p_category_id: $('docTplCatSelect').value,
            p_subcategory_id: $('docTplSubSelect').value,
            p_position_codes: posOverrides,
            p_target_subjects: targetSubjects,
            p_title_tg: titleTg,
            p_title_ru: $('docTplTitleRu').value.trim(),
            p_description_tg: $('docTplDescTg').value.trim(),
            p_page_orientation: 'portrait',
            p_page_margins_mm: DEFAULT_PAGE_MARGINS_MM,
            p_lang: $('docTplLang').value,
            p_school_type_filter: $('docTplSchoolType').value,
            p_shift_filter: $('docTplShift').value,
            p_edit_mode: 'fields_only',
            p_strict_native_only: Boolean($('docTplStrictNative').checked),
            p_status: $('docTplStatus').value,
            p_sort_order: Number($('docTplSort').value || 100),
            p_storage_path: '',
            p_content_json: {},
            p_doc_format: 'pdf',
            p_pdf_storage_path: uploadRes.pdf_storage_path,
            p_pdf_size_bytes: uploadRes.size_bytes || targetSize,
          });
        }

        resetTemplateForm();
        await refreshCatalog();
        setStatus('Ҳуҷҷати PDF бо муваффақият нашр шуд');
      } catch (err) {
        setStatus(err?.message || 'Хатои нашри PDF', 'error');
      } finally {
        setBtnLoading(saveBtn, false);
      }
      return;
    }

    const ed = ensureWordEditor();
    const setup = ed?.getPageSetup() || { pageOrientation: 'portrait', pageMarginsMm: DEFAULT_PAGE_MARGINS_MM };
    const html = ed?.getHtml() || '<p><br></p>';
    setBtnLoading(saveBtn, true);
    try {
      const tplId = await client.adminUpsertDocumentTemplate({
        p_id: editingTplId,
        p_category_id: $('docTplCatSelect').value,
        p_subcategory_id: $('docTplSubSelect').value,
        p_position_codes: posOverrides,
        p_target_subjects: targetSubjects,
        p_title_tg: titleTg,
        p_title_ru: $('docTplTitleRu').value.trim(),
        p_description_tg: $('docTplDescTg').value.trim(),
        p_page_orientation: setup.pageOrientation,
        p_page_margins_mm: setup.pageMarginsMm,
        p_lang: $('docTplLang').value,
        p_school_type_filter: $('docTplSchoolType').value,
        p_shift_filter: $('docTplShift').value,
        p_edit_mode: $('docTplEditMode').value,
        p_strict_native_only: Boolean($('docTplStrictNative').checked),
        p_status: $('docTplStatus').value,
        p_sort_order: Number($('docTplSort').value || 100),
        p_storage_path: '',
        p_content_json: { html },
        p_doc_format: 'word',
        p_pdf_storage_path: '',
        p_pdf_size_bytes: 0,
      });

      if (tplId) {
        try {
          const gz = compressDocPayload({
            title: titleTg,
            html,
            pageOrientation: setup.pageOrientation,
            pageMarginsMm: setup.pageMarginsMm,
          });
          const blobRes = await client.docStorage({
            action: 'save_template_blob',
            template_id: tplId,
            version: 1,
            gzip_b64: gz.gzipB64,
          });
          if (blobRes?.storage_path) {
            await client.adminUpsertDocumentTemplate({
              p_id: tplId,
              p_category_id: $('docTplCatSelect').value,
              p_subcategory_id: $('docTplSubSelect').value,
              p_position_codes: posOverrides,
              p_target_subjects: targetSubjects,
              p_title_tg: titleTg,
              p_title_ru: $('docTplTitleRu').value.trim(),
              p_description_tg: $('docTplDescTg').value.trim(),
              p_page_orientation: setup.pageOrientation,
              p_page_margins_mm: setup.pageMarginsMm,
              p_lang: $('docTplLang').value,
              p_school_type_filter: $('docTplSchoolType').value,
              p_shift_filter: $('docTplShift').value,
              p_edit_mode: $('docTplEditMode').value,
              p_strict_native_only: Boolean($('docTplStrictNative').checked),
              p_status: $('docTplStatus').value,
              p_sort_order: Number($('docTplSort').value || 100),
              p_storage_path: blobRes.storage_path,
              p_content_json: { html },
              p_doc_format: 'word',
              p_pdf_storage_path: '',
              p_pdf_size_bytes: 0,
            });
          }
        } catch {
          // DB copy in content_json ensures template always stays usable
        }
      }

      resetTemplateForm();
      await refreshCatalog();
      setStatus('Қолаби ҳуҷҷат бо муваффақият нашр ва захира шуд');
    } catch (err) {
      setStatus(err.message, 'error');
    } finally {
      setBtnLoading(saveBtn, false);
    }
  });

  renderPositionChecks('docCatPositionsBox', 'cat');
  renderPositionChecks('docTplPositionsBox', 'tpl');
  catSubjectPicker.render([]);
  subSubjectPicker.render([]);
  tplSubjectPicker.render([]);
  ensureWordEditor();
  syncDocFormatUi();
  syncCategoryTargetUi();
  syncSubcategoryTargetUi({ inheritIfFresh: false });
  syncTemplateTargetUi({ inheritIfFresh: false });

  return {
    refresh: refreshCatalog,
    rerenderLabels: () => {
      renderPositionChecks('docCatPositionsBox', 'cat', getSelectedPositions('docCatPositionsBox'));
      renderPositionChecks('docTplPositionsBox', 'tpl', getSelectedPositions('docTplPositionsBox'));
      catSubjectPicker.render(catSubjectPicker.getSelected());
      subSubjectPicker.render(subSubjectPicker.getSelected());
      tplSubjectPicker.render(tplSubjectPicker.getSelected());
      renderCatalogFilterSelects();
      renderCatalogTree();
      syncDocFormatUi();
      syncCategoryTargetUi();
      syncSubcategoryTargetUi({ inheritIfFresh: false });
      syncTemplateTargetUi({ inheritIfFresh: false });
    },
  };
}
