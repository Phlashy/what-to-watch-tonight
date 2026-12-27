/**
 * Cinema showtimes — fetch, store, read.
 *
 *   refreshAll(db, …)   read every cinema and replace its stored listings
 *   matchTmdb(db, …)    look new films up on TMDB (poster + link to the library)
 *   listShowtimes(db…)  what the "In Theatres" page shows
 *
 * Each cinema is refreshed on its own: if one site is down or has changed its
 * layout, that cinema keeps its previous listings, the failure is recorded in
 * showtime_sources, and the others carry on.
 */
const { vancouverToday, normalizeTitle } = require('./util');

const cineplex = require('./cineplex');

// Read every day. Always present.
const SOURCES = [require('./rio'), require('./cinematheque'), require('./viff')];

/**
 * Every cinema this install can read: the three above, plus the Cineplex
 * cinemas when CINEPLEX_API_KEY is set (see cineplex.js for why that one is
 * optional, unofficial, and run less often).
 */
function allSources() {
  return [...SOURCES, ...cineplex.sources()];
}

// Identify honestly as a script (no personal details), like a feed reader would.
const USER_AGENT = 'MovieNightShowtimes/1.0 (personal schedule reader; one visit a day)';

async function defaultFetchText(url, { headers = {} } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json', ...headers },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.text();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Replace one cinema's listings with a freshly fetched set (all-or-nothing). */
function saveSource(db, source, films, today = vancouverToday()) {
  const upsertFilm = db.prepare(`
    INSERT INTO theatre_films (source, source_key, title, url, director, runtime_minutes, year, synopsis, image_url)
    VALUES (@source, @source_key, @title, @url, @director, @runtime_minutes, @year, @synopsis, @image_url)
    ON CONFLICT(source, source_key) DO UPDATE SET
      title = excluded.title,
      url = excluded.url,
      director = COALESCE(excluded.director, director),
      runtime_minutes = COALESCE(excluded.runtime_minutes, runtime_minutes),
      year = COALESCE(excluded.year, year),
      synopsis = COALESCE(excluded.synopsis, synopsis),
      image_url = COALESCE(excluded.image_url, image_url),
      updated_at = CURRENT_TIMESTAMP
  `);
  const filmId = db.prepare('SELECT id FROM theatre_films WHERE source = ? AND source_key = ?');
  const clear = db.prepare(
    'DELETE FROM showtimes WHERE film_id IN (SELECT id FROM theatre_films WHERE source = ?)'
  );
  const addShowtime = db.prepare(
    'INSERT INTO showtimes (film_id, date, time, venue, ticket_url, sold_out) VALUES (?, ?, ?, ?, ?, ?)'
  );
  // Films that have finished their run: drop them so the table doesn't grow forever.
  const prune = db.prepare(
    `DELETE FROM theatre_films WHERE source = ?
       AND id NOT IN (SELECT DISTINCT film_id FROM showtimes)`
  );

  let count = 0;
  db.transaction(() => {
    clear.run(source);
    for (const film of films) {
      const upcoming = film.showtimes.filter((s) => s.date >= today);
      if (!upcoming.length) continue;
      upsertFilm.run({
        source,
        source_key: film.source_key,
        title: film.title,
        url: film.url ?? null,
        director: film.director ?? null,
        runtime_minutes: film.runtime_minutes ?? null,
        year: film.year ?? null,
        synopsis: film.synopsis ?? null,
        image_url: film.image_url ?? null,
      });
      const { id } = filmId.get(source, film.source_key);
      const seen = new Set();
      for (const s of upcoming) {
        const key = `${s.date} ${s.time} ${s.venue || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        addShowtime.run(
          id,
          s.date,
          s.time,
          s.venue ?? null,
          s.ticket_url ?? null,
          s.sold_out ? 1 : 0
        );
        count++;
      }
    }
    prune.run(source);
  })();
  return count;
}

function recordResult(db, source, { ok, error = null, count = null }) {
  db.prepare(
    `INSERT INTO showtime_sources (source, last_attempt_at, last_ok_at, last_error, showtime_count)
     VALUES (@source, @now, @okAt, @error, COALESCE(@count, 0))
     ON CONFLICT(source) DO UPDATE SET
       last_attempt_at = @now,
       last_ok_at = COALESCE(@okAt, last_ok_at),
       last_error = @error,
       showtime_count = COALESCE(@count, showtime_count)`
  ).run({
    source,
    now: new Date().toISOString(),
    okAt: ok ? new Date().toISOString() : null,
    error,
    count,
  });
}

/**
 * Read every cinema. Never throws for a single cinema's failure — returns a
 * per-cinema summary instead: [{ source, name, ok, count, error }].
 */
async function refreshAll(db, opts = {}) {
  const {
    sources = allSources(),
    fetchText = defaultFetchText,
    pause = () => sleep(500),
    today = vancouverToday(),
  } = opts;
  const results = [];
  for (const src of sources) {
    try {
      const films = await src.fetchFilms({ fetchText, pause, today });
      const total = films.reduce((n, f) => n + f.showtimes.length, 0);
      // An empty result almost always means the page changed, not that the
      // cinema has nothing on — so keep yesterday's listings and flag it.
      if (total === 0) throw new Error('No screenings found (page layout may have changed)');
      const count = saveSource(db, src.id, films, today);
      recordResult(db, src.id, { ok: true, count });
      results.push({ source: src.id, name: src.name, ok: true, count });
    } catch (e) {
      recordResult(db, src.id, { ok: false, error: e.message });
      results.push({ source: src.id, name: src.name, ok: false, error: e.message });
    }
  }
  return results;
}

/**
 * Look up films we haven't checked yet on TMDB. Deliberately strict: a film is
 * only matched when TMDB has a movie with the SAME title (ignoring case,
 * punctuation and "(special screening)" notes) — and, where the cinema gives a
 * year, within a year of it. A wrong match would put the wrong poster and a
 * false "seen it" on a film, so no match is better than a loose one.
 * Each film is only ever looked up once (tmdb_checked_at).
 */
async function matchTmdb(db, { apiKey, fetchJson, pause = () => sleep(150), limit = 300 } = {}) {
  if (!apiKey) return { checked: 0, matched: 0 };
  const getJson =
    fetchJson ||
    (async (url) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`TMDB ${res.status}`);
      return res.json();
    });
  const pending = db
    .prepare('SELECT id, title, year FROM theatre_films WHERE tmdb_checked_at IS NULL LIMIT ?')
    .all(limit);
  const save = db.prepare(
    `UPDATE theatre_films SET tmdb_id = ?, tmdb_poster_url = ?, year = COALESCE(year, ?),
       tmdb_checked_at = ? WHERE id = ?`
  );
  let matched = 0;
  let checked = 0;
  for (const film of pending) {
    const wanted = normalizeTitle(film.title);
    if (!wanted) continue;
    let hit = null;
    try {
      const query = film.title.replace(/\([^)]*\)/g, ' ').trim();
      const data = await getJson(
        `https://api.themoviedb.org/3/search/movie?api_key=${apiKey}&query=${encodeURIComponent(query)}`
      );
      const candidates = (data.results || []).filter((r) => {
        const sameTitle =
          normalizeTitle(r.title) === wanted || normalizeTitle(r.original_title) === wanted;
        if (!sameTitle) return false;
        if (!film.year) return true;
        const y = Number(String(r.release_date || '').slice(0, 4));
        return y && Math.abs(y - film.year) <= 1;
      });
      // Several films can share a title (remakes); without a year to go on,
      // take the best-known one.
      candidates.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
      hit = candidates[0] || null;
    } catch (e) {
      // Network/API trouble: leave it unchecked so tomorrow's run retries.
      console.warn(`[showtimes] TMDB lookup failed for "${film.title}": ${e.message}`);
      continue;
    }
    checked++;
    save.run(
      hit ? hit.id : null,
      hit && hit.poster_path ? `https://image.tmdb.org/t/p/w342${hit.poster_path}` : null,
      hit ? Number(String(hit.release_date || '').slice(0, 4)) || null : null,
      new Date().toISOString(),
      film.id
    );
    if (hit) matched++;
    await pause();
  }
  return { checked, matched };
}

/**
 * Everything the page needs, from `from` (default: today in Vancouver) onward.
 * Films carry a `library` object when they match a title already in the app.
 */
function listShowtimes(db, { from, to } = {}) {
  const today = vancouverToday();
  const start = /^\d{4}-\d{2}-\d{2}$/.test(from || '') ? from : today;
  const end = /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to : '9999-12-31';

  const showtimes = db
    .prepare(
      `SELECT id, film_id, date, time, venue, ticket_url, sold_out
         FROM showtimes WHERE date >= ? AND date <= ? ORDER BY date, time`
    )
    .all(start, end);

  const filmIds = [...new Set(showtimes.map((s) => s.film_id))];
  const films = filmIds.length
    ? db
        .prepare(
          `SELECT f.id, f.source, f.title, f.url, f.director, f.runtime_minutes, f.year,
                  f.synopsis, f.image_url, f.tmdb_id, f.tmdb_poster_url,
                  t.id AS library_title_id, t.rt_score, t.poster_url AS library_poster_url,
                  t.runtime_minutes AS library_runtime, t.director AS library_director,
                  (SELECT COUNT(*) FROM viewings v WHERE v.title_id = t.id) AS viewing_count,
                  (SELECT COUNT(*) FROM list_items li WHERE li.title_id = t.id) AS list_count
             FROM theatre_films f
             LEFT JOIN titles t ON t.tmdb_id = f.tmdb_id AND t.type = 'movie'
            WHERE f.id IN (${filmIds.map(() => '?').join(',')})`
        )
        .all(...filmIds)
        .map((f) => ({
          id: f.id,
          source: f.source,
          // The same film at two cinemas is two rows here; this key is what the
          // page uses to show it once. TMDB match first, else the tidied title.
          group_key: f.tmdb_id ? `tmdb:${f.tmdb_id}` : `title:${normalizeTitle(f.title)}`,
          title: f.title,
          tmdb_id: f.tmdb_id || null,
          url: f.url,
          director: f.director || f.library_director || null,
          runtime_minutes: f.runtime_minutes || f.library_runtime || null,
          year: f.year,
          synopsis: f.synopsis,
          poster_url: f.tmdb_poster_url || f.library_poster_url || null,
          image_url: f.image_url,
          library: f.library_title_id
            ? {
                title_id: f.library_title_id,
                rt_score: f.rt_score,
                viewing_count: f.viewing_count,
                list_count: f.list_count,
              }
            : null,
        }))
    : [];

  const status = new Map(
    db
      .prepare('SELECT * FROM showtime_sources')
      .all()
      .map((r) => [r.source, r])
  );
  // The everyday cinemas are always listed; a Cineplex cinema only once it has
  // been read here at least once (so installs without a key never mention it).
  const known = [...SOURCES, ...cineplex.THEATRES.filter((t) => status.has(t.id))];
  const sources = known.map((s) => {
    const row = status.get(s.id);
    return {
      source: s.id,
      name: s.name,
      last_ok_at: row ? row.last_ok_at : null,
      last_error: row ? row.last_error : null,
    };
  });

  return { today, sources, films, showtimes };
}

/** True once the fetch job has ever run here — used to decide whether to show the tab. */
function isEnabled(db) {
  try {
    return Boolean(db.prepare('SELECT 1 FROM showtime_sources LIMIT 1').get());
  } catch {
    return false;
  }
}

module.exports = {
  SOURCES,
  allSources,
  refreshAll,
  saveSource,
  matchTmdb,
  listShowtimes,
  isEnabled,
};
