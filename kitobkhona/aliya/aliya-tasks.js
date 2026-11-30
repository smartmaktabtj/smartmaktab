/**
 * Алия — 6 амали китоб (v159)
 * Модули умумӣ барои «Reader → Алия» (aliya/reader-aliya.html) ва саҳифаи асосии Алия (aliya/index.html).
 *
 *  • Хулосаи мавзӯъ · Калимаҳо ва истилоҳот · Тарҷума · Санҷиш ва тест · Нақшаи дарс · Сабт дар ёддошт
 *  • Хондани саҳифа: қабати матни PDF → OCR дар браузер (Tesseract, tgk+rus) → модели визуалӣ (/v1/vision)
 *  • Статуси кӯтоҳи аниматсионӣ, чопи ҷавоб ҳарф ба ҳарф, [[Ном]] бо ҳуруфи ҷудо, **истилоҳ** ғафс
 *  • Зери ҳар ҷавоб: Нусха · Word · PDF · 🔖 (ёддошт дар ҳамин дастгоҳ, localStorage «kk_aliya_notes»)
 *  • Диалогҳои дохилӣ (ба ҷои window.alert/confirm/prompt), варақаи поёнӣ ва toast
 */
(function (window, document) {
  'use strict';

  var GATEWAY = 'https://sharipovip-aliya-gateway.hf.space';
  var NOTES_KEY = 'kk_aliya_notes';
  var NOTES_MAX = 200;
  var OCR_CACHE_KEY = 'kk_aliya_ocr_v1';
  var OCR_CACHE_MAX = 80;
  var MAX_PAGES = 10;
  var MAX_CONTEXT = 28000;
  var TESSERACT_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  // v171: Умумии вақти як панели «рендер» (Хулоса / Калимаҳо / Тарҷума / Санҷиш / Нақшаи дарс / Диктант).
  // Пеш аз ин ҳар панел то 3 тайм-аути 120 с дошт, ки дар натиҷа то ~12 дақиқа «Фикр мекунам» дида мешуд.
  // Акнун як панел ҳеҷ гоҳ аз ин зиёд намеистад.
  var TASK_BUDGET_MS = 150000;

  /* ------------------------------------------------------------------ */
  /*  Тавсифи амалҳо                                                     */
  /* ------------------------------------------------------------------ */
  var AT_SVG_PATHS = {
    summary: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="10" y1="9" x2="8" y2="9"/>',
    bookOpen: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
    checkCircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
    graduationCap: '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
    pin: '<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>',
    bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    alertTriangle: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    sparkles: '<path d="M12 3c1.2 5.2 3.6 7.6 8.8 8.8-5.2 1.2-7.6 3.6-8.8 8.8-1.2-5.2-3.6-7.6-8.8-8.8C8.4 10.6 10.8 8.2 12 3Z"/><path d="M19 3v4M21 5h-4"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    messageSquare: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    library: '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
    x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>'
  };
  function atSvg(name, sz) {
    var s = sz || 15;
    var p = AT_SVG_PATHS[name] || AT_SVG_PATHS.summary;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline-block;vertical-align:-0.18em;flex-shrink:0;">' + p + '</svg>';
  }

  var TASKS = {
    summary:   { ic: atSvg('summary', 16), label: 'Хулосаи мавзӯъ',        short: 'Хулоса',     fields: ['range'],
                 steps: ['Ба хондан шурӯъ кардам', 'Мехонам', 'Омода менамоям'], read: 2 },
    words:     { ic: atSvg('bookOpen', 16), label: 'Калимаҳо ва истилоҳот', short: 'Калимаҳо',   fields: ['page'],
                 steps: ['Калимаҳоро меҷӯям', 'Маънои калимаҳоро омода месозам', 'Омода шуда истодаанд'], read: 1, fin: 'Омода шуд' },
    translate: { ic: atSvg('globe', 16), label: 'Тарҷума',               short: 'Тарҷума',    fields: ['lang', 'range'],
                 steps: ['Мехонам', 'Тарҷума мекунам'], read: 1 },
    test:      { ic: atSvg('checkCircle', 16), label: 'Санҷиш ва тест',        short: 'Тест',       fields: ['range', 'material', 'auto'],
                 steps: ['Мехонам', 'Тест омода мекунам'], read: 1, fin: 'Тест омода шуд' },
    lesson:    { ic: atSvg('graduationCap', 16), label: 'Нақшаи дарс',           short: 'Нақшаи дарс', fields: ['range', 'auto'],
                 steps: ['Мавзӯъро мехонам', 'Конспект омода мекунам', 'Конспект омода мешавад'], read: 1 },
    notes:     { ic: atSvg('pin', 16), label: 'Сабт дар ёддошт',       short: 'Ёддошт',     fields: ['range'],
                 steps: ['Мехонам', 'Фикрҳои асосиро омода мекунам'], read: 1 }
  };
  var ORDER = ['summary', 'words', 'translate', 'test', 'lesson', 'notes'];
  var LANGS = ['Русский', 'English', 'Тоҷикӣ', 'Oʻzbekcha', 'Türkçe', 'Deutsch', 'Français', 'العربية', 'فارسی', '中文'];
  var LANG_PROMPT = {
    'Русский': 'русский', 'English': 'англисӣ (English)', 'Тоҷикӣ': 'тоҷикӣ (бо алифбои кириллӣ)', 'Oʻzbekcha': 'ӯзбекӣ (алифбои лотинӣ)',
    'Türkçe': 'туркӣ (Türkçe)', 'Deutsch': 'олмонӣ (Deutsch)', 'Français': 'фаронсавӣ (Français)', 'العربية': 'арабӣ',
    'فارسی': 'форсӣ (алифбои арабӣ-форсӣ)', '中文': 'чинӣ (хитоии соддашуда)'
  };
  var MATERIALS = [['test', 'Тест'], ['essay', 'Иншо'], ['eesse', 'Эссе'], ['essay_short', 'Иншои хурд']];

  /* ------------------------------------------------------------------ */
  /*  Ёрирасонҳо                                                          */
  /* ------------------------------------------------------------------ */
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clampInt(v, min, max, dflt) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) return dflt;
    return Math.max(min, Math.min(max, n));
  }
  function rangeLabel(f, t) { return f === t ? String(f) : f + '–' + t; }

  /** Калиди ягонаи китоб (ҳамон мантиқи canonicalBookUrl дар config.js) */
  function bookKey(value) {
    var raw = String(value || '').trim();
    if (!raw) return '';
    try {
      var u = new URL(raw, window.location.href), owner = '', repo = '', branch = '', parts = [], p;
      if (u.hostname === 'raw.githubusercontent.com') {
        p = u.pathname.split('/').filter(Boolean); owner = p.shift() || ''; repo = p.shift() || ''; branch = p.shift() || 'main'; parts = p;
      } else if (u.hostname === 'cdn.jsdelivr.net') {
        p = u.pathname.replace(/^\/gh\//, '').split('/').filter(Boolean);
        owner = p.shift() || ''; var second = p.shift() || ''; var at = second.lastIndexOf('@');
        repo = at >= 0 ? second.slice(0, at) : second; branch = at >= 0 ? second.slice(at + 1) : 'main'; parts = p;
      } else return raw;
      var clean = parts.map(function (part) {
        var x = part;
        for (var i = 0; i < 3; i++) { try { var y = decodeURIComponent(x); if (y === x) break; x = y; } catch (e) { break; } }
        return encodeURIComponent(x);
      }).join('/');
      return 'https://raw.githubusercontent.com/' + owner + '/' + repo + '/' + branch + '/' + clean;
    } catch (e) { return raw; }
  }

  /** Синф аз папкаи «Kitobhoi darsi/sinfi_N» ё аз номи китоб */
  function detectGrade() {
    for (var i = 0; i < arguments.length; i++) {
      var s = String(arguments[i] || '');
      try { s = decodeURIComponent(s); } catch (e) {}
      var m = s.match(/sinfi[\s_%-]*?(\d{1,2})(?!\d)/i) || s.match(/синф(?:и)?[\s_-]*(\d{1,2})(?!\d)/i) || s.match(/(\d{1,2})[\s-]*(?:синф|класс)/i);
      if (m) { var n = parseInt(m[1], 10); if (n >= 1 && n <= 11) return n; }
    }
    return null;
  }

  /** Забони матн: 'tg' | 'ru' | 'other' */
  // v159: OCR-и китобҳои сканшуда ҳарфҳои ӣ ӯ ҳ ҷ қ ғ-ро аксар вақт гум мекунад (→ и у х ч к г),
  // бинобар ин забон ҳам аз рӯи ҳарфҳо, ҳам аз рӯи калимаҳои хоси тоҷикӣ/русӣ муайян мешавад.
  var TG_WORDS = /^(ва|ки|дар|аз|ба|бо|барои|то|ин|он|ҳам|хам|низ|аст|буд|шуд|мебошад|мебошанд|мешавад|мекунад|карда|кард|шуда|намуд|гардид|гуфт|ӯ|у|онҳо|онхо|мо|шумо|ман|ту|чун|агар|вале|аммо|бояд|худ|худи|ҳар|хар|ҳеҷ|хеч|чӣ|чи|кадом|якчанд|зеро|баъд|пеш|пас|бар|сар|роҳ|рох|аст\.|дорад|буданд|мекарданд|гуфтанд|ҳамчун|хамчун|миёни|байни|бисёр|хеле)$/;
  var RU_WORDS = /^(и|в|во|не|на|что|он|она|оно|они|с|со|как|это|по|но|к|у|из|за|от|же|для|бы|был|была|были|было|так|его|её|ее|их|мы|вы|я|ты|который|которая|которые|только|уже|или|если|когда|чтобы|при|о|об|все|всё|этот|эта|эти|также|может|очень|между|после|через|над|под|где|там|тоже|себя|свой|своей|есть|нет|быть)$/;
  function safeDecode(u) { try { return decodeURIComponent(u); } catch (e) { return String(u || ''); } }
  function detectLang(text, hint) {
    var s = String(text || '').slice(0, 8000);
    var tj = (s.match(/[ӣӯҳҷқғӢӮҲҶҚҒ]/g) || []).length;
    var cyr = (s.match(/[А-Яа-яЁё]/g) || []).length;
    var ruOnly = (s.match(/[ыщъэЫЩЪЭ]/g) || []).length;
    if (cyr < 20) return 'other';
    var words = s.toLowerCase().replace(/ё/g, 'е').match(/[а-яӣӯҳҷқғ]+/g) || [];
    var tw = 0, rw = 0;
    words.forEach(function (w) { if (TG_WORDS.test(w)) tw++; else if (RU_WORDS.test(w)) rw++; });
    var tgScore = tj * 2 + tw * 3 - ruOnly * 1.5;
    var ruScore = ruOnly * 2 + rw * 3;
    // Ишораи номи китоб/папка (масалан «Забони тоҷикӣ», «Адабиёти тоҷик», «Русский язык»)
    var h = String(hint || '').toLowerCase();
    var hRu = /русск|рус[ӣи](?![а-яӣӯҳҷқғ])|russian|литература/.test(h);
    if (hRu) ruScore += 8; else if (/[ӣӯҳҷқғ]|тоҷик|точик|адабиёт/.test(h)) tgScore += 8;
    return tgScore >= ruScore ? 'tg' : 'ru';
  }

  /** Матн барои нусхабардорӣ ва Word: аломатҳои форматро тоза мекунад */
  function plain(src) {
    return String(src || '').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/\[\[|\]\]/g, '');
  }
  /** Markdown барои PDF-и шлюз: [[Ном]] → ***Ном*** */
  function pdfMarkdown(src) {
    return String(src || '').replace(/\[\[([^\]]+)\]\]/g, '***$1***');
  }

  /* ------------------------------------------------------------------ */
  /*  Рендери Markdown (ҳангоми чоп маркерҳои нопурра пинҳон мешаванд)   */
  /* ------------------------------------------------------------------ */
  function inline(t) {
    t = t.replace(/\[\[([^\]\n]+?)\]\]/g, '<span class="at-nm">$1</span>')
         .replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>')
         .replace(/__([^_\n]+?)__/g, '<b>$1</b>')
         .replace(/`([^`\n]+)`/g, '$1');
    // маркерҳои кушода/нопурра (ҳангоми чоп)
    t = t.replace(/\[\[([^\]]*)$/, '$1').replace(/\[\[|\]\]/g, '').replace(/\*\*/g, '');
    t = t.replace(/(^|\s)\*(?=\S)([^*\n]+?)\*(?=\s|$|[.,;:!?])/g, '$1<i>$2</i>').replace(/\*/g, '');
    return t;
  }
  var RX_Q = /^\s*(?:Савол|Вопрос|Question)\s*(\d+)\s*[.):]\s*(.*)$/i;
  var RX_OPT = /^\s*([АБВГДабвгдABCDabcd])\s*[).]\s+(.*)$/;
  var RX_KEY = /^\s*(?:🔑\s*)?(?:Калид|Калиди ҷавобҳо|Ключ|Ключ ответов|Answer key|Key)\s*[:：]\s*(.*)$/i;
  function md(src) {
    var lines = esc(String(src || '').replace(/\r/g, '')).split('\n');
    var html = [], list = '', table = null;
    function closeList() { if (list) { html.push('</' + list + '>'); list = ''; } }
    function closeTable() {
      if (table) {
        html.push('<div class="at-tbl"><table>' + table.map(function (row, ri) {
          return '<tr>' + row.map(function (c) { return ri === 0 ? '<th>' + inline(c) + '</th>' : '<td>' + inline(c) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</table></div>');
        table = null;
      }
    }
    lines.forEach(function (raw) {
      var s = raw.replace(/\s+$/, ''), m;
      if (/^\s*\|.*\|\s*$/.test(s)) {
        closeList();
        if (/^\s*\|[\s:|-]+\|\s*$/.test(s)) return;
        var cells = s.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); });
        (table = table || []).push(cells);
        return;
      }
      closeTable();
      if (!s.trim()) { closeList(); return; }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(s)) { closeList(); html.push('<hr>'); return; }
      if ((m = s.match(/^\s*#{1,6}\s+(.*)$/))) { closeList(); html.push('<h4>' + inline(m[1]) + '</h4>'); return; }
      if (RX_KEY.test(s)) { closeList(); html.push('<div class="at-key">' + atSvg('key', 14) + ' ' + inline(s.trim().replace(/^🔑\s*/, '')) + '</div>'); return; }
      if ((m = s.match(RX_Q))) { closeList(); html.push('<div class="at-q">' + m[1] + '. ' + inline(m[2]) + '</div>'); return; }
      if ((m = s.match(RX_OPT))) {
        closeList();
        var ok = /[✔✓]\s*$/.test(m[2]);
        html.push('<div class="at-opt' + (ok ? ' ok' : '') + '">' + m[1] + ') ' + inline(m[2].replace(/\s*[✔✓]\s*$/, '')) + '</div>');
        return;
      }
      if ((m = s.match(/^\s*[-•*]\s+(.*)$/))) { if (list !== 'ul') { closeList(); html.push('<ul>'); list = 'ul'; } html.push('<li>' + inline(m[1]) + '</li>'); return; }
      if ((m = s.match(/^\s*(\d+)[.)]\s+(.*)$/))) { if (list !== 'ol') { closeList(); html.push('<ol>'); list = 'ol'; } html.push('<li value="' + m[1] + '">' + inline(m[2]) + '</li>'); return; }
      if ((m = s.match(/^\s*&gt;\s?(.*)$/))) { closeList(); html.push('<blockquote>' + inline(m[1]) + '</blockquote>'); return; }
      closeList();
      html.push('<p>' + inline(s) + '</p>');
    });
    closeList(); closeTable();
    return html.join('');
  }

  /* ------------------------------------------------------------------ */
  /*  Услубҳо (як маротиба ворид мешаванд)                                */
  /* ------------------------------------------------------------------ */
  var CSS = [
    '.at-navy{--at-bg:var(--bg,#101c2b);--at-bg2:var(--bg2,#22354a);--at-card:var(--card,#19283b);--at-card2:var(--card2,#22354a);--at-line:var(--border,#304054);--at-gold:var(--gold,#e6bd70);--at-txt:var(--text,#f2ead9);--at-mut:var(--muted,#b5c1d1);--at-acc:var(--gold,#e6bd70);--at-accTxt:var(--bg,#101c2b);--at-nm:var(--gold,#e6bd70);--at-glow:transparent}',
    '.at-aliya{--at-bg:var(--bg,#101c2b);--at-bg2:var(--bg2,#22354a);--at-card:var(--card,#19283b);--at-card2:var(--card2,#22354a);--at-line:var(--border,#304054);--at-gold:var(--gold,#e6bd70);--at-txt:var(--text,#f2ead9);--at-mut:var(--muted,#b5c1d1);--at-acc:var(--gold,#e6bd70);--at-accTxt:var(--bg,#101c2b);--at-nm:var(--gold,#e6bd70);--at-glow:transparent}',
    '.at-tasks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
    '.at-task{min-height:64px;border-radius:14px;border:1px solid var(--at-line);background:var(--at-card);color:var(--at-txt);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;padding:7px 4px;font:inherit;cursor:pointer;transition:border-color .15s,transform .1s,background .15s;-webkit-tap-highlight-color:transparent}',
    '.at-task .at-ti{width:28px;height:28px;border-radius:9px;display:grid;place-items:center;font-size:15px;background:var(--at-card2)}',
    '.at-aliya .at-task .at-ti{background:var(--at-card2)}',
    '.at-task .at-tl{font-size:12px;font-weight:650;line-height:1.2;text-align:center}',
    '.at-task:hover{border-color:var(--at-gold)}.at-task:active{transform:scale(.97)}.at-task.on{border-color:var(--at-gold);background:var(--at-card2)}.at-task:disabled{opacity:.45;cursor:default}',
    '@media(min-width:760px){.at-tasks.at-wide{grid-template-columns:repeat(6,minmax(0,1fr))}}',
    '.at-ans{border-radius:16px;background:var(--at-card);border:1px solid var(--at-line);padding:12px 14px;color:var(--at-txt);min-width:0}',
    // v172: якчанд ҷавоби Алия дар панели Reader — ҳар яке дар ҳудуди худ ва
    // бо тугмаҳои «Word»/«PDF»-и худ (аз болои онҳо ҷавобҳои нав).
    '.at-ans-wrap{margin:0 0 12px}',
    '.at-empty{color:var(--at-mut);font-size:13.5px;line-height:1.55;display:flex;gap:10px;align-items:flex-start}',
    '.at-head{display:flex;align-items:center;gap:8px;margin-bottom:6px;min-width:0}',
    '.at-head b{font-size:14px;color:var(--at-gold);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.at-head small{margin-left:auto;color:var(--at-mut);font-size:12px;white-space:nowrap}',
    '.at-body{font-size:15px;line-height:1.72;overflow-wrap:anywhere;word-wrap:break-word}',
    '.at-body h4{margin:14px 0 4px;font-size:15px;color:var(--at-gold)}.at-body h4:first-child{margin-top:2px}',
    '.at-body p{margin:6px 0}.at-body ul,.at-body ol{margin:4px 0 8px;padding-left:22px}.at-body li{margin:3px 0}',
    '.at-body b{font-weight:750;color:var(--at-txt)}.at-body hr{border:0;border-top:1px solid var(--at-line);margin:10px 0}',
    '.at-nm{font-family:Georgia,"Times New Roman","Noto Serif",serif;font-weight:700;font-style:italic;color:var(--at-nm);letter-spacing:.1px}',
    '.at-q{font-weight:750;margin:14px 0 4px}.at-q:first-child{margin-top:2px}',
    '.at-opt{padding:5px 10px;border-radius:9px;margin:3px 0;border:1px solid transparent;color:var(--at-txt)}',
    '.at-opt.ok{background:rgba(74,222,128,.10);border-color:rgba(74,222,128,.38);color:#c6f6d5}.at-opt.ok::after{content:" ✔";color:#4ade80;font-weight:900}',
    'html[data-app-theme="light"] .at-opt.ok,html[data-app-theme="minimal"] .at-opt.ok,html.aliya-light .at-opt.ok,.light-reading .at-opt.ok{background:rgba(16,185,129,.15);border-color:#059669;color:#064e3b;font-weight:700}',
    'html[data-app-theme="light"] .at-opt.ok::after,html[data-app-theme="minimal"] .at-opt.ok::after,html.aliya-light .at-opt.ok::after,.light-reading .at-opt.ok::after{color:#047857}',
    'html[data-app-theme="light"] .at-done,html[data-app-theme="minimal"] .at-done,html.aliya-light .at-done,.light-reading .at-done{color:#047857}',
    'html[data-app-theme="light"] .at-stop,html[data-app-theme="minimal"] .at-stop,html.aliya-light .at-stop,.light-reading .at-stop{color:#b91c1c;border-color:rgba(185,28,28,.38);background:rgba(239,68,68,.1)}',
    'html[data-app-theme="light"] .at-errbox,html[data-app-theme="minimal"] .at-errbox,html.aliya-light .at-errbox,.light-reading .at-errbox{color:#b91c1c}',
    'html[data-app-theme="light"] .at-think-txt,html[data-app-theme="minimal"] .at-think-txt,html.aliya-light .at-think-txt{background:linear-gradient(90deg,var(--at-mut) 0%,var(--at-gold) 45%,#064e3b 50%,var(--at-gold) 55%,var(--at-mut) 100%);background-size:250% 100%;-webkit-background-clip:text;background-clip:text;color:transparent}',
    '.at-key{margin-top:14px;padding:10px 12px;border-radius:10px;background:var(--at-card2);border:1px dashed var(--at-line);font-weight:700}',
    '.at-body blockquote{margin:8px 0;padding:6px 12px;border-left:3px solid var(--at-gold);color:var(--at-mut);font-style:italic}',
    '.at-tbl{overflow-x:auto;margin:8px 0}.at-tbl table{border-collapse:collapse;width:100%;font-size:13.5px}.at-tbl th,.at-tbl td{border:1px solid var(--at-line);padding:5px 7px;text-align:left;vertical-align:top}.at-tbl th{color:var(--at-gold)}',
    '.at-caret{display:inline-block;width:2px;height:1.05em;background:var(--at-gold);vertical-align:-2px;margin-left:1px;animation:atBlink .8s steps(1) infinite}',
    '@keyframes atBlink{50%{opacity:0}}',
    '.at-think{display:flex;align-items:center;gap:9px;min-height:26px}',
    '.at-think-secs{font-size:12px;color:var(--at-mut);font-variant-numeric:tabular-nums;white-space:nowrap;opacity:.85}',
    '.at-stop{margin-left:auto;flex:none;height:30px;padding:0 12px;border-radius:9px;border:1px solid rgba(238,107,103,.45);background:rgba(238,107,103,.12);color:#ffb4a6;font:inherit;font-size:12.5px;font-weight:800;cursor:pointer}',
    '.at-stop:hover{background:rgba(238,107,103,.22)}',
    '.at-errbox.at-stopped{color:var(--at-mut,#9aa7b8)}',
    '.at-think-txt{font-size:14px;font-weight:650;background:linear-gradient(90deg,var(--at-mut) 0%,var(--at-gold) 45%,#fff 50%,var(--at-gold) 55%,var(--at-mut) 100%);background-size:250% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:atShim 1.6s linear infinite}',
    '.at-think-txt.swap{animation:atShim 1.6s linear infinite,atIn .35s ease}',
    '@keyframes atShim{from{background-position:120% 0}to{background-position:-120% 0}}',
    '@keyframes atIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}',
    '.at-dots{display:inline-flex;gap:3px;margin-left:2px}.at-dots i{width:4px;height:4px;border-radius:50%;background:var(--at-gold);animation:atDot 1.1s infinite ease-in-out}',
    '.at-dots i:nth-child(2){animation-delay:.15s}.at-dots i:nth-child(3){animation-delay:.3s}',
    '@keyframes atDot{0%,80%,100%{opacity:.25;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}',
    '.at-done{display:flex;align-items:center;gap:8px;font-size:14px;color:#7fe0a5;font-weight:700;animation:atIn .3s}',
    '.at-emb{width:18px;height:18px;flex:0 0 18px;position:relative;display:inline-block}.at-emb svg{width:100%;height:100%;display:block}',
    '.at-emb.spin svg{animation:atSpin 3.2s cubic-bezier(.65,.02,.35,.98) infinite}@media(prefers-reduced-motion:reduce){.at-emb.spin svg,.at-emb.spin::after{animation:none}}',
    '.at-emb.spin::after{content:"";position:absolute;inset:-4px;border-radius:50%;background:radial-gradient(circle,var(--at-glow),transparent 65%);animation:atPulse 1.4s ease-in-out infinite}',
    '@keyframes atSpin{to{transform:rotate(360deg)}}@keyframes atPulse{50%{transform:scale(1.35);opacity:.4}}',
    '.at-tools{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) 46px;gap:6px;margin-top:12px;padding-top:10px;border-top:1px solid var(--at-line);animation:atIn .3s}',
    '.at-tools.no-save{grid-template-columns:repeat(3,minmax(0,1fr))}',
    '.at-tool{height:40px;border-radius:11px;border:1px solid var(--at-line);background:var(--at-card2);color:var(--at-gold);font:inherit;font-size:12.5px;font-weight:700;display:flex;align-items:center;justify-content:center;gap:5px;cursor:pointer;white-space:nowrap;min-width:0;padding:0 4px}',
    '.at-tool:active{transform:scale(.97)}.at-tool:disabled{opacity:.55}',
    '.at-tool.save{font-size:17px;padding:0}.at-tool.save.done{background:var(--at-acc);color:var(--at-accTxt);border-color:var(--at-acc)}',
    '.at-errbox{display:flex;flex-direction:column;gap:10px;color:#ffb4a6;font-size:14px;line-height:1.5}',
    '.at-errbox button{align-self:flex-start;height:36px;border-radius:10px;border:1px solid var(--at-line);background:var(--at-card2);color:var(--at-gold);font:inherit;font-weight:700;padding:0 14px;cursor:pointer}',
    /* формаҳо */
    '.at-fld{margin-bottom:13px;min-width:0}.at-fld>label,.at-lbl{display:block;font-size:12px;font-weight:700;color:var(--at-mut);margin-bottom:6px;letter-spacing:.2px}',
    '.at-row2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}',
    '.at-inp{width:100%;min-width:0;height:44px;border-radius:11px;border:1px solid var(--at-line);background:var(--at-card);color:var(--at-txt);padding:0 12px;font:inherit;font-size:16px;outline:none;-webkit-appearance:none;appearance:none}',
    '.at-inp:focus{border-color:var(--at-gold)}',
    '.at-chips{display:flex;flex-wrap:wrap;gap:6px}',
    '.at-chip{height:34px;border-radius:999px;border:1px solid var(--at-line);background:var(--at-card);color:var(--at-txt);padding:0 12px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}',
    '.at-chip.on{background:var(--at-acc);color:var(--at-accTxt);border-color:var(--at-acc)}',
    '.at-seg{display:grid;gap:4px;padding:4px;border-radius:12px;background:var(--at-card);border:1px solid var(--at-line)}',
    '.at-seg button{min-height:36px;border:0;border-radius:9px;background:transparent;color:var(--at-txt);font:inherit;font-size:13px;font-weight:650;cursor:pointer;padding:2px 4px;line-height:1.15}',
    '.at-seg button.on{background:var(--at-acc);color:var(--at-accTxt)}',
    '.at-stepper{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;gap:6px}',
    '.at-stepper button{height:44px;border-radius:11px;border:1px solid var(--at-line);background:var(--at-card);color:var(--at-gold);font-size:20px;cursor:pointer}',
    '.at-stepper .at-inp{text-align:center;font-weight:800}',
    '.at-auto{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--at-mut);background:var(--at-card);border:1px dashed var(--at-line);border-radius:10px;padding:8px 10px;margin-bottom:13px}',
    '.at-auto b{color:var(--at-gold)}',
    '.at-hint{font-size:11.5px;color:var(--at-mut);margin-top:5px;line-height:1.4}',
    '.at-go{width:100%;height:48px;border-radius:13px;border:0;background:var(--at-acc);color:var(--at-accTxt);font:inherit;font-size:15px;font-weight:800;cursor:pointer;margin-top:2px}',
    '.at-go:disabled{opacity:.5}',
    '.at-cancel{width:100%;height:40px;border:0;background:transparent;color:var(--at-mut);font:inherit;font-size:14px;cursor:pointer;margin-top:4px}',
    '.at-ferr{color:#ff9a8a;font-size:12.5px;min-height:16px;margin:-4px 0 6px}',
    /* варақаи поёнӣ */
    '.at-sheet-bg{position:fixed;inset:0;background:rgba(2,6,14,.62);z-index:9000;opacity:0;pointer-events:none;transition:opacity .2s}',
    '.at-sheet-bg.on{opacity:1;pointer-events:auto}',
    '.at-sheet{pointer-events:none;position:fixed;left:0;right:0;bottom:0;margin:0 auto;width:min(520px,100%);z-index:9001;background:var(--at-bg2);color:var(--at-txt);border:1px solid var(--at-line);border-bottom:0;border-radius:20px 20px 0 0;padding:8px 16px calc(18px + env(safe-area-inset-bottom,0px));transform:translateY(105%);transition:transform .25s cubic-bezier(.2,.8,.2,1);max-height:88dvh;overflow-y:auto;overflow-x:hidden;font-family:inherit}',
    '.at-sheet.on{transform:none;pointer-events:auto}',
    '.at-sheet .at-grab{width:38px;height:4px;border-radius:2px;background:var(--at-line);margin:2px auto 10px}',
    '.at-sheet h3{margin:0 0 12px;font-size:16px;color:var(--at-gold);display:flex;align-items:center;gap:8px}',
    '@media(min-width:700px){.at-sheet{bottom:50%;border-radius:20px;border-bottom:1px solid var(--at-line);transform:translateY(60%);opacity:0;transition:transform .25s,opacity .2s}.at-sheet.on{transform:translateY(50%);opacity:1}}',
    /* диалог */
    '.at-dlg-bg{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9100;display:none;align-items:center;justify-content:center;padding:24px}',
    '.at-dlg-bg.on{display:flex}',
    '.at-dlg{width:min(380px,100%);background:var(--at-bg2);color:var(--at-txt);border:1px solid var(--at-line);border-radius:18px;padding:18px;animation:atIn .2s;font-family:inherit}',
    '.at-dlg h4{margin:0 0 6px;font-size:16px;line-height:1.4}.at-dlg p{margin:0 0 6px;color:var(--at-mut);font-size:13.5px;line-height:1.5}',
    '.at-dlg .at-inp{margin-top:8px}',
    '.at-dlg-bt{display:flex;gap:8px;margin-top:14px}',
    '.at-dlg-bt button{flex:1;height:42px;border-radius:11px;font:inherit;font-weight:700;cursor:pointer;border:1px solid var(--at-line);background:transparent;color:var(--at-txt)}',
    '.at-dlg-bt button.ok{background:var(--at-acc);border-color:var(--at-acc);color:var(--at-accTxt)}',
    '.at-dlg-bt button.danger{background:#c2412d;border-color:#c2412d;color:#fff}',
    /* toast */
    '.at-toast{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom,0px));transform:translateX(-50%) translateY(16px);background:rgba(20,28,40,.97);color:#fff;border:1px solid rgba(232,201,109,.35);padding:10px 16px;border-radius:12px;font-size:13.5px;font-family:inherit;z-index:9200;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;max-width:calc(100% - 32px);text-align:center;box-shadow:0 8px 28px rgba(0,0,0,.4)}',
    '.at-toast.on{opacity:1;transform:translateX(-50%) translateY(0)}',
    /* ёддоштҳо */
    '.at-nt-filter{display:flex;gap:6px;overflow-x:auto;padding:2px 0 8px;scrollbar-width:none}.at-nt-filter::-webkit-scrollbar{display:none}',
    '.at-nt-filter .at-chip{flex:0 0 auto}',
    '.at-nt-card{margin:0 0 10px;border-radius:14px;background:var(--at-card);border:1px solid var(--at-line);padding:11px 13px;color:var(--at-txt);animation:atIn .25s}',
    '.at-nt-meta{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--at-mut);margin-bottom:5px;flex-wrap:wrap}',
    '.at-nt-type{font-weight:800;color:var(--at-gold);font-size:12.5px}.at-nt-meta .d{margin-left:auto}',
    '.at-nt-book{font-size:12px;color:var(--at-mut);margin:-2px 0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.at-nt-text{font-size:14px;line-height:1.6;max-height:5.2em;overflow:hidden;position:relative}',
    '.at-nt-text.open{max-height:none}',
    '.at-nt-text:not(.open)::after{content:"";position:absolute;left:0;right:0;bottom:0;height:1.8em;background:linear-gradient(transparent,var(--at-card))}',
    '.at-nt-act{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}',
    '.at-nt-act button{height:32px;border-radius:9px;border:1px solid var(--at-line);background:var(--at-card2);color:var(--at-gold);font:inherit;font-size:12.5px;font-weight:700;padding:0 10px;cursor:pointer}',
    '.at-nt-act button.del{margin-left:auto;color:#ff9b8a}',
    '.at-nt-empty{text-align:center;color:var(--at-mut);padding:46px 20px;font-size:14px;line-height:1.6}',
    '.at-nt-local{font-size:11.5px;color:var(--at-mut);text-align:center;padding:4px 10px 16px}'
  ].join('\n');
  function injectStyles() {
    if (document.getElementById('aliyaTasksCss')) return;
    var st = document.createElement('style');
    st.id = 'aliyaTasksCss';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ------------------------------------------------------------------ */
  /*  Эмблема, toast, варақа, диалогҳо                                    */
  /* ------------------------------------------------------------------ */
  var embSeq = 0;
  function emblem(spin, theme) {
    var id = 'atg' + (++embSeq);
    var c1 = 'var(--at-gold,#E8C96D)', c2 = 'var(--at-acc,#C9A84C)';
    return '<span class="at-emb' + (spin ? ' spin' : '') + '" aria-hidden="true"><svg viewBox="0 0 32 32"><defs><radialGradient id="' + id + '" cx="42%" cy="35%" r="70%"><stop offset="0" stop-color="#FFF6D2"/><stop offset=".42" stop-color="' + c1 + '"/><stop offset="1" stop-color="' + c2 + '"/></radialGradient></defs><path class="at-ai-core" d="M16 4.2c1.1 5.9 3.9 8.7 9.8 9.8-5.9 1.1-8.7 3.9-9.8 9.8-1.1-5.9-3.9-8.7-9.8-9.8 5.9-1.1 8.7-3.9 9.8-9.8Z" fill="url(#' + id + ')"/><circle class="at-ai-particle at-ai-particle-a" cx="25.7" cy="7.3" r="1.55" fill="#FFE29A"/><circle class="at-ai-particle at-ai-particle-b" cx="7" cy="24.7" r="1.15" fill="' + c1 + '"/><path class="at-ai-spark" d="M24.3 21.8c.45 2.05 1.45 3.05 3.5 3.5-2.05.45-3.05 1.45-3.5 3.5-.45-2.05-1.45-3.05-3.5-3.5 2.05-.45 3.05-1.45 3.5-3.5Z" fill="#FFF0B5"/></svg></span>';
  }
  function themeClass() {
    return document.body && document.body.classList.contains('at-aliya') ? 'at-aliya' : 'at-navy';
  }
  function themeName() { return themeClass() === 'at-aliya' ? 'aliya' : 'navy'; }

  var toastEl = null, toastTimer = null;
  function toast(msg, ms) {
    injectStyles();
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'at-toast'; toastEl.setAttribute('role', 'status'); document.body.appendChild(toastEl); }
    toastEl.classList.remove('at-navy', 'at-aliya'); toastEl.classList.add(themeClass());
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('on'); }, ms || 2200);
  }

  var sheetBg = null, sheetEl = null, sheetOnClose = null;
  function ensureSheet() {
    injectStyles();
    if (sheetEl) return;
    sheetBg = document.createElement('div'); sheetBg.className = 'at-sheet-bg';
    sheetEl = document.createElement('div'); sheetEl.className = 'at-sheet'; sheetEl.setAttribute('role', 'dialog'); sheetEl.setAttribute('aria-modal', 'true');
    document.body.appendChild(sheetBg); document.body.appendChild(sheetEl);
    sheetBg.addEventListener('click', closeSheet);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && sheetEl.classList.contains('on')) closeSheet(); });
  }
  function openSheet(html, onClose) {
    ensureSheet();
    sheetEl.className = 'at-sheet ' + themeClass();
    sheetEl.innerHTML = '<div class="at-grab"></div>' + html;
    sheetOnClose = onClose || null;
    sheetBg.classList.add('on');
    requestAnimationFrame(function () { sheetEl.classList.add('on'); });
    return sheetEl;
  }
  function closeSheet() {
    if (!sheetEl) return;
    sheetEl.classList.remove('on'); sheetBg.classList.remove('on');
    var cb = sheetOnClose; sheetOnClose = null;
    if (cb) cb();
  }

  var dlgBg = null;
  function openDialog(html) {
    injectStyles();
    if (!dlgBg) { dlgBg = document.createElement('div'); dlgBg.className = 'at-dlg-bg'; document.body.appendChild(dlgBg); }
    dlgBg.innerHTML = '<div class="at-dlg ' + themeClass() + '" role="dialog" aria-modal="true">' + html + '</div>';
    dlgBg.classList.add('on');
    return dlgBg.firstChild;
  }
  function closeDialog() { if (dlgBg) { dlgBg.classList.remove('on'); dlgBg.innerHTML = ''; } }
  /** confirmDialog(матн, {ok, cancel, danger, text}) → Promise<boolean> */
  function confirmDialog(title, opt) {
    opt = opt || {};
    return new Promise(function (resolve) {
      var d = openDialog('<h4>' + esc(title) + '</h4>' + (opt.text ? '<p>' + esc(opt.text) + '</p>' : '') +
        '<div class="at-dlg-bt"><button type="button" data-r="0">' + esc(opt.cancel || 'Бекор') + '</button><button type="button" class="' + (opt.danger ? 'danger' : 'ok') + '" data-r="1">' + esc(opt.ok || 'Хуб') + '</button></div>');
      function done(v) { document.removeEventListener('keydown', onKey); closeDialog(); resolve(v); }
      function onKey(e) { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true); }
      document.addEventListener('keydown', onKey);
      d.querySelectorAll('[data-r]').forEach(function (b) { b.onclick = function () { done(b.getAttribute('data-r') === '1'); }; });
      dlgBg.onclick = function (e) { if (e.target === dlgBg) done(false); };
      setTimeout(function () { var ok = d.querySelector('[data-r="1"]'); if (ok) ok.focus(); }, 30);
    });
  }
  /** promptDialog(сарлавҳа, {value, placeholder, ok}) → Promise<string|null> */
  function promptDialog(title, opt) {
    opt = opt || {};
    return new Promise(function (resolve) {
      var d = openDialog('<h4>' + esc(title) + '</h4>' + (opt.text ? '<p>' + esc(opt.text) + '</p>' : '') +
        '<input class="at-inp" type="text" maxlength="' + (opt.maxLength || 80) + '" placeholder="' + esc(opt.placeholder || '') + '" value="' + esc(opt.value || '') + '">' +
        '<div class="at-dlg-bt"><button type="button" data-r="0">Бекор</button><button type="button" class="ok" data-r="1">' + esc(opt.ok || 'Сабт') + '</button></div>');
      var inp = d.querySelector('input');
      function done(v) { document.removeEventListener('keydown', onKey); closeDialog(); resolve(v); }
      function submit() { var v = inp.value.trim(); if (!v) { inp.focus(); return; } done(v); }
      function onKey(e) { if (e.key === 'Escape') done(null); if (e.key === 'Enter') submit(); }
      document.addEventListener('keydown', onKey);
      d.querySelector('[data-r="0"]').onclick = function () { done(null); };
      d.querySelector('[data-r="1"]').onclick = submit;
      dlgBg.onclick = function (e) { if (e.target === dlgBg) done(null); };
      setTimeout(function () { inp.focus(); inp.select(); }, 40);
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Ёддоштҳо (танҳо дар ҳамин дастгоҳ)                                  */
  /* ------------------------------------------------------------------ */
  function readAll() {
    try { var o = JSON.parse(localStorage.getItem(NOTES_KEY) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; }
  }
  function writeAll(o) {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(o)); return true; } catch (e) { return false; }
  }
  /** Ҳамаи сабтҳои ҳамон китоб (калидҳои кӯҳнаи гуногун ба як калид муттаҳид мешаванд) */
  function normalizeStore() {
    var all = readAll(), changed = false, out = {};
    Object.keys(all).forEach(function (k) {
      var nk = bookKey(k) || k, arr = Array.isArray(all[k]) ? all[k] : [];
      if (nk !== k) changed = true;
      arr.forEach(function (n) {
        if (!n || typeof n.text !== 'string') { changed = true; return; }
        if (!n.ts) { n.ts = Date.now() - Math.floor(Math.random() * 1000); changed = true; }
        if (n.task && !TASKS[n.task]) { n.title = n.title || n.task; n.task = 'notes'; changed = true; }
        (out[nk] = out[nk] || []).push(n);
      });
    });
    if (changed) writeAll(out);
    return out;
  }
  var Notes = {
    key: bookKey,
    all: function () { return normalizeStore(); },
    list: function (book) {
      var k = bookKey(book), all = normalizeStore();
      return (all[k] || []).slice().sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    },
    count: function (book) { return Notes.list(book).length; },
    add: function (book, item) {
      var k = bookKey(book) || 'aliya:general', all = normalizeStore();
      var arr = all[k] || [];
      var n = {
        ts: Date.now(), page: item.page || null, pages: item.pages || (item.page ? String(item.page) : ''),
        task: TASKS[item.task] ? item.task : 'notes', title: String(item.title || '').slice(0, 120),
        book: String(item.book || '').slice(0, 200), text: String(item.text || '')
      };
      arr.push(n);
      if (arr.length > NOTES_MAX) arr = arr.slice(arr.length - NOTES_MAX);
      all[k] = arr;
      if (!writeAll(all)) throw new Error('Хотираи дастгоҳ пур аст. Якчанд ёддошти кӯҳнаро нест кунед.');
      return n;
    },
    remove: function (book, ts) {
      var k = bookKey(book), all = normalizeStore();
      all[k] = (all[k] || []).filter(function (n) { return n.ts !== ts; });
      if (!all[k].length) delete all[k];
      writeAll(all);
    }
  };

  /* ------------------------------------------------------------------ */
  /*  Шлюз                                                               */
  /* ------------------------------------------------------------------ */
  function abortError() { var e = new Error('Қатъ шуд.'); e.name = 'AbortError'; return e; }
  function sleep(ms, signal) {
    return new Promise(function (res, rej) {
      var t = setTimeout(res, ms);
      if (signal) signal.addEventListener('abort', function () { clearTimeout(t); rej(abortError()); }, { once: true });
    });
  }
  async function postJson(path, payload, timeoutMs, signal) {
    var ctrl = new AbortController();
    var onAbort = function () { ctrl.abort(); };
    if (signal) { if (signal.aborted) throw abortError(); signal.addEventListener('abort', onAbort, { once: true }); }
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 120000);
    try {
      var r = await fetch(GATEWAY + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload || {}), signal: ctrl.signal, cache: 'no-store'
      });
      var d = await r.json().catch(function () { return {}; });
      if (!r.ok || (d.error && !d.reply && !d.file_base64)) {
        var e = new Error(String(d.detail || d.error || ('HTTP ' + r.status)));
        e.status = r.status; e.code = String(d.error || '');
        throw e;
      }
      return d;
    } catch (err) {
      if (signal && signal.aborted) throw abortError();
      if (err && err.name === 'AbortError') { var te = new Error('Сервер дер ҷавоб дод.'); te.timeout = true; throw te; }
      if (err instanceof TypeError) { var ne = new Error('Бо сервери Алия пайваст нашуд. Интернетро санҷед.'); ne.network = true; throw ne; }
      throw err;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }
  /** Чат бо такрори худкор ҳангоми хатои муваққатӣ */
  async function chat(system, user, opt) {
    opt = opt || {};
    if (window.SmartMaktabAliyaBridge) {
      var okAccess = await window.SmartMaktabAliyaBridge.ensureAliyaBeforeOpen();
      if (!okAccess) throw new Error('Модули Алия AI харидорӣ нашудааст.');
    }
    var schoolCtx = String(window.__smAliyaSchoolContextText || '').trim();
    var sysPrompt = schoolCtx ? (String(system || '') + '\n\n' + schoolCtx.slice(0, 6000)) : system;
    // v159: матни китоб ҳамчун паёми алоҳидаи «мавод» фиристода мешавад, на дар дохили дархости корбар —
    // филтри 18+-и шлюз танҳо дархости корбарро месанҷад ва калимаҳои оддии китоб («худи», «понздаҳ»…) дигар рад намешаванд.
    var msgs = [{ role: 'system', content: sysPrompt }];
    if (opt.material) msgs.push({ role: 'user', content: opt.material }, { role: 'assistant', content: opt.materialAck || 'Матн қабул шуд.' });
    msgs.push({ role: 'user', content: user });
    if (opt.history) msgs = msgs.concat(opt.history);   // v161: идомаи ҷавоби нопурра
    var payload = {
      messages: msgs,
      // v171: 'high' дар шлюзи зиндагӣ + супоти амиқро дар ҳар супориш фаъол мекард, ки натиҷаи он
      // дар «Меҷӯям»-и бепоён мондани корбар буд. Акнун 'medium' — харитаи мушатхаб, хато надорад.
      reasoning_mode: opt.reasoning || 'medium', temperature: opt.temperature == null ? 0.4 : opt.temperature, max_tokens: opt.maxTokens || 2200
    };
    if (opt.targetLang) payload.target_language = opt.targetLang;
    var last;
    var chatStart = Date.now(), capMs = opt.timeoutMs || 75000;
    // v171: то ҳадди 3 такрор (то 7.5 дақиқа «Фикр мекунам») — ҳоло то 2, ва танҳо барои хатои шабакаи фаврӣ.
    for (var attempt = 0; attempt < 2; attempt++) {
      var attemptStart = Date.now();
      var leftMs = Math.max(5000, capMs - (attemptStart - chatStart));
      try {
        var d = await postJson('/v1/chat', payload, opt.timeoutMs ? Math.min(opt.timeoutMs, leftMs) : leftMs, opt.signal);
        var reply = String(d.reply || (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '').trim();
        if (d.blocked) { var be = new Error(reply || 'Дархост рад шуд.'); be.blocked = true; throw be; }
        if (reply) return reply;
        last = new Error('Сервер ҷавоби холӣ баргардонд.');
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        if (e && e.blocked) throw e;
        last = e;
        var elapsedAttempt = Date.now() - attemptStart;
        var isDeadline = /chat_deadline_exceeded/i.test(String(e.code || e.message || ''));
        var transient = !e.timeout && !isDeadline && elapsedAttempt < 12000 &&
          (e.network || (e.status >= 500) || /chat_providers_unavailable|no_chat_provider_configured|rate|429/i.test(String(e.code || e.message || '')));
        if (!transient || attempt === 1) break;
      }
      await sleep(800 * (attempt + 1), opt.signal);
    }
    throw last || new Error('Дархост иҷро нашуд.');
  }
  function friendlyError(err) {
    var m = String(err && err.message || err || '');
    if (/chat_providers_unavailable|no_chat_provider_configured/.test(m)) return 'Алия ҳоло банд аст. Як дақиқа баъд «Дубора»-ро пахш кунед.';
    if (/chat_deadline_exceeded/.test(m)) return 'Сервери Алия ба ҳадди вақти ҷавоб расид. Саволро кӯтоҳтар нависед ё дубора кӯшиш кунед.';
    if (/HTTP 4\d\d/.test(m)) return 'Дархост қабул нашуд (' + m + '). Дубора кӯшиш кунед.';
    // v177: интихоби файл ё аз ҳамон чаҳр иҷозат надошт — файл метавонад
    // бо роҳи одӣ (гузариш аз интихоби файл) ҳам сабт шавад.
    if (/user gesture|showSaveFilePicker|SecurityError|NotAllowedError/i.test(m)) {
      return 'Сохтори браузер интихоби файлиро иҷозат надод. Файл бо роҳи одӣ сабт шуд — агар нашуд, интихоби файлиро хулар кун.';
    }
    // v177: китобхонаҳо барои PDF (pdf-lib, fontkit, шрифтҳо) аз интернет
    // гирифта мешаван — аз шабака сар кардан мумкин аст.
    if (/Failed to fetch|NetworkError|Load failed|ERR_INTERNET/i.test(m)) {
      return 'Шрифтҳои PDF аз интернет гирифта нашуданд. Интернетро санҷед ва дубора кӯшиш кунед.';
    }
    return m || 'Хатои номаълум.';
  }

  /* ------------------------------------------------------------------ */
  /*  PDF ва хондани саҳифаҳо (матн → OCR → vision)                      */
  /* ------------------------------------------------------------------ */
  function scriptBase() {
    var s = document.querySelector('script[src*="aliya-tasks.js"]');
    return s ? s.src.replace(/aliya-tasks\.js.*$/, '') : '';
  }
  function loadScript(src, timeoutMs) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      var done = false;
      var t = setTimeout(function () {
        if (done) return;
        done = true;
        try { s.remove(); } catch (e) {}
        rej(new Error('Боркунии скрипт дер кашид: ' + src));
      }, timeoutMs || 20000);
      s.src = src; s.async = true;
      s.onload = function () { if (done) return; done = true; clearTimeout(t); res(); };
      s.onerror = function () { if (done) return; done = true; clearTimeout(t); try { s.remove(); } catch (e) {} rej(new Error('Скрипт бор нашуд: ' + src)); };
      document.head.appendChild(s);
    });
  }
  async function ensurePdfJs() {
    var libs = scriptBase() + '../assets/libs/';
    if (!window.pdfjsLib) await loadScript(libs + 'pdf.min.js');
    if (window.pdfjsLib && !window.pdfjsLib.GlobalWorkerOptions.workerSrc) window.pdfjsLib.GlobalWorkerOptions.workerSrc = libs + 'pdf.worker.min.js';
    return window.pdfjsLib;
  }
  function jsdelivrUrl(key) {
    try {
      var u = new URL(key);
      if (u.hostname !== 'raw.githubusercontent.com') return '';
      var p = u.pathname.split('/').filter(Boolean);
      if (p.length < 4) return '';
      return 'https://cdn.jsdelivr.net/gh/' + p[0] + '/' + p[1] + '@' + p[2] + '/' + p.slice(3).join('/');
    } catch (e) { return ''; }
  }
  /** Китобро бор мекунад: аввал аз кэши Reader ('kitobkhona-pdf-cache-v1'), баъд шабака */
  async function loadPdf(url, onProgress, opt) {
    opt = opt || {};
    var signal = opt.signal || null;
    if (signal && signal.aborted) throw abortError();
    var lib = await ensurePdfJs();
    if (signal && signal.aborted) throw abortError();
    var key = bookKey(url), buf = null;
    if ('caches' in window) {
      try {
        var cache = await caches.open('kitobkhona-pdf-cache-v1');
        var hit = await cache.match(key) || (url !== key ? await cache.match(url) : null);
        if (!hit) {
          // v159: Reader китобро бо адреси оинаи jsdelivr ё бо рамзгузории дигар сабт карда метавонад —
          // ҳамаи калидҳо бо шакли каноникӣ муқоиса мешаванд (пештар Алия китобро аз нав зеркашӣ мекард)
          var reqs = await cache.keys();
          for (var q = 0; q < reqs.length && !hit; q++) { if (bookKey(reqs[q].url) === key) hit = await cache.match(reqs[q]); }
        }
        if (hit) { buf = await hit.arrayBuffer(); if (onProgress) onProgress(1, 1); }
      } catch (e) {}
    }
    if (signal && signal.aborted) throw abortError();
    var fromNetwork = !buf;
    if (!buf) {
      var urls = [key, jsdelivrUrl(key), url].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
      var lastErr = null;
      for (var i = 0; i < urls.length && !buf; i++) {
        if (signal && signal.aborted) throw abortError();
        var fCtrl = new AbortController();
        var onExtAbort = function () { fCtrl.abort(); };
        if (signal) signal.addEventListener('abort', onExtAbort, { once: true });
        var stallTimer = setTimeout(function () { fCtrl.abort(); }, 25000);
        var refreshStall = function () {
          clearTimeout(stallTimer);
          stallTimer = setTimeout(function () { fCtrl.abort(); }, 25000);
        };
        try {
          var r = await fetch(urls[i], { cache: 'force-cache', signal: fCtrl.signal });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          var total = Number(r.headers.get('content-length') || 0);
          if (r.body && r.body.getReader && onProgress) {
            var reader = r.body.getReader(), chunks = [], loaded = 0;
            for (;;) {
              refreshStall();
              var c = await reader.read();
              if (c.done) break;
              chunks.push(c.value); loaded += c.value.byteLength; onProgress(loaded, total);
            }
            var all = new Uint8Array(loaded), off = 0;
            chunks.forEach(function (ch) { all.set(ch, off); off += ch.byteLength; });
            buf = all.buffer;
          } else {
            refreshStall();
            buf = await r.arrayBuffer();
          }
        } catch (e) {
          if (signal && signal.aborted) { clearTimeout(stallTimer); throw abortError(); }
          lastErr = (e && e.name === 'AbortError') ? new Error('Боркунии китоб дер кашид.') : e;
        } finally {
          clearTimeout(stallTimer);
          if (signal) signal.removeEventListener('abort', onExtAbort);
        }
      }
      if (!buf) throw lastErr || new Error('Китоб бор нашуд.');
    }
    if (fromNetwork && 'caches' in window) {
      // нусха ПЕШ аз pdf.js (pdf.js буферро ба worker мегузаронад ва он холӣ мешавад)
      var copy = buf.slice(0);
      var smCopy = buf.slice(0);
      caches.open('kitobkhona-pdf-cache-v1').then(function (c) {
        return c.put(key, new Response(copy, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(copy.byteLength), 'X-Kitob-Canonical': encodeURIComponent(key), 'X-Kitob-Cached-At': String(Date.now()) } }));
      }).catch(function () {});
      caches.open('smartmaktab-books-v1').then(function (sm) {
        return sm.put('https://offline-books.smartmaktab.local/' + encodeURIComponent(key) + '.pdf', new Response(smCopy, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(smCopy.byteLength) } }));
      }).catch(function () {});
    }
    var docTask = lib.getDocument({ data: buf });
    return await new Promise(function (resolve, reject) {
      var settled = false;
      function cleanup() {
        clearTimeout(docTimer);
        if (signal) signal.removeEventListener('abort', onDocAbort);
      }
      function onDocAbort() {
        if (settled) return;
        settled = true;
        cleanup();
        try { if (docTask && typeof docTask.destroy === 'function') docTask.destroy(); } catch (e) {}
        reject(abortError());
      }
      if (signal) {
        if (signal.aborted) { onDocAbort(); return; }
        signal.addEventListener('abort', onDocAbort, { once: true });
      }
      var docTimer = setTimeout(function () {
        if (settled) return;
        settled = true;
        cleanup();
        try { if (docTask && typeof docTask.destroy === 'function') docTask.destroy(); } catch (e) {}
        reject(new Error('Кушодани китоби PDF дер кашид.'));
      }, 25000);
      docTask.promise.then(function (pdf) {
        if (settled) { try { pdf.destroy && pdf.destroy(); } catch (e) {} return; }
        settled = true;
        cleanup();
        resolve(pdf);
      }, function (err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });
    });
  }

  function goodText(t) {
    if (!t || t.length < 40) return false;
    var dense = t.replace(/\s+/g, '');
    if (!dense.length) return false;
    var letters = (dense.match(/[A-Za-zА-Яа-яЁёӢӣӮӯҲҳҶҷҚқҒғ\u0600-\u06FF]/g) || []).length;
    return letters / dense.length >= 0.55;
  }
  function ocrCacheGet(k) {
    try { var o = JSON.parse(localStorage.getItem(OCR_CACHE_KEY) || '{}'); return o[k] ? o[k].t : ''; } catch (e) { return ''; }
  }
  function ocrCacheSet(k, t) {
    try {
      var o = JSON.parse(localStorage.getItem(OCR_CACHE_KEY) || '{}');
      o[k] = { t: String(t).slice(0, 5000), ts: Date.now() };
      var keys = Object.keys(o);
      if (keys.length > OCR_CACHE_MAX) {
        keys.sort(function (a, b) { return o[a].ts - o[b].ts; }).slice(0, keys.length - OCR_CACHE_MAX).forEach(function (x) { delete o[x]; });
      }
      localStorage.setItem(OCR_CACHE_KEY, JSON.stringify(o));
    } catch (e) {}
  }
  var ocrWorker = null, ocrLoading = null;
  function getOcr(signal) {
    if (signal && signal.aborted) return Promise.reject(abortError());
    if (ocrWorker) return Promise.resolve(ocrWorker);
    if (!ocrLoading) {
      ocrLoading = (async function () {
        if (!window.Tesseract) await loadScript(TESSERACT_SRC, 18000);
        var w = await Promise.race([
          window.Tesseract.createWorker('tgk+rus', 1),
          new Promise(function (_, rej) { setTimeout(function () { rej(new Error('OCR бор нашуд')); }, 25000); })
        ]);
        ocrWorker = w;
        return w;
      })().catch(function (e) { ocrLoading = null; throw e; });
    }
    if (!signal) return ocrLoading;
    return new Promise(function (resolve, reject) {
      var onAbort = function () { reject(abortError()); };
      signal.addEventListener('abort', onAbort, { once: true });
      ocrLoading.then(function (w) { signal.removeEventListener('abort', onAbort); resolve(w); },
        function (err) { signal.removeEventListener('abort', onAbort); reject(err); });
    });
  }

  function createPageReader(pdfDoc, opt) {
    opt = opt || {};
    var mem = {};
    var keyBase = bookKey(opt.bookUrl || '') || (opt.bookName || 'book');
    async function renderCanvas(n, scale, signal) {
      if (signal && signal.aborted) throw abortError();
      var p = await pdfDoc.getPage(n);
      var vp0 = p.getViewport({ scale: 1 });
      var s = Math.min(scale, 2200 / Math.max(vp0.width, 1));
      var vp = p.getViewport({ scale: s });
      var c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      var rTask = p.render({ canvasContext: ctx, viewport: vp });
      await new Promise(function (resolve, reject) {
        var settled = false;
        function cleanup() {
          clearTimeout(rt);
          if (signal) signal.removeEventListener('abort', onAbort);
        }
        function onAbort() {
          if (settled) return;
          settled = true; cleanup();
          try { if (rTask && typeof rTask.cancel === 'function') rTask.cancel(); } catch (e) {}
          reject(abortError());
        }
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        var rt = setTimeout(function () {
          if (settled) return;
          settled = true; cleanup();
          try { if (rTask && typeof rTask.cancel === 'function') rTask.cancel(); } catch (e) {}
          reject(new Error('Рендери саҳифа дер кашид'));
        }, 15000);
        rTask.promise.then(function () {
          if (settled) return;
          settled = true; cleanup(); resolve();
        }, function (err) {
          if (settled) return;
          settled = true; cleanup(); reject(err);
        });
      });
      return c;
    }
    async function vision(n, signal) {
      var c = await renderCanvas(n, 1.6, signal);
      var img = c.toDataURL('image/jpeg', 0.82).replace(/^data:image\/[^;]+;base64,/i, '');
      var d = await postJson('/v1/vision', {
        image_base64: img,
        prompt: 'Матни ҳамаи саҳифаро айнан ва пурра нусхабардорӣ кунед. Ҳеҷ шарҳ ё ҷавоб илова накунед.',
        system: 'Шумо OCR ҳастед: танҳо матни намоёни саҳифаро бо ҳамон забон ва алифбо баргардонед.'
      }, 60000, signal);
      return String(d.reply || d.analysis || '').trim();
    }
    async function pageText(n, signal) {
      if (mem[n]) return mem[n];
      var ck = keyBase + '#' + n;
      var p = await pdfDoc.getPage(n);
      var tc = await p.getTextContent();
      var t = tc.items.map(function (it) { return it.str + (it.hasEOL ? '\n' : ''); }).join(' ').replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim();
      if (goodText(t)) return (mem[n] = { text: t, method: 'text' });
      var cached = ocrCacheGet(ck);
      if (cached) return (mem[n] = { text: cached, method: 'cache' });
      if (signal && signal.aborted) throw abortError();
      // Скан → OCR дар браузер (бо тайм-аут, то дар телефони суст ё WASM муаллақ намонад)
      var ocrText = '', conf = 0;
      try {
        var w = await getOcr(signal);
        var canvas = await renderCanvas(n, 2, signal);
        var ocrTimer = null;
        var r = await Promise.race([
          w.recognize(canvas),
          new Promise(function (_, rej) {
            ocrTimer = setTimeout(function () { rej(new Error('OCR дер кашид')); }, 25000);
          })
        ]);
        clearTimeout(ocrTimer);
        ocrText = String(r.data.text || '').replace(/[ \t]+/g, ' ').trim();
        conf = Number(r.data.confidence) || 0;
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        if (/дер кашид/i.test(String(e && e.message || ''))) {
          try { if (ocrWorker && ocrWorker.terminate) ocrWorker.terminate(); } catch (te) {}
          ocrWorker = null; ocrLoading = null;
        }
        ocrText = ''; conf = 0;
      }
      if (signal && signal.aborted) throw abortError();
      if (goodText(ocrText) && conf >= 55) { ocrCacheSet(ck, ocrText); return (mem[n] = { text: ocrText, method: 'ocr' }); }
      // OCR суст → модели визуалӣ
      try {
        var v = await vision(n, signal);
        if (v && v.length >= 20) { ocrCacheSet(ck, v); return (mem[n] = { text: v, method: 'vision' }); }
      } catch (e) { if (e && e.name === 'AbortError') throw e; }
      var fallback = ocrText || t;
      return { text: fallback, method: fallback ? 'weak' : 'none' };
    }
    async function rangeText(f, t, o) {
      o = o || {};
      var parts = [], total = Math.min(t - f + 1, MAX_PAGES);
      for (var n = f, i = 0; n <= t && i < total; n++, i++) {
        if (o.signal && o.signal.aborted) throw abortError();
        if (o.deadlineAt && i > 0 && Date.now() >= o.deadlineAt) break;
        if (o.onPage) o.onPage(i + 1, total, n);
        var r = await pageText(n, o.signal);
        if (r.text) parts.push('[САҲИФАИ ' + n + ']\n' + r.text);
      }
      var text = parts.join('\n\n');
      if (text.length > MAX_CONTEXT) text = text.slice(0, MAX_CONTEXT);
      return text;
    }
    return { pageText: pageText, rangeText: rangeText, get total() { return pdfDoc.numPages; } };
  }

  /* ------------------------------------------------------------------ */
  /*  Дастурҳо барои модел                                                */
  /* ------------------------------------------------------------------ */
  var FORMAT_RULES =
    'ҚОИДАҲОИ ФОРМАТ (ҳатмӣ):\n' +
    '• Номи одамон, қаҳрамонҳо, муаллифон ва персонажҳоро ҳамеша дар қавсҳои дукаратаи мураббаъ нависед: [[Рустам]], [[Абулқосим Фирдавсӣ]].\n' +
    '• Истилоҳ ва калимаҳои калидиро **ғафс** нависед.\n' +
    '• Сарлавҳаҳо бо «## », рӯйхат бо «- », рақамгузорӣ бо «1. ».\n' +
    '• ҲЕҶ ҷумлаи иловагӣ нанавис: на муқаддима («Албатта», «Инак», «Дар зер…», «Ин матн аз китоб омода шуд»), на хотима («Агар хоҳед…», «Умедворам…»). Фавран натиҷаро нависед.\n' +
    '• Матн метавонад аз OCR бошад: хатогиҳои хурди ҳарфиро худатон ислоҳ кунед, вале чизе аз худ наофаред.\n' +
    '• Дар сатри ОХИРИН, алоҳида, қатъан чунин нависед: «@@МАВЗӮЪ: номи кӯтоҳи мавзӯи ҳамин саҳифаҳо (1–6 калима, бо забони ҷавоб, бе нохунак)». Ин сатр ба корбар нишон дода намешавад, танҳо барои номи файл аст.';

  function gradeText(g) { return g ? 'синфи ' + g : 'сатҳи мувофиқ ба мураккабии матн (синфро худатон аз рӯи матн муайян кунед)'; }

  // v159: ду қолаб — китоби тоҷикӣ → «Нақшаи дарси яксоата», китоби русӣ → «Поурочный план-конспект»
  var LESSON_TG =
    'Қолаби «НАҚШАИ ДАРСИ ЯКСОАТА» (ТОҶИКӢ). Ҳамин сарлавҳаҳо ва тартибро айнан нигоҳ доред:\n' +
    '## Нақшаи дарси яксоата\n**Фан:** … · **Синф:** … · **Вақт:** 45 дақиқа\n**Мавзӯи дарс:** …\n**Навъи дарс:** … (омӯзиши мавзӯи нав / омехта / мустаҳкамкунӣ)\n' +
    '## Мақсадҳои дарс\n- **Таълимӣ:** …\n- **Инкишофдиҳанда:** …\n- **Тарбиявӣ:** …\n' +
    '## Натиҷаҳои интизоршаванда\nДар охири дарс хонандагон:\n- медонанд: …\n- метавонанд: …\n' +
    '## Усул ва шаклҳои кор\n- …\n## Таҷҳизоти дарс\n- …\n' +
    '## Рафти дарс\n### I. Лаҳзаи ташкилӣ (2 дақ.)\n- …\n### II. Санҷиши вазифаи хонагӣ (5–7 дақ.)\n- Саволҳо: …\n' +
    '### III. Омодагӣ ба дарки мавзӯи нав — даъват (3–5 дақ.)\n- …\n### IV. Баёни мавзӯи нав (15–18 дақ.)\n- Нуктаҳои асосӣ аз матн: …\n' +
    '### V. Мустаҳкамкунии мавзӯъ (8–10 дақ.)\n- Саволу супоришҳо: …\n### VI. Хулосабарорӣ ва инъикос (3 дақ.)\n- …\n' +
    '### VII. Баҳогузорӣ (2 дақ.)\n- …\n### VIII. Вазифаи хонагӣ (1–2 дақ.)\n- …';
  var LESSON_RU =
    'Шаблон «ПОУРОЧНЫЙ ПЛАН-КОНСПЕКТ» (РУССКИЙ). Сохраните эти заголовки и порядок:\n' +
    '## Поурочный план-конспект\n**Предмет:** … · **Класс:** … · **Время:** 45 минут\n**Тема урока:** …\n**Тип урока:** … (изучение нового материала / комбинированный / закрепление)\n' +
    '## Цели урока\n- **Образовательная:** …\n- **Развивающая:** …\n- **Воспитательная:** …\n' +
    '## Планируемые результаты\nК концу урока учащиеся:\n- знают: …\n- умеют: …\n' +
    '## Методы и формы работы\n- …\n## Оборудование\n- …\n' +
    '## Ход урока\n### I. Организационный момент (2 мин)\n- …\n### II. Проверка домашнего задания (5–7 мин)\n- Вопросы: …\n' +
    '### III. Актуализация знаний и мотивация (3–5 мин)\n- …\n### IV. Изучение нового материала (15–18 мин)\n- Ключевые положения из текста: …\n' +
    '### V. Закрепление (8–10 мин)\n- Вопросы и задания: …\n### VI. Подведение итогов, рефлексия (3 мин)\n- …\n' +
    '### VII. Оценивание (2 мин)\n- …\n### VIII. Домашнее задание (1–2 мин)\n- …';

  /** o: {from,to,page,lang,material,fmt,count,grade,docLang} */
  function buildPrompt(task, o, bookName) {
    var f = o.from, t = o.to, rng = f === t ? 'саҳифаи ' + f : 'саҳифаҳои ' + f + '–' + t;
    var sameLang = 'Ҷавобро бо ҳамон забоне нависед, ки матни саҳифаҳо бо он навишта шудааст (забонро худатон муайян кунед).';
    var sys = 'Шумо Алия — ёвари таълимии «Китобхона» ҳастед. Китоб: «' + (bookName || 'Китоб') + '», ' + rng + '.\n' +
      'Танҳо бо такя ба матни саҳифаҳо (паёми «МАВОД / МАТЕРИАЛ»-и корбар) кор кунед; маълумоти берунӣ илова накунед.\n' + FORMAT_RULES;
    var u = '';
    switch (task) {
      case 'summary':
        u = 'Хулосаи мавзӯи ' + rng + '-ро тартиб диҳед. Сохтор: «## Мавзӯи асосӣ» (1–2 ҷумла), «## Фикрҳои калидӣ» (3–7 банд), «## Хулоса» (1–2 ҷумла). Сарлавҳаҳоро бо забони матн нависед. ' + sameLang;
        break;
      case 'words':
        u = 'Аз матни саҳифаи ' + f + ' 8–15 калима ва истилоҳи душворфаҳм, кӯҳна, китобӣ ё илмиро интихоб кунед. Ҳар сатр қатъан чунин бошад:\n- **калима** — маънои кӯтоҳу фаҳмо (агар лозим бошад, мисоли кӯтоҳ аз матн)\n' +
          'Танҳо ҳамин рӯйхат: бе сарлавҳа, бе ҷумлаи аввал ва охир. ' + sameLang;
        break;
      case 'translate':
        u = 'Матни ' + rng + '-ро пурра ва дақиқ ба забони ' + (LANG_PROMPT[o.lang] || o.lang || 'русский') + ' тарҷума кунед. Сархатҳо ва сохторро нигоҳ доред; номҳоро дар [[ ]] бо транслитератсия нависед. ' +
          'Танҳо тарҷума — бе шарҳ, бе сарлавҳаи иловагӣ, бе матни асл. Тамоми ҷавоб бо забони ' + (LANG_PROMPT[o.lang] || o.lang) + ' бошад.';
        break;
      case 'test':
        if (o.material === 'test') {
          u = 'Аз рӯи матни ' + rng + ' барои ' + gradeText(o.grade) + ' ' + o.count + ' саволи тестӣ тартиб диҳед. ' + sameLang + '\n' +
            'Формати қатъӣ (ҳар чиз дар сатри алоҳида, байни саволҳо як сатри холӣ):\nСавол 1. Матни савол\nА) …\nБ) …\nВ) …\n' +
            '(Агар матн русӣ бошад, «Вопрос 1.» ва «Ключ:» нависед; вариантҳо ҳамеша А) Б) В).)\n' +
            (o.fmt === 'key'
              ? 'Дар вариантҳо ҳеҷ аломат нагузоред. Баъд аз ҳамаи саволҳо як сатр нависед: «Калид: 1-Б, 2-А, 3-В, …».'
              : 'Дар охири ҳамон сатри варианти дуруст аломати ✔ гузоред (дар ҳар савол танҳо як ✔). Калиди алоҳида нанависед.') +
            ' Саволҳо гуногун бошанд ва ҷавобашон аниқ дар матн бошад.';
        } else if (o.material === 'essay') {
          u = 'Аз рӯи мазмуни ' + rng + ' барои ' + gradeText(o.grade) + ' иншои мукаммал нависед (300–450 калима): «## Сарлавҳа», муқаддима, қисми асосӣ (2–3 сархат бо далел аз матн), хулоса. ' + sameLang;
        } else if (o.material === 'eesse') {
          u = 'Аз рӯи мазмуни ' + rng + ' барои ' + gradeText(o.grade) + ' эссе нависед (250–400 калима): «## Сарлавҳа», фикри асосии муаллиф, мулоҳизаи шахсӣ бо далелҳо аз матн, хулоса. ' + sameLang;
        } else {
          u = 'Аз рӯи мазмуни ' + rng + ' барои ' + gradeText(o.grade) + ' иншои хурд нависед (120–180 калима, 1–2 сархат): «## Сарлавҳа» ва матн. ' + sameLang;
        }
        break;
      case 'lesson':
        u = o.docLang === 'ru'
          ? 'Составьте поурочный план-конспект на 45 минут по содержанию ' + (f === t ? 'страницы ' + f : 'страниц ' + f + '–' + t) + ' для ' + (o.grade ? o.grade + ' класса' : 'подходящего класса (определите по сложности текста)') +
            '. Заполните все разделы реальным содержанием этих страниц.\n' + LESSON_RU + '\nВесь ответ — только на русском языке.'
          : 'Аз рӯи мазмуни ' + rng + ' барои ' + gradeText(o.grade) + ' нақшаи дарси яксоата (45 дақиқа) тартиб диҳед. Ҳамаи қисмҳоро бо мазмуни воқеии ҳамин саҳифаҳо пур кунед.\n' +
            LESSON_TG + '\nТамоми ҷавоб танҳо бо забони тоҷикӣ (алифбои кириллӣ) бошад.';
        break;
      case 'notes':
        u = 'Аз ' + rng + ' ёддошти кӯтоҳ барои хотиррасонӣ тартиб диҳед: «## Фикрҳои асосӣ» (5–8 банд, ҳар банд як ҷумла); агар бошад «## Иқтибосҳо» (1–3 иқтибоси айнан аз матн, ҳар кадом бо «> »); «## Мафҳумҳо» (то 5 банд: «- **мафҳум** — шарҳ»). Сарлавҳаҳоро бо забони матн нависед. ' + sameLang;
        break;
    }
    return { system: sys, user: u };
  }
  function taskTitle(task, o) {
    var d = TASKS[task];
    if (task === 'lesson' && o.docLang) return o.docLang === 'ru' ? 'Поурочный план-конспект' : 'Нақшаи дарси яксоата';
    if (task === 'translate') return d.label + ' · ' + o.lang;
    if (task === 'test') {
      if (o.material === 'test') return 'Тест · ' + (o.fmt === 'key' ? 'бо калид' : 'бо ҷавоб');
      var m = MATERIALS.filter(function (x) { return x[0] === o.material; })[0];
      return m ? m[1] : d.label;
    }
    return d.label;
  }
  function maxTokens(task, o) {
    if (task === 'translate') return 4000;
    if (task === 'lesson') return 3500;
    if (task === 'test') return o.material === 'test' ? Math.min(4000, 400 + o.count * 140) : 2200;
    return 2200;
  }

  /* ------------------------------------------------------------------ */
  /*  Форма барои амал (варақа дар Reader, дар саҳифаи Алия — дар дохил) */
  /* ------------------------------------------------------------------ */
  function newState(cur) {
    return { from: cur || 1, to: cur || 1, page: cur || 1, lang: 'Русский', material: 'test', fmt: 'ans', count: 10 };
  }
  /** ctx: {curPage,totalPages,grade,gradeAuto,needBook} */
  function fieldsHTML(task, st, ctx) {
    var d = TASKS[task], h = '', total = ctx.totalPages || '';
    d.fields.forEach(function (f) {
      if (f === 'range') {
        h += '<div class="at-fld"><label>Саҳифаҳо</label><div class="at-row2">' +
          '<input class="at-inp" type="number" inputmode="numeric" data-f="from" min="1"' + (total ? ' max="' + total + '"' : '') + ' value="' + esc(st.from) + '" placeholder="Аз" aria-label="Аз саҳифа">' +
          '<input class="at-inp" type="number" inputmode="numeric" data-f="to" min="1"' + (total ? ' max="' + total + '"' : '') + ' value="' + esc(st.to) + '" placeholder="То" aria-label="То саҳифа"></div>' +
          '<div class="at-chips" style="margin-top:8px">' +
          [[0, 'Ҳамин саҳифа'], [2, '3 саҳифа'], [4, '5 саҳифа']].map(function (r) {
            return '<button type="button" class="at-chip' + (Number(st.to) - Number(st.from) === r[0] ? ' on' : '') + '" data-r="' + r[0] + '">' + r[1] + '</button>';
          }).join('') + '</div><div class="at-hint">Дар як бор то ' + MAX_PAGES + ' саҳифа' + (total ? ' · дар китоб ' + total + ' саҳифа' : '') + '. Китобҳои сканшуда ҳам хонда мешаванд.</div></div>';
      }
      if (f === 'page') {
        if (ctx.fixedPage) {
          h += '<div class="at-auto">' + atSvg('summary', 15) + ' <span>Саҳифаи ҷорӣ: <b>' + esc(ctx.curPage) + '</b> · забон худкор муайян мешавад</span></div>';
        } else {
          h += '<div class="at-fld"><label>Саҳифа</label><input class="at-inp" type="number" inputmode="numeric" data-f="page" min="1"' + (total ? ' max="' + total + '"' : '') + ' value="' + esc(st.page) + '"><div class="at-hint">Забон худкор муайян мешавад.</div></div>';
        }
      }
      if (f === 'lang') {
        h += '<div class="at-fld"><label>Забони тарҷума</label><div class="at-chips">' + LANGS.map(function (l) {
          return '<button type="button" class="at-chip' + (st.lang === l ? ' on' : '') + '" data-l="' + esc(l) + '">' + esc(l) + '</button>';
        }).join('') + '</div></div>';
      }
      if (f === 'material') {
        h += '<div class="at-fld"><label>Намуди кор</label><div class="at-seg" style="grid-template-columns:repeat(4,minmax(0,1fr))">' + MATERIALS.map(function (m) {
          return '<button type="button" data-m="' + m[0] + '" class="' + (st.material === m[0] ? 'on' : '') + '">' + m[1] + '</button>';
        }).join('') + '</div></div>';
        if (st.material === 'test') {
          h += '<div class="at-fld"><label>Шакли тест</label><div class="at-seg" style="grid-template-columns:1fr 1fr">' +
            '<button type="button" data-fmt="ans" class="' + (st.fmt === 'ans' ? 'on' : '') + '">' + atSvg('check', 14) + ' Бо ҷавоб</button>' +
            '<button type="button" data-fmt="key" class="' + (st.fmt === 'key' ? 'on' : '') + '">' + atSvg('key', 14) + ' Бо калид</button></div>' +
            '<div class="at-hint">' + (st.fmt === 'ans' ? 'Варианти дуруст (А, Б, В) ишора мешавад.' : 'Ҷавобҳо дар охир ҳамчун калид меоянд.') + '</div></div>';
          h += '<div class="at-fld"><label>Шумораи саволҳо</label><div class="at-stepper"><button type="button" data-s="-1" aria-label="Кам">−</button>' +
            '<input class="at-inp" data-f="count" type="number" inputmode="numeric" min="1" max="50" value="' + esc(st.count) + '" aria-label="Шумораи саволҳо">' +
            '<button type="button" data-s="1" aria-label="Зиёд">＋</button></div><div class="at-hint">Рақамро худатон нависед (1–50).</div></div>';
        }
      }
      if (f === 'auto') {
        var g = ctx.grade ? 'синфи ' + ctx.grade : 'аз рӯи матн';
        h += '<div class="at-auto">' + atSvg('settings', 15) + ' <span>' + (ctx.gradeAuto === false ? 'Синф: ' : 'Худкор: ') + '<b>' + esc(g) + '</b>' +
          (task === 'lesson' ? ' · забон ва қолаб (тоҷикӣ / русӣ) аз рӯи матн' : '') + '</span></div>';
      }
    });
    return h;
  }
  function bindFields(root, task, st, ctx, rerender) {
    root.querySelectorAll('[data-r]').forEach(function (b) {
      b.onclick = function () {
        var base = clampInt(st.from, 1, ctx.totalPages || 99999, ctx.curPage || 1);
        st.from = base; st.to = Math.min(ctx.totalPages || 99999, base + Number(b.getAttribute('data-r')));
        rerender();
      };
    });
    root.querySelectorAll('input[data-f]').forEach(function (inp) {
      inp.oninput = function () { st[inp.getAttribute('data-f')] = inp.value; };
    });
    root.querySelectorAll('[data-l]').forEach(function (b) { b.onclick = function () { st.lang = b.getAttribute('data-l'); rerender(); }; });
    root.querySelectorAll('[data-m]').forEach(function (b) { b.onclick = function () { st.material = b.getAttribute('data-m'); rerender(); }; });
    root.querySelectorAll('[data-fmt]').forEach(function (b) { b.onclick = function () { st.fmt = b.getAttribute('data-fmt'); rerender(); }; });
    root.querySelectorAll('[data-s]').forEach(function (b) {
      b.onclick = function () {
        var v = clampInt((parseInt(st.count, 10) || 10) + Number(b.getAttribute('data-s')), 1, 50, 10);
        st.count = v; var c = root.querySelector('input[data-f="count"]'); if (c) c.value = v;
      };
    });
  }
  /** → {error} ё {opts} */
  function validate(task, st, ctx) {
    var d = TASKS[task], total = ctx.totalPages || 0, o = { lang: st.lang, material: st.material, fmt: st.fmt, grade: ctx.grade || null };
    if (d.fields.indexOf('range') >= 0) {
      var f = parseInt(st.from, 10), t = parseInt(st.to, 10);
      if (!f || !t || f < 1 || t < 1) return { error: 'Рақами саҳифаҳоро нависед.' };
      if (t < f) { var x = f; f = t; t = x; st.from = f; st.to = t; }
      if (total && t > total) return { error: 'Китоб ҳамагӣ ' + total + ' саҳифа дорад.' };
      if (t - f + 1 > MAX_PAGES) return { error: 'Дар як бор то ' + MAX_PAGES + ' саҳифа интихоб кунед.' };
      o.from = f; o.to = t;
    }
    if (d.fields.indexOf('page') >= 0) {
      var p = ctx.fixedPage ? ctx.curPage : parseInt(st.page, 10);
      if (!p || p < 1) return { error: 'Рақами саҳифаро нависед.' };
      if (total && p > total) return { error: 'Китоб ҳамагӣ ' + total + ' саҳифа дорад.' };
      o.from = o.to = p;
    }
    if (task === 'test' && st.material === 'test') {
      var c = parseInt(st.count, 10);
      if (!(c >= 1 && c <= 50)) return { error: 'Шумораи саволҳоро нависед (1–50).' };
      o.count = c;
    }
    return { opts: o };
  }

  /* ------------------------------------------------------------------ */
  /*  Сабти файл (ҳамон нақшаи Reader: AndroidBridge.saveFile → <a download>) */
  /* ------------------------------------------------------------------ */
  function blobToBase64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      var settled = false;
      function ok() {
        if (settled) return;
        settled = true;
        res(String(r.result || '').split(',')[1] || '');
      }
      function fail(e) {
        if (settled) return;
        settled = true;
        rej(e || r.error || new Error('FileReader error'));
      }
      r.onload = ok;
      r.onloadend = function () { if (r.error) fail(r.error); else ok(); };
      r.onerror = function () { fail(r.error); };
      r.onabort = function () { fail(new Error('FileReader aborted')); };
      r.readAsDataURL(blob);
    });
  }
  /**
   * v180: Кӯшиши кушодани "Сохранить как" пеш аз корҳои вазнин.
   *
   * Проблема: showSaveFilePicker танҳо дар дастгирии корбар (user
   * gesture) кор мекунад. Агар пеш аз он ҳуҷҷати PDF тайёр кунем
   * (download-и aliya-pdf.js, сохтни саҳифаҳо), дастгирии корбар
   * байт мешавад ва браузер SecurityError медиҳад — на интихоби
   * папка, танҳо боршаврии одӣ ба «Загрузки».
   *
   * Ҳал: аввал мақсадро интихоб мекунем (дар дастгирии корбар), баъд
   * ҳуҷҷатро тайёр мекунем ва ба ҳамон мақсад навиштем.
   *
   * Натиҷа: null — интихоби файл мумкин нест (ин тиқоз нест, танҳо
   * огоҳиш). 'cancelled' — корбар қатъ карда (хато нест).
   */
  var _lastPickerTried = false;
  async function pickSaveTarget(fileName, mime) {
    _lastPickerTried = false;
    try {
      // Дар барномаи Android нативный диалог аст — он аслӣ кор мекунад,
      // бинобар ин интихоби файли браузерро кушодан лозим нест.
      if (hasNativeSaveBridge()) return null;
      _lastPickerTried = true;
      try {
        if (window.parent && window.parent !== window && typeof window.parent.__kkOpenAliyaPicker === 'function') {
          var hostTarget = await window.parent.__kkOpenAliyaPicker(fileName, mime);
          if (hostTarget) return hostTarget;
        }
      } catch (hostErr) {
        if (hostErr && (hostErr.abortedByUser || hostErr.name === 'AbortError')) return 'cancelled';
        console.warn('[Aliya] Host Save-As picker unavailable:', hostErr);
      }
      var bridge = window.AliyaBridge;
      if (!bridge || typeof bridge.openSavePicker !== 'function') return null;
      var target = await bridge.openSavePicker(fileName, mime);
      return target || null;
    } catch (e) {
      if (e && (e.abortedByUser || e.name === 'AbortError')) return 'cancelled';
      console.warn('[Aliya] Save-As picker unavailable:', e);
      return null;
    }
  }
  /** v180: Остонд, ки нативный мост дар яке аз оконоҳо ҳаст. */
  function hasNativeSaveBridge() {
    try {
      if (window.parent && window.parent !== window && typeof window.parent.__kkHasNativeSaveBridge === 'function') {
        if (window.parent.__kkHasNativeSaveBridge()) return true;
      }
    } catch (e) {}
    var wins = [];
    function push(w) { if (w && wins.indexOf(w) === -1) wins.push(w); }
    try { push(window.top); } catch (e) {}
    try { push(window.parent); } catch (e) {}
    push(window);
    for (var i = 0; i < wins.length; i++) {
      try {
        var w = wins[i];
        if (w && ((w.AndroidBridge && typeof w.AndroidBridge.saveFile === 'function') ||
                  (w.AndroidBridge && typeof w.AndroidBridge.saveBase64File === 'function') ||
                  (w.AndroidBridge && typeof w.AndroidBridge.saveSymbolFile === 'function') ||
                  (w.KitobkhonaNative && typeof w.KitobkhonaNative.postMessage === 'function'))) return true;
      } catch (e) {}
    }
    return false;
  }

  async function saveBlob(blob, fileName, mime, pickerTarget) {
    // v183: Вақте Алия дар дохили reader.html (iframe) кушода шудааст,
    // сабти файлро тавассути функсияи болоии худи reader.html иҷро мекунем —
    // ҳамон муҳит ва ҳамон схемае, ки «Скачать книгу» бо муваффақият истифода мебарад.
    try {
      if (window.parent && window.parent !== window && typeof window.parent.__kkSaveAliyaFile === 'function') {
        return await window.parent.__kkSaveAliyaFile(blob, fileName, mime, pickerTarget, {
          skipPicker: _lastPickerTried && pickerTarget === null
        });
      }
    } catch (hostSaveErr) {
      if (hostSaveErr && (hostSaveErr.abortedByUser || hostSaveErr.name === 'AbortError')) throw hostSaveErr;
      console.warn('[Aliya] Host save delegate failed, trying direct bridges:', hostSaveErr);
    }
    // v180/v183: тартиби муҳим — аввал нативный Android-мост (аслии non-fallback дар
    // болои окно — window.top/window.parent/window — баъд нусхаи эҳтиётии KitobkhonaNative).
    var wins = [];
    function pushWin(w) { if (w && wins.indexOf(w) === -1) wins.push(w); }
    try { pushWin(window.top); } catch (e) {}
    try { pushWin(window.parent); } catch (e) {}
    pushWin(window);
    var nativeThrew = false;
    var b64Cache = null;
    async function getB64() {
      if (b64Cache === null) b64Cache = await blobToBase64(blob);
      return b64Cache;
    }
    var pass, wi;
    for (pass = 0; pass < 2; pass++) {
      var wantFallback = pass === 1;
      for (wi = 0; wi < wins.length; wi++) {
        var nw = wins[wi];
        if (!nw) continue;
        try {
          var ab = nw.AndroidBridge;
          if (ab) {
            var isFb = ab.__kkNativeFallback === true;
            if (typeof ab.saveFile === 'function' && ((ab.saveFile.__kkNativeFallback === true || isFb) === wantFallback)) {
              ab.saveFile(await getB64(), fileName, mime);
              return { success: true, method: 'android_bridge', fileName: fileName };
            }
            if (typeof ab.saveBase64File === 'function' && ((ab.saveBase64File.__kkNativeFallback === true || isFb) === wantFallback)) {
              ab.saveBase64File(await getB64(), fileName, mime);
              return { success: true, method: 'android_base64', fileName: fileName };
            }
            if (typeof ab.saveSymbolFile === 'function' && ((ab.saveSymbolFile.__kkNativeFallback === true || isFb) === wantFallback)) {
              ab.saveSymbolFile(await getB64(), fileName, mime);
              return { success: true, method: 'android_bridge', fileName: fileName };
            }
          }
          if (wantFallback && nw.KitobkhonaNative && typeof nw.KitobkhonaNative.postMessage === 'function') {
            nw.KitobkhonaNative.postMessage(JSON.stringify({
              method: 'saveFile',
              args: [await getB64(), fileName, mime]
            }));
            return { success: true, method: 'native_post_message', fileName: fileName };
          }
        } catch (e) {
          nativeThrew = true;
          console.warn('[Aliya] Native save candidate failed:', e);
        }
      }
    }
    // v180: агар интихоби файл пеш (дар дастгирии корбар) кушода шуда буд —
    // ҳамон файлро ба ҳамон мақсад навишт. Ин роҳ аз нав будан дар
    // «куҷо сабт кардан» барои Алия дар Reader кор мекунад.
    if (pickerTarget && window.AliyaBridge && typeof window.AliyaBridge.writeToPicker === 'function') {
      return await window.AliyaBridge.writeToPicker(pickerTarget, blob);
    }
    // Мошини сабти файл. v177: аввал мошини СОБСТВЕННОГО чаҳр (ҳамон iframe),
    // чунки диалоги «Сохранить как» иҷозаи корбари ҳамон чаҳрро талаб мекунад.
    var bridgeOpts = { skipPicker: !nativeThrew && _lastPickerTried && pickerTarget === null };
    if (window.AliyaBridge && typeof window.AliyaBridge.saveFile === 'function') return window.AliyaBridge.saveFile(blob, fileName, mime, bridgeOpts);
    if (window.parent && window.parent !== window && window.parent.AliyaBridge && typeof window.parent.AliyaBridge.saveFile === 'function') return window.parent.AliyaBridge.saveFile(blob, fileName, mime, bridgeOpts);
    // Боршаврии одӣ — дар болои окно, то ки браузер пурсиши «куда сохранить»
    // -ро нишон диҳад (ҳамон тарзи боргирии китоб).
    var host = window;
    try { if (window.top && window.top !== window) host = window.top; } catch (e) { host = window; }
    var doc = (host && host.document && host.document.body) ? host.document : document;
    var urlHost = (host && host.URL && typeof host.URL.createObjectURL === 'function') ? host.URL : URL;
    var url = urlHost.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url; a.download = fileName; a.style.display = 'none';
    doc.body.appendChild(a); a.click();
    setTimeout(function () { try { doc.body.removeChild(a); } catch (e) {} try { urlHost.revokeObjectURL(url); } catch (e) {} }, 15000);
    return { success: true, method: 'browser_blob', silent: true, fileName: fileName };
  }
  function safeName(s) { return String(s || 'Алия').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, '_').slice(0, 60); }
  var DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  function b64ToBlob(b64, mime) {
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  var pdfModule = null;
  function ensureAliyaPdf() {
    if (window.AliyaPdf) return Promise.resolve(window.AliyaPdf);
    if (!pdfModule) pdfModule = loadScript(scriptBase() + 'aliya-pdf.js?v=184').then(function () {
      if (!window.AliyaPdf) throw new Error('aliya-pdf.js');
      return window.AliyaPdf;
    }).catch(function (e) { pdfModule = null; throw e; });
    return pdfModule;
  }
  /**
   * exportDoc(format, title, text, meta)
   * meta: { topic, docType, book, lang, pages, title, subtitle } — ё сатр (номи кӯҳна, барои мутобиқат)
   * v161: номи файл «Мавзӯъ Навъ Китоб», колонтитули «Алия · Китобхона» + Google Play дар ҳар саҳифа
   */
  async function exportDoc(format, title, text, meta) {
    if (!meta || typeof meta === 'string') meta = { docType: String(title || 'Ҷавоби Алия'), topic: typeof meta === 'string' ? meta : '' };
    meta.lang = meta.lang || (detectLang(plain(text)) === 'ru' ? 'ru' : 'tg');
    var fileName = docFileName(meta, format === 'pdf' ? 'pdf' : 'docx');
    var docTitleMain = meta.title || title;
    // v180: Аввал мақсади сабтро интихоб мекунем — дар дастгирии корбар.
    // Баъд ҳуҷҷатро тайёр мекунем. Агар тайр карда шуд, файли сабт
    // накарда истодааст (корбар танҳо «Сабти файл бекор шуд» мебинад).
    var mime = format === 'pdf' ? 'application/pdf' : DOCX_MIME;
    var pickerTarget = await pickSaveTarget(fileName, mime);
    if (pickerTarget === 'cancelled') {
      var cancelErr = new Error('Сабти файл бекор шуд.');
      cancelErr.abortedByUser = true;
      cancelErr.name = 'AbortError';
      throw cancelErr;
    }
    var blob;
    if (format === 'docx') {
      if (!window.AliyaTemplates) throw new Error('Қолаби Word бор нашуд.');
      blob = window.AliyaTemplates.generateMarkdownDocx({
        title: docTitleMain, subtitle: meta.subtitle, markdown: text,
        lang: meta.lang, docType: meta.docType, book: meta.book, fileTitle: fileName.replace(/\.docx$/, '')
      });
    } else {
      var arabic = /[\u0600-\u06FF]/.test(text);
      var P = await ensureAliyaPdf();
      if (!arabic) {
        blob = await P.build({
          title: docTitleMain, subtitle: meta.subtitle, markdown: text,
          lang: meta.lang, docType: meta.docType, book: meta.book, fileTitle: fileName.replace(/\.pdf$/, '')
        });
      } else {
        // матни форсӣ (арабиасос): саҳифаҳоро сервер месозад, колонтитулҳо дар дастгоҳ илова мешаванд
        var d = await postJson('/v1/document/generate', {
          title: String(docTitleMain).slice(0, 180), content_markdown: pdfMarkdown(text), target_format: 'pdf'
        }, 90000);
        if (!d.file_base64) throw new Error('Ҳуҷҷат аз сервер қабул нашуд.');
        var raw = b64ToBlob(d.file_base64, 'application/pdf');
        try { blob = await P.stamp(await raw.arrayBuffer(), meta); } catch (e) { blob = raw; }
      }
    }
    var res = await saveBlob(blob, fileName, mime, pickerTarget);
    // v178: бо якчанд маълумот ҳам — тост бояд аниқ гӯяд, ки файл дар куҷо
    // сабт шуд: дар интихоби файл, дар натиҷаи барнома ё дар «Загрузки».
    if (res && typeof res === 'object') {
      res.fileName = fileName;
      res.format = format;
      return res;
    }
    return fileName;
  }
  /**
   * savedWhere(res, kind) — v178
   * Текст тост: номи файл ва куҷо он сабт шуд. Корбар бояд аниқ бинад,
   * ки файл дар интихоби файласт, дар барнома ё дар «Загрузки».
   */
  function savedWhere(res, kind) {
    var label = kind || 'Файл';
    if (!res || typeof res !== 'object') return String(res || label);
    var fn = res.fileName || '';
    var where = '';
    // v180: Тост бояд аниқ гӯяд, ки файл дар куҷо ҳаст. «Интихоби папкаро
    // гиред» гӯёнида буд, ки корбар бояд амал кунад — агар интихоби
    // файл аллакай кушода шуда бошад, ин забон корбарро гум мекунад.
    if (res.method === 'file_picker') where = ' — дар ҷои худро интихоб карда шуд';
    // Нативный мост Android аз ҷой бозгашт намедиҳад — бинобар ин рост
    // намегувем, ки «сабт шуд», балки «барои захира кардан омода» (ҳамон
    // калиби ки китоб истифода мебарад).
    else if (res.method === 'android_bridge' || res.method === 'android_base64' || res.method === 'native_post_message') where = ' — барои захира кардан омода';
    else if (res.method === 'browser_blob') where = ' — дар папкаи «Загрузки» сабт шуд';
    return (fn || label) + where;
  }
  function copyText(text) {
    var t = plain(text);
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
      ta.remove();
      return ok ? Promise.resolve() : Promise.reject(new Error('copy'));
    }
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).catch(fallback);
    return fallback();
  }

  /* ------------------------------------------------------------------ */
  /*  Иҷрои амал: статус → чоп → асбобҳо                                  */
  /* ------------------------------------------------------------------ */
  /**
   * run({box, task, opts, bookName, bookUrl, getText(o, ui) → Promise<string>, scroller, onBusy, onSaved, extraContext})
   * Бармегардонад {abort()}
   */
  function run(cfg) {
    injectStyles();
    var task = cfg.task, d = TASKS[task], o = cfg.opts, box = cfg.box, theme = themeName();
    var ctrl = new AbortController(), timers = [], finished = false;
    // v171: нуқтаи ибтидои банд вақти умумии ин панел.
    var startedAt = Date.now();
    var title = taskTitle(task, o), meta = 'саҳ. ' + rangeLabel(o.from, o.to);
    var steps = d.steps.slice(), readN = d.read || 1, fin = d.fin;
    if (task === 'test' && o.material !== 'test') { steps = ['Мехонам', 'Менависам']; readN = 1; fin = 'Омода шуд'; }
    // v172: cfg.append === true → ҷавоби нав ба зери ҷавобҳои қаблӣ илова мешавад
    // (ҳар як ҷавоб худи худ тугмаҳои «Word»/«PDF»-ро дорад), на ин ки ҳамаи
    // ҷавобҳои қаблӣро аз нав навишад. Дар Алияи асоси як хулоса аст.
    var reuseTarget = cfg.append && cfg._appendTarget && cfg._appendTarget.parentNode === box ? cfg._appendTarget : null;
    if (cfg.append) {
      var emptyState = box.querySelector('.at-empty-wrap');
      if (emptyState && emptyState.parentNode) emptyState.parentNode.removeChild(emptyState);
      var holder = reuseTarget || document.createElement('div');
      if (!reuseTarget) {
        holder.className = 'at-ans-wrap';
        box.appendChild(holder);
      }
      holder.innerHTML = '<div class="at-ans"><div class="at-head"><b>' + d.ic + ' ' + esc(title) + '</b><small>' + esc(meta) + '</small></div>' +
        '<div class="at-think"></div><div class="at-body"></div></div>';
      // v172: «Аз нав оғоз» бояд ҳамон ҷавобро боз ҷойгир кунад, на ин ки
      // як ҷавоби дуб хосил кунад.
      cfg._appendTarget = holder;
    } else {
      box.innerHTML = '<div class="at-ans"><div class="at-head"><b>' + d.ic + ' ' + esc(title) + '</b><small>' + esc(meta) + '</small></div>' +
        '<div class="at-think"></div><div class="at-body"></div></div>';
    }
    var card = cfg.append ? holder.firstElementChild : box.firstChild;
    var think = card.querySelector('.at-think'), body = card.querySelector('.at-body'), small = card.querySelector('.at-head small');
    var step = -1, budgetExpired = false, elapsedInterval = null, hardDeadlineTimer = null, rejectBudget = null;
    function elapsedText() { return Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) + ' с'; }
    function showStep(i) {
      if (i === step || !think.isConnected) return;
      step = i;
      think.innerHTML = emblem(true, theme) + '<span class="at-think-txt swap">' + esc(steps[i]) + '</span><span class="at-dots"><i></i><i></i><i></i></span>' +
        '<span class="at-think-secs">' + elapsedText() + '</span>' +
        '<button type="button" class="at-stop" title="Қатъ кардан" aria-label="Қатъ кардан">■ Бас</button>';
      think.querySelector('.at-stop').onclick = function () { stop(true); };
    }
    // v159: «■ Бас» — қатъи амал; ҳангоми баромадан аз саҳифа худкор қатъ мешавад
    var handle;
    function stop(showUi) {
      if (finished || ctrl.signal.aborted) return;
      ctrl.abort(); clearTimers();
      ACTIVE_RUNS.delete(handle);
      if (cfg.onBusy) cfg.onBusy(false);
      if (showUi && card.isConnected) {
        if (think.isConnected) think.remove();
        body.innerHTML = '<div class="at-errbox at-stopped"><span>⏹ Қатъ карда шуд.</span><button type="button">↻ Аз нав оғоз</button></div>';
        body.querySelector('button').onclick = function () { run(cfg); };
      }
    }
    function later(fn, ms) { var t = setTimeout(fn, ms); timers.push(t); return t; }
    function clearTimers() {
      timers.forEach(clearTimeout); timers = [];
      if (elapsedInterval) { clearInterval(elapsedInterval); elapsedInterval = null; }
      if (hardDeadlineTimer) { clearTimeout(hardDeadlineTimer); hardDeadlineTimer = null; }
    }
    // v184: Ҳамаи панели «Фикр мекунам» нишондиҳандаи зиндаи сонияҳо ва ҳифзи ҳатмии TASK_BUDGET_MS дорад
    var budgetPromise = new Promise(function (_, rej) { rejectBudget = rej; });
    hardDeadlineTimer = setTimeout(function () {
      if (finished || ctrl.signal.aborted) return;
      budgetExpired = true;
      ctrl.abort();
      if (rejectBudget) rejectBudget(new Error('Вақти интизорӣ ба анҷом расид. Савол ё саҳифаҳои камтарро санҷед.'));
    }, TASK_BUDGET_MS);
    elapsedInterval = setInterval(function () {
      if (finished || ctrl.signal.aborted || !think.isConnected) { clearInterval(elapsedInterval); elapsedInterval = null; return; }
      var secEl = think.querySelector('.at-think-secs');
      if (secEl) secEl.textContent = elapsedText();
      if (Date.now() - startedAt >= 25000 && small && small.textContent.indexOf('интизор') === -1) {
        small.textContent = meta + ' · сервер банд аст, интизор шавед ё ■ Бас';
      }
    }, 1000);
    // Марҳилаи хондан: steps[0..readN-1]
    showStep(0);
    (function rotateRead(i) { if (i < readN - 1) later(function () { if (step < readN) { showStep(i + 1); rotateRead(i + 1); } }, 1800); })(0);
    function genPhase() {
      timers.forEach(clearTimeout); timers = [];
      if (readN < steps.length) showStep(readN);
      (function rotate(i) { if (i < steps.length - 1) later(function () { showStep(i + 1); rotate(i + 1); }, 2600); })(readN);
    }
    if (cfg.onBusy) cfg.onBusy(true);
    scrollIntoView();

    (async function () {
      var output = '';
      try {
        var text = await Promise.race([
          cfg.getText(o, {
            signal: ctrl.signal,
            deadlineAt: startedAt + Math.min(TASK_BUDGET_MS - 30000, 90000),
            onPage: function (i, n) { if (n > 1) small.textContent = meta + ' · ' + i + '/' + n; }
          }),
          budgetPromise
        ]);
        small.textContent = meta;
        if (!text || text.replace(/\[САҲИФАИ \d+\]/g, '').trim().length < 15) throw new Error('Матни ин саҳифаҳо хонда нашуд. Саҳифаи дигарро интихоб кунед ё баъдтар кӯшиш кунед.');
        var bookLang = detectLang(text, (cfg.bookName || '') + ' ' + safeDecode(cfg.bookUrl || ''));
        if (task === 'lesson') {
          o.docLang = bookLang === 'ru' ? 'ru' : 'tg';
          title = taskTitle(task, o);
          var hb = card.querySelector('.at-head b'); if (hb) hb.innerHTML = d.ic + ' ' + esc(title);
        }
        genPhase();
        var pr = buildPrompt(task, o, cfg.bookName);
        var user = pr.user + (cfg.extraContext ? '\n\n' + cfg.extraContext : '');
        var material = (bookLang === 'ru' ? 'МАТЕРИАЛ — текст страниц книги «' : 'МАВОД — матни саҳифаҳои китоби «') + (cfg.bookName || 'Китоб') + '» (' + rangeLabel(o.from, o.to) + '):\n\n' + text;
        var target = task === 'translate' ? ({ 'Русский': 'ru', 'English': 'en', 'Тоҷикӣ': 'tg', 'فارسی': 'fa' })[o.lang] || ''
          : (task === 'lesson' ? o.docLang : (bookLang === 'tg' || bookLang === 'ru' ? bookLang : ''));
        // 'medium': дар шлюз 'high' ҷустуҷӯи интернетро фаъол мекард — барои кор бо матни китоб лозим нест
        // v171: Умуман як банд вақти барои ҳамаи панелҳо: бе он як панели «рендер» метавонист
        // 3 × тайм-аут (12 дақиқа) дар ҳолати «Фикр мекунам» саркашӣ карда, ки аз ҳадди катон аст.
        var budgetLeft = function () { return TASK_BUDGET_MS - (Date.now() - startedAt); };
        if (budgetLeft() <= 4000) throw new Error('Вақти амал ба охир расид. Саҳифаҳои камтар интихоб кунед ё дубора кӯшиш кунед.');
        output = await chat(pr.system, user, { signal: ctrl.signal, material: material, materialAck: bookLang === 'ru' ? 'Текст получен.' : 'Матн қабул шуд.', targetLang: target,
          maxTokens: maxTokens(task, o), temperature: task === 'translate' ? 0.2 : 0.45, reasoning: 'medium',
          timeoutMs: Math.max(5000, Math.min(75000, budgetLeft())) });
        // v161: шлюз дарозии ҷавобро маҳдуд мекунад (2400–3072 токен) — нақшаи дарси пурра метавонад дар нима қатъ шавад.
        // Агар ҷавоб нопурра бошад, Алия худкор «идома»-ро мепурсад (то 2 бор) ва қисмҳоро пайваст мекунад.
        for (var cont = 0; cont < 2 && looksTruncated(task, output); cont++) {
          if (budgetLeft() <= 0) break;          // вақти умумӣ тамом — қисми гирифташуда нигоҳ дошта мешавад
          if (budgetLeft() < 8000) break;
          var more = '';
          try { more = await chat(pr.system, user, { signal: ctrl.signal, material: material, materialAck: bookLang === 'ru' ? 'Текст получен.' : 'Матн қабул шуд.', targetLang: target,
            maxTokens: maxTokens(task, o), temperature: 0.3, reasoning: 'medium',
            timeoutMs: Math.max(5000, Math.min(60000, budgetLeft())),
            history: [{ role: 'assistant', content: output }, { role: 'user', content: bookLang === 'ru' && task !== 'translate'
              ? 'Ответ оборвался. Продолжите ровно с того места, где остановились, без повторов и без вступления; сохраните тот же формат. В конце — строка «@@МАВЗЪ: …».'
              : 'Ҷавоб нопурра монд. Аз ҳамон ҷое, ки қатъ шуд, бе такрор ва бе муқаддима идома диҳед; ҳамон форматро нигоҳ доред. Дар охир сатри «@@МАВЗЪ: …»-ро нависед.' }] }) } catch (ce) { if ((ce && ce.name === 'AbortError') || (ctrl.signal.aborted && !budgetExpired)) throw ce; break; }   // қисми гирифташуда нигоҳ дошта мешавад
          more = String(more || '').replace(/^```(?:markdown|md)?\s*/i, '').replace(/```\s*$/, '');
          if (!more.trim()) break;
          output = joinContinuation(output, more);
        }
        var tp = extractTopicMarker(output);
        output = cleanOutput(tp.text);
        o.topic = tp.topic || guessTopic(task, output);
        o.docLang = o.docLang || (task === 'translate' ? (target || 'tg') : (bookLang === 'ru' ? 'ru' : 'tg'));
      } catch (err) {
        clearTimeout(hardDeadlineTimer);
        clearTimers();
        if (cfg.onBusy) cfg.onBusy(false);
        if (!budgetExpired && ((err && err.name === 'AbortError') || ctrl.signal.aborted)) return;
        ACTIVE_RUNS.delete(handle);
        if (think.isConnected) think.remove();
        var showErr = budgetExpired ? new Error('Вақти интизорӣ ба анҷом расид. Савол ё саҳифаҳои камтарро санҷед.') : err;
        body.innerHTML = '<div class="at-errbox"><span>' + atSvg('alertTriangle', 15) + ' ' + esc(friendlyError(showErr)) + '</span><button type="button">↻ Дубора</button></div>';
        body.querySelector('button').onclick = function () { run(cfg); };
        return;
      }
      clearTimeout(hardDeadlineTimer);
      clearTimers();
      if (ctrl.signal.aborted) return;
      ACTIVE_RUNS.delete(handle);
      if (fin) {
        think.outerHTML = '<div class="at-done">✓ ' + esc(fin) + '</div>';
        later(type, 650);
      } else { think.remove(); type(); }
      function type() {
        var done = card.querySelector('.at-done'); if (done) done.remove();
        typewriter(body, output, cfg.scroller, ctrl.signal, function () {
          finished = true;
          if (cfg.onBusy) cfg.onBusy(false);
          addTools(card, output, title, o, cfg);
        });
      }
    })();

    function scrollIntoView() {
      var sc = cfg.scroller;
      if (!sc) return;
      setTimeout(function () {
        var top = box.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 8;
        if (top > sc.scrollTop + sc.clientHeight * 0.55 || top < sc.scrollTop) sc.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }, 60);
    }
    handle = {
      abort: function (showUi) { if (finished) return; if (!ctrl.signal.aborted) stop(showUi !== false); else { ctrl.abort(); clearTimers(); } },
      get finished() { return finished; }
    };
    ACTIVE_RUNS.add(handle);
    return handle;
  }
  var ACTIVE_RUNS = new Set();
  /** Ҳамаи амалҳои ҷориро қатъ мекунад (баромадан аз саҳифа, иваз кардани ҷадвал) */
  function abortAll() { Array.from(ACTIVE_RUNS).forEach(function (h) { try { h.abort(false); } catch (e) {} }); ACTIVE_RUNS.clear(); }
  window.addEventListener('pagehide', abortAll);
  /** Ҷумлаҳои «пур кардан»-ро аз аввал/охир тоза мекунад */
  function cleanOutput(s) {
    s = String(s || '').replace(/\r/g, '').trim();
    s = s.replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, '$1').trim();
    var lines = s.split('\n');
    var filler = /^(албатта|инак|хуб|бале|мана|дар зер|дар поён|конечно|вот|ниже|sure|here is|here are)\b[^\n]{0,120}[:.!]?\s*$/i;
    var fillerBook = /(аз (рӯи )?(матни )?китоб омода шуд|prepared from the book|подготовлено на основе)/i;
    while (lines.length && (filler.test(lines[0].trim()) || fillerBook.test(lines[0]))) lines.shift();
    var tail = /^(агар (боз )?(хоҳед|савол)|умедворам|если (хотите|нужно)|надеюсь|hope this|let me know|омодаам кӯмак)/i;
    while (lines.length && (tail.test(lines[lines.length - 1].trim()) || fillerBook.test(lines[lines.length - 1]) || !lines[lines.length - 1].trim())) lines.pop();
    return lines.join('\n').trim();
  }
  function typewriter(el, text, scroller, signal, done) {
    var n = 0, total = text.length, stepN = Math.max(2, Math.ceil(total / 320)), stopped = false;
    function follow() {
      if (!scroller) return;
      var gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if (gap < 140) scroller.scrollTop = scroller.scrollHeight;
    }
    function finish() {
      if (stopped) return;
      stopped = true; clearInterval(iv);
      el.innerHTML = md(text);
      el.removeEventListener('click', skip);
      done();
    }
    function skip() { if (!stopped) finish(); }
    el.addEventListener('click', skip);
    var iv = setInterval(function () {
      if (signal && signal.aborted) { stopped = true; clearInterval(iv); return; }
      n = Math.min(total, n + stepN);
      if (n >= total) { finish(); follow(); return; }
      el.innerHTML = md(text.slice(0, n));
      var last = el.lastElementChild;
      while (last && last.lastElementChild && /^(UL|OL|DIV|TABLE|TBODY|TR)$/.test(last.tagName)) last = last.lastElementChild;
      var caret = document.createElement('span'); caret.className = 'at-caret';
      (last || el).appendChild(caret);
      follow();
    }, 24);
  }
  /* v161: муайян кардани ҷавоби нопурра ---------------------------------- */
  function looksTruncated(task, out) {
    var s = String(out || '').replace(/\s+$/, '');
    if (!s) return false;
    if (/@@?\s*(?:МАВЗӮЪ|МАВЗУЪ|ТЕМА|TOPIC)\s*[:：]/i.test(s)) return false;     // сатри охирин ҳаст — ҷавоб пурра
    var lastLine = s.split('\n').pop().trim();
    var openQ = (s.match(/«/g) || []).length > (s.match(/»/g) || []).length;
    var endsOk = /[.!?…»)\]:;✔✓*"]$/.test(lastLine) || /^\s*(Калид|Ключ|Answer key)\s*:/i.test(lastLine);
    // қисми охирини қолаб: «### VIII. Вазифаи хонагӣ» / «Домашнее задание» (на «Санҷиши вазифаи хонагӣ»)
    if (task === 'lesson') return !/(?:^|\n)[#*\s-]*(?:[IVXЛ]+\.\s*)?\**\s*(?:Вазифаи хонагӣ|Вазифаи хонагi|Домашнее задание)/i.test(s) || (!endsOk && s.length > 1500);
    if (task === 'words' || task === 'notes') return false;
    return s.length > 1500 && (!endsOk || openQ);
  }
  function joinContinuation(a, b) {
    var lastLine = a.replace(/\s+$/, '').split('\n').pop();
    // агар модел сатри охиринро такрор карда бошад — такрорро мепартоем
    var bt = b.replace(/^\s+/, '');
    if (lastLine.trim().length > 12 && bt.indexOf(lastLine.trim()) === 0) bt = bt.slice(lastLine.trim().length);
    var midSentence = !/[.!?…»:;]\s*$/.test(a) && /^[a-zа-яёӣӯҳҷқғ,;:»)]/.test(bt);
    return a.replace(/\s+$/, '') + (midSentence ? (/^[,;:»)]/.test(bt) ? '' : ' ') : '\n') + bt;
  }

  /* v161: мавзӯъ барои номи файл ------------------------------------------ */
  var TOPIC_RE = /^[ \t>*_#-]*@@?\s*(?:МАВЗӮЪ|МАВЗУЪ|МАВЗӮ|ТЕМА|TOPIC|موضوع)\s*[:：]\s*(.*)$/gim;
  function cleanTopic(t) {
    return String(t || '').replace(/\*\*|\[\[|\]\]|[«»"“”„`]/g, '').replace(/^\s*[-–—:]+|[\s.,;:!?…]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 70);
  }
  function extractTopicMarker(s) {
    var topic = '';
    s = String(s || '').replace(TOPIC_RE, function (_, t) { if (!topic) topic = cleanTopic(t); return ''; });
    return { text: s.replace(/\n{3,}/g, '\n\n'), topic: topic };
  }
  var GENERIC_HEAD = /^(мавзӯи асосӣ|фикрҳои (асосӣ|калидӣ)|хулоса|иқтибосҳо|мафҳумҳо|калимаҳо|нақшаи дарс|нақшаи дарси яксоата|поурочный план-конспект|сарлавҳа|тест|санҷиш|основная тема|ключевые мысли|вывод|цитаты|понятия|summary|key points|conclusion)$/i;
  function guessTopic(task, text) {
    var m = String(text || '').match(/\*\*\s*(?:Мавзӯи дарс|Мавзӯъ|Тема урока|Тема)\s*:?\s*\*\*\s*:?\s*([^\n]+)/i) ||
            String(text || '').match(/^\s*(?:Мавзӯи дарс|Мавзӯъ|Тема урока|Тема)\s*:\s*([^\n]+)/im);
    if (m && cleanTopic(m[1]).length > 1) return cleanTopic(m[1]);
    var hs = String(text || '').match(/^\s*#{1,3}\s+(.+)$/gm) || [];
    for (var i = 0; i < hs.length; i++) { var h = cleanTopic(hs[i].replace(/^\s*#+\s+/, '')); if (h && !GENERIC_HEAD.test(h)) return h; }
    return '';
  }
  /** «Забони тоҷикӣ - 5 (2017)» → «Забони тоҷикӣ синфи 5» (ё «Русский язык 10 класс») */
  function prettyBookName(name, url, lang) {
    var n = String(name || '').replace(/\.pdf$/i, '').replace(/_/g, ' ').replace(/\s*\((?:19|20)\d{2}\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    var g = null, m = n.match(/^(.*?)\s*[-–—]\s*(\d{1,2})\s*$/);
    if (m && +m[2] >= 1 && +m[2] <= 11) { n = m[1].trim(); g = +m[2]; }
    else if (/kitobhoi[ _%20]*darsi|китобҳои дарсӣ/i.test(safeDecode(url || '')) && !/синф|класс/i.test(n)) g = detectGrade(url);
    if (g) n += lang === 'ru' ? ' ' + g + ' класс' : (lang === 'en' ? ' grade ' + g : ' синфи ' + g);
    return n || 'Китоб';
  }
  function fileSafe(s) {
    return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/[·•]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '');
  }
  /** Номи файл: «Мавзӯъ Навъи ҳуҷҷат Китоб», масалан «Исм Нақшаи дарси яксоата Забони тоҷикӣ синфи 5» */
  function docFileName(meta, ext) {
    var topic = fileSafe(meta.topic), type = fileSafe(meta.docType), book = fileSafe(meta.book);
    if (topic && type && topic.toLowerCase() === type.toLowerCase()) topic = '';
    if (!topic && meta.pages) topic = (meta.lang === 'ru' ? 'стр. ' : 'саҳ. ') + meta.pages;
    var name = [topic, type, book].filter(Boolean).join(' ').replace(/^[. ]+|[. ]+$/g, '');
    if (name.length > 110) name = name.slice(0, 110).replace(/\s+\S*$/, '').replace(/[. ]+$/, '');
    return (name || 'Алия') + '.' + ext;
  }

  function addTools(card, text, title, o, cfg) {
    var bar = document.createElement('div');
    var canSave = cfg.saveNotes !== false;
    bar.className = 'at-tools' + (canSave ? '' : ' no-save');
    bar.innerHTML = '<button type="button" class="at-tool" data-a="copy">' + atSvg('copy', 14) + ' Нусха</button>' +
      '<button type="button" class="at-tool" data-a="docx">' + atSvg('summary', 14) + ' Word</button>' +
      '<button type="button" class="at-tool" data-a="pdf">' + atSvg('download', 14) + ' PDF</button>' +
      (canSave ? '<button type="button" class="at-tool save" data-a="save" title="Ба ёддоштҳо" aria-label="Ба ёддоштҳо">' + atSvg('bookmark', 14) + '</button>' : '');
    card.appendChild(bar);
    var lang = o.docLang || 'tg', pagesTxt = rangeLabel(o.from, o.to);
    var book = prettyBookName(cfg.bookName, cfg.bookUrl, lang);
    var docType = title.replace(/\s*·\s*/g, ' ');
    var pagesWord = lang === 'ru' ? 'стр.' : (lang === 'en' ? 'pp.' : 'саҳ.');
    var meta = {
      lang: lang, docType: docType, book: book, topic: o.topic || '', pages: pagesTxt,
      title: (o.topic ? o.topic + ' — ' : '') + title,
      subtitle: '«' + (cfg.bookName || 'Китоб') + '» · ' + pagesWord + ' ' + pagesTxt
    };
    var docTitle = meta.title + ' — ' + (cfg.bookName || 'Китоб') + ' (' + pagesWord + ' ' + pagesTxt + ')';
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      var a = b.getAttribute('data-a');
      if (a === 'copy') {
        copyText(text).then(function () { toast('Матн нусхабардорӣ шуд'); }, function () { toast('Нусхабардорӣ нашуд. Матнро дастӣ интихоб кунед.'); });
      } else if (a === 'docx' || a === 'pdf') {
        var idle = b.innerHTML; b.disabled = true; b.textContent = '…';
        exportDoc(a, docTitle, text, meta).then(function (res) {
          var kind = a === 'pdf' ? 'PDF' : 'Word';
          toast(kind + ' сабт шуд: ' + savedWhere(res, kind), 4200);
        }, function (err) {
          if (err && (err.abortedByUser || err.name === 'AbortError')) {
            toast('Сабти файл бекор шуд.', 2600);
          } else {
            toast('Ҳуҷҷат сабт нашуд: ' + friendlyError(err), 3200);
          }
        }).then(function () { b.disabled = false; b.innerHTML = idle; });
      } else if (a === 'save') {
        if (b.classList.contains('done')) { toast('Аллакай дар ёддоштҳо ҳаст'); return; }
        try {
          Notes.add(cfg.bookUrl || '', { page: o.from, pages: rangeLabel(o.from, o.to), task: cfg.task, title: title, book: cfg.bookName, text: text });
          b.classList.add('done'); b.innerHTML = atSvg('check', 14);
          toast('Ба ёддоштҳо илова шуд');
          if (cfg.onSaved) cfg.onSaved();
        } catch (err) { toast(friendlyError(err), 3200); }
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Рӯйхати ёддоштҳо (Reader ва саҳифаи Алия)                          */
  /* ------------------------------------------------------------------ */
  function fmtDate(ts) {
    try {
      var d = new Date(ts);
      var p = function (x) { return (x < 10 ? '0' : '') + x; };
      return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + String(d.getFullYear()).slice(2) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    } catch (e) { return ''; }
  }
  /**
   * renderNotesList(container, {book, allBooks, onGo(page, bookUrl, note), onChange})
   */
  function renderNotesList(container, cfg) {
    injectStyles();
    cfg = cfg || {};
    var filter = cfg._filter || 'all';
    var items = [];
    if (cfg.allBooks) {
      var all = Notes.all();
      Object.keys(all).forEach(function (k) { all[k].forEach(function (n) { items.push({ n: n, key: k }); }); });
      items.sort(function (a, b) { return (b.n.ts || 0) - (a.n.ts || 0); });
    } else {
      items = Notes.list(cfg.book).map(function (n) { return { n: n, key: bookKey(cfg.book) }; });
    }
    var counts = {}; items.forEach(function (it) { counts[it.n.task] = (counts[it.n.task] || 0) + 1; });
    var chips = '<button type="button" class="at-chip' + (filter === 'all' ? ' on' : '') + '" data-flt="all">Ҳама (' + items.length + ')</button>' +
      ORDER.filter(function (k) { return counts[k]; }).map(function (k) {
        return '<button type="button" class="at-chip' + (filter === k ? ' on' : '') + '" data-flt="' + k + '">' + TASKS[k].ic + ' ' + TASKS[k].short + ' (' + counts[k] + ')</button>';
      }).join('');
    var shown = items.filter(function (it) { return filter === 'all' || it.n.task === filter; });
    var html = items.length ? '<div class="at-nt-filter">' + chips + '</div>' : '';
    if (!shown.length) {
      html += '<div class="at-nt-empty">' + atSvg('bookmark', 22) + '<br>Ҳоло ёддошт нест.<br>Дар Алия зери ҷавоб тугмаи ёддоштро пахш кунед.</div>';
    } else {
      html += shown.map(function (it, i) {
        var n = it.n, d = TASKS[n.task] || TASKS.notes;
        return '<div class="at-nt-card" data-i="' + i + '"><div class="at-nt-meta"><span class="at-nt-type">' + d.ic + ' ' + esc(n.title || d.short) + '</span>' +
          (n.pages ? '<span>саҳ. ' + esc(n.pages) + '</span>' : '') + '<span class="d">' + fmtDate(n.ts) + '</span></div>' +
          (cfg.allBooks && n.book ? '<div class="at-nt-book">' + atSvg('bookOpen', 14) + ' ' + esc(n.book) + '</div>' : '') +
          '<div class="at-nt-text at-body">' + md(n.text) + '</div>' +
          '<div class="at-nt-act"><button type="button" data-a="open">Пурра</button><button type="button" data-a="copy">' + atSvg('copy', 13) + ' Нусха</button>' +
          (cfg.onGo && n.page ? '<button type="button" data-a="go">' + atSvg('bookOpen', 13) + ' Ба саҳифа</button>' : '') +
          '<button type="button" class="del" data-a="del" aria-label="Нест кардан">' + atSvg('trash', 13) + '</button></div></div>';
      }).join('');
    }
    html += '<div class="at-nt-local">Ёддоштҳо танҳо дар ҳамин дастгоҳ нигоҳ дошта мешаванд.</div>';
    container.innerHTML = html;
    container.querySelectorAll('[data-flt]').forEach(function (b) {
      b.onclick = function () { cfg._filter = b.getAttribute('data-flt'); renderNotesList(container, cfg); };
    });
    container.querySelectorAll('.at-nt-card').forEach(function (c) {
      var it = shown[Number(c.getAttribute('data-i'))];
      var txt = c.querySelector('.at-nt-text');
      // кнопкаи «Пурра» танҳо вақте лозим аст, ки матн дароз бошад
      requestAnimationFrame(function () { if (txt.scrollHeight <= txt.clientHeight + 4) { txt.classList.add('open'); var ob = c.querySelector('[data-a="open"]'); if (ob) ob.remove(); } });
      c.onclick = function (e) {
        var b = e.target.closest('button[data-a]'); if (!b) return;
        var a = b.getAttribute('data-a');
        if (a === 'open') { txt.classList.toggle('open'); b.textContent = txt.classList.contains('open') ? 'Пӯшидан' : 'Пурра'; }
        if (a === 'copy') copyText(it.n.text).then(function () { toast('✓ Нусхабардорӣ шуд'); }, function () { toast('Нусхабардорӣ нашуд'); });
        if (a === 'go' && cfg.onGo) cfg.onGo(it.n.page, it.key, it.n);
        if (a === 'del') {
          confirmDialog('Ёддошт нест карда шавад?', { ok: 'Нест кардан', danger: true, text: 'Ин амалро бекор кардан мумкин нест.' }).then(function (yes) {
            if (!yes) return;
            Notes.remove(it.key, it.n.ts);
            renderNotesList(container, cfg);
            if (cfg.onChange) cfg.onChange();
            toast('Ёддошт нест карда шуд');
          });
        }
      };
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Тугмаҳои 6 амал                                                     */
  /* ------------------------------------------------------------------ */
  function renderTaskGrid(container, onPick, opt) {
    injectStyles();
    opt = opt || {};
    container.classList.add('at-tasks');
    if (opt.wide) container.classList.add('at-wide');
    container.innerHTML = ORDER.map(function (k) {
      var d = TASKS[k];
      return '<button type="button" class="at-task" data-task="' + k + '"><span class="at-ti">' + d.ic + '</span><span class="at-tl">' + esc(d.label) + '</span></button>';
    }).join('');
    container.querySelectorAll('.at-task').forEach(function (b) { b.onclick = function () { onPick(b.getAttribute('data-task'), b); }; });
  }

  window.AliyaTasks = {
    version: '160',
    GATEWAY: GATEWAY, TASKS: TASKS, ORDER: ORDER, LANGS: LANGS, MATERIALS: MATERIALS, MAX_PAGES: MAX_PAGES,
    esc: esc, md: md, plain: plain, emblem: emblem, svg: atSvg, injectStyles: injectStyles,
    toast: toast, openSheet: openSheet, closeSheet: closeSheet, confirm: confirmDialog, prompt: promptDialog,
    bookKey: bookKey, detectGrade: detectGrade, detectLang: detectLang,
    notes: Notes, renderNotesList: renderNotesList, renderTaskGrid: renderTaskGrid,
    loadPdf: loadPdf, ensurePdfJs: ensurePdfJs, createPageReader: createPageReader,
    chat: chat, buildPrompt: buildPrompt, cleanOutput: cleanOutput,
    newState: newState, fieldsHTML: fieldsHTML, bindFields: bindFields, validate: validate,
    run: run, abortAll: abortAll, exportDoc: exportDoc, docFileName: docFileName, prettyBookName: prettyBookName, guessTopic: guessTopic, extractTopicMarker: extractTopicMarker, saveBlob: saveBlob, copyText: copyText, friendlyError: friendlyError, savedWhere: savedWhere, pickSaveTarget: pickSaveTarget
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectStyles); else injectStyles();
})(window, document);
