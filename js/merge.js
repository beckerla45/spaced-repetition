// Pure merge logic for combining data from two devices (or an import file).

/**
 * Merge two snapshots.
 * Items: for each id keep the version with the newest updatedAt.
 * Reviews: the log is append-only, so take the union by id.
 */
export function mergeSnapshots(a, b) {
  const items = new Map();
  for (const item of [...(a.items || []), ...(b.items || [])]) {
    const existing = items.get(item.id);
    if (!existing || (item.updatedAt || 0) > (existing.updatedAt || 0)) items.set(item.id, item);
  }
  const reviews = new Map();
  for (const r of [...(a.reviews || []), ...(b.reviews || [])]) reviews.set(r.id, r);
  return {
    app: 'spaced-repetition',
    version: 1,
    exportedAt: Date.now(),
    items: [...items.values()],
    reviews: [...reviews.values()].sort((x, y) => x.ts - y.ts),
  };
}

/** Check that an object looks like one of our snapshots. */
export function isSnapshot(obj) {
  return !!obj && Array.isArray(obj.items) && (obj.reviews === undefined || Array.isArray(obj.reviews));
}

/**
 * Parse quick-add text: one item per line, front and back separated by a tab,
 * " | ", " :: " or " = ". Lines without a separator are skipped.
 */
export function parseBulk(text) {
  const out = [];
  const skipped = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(.*?)(?:\t| \| | :: | = )(.*)$/);
    if (m && m[1].trim() && m[2].trim()) out.push({ front: m[1].trim(), back: m[2].trim() });
    else skipped.push(line);
  }
  return { items: out, skipped };
}
