import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hintFor, parseVerseLine, parseVerseList, cleanText, verseBack } from '../js/verse.js';

test('hint keeps first letters, capitals and punctuation', () => {
  assert.equal(
    hintFor('Rather, clothe yourselves with the Lord Jesus Christ, and do not think about how to gratify the desires of the flesh.'),
    'R, c y w t L J C, a d n t a h t g t d o t f.',
  );
  assert.equal(hintFor('You haven’t done this before. Ask, using my name'), 'Y h d t b. A, u m n');
  assert.equal(hintFor('“Come,” he said—“follow me!”'), '“C,” h s—“f m!”');
  assert.equal(hintFor('long-suffering love'), 'l-s l');
  assert.equal(hintFor('[31] But those who [[trust]] in'), 'B t w t i');
});

test('cleanText strips wiki links and verse numbers', () => {
  assert.equal(cleanText('[[John 16]]:24 NLT [24] You haven’t'), 'John 16:24 NLT You haven’t');
});

test('parseVerseLine reads reference, translation and text', () => {
  assert.deepEqual(parseVerseLine('Isaiah 40:31 NLT But those who trust'), {
    reference: 'Isaiah 40:31', translation: 'NLT', text: 'But those who trust',
  });
  assert.deepEqual(parseVerseLine('1 John 3:16-18 (ESV) By this we know love'), {
    reference: '1 John 3:16-18', translation: 'ESV', text: 'By this we know love',
  });
  assert.deepEqual(parseVerseLine('Psalm 23:1 The Lord is my shepherd'), {
    reference: 'Psalm 23:1', translation: '', text: 'The Lord is my shepherd',
  });
  assert.equal(parseVerseLine('Jesus my armor'), null);
});

test('parseVerseList reads the bullet-list format', () => {
  const { verses, skipped } = parseVerseList(readFileSync(new URL('../decks/memory-verses.txt', import.meta.url), 'utf8'));
  assert.deepEqual(skipped, []);
  assert.deepEqual(verses.map((v) => [v.prompt, v.reference, v.translation]), [
    ['Jesus my armor', 'Romans 13:14', 'NIV'],
    ['Assurance of Answered Prayer', 'John 16:24', 'NLT'],
    ['Assurance of Reinvigoration', 'Isaiah 40:31', 'NLT'],
  ]);
  assert.ok(verses[1].text.startsWith('You haven’t done this before.'));
});

test('parseVerseList accepts one-line "prompt | verse" and reports leftovers', () => {
  const { verses, skipped } = parseVerseList('Shepherd | Psalm 23:1 NIV The Lord is my shepherd\nDangling prompt');
  assert.equal(verses.length, 1);
  assert.equal(verses[0].prompt, 'Shepherd');
  assert.deepEqual(skipped, ['Dangling prompt (no reference below it)']);
});

test('verseBack', () => {
  assert.equal(verseBack({ reference: 'John 3:16', translation: 'NIV', text: 'For God' }), 'John 3:16 NIV\nFor God');
});

import { sortReferences, bookIndex, BOOKS, parseReference } from '../js/verse.js';

test('every book name maps to its own position', () => {
  assert.equal(BOOKS.length, 66);
  BOOKS.forEach((b, i) => assert.equal(bookIndex(b), i, b));
});

test('abbreviations and numbered-book spellings', () => {
  assert.equal(bookIndex('Isaiah'), bookIndex('Isa'));
  assert.equal(bookIndex('Ps'), bookIndex('Psalms'));
  assert.equal(bookIndex('Psalm'), bookIndex('Psalms'));
  assert.equal(bookIndex('Song of Solomon'), bookIndex('Song of Songs'));
  for (const s of ['1 John', '1John', 'I John', 'First John', '1 Jn']) assert.equal(bookIndex(s), bookIndex('1 John'), s);
  assert.equal(bookIndex('II Tim.'), bookIndex('2 Timothy'));
  assert.equal(bookIndex('Tobit'), -1);
  assert.deepEqual(parseReference('1 John 3:16-18'), { book: '1 John', bookIndex: 61, chapter: 3, verse: 16 });
});

test('sortReferences orders by book, chapter, verse and removes duplicates', () => {
  assert.deepEqual(
    sortReferences(['Romans 13:14', 'John 16:24', 'Isaiah 40:31', 'Romans 8:28', 'John 3:16', 'Gen 1:1', '1 John 1:9', 'John 3:16', 'Psalm 119:11', 'Ps 23:1', 'Tobit 1:1']),
    ['Gen 1:1', 'Ps 23:1', 'Psalm 119:11', 'Isaiah 40:31', 'John 3:16', 'John 16:24', 'Romans 8:28', 'Romans 13:14', '1 John 1:9', 'Tobit 1:1'],
  );
});

import { CHAPTERS, BOOK_ABBR, bookGroup } from '../js/verse.js';

test('book data lines up', () => {
  assert.equal(CHAPTERS.length, 66);
  assert.equal(BOOK_ABBR.length, 66);
  assert.equal(CHAPTERS.reduce((a, b) => a + b), 1189);
  assert.equal(CHAPTERS[bookIndex('Psalms')], 150);
  assert.equal(BOOK_ABBR[bookIndex('1 Corinthians')], '1CO');
  assert.equal(bookGroup(bookIndex('Genesis')), 0);
  assert.equal(bookGroup(bookIndex('Joshua')), 1);
  assert.equal(bookGroup(bookIndex('Romans')), 2);
  assert.equal(bookGroup(bookIndex('Revelation')), 4);
});

test('one-chapter books can be cited without a chapter', () => {
  assert.deepEqual(parseReference('Jude 24'), { book: 'Jude', bookIndex: 64, chapter: 1, verse: 24 });
  assert.deepEqual(parseReference('Jude 1:24'), { book: 'Jude', bookIndex: 64, chapter: 1, verse: 24 });
  assert.deepEqual(parseVerseLine('3 John 4 NIV I have no greater joy'), { reference: '3 John 4', translation: 'NIV', text: 'I have no greater joy' });
  assert.equal(parseVerseLine('Top 10 verses about love'), null);
});

test('passages: reference on its own line, text below, stray prompt skipped', () => {
  const input = [
    '-  Assurance of Sanctification',
    '    - Romans 5:8-9 NIV ',
    '      But God demonstrates his own love for us in this: While we were still sinners, Christ died for us. [9] Since we have now been justified by his blood, how much more shall we be saved from God’s wrath through him!',
    '- assurance of victory',
  ].join('\n');
  const { verses, skipped } = parseVerseList(input);
  assert.equal(verses.length, 1);
  assert.equal(verses[0].prompt, 'Assurance of Sanctification');
  assert.equal(verses[0].reference, 'Romans 5:8-9');
  assert.equal(verses[0].translation, 'NIV');
  assert.ok(verses[0].text.startsWith('But God demonstrates'));
  assert.ok(verses[0].text.includes('for us. Since we have'));
  assert.deepEqual(skipped, ['assurance of victory (no reference below it)']);
  assert.deepEqual(parseReference('Romans 5:8-9'), { book: 'Romans', bookIndex: 44, chapter: 5, verse: 8 });
});

test('passages: text over several lines, mixed with single-line verses', () => {
  const input = [
    '* One',
    '   * John 3:16-17 ESV For God so loved the world,',
    '     that he gave his only Son.',
    '     For God did not send his Son into the world to condemn the world.',
    '* Two',
    '   * Psalm 23:1-2 KJV',
    '',
    '* Three',
    '   * Isaiah 40:31 NLT But those who trust in the Lord will find new strength.',
  ].join('\n');
  const { verses, skipped } = parseVerseList(input);
  assert.deepEqual(verses.map((v) => v.prompt), ['One', 'Three']);
  assert.equal(verses[0].text, 'For God so loved the world, that he gave his only Son. For God did not send his Son into the world to condemn the world.');
  assert.deepEqual(skipped, ['Psalm 23:1-2 (no verse text)']);
});
