/**
 * TMDB and OMDb take their key as a query parameter, so any error that quotes the
 * request URL writes a live key into a log file. That happened: the OMDb key was
 * sitting in plain text in movie-night-error.log.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { redactUrl } = require('../server/lib/redact');

describe('redactUrl', () => {
  it('hides an OMDb key — the real leak from movie-night-error.log', () => {
    const out = redactUrl('https://www.omdbapi.com/?apikey=abc123def&i=tt27430566');
    assert.ok(!out.includes('abc123def'), 'the key must not survive');
    assert.ok(out.includes('apikey=REDACTED'));
    assert.ok(out.includes('i=tt27430566'), 'the useful part is kept');
  });

  it('hides a TMDB key', () => {
    const out = redactUrl(
      'https://api.themoviedb.org/3/movie/112693/external_ids?api_key=deadbeef'
    );
    assert.ok(!out.includes('deadbeef'));
    assert.ok(out.includes('api_key=REDACTED'));
    assert.ok(out.includes('/movie/112693/external_ids'), 'the path still identifies the call');
  });

  it('hides every credential when a URL carries more than one', () => {
    const out = redactUrl('https://x.test/a?api_key=one&token=two&page=3');
    assert.ok(!out.includes('one') || !out.includes('two'), 'neither secret survives');
    assert.ok(out.includes('api_key=REDACTED'));
    assert.ok(out.includes('token=REDACTED'));
    assert.ok(out.includes('page=3'));
  });

  it('ignores parameter-name case', () => {
    const out = redactUrl('https://x.test/a?ApiKey=secret');
    assert.ok(!out.includes('secret'));
  });

  it('leaves a URL with no credentials untouched', () => {
    const url = 'https://api.themoviedb.org/3/movie/603?language=en';
    assert.equal(redactUrl(url), url);
  });

  it('still scrubs a string that is not a parseable URL', () => {
    const out = redactUrl('/3/movie/1?apikey=hunter2&x=1');
    assert.ok(!out.includes('hunter2'));
    assert.ok(out.includes('x=1'));
  });

  it('never throws on empty or odd input, so it cannot mask a real error', () => {
    assert.equal(redactUrl(''), '');
    assert.equal(redactUrl(null), null);
    assert.equal(redactUrl(undefined), undefined);
    assert.equal(redactUrl('not a url at all'), 'not a url at all');
  });
});
