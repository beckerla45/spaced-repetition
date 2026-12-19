# Spaced Repetition

A small app for memorizing things with **expanding-interval spaced repetition**. It runs in the browser on a phone or laptop, works offline, and can be installed on a home screen like a regular app. There is no server: everything is stored on your device, and an optional sync keeps your phone and laptop in step.

**Live app:** https://beckerla45.github.io/spaced-repetition/ (works once GitHub Pages is turned on; see [Hosting](#hosting-on-github-pages)).

## Contents

- [Using the app](#using-the-app)
- [Installing on your phone or laptop](#installing-on-your-phone-or-laptop)
- [How the scheduling works](#how-the-scheduling-works)
- [The database](#the-database)
- [Sync between phone and laptop](#sync-between-phone-and-laptop)
- [Backups](#backups)
- [Hosting on GitHub Pages](#hosting-on-github-pages)
- [Development](#development)
- [Project structure](#project-structure)
- [Changelog](#changelog)
- [Roadmap](#roadmap)

## Using the app

The app has five tabs along the bottom.

| Tab | What it does |
| --- | --- |
| **Review** | Shows each due item's prompt. Tap **Show answer**, then grade how well you remembered it: **Again** (forgot), **Hard**, **Good** or **Easy**. Each button shows when you'll see the item next. Pick a deck to study only that deck. **Undo last answer** reverses a mis-tap. |
| **Add** | Add one item (prompt, answer, optional notes, deck, tags), optionally with its reverse. **Add many at once** takes one item per line, with prompt and answer separated by a tab, ` \| `, ` :: ` or ` = `, so two columns pasted from a spreadsheet work. |
| **Library** | Search, filter by deck and sort all items (by due date, error rate, interval, newest or A–Z). Each item shows its status, interval, review count, error rate and a progress bar. Tap an item to edit it, see its history, suspend it, reset its progress or delete it. |
| **Stats** | Totals, items due, accuracy today and overall, your daily streak, how many items are new, learning, young or mastered, a 14-day forecast of upcoming reviews, a 30-day review history, a per-deck table and your hardest items. |
| **Settings** | New items per day, backup export and import, CSV export, sync setup, and erasing data on this device. |

Keyboard shortcuts on a laptop: **Space** or **Enter** shows the answer, **1–4** grade Again, Hard, Good and Easy, **Space** after the answer is shown means Good, and **Ctrl/Cmd+Z** undoes the last answer.

## Installing on your phone or laptop

Open the live app link, then:

- **iPhone or iPad (Safari):** tap Share, then **Add to Home Screen**.
- **Android (Chrome):** tap the menu, then **Install app** or **Add to Home screen**.
- **Laptop (Chrome or Edge):** click the install icon in the address bar. In any browser you can also just bookmark it.

After the first visit the app opens without an internet connection.

Each browser on each device keeps its own data. Use [sync](#sync-between-phone-and-laptop) or [backups](#backups) to move data between them.

## How the scheduling works

The scheduler (`js/scheduler.js`) is a simplified version of the SM-2 algorithm used by SuperMemo and Anki. Every successful review pushes the next one further out, so the gaps expand: roughly 1 day, 3 days, 8 days, 20 days, 50 days and so on.

| Answer | Next interval | Ease change |
| --- | --- | --- |
| **Again** | The item comes back in 10 minutes and its interval resets. If you had learned it before, this counts as a lapse. | −0.20 |
| **Hard** | About 1.2 × the previous interval (at least one day longer) | −0.15 |
| **Good** | 1 day the first time, 3 days the second, then previous interval × ease | none |
| **Easy** | 4 days the first time, then previous interval × ease × 1.3 | +0.15 |

- **Ease** starts at 2.5 and stays between 1.3 and 3.5. Items you find hard grow their intervals more slowly.
- Intervals are capped at 10 years.
- **Statuses:** *new* (never reviewed), *learning* (interval under 3 days or just forgotten), *young* (3–20 days) and *mastered* (21 days or more). The progress bar fills as the interval approaches 21 days.
- **New items per day** (default 20) limits how many unseen items are introduced each day, so reviews don't pile up.
- When nothing else is due, items you just answered "Again" are shown up to 20 minutes early so you can finish a session.

All the numbers are in the `SETTINGS` object at the top of `js/scheduler.js`.

## The database

Data is stored in the browser's built-in database (IndexedDB), in a database called `spaced-repetition` with three tables.

### `items`: one row per thing you're memorizing

| Field | Meaning |
| --- | --- |
| `id` | Unique id |
| `front`, `back`, `notes` | Prompt, answer and optional notes |
| `deck`, `tags` | Grouping (deck defaults to "General") |
| `createdAt`, `updatedAt` | Timestamps (ms since 1970) |
| `interval` | Current interval in days (0 = new or just forgotten) |
| `ease` | Interval multiplier (1.3–3.5) |
| `due` | When the item is next due |
| `reps` | Successful reviews in a row since the last lapse |
| `reviews` | Total reviews |
| `correct` | Reviews graded Hard, Good or Easy |
| `lapses` | Times forgotten after having been learned |
| `lastReviewed` | Time of the last review |
| `suspended` | Skip in reviews |
| `deleted` | Deleted (kept as a marker so the deletion syncs) |

The **error rate** shown in the app is `(reviews − correct) / reviews`.

### `reviews`: a log of every answer you've ever given

| Field | Meaning |
| --- | --- |
| `id`, `itemId` | Review id and the item it belongs to |
| `ts` | When you answered |
| `grade` | 0 Again, 1 Hard, 2 Good, 3 Easy |
| `wasNew` | First time the item was seen |
| `prevInterval`, `newInterval` | Interval before and after, in days |
| `prevEase`, `newEase` | Ease before and after |
| `elapsedDays` | Days since the previous review |
| `responseMs` | Time from seeing the prompt to answering |

The log is never rewritten (except by Undo), so it can be used later to analyse your memory or to try other scheduling algorithms.

### `meta`: settings

New-items-per-day limit, sync token, Gist id, auto-sync flag and last sync time.

## Sync between phone and laptop

Sync stores a copy of your data in a **private GitHub Gist** in your own GitHub account. Nothing else is involved.

1. Create a token at [github.com/settings/tokens](https://github.com/settings/tokens): **Generate new token (classic)**, tick only the **gist** scope, and choose an expiry.
2. On your first device, open **Settings**, paste the token, leave **Gist ID** empty and tap **Sync now**. A private gist is created and its id appears in the box.
3. On your other device, paste the same token and the same Gist ID, then tap **Sync now**.
4. Tick **Sync automatically** on each device to sync when the app opens and about 30 seconds after you add, edit or review items.

How merging works: for each item, the version that was changed most recently wins (deletions included). Review logs from both devices are combined. The token is stored only in that browser on that device.

## Backups

**Settings → Export backup (JSON)** downloads everything (items and the full review log). **Import backup** merges a backup file into the current data using the same rules as sync, so importing never loses newer changes. **Export items (CSV)** produces a spreadsheet of items and their stats.

## Hosting on GitHub Pages

The app is plain HTML, CSS and JavaScript, with no build step, so GitHub Pages can serve it straight from the repository:

1. In the repository on GitHub, open **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
3. After a minute the app is live at `https://beckerla45.github.io/spaced-repetition/`.

Your memorization data is never stored in the repository, so a public repository is fine.

## Development

No dependencies are needed. To run locally:

```sh
python3 -m http.server 8000   # or: npm start
# open http://localhost:8000
```

To run the tests (Node 20 or later):

```sh
npm test
```

Tests cover the scheduler, the merge logic used by sync and import, and bulk-add parsing. They also run on GitHub Actions for every pull request.

When changing the app, also bump `APP_VERSION` in `js/app.js` and `CACHE` in `sw.js`, and add an entry to the changelog below.

## Project structure

```
index.html            App shell and all screens
css/styles.css        Styles (mobile first, light and dark mode)
js/app.js             User interface
js/scheduler.js       Expanding-interval scheduling (pure functions)
js/db.js              IndexedDB database
js/merge.js           Merging snapshots, parsing bulk input
js/sync.js            GitHub Gist sync
sw.js                 Service worker for offline use
manifest.webmanifest  Install-to-home-screen metadata
icons/                App icons
tests/                Node tests
```

## Changelog

### 0.1.0 (2026-12-19)

- First version: review, add (single and bulk), library with edit, suspend, reset and delete, statistics, settings.
- SM-2-style expanding-interval scheduler with Again, Hard, Good and Easy grades.
- IndexedDB database with items, a full review log and settings.
- JSON backup and import, CSV export.
- Optional sync between devices through a private GitHub Gist.
- Installable, works offline, light and dark mode.

## Roadmap

Ideas for later versions:

- Typed answers (type the answer and have it checked) as an alternative to self-grading.
- Images and audio on items.
- Import from Anki or Quizlet exports.
- Daily review reminders.
- A memory-model chart per item, built from the review log.
- Optionally switch to the FSRS algorithm, which uses the review log to tune intervals to you.
