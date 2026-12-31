const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { migrate, rollbackLast } = require('../server/lib/migrate');

const hasTable = (db, name) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(name);
const hasIndex = (db, name) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name = ?").get(name);
const hasColumn = (db, table, col) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((c) => c.name === col);

describe('migration runner', () => {
  it('applies all migrations on a fresh database', () => {
    const db = new Database(':memory:');
    const ran = migrate(db);
    assert.deepEqual(ran, [
      '001_initial',
      '002_incremental',
      '003_index_viewing_people_person',
      '004_lists_icon',
      '005_ratings',
      '006_unique_tmdb_id',
      '007_content_rating',
      '008_showtimes',
      '009_option_boards',
      '010_ratings_attempts',
    ]);
    assert.ok(hasColumn(db, 'lists', 'icon'));
    assert.ok(hasColumn(db, 'titles', 'rt_score'));
    assert.ok(hasColumn(db, 'titles', 'content_rating'));
    assert.ok(hasColumn(db, 'titles', 'ratings_attempts'));
    assert.ok(hasColumn(db, 'titles', 'ratings_attempted_at'));
    assert.ok(hasIndex(db, 'idx_titles_tmdb_id_unique'));
    assert.ok(hasTable(db, 'titles'));
    assert.ok(hasTable(db, 'collection'));
    assert.ok(hasTable(db, 'show_status'));
    assert.ok(hasTable(db, 'option_boards'));
    assert.ok(hasTable(db, 'option_candidates'));
    assert.ok(hasTable(db, 'option_votes'));
    assert.ok(hasColumn(db, 'viewings', 'picked_by'));
    assert.ok(hasIndex(db, 'idx_viewing_people_person'));
    db.close();
  });

  it('is idempotent — a second run applies nothing', () => {
    const db = new Database(':memory:');
    migrate(db);
    assert.deepEqual(migrate(db), []);
    db.close();
  });

  it('rollbackLast reverses migrations newest-first, and migrate re-applies them', () => {
    const db = new Database(':memory:');
    migrate(db);
    assert.equal(rollbackLast(db), '010_ratings_attempts');
    assert.ok(!hasColumn(db, 'titles', 'ratings_attempts'), 'titles.ratings_attempts dropped');
    assert.equal(rollbackLast(db), '009_option_boards');
    assert.ok(!hasTable(db, 'option_boards'), 'option_boards dropped');
    assert.equal(rollbackLast(db), '008_showtimes');
    assert.ok(!hasTable(db, 'showtimes'), 'showtimes tables dropped');
    assert.equal(rollbackLast(db), '007_content_rating');
    assert.ok(!hasColumn(db, 'titles', 'content_rating'), 'titles.content_rating dropped');
    assert.equal(rollbackLast(db), '006_unique_tmdb_id');
    assert.ok(!hasIndex(db, 'idx_titles_tmdb_id_unique'), 'unique tmdb_id index dropped');
    assert.equal(rollbackLast(db), '005_ratings');
    assert.ok(!hasColumn(db, 'titles', 'rt_score'), 'titles.rt_score dropped');
    assert.equal(rollbackLast(db), '004_lists_icon');
    assert.ok(!hasColumn(db, 'lists', 'icon'), 'lists.icon dropped');
    assert.equal(rollbackLast(db), '003_index_viewing_people_person');
    assert.ok(!hasIndex(db, 'idx_viewing_people_person'), 'index dropped');
    assert.equal(rollbackLast(db), '002_incremental');
    assert.ok(!hasTable(db, 'collection'), 'collection dropped');
    assert.ok(!hasColumn(db, 'viewings', 'picked_by'), 'picked_by dropped');
    assert.deepEqual(
      migrate(db),
      [
        '002_incremental',
        '003_index_viewing_people_person',
        '004_lists_icon',
        '005_ratings',
        '006_unique_tmdb_id',
        '007_content_rating',
        '008_showtimes',
        '009_option_boards',
        '010_ratings_attempts',
      ],
      're-applies'
    );
    assert.ok(hasTable(db, 'collection'));
    assert.ok(hasColumn(db, 'viewings', 'picked_by'));
    assert.ok(hasIndex(db, 'idx_viewing_people_person'));
    assert.ok(hasIndex(db, 'idx_titles_tmdb_id_unique'));
    db.close();
  });
});
