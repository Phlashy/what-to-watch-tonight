const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// The client is ES modules and has no test runner of its own. This file has no
// imports, so it can be loaded straight from its source text.
describe('isFamilyMovieNight', () => {
  const family = ['Gordon', 'Nupur', 'Arianne', 'Davin'];
  const friday = new Date(2026, 11, 25, 19, 0);
  const thursday = new Date(2026, 11, 24, 19, 0);
  let isFamilyMovieNight;

  before(async () => {
    const src = fs.readFileSync(path.join(__dirname, '../client/src/lib/movieNight.js'), 'utf8');
    ({ isFamilyMovieNight } = await import(`data:text/javascript,${encodeURIComponent(src)}`));
  });

  it('is on for a Friday with the whole family, with or without friends', () => {
    assert.equal(isFamilyMovieNight(family, family, friday), true);
    assert.equal(isFamilyMovieNight([...family, 'Sam'], family, friday), true);
  });

  it('is off when someone is missing, or on any other night', () => {
    assert.equal(isFamilyMovieNight(['Gordon', 'Davin'], family, friday), false);
    assert.equal(isFamilyMovieNight(family, family, thursday), false);
  });
});
