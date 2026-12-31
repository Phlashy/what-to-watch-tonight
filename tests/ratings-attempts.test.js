/**
 * The nightly ratings job used to retry a failing title every night forever: it
 * selected on `ratings_updated_at IS NULL` and only set that column on success.
 * Thirteen titles with bad TMDB matches were still being retried daily ten months
 * after they were added, and the noise hid every real failure in the log.
 *
 * These tests pin the behaviour that stopped it (migration 010).
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_RATING_ATTEMPTS,
  titlesNeedingRatings,
  recordRatingsFailure,
  clearRatingsFailures,
  clearAllRatingsFailures,
  countGivenUp,
} = require('../server/lib/ratings');
const { createTestDb } = require('./helpers');

/** A title with a TMDB match and no ratings yet — what the job looks for. */
function addTitle(db, title, overrides = {}) {
  const id = db
    .prepare("INSERT INTO titles (title, type, tmdb_id) VALUES (?, 'movie', ?)")
    .run(title, overrides.tmdb_id ?? Math.floor(Math.random() * 1e9)).lastInsertRowid;
  if (overrides.attempts) {
    db.prepare('UPDATE titles SET ratings_attempts = ? WHERE id = ?').run(overrides.attempts, id);
  }
  if (overrides.rated) {
    db.prepare("UPDATE titles SET ratings_updated_at = '2026-01-01' WHERE id = ?").run(id);
  }
  return id;
}

describe('ratings retry limit', () => {
  it('picks up an unrated title that has a TMDB match', () => {
    const db = createTestDb();
    const id = addTitle(db, 'Dune: Part Two');
    assert.deepEqual(
      titlesNeedingRatings(db).map((t) => t.id),
      [id]
    );
  });

  it('leaves alone a title that already has ratings', () => {
    const db = createTestDb();
    addTitle(db, 'Already Rated', { rated: true });
    assert.equal(titlesNeedingRatings(db).length, 0);
  });

  it('stops offering a title once it has failed MAX_RATING_ATTEMPTS times', () => {
    const db = createTestDb();
    const id = addTitle(db, 'No IMDb Id Anywhere');

    for (let i = 0; i < MAX_RATING_ATTEMPTS; i++) {
      assert.equal(
        titlesNeedingRatings(db).some((t) => t.id === id),
        true,
        `should still be in scope before attempt ${i + 1}`
      );
      recordRatingsFailure(db, id);
    }

    // This is the whole point: the next nightly run must not see it again.
    assert.equal(titlesNeedingRatings(db).length, 0);
    assert.equal(countGivenUp(db), 1);
  });

  it('counts each failure rather than just flagging one', () => {
    const db = createTestDb();
    const id = addTitle(db, 'Counts Up');
    recordRatingsFailure(db, id);
    recordRatingsFailure(db, id);
    const row = db.prepare('SELECT * FROM titles WHERE id = ?').get(id);
    assert.equal(row.ratings_attempts, 2);
    assert.ok(row.ratings_attempted_at, 'records when we last tried');
  });

  it('puts a title back in scope when its failures are cleared (a corrected match)', () => {
    const db = createTestDb();
    const id = addTitle(db, 'Fixed Match', { attempts: MAX_RATING_ATTEMPTS });
    assert.equal(titlesNeedingRatings(db).length, 0);

    clearRatingsFailures(db, id);
    assert.deepEqual(
      titlesNeedingRatings(db).map((t) => t.id),
      [id]
    );
  });

  it('clears every given-up title at once, for --retry-failed', () => {
    const db = createTestDb();
    addTitle(db, 'Gave Up A', { attempts: MAX_RATING_ATTEMPTS });
    addTitle(db, 'Gave Up B', { attempts: MAX_RATING_ATTEMPTS + 2 });
    const stillFine = addTitle(db, 'Never Failed');

    assert.equal(titlesNeedingRatings(db).length, 1);
    assert.equal(clearAllRatingsFailures(db), 2, 'only the failed ones are touched');
    assert.equal(titlesNeedingRatings(db).length, 3);
    assert.equal(countGivenUp(db), 0);

    // The healthy title was never given a counter to clear.
    const row = db.prepare('SELECT * FROM titles WHERE id = ?').get(stillFine);
    assert.equal(row.ratings_attempts, 0);
  });

  it('ignores a title with no TMDB match — there is nothing to look up', () => {
    const db = createTestDb();
    db.prepare("INSERT INTO titles (title, type) VALUES ('No TMDB Match', 'movie')").run();
    assert.equal(titlesNeedingRatings(db).length, 0);
  });
});
