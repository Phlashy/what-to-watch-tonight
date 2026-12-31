/**
 * 010 — remember that a ratings lookup was tried and failed.
 *
 * The nightly job picks titles with `ratings_updated_at IS NULL`, and only sets
 * that column on success. So any title OMDb can't answer for was re-attempted
 * every single night, forever: 13 titles were still being retried daily ten
 * months after they were added, and their failures buried every real error in
 * the log.
 *
 * These two columns let the job give up after a few goes:
 *   ratings_attempts     — how many times we've tried and failed
 *   ratings_attempted_at — when we last tried
 *
 * Nothing is lost by stopping. A title that can't be rated usually has a bad
 * TMDB match (fix the match, then `npm run enrich:ratings -- --retry-failed`)
 * or is too new for OMDb to have data (same flag, later).
 */
module.exports = {
  up(db) {
    for (const sql of [
      'ALTER TABLE titles ADD COLUMN ratings_attempts INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE titles ADD COLUMN ratings_attempted_at TEXT',
    ]) {
      try {
        db.exec(sql);
      } catch (e) {
        if (!/duplicate column name/i.test(e.message)) throw e;
      }
    }
  },

  down(db) {
    for (const col of ['ratings_attempts', 'ratings_attempted_at']) {
      try {
        db.exec(`ALTER TABLE titles DROP COLUMN ${col}`);
      } catch {
        /* best effort */
      }
    }
  },
};
