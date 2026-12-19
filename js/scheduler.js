// Expanding-interval scheduler (a simplified SM-2 variant).
// Pure functions only: no DOM, no storage, so it can be unit tested in Node.

export const DAY_MS = 24 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;

export const GRADES = Object.freeze({ AGAIN: 0, HARD: 1, GOOD: 2, EASY: 3 });
export const GRADE_NAMES = ['Again', 'Hard', 'Good', 'Easy'];

export const SETTINGS = Object.freeze({
  initialEase: 2.5, // multiplier applied to the interval after each "Good"
  minEase: 1.3,
  maxEase: 3.5,
  againDelayMinutes: 10, // a forgotten item comes back this soon
  firstInterval: 1, // days, first successful review
  secondInterval: 3, // days, second successful review
  easyBonus: 1.3,
  hardFactor: 1.2,
  maxIntervalDays: 3650,
  masteredDays: 21, // an item with an interval this long counts as mastered
});

/** Create the scheduling fields for a brand-new item. */
export function newSchedule(now = Date.now()) {
  return {
    interval: 0, // days
    ease: SETTINGS.initialEase,
    due: now,
    reps: 0, // consecutive successful reviews since the last lapse
    reviews: 0, // total reviews
    correct: 0, // reviews graded Hard, Good or Easy
    lapses: 0, // times forgotten after having been learned once
    lastReviewed: null,
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round1 = (v) => Math.round(v * 10) / 10;

/** Interval (days) an item would get for a grade, without changing anything. */
export function nextInterval(item, grade) {
  const prev = item.interval || 0;
  const ease = item.ease || SETTINGS.initialEase;
  const reps = item.reps || 0;
  let days;
  switch (grade) {
    case GRADES.AGAIN:
      return 0;
    case GRADES.HARD:
      days = reps === 0 ? SETTINGS.firstInterval : Math.max(prev * SETTINGS.hardFactor, prev + 1);
      break;
    case GRADES.GOOD:
      if (reps === 0) days = SETTINGS.firstInterval;
      else if (reps === 1) days = Math.max(SETTINGS.secondInterval, prev + 1);
      else days = Math.max(prev * ease, prev + 1);
      break;
    case GRADES.EASY:
      if (reps === 0) days = SETTINGS.secondInterval + 1;
      else days = Math.max(prev * ease * SETTINGS.easyBonus, prev + 2);
      break;
    default:
      throw new Error(`Unknown grade: ${grade}`);
  }
  return Math.round(clamp(days, 1, SETTINGS.maxIntervalDays));
}

/**
 * Apply a review. Returns { item, log } where item is a new object with the
 * updated schedule and statistics, and log describes the review.
 */
export function review(item, grade, now = Date.now(), responseMs = null) {
  const prevInterval = item.interval || 0;
  const prevEase = item.ease || SETTINGS.initialEase;
  const wasNew = (item.reviews || 0) === 0;
  const interval = nextInterval(item, grade);

  let ease = prevEase;
  if (grade === GRADES.AGAIN) ease -= 0.2;
  else if (grade === GRADES.HARD) ease -= 0.15;
  else if (grade === GRADES.EASY) ease += 0.15;
  ease = Math.round(clamp(ease, SETTINGS.minEase, SETTINGS.maxEase) * 100) / 100;

  const success = grade !== GRADES.AGAIN;
  const updated = {
    ...item,
    interval,
    ease,
    reps: success ? (item.reps || 0) + 1 : 0,
    reviews: (item.reviews || 0) + 1,
    correct: (item.correct || 0) + (success ? 1 : 0),
    lapses: (item.lapses || 0) + (!success && (item.reps || 0) > 0 ? 1 : 0),
    lastReviewed: now,
    due: success ? now + interval * DAY_MS : now + SETTINGS.againDelayMinutes * MINUTE_MS,
    updatedAt: now,
  };

  const log = {
    itemId: item.id,
    ts: now,
    grade,
    wasNew,
    prevInterval,
    newInterval: interval,
    prevEase,
    newEase: ease,
    elapsedDays: item.lastReviewed ? round1((now - item.lastReviewed) / DAY_MS) : null,
    responseMs,
  };
  return { item: updated, log };
}

/** Fraction of reviews that were "Again" (0..1), or null if never reviewed. */
export function errorRate(item) {
  if (!item.reviews) return null;
  return (item.reviews - (item.correct || 0)) / item.reviews;
}

/** Progress towards "mastered" (0..1), based on current interval. */
export function progress(item) {
  return clamp((item.interval || 0) / SETTINGS.masteredDays, 0, 1);
}

/** One of: new, learning, young, mastered. */
export function status(item) {
  if (!item.reviews) return 'new';
  if ((item.reps || 0) === 0 || (item.interval || 0) < 3) return 'learning';
  if (item.interval < SETTINGS.masteredDays) return 'young';
  return 'mastered';
}

export function isDue(item, now = Date.now()) {
  return !item.deleted && !item.suspended && item.due <= now;
}

/** Human-friendly interval label, e.g. "10m", "3d", "2mo", "1.5y". */
export function formatInterval(days) {
  if (days <= 0) return `${SETTINGS.againDelayMinutes}m`;
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${round1(days / 30)}mo`.replace('.0mo', 'mo');
  return `${round1(days / 365)}y`.replace('.0y', 'y');
}
