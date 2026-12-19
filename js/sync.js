// Optional sync between devices through a private GitHub Gist.
// Each device keeps its own IndexedDB copy; syncing merges the local data
// with the copy in the gist and writes the merged result to both places.

import { snapshot, restore, getMeta, setMeta } from './db.js';
import { mergeSnapshots, isSnapshot } from './merge.js';

const FILE = 'spaced-repetition-data.json';
const API = 'https://api.github.com';

function headers(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function check(res) {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body.message) msg += `: ${body.message}`;
    } catch {}
    throw new Error(`GitHub: ${msg}`);
  }
  return res;
}

export async function getSyncConfig() {
  return {
    token: await getMeta('syncToken', ''),
    gistId: await getMeta('syncGistId', ''),
    lastSync: await getMeta('lastSync', null),
  };
}

export async function setSyncConfig({ token, gistId }) {
  if (token !== undefined) await setMeta('syncToken', token.trim());
  if (gistId !== undefined) await setMeta('syncGistId', gistId.trim());
}

async function readGist(token, gistId) {
  const res = await check(await fetch(`${API}/gists/${gistId}`, { headers: headers(token) }));
  const gist = await res.json();
  const file = gist.files && gist.files[FILE];
  if (!file) return null;
  let text = file.content;
  if (file.truncated) {
    text = await (await check(await fetch(file.raw_url))).text();
  }
  const data = JSON.parse(text);
  if (!isSnapshot(data)) throw new Error('The gist does not contain app data.');
  return data;
}

async function writeGist(token, gistId, data) {
  const body = { files: { [FILE]: { content: JSON.stringify(data) } } };
  if (!gistId) {
    body.description = 'Spaced Repetition app data (synced)';
    body.public = false;
    const res = await check(
      await fetch(`${API}/gists`, { method: 'POST', headers: headers(token), body: JSON.stringify(body) }),
    );
    return (await res.json()).id;
  }
  await check(
    await fetch(`${API}/gists/${gistId}`, { method: 'PATCH', headers: headers(token), body: JSON.stringify(body) }),
  );
  return gistId;
}

/** Merge local data with the gist. Returns a short summary. */
export async function syncNow() {
  const { token, gistId } = await getSyncConfig();
  if (!token) throw new Error('Add a GitHub token in Settings first.');
  const local = await snapshot();
  const remote = gistId ? await readGist(token, gistId) : null;
  const merged = remote ? mergeSnapshots(local, remote) : local;
  await restore(merged);
  const id = await writeGist(token, gistId, merged);
  if (id !== gistId) await setMeta('syncGistId', id);
  const now = Date.now();
  await setMeta('lastSync', now);
  return { gistId: id, items: merged.items.filter((i) => !i.deleted).length, reviews: merged.reviews.length, at: now };
}
