// User interface. Talks to db.js for storage and scheduler.js for the
// expanding-interval logic.

import * as db from './db.js';
import {
  DAY_MS, GRADES, newSchedule, nextInterval, review, errorRate, progress, status, isDue, formatInterval,
} from './scheduler.js';
import { mergeSnapshots, isSnapshot, parseBulk } from './merge.js';
import { getSyncConfig, setSyncConfig, syncNow } from './sync.js';

export const APP_VERSION = '0.1.0';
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
  $('show-answer').classList.remove('hidden');
  $('grade-buttons').classList.add('hidden');
  document.querySelectorAll('#grade-buttons .grade').forEach((b) => {
    b.querySelector('small').textContent = formatInterval(nextInterval(item, Number(b.dataset.grade)));
  });
  state.shownAt = Date.now();
}

function showAnswer() {
  if (!state.current) return;
  $('card-back-wrap').classList.remove('hidden');
  $('show-answer').classList.add('hidden');
  $('grade-buttons').classList.remove('hidden');
}

async function grade(g) {
  const item = state.current;
  if (!item || $('grade-buttons').classList.contains('hidden')) return;
  const now = Date.now();
  const { item: updated, log } = review(item, g, now, now - state.shownAt);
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

function makeItem({ front, back, notes = '', deck = '', tags = [] }) {
  const now = Date.now();
  return {
    id: db.newId(),
    front, back, notes,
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
    el('div', { class: 'a' }, item.back),
    el('div', { class: 'facts' },
      el('span', { class: `pill ${st}` }, st),
      el('span', {}, item.deck || 'General'),
      el('span', {}, dueLabel(item)),
      el('span', {}, `interval ${item.interval ? formatInterval(item.interval) : '–'}`),
      el('span', {}, `${item.reviews || 0} reviews`),
      el('span', {}, `errors ${pct(errorRate(item))}`),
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
  $('edit-back').value = item.back;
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
    `ease ${item.ease} · ${dueLabel(item)}${last ? ` · recent answers (newest first): ${last}` : ''}`;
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
  const cols = ['front', 'back', 'notes', 'deck', 'tags', 'status', 'interval', 'ease', 'due', 'reviews', 'correct', 'lapses', 'errorRate', 'createdAt', 'lastReviewed'];
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const iso = (t) => (t ? new Date(t).toISOString() : '');
  const rows = state.items.map((i) => [
    i.front, i.back, i.notes, i.deck, (i.tags || []).join(', '), status(i), i.interval, i.ease, iso(i.due),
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
  $('review-deck').addEventListener('change', () => { state.reviewAhead = false; renderReview(); });
  $('review-ahead').addEventListener('click', () => { state.reviewAhead = true; renderReview(); });

  document.addEventListener('keydown', (e) => {
    if (state.view !== 'review' || e.target.closest('input, textarea, select, dialog')) return;
    if ((e.key === ' ' || e.key === 'Enter') && !$('show-answer').classList.contains('hidden')) {
      e.preventDefault();
      showAnswer();
    } else if (['1', '2', '3', '4'].includes(e.key)) {
      grade(Number(e.key) - 1);
    } else if (e.key === ' ' && !$('grade-buttons').classList.contains('hidden')) {
      e.preventDefault();
      grade(GRADES.GOOD);
    } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) {
      undoLast();
    }
  });

  $('add-form').addEventListener('submit', onAddSubmit);
  $('bulk-add').addEventListener('click', onBulkAdd);

  $('lib-search').addEventListener('input', renderLibrary);
  $('lib-deck').addEventListener('change', renderLibrary);
  $('lib-sort').addEventListener('change', renderLibrary);

  $('edit-form').addEventListener('submit', async () => {
    const front = $('edit-front').value.trim();
    const back = $('edit-back').value.trim();
    if (!front || !back) return;
    await saveEdit({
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
    if (document.visibilityState === 'visible' && state.view === 'review' && $('grade-buttons').classList.contains('hidden')) {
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
