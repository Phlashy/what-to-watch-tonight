const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// Client code with no imports, loaded straight from its source text (see movie-night.test.js).
describe('sortTitles', () => {
  let sort;
  before(async () => {
    const src = fs.readFileSync(path.join(__dirname, '../client/src/lib/sortTitles.js'), 'utf8');
    const { sortTitles } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
    sort = (how) => sortTitles(titles, how).map((t) => t.title);
  });

  const titles = [
    { title: 'Seen lately', year: 1990, last_watched: '2026-12-01', added_at: '2026-01-01' },
    { title: 'Not seen', year: 2020, avg_rating: null, added_at: '2026-03-01' },
    { title: 'Seen long ago', year: null, last_watched: '2020-05-05', avg_rating: 9 },
    { title: 'Also not seen', year: 2001, avg_rating: 7, added_at: '2026-02-01' },
  ];

  it('unwatched first, then watched longest ago', () => {
    assert.deepEqual(sort('unwatched'), [
      'Not seen',
      'Also not seen',
      'Seen long ago',
      'Seen lately',
    ]);
  });

  it('recently added, highest rated, newest and A–Z, with missing values last', () => {
    assert.deepEqual(sort('recent').slice(0, 3), ['Not seen', 'Also not seen', 'Seen lately']);
    assert.deepEqual(sort('rating').slice(0, 2), ['Seen long ago', 'Also not seen']);
    assert.equal(sort('year').at(-1), 'Seen long ago');
    assert.equal(sort('title')[0], 'Also not seen');
  });

  it('keeps the order for anything else, and never changes the original', () => {
    const before = titles.map((t) => t.title);
    assert.deepEqual(sort('manual'), before);
    assert.deepEqual(
      titles.map((t) => t.title),
      before
    );
  });
});
