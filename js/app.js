// User interface. Talks to db.js for storage and scheduler.js for the
// expanding-interval logic.

import * as db from './db.js';
import {
  DAY_MS, GRADES, newSchedule, nextInterval, review, errorRate, progress, status, isDue, formatInterval,
} from './scheduler.js';
import { mergeSnapshots, isSnapshot, parseBulk } from './merge.js';
import { getSyncConfig, setSyncConfig, syncNow } from './sync.js';
import {
  hintFor, parseVerseList, verseBack, cleanText, sortReferences, parseReference, compareReferences,
  BOOKS, BOOK_ABBR, CHAPTERS, bookGroup,
} from './verse.js';

export const APP_VERSION = '0.4.0';
const LEARN_AHEAD_MS = 20 * 60 * 1000; // show "Again" items early when nothing else is left

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}

function toast(text, ms = 2500) {
  const t = $('toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}

function setMsg(id, text, isError = false) {
  const m = $(id);
  m.textContent = text;
  m.classList.toggle('error', isError);
}

const startOfDay = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
const parseTags = (s) => s.split(',').map((t) => t.trim()).filter(Boolean);

function dueLabel(item, now = Date.now()) {
  if (!item.reviews) return 'new';
  const diff = item.due - now;
  if (diff <= 0) return 'due now';
  if (diff < 60 * 60 * 1000) return `in ${Math.ceil(diff / 60000)}m`;
  const days = Math.round((startOfDay(item.due) - startOfDay(now)) / DAY_MS);
  if (days === 0) return 'later today';
  if (days === 1) return 'due tomorrow';
  return `due ${fmtDate(item.due)}`;
}

// ---------------------------------------------------------------- state

const state = {
  items: [],
  view: 'review',
  newToday: 0,
  newLimit: 20,
  current: null,
  shownAt: 0,
  reviewAhead: false,
  undo: null,
  autoSync: false,
  hintUsed: false,
  nav: { pane: 'book', book: null, chapter: null }, // book: index into BOOKS, or the name of an unrecognised book
};

async function loadItems() {
  state.items = await db.allItems();
  const today = startOfDay();
  const reviews = await db.allReviews();
  state.newToday = reviews.filter((r) => r.wasNew && r.ts >= today).length;
  refreshDecks();
  updateBadge();
}

function decks() {
  return [...new Set(state.items.map((i) => i.deck || 'General'))].sort();
}

function refreshDecks() {
  const list = decks();
  $('deck-list').replaceChildren(...list.map((d) => el('option', { value: d })));
  for (const id of ['review-deck', 'lib-deck']) {
    const sel = $(id);
    const prev = sel.value;
    sel.replaceChildren(el('option', { value: '' }, 'All decks'), ...list.map((d) => el('option', { value: d }, d)));
    if (list.includes(prev)) sel.value = prev;
  }
}

function inDeck(item, deck) {
  return !deck || (item.deck || 'General') === deck;
}

// ---------------------------------------------------------------- review

function reviewQueue(now = Date.now()) {
  const deck = $('review-deck').value;
  const active = state.items.filter((i) => !i.suspended && inDeck(i, deck));
  const due = active.filter((i) => i.reviews > 0 && isDue(i, now)).sort((a, b) => a.due - b.due);
  const newLeft = Math.max(0, state.newLimit - state.newToday);
  const fresh = active.filter((i) => !i.reviews).sort((a, b) => a.createdAt - b.createdAt).slice(0, newLeft);
  const soon = active
    .filter((i) => i.reviews > 0 && i.due > now && i.due <= now + LEARN_AHEAD_MS)
    .sort((a, b) => a.due - b.due);
  let ahead = [];
  if (state.reviewAhead) ahead = active.filter((i) => i.reviews > 0 && i.due > now).sort((a, b) => a.due - b.due);
  return { due, fresh, soon, ahead };
}

function updateBadge() {
  const { due, fresh } = reviewQueue();
  $('due-badge').textContent = `${due.length + fresh.length} due`;
}

function pickNext() {
  const { due, fresh, soon, ahead } = reviewQueue();
  return due[0] || fresh[0] || soon[0] || ahead[0] || null;
}

function renderReview(forced = null) {
  const { due, fresh } = reviewQueue();
  $('review-counts').textContent = `${due.length} to review · ${fresh.length} new`;
  updateBadge();
  const item = forced || pickNext();
  state.current = item;
  $('undo').classList.toggle('hidden', !state.undo);

  if (!item) {
    $('review-card').classList.add('hidden');
    $('review-actions').classList.add('hidden');
    $('review-empty').classList.remove('hidden');
    const deck = $('review-deck').value;
    const upcoming = state.items
      .filter((i) => !i.suspended && i.reviews > 0 && inDeck(i, deck))
      .sort((a, b) => a.due - b.due)[0];
    if (!state.items.length) {
      $('review-next').textContent = 'Add some items in the Add tab to get started.';
    } else if (upcoming) {
      $('review-next').textContent = `Next review: ${new Date(upcoming.due).toLocaleString()}`;
    } else {
      $('review-next').textContent = state.newToday >= state.newLimit
        ? `You've reached today's limit of ${state.newLimit} new items.` : '';
    }
    $('review-ahead').classList.toggle('hidden', !upcoming);
    $('undo').classList.toggle('hidden', !state.undo);
    if (state.undo) $('review-actions').classList.remove('hidden');
    $('show-answer').classList.add('hidden');
    $('grade-buttons').classList.add('hidden');
    $('verse-start').classList.add('hidden');
    $('verse-grades').classList.add('hidden');
    return;
  }

  $('review-empty').classList.add('hidden');
  $('review-card').classList.remove('hidden');
  $('review-actions').classList.remove('hidden');
  $('card-deck').textContent = item.deck || 'General';
  $('card-status').textContent = `${status(item)}${item.reviews ? ` · ${item.reviews} reviews · ${pct(errorRate(item))} errors` : ''}`;
  $('card-front').textContent = item.front;
  $('card-back').textContent = item.back;
  $('card-notes').textContent = item.notes || '';
  $('card-back-wrap').classList.add('hidden');
  const verse = item.type === 'verse';
  state.hintUsed = false;
  $('card-instruction').classList.toggle('hidden', !verse);
  $('card-hint').classList.add('hidden');
  $('card-ref').classList.toggle('hidden', !verse);
  if (verse) {
    $('card-ref').textContent = `${item.reference}${item.translation ? ` ${item.translation}` : ''}`;
    $('card-back').textContent = item.text;
    $('card-hint').textContent = hintFor(item.text);
  }
  $('show-answer').classList.toggle('hidden', verse);
  $('verse-start').classList.toggle('hidden', !verse);
  $('verse-hint').disabled = false;
  $('grade-buttons').classList.add('hidden');
  $('verse-grades').classList.add('hidden');
  document.querySelectorAll('#grade-buttons .grade').forEach((b) => {
    b.querySelector('small').textContent = formatInterval(nextInterval(item, Number(b.dataset.grade)));
  });
  state.shownAt = Date.now();
}

function showHint() {
  if (!state.current || state.current.type !== 'verse') return;
  state.hintUsed = true;
  $('card-hint').classList.remove('hidden');
  $('verse-hint').disabled = true;
  $('verse-know').innerHTML = 'Show answer <kbd>Space</kbd>';
}

function revealVerse() {
  const item = state.current;
  $('card-back-wrap').classList.remove('hidden');
  $('verse-start').classList.add('hidden');
  $('verse-grades').classList.remove('hidden');
  $('verse-know').innerHTML = 'I know it <kbd>Space</kbd>';
  const got = state.hintUsed ? GRADES.HARD : GRADES.GOOD;
  $('verse-got').firstChild.textContent = state.hintUsed ? 'Got it with hint' : 'Got it';
  $('verse-got').querySelector('small').textContent = formatInterval(nextInterval(item, got));
  $('verse-missed').querySelector('small').textContent = formatInterval(0);
}

function showAnswer() {
  if (!state.current) return;
  if (state.current.type === 'verse') return revealVerse();
  $('card-back-wrap').classList.remove('hidden');
  $('show-answer').classList.add('hidden');
  $('grade-buttons').classList.remove('hidden');
}

function answering() {
  return !$('grade-buttons').classList.contains('hidden') || !$('verse-grades').classList.contains('hidden');
}

async function grade(g) {
  const item = state.current;
  if (!item || !answering()) return;
  const now = Date.now();
  const { item: updated, log } = review(item, g, now, now - state.shownAt);
  if (item.type === 'verse') {
    log.hintUsed = state.hintUsed;
    if (state.hintUsed) updated.hints = (item.hints || 0) + 1;
  }
  const entry = await db.saveReview(updated, log);
  state.undo = { before: item, reviewId: entry.id, wasNew: log.wasNew };
  if (log.wasNew) state.newToday++;
  state.items = state.items.map((i) => (i.id === item.id ? updated : i));
  renderReview();
  scheduleAutoSync();
}

async function undoLast() {
  if (!state.undo) return;
  const { before, reviewId, wasNew } = state.undo;
  await db.putItem(before);
  await db.deleteReview(reviewId);
  if (wasNew) state.newToday--;
  state.items = state.items.map((i) => (i.id === before.id ? before : i));
  state.undo = null;
  renderReview(before); // show the restored item again
}

// ---------------------------------------------------------------- add

function makeItem({ front, back, notes = '', deck = '', tags = [], type = 'basic', reference, translation, text }) {
  const now = Date.now();
  const verse = type === 'verse' ? { reference, translation, text, hints: 0 } : {};
  return {
    id: db.newId(),
    type,
    ...verse,
    front, back: type === 'verse' ? verseBack({ reference, translation, text }) : back, notes,
    deck: deck.trim() || 'General',
    tags,
    createdAt: now,
    updatedAt: now,
    suspended: false,
    ...newSchedule(now),
  };
}

async function addItems(list) {
  const items = list.map(makeItem);
  await db.putItems(items);
  state.items.push(...items);
  refreshDecks();
  updateBadge();
  scheduleAutoSync();
  return items.length;
}

async function onAddSubmit(e) {
  e.preventDefault();
  const front = $('add-front').value.trim();
  const back = $('add-back').value.trim();
  if (!front || !back) return;
  const base = { notes: $('add-notes').value.trim(), deck: $('add-deck').value, tags: parseTags($('add-tags').value) };
  const list = [{ front, back, ...base }];
  if ($('add-reverse').checked) list.push({ front: back, back: front, ...base });
  const n = await addItems(list);
  setMsg('add-msg', `Added ${n} item${n > 1 ? 's' : ''}.`);
  $('add-front').value = '';
  $('add-back').value = '';
  $('add-notes').value = '';
  $('add-front').focus();
}

async function onVerseSubmit(e) {
  e.preventDefault();
  const v = {
    type: 'verse',
    front: cleanText($('verse-prompt').value),
    reference: cleanText($('verse-ref').value),
    translation: cleanText($('verse-trans').value).toUpperCase(),
    text: cleanText($('verse-text').value),
    deck: $('verse-deck').value || 'Memory verses',
  };
  if (!v.front || !v.reference || !v.text) return;
  await addItems([v]);
  setMsg('verse-msg', `Added ${v.reference}.`);
  ['verse-prompt', 'verse-ref', 'verse-text'].forEach((id) => { $(id).value = ''; });
  $('verse-prompt').focus();
}

async function addVerseList(text, deck, msgId) {
  const { verses, skipped } = parseVerseList(text);
  if (!verses.length) {
    setMsg(msgId, 'No verses found. Each verse needs a prompt line, then a line starting with its reference.', true);
    return { added: 0, skipped };
  }
  const existing = new Set(state.items.filter((i) => i.type === 'verse').map((i) => `${i.front}|${i.reference}`));
  const fresh = verses.filter((v) => !existing.has(`${v.prompt}|${v.reference}`));
  await addItems(fresh.map((v) => ({ type: 'verse', front: v.prompt, ...v, deck: deck || 'Memory verses' })));
  const dupes = verses.length - fresh.length;
  setMsg(msgId, `Added ${fresh.length} verse${fresh.length === 1 ? '' : 's'}.` +
    (dupes ? ` ${dupes} already in your library.` : '') +
    (skipped.length ? ` Couldn't read: ${skipped.join('; ')}` : ''), skipped.length > 0 && !fresh.length);
  return { added: fresh.length, skipped };
}

async function onVerseBulkAdd() {
  const { added, skipped } = await addVerseList($('verse-bulk').value, $('verse-bulk-deck').value, 'verse-bulk-msg');
  if (added && !skipped.length) $('verse-bulk').value = '';
}

async function onStarterVerses() {
  try {
    const res = await fetch('decks/memory-verses.txt');
    if (!res.ok) throw new Error(res.statusText);
    await addVerseList(await res.text(), 'Memory verses', 'verse-bulk-msg');
  } catch (err) {
    setMsg('verse-bulk-msg', `Could not load the starter verses: ${err.message}`, true);
  }
}

function showAddType(type) {
  document.querySelectorAll('[data-addtype]').forEach((b) => b.classList.toggle('active', b.dataset.addtype === type));
  $('add-verse-section').classList.toggle('hidden', type !== 'verse');
  $('add-basic-section').classList.toggle('hidden', type !== 'basic');
}

async function onBulkAdd() {
  const { items, skipped } = parseBulk($('bulk-text').value);
  if (!items.length) return setMsg('bulk-msg', 'No lines with a separator found.', true);
  const deck = $('bulk-deck').value;
  const n = await addItems(items.map((i) => ({ ...i, deck })));
  $('bulk-text').value = skipped.join('\n');
  setMsg('bulk-msg', `Added ${n} items.${skipped.length ? ` ${skipped.length} lines had no separator and were left in the box.` : ''}`);
}

// ---------------------------------------------------------------- library

function itemRow(item, onClick) {
  const st = item.suspended ? 'suspended' : status(item);
  return el('li', { onclick: onClick },
    el('div', { class: 'q' }, item.front),
    el('div', { class: 'a' }, item.type === 'verse' ? `${item.reference} ${item.translation || ''}`.trim() : item.back),
    el('div', { class: 'facts' },
      el('span', { class: `pill ${st}` }, st),
      el('span', {}, item.deck || 'General'),
      el('span', {}, dueLabel(item)),
      el('span', {}, `interval ${item.interval ? formatInterval(item.interval) : '–'}`),
      el('span', {}, `${item.reviews || 0} reviews`),
      el('span', {}, `errors ${pct(errorRate(item))}`),
      item.type === 'verse' ? el('span', {}, `hints ${item.hints || 0}`) : null,
    ),
    el('div', { class: 'progress', title: 'Progress to mastered' }, el('span', { style: `width:${progress(item) * 100}%` })),
  );
}

function renderLibrary() {
  const q = $('lib-search').value.trim().toLowerCase();
  const deck = $('lib-deck').value;
  const sort = $('lib-sort').value;
  let list = state.items.filter((i) => inDeck(i, deck));
  if (q) {
    list = list.filter((i) =>
      [i.front, i.back, i.notes, (i.tags || []).join(' ')].join(' ').toLowerCase().includes(q));
  }
  const sorters = {
    due: (a, b) => a.due - b.due,
    error: (a, b) => (errorRate(b) ?? -1) - (errorRate(a) ?? -1),
    interval: (a, b) => b.interval - a.interval,
    created: (a, b) => b.createdAt - a.createdAt,
    alpha: (a, b) => a.front.localeCompare(b.front),
  };
  list.sort(sorters[sort]);
  $('lib-count').textContent = `${list.length} of ${state.items.length} items`;
  const shown = list.slice(0, 500);
  $('lib-list').replaceChildren(...shown.map((i) => itemRow(i, () => openEditor(i.id))));
}

let editingId = null;

async function openEditor(id) {
  const item = state.items.find((i) => i.id === id);
  if (!item) return;
  editingId = id;
  $('edit-front').value = item.front;
  const verse = item.type === 'verse';
  $('edit-verse-fields').classList.toggle('hidden', !verse);
  $('edit-back-label').classList.toggle('hidden', verse);
  $('edit-back').value = item.back;
  $('edit-ref').value = item.reference || '';
  $('edit-trans').value = item.translation || '';
  $('edit-text').value = item.text || '';
  $('edit-notes').value = item.notes || '';
  $('edit-deck').value = item.deck || 'General';
  $('edit-tags').value = (item.tags || []).join(', ');
  $('edit-suspended').checked = !!item.suspended;
  const reviews = await db.reviewsForItem(id);
  const last = reviews.sort((a, b) => b.ts - a.ts).slice(0, 10)
    .map((r) => ['Again', 'Hard', 'Good', 'Easy'][r.grade][0]).join(' ');
  $('edit-stats').textContent =
    `Added ${fmtDate(item.createdAt)} · ${item.reviews || 0} reviews · ${item.lapses || 0} lapses · ` +
    `error rate ${pct(errorRate(item))} · interval ${item.interval ? formatInterval(item.interval) : '–'} · ` +
    `ease ${item.ease} · ${dueLabel(item)}${verse ? ` · hints used ${item.hints || 0}` : ''}` +
    `${last ? ` · recent answers (newest first): ${last}` : ''}`;
  $('edit-dialog').showModal();
}

async function saveEdit(changes) {
  const item = state.items.find((i) => i.id === editingId);
  if (!item) return;
  const updated = { ...item, ...changes, updatedAt: Date.now() };
  await db.putItem(updated);
  state.items = state.items.map((i) => (i.id === updated.id ? updated : i));
  refreshDecks();
  renderCurrentView();
  scheduleAutoSync();
}

// ---------------------------------------------------------------- verses

function verseIndex() {
  // Map: book key -> chapter -> [items]. The key is the BOOKS index, or the book name if unrecognised.
  const map = new Map();
  for (const item of state.items) {
    if (item.type !== 'verse') continue;
    const p = parseReference(item.reference);
    const key = p.bookIndex >= 0 ? p.bookIndex : p.book;
    if (!map.has(key)) map.set(key, new Map());
    const chapters = map.get(key);
    if (!chapters.has(p.chapter)) chapters.set(p.chapter, []);
    chapters.get(p.chapter).push(item);
  }
  return map;
}

const bookName = (key) => (typeof key === 'number' ? BOOKS[key] : key);
const countIn = (chapters) => [...chapters.values()].reduce((n, list) => n + list.length, 0);

function navTo(pane, changes = {}) {
  Object.assign(state.nav, changes, { pane });
  renderVerses();
  window.scrollTo(0, 0);
}

function renderVerses() {
  const index = verseIndex();
  const nav = state.nav;
  const verses = state.items.filter((i) => i.type === 'verse');
  if (nav.book != null && !index.has(nav.book)) Object.assign(nav, { pane: 'book', book: null, chapter: null });
  if (nav.chapter != null && !index.get(nav.book)?.has(nav.chapter)) Object.assign(nav, { pane: nav.pane === 'verses' ? 'chapter' : nav.pane, chapter: null });

  $('refs-count').textContent = verses.length
    ? `${verses.length} verse${verses.length === 1 ? '' : 's'}`
    : 'No verses yet. Add some in the Add tab.';
  $('nav-crumb').textContent = nav.book == null ? 'Bible'
    : `${bookName(nav.book)}${nav.chapter != null && nav.chapter > 0 ? ` ${nav.chapter}` : ''}`;
  document.querySelectorAll('[data-nav]').forEach((b) => {
    b.classList.toggle('active', b.dataset.nav === nav.pane);
    b.disabled = (b.dataset.nav === 'chapter' && nav.book == null) || (b.dataset.nav === 'verses' && nav.chapter == null);
  });
  ['book', 'chapter', 'verses', 'all'].forEach((p) => $(`nav-${p}`).classList.toggle('hidden', p !== nav.pane));

  if (nav.pane === 'book') {
    const bookButton = (i) => {
      const chapters = index.get(i);
      const n = chapters ? countIn(chapters) : 0;
      return el('button', {
        type: 'button',
        class: `g${bookGroup(i)}${nav.book === i ? ' current' : ''}`,
        title: `${BOOKS[i]}${n ? ` (${n})` : ''}`,
        'aria-label': `${BOOKS[i]}, ${n} verse${n === 1 ? '' : 's'}`,
        ...(n ? { onclick: () => navTo('chapter', { book: i, chapter: null }) } : { disabled: '' }),
      }, BOOK_ABBR[i], n ? el('span', { class: 'count' }, String(n)) : null);
    };
    $('nav-ot').replaceChildren(...BOOKS.slice(0, 39).map((_, i) => bookButton(i)));
    $('nav-nt').replaceChildren(...BOOKS.slice(39).map((_, i) => bookButton(i + 39)));
    const others = [...index.keys()].filter((k) => typeof k === 'string').sort();
    $('nav-other-wrap').classList.toggle('hidden', !others.length);
    $('nav-other').replaceChildren(...others.map((name) =>
      el('button', { type: 'button', onclick: () => navTo('chapter', { book: name, chapter: null }) }, name)));
  } else if (nav.pane === 'chapter') {
    const chapters = index.get(nav.book);
    $('nav-chapter-title').textContent = bookName(nav.book);
    const total = typeof nav.book === 'number' ? CHAPTERS[nav.book] : Math.max(0, ...chapters.keys());
    const nums = Array.from({ length: total }, (_, i) => i + 1);
    if (chapters.has(0)) nums.unshift(0); // references with no chapter number
    $('nav-chapters').replaceChildren(...nums.map((c) => {
      const n = chapters.get(c)?.length || 0;
      return el('button', {
        type: 'button',
        class: nav.chapter === c ? 'current' : '',
        'aria-label': `Chapter ${c}, ${n} verse${n === 1 ? '' : 's'}`,
        ...(n ? { onclick: () => navTo('verses', { chapter: c }) } : { disabled: '' }),
      }, c === 0 ? '?' : String(c), n > 1 ? el('span', { class: 'count' }, String(n)) : null);
    }));
  } else if (nav.pane === 'verses') {
    const list = [...index.get(nav.book).get(nav.chapter)]
      .sort((a, b) => compareReferences(a.reference, b.reference) || (a.translation || '').localeCompare(b.translation || ''));
    $('nav-verses-title').textContent = `${bookName(nav.book)}${nav.chapter ? ` ${nav.chapter}` : ''}`;
    $('nav-verse-list').replaceChildren(...list.map((i) => el('li', { onclick: () => openEditor(i.id) },
      el('div', { class: 'vref' }, `${i.reference}${i.translation ? ` ${i.translation}` : ''}`),
      el('div', { class: 'vprompt' }, i.front),
      el('div', { class: 'vtext' }, i.text))));
  } else {
    const refs = sortReferences(verses.map((i) => i.reference));
    $('refs-list').replaceChildren(...refs.map((r) => el('li', {}, r)));
    $('refs-list').classList.toggle('hidden', !refs.length);
  }
}

// ---------------------------------------------------------------- stats

function bars(container, values, labels) {
  const max = Math.max(1, ...values);
  container.replaceChildren(...values.map((v, i) =>
    el('div', { class: 'bar', style: `height:${(v / max) * 100}%`, title: `${labels[i]}: ${v}` },
      v ? el('b', {}, String(v)) : null,
      el('span', {}, labels[i]))));
}

async function renderStats() {
  const now = Date.now();
  const items = state.items;
  const reviews = await db.allReviews();
  const today = startOfDay(now);
  const reviewed = items.filter((i) => i.reviews);
  const totalReviews = reviewed.reduce((s, i) => s + i.reviews, 0);
  const totalCorrect = reviewed.reduce((s, i) => s + (i.correct || 0), 0);
  const todays = reviews.filter((r) => r.ts >= today);
  const counts = { new: 0, learning: 0, young: 0, mastered: 0 };
  items.forEach((i) => counts[status(i)]++);

  // Day streak: consecutive days (ending today or yesterday) with at least one review.
  const days = new Set(reviews.map((r) => startOfDay(r.ts)));
  let streak = 0;
  let d = days.has(today) ? today : today - DAY_MS;
  while (days.has(d)) { streak++; d = startOfDay(d - DAY_MS / 2); }

  const tiles = [
    ['Items', items.length],
    ['Due now', items.filter((i) => i.reviews && isDue(i, now)).length],
    ['Reviewed today', todays.length],
    ['Accuracy today', todays.length ? pct(todays.filter((r) => r.grade > 0).length / todays.length) : '–'],
    ['Overall accuracy', totalReviews ? pct(totalCorrect / totalReviews) : '–'],
    ['Day streak', streak],
    ['New', counts.new],
    ['Learning', counts.learning],
    ['Young', counts.young],
    ['Mastered', counts.mastered],
  ];
  $('stats-tiles').replaceChildren(...tiles.map(([l, v]) =>
    el('div', { class: 'tile' }, el('div', { class: 'v' }, String(v)), el('div', { class: 'l' }, l))));

  const forecast = Array(14).fill(0);
  items.filter((i) => i.reviews && !i.suspended).forEach((i) => {
    const idx = Math.max(0, Math.floor((startOfDay(i.due) - today) / DAY_MS));
    if (idx < 14) forecast[idx]++;
  });
  bars($('stats-forecast'), forecast, forecast.map((_, i) => (i === 0 ? 'today' : String(new Date(today + i * DAY_MS + DAY_MS / 2).getDate()))));

  const history = Array(30).fill(0);
  reviews.forEach((r) => {
    const idx = 29 - Math.round((today - startOfDay(r.ts)) / DAY_MS);
    if (idx >= 0 && idx < 30) history[idx]++;
  });
  bars($('stats-history'), history, history.map((_, i) => (i % 5 === 4 ? String(new Date(today - (29 - i) * DAY_MS + DAY_MS / 2).getDate()) : '')));

  const head = el('tr', {}, ...['Deck', 'Items', 'Due', 'Mastered', 'Error rate'].map((h) => el('th', {}, h)));
  const rows = decks().map((deck) => {
    const di = items.filter((i) => inDeck(i, deck));
    const rv = di.reduce((s, i) => s + (i.reviews || 0), 0);
    const ok = di.reduce((s, i) => s + (i.correct || 0), 0);
    return el('tr', {},
      el('td', {}, deck), el('td', {}, String(di.length)),
      el('td', {}, String(di.filter((i) => i.reviews && isDue(i, now)).length)),
      el('td', {}, String(di.filter((i) => status(i) === 'mastered').length)),
      el('td', {}, rv ? pct((rv - ok) / rv) : '–'));
  });
  $('stats-decks').replaceChildren(head, ...rows);

  const hardest = reviewed.filter((i) => i.reviews >= 2)
    .sort((a, b) => errorRate(b) - errorRate(a) || b.lapses - a.lapses).slice(0, 10);
  $('stats-hardest').replaceChildren(...(hardest.length
    ? hardest.map((i) => itemRow(i, () => openEditor(i.id)))
    : [el('p', { class: 'muted' }, 'Not enough reviews yet.')]));
}

// ---------------------------------------------------------------- settings, backup, sync

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stamp = () => new Date().toISOString().slice(0, 10);

async function exportJson() {
  download(`spaced-repetition-backup-${stamp()}.json`, JSON.stringify(await db.snapshot(), null, 1), 'application/json');
}

function exportCsv() {
  const cols = ['type', 'front', 'back', 'notes', 'deck', 'tags', 'status', 'interval', 'ease', 'due', 'reviews', 'correct', 'lapses', 'errorRate', 'createdAt', 'lastReviewed'];
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const iso = (t) => (t ? new Date(t).toISOString() : '');
  const rows = state.items.map((i) => [
    i.type || 'basic', i.front, i.back, i.notes, i.deck, (i.tags || []).join(', '), status(i), i.interval, i.ease, iso(i.due),
    i.reviews, i.correct, i.lapses, errorRate(i) == null ? '' : errorRate(i).toFixed(3), iso(i.createdAt), iso(i.lastReviewed),
  ].map(cell).join(','));
  download(`spaced-repetition-items-${stamp()}.csv`, [cols.join(','), ...rows].join('\n'), 'text/csv');
}

async function importJson(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!isSnapshot(data)) throw new Error('This file is not a Spaced Repetition backup.');
    const merged = mergeSnapshots(await db.snapshot(), data);
    await db.restore(merged);
    await loadItems();
    renderCurrentView();
    setMsg('backup-msg', `Imported. You now have ${state.items.length} items.`);
  } catch (err) {
    setMsg('backup-msg', err.message, true);
  }
}

async function runSync({ quiet = false } = {}) {
  try {
    if (!quiet) setMsg('sync-msg', 'Syncing…');
    const res = await syncNow();
    $('sync-gist').value = res.gistId;
    await loadItems();
    if (state.view !== 'review' || !state.current) renderCurrentView();
    setMsg('sync-msg', `Synced ${res.items} items and ${res.reviews} reviews at ${new Date(res.at).toLocaleTimeString()}.`);
    if (!quiet) toast('Synced');
  } catch (err) {
    setMsg('sync-msg', err.message, true);
    if (!quiet) toast('Sync failed');
  }
}

let syncTimer = null;
function scheduleAutoSync() {
  if (!state.autoSync) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync({ quiet: true }), 30000);
}

async function loadSettings() {
  state.newLimit = await db.getMeta('newLimit', 20);
  state.autoSync = await db.getMeta('autoSync', false);
  $('set-new-limit').value = state.newLimit;
  const cfg = await getSyncConfig();
  $('sync-token').value = cfg.token;
  $('sync-gist').value = cfg.gistId;
  $('sync-auto').checked = state.autoSync;
  if (cfg.lastSync) setMsg('sync-msg', `Last synced ${new Date(cfg.lastSync).toLocaleString()}.`);
  $('app-version').textContent = APP_VERSION;
}

// ---------------------------------------------------------------- navigation

function renderCurrentView() {
  if (state.view === 'review') renderReview();
  else if (state.view === 'library') renderLibrary();
  else if (state.view === 'verses') renderVerses();
  else if (state.view === 'stats') renderStats();
  updateBadge();
}

function showView(view) {
  state.view = view;
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${view}`));
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  if (view !== 'review') state.reviewAhead = false;
  renderCurrentView();
  window.scrollTo(0, 0);
}

function bindEvents() {
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

  $('show-answer').addEventListener('click', showAnswer);
  document.querySelectorAll('#grade-buttons .grade').forEach((b) =>
    b.addEventListener('click', () => grade(Number(b.dataset.grade))));
  $('undo').addEventListener('click', undoLast);
  $('verse-hint').addEventListener('click', showHint);
  $('verse-know').addEventListener('click', revealVerse);
  $('verse-missed').addEventListener('click', () => grade(GRADES.AGAIN));
  $('verse-got').addEventListener('click', () => grade(state.hintUsed ? GRADES.HARD : GRADES.GOOD));
  document.querySelectorAll('[data-addtype]').forEach((b) => b.addEventListener('click', () => showAddType(b.dataset.addtype)));
  $('verse-form').addEventListener('submit', onVerseSubmit);
  document.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => navTo(b.dataset.nav)));
  $('nav-crumb').addEventListener('click', () => navTo('book'));
  $('verse-bulk-add').addEventListener('click', onVerseBulkAdd);
  $('starter-verses').addEventListener('click', onStarterVerses);
  $('review-deck').addEventListener('change', () => { state.reviewAhead = false; renderReview(); });
  $('review-ahead').addEventListener('click', () => { state.reviewAhead = true; renderReview(); });

  document.addEventListener('keydown', (e) => {
    if (state.view !== 'review' || e.target.closest('input, textarea, select, dialog')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.key === 'z') undoLast();
      return;
    }
    if (!$('verse-start').classList.contains('hidden')) {
      if (e.key === 'h' || e.key === 'H') showHint();
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); revealVerse(); }
      return;
    }
    if (!$('verse-grades').classList.contains('hidden')) {
      if (e.key === '1') grade(GRADES.AGAIN);
      else if (e.key === '2' || e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        grade(state.hintUsed ? GRADES.HARD : GRADES.GOOD);
      }
      return;
    }
    if ((e.key === ' ' || e.key === 'Enter') && !$('show-answer').classList.contains('hidden')) {
      e.preventDefault();
      showAnswer();
    } else if (['1', '2', '3', '4'].includes(e.key)) {
      grade(Number(e.key) - 1);
    } else if (e.key === ' ' && !$('grade-buttons').classList.contains('hidden')) {
      e.preventDefault();
      grade(GRADES.GOOD);
    }
  });

  $('add-form').addEventListener('submit', onAddSubmit);
  $('bulk-add').addEventListener('click', onBulkAdd);

  $('lib-search').addEventListener('input', renderLibrary);
  $('lib-deck').addEventListener('change', renderLibrary);
  $('lib-sort').addEventListener('change', renderLibrary);

  $('edit-form').addEventListener('submit', async (e) => {
    const item = state.items.find((i) => i.id === editingId);
    const front = $('edit-front').value.trim();
    let back = $('edit-back').value.trim();
    let verse = {};
    if (item && item.type === 'verse') {
      verse = {
        reference: cleanText($('edit-ref').value),
        translation: cleanText($('edit-trans').value).toUpperCase(),
        text: cleanText($('edit-text').value),
      };
      if (!verse.reference || !verse.text) { e.preventDefault(); return toast('Reference and text are required'); }
      back = verseBack(verse);
    }
    if (!front || !back) { e.preventDefault(); return toast('Prompt and answer are required'); }
    await saveEdit({
      ...verse,
      front, back,
      notes: $('edit-notes').value.trim(),
      deck: $('edit-deck').value.trim() || 'General',
      tags: parseTags($('edit-tags').value),
      suspended: $('edit-suspended').checked,
    });
  });
  $('edit-cancel').addEventListener('click', () => $('edit-dialog').close());
  $('edit-reset').addEventListener('click', async () => {
    if (!confirm('Reset this item to new? Its review history is kept.')) return;
    await saveEdit({ ...newSchedule(Date.now()) });
    $('edit-dialog').close();
  });
  $('edit-delete').addEventListener('click', async () => {
    if (!confirm('Delete this item?')) return;
    await db.deleteItem(editingId);
    state.items = state.items.filter((i) => i.id !== editingId);
    $('edit-dialog').close();
    refreshDecks();
    renderCurrentView();
    scheduleAutoSync();
  });

  $('set-new-limit').addEventListener('change', async (e) => {
    state.newLimit = Math.max(0, Number(e.target.value) || 0);
    await db.setMeta('newLimit', state.newLimit);
    updateBadge();
    toast('Saved');
  });
  $('export-json').addEventListener('click', exportJson);
  $('export-csv').addEventListener('click', exportCsv);
  $('import-json').addEventListener('change', (e) => { if (e.target.files[0]) importJson(e.target.files[0]); e.target.value = ''; });

  $('sync-save').addEventListener('click', async () => {
    await setSyncConfig({ token: $('sync-token').value, gistId: $('sync-gist').value });
    state.autoSync = $('sync-auto').checked;
    await db.setMeta('autoSync', state.autoSync);
    setMsg('sync-msg', 'Saved.');
  });
  $('sync-now').addEventListener('click', async () => {
    await setSyncConfig({ token: $('sync-token').value, gistId: $('sync-gist').value });
    runSync();
  });

  $('erase-all').addEventListener('click', async () => {
    if (!confirm('Erase every item, review and setting on this device? Export a backup first if unsure.')) return;
    await db.eraseAll();
    await loadSettings();
    await loadItems();
    renderCurrentView();
    toast('All data erased');
  });

  // Re-check due items when the app comes back to the foreground.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.view === 'review' && !answering() && !state.hintUsed) {
      renderReview();
    }
  });
}

async function main() {
  bindEvents();
  await loadSettings();
  await loadItems();
  showView('review');
  if (state.autoSync && (await getSyncConfig()).token) runSync({ quiet: true });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  document.querySelector('main').prepend(el('p', { class: 'msg error' }, `Could not start: ${err.message}`));
});
