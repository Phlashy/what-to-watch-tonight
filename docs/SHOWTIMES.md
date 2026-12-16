# In Theatres (cinema showtimes)

The **Cinema** tab shows one combined schedule for three Vancouver cinemas, so
choosing a film doesn't mean opening three websites.

| Cinema           | How it's read                                                     | Notes                                           |
| ---------------- | ----------------------------------------------------------------- | ----------------------------------------------- |
| Rio Theatre      | A data feed the site publishes (`/wp-json/barker/v1/movies-feed`) | Films only; live events are left out on purpose |
| The Cinematheque | Its calendar page (`/films/calendar`)                             | Titles and times only — no director/runtime     |
| VIFF Centre      | Its "What's On" pages, plus a film's own page if it has 4+ dates  | ~7 pages + a handful more per run, spaced out   |

Cineplex is **not** included: its showtimes sit behind a keyed data service and
its site asks automated readers to stay out (decided 14 Dec 2026).

## How it works

1. `npm run showtimes` (`scripts/fetch-showtimes.js`) reads each cinema and
   replaces that cinema's rows in the `showtimes` / `theatre_films` tables.
2. New films are looked up on TMDB **once** for a poster and a link to a title
   already in the library (which is where "Seen" and the 🍅 score come from).
   The match is deliberately strict — same title, and same year when the cinema
   gives one — so some films show with no poster rather than the wrong one.
3. The page reads `GET /api/showtimes`. The server never contacts the cinemas
   while someone is using the app.

The tab only appears on an instance where the job has run at least once
(`theatresEnabled` in `/api/config`), so the Montreal instance never sees it.

Times are stored exactly as the cinema posts them (Vancouver wall-clock time).

## Running it daily (Pi)

Installed in the Pi's crontab on 15 Dec 2026 — 04:30 each morning:

```cron
30 4 * * * cd ~/what-to-watch-tonight && NODE_PATH=server/node_modules /usr/bin/node scripts/fetch-showtimes.js >> ~/movie-night-data/showtimes.log 2>&1
```

`NODE_PATH` is needed because the Pi only has the server's packages installed
(same as the ratings job). It takes about a minute. It uses the same `.env` as the server (`DB_PATH`,
`TMDB_API_KEY`, and `NTFY_TOPIC` if you want a push when a cinema fails).

## When a cinema breaks

The Cinematheque and VIFF readers depend on those sites' page layout, so a
redesign will break them. When that happens:

- that cinema **keeps its last good listings**; the other cinemas still update;
- the page shows a "couldn't refresh…" note, the script exits with an error, and
  a push is sent if `NTFY_TOPIC` is set;
- to fix: save a fresh copy of the page into `tests/fixtures/showtimes/`, run
  `npm test`, and adjust the reader in `server/lib/showtimes/` until
  `tests/showtimes.test.js` passes again.

The tables are only a cache — wiping them is safe; the next run rebuilds them.
