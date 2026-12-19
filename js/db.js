// On-device database, stored in the browser's IndexedDB.
//
// Stores:
//   items    one record per thing being memorized, including its schedule and stats
//   reviews  an append-only log of every review (the raw memory history)
//   meta     key/value settings (daily limits, sync configuration, ...)

const DB_NAME = 'spaced-repetition';
const DB_VERSION = 1;

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) {
        const items = db.createObjectStore('items', { keyPath: 'id' });
        items.createIndex('due', 'due');
        items.createIndex('deck', 'deck');
      }
      if (!db.objectStoreNames.contains('reviews')) {
        const reviews = db.createObjectStore('reviews', { keyPath: 'id' });
        reviews.createIndex('itemId', 'itemId');
        reviews.createIndex('ts', 'ts');
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(storeNames, mode, fn) {
  const db = await open();
  const t = db.transaction(storeNames, mode);
  const result = await fn(t);
  await new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
  return result;
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/** All items, including soft-deleted ones (deleted: true) unless filtered. */
export async function allItems({ includeDeleted = false } = {}) {
  const items = await tx('items', 'readonly', (t) => promisify(t.objectStore('items').getAll()));
  return includeDeleted ? items : items.filter((i) => !i.deleted);
}

export async function getItem(id) {
  return tx('items', 'readonly', (t) => promisify(t.objectStore('items').get(id)));
}

export async function putItems(items) {
  return tx('items', 'readwrite', (t) => {
    const store = t.objectStore('items');
    items.forEach((i) => store.put(i));
  });
}

export const putItem = (item) => putItems([item]);

/** Soft delete, so the deletion can sync to your other devices. */
export async function deleteItem(id) {
  const item = await getItem(id);
  if (!item) return;
  await putItem({ ...item, deleted: true, updatedAt: Date.now() });
}

export async function addReview(log) {
  const entry = { id: newId(), ...log };
  await tx('reviews', 'readwrite', (t) => t.objectStore('reviews').put(entry));
  return entry;
}

/** Save an updated item and its review log entry in one transaction. */
export async function saveReview(item, log) {
  const entry = { id: newId(), ...log };
  await tx(['items', 'reviews'], 'readwrite', (t) => {
    t.objectStore('items').put(item);
    t.objectStore('reviews').put(entry);
  });
  return entry;
}

export async function allReviews() {
  return tx('reviews', 'readonly', (t) => promisify(t.objectStore('reviews').getAll()));
}

export async function putReviews(reviews) {
  return tx('reviews', 'readwrite', (t) => {
    const store = t.objectStore('reviews');
    reviews.forEach((r) => store.put(r));
  });
}

export async function reviewsForItem(itemId) {
  return tx('reviews', 'readonly', (t) =>
    promisify(t.objectStore('reviews').index('itemId').getAll(itemId)),
  );
}

export async function getMeta(key, fallback = null) {
  const row = await tx('meta', 'readonly', (t) => promisify(t.objectStore('meta').get(key)));
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  return tx('meta', 'readwrite', (t) => t.objectStore('meta').put({ key, value }));
}

/** Everything as one JSON-friendly object (used for export and sync). */
export async function snapshot() {
  const [items, reviews] = await Promise.all([allItems({ includeDeleted: true }), allReviews()]);
  return { app: 'spaced-repetition', version: 1, exportedAt: Date.now(), items, reviews };
}

/** Replace local data with a (merged) snapshot. */
export async function restore(snap) {
  await tx(['items', 'reviews'], 'readwrite', (t) => {
    const items = t.objectStore('items');
    const reviews = t.objectStore('reviews');
    items.clear();
    reviews.clear();
    (snap.items || []).forEach((i) => items.put(i));
    (snap.reviews || []).forEach((r) => reviews.put(r));
  });
}

export async function deleteReview(id) {
  return tx('reviews', 'readwrite', (t) => t.objectStore('reviews').delete(id));
}

/** Permanently erase everything on this device. */
export async function eraseAll() {
  await tx(['items', 'reviews', 'meta'], 'readwrite', (t) => {
    t.objectStore('items').clear();
    t.objectStore('reviews').clear();
    t.objectStore('meta').clear();
  });
}
