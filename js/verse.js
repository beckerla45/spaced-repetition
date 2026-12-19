// Verse items: parsing pasted verse lists and building first-letter hints.
// Pure functions only, so they can be unit tested in Node.

/** Remove notes-app markup: [[wiki links]] and [24]-style verse numbers. */
export function cleanText(text) {
  return String(text)
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[\d+\]\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * First letter of every word, keeping capitalization and punctuation.
 * "Rather, clothe yourselves with the Lord." -> "R, c y w t L."
 */
export function hintFor(text) {
  return cleanText(text)
    .split(' ')
    .filter(Boolean)
    .map((word) =>
      word
        .split(/([-–—])/)
        .map((part) => {
          if (/^[-–—]$/.test(part)) return part;
          const m = part.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}])[\p{L}\p{N}'’]*(.*)$/u);
          if (!m) return part; // punctuation only
          return m[1] + m[2] + m[3].replace(/[\p{L}\p{N}]/gu, '');
        })
        .join(''),
    )
    .join(' ');
}

// "Romans 13:14", "1 John 3:16-18", "John 16:24", "Song of Songs 2:4"
// One-chapter books may be cited without a chapter: "Jude 24", "3 John 4", "Philemon 6".
const REF = String.raw`((?:[1-3]\s*)?[A-Za-z][A-Za-z .']*?\s+\d+:\d+(?:\s*[-–]\s*\d+(?::\d+)?)?` +
  String.raw`|(?:Obadiah|Obad|Philemon|Philem|Phlm|Phm|Jude|[23]\s*(?:John|Jn|Jhn))\.?\s+\d+(?:\s*[-–]\s*\d+)?)`;
// "NIV", "NLT", "ESV", "NKJV", "NASB95" ...
const TRANSLATION = String.raw`(?:\s+\(?([A-Z]{2,6}\d{0,2})\)?(?=\s|$))?`;
const VERSE_RE = new RegExp(`^${REF}${TRANSLATION}\\s*(.*)$`);

/** Parse "Romans 13:14 NIV Rather, clothe ..." into its parts, or null. */
export function parseVerseLine(line) {
  const m = cleanText(line).match(VERSE_RE);
  if (!m || !m[3].trim()) return null;
  return {
    reference: m[1].replace(/\s+/g, ' ').trim(),
    translation: m[2] || '',
    text: m[3].trim(),
  };
}

const BULLET = /^\s*(?:[*•\-–]|\d+[.)])\s+/;
const stripBullet = (line) => line.replace(BULLET, '').trim();
const indentOf = (line) => line.match(/^\s*/)[0].replace(/\t/g, '    ').length;

/** "Romans 5:8-9 NIV" on its own line (no text yet), or null. */
export function parseReferenceLine(line) {
  const m = cleanText(line).match(VERSE_RE);
  if (!m || m[3].trim()) return null;
  return { reference: m[1].replace(/\s+/g, ' ').trim(), translation: m[2] || '', text: '' };
}

/**
 * Parse a pasted list. Each verse is paired with the non-verse line before it,
 * which becomes the prompt. The text can follow the reference on the same line
 * or on the lines below it, so multi-verse passages work:
 *
 *   * Jesus my armor
 *      * Romans 13:14 NIV Rather, clothe yourselves ...
 *   - Assurance of Sanctification
 *       - Romans 5:8-9 NIV
 *         But God demonstrates his own love for us in this: ... [9] Since we have ...
 *
 * A text line continues the verse above it unless it starts with a bullet or is
 * indented no further than the prompt (then it is the next prompt). A blank line
 * ends a verse. A single line "Prompt | Romans 13:14 NIV text" also works.
 */
export function parseVerseList(text) {
  const verses = [];
  const skipped = [];
  let prompt = null; // { text, indent }
  let current = null; // verse being collected: { prompt, reference, translation, text, promptIndent }

  const finish = () => {
    if (!current) return;
    if (current.text) {
      const { promptIndent, ...v } = current;
      verses.push({ ...v, text: cleanText(v.text) });
    } else {
      skipped.push(`${current.reference} (no verse text)`);
    }
    current = null;
  };
  const setPrompt = (line, indent) => {
    if (prompt) skipped.push(`${prompt.text} (no reference below it)`);
    prompt = { text: cleanText(line), indent };
  };

  for (const raw of String(text).split(/\r?\n/)) {
    const line = stripBullet(raw);
    if (!line) { finish(); continue; }
    const bulleted = BULLET.test(raw);
    const indent = indentOf(raw);

    const pipe = line.split(/\s+\|\s+/);
    if (pipe.length === 2) {
      const v = parseVerseLine(pipe[1]) || parseReferenceLine(pipe[1]);
      if (v) {
        finish();
        if (prompt) skipped.push(`${prompt.text} (no reference below it)`);
        prompt = null;
        current = { prompt: cleanText(pipe[0]), ...v, promptIndent: indent };
        continue;
      }
    }

    const v = parseVerseLine(line) || parseReferenceLine(line);
    if (v) {
      finish();
      if (prompt) {
        current = { prompt: prompt.text, ...v, promptIndent: prompt.indent };
        prompt = null;
      } else {
        skipped.push(`${v.reference} (no prompt line above it)`);
      }
      continue;
    }

    // Plain text: more of the current verse, or the next prompt.
    const continues = current && (!current.text || (!bulleted && indent > current.promptIndent));
    if (continues) {
      current.text = `${current.text} ${line}`.trim();
    } else {
      finish();
      setPrompt(line, indent);
    }
  }
  finish();
  if (prompt) skipped.push(`${prompt.text} (no reference below it)`);
  return { verses, skipped };
}

/** The "back" text used for verse items in lists, search and CSV. */
export function verseBack({ reference, translation, text }) {
  return `${reference}${translation ? ` ${translation}` : ''}\n${text}`;
}

// ---------------------------------------------------------------- Bible order

export const BOOKS = [
  'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth',
  '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra', 'Nehemiah',
  'Esther', 'Job', 'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Songs', 'Isaiah', 'Jeremiah',
  'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos', 'Obadiah', 'Jonah', 'Micah', 'Nahum',
  'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi',
  'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians', '2 Corinthians', 'Galatians',
  'Ephesians', 'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians', '1 Timothy',
  '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James', '1 Peter', '2 Peter', '1 John', '2 John',
  '3 John', 'Jude', 'Revelation',
];

/** Number of chapters in each book, same order as BOOKS. */
export const CHAPTERS = [
  50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150, 31, 12, 8, 66, 52, 5, 48, 12,
  14, 3, 9, 1, 4, 7, 3, 3, 3, 2, 14, 4,
  28, 16, 24, 21, 28, 16, 16, 13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5, 3, 5, 1, 1, 1, 22,
];

/** Short labels for the book grid, same order as BOOKS. */
export const BOOK_ABBR = [
  'GEN', 'EX', 'LEV', 'NUM', 'DEU', 'JOS', 'JDG', 'RTH', '1SA', '2SA', '1KI', '2KI', '1CH', '2CH', 'EZR', 'NEH',
  'EST', 'JOB', 'PSA', 'PRV', 'ECC', 'SOS', 'ISA', 'JER', 'LAM', 'EZE', 'DAN', 'HOS', 'JOE', 'AMO', 'OBD', 'JON',
  'MIC', 'NAH', 'HAB', 'ZEP', 'HAG', 'ZEC', 'MAL',
  'MAT', 'MRK', 'LUK', 'JN', 'ACT', 'ROM', '1CO', '2CO', 'GAL', 'EPH', 'PHP', 'COL', '1TH', '2TH', '1TI', '2TI',
  'TIT', 'PHM', 'HEB', 'JAM', '1PE', '2PE', '1JN', '2JN', '3JN', 'JUD', 'REV',
];

/**
 * Colour group of each book (0-4), used to colour the book grid.
 * Old Testament: law, history, wisdom, major prophets, minor prophets.
 * New Testament: gospels, Acts, Paul's letters to churches, letters to people, general letters.
 */
export function bookGroup(index) {
  const starts = index < 39 ? [0, 5, 17, 22, 27] : [39, 43, 44, 53, 57];
  let g = 0;
  starts.forEach((start, i) => { if (index >= start) g = i; });
  return g;
}

// Other names and common abbreviations, mapped to the names above.
const ALIASES = {
  gen: 'Genesis', ge: 'Genesis', gn: 'Genesis', ex: 'Exodus', exod: 'Exodus', exo: 'Exodus',
  lev: 'Leviticus', le: 'Leviticus', lv: 'Leviticus', num: 'Numbers', nu: 'Numbers', nm: 'Numbers',
  deut: 'Deuteronomy', dt: 'Deuteronomy', de: 'Deuteronomy', josh: 'Joshua', jos: 'Joshua',
  judg: 'Judges', jdg: 'Judges', jg: 'Judges', ru: 'Ruth', rth: 'Ruth',
  sam: 'Samuel', sa: 'Samuel', kgs: 'Kings', ki: 'Kings', kin: 'Kings', chr: 'Chronicles', chron: 'Chronicles', ch: 'Chronicles',
  ezr: 'Ezra', neh: 'Nehemiah', ne: 'Nehemiah', est: 'Esther', esth: 'Esther', jb: 'Job',
  ps: 'Psalms', psa: 'Psalms', psalm: 'Psalms', pss: 'Psalms', psm: 'Psalms',
  prov: 'Proverbs', pro: 'Proverbs', prv: 'Proverbs', pr: 'Proverbs',
  eccl: 'Ecclesiastes', ecc: 'Ecclesiastes', eccles: 'Ecclesiastes', ec: 'Ecclesiastes', qoh: 'Ecclesiastes',
  song: 'Song of Songs', 'song of solomon': 'Song of Songs', sos: 'Song of Songs', ss: 'Song of Songs',
  canticles: 'Song of Songs', 'song of sol': 'Song of Songs',
  isa: 'Isaiah', is: 'Isaiah', jer: 'Jeremiah', je: 'Jeremiah', lam: 'Lamentations', la: 'Lamentations',
  ezek: 'Ezekiel', eze: 'Ezekiel', ezk: 'Ezekiel', dan: 'Daniel', da: 'Daniel', dn: 'Daniel',
  hos: 'Hosea', ho: 'Hosea', joe: 'Joel', jl: 'Joel', am: 'Amos', obad: 'Obadiah', ob: 'Obadiah',
  jon: 'Jonah', jnh: 'Jonah', mic: 'Micah', mi: 'Micah', nah: 'Nahum', na: 'Nahum',
  hab: 'Habakkuk', hb: 'Habakkuk', zeph: 'Zephaniah', zep: 'Zephaniah', hag: 'Haggai', hg: 'Haggai',
  zech: 'Zechariah', zec: 'Zechariah', mal: 'Malachi',
  matt: 'Matthew', mt: 'Matthew', mat: 'Matthew', mk: 'Mark', mrk: 'Mark', mar: 'Mark',
  lk: 'Luke', luk: 'Luke', jn: 'John', jhn: 'John', joh: 'John', ac: 'Acts', act: 'Acts',
  rom: 'Romans', ro: 'Romans', rm: 'Romans', cor: 'Corinthians', co: 'Corinthians',
  gal: 'Galatians', ga: 'Galatians', eph: 'Ephesians', ephes: 'Ephesians',
  phil: 'Philippians', php: 'Philippians', pp: 'Philippians', col: 'Colossians',
  thess: 'Thessalonians', th: 'Thessalonians', thes: 'Thessalonians', tim: 'Timothy', ti: 'Timothy',
  tit: 'Titus', philem: 'Philemon', phm: 'Philemon', phlm: 'Philemon', heb: 'Hebrews',
  jas: 'James', jm: 'James', jam: 'James', pet: 'Peter', pe: 'Peter', pt: 'Peter',
  jud: 'Jude', jd: 'Jude', rev: 'Revelation', re: 'Revelation', revelations: 'Revelation', apoc: 'Revelation',
};

const ROMAN = { i: '1', ii: '2', iii: '3', first: '1', second: '2', third: '3', '1st': '1', '2nd': '2', '3rd': '3' };

/** Index (0-65) of a book name or abbreviation in Protestant canonical order, or -1. */
export function bookIndex(name) {
  let s = String(name).toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  let num = '';
  // "1 John", "1John", "I John", "First John" (Roman numerals and words need a space)
  const m = s.match(/^(?:(i{1,3}|first|second|third|1st|2nd|3rd)\s+|([1-3])\s*)(.+)$/);
  if (m) {
    num = m[2] || ROMAN[m[1]];
    s = m[3];
  }
  const exact = BOOKS.findIndex((b) => b.toLowerCase() === (num ? `${num} ${s}` : s));
  if (exact >= 0) return exact;
  const base = ALIASES[s] || BOOKS.find((b) => b.toLowerCase() === s) ||
    // Plural / singular forms such as "Corinthian", "Psalm"
    BOOKS.map((b) => b.replace(/^[1-3] /, '')).find((b) => b.toLowerCase() === s || b.toLowerCase() === `${s}s`);
  if (!base) return -1;
  return BOOKS.findIndex((b) => b === (num ? `${num} ${base}` : base));
}

/** Split "1 John 3:16-18" into { book, bookIndex, chapter, verse }. */
export function parseReference(ref) {
  const m = String(ref).trim().match(/^(.+?)\s*(\d+)(?::(\d+))?/);
  if (!m) return { book: ref, bookIndex: -1, chapter: 0, verse: 0 };
  // "1 John 3:16": the leading "1" belongs to the book, not the chapter.
  let book = m[1];
  let rest = String(ref).trim().slice(book.length).trim();
  if (/^[1-3]$/.test(book.trim()) || !book.trim()) {
    const again = String(ref).trim().match(/^([1-3]\s*[A-Za-z][A-Za-z .]*?)\s*(\d+)(?::(\d+))?/);
    if (again) { book = again[1]; rest = String(ref).trim().slice(book.length).trim(); }
  }
  const cv = rest.match(/^(\d+)(?::(\d+))?/) || [];
  const idx = bookIndex(book);
  // One-chapter books are often cited without a chapter: "Jude 24" means Jude 1:24.
  if (idx >= 0 && CHAPTERS[idx] === 1 && cv[1] && !cv[2]) {
    return { book: book.trim(), bookIndex: idx, chapter: 1, verse: Number(cv[1]) };
  }
  return {
    book: book.trim(),
    bookIndex: idx,
    chapter: Number(cv[1] || 0),
    verse: Number(cv[2] || 0),
  };
}

/** Compare two references in Bible order (unknown books go last, alphabetically). */
export function compareReferences(a, b) {
  const pa = parseReference(a);
  const pb = parseReference(b);
  const ia = pa.bookIndex < 0 ? 999 : pa.bookIndex;
  const ib = pb.bookIndex < 0 ? 999 : pb.bookIndex;
  return ia - ib || (ia === 999 && pa.book.localeCompare(pb.book)) ||
    pa.chapter - pb.chapter || pa.verse - pb.verse || String(a).localeCompare(String(b));
}

/** Unique references in Bible order. */
export function sortReferences(refs) {
  return [...new Set(refs.map((r) => String(r).replace(/\s+/g, ' ').trim()).filter(Boolean))].sort(compareReferences);
}
