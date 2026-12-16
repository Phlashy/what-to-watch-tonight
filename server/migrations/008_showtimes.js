/**
 * 008 — cinema showtimes ("In Theatres").
 *
 * A nightly job (scripts/fetch-showtimes.js) reads the public schedules of a few
 * local cinemas and stores them here so the app can show one combined listing.
 *
 *  - theatre_films   one row per film per cinema (the cinema's own title, link,
 *                    blurb), plus an optional TMDB match so it can be tied to a
 *                    title already in the library (poster, "seen it", RT score).
 *  - showtimes       one row per screening. `date` (YYYY-MM-DD) and `time`
 *                    (HH:MM, 24h) are the wall-clock time the cinema posts —
 *                    i.e. Vancouver time. They are deliberately NOT converted
 *                    to UTC: a screening is "7:00 pm at the Rio", full stop.
 *  - showtime_sources  the result of the last fetch per cinema, so the page can
 *                    say "VIFF couldn't be read last night" instead of silently
 *                    showing stale or missing listings.
 *
 * These tables are a cache of other people's websites — safe to wipe; the next
 * fetch rebuilds them. Nothing else in the app references them.
 */
module.exports = {
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS theatre_films (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        source_key TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT,
        director TEXT,
        runtime_minutes INTEGER,
        year INTEGER,
        synopsis TEXT,
        image_url TEXT,
        tmdb_id INTEGER,
        tmdb_poster_url TEXT,
        tmdb_checked_at TEXT,
        first_seen_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (source, source_key)
      );

      CREATE TABLE IF NOT EXISTS showtimes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        film_id INTEGER NOT NULL REFERENCES theatre_films(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        venue TEXT,
        ticket_url TEXT,
        sold_out INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_showtimes_date ON showtimes(date, time);
      CREATE INDEX IF NOT EXISTS idx_showtimes_film ON showtimes(film_id);

      CREATE TABLE IF NOT EXISTS showtime_sources (
        source TEXT PRIMARY KEY,
        last_attempt_at TEXT,
        last_ok_at TEXT,
        last_error TEXT,
        showtime_count INTEGER DEFAULT 0
      );
    `);
  },

  down(db) {
    db.exec(`
      DROP TABLE IF EXISTS showtimes;
      DROP TABLE IF EXISTS theatre_films;
      DROP TABLE IF EXISTS showtime_sources;
    `);
  },
};
