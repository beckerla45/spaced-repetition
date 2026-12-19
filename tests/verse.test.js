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
  assert.deepEqual(skipped, ['Dangling prompt']);
});

test('verseBack', () => {
  assert.equal(verseBack({ reference: 'John 3:16', translation: 'NIV', text: 'For God' }), 'John 3:16 NIV\nFor God');
});
