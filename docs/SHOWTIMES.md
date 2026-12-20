# In Theatres (cinema showtimes)

The **Cinema** tab shows one combined schedule for three Vancouver cinemas, so
choosing a film doesn't mean opening three websites.

| Cinema           | How it's read                                                     | Notes                                           |
| ---------------- | ----------------------------------------------------------------- | ----------------------------------------------- |
| Rio Theatre      | A data feed the site publishes (`/wp-json/barker/v1/movies-feed`) | Films only; live events are left out on purpose |
| The Cinematheque | Its calendar page (`/films/calendar`)                             | Titles and times only — no director/runtime     |
| VIFF Centre      | Its "What's On" pages, plus a film's own page if it has 4+ dates  | ~7 pages + a handful more per run, spaced out   |

## Cineplex (optional, unofficial)

Three Cineplex cinemas can be added: **Fifth Avenue**, **Scotiabank Theatre**
and **International Village** (decided 19 Dec 2026, reversing the earlier
"leave Cineplex out").

Cineplex has no public feed. The reader (`server/lib/showtimes/cineplex.js`)
asks the same data service the cineplex.com website uses, with the key that
site hands to every visitor's browser. Their site asks automated readers to
stay away, so this is kept deliberately light:

- only those three cinemas, only the next 14 days;
- **twice a week** (Wednesday and Friday mornings), not daily — Cineplex posts
  one week at a time, mid-week, so more often gains nothing;
- about 35 requests per run, with a pause between each.

It can stop working without warning. If it does, those cinemas keep their last
listings and the page says so, like any other cinema.

**The key is not in this repo.** It lives in `.env` as `CINEPLEX_API_KEY`; with
no key, Cineplex is skipped and never mentioned in the app. To find the key
again (e.g. if Cineplex changes it): open any cineplex.com theatre page, open
the browser's developer tools → Network, and look at a request to
`apis.cineplex.com` — it is the `Ocp-Apim-Subscription-Key` request header.

## How it works

1. `npm run showtimes` (`scripts/fetch-showtimes.js`) reads each cinema
   (`-- --skip=cineplex` / `-- --only=cineplex` choose which) and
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

Installed in the Pi's crontab (15 Dec 2026, Cineplex added 19 Dec 2026). The
three independents are read at 04:30 each morning; Cineplex is read separately at
04:45 on Wednesdays and Fridays:

```cron
30 4 * * * cd ~/what-to-watch-tonight && NODE_PATH=server/node_modules /usr/bin/node scripts/fetch-showtimes.js --skip=cineplex >> ~/movie-night-data/showtimes.log 2>&1
45 4 * * 3,5 cd ~/what-to-watch-tonight && NODE_PATH=server/node_modules /usr/bin/node scripts/fetch-showtimes.js --only=cineplex >> ~/movie-night-data/showtimes.log 2>&1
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
