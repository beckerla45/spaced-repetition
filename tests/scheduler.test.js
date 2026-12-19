import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS, MINUTE_MS, GRADES, SETTINGS, newSchedule, nextInterval, review, errorRate, progress, status, formatInterval,
} from '../js/scheduler.js';
import { mergeSnapshots, parseBulk, isSnapshot } from '../js/merge.js';

const T0 = Date.UTC(2026, 0, 1);
const fresh = () => ({ id: 'a', front: 'q', back: 'a', ...newSchedule(T0) });

test('intervals expand with repeated "Good" answers', () => {
  let item = fresh();
  const seen = [];
  let now = T0;
  for (let i = 0; i < 6; i++) {
    item = review(item, GRADES.GOOD, now).item;
    seen.push(item.interval);
    now = item.due;
  }
  assert.deepEqual(seen.slice(0, 2), [1, 3]);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] > seen[i - 1], `interval should grow: ${seen}`);
  assert.equal(item.reviews, 6);
  assert.equal(item.correct, 6);
  assert.equal(errorRate(item), 0);
});

test('"Again" resets the interval, counts a lapse, and brings the item back in minutes', () => {
  let item = fresh();
  item = review(item, GRADES.GOOD, T0).item;
  item = review(item, GRADES.GOOD, item.due).item;
  const before = item;
  const { item: after, log } = review(item, GRADES.AGAIN, before.due);
  assert.equal(after.interval, 0);
  assert.equal(after.reps, 0);
  assert.equal(after.lapses, 1);
  assert.equal(after.due, before.due + SETTINGS.againDelayMinutes * MINUTE_MS);
  assert.ok(after.ease < before.ease);
  assert.equal(log.grade, GRADES.AGAIN);
  assert.equal(log.prevInterval, before.interval);
  assert.equal(errorRate(after), 1 / 3);
});

test('"Again" on a new item is not a lapse', () => {
  const { item } = review(fresh(), GRADES.AGAIN, T0);
  assert.equal(item.lapses, 0);
  assert.equal(item.reviews, 1);
  assert.equal(item.correct, 0);
});

test('Easy > Good > Hard for the same item', () => {
  let item = fresh();
  item = review(item, GRADES.GOOD, T0).item;
  item = review(item, GRADES.GOOD, item.due).item;
  const h = nextInterval(item, GRADES.HARD);
  const g = nextInterval(item, GRADES.GOOD);
  const e = nextInterval(item, GRADES.EASY);
  assert.ok(h < g && g < e, `${h} ${g} ${e}`);
});

test('ease stays within bounds', () => {
  let item = fresh();
  for (let i = 0; i < 20; i++) item = review(item, GRADES.AGAIN, T0 + i).item;
  assert.equal(item.ease, SETTINGS.minEase);
  for (let i = 0; i < 20; i++) item = review(item, GRADES.EASY, T0 + i).item;
  assert.equal(item.ease, SETTINGS.maxEase);
});

test('intervals are capped', () => {
  let item = { ...fresh(), interval: 3000, reps: 5 };
  item = review(item, GRADES.EASY, T0).item;
  assert.equal(item.interval, SETTINGS.maxIntervalDays);
  assert.equal(item.due, T0 + SETTINGS.maxIntervalDays * DAY_MS);
});

test('review log records elapsed days and new-ness', () => {
  const first = review(fresh(), GRADES.GOOD, T0);
  assert.equal(first.log.wasNew, true);
  assert.equal(first.log.elapsedDays, null);
  const second = review(first.item, GRADES.GOOD, T0 + 2 * DAY_MS);
  assert.equal(second.log.wasNew, false);
  assert.equal(second.log.elapsedDays, 2);
});

test('status and progress', () => {
  assert.equal(status(fresh()), 'new');
  assert.equal(status({ reviews: 1, reps: 1, interval: 1 }), 'learning');
  assert.equal(status({ reviews: 3, reps: 3, interval: 8 }), 'young');
  assert.equal(status({ reviews: 6, reps: 6, interval: 40 }), 'mastered');
  assert.equal(progress({ interval: 0 }), 0);
  assert.equal(progress({ interval: 100 }), 1);
});

test('formatInterval', () => {
  assert.equal(formatInterval(0), '10m');
  assert.equal(formatInterval(3), '3d');
  assert.equal(formatInterval(60), '2mo');
  assert.equal(formatInterval(365), '1y');
});

test('mergeSnapshots keeps the newest version of each item and unions reviews', () => {
  const a = { items: [{ id: '1', front: 'old', updatedAt: 1 }, { id: '2', front: 'only a', updatedAt: 5 }], reviews: [{ id: 'r1', ts: 1 }] };
  const b = { items: [{ id: '1', front: 'new', updatedAt: 2 }, { id: '3', front: 'only b', updatedAt: 1 }], reviews: [{ id: 'r1', ts: 1 }, { id: 'r2', ts: 2 }] };
  const m = mergeSnapshots(a, b);
  const byId = Object.fromEntries(m.items.map((i) => [i.id, i]));
  assert.equal(byId['1'].front, 'new');
  assert.ok(byId['2'] && byId['3']);
  assert.deepEqual(m.reviews.map((r) => r.id), ['r1', 'r2']);
  assert.ok(isSnapshot(m));
});

test('a deletion on one device wins if it is newer', () => {
  const a = { items: [{ id: '1', front: 'x', updatedAt: 1 }], reviews: [] };
  const b = { items: [{ id: '1', front: 'x', deleted: true, updatedAt: 2 }], reviews: [] };
  assert.equal(mergeSnapshots(a, b).items[0].deleted, true);
});

test('parseBulk accepts several separators', () => {
  const { items, skipped } = parseBulk('a | b\nc\td\ne :: f\ng = h\nno separator\n\n');
  assert.deepEqual(items, [
    { front: 'a', back: 'b' }, { front: 'c', back: 'd' }, { front: 'e', back: 'f' }, { front: 'g', back: 'h' },
  ]);
  assert.deepEqual(skipped, ['no separator']);
});
