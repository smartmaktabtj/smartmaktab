import { unzipSync, zipSync, strFromU8, strToU8 } from './vendor/fflate.mjs';

const DEFAULT_ALIYA_GATEWAY = 'https://sharipovip-aliya-gateway.hf.space';

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

function xmlEscape(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLettersToIndex(ref) {
  const letters = (String(ref || '').match(/^[A-Za-z]+/) || ['A'])[0].toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

const TAJIK_FEMALE_NAMES = new Set([
  'мадина', 'нилуфар', 'шабнам', 'меҳрона', 'мехрона', 'азиза', 'мавзуна', 'фарзона', 'мунира', 'таҳмина', 'тахмина',
  'гулнора', 'дилноза', 'сайёра', 'зебо', 'зарина', 'сабрина', 'сумая', 'сумайя', 'омина', 'фотима', 'зуҳро', 'зухро',
  'марям', 'хадича', 'шукрона', 'нозанин', 'парвина', 'нигора', 'шаҳноза', 'шахноза', 'муҳайё', 'мухайё', 'рухшона',
  'фирӯза', 'фируза', 'ситора', 'маҳина', 'махина', 'анора', 'лола', 'робия', 'оиша', 'сафина', 'ёсуман', 'мафтуна',
  'зебунисо', 'шамсия', 'ҳоҷира', 'гулҷаҳон', 'дилором', 'муниса', 'фарида', 'саодат', 'ҳалима', 'халима', 'наרגис', 'наргис',
]);

const TAJIK_MALE_NAMES = new Set([
  'муҳаммад', 'мухаммад', 'аҳмад', 'ахмад', 'беҳрӯз', 'бехруз', 'далер', 'рустам', 'фаридун', 'ҷамшед', 'чамшед', 'комрон',
  'сомон', 'фирдавс', 'алишер', 'парвиз', 'бахтиёр', 'диловар', 'шаҳром', 'шахром', 'некӯ', 'некруз', 'некрӯз', 'абдулло',
  'юсуф', 'иброҳим', 'иброхим', 'умар', 'усмон', 'алӣ', 'али', 'ҳасан', 'хасан', 'ҳусайн', 'хусайн', 'амир', 'темур',
  'сино', 'эмомалӣ', 'эмомали', 'хуршед', 'фарҳод', 'фарход', 'акмал', 'анвар', 'зафар', 'тоҷиддин', 'меҳроб', 'мехроб',
  'суҳроб', 'сухроб', 'ардашер', 'ҷаҳонгир', 'чахонгир', 'самир', 'абӯбакр', 'абубакр', 'билол', 'имрон', 'мустафо', 'саид',
]);

export function isLikelyPassportOrDocSerial(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  const compact = s.replace(/[\s-]/g, '');
  // Passport / birth certificate / INN / student ID patterns: A05282378, А05282378, I-ТҶ123456, AB1234567, 9+ digits
  if (/^[A-Za-zА-ЯЁа-яёҲҚҒҶӮӢҳқғҷӯӣ]{1,4}\d{5,12}$/u.test(compact)) return true;
  if (/^[IVXLCDM]{1,4}[А-ЯЁA-Z]{1,4}\d{4,10}$/iu.test(compact)) return true;
  if (/^\d{4,}$/.test(compact)) return true;
  if (/\d{4,}/.test(compact)) return true;
  return false;
}

export function isLikelyHumanName(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length < 2 || s.length > 120) return false;
  if (isLikelyPassportOrDocSerial(s)) return false;
  // Reject dates, class codes, pure numbers, gender tokens
  if (/^\d+([./-]\d+)*$/.test(s)) return false;
  if (/^(1[01]|[1-9])\s*[-"«]?[А-ЯЁA-ZҲҚҒҶӮӢ]["»]?$/iu.test(s)) return false;
  if (/^(писар|духтар|мард|зан|муж|жен|м|ж|п|д|male|female|boy|girl|ному\s*насаб|фио|ф\.и\.о\.?|хонанда|омӯзгор|ученик|учитель)$/iu.test(s)) return false;
  // Must have at least 2 Cyrillic or Latin letters and NO 3+ digit runs
  const letters = s.match(/\p{L}/gu) || [];
  if (letters.length < 2) return false;
  if (/\d{2,}/.test(s)) return false;
  return true;
}

export function inferGenderFromName(fullName) {
  const clean = String(fullName || '')
    .toLowerCase()
    .replace(/[.,()"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  const tokens = clean.split(' ').filter(Boolean);

  // 1) Patronymics & explicit suffixes (highest certainty)
  for (const w of tokens) {
    if (/(овна|евна|ична|қизи|кизи|духт)$/u.test(w)) return 'female';
    if (/(ович|евич|ич|уғлӣ|угли|ўғли|пур)$/u.test(w)) return 'male';
  }

  // 2) Slavic-style Tajik surnames (-ова/-ева/-ская/-ина vs -ов/-ев/-ский/-ин)
  for (const w of tokens) {
    if (w.length >= 4 && /(ова|ева|ёва|ская|цкая|ина|ына)$/u.test(w)) return 'female';
    if (w.length >= 4 && /(ов|ев|ёв|ский|цкий)$/u.test(w)) return 'male';
  }

  // 3) Tajik given-name dictionary & feminine name endings (-бону, -бегим, -гул, -нисо, -хон)
  for (const w of tokens) {
    if (TAJIK_FEMALE_NAMES.has(w)) return 'female';
    if (TAJIK_MALE_NAMES.has(w)) return 'male';
  }
  for (const w of tokens.slice(1)) {
    if (w.length >= 5 && /(бону|бегим|моҳ|мох|нисо|гул|чеҳра|чехра|парӣ|пари)$/u.test(w)) return 'female';
    if (w.length >= 5 && /(шоҳ|шох|мурод|назар|қул|кул|бек|хоҷа|хоча|ддин|удин|улло|аллоҳ)$/u.test(w)) return 'male';
  }
  return '';
}

function normalizeHeaderField(raw) {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';

  // 1) Index column
  if (/^(№|#|n|no|т\/р|р\/т|тартиб|рақам|номер\s*п\/п|п\/п)$/iu.test(s)) return 'index';

  // 2) Document / Passport / Birth Certificate / INN / Address MUST be excluded BEFORE name matching
  // (prevents "Номер паспорта" or "Шиноснома / рақам" from ever matching "ном"!)
  if (
    /(паспорт|шиноснома|ҳуҷҷат|хуччат|документ|шаҳодатнома|шаходатнома|свидетельств|серия|метрик|инн|рама|снилс|суроға|сурога|адрес|ҷои\s*зист|места?\s*жительств|миллат|национальност)/iu.test(
      s,
    )
  ) {
    if (/(рақами\s*хонанда|код\s*ученика|id\s*ученика|табел)/iu.test(s)) return 'student_code';
    return 'ignore';
  }

  // 3) Guardian & Phone columns (check before generic name so "Номи падар ва модар / Волидайн" doesn't overwrite student FIO)
  if (/(телефон|рақами\s*тел|тел\.|phone|моб)/iu.test(s)) return 'guardian_phone';
  if (/(волидайн|волидон|падар\s*ва\s*модар|модар|родител|опекун|guardian)/iu.test(s)) return 'guardian_name';

  // 4) Birth date / year
  if (/(соли?\s*таваллуд|рӯзи\s*таваллуд|санаи\s*таваллуд|таваллуд|год\s*рожд|дата\s*рожд|рождени|birth|д\.?\s*р\.?)/iu.test(s)) {
    return 'birth_year';
  }

  // 5) Gender
  if (/(ҷинс|чинс|пол\b|гендер|gender|sex|писар\s*\/?\s*духтар)/iu.test(s)) return 'gender';

  // 6) Class / Grade
  if (/(^синф|синфи|класс|параллел|class|grade)/iu.test(s) && !/(роҳбар|рохбар|руковод)/iu.test(s)) return 'class_code';

  // 7) Teacher-specific columns
  if (/(дараҷа|дарача|категори|тахассус|разряд)/iu.test(s)) return 'category';
  if (/(соат|ҳаҷми\s*соат|сарбор|нагрузк|часов|миқдори\s*соат|ставка)/iu.test(s)) return 'weekly_hours';
  if (/(фан|фанҳо|предмет|дисциплин)/iu.test(s)) return 'subject_name';
  if (/(роҳбари\s*синф|рохбари\s*синф|кл\.?\s*рук|классн\w*\s*руковод)/iu.test(s)) return 'is_homeroom';

  // 8) Separate FIO parts vs full FIO (word-boundary safe: never matches "ном" inside "номер"!)
  if (/(ному\s*насаб|ном\s*ва\s*насаб|насаб\s*ва\s*ном|ф\.?\s*и\.?\s*о\.?|фамилия\s*имя|хонанда|ученик|учащийся|талаба|омӯзгор|омузгор|учитель|преподаватель|муаллим|кормандон|full[_\s]*name|student[_\s]*name)/iu.test(s)) {
    return 'full_name';
  }
  if (/^(насаб|фамилия|surname|last[_\s]*name)$/iu.test(s)) return 'last_name';
  if (/^(ном|имя|first[_\s]*name)$/iu.test(s)) return 'first_name';
  if (/^(номи\s*падар|насаби\s*падар|отчество|middle[_\s]*name)$/iu.test(s)) return 'middle_name';

  if (/(рақами\s*шахсӣ|код|id\b)/iu.test(s)) return 'student_code';
  return '';
}

export function normalizeClassCode(raw, fallback = '') {
  const s = String(raw || '').trim().toUpperCase()
    .replace(/^(?:СИНФИ?|КЛАСС[АЕ]?|CLASS|GRADE)\s*[:№-]?\s*/u, '')
    .replace(/\s*(?:-?СИНФ|КЛАСС)\s*$/u, '').replace(/\s+/g, '');
  const m = s.match(/^(1[01]|[1-9])[-–"«]?([А-ЯЁA-ZҲҚҒҶӮӢ])?["»]?$/u);
  if (!m) return fallback;
  const grade = m[1];
  const letterMap = { A: 'А', B: 'Б', V: 'В', G: 'Г', D: 'Д', E: 'Е' };
  if (!m[2]) return grade;
  const letter = letterMap[m[2]] || m[2];
  return `${grade}${letter}`;
}

function detectClassFromTitleRow(cells) {
  const joined = (cells || []).join(' ');
  const mWithLetter =
    joined.match(/(?:синфи|синф|класс[ае]?)\s*[:№-]?\s*(1[01]|[1-9])\s*[-–]?\s*["«']?([А-ЯЁA-ZҲҚҒҶӮӢ])["»']?(?=\s|$|[,.;:)])/iu) ||
    joined.match(/\b(1[01]|[1-9])\s*[-–]?\s*["«']?([А-ЯЁA-ZҲҚҒҶӮӢ])["»']?\s*(?:синф|класс)/iu);
  if (mWithLetter) return normalizeClassCode(`${mWithLetter[1]}${mWithLetter[2]}`, '');
  const mGradeOnly = joined.match(/(?:синфи|синф|класс[ае]?)\s*[:№-]?\s*(1[01]|[1-9])(?=\s|$|[,.;:)])/iu);
  if (mGradeOnly) return normalizeClassCode(mGradeOnly[1], '');
  return '';
}

function normalizeGender(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[.]/g, '');
  if (!s) return '';
  if (/^(м|муж|мужской|мард|писар|п|писарбача|мал|мальчик|m|male|boy)$/u.test(s)) return 'male';
  if (/^(ж|жен|женский|зан|духтар|д|духтарча|дев|девочка|f|female|girl)$/u.test(s)) return 'female';
  return '';
}

export function normalizeBirthDateAndYear(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { birth_date: null, birth_year: null, matchedText: '' };

  const dmy = s.match(/\b(0?[1-9]|[12]\d|3[01])[./-](0?[1-9]|1[0-2])[./-](19\d{2}|20\d{2})\b/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy = Number(dmy[3]);
    if (yyyy >= 1990 && yyyy <= 2030) {
      return { birth_date: `${yyyy}-${mm}-${dd}`, birth_year: yyyy, matchedText: dmy[0] };
    }
  }

  const ymd = s.match(/\b(19\d{2}|20\d{2})[./-](0?[1-9]|1[0-2])[./-](0?[1-9]|[12]\d|3[01])\b/);
  if (ymd) {
    const yyyy = Number(ymd[1]);
    const mm = ymd[2].padStart(2, '0');
    const dd = ymd[3].padStart(2, '0');
    if (yyyy >= 1990 && yyyy <= 2030) {
      return { birth_date: `${yyyy}-${mm}-${dd}`, birth_year: yyyy, matchedText: ymd[0] };
    }
  }

  // Excel serial date (e.g. 40179..46000 -> years ~2010..2025)
  if (/^\d{5}$/.test(s)) {
    const serial = Number(s);
    if (serial >= 33000 && serial <= 46500) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86_400_000;
      const d = new Date(utcMs);
      const yyyy = d.getUTCFullYear();
      if (yyyy >= 1990 && yyyy <= 2030) {
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        return { birth_date: `${yyyy}-${mm}-${dd}`, birth_year: yyyy, matchedText: s };
      }
    }
  }

  const yr = s.match(/\b(199\d|20[0-2]\d)\b/);
  if (yr) {
    const y = Number(yr[1]);
    return { birth_date: null, birth_year: y, matchedText: yr[0] };
  }
  return { birth_date: null, birth_year: null, matchedText: '' };
}

export function formatBirthDateDisplay(birthDate, birthYear) {
  if (birthDate && /^\d{4}-\d{2}-\d{2}$/.test(String(birthDate))) {
    const [y, m, d] = String(birthDate).split('-');
    return `${d}.${m}.${y}`;
  }
  return birthYear ? String(birthYear) : '';
}

export function parseDocxMatrix(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const archive = unzipSync(bytes);
  const docXmlBytes = archive['word/document.xml'];
  if (!docXmlBytes) throw new Error('docx document.xml not found');
  const xml = strFromU8(docXmlBytes);

  // Preserve class headings outside Word tables, in document order. Dropping
  // those paragraphs made every table fall back to the selected UI class.
  const blocks = xml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g) || [];
  const hasTables = blocks.some(block => /^<w:tbl\b/.test(block));
  if (hasTables) {
    const rows = [];
    for (const block of blocks) {
      if (!/^<w:tbl\b/.test(block)) {
        const title = (block.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || [])
          .map(t => decodeXmlEntities(t.replace(/^<w:t[^>]*>/, '').replace(/<\/w:t>$/, ''))).join('').trim();
        if (title && detectClassFromTitleRow([title])) rows.push([title]);
        continue;
      }
      const trMatches = block.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
      for (const tr of trMatches) {
        const tcMatches = tr.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
        const cells = tcMatches.map(tc => {
          const texts = [];
          const paragraphs = tc.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [tc];
          for (const p of paragraphs) {
            const text = (p.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || [])
              .map(t => decodeXmlEntities(t.replace(/^<w:t[^>]*>/, '').replace(/<\/w:t>$/, ''))).join('');
            if (text.trim()) texts.push(text.trim());
          }
          return texts.join(' ').trim();
        });
        if (cells.some(Boolean)) rows.push(cells);
      }
    }
    if (rows.length) return rows;
  }

  const pMatches = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
  const lines = [];
  for (const p of pMatches) {
    const tMatches = p.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || [];
    const line = tMatches
      .map(t => decodeXmlEntities(t.replace(/^<w:t[^>]*>/, '').replace(/<\/w:t>$/, '')))
      .join('')
      .trim();
    if (line) lines.push([line]);
  }
  return lines;
}

export function parseXlsxMatrix(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const archive = unzipSync(bytes);

  const sharedStrings = [];
  if (archive['xl/sharedStrings.xml']) {
    const ssXml = strFromU8(archive['xl/sharedStrings.xml']);
    const siMatches = ssXml.match(/<si\b[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const tMatches = si.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || [];
      const joined = tMatches.map(t => decodeXmlEntities(t.replace(/^<t[^>]*>/, '').replace(/<\/t>$/, ''))).join('');
      sharedStrings.push(joined);
    }
  }

  const sheetNames = Object.keys(archive)
    .filter(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!sheetNames.length) throw new Error('xlsx worksheet not found');

  const sheetXml = strFromU8(archive[sheetNames[0]]);
  const matrix = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rMatch;
  while ((rMatch = rowRe.exec(sheetXml)) !== null) {
    const rowBody = rMatch[1];
    const rowCells = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cMatch;
    let autoCol = 0;
    while ((cMatch = cellRe.exec(rowBody)) !== null) {
      const attrs = cMatch[1] || '';
      const cellInner = cMatch[2] || '';
      const refMatch = attrs.match(/\br="([A-Za-z]+\d+)"/);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : autoCol;
      autoCol = colIdx + 1;
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const cellType = typeMatch ? typeMatch[1] : '';

      let value = '';
      if (cellType === 'inlineStr') {
        const tMatches = cellInner.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || [];
        value = tMatches.map(t => decodeXmlEntities(t.replace(/^<t[^>]*>/, '').replace(/<\/t>$/, ''))).join('');
      } else {
        const vMatch = cellInner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = Number(rawV);
          value = Number.isInteger(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : '';
        } else {
          value = rawV;
        }
      }
      rowCells[colIdx] = String(value || '').trim();
    }
    const normalized = Array.from({ length: rowCells.length }, (_, i) => rowCells[i] || '');
    if (normalized.some(Boolean)) matrix.push(normalized);
  }
  return matrix;
}

export function parseCsvMatrix(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (!lines.length) return [];
  const sample = lines.slice(0, 5).join('\n');
  const delim = sample.includes('\t') ? '\t' : sample.split(';').length > sample.split(',').length ? ';' : ',';

  const rows = [];
  for (const line of lines) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    if (out.some(Boolean)) rows.push(out);
  }
  return rows;
}

function parseSingleLineFallback(rawText, defaultClassCode) {
  let line = String(rawText || '').trim();
  line = line.replace(/^\d+[.)]\s*/, '').trim();
  if (!line || line.length < 3) return null;
  if (/^(№|#|фио|ному\s*насаб|рӯйхати|список|вазорати|муассисаи)/iu.test(line)) return null;

  // Strip any passport/certificate serial tokens embedded on the line
  line = line.replace(/\b[A-Za-zА-ЯЁ]{1,3}\s*-?\s*\d{6,10}\b/gu, ' ').trim();

  const bd = normalizeBirthDateAndYear(line);
  if (bd.matchedText) line = line.replace(bd.matchedText, ' ').trim();

  let gender = '';
  const gMatch = line.match(/(?:^|[\s,;()])(писар|духтар|мард|зан|муж|жен|male|female|м|ж|п|д)(?:$|[\s,;()])/iu);
  if (gMatch) {
    gender = normalizeGender(gMatch[1]);
    if (gender) line = line.replace(gMatch[0], ' ').trim();
  }

  let cls = '';
  const clsMatch = line.match(/(?:^|\s)(1[01]|[1-9])\s*[-–]?\s*([А-ЯЁA-ZҲҚҒҶӮӢ])(?=\s|$|[,;.)])/u);
  if (clsMatch) {
    cls = normalizeClassCode(`${clsMatch[1]}${clsMatch[2]}`);
    line = line.replace(clsMatch[0], ' ').trim();
  }

  const fullName = line.replace(/\s{2,}/g, ' ').replace(/^[-–,;:\s]+|[-–,;:\s]+$/g, '').trim();
  if (!isLikelyHumanName(fullName)) return null;
  if (!gender) gender = inferGenderFromName(fullName);

  return {
    full_name: fullName,
    class_code: cls || normalizeClassCode(defaultClassCode || '5А') || '5А',
    birth_date: bd.birth_date,
    birth_year: bd.birth_year,
    gender,
    guardian_name: '',
    guardian_phone: '',
    student_code: '',
  };
}

function findBestHeaderRow(matrix, meaningfulKeys) {
  let bestIdx = -1;
  let bestScore = 0;
  let bestKeys = [];
  const scanLimit = Math.min(7, matrix.length);
  for (let r = 0; r < scanLimit; r += 1) {
    const cells = matrix[r] || [];
    if (cells.length < 2) continue;
    const keys = cells.map(normalizeHeaderField);
    let score = 0;
    for (const k of keys) {
      if (meaningfulKeys.has(k)) score += 2;
      else if (k === 'index') score += 1;
    }
    if (score >= 2 && score > bestScore) {
      bestScore = score;
      bestIdx = r;
      bestKeys = keys;
    }
  }
  return { headerIdx: bestIdx, headerKeys: bestKeys };
}

export function matrixToStudentRows(matrix, defaultClassCode = '5А') {
  if (!Array.isArray(matrix) || !matrix.length) return [];

  const studentKeys = new Set([
    'full_name',
    'last_name',
    'first_name',
    'middle_name',
    'class_code',
    'birth_year',
    'gender',
    'guardian_name',
    'guardian_phone',
    'student_code',
  ]);
  const { headerIdx, headerKeys } = findBestHeaderRow(matrix, studentKeys);
  const hasHeader = headerIdx >= 0;

  // Check any title rows above the header (or row 0) for a class mention like "Рӯйхати хонандагони синфи 9А"
  let inferredClass = '';
  const titleLimit = hasHeader ? headerIdx : Math.min(2, matrix.length);
  for (let r = 0; r < titleLimit; r += 1) {
    const found = detectClassFromTitleRow(matrix[r]);
    if (found) {
      inferredClass = found;
      break;
    }
  }
  const effectiveDefaultClass = inferredClass || normalizeClassCode(defaultClassCode || '5А') || '5А';

  const out = [];
  const startIdx = hasHeader ? headerIdx + 1 : 0;

  for (let r = startIdx; r < matrix.length; r += 1) {
    const cells = matrix[r] || [];
    const nonEmptyCount = cells.filter(c => String(c || '').trim().length > 0).length;
    if (!nonEmptyCount) continue;

    // Check if an inline section divider specifies a new class (e.g. "Синфи 8Б")
    if (nonEmptyCount === 1) {
      const maybeCls = detectClassFromTitleRow(cells);
      if (maybeCls) {
        inferredClass = maybeCls;
        continue;
      }
      const parsed = parseSingleLineFallback(cells.find(c => String(c || '').trim()), inferredClass || effectiveDefaultClass);
      if (parsed) out.push(parsed);
      continue;
    }

    const rec = {
      full_name: '',
      class_code: '',
      birth_date: null,
      birth_year: null,
      gender: '',
      guardian_name: '',
      guardian_phone: '',
      student_code: '',
    };
    const nameParts = { last: '', first: '', middle: '' };
    const consumedCols = new Set();

    if (hasHeader) {
      for (let c = 0; c < cells.length; c += 1) {
        const key = headerKeys[c] || '';
        const val = String(cells[c] || '').trim();
        if (!val) continue;
        if (key === 'index' || key === 'ignore') {
          consumedCols.add(c);
          continue;
        }
        if (key === 'full_name') {
          if (!rec.full_name && isLikelyHumanName(val)) {
            rec.full_name = val;
            consumedCols.add(c);
          }
        } else if (key === 'last_name' && isLikelyHumanName(val)) {
          nameParts.last = val;
          consumedCols.add(c);
        } else if (key === 'first_name' && isLikelyHumanName(val)) {
          nameParts.first = val;
          consumedCols.add(c);
        } else if (key === 'middle_name' && isLikelyHumanName(val)) {
          nameParts.middle = val;
          consumedCols.add(c);
        } else if (key === 'class_code') {
          const cc = normalizeClassCode(val);
          if (cc) {
            rec.class_code = cc;
            consumedCols.add(c);
          }
        } else if (key === 'birth_year') {
          const bd = normalizeBirthDateAndYear(val);
          if (bd.birth_date || bd.birth_year) {
            rec.birth_date = bd.birth_date || rec.birth_date;
            rec.birth_year = bd.birth_year || rec.birth_year;
            consumedCols.add(c);
          }
        } else if (key === 'gender') {
          const g = normalizeGender(val);
          if (g) {
            rec.gender = g;
            consumedCols.add(c);
          }
        } else if (key === 'guardian_name' && isLikelyHumanName(val)) {
          rec.guardian_name = val;
          consumedCols.add(c);
        } else if (key === 'guardian_phone') {
          rec.guardian_phone = val;
          consumedCols.add(c);
        } else if (key === 'student_code') {
          rec.student_code = val;
          consumedCols.add(c);
        }
      }

      if (!rec.full_name && (nameParts.last || nameParts.first)) {
        rec.full_name = [nameParts.last, nameParts.first, nameParts.middle].filter(Boolean).join(' ').trim();
      }
    }

    // Fallback row-cell scan for missing fields or headerless / misaligned Word & Excel tables
    for (let c = 0; c < cells.length; c += 1) {
      if (consumedCols.has(c)) continue;
      const val = String(cells[c] || '').trim();
      if (!val) continue;
      if (c === 0 && /^\d{1,4}[.)]?$/.test(val)) continue;
      if (isLikelyPassportOrDocSerial(val)) continue;

      if (!rec.gender) {
        const g = normalizeGender(val);
        if (g) {
          rec.gender = g;
          continue;
        }
      }
      if (!rec.birth_date && !rec.birth_year) {
        const bd = normalizeBirthDateAndYear(val);
        if (bd.birth_date || bd.birth_year) {
          rec.birth_date = bd.birth_date;
          rec.birth_year = bd.birth_year;
          continue;
        }
      }
      if (!rec.class_code && /^(1[01]|[1-9])\s*[-–"«]?[А-ЯЁA-ZҲҚҒҶӮӢ]["»]?$/iu.test(val)) {
        rec.class_code = normalizeClassCode(val);
        continue;
      }
      if (!rec.guardian_phone && /^\+?\d[\d\s()-]{7,16}$/.test(val)) {
        rec.guardian_phone = val;
        continue;
      }
      if (!rec.full_name && isLikelyHumanName(val)) {
        // Skip repeated header rows in multi-page Word tables
        if (normalizeHeaderField(val) === 'full_name') continue;
        rec.full_name = val;
        continue;
      }
      if (rec.full_name && !rec.guardian_name && !hasHeader && isLikelyHumanName(val)) {
        rec.guardian_name = val;
      }
    }

    if (!isLikelyHumanName(rec.full_name)) continue;
    if (!rec.gender) rec.gender = inferGenderFromName(rec.full_name);
    if (!rec.class_code) rec.class_code = inferredClass || effectiveDefaultClass;
    out.push(rec);
  }
  return out;
}

export function parseStudentImportFile(bufferOrText, fileName = '', defaultClassCode = '5А') {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.docx')) {
    const matrix = parseDocxMatrix(bufferOrText);
    return { format: 'docx', rows: matrixToStudentRows(matrix, defaultClassCode) };
  }
  if (lower.endsWith('.xlsx')) {
    const matrix = parseXlsxMatrix(bufferOrText);
    return { format: 'xlsx', rows: matrixToStudentRows(matrix, defaultClassCode) };
  }
  const text =
    typeof bufferOrText === 'string' ? bufferOrText : new TextDecoder('utf-8').decode(new Uint8Array(bufferOrText));
  const matrix = parseCsvMatrix(text);
  const fmt = lower.endsWith('.tsv') ? 'tsv' : lower.endsWith('.txt') ? 'txt' : 'csv';
  return { format: fmt, rows: matrixToStudentRows(matrix, defaultClassCode) };
}

function normalizeTeacherCategory(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (/(олӣ|оли|высш|higher)/iu.test(s)) return 'higher';
  if (/(якум|1-ум|1\b|перв|first)/iu.test(s)) return 'first';
  if (/(дуюм|2-юм|2\b|втор|second)/iu.test(s)) return 'second';
  return 'none';
}

export function matrixToTeacherRows(matrix) {
  if (!Array.isArray(matrix) || !matrix.length) return [];
  const teacherKeys = new Set([
    'full_name',
    'last_name',
    'first_name',
    'middle_name',
    'category',
    'weekly_hours',
    'subject_name',
    'class_code',
    'is_homeroom',
  ]);
  const { headerIdx, headerKeys } = findBestHeaderRow(matrix, teacherKeys);
  const hasHeader = headerIdx >= 0;
  const startIdx = hasHeader ? headerIdx + 1 : 0;
  const out = [];

  for (let r = startIdx; r < matrix.length; r += 1) {
    const cells = matrix[r] || [];
    if (!cells.some(c => String(c || '').trim())) continue;

    const rec = {
      teacher_name: '',
      category: 'none',
      weekly_hours: 18,
      subject_name: '',
      phone: '',
      class_codes: [],
      is_homeroom: false,
    };
    const nameParts = { last: '', first: '', middle: '' };
    const consumed = new Set();

    if (hasHeader) {
      for (let c = 0; c < cells.length; c += 1) {
        const k = headerKeys[c] || '';
        const v = String(cells[c] || '').trim();
        if (!v) continue;
        if (k === 'index' || k === 'ignore') {
          consumed.add(c);
          continue;
        }
        if (k === 'full_name' && !rec.teacher_name && isLikelyHumanName(v)) {
          rec.teacher_name = v;
          consumed.add(c);
        } else if (k === 'last_name' && isLikelyHumanName(v)) {
          nameParts.last = v;
          consumed.add(c);
        } else if (k === 'first_name' && isLikelyHumanName(v)) {
          nameParts.first = v;
          consumed.add(c);
        } else if (k === 'middle_name' && isLikelyHumanName(v)) {
          nameParts.middle = v;
          consumed.add(c);
        } else if (k === 'category') {
          rec.category = normalizeTeacherCategory(v);
          consumed.add(c);
        } else if (k === 'weekly_hours') {
          const hrs = Number(v.replace(',', '.').replace(/[^\d.]/g, ''));
          if (Number.isFinite(hrs) && hrs > 0 && hrs <= 72) {
            rec.weekly_hours = hrs;
            consumed.add(c);
          }
        } else if (k === 'subject_name') {
          rec.subject_name = v;
          consumed.add(c);
        } else if (k === 'guardian_phone') {
          rec.phone = v;
          consumed.add(c);
        } else if (k === 'class_code') {
          rec.class_codes = v
            .split(/[,;/\s]+/)
            .map(x => normalizeClassCode(x))
            .filter(Boolean);
          consumed.add(c);
        } else if (k === 'is_homeroom') {
          rec.is_homeroom = /(ҳа|ха|бале|да|yes|\+|1|роҳбар)/iu.test(v) || Boolean(normalizeClassCode(v));
          const homeroomCls = normalizeClassCode(v);
          if (homeroomCls && !rec.class_codes.includes(homeroomCls)) rec.class_codes.push(homeroomCls);
          consumed.add(c);
        }
      }
      if (!rec.teacher_name && (nameParts.last || nameParts.first)) {
        rec.teacher_name = [nameParts.last, nameParts.first, nameParts.middle].filter(Boolean).join(' ').trim();
      }
    }

    for (let c = 0; c < cells.length; c += 1) {
      if (consumed.has(c)) continue;
      const v = String(cells[c] || '').trim();
      if (!v) continue;
      if (c === 0 && /^\d{1,4}[.)]?$/.test(v)) continue;
      if (isLikelyPassportOrDocSerial(v)) continue;
      if (/^\d{1,2}([.,]\d)?$/.test(v)) {
        const hrs = Number(v.replace(',', '.'));
        if (hrs >= 1 && hrs <= 60) {
          rec.weekly_hours = hrs;
          continue;
        }
      }
      if (/(олӣ|высш|якум|перв|дуюм|втор)/iu.test(v) && v.length <= 24) {
        rec.category = normalizeTeacherCategory(v);
        continue;
      }
      if (!rec.teacher_name && isLikelyHumanName(v) && normalizeHeaderField(v) !== 'full_name') {
        rec.teacher_name = v;
        continue;
      }
      if (rec.teacher_name && !rec.subject_name && v.length >= 3 && !/\d{3,}/.test(v)) {
        rec.subject_name = v;
      }
    }

    if (isLikelyHumanName(rec.teacher_name)) out.push(rec);
  }
  return out;
}

export function parseTeacherImportFile(bufferOrText, fileName = '') {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.docx')) {
    return { format: 'docx', rows: matrixToTeacherRows(parseDocxMatrix(bufferOrText)) };
  }
  if (lower.endsWith('.xlsx')) {
    return { format: 'xlsx', rows: matrixToTeacherRows(parseXlsxMatrix(bufferOrText)) };
  }
  const text =
    typeof bufferOrText === 'string' ? bufferOrText : new TextDecoder('utf-8').decode(new Uint8Array(bufferOrText));
  return { format: 'csv', rows: matrixToTeacherRows(parseCsvMatrix(text)) };
}

export async function refineListWithAliya({
  rows = [],
  kind = 'students',
  defaultClassCode = '5А',
  gatewayUrl = DEFAULT_ALIYA_GATEWAY,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  if (kind === 'students' && rows.length > 120) {
    const result = [];
    for (let i = 0; i < rows.length; i += 120) {
      result.push(...await refineListWithAliya({ rows: rows.slice(i, i + 120), kind, defaultClassCode, gatewayUrl, fetchImpl }));
    }
    return result;
  }
  const sample = kind === 'students' ? rows.map((r, i) => ({ ...r, row_index: i })) : rows.slice(0, 120);
  const sys =
    kind === 'teachers'
      ? 'You clean Tajik/Russian school teacher tables into strict JSON array: [{"teacher_name":"Насаб Ном Номи падар","category":"higher|first|second|none","weekly_hours":18,"subject_name":"Фан","class_codes":["5А"]}]. Remove passport serials, document numbers, headers, or garbage. Output ONLY valid JSON array.'
      : `You clean Tajik/Russian school student lists into strict JSON array: [{"row_index":0,"full_name":"Насаб Ном Номи падар","class_code":"class from this student row","birth_date":"YYYY-MM-DD or null","birth_year":2012,"gender":"male|female"}]. Copy row_index unchanged for each student. Preserve each input row and its order, never merge, omit or reorder students. Preserve each student’s class_code; use ${defaultClassCode} only when the row has no class. NEVER put passport serials (like A05282378) in full_name; infer gender (male/female) from Tajik/Russian patronymics, surnames, or given names when missing. Output ONLY valid JSON array.`;

  const res = await fetchImpl(`${String(gatewayUrl || DEFAULT_ALIYA_GATEWAY).replace(/\/+$/, '')}/v1/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: JSON.stringify(sample) },
      ],
      reasoning_mode: 'low',
      temperature: 0.1,
      max_tokens: 3200,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.detail || data?.error || `HTTP ${res.status}`);
  const rawReply = String(data?.reply || data?.choices?.[0]?.message?.content || '').trim();
  const jsonMatch = rawReply.match(/\[[\s\S]*\]/);
  if (!jsonMatch) return rows;
  const parsed = JSON.parse(jsonMatch[0]);
  if (!Array.isArray(parsed) || !parsed.length) return rows;

  if (kind === 'teachers') {
    return parsed
      .map(r => ({
        teacher_name: String(r?.teacher_name || r?.full_name || '').trim(),
        category: ['higher', 'first', 'second', 'none'].includes(r?.category) ? r.category : 'none',
        weekly_hours: Number(r?.weekly_hours) > 0 ? Number(r.weekly_hours) : 18,
        subject_name: String(r?.subject_name || '').trim(),
        class_codes: Array.isArray(r?.class_codes) ? r.class_codes.map(c => normalizeClassCode(c)).filter(Boolean) : [],
        is_homeroom: Boolean(r?.is_homeroom),
      }))
      .filter(r => isLikelyHumanName(r.teacher_name));
  }

  if (parsed.length !== rows.length) throw new Error('Алия шумораи сатрҳоро тағйир дод. Рӯйхат нигоҳ дошта шуд; бори дигар санҷед.');
  const indicesPresent = parsed.some(r => r?.row_index !== undefined);
  let ordered = parsed;
  if (indicesPresent) {
    const indices = parsed.map(r => Number(r?.row_index));
    if (indices.some(i => !Number.isInteger(i) || i < 0 || i >= rows.length) || new Set(indices).size !== rows.length)
      throw new Error('Алия тартиби сатрҳоро муайян карда натавонист. Рӯйхат тағйир наёфт.');
    ordered = [...parsed].sort((a, b) => Number(a.row_index) - Number(b.row_index));
  } else {
    // Without row IDs only accept unchanged names in their original order;
    // otherwise class/identity could be assigned to the wrong student.
    const sameName = (a, b) => String(a || '').trim().toLocaleLowerCase().replace(/\s+/g, ' ') === String(b || '').trim().toLocaleLowerCase().replace(/\s+/g, ' ');
    if (parsed.some((r, i) => !sameName(r?.full_name, rows[i]?.full_name)))
      throw new Error('Алия тартиби сатрҳоро тасдиқ накард. Рӯйхат тағйир наёфт; бори дигар кӯшиш кунед.');
  }
  const cleanedStudents = ordered
    .map((r, index) => {
      const fullName = String(r?.full_name || '').trim();
      const bd = normalizeBirthDateAndYear(r?.birth_date || r?.birth_year || '');
      const g = normalizeGender(r?.gender || '') || inferGenderFromName(fullName);
      return {
        full_name: fullName,
        class_code: normalizeClassCode(rows[index]?.class_code) || normalizeClassCode(r?.class_code) || normalizeClassCode(defaultClassCode) || defaultClassCode,
        birth_date: bd.birth_date,
        birth_year: bd.birth_year || (Number(r?.birth_year) > 1990 ? Number(r.birth_year) : null),
        gender: g,
        guardian_name: String(r?.guardian_name || '').trim(),
        guardian_phone: String(r?.guardian_phone || '').trim(),
        student_code: '',
      };
    })
    .filter(r => isLikelyHumanName(r.full_name));
  if (cleanedStudents.length !== rows.length) throw new Error('Алия рӯйхати нопурра баргардонд. Рӯйхат тағйир наёфт.');
  return cleanedStudents;
}

export function buildStudentsCsv(rows) {
  const header = ['№', 'Ному насаб', 'Синф', 'Санаи таваллуд', 'Ҷинс', 'Волидайн', 'Телефон'];
  const esc = v => {
    const s = String(v ?? '');
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(',')];
  (rows || []).forEach((r, idx) => {
    lines.push(
      [
        idx + 1,
        esc(r.full_name || ''),
        esc(r.class_code || ''),
        esc(formatBirthDateDisplay(r.birth_date, r.birth_year)),
        esc(r.gender === 'male' ? 'Писар' : r.gender === 'female' ? 'Духтар' : ''),
        esc(r.guardian_name || ''),
        esc(r.guardian_phone || ''),
      ].join(','),
    );
  });
  return '\uFEFF' + lines.join('\r\n');
}

export function buildSimpleDocxBytes(title, headers, rowArrays) {
  const makeCell = (text, bold = false) =>
    `<w:tc><w:p><w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p></w:tc>`;
  const headerRow = `<w:tr>${headers.map(h => makeCell(h, true)).join('')}</w:tr>`;
  const bodyRows = (rowArrays || [])
    .map(arr => `<w:tr>${arr.map(v => makeCell(v, false)).join('')}</w:tr>`)
    .join('');
  const docXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
    `<w:p><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t>${xmlEscape(title)}</w:t></w:r></w:p>` +
    `<w:tbl><w:tblPr><w:tblBorders>` +
    `<w:top w:val="single" w:sz="4" w:space="0" w:color="999999"/>` +
    `<w:left w:val="single" w:sz="4" w:space="0" w:color="999999"/>` +
    `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="999999"/>` +
    `<w:right w:val="single" w:sz="4" w:space="0" w:color="999999"/>` +
    `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/>` +
    `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/>` +
    `</w:tblBorders></w:tblPr>${headerRow}${bodyRows}</w:tbl>` +
    `<w:sectPr/></w:body></w:document>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    'word/document.xml': strToU8(docXml),
  });
}
