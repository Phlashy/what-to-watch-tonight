/**
 * Shared ratings logic — used by the backfill script (scripts/enrich-ratings.js),
 * the refresh route (server/routes/ratings.js), and the TMDB re-match handler
 * (server/routes/tmdb.js) so all three resolve IMDb ids and parse OMDb the same way.
 *
 * Rotten Tomatoes has no public API, so scores come from OMDb (omdbapi.com), keyed
 * by IMDb id. The IMDb id itself comes from TMDB's /external_ids (movies and shows).
 */
const { redactUrl } = require('./redact');

const TMDB_BASE = 'https://api.themoviedb.org/3';
const OMDB_BASE = 'https://www.omdbapi.com/';

// 10s ceiling so a hung upstream can't hang our request.
async function fetchJSON(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  // redactUrl, because the key rides in the query string and this message is logged.
  if (!res.ok) throw new Error(`${res.status}: ${redactUrl(url)}`);
  return res.json();
}

/**
 * Pull a tt-style IMDb id out of a raw id or an imdb.com URL the user pasted.
 * Returns the normalised id (e.g. "tt0117951") or null if none is present.
 */
function parseImdbId(input) {
  if (!input) return null;
  const m = String(input).match(/tt\d{6,}/i);
  return m ? m[0].toLowerCase() : null;
}

/** TMDB id → IMDb id. Movies and shows live under different path segments. */
async function getImdbIdFromTmdb(tmdbId, type, apiKey) {
  const endpoint = type === 'show' ? 'tv' : 'movie';
  const data = await fetchJSON(`${TMDB_BASE}/${endpoint}/${tmdbId}/external_ids?api_key=${apiKey}`);
  return data.imdb_id || null;
}

/**
 * OMDb's `Rated` field carries several flavours of "we don't know": the literal
 * string "N/A", plus distributor-era labels that tell a viewer nothing about age
 * suitability. Treat all of them as absent so the UI shows no badge rather than a
 * meaningless one.
 */
const UNKNOWN_CERTIFICATES = new Set([
  'N/A',
  'NOT RATED',
  'UNRATED',
  'NR',
  'APPROVED',
  'PASSED',
  '',
]);

/** OMDb `Rated` → a certificate worth showing, or null. */
function parseContentRating(rated) {
  if (!rated) return null;
  const value = String(rated).trim();
  return UNKNOWN_CERTIFICATES.has(value.toUpperCase()) ? null : value;
}

/**
 * OMDb lookup by IMDb id → { rt, imdb, metacritic, contentRating, omdbTitle, omdbYear }.
 * Any field may be null if OMDb lacks it; returns null entirely if OMDb has no
 * record for the id at all (e.g. "Incorrect IMDb ID").
 */
async function fetchOmdbRatings(imdbId, apiKey) {
  // Note: NOT passing &tomatoes=true. That flag makes OMDb scrape Rotten Tomatoes
  // live (2-10s, sometimes past our timeout) for fields we don't use — the RT
  // score is already in the standard response's Ratings array.
  const data = await fetchJSON(`${OMDB_BASE}?apikey=${apiKey}&i=${imdbId}`);
  if (data.Response === 'False') return null;

  const rtRaw = (data.Ratings || []).find((r) => r.Source === 'Rotten Tomatoes')?.Value; // "93%"
  const rt = rtRaw ? parseInt(rtRaw, 10) : null;
  const imdb = data.imdbRating && data.imdbRating !== 'N/A' ? parseFloat(data.imdbRating) : null;
  const metacritic =
    data.Metascore && data.Metascore !== 'N/A' ? parseInt(data.Metascore, 10) : null;

  return {
    rt: Number.isNaN(rt) ? null : rt,
    imdb: Number.isNaN(imdb) ? null : imdb,
    metacritic: Number.isNaN(metacritic) ? null : metacritic,
    // US certificate — "PG", "PG-13", "R" for films; "TV-14", "TV-MA" for shows.
    contentRating: parseContentRating(data.Rated),
    omdbTitle: data.Title || null,
    omdbYear: data.Year || null,
  };
}

/**
 * Which titles the nightly ratings job should try, and the bookkeeping that stops
 * it retrying a hopeless lookup forever (migration 010).
 *
 * Before this, the job selected on `ratings_updated_at IS NULL` alone and only
 * ever set that column on success — so a title OMDb had no answer for came back
 * every night indefinitely. Thirteen of them were still being retried daily ten
 * months on, and their noise hid every real failure in the log.
 */
const MAX_RATING_ATTEMPTS = 3;

/** Titles with a TMDB match, still unrated, that we haven't given up on. */
function titlesNeedingRatings(db, maxAttempts = MAX_RATING_ATTEMPTS) {
  return db
    .prepare(
      `SELECT * FROM titles
         WHERE tmdb_id IS NOT NULL
           AND ratings_updated_at IS NULL
           AND COALESCE(ratings_attempts, 0) < ?
       ORDER BY title ASC`
    )
    .all(maxAttempts);
}

/** Count one failed lookup against a title. */
function recordRatingsFailure(db, titleId) {
  db.prepare(
    `UPDATE titles SET
       ratings_attempts = COALESCE(ratings_attempts, 0) + 1,
       ratings_attempted_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(titleId);
}

/** Put a title back in scope — on success, or when its TMDB match is corrected. */
function clearRatingsFailures(db, titleId) {
  return db
    .prepare('UPDATE titles SET ratings_attempts = 0, ratings_attempted_at = NULL WHERE id = ?')
    .run(titleId).changes;
}

/** Same, for every given-up title at once (the --retry-failed flag). */
function clearAllRatingsFailures(db) {
  return db
    .prepare(
      'UPDATE titles SET ratings_attempts = 0, ratings_attempted_at = NULL WHERE ratings_attempts > 0'
    )
    .run().changes;
}

/** How many we've set aside — so a run can say so instead of silently doing nothing. */
function countGivenUp(db, maxAttempts = MAX_RATING_ATTEMPTS) {
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM titles
         WHERE ratings_updated_at IS NULL AND COALESCE(ratings_attempts, 0) >= ?`
    )
    .get(maxAttempts).n;
}

module.exports = {
  parseImdbId,
  getImdbIdFromTmdb,
  fetchOmdbRatings,
  parseContentRating,
  MAX_RATING_ATTEMPTS,
  titlesNeedingRatings,
  recordRatingsFailure,
  clearRatingsFailures,
  clearAllRatingsFailures,
  countGivenUp,
};
