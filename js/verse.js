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
const REF = String.raw`((?:[1-3]\s*)?[A-Za-z][A-Za-z .']*?\s+\d+:\d+(?:\s*[-–]\s*\d+(?::\d+)?)?)`;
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

const stripBullet = (line) => line.replace(/^\s*(?:[*•\-–]|\d+[.)])\s+/, '').trim();

/**
 * Parse a pasted list. Each verse line (reference, translation, text) is paired
 * with the non-verse line before it, which becomes the prompt:
 *
 *   * Jesus my armor
 *      * Romans 13:14 NIV Rather, clothe yourselves ...
 *
 * A single line "Prompt | Romans 13:14 NIV text" also works.
 */
export function parseVerseList(text) {
  const verses = [];
  const skipped = [];
  let prompt = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = stripBullet(raw);
    if (!line) continue;
    const pipe = line.split(/\s+\|\s+/);
    if (pipe.length === 2) {
      const v = parseVerseLine(pipe[1]);
      if (v) {
        if (prompt) skipped.push(prompt);
        verses.push({ prompt: cleanText(pipe[0]), ...v });
        prompt = null;
        continue;
      }
    }
    const v = parseVerseLine(line);
    if (v && prompt) {
      verses.push({ prompt, ...v });
      prompt = null;
    } else if (v) {
      skipped.push(`${line} (no prompt line above it)`);
    } else {
      if (prompt) skipped.push(prompt);
      prompt = cleanText(line);
    }
  }
  if (prompt) skipped.push(prompt);
  return { verses, skipped };
}

/** The "back" text used for verse items in lists, search and CSV. */
export function verseBack({ reference, translation, text }) {
  return `${reference}${translation ? ` ${translation}` : ''}\n${text}`;
}
