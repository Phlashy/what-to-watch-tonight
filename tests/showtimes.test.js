const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTestDb, seedTestData, createTestApp, request } = require('./helpers');

const rio = require('../server/lib/showtimes/rio');
const cinematheque = require('../server/lib/showtimes/cinematheque');
const viff = require('../server/lib/showtimes/viff');
const util = require('../server/lib/showtimes/util');
const showtimes = require('../server/lib/showtimes');

// Saved (trimmed) copies of the real pages, captured 14 Dec 2026. The readers
// pick data out of each site's markup, so these are the canary: if a site is
// redesigned, refresh the sample and the failing assertions show what moved.
// Nothing in this file touches the network or the real database.
const fixture = (name) =>
  fs.readFileSync(path.join(__dirname, 'fixtures', 'showtimes', name), 'utf8');
const TODAY = '2026-12-14';

describe('showtimes: text helpers', () => {
  it('converts 12-hour clock times to 24-hour', () => {
    assert.equal(util.to24h('7:05 pm'), '19:05');
    assert.equal(util.to24h('2:30', 'pm'), '14:30');
    assert.equal(util.to24h('12:00 pm'), '12:00');
    assert.equal(util.to24h('12:15 am'), '00:15');
    assert.equal(util.to24h('11:00', 'am'), '11:00');
    assert.equal(util.to24h('soon'), null);
  });

  it('gives a year-less date the nearest sensible year', () => {
    assert.equal(util.inferYear(12, 24, '2026-12-14'), '2026-12-24');
    // January seen in December is NEXT January, not eleven months ago.
    assert.equal(util.inferYear(1, 3, '2026-12-14'), '2027-01-03');
    // December seen in early January is the month just gone.
    assert.equal(util.inferYear(12, 31, '2027-01-02'), '2026-12-31');
  });

  it('normalises titles for matching', () => {
    assert.equal(
      util.normalizeTitle('Distance to Independence (Special Screening + Q&A)'),
      'distance to independence'
    );
    assert.equal(util.normalizeTitle('Amélie'), 'amelie');
    assert.equal(util.normalizeTitle('It’s a Wonderful Life'), 'it s a wonderful life');
  });

  it("reads today's date in Vancouver, not the host's zone", () => {
    // 06:30 UTC on the 15th is still 23:30 on the 14th in Vancouver (UTC-7).
    assert.equal(util.vancouverToday(new Date('2026-12-15T06:30:00Z')), '2026-12-14');
  });
});

describe('showtimes: Rio Theatre feed', () => {
  const films = rio.parse(JSON.parse(fixture('rio-movies-feed.json')));

  it('reads films and their screenings', () => {
    assert.equal(films.length, 3);
    const fatherland = films.find((f) => f.title === 'Fatherland');
    assert.equal(fatherland.showtimes.length, 2);
    assert.deepEqual(
      { date: fatherland.showtimes[0].date, time: fatherland.showtimes[0].time },
      { date: '2026-12-15', time: '18:30' }
    );
    assert.match(fatherland.showtimes[0].ticket_url, /^https:\/\//);
  });

  it('rejects something that is not the feed', () => {
    assert.throws(() => rio.parse({ code: 'rest_no_route' }));
  });
});

describe('showtimes: Cinematheque calendar', () => {
  const films = cinematheque.parse(fixture('cinematheque-calendar.html'));

  it('groups screenings by film across days', () => {
    const cameron = films.find((f) => f.title === 'Cameron Winter at Carnegie Hall');
    assert.ok(cameron, 'film found');
    assert.equal(cameron.url, 'https://thecinematheque.ca/films/2026/cameron-winter-carnegie-hall');
    const onThe13th = cameron.showtimes.filter((s) => s.date === '2026-12-13').map((s) => s.time);
    assert.deepEqual(onThe13th, ['14:30', '16:30', '21:00']);
  });

  it('uses the ticket link when one is on sale', () => {
    const cameron = films.find((f) => f.title === 'Cameron Winter at Carnegie Hall');
    const monday = cameron.showtimes.find((s) => s.date === '2026-12-14');
    assert.equal(monday.time, '18:30');
    assert.match(monday.ticket_url, /^https:\/\/tickets\.thecinematheque\.ca\//);
  });

  it('fails loudly when the calendar is missing', () => {
    assert.throws(() => cinematheque.parse('<html><body>Maintenance</body></html>'), /layout/);
  });
});

describe('showtimes: VIFF Centre', () => {
  it('reads film cards from a listing page', () => {
    const { films, lastPage } = viff.parseListing(fixture('viff-listing.html'), TODAY);
    assert.equal(lastPage, 7);
    assert.equal(films.length, 3);
    const hg = films[0];
    assert.equal(hg.title, 'High Ground');
    assert.equal(hg.director, 'Daniel Sharp');
    assert.equal(hg.runtime_minutes, 96);
    assert.equal(hg.hasMoreDates, true);
    assert.deepEqual(hg.showtimes[0], {
      date: '2026-12-14',
      time: '16:00',
      venue: 'VIFF Cinema',
      ticket_url: 'https://viff.org/whats-on/high-ground/book/EfgaHG53Px',
      sold_out: 0,
    });
  });

  it("reads every screening from a film's own page, ignoring 'Also Playing'", () => {
    const detail = viff.parseDetail(fixture('viff-detail.html'), TODAY);
    assert.equal(detail.year, 2026);
    assert.deepEqual(
      detail.showtimes.map((s) => `${s.date} ${s.time}`),
      ['2026-12-14 16:00', '2026-12-15 14:15', '2026-12-16 17:50', '2026-12-16 20:00']
    );
  });

  it('follows the pages and fills in films with more than three dates', async () => {
    const asked = [];
    const fetchText = async (url) => {
      asked.push(url);
      if (url === viff.LISTING_URL)
        return fixture('viff-listing.html').replace(/page\/[3-7]\//g, 'page/2/');
      if (url.endsWith('/page/2/')) return '<html><body>no more cards</body></html>';
      if (url === 'https://viff.org/whats-on/high-ground/') return fixture('viff-detail.html');
      throw new Error(`unexpected fetch: ${url}`);
    };
    const films = await viff.fetchFilms({ fetchText, today: TODAY });
    assert.equal(films.length, 3);
    assert.equal(films.find((f) => f.title === 'High Ground').showtimes.length, 4);
    assert.equal(films.find((f) => f.title === 'High Ground').year, 2026);
    assert.ok(asked.includes('https://viff.org/whats-on/page/2/'));
    assert.ok(!('hasMoreDates' in films[0]));
  });
});

describe('showtimes: Cineplex (optional, needs a key)', () => {
  const cineplex = require('../server/lib/showtimes/cineplex');
  const day = () => JSON.parse(fixture('cineplex-showtimes.json'));

  it('is switched off entirely when no key is configured', () => {
    assert.deepEqual(cineplex.sources(''), []);
    assert.deepEqual(
      cineplex.sources('k').map((s) => s.id),
      ['cineplex-fifth', 'cineplex-scotiabank', 'cineplex-ivillage']
    );
  });

  it('counts each physical screening once, however many ticket types list it', () => {
    const films = cineplex.parseDay(day());
    const avengers = films.find((f) => f.title === 'Avengers: Doomsday');
    // 4 in the AVX room (listed 4 ways), 4 ScreenX, 3 in 3D, 3 in the D-BOX
    // room (listed twice), 5 regular = 19 — the raw payload lists 26.
    assert.equal(avengers.showtimes.length, 19);
    assert.equal(avengers.runtime_minutes, 151);
    assert.equal(avengers.url, 'https://www.cineplex.com/Movie/avengers-doomsday');
    const avx = avengers.showtimes.find((s) => s.time === '19:10');
    assert.equal(avx.date, '2026-12-20');
    assert.equal(avx.venue, 'UltraAVX 3D', 'D-BOX / Dolby / laser are left off the label');
    assert.equal(avengers.showtimes.find((s) => s.time === '13:15').venue, null);
    const dune = films.find((f) => f.title === 'Dune: Part Three');
    assert.equal(dune.showtimes.filter((s) => s.venue === 'IMAX').length, 4);
  });

  it('only asks for bookable dates in the next two weeks', () => {
    const bookable = JSON.parse(fixture('cineplex-dates.json'));
    assert.deepEqual(cineplex.datesToFetch(bookable, '2026-12-21'), [
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
    ]);
    assert.throws(() => cineplex.datesToFetch({ statusCode: 401 }, '2026-12-21'));
  });

  it('reads one cinema: dates first, then a request per day, sending the key', async () => {
    const asked = [];
    const fetchText = async (url, opts) => {
      asked.push(url);
      assert.equal(opts.headers['Ocp-Apim-Subscription-Key'], 'test-key');
      if (url.includes('/dates/bookable'))
        return JSON.stringify([
          '2026-12-20T00:00:00',
          '2026-12-21T00:00:00',
          '2027-03-01T00:00:00',
        ]);
      const d = day();
      if (url.includes('date=12/21/2026')) {
        // Same films next day: screenings must merge under one film, not duplicate it.
        d[0].dates[0].movies = d[0].dates[0].movies.slice(1);
        for (const e of d[0].dates[0].movies[0].experiences)
          for (const s of e.sessions)
            s.showStartDateTime = s.showStartDateTime.replace('12-20', '12-21');
      }
      return JSON.stringify(d);
    };
    const [fifth] = cineplex.sources('test-key');
    const films = await fifth.fetchFilms({ fetchText, today: '2026-12-20' });
    assert.equal(asked.length, 3, 'dates + two days; the March date is outside the window');
    assert.ok(asked[1].includes('locationId=1149&date=12/20/2026'));
    assert.equal(films.length, 2);
    assert.equal(films.find((f) => f.title === 'Dune: Part Three').showtimes.length, 16);
  });
});

describe('showtimes: storing and serving', () => {
  let db, app, ids;
  const fakeSource = (id, films) => ({ id, name: id, fetchFilms: async () => films });
  const film = (key, title, times, extra = {}) => ({
    source_key: key,
    title,
    url: `https://example.test/${key}`,
    showtimes: times.map(([date, time]) => ({ date, time, venue: null, ticket_url: null })),
    ...extra,
  });

  beforeEach(() => {
    db = createTestDb();
    ids = seedTestData(db);
    app = createTestApp(db);
  });

  it('stores upcoming screenings and drops ones already past', async () => {
    const results = await showtimes.refreshAll(db, {
      today: TODAY,
      sources: [
        fakeSource('rio', [
          film('a', 'Die Hard', [
            ['2026-12-13', '19:00'],
            ['2026-12-24', '21:00'],
          ]),
        ]),
      ],
    });
    assert.deepEqual(results, [{ source: 'rio', name: 'rio', ok: true, count: 1 }]);
    const rows = db.prepare('SELECT date, time FROM showtimes').all();
    assert.deepEqual(rows, [{ date: '2026-12-24', time: '21:00' }]);
  });

  it('replaces a cinema’s listings on each run and forgets finished films', async () => {
    const run = (films) =>
      showtimes.refreshAll(db, { today: TODAY, sources: [fakeSource('rio', films)] });
    await run([
      film('a', 'Die Hard', [['2026-12-24', '21:00']]),
      film('b', 'Elf', [['2026-12-20', '14:00']]),
    ]);
    await run([film('a', 'Die Hard', [['2026-12-26', '19:00']])]);
    assert.deepEqual(db.prepare('SELECT title FROM theatre_films').all(), [{ title: 'Die Hard' }]);
    assert.deepEqual(db.prepare('SELECT date FROM showtimes').all(), [{ date: '2026-12-26' }]);
  });

  it('keeps the old listings when a cinema cannot be read, and says so', async () => {
    await showtimes.refreshAll(db, {
      today: TODAY,
      sources: [fakeSource('viff', [film('a', 'Akashi', [['2026-12-17', '17:00']])])],
    });
    const broken = {
      id: 'viff',
      name: 'VIFF Centre',
      fetchFilms: async () => {
        throw new Error('HTTP 503');
      },
    };
    const ok = fakeSource('rio', [film('b', 'Elf', [['2026-12-20', '14:00']])]);
    const results = await showtimes.refreshAll(db, { today: TODAY, sources: [broken, ok] });

    assert.equal(results[0].ok, false);
    assert.equal(results[1].ok, true, 'one failure does not stop the others');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM showtimes').get().n, 2, 'VIFF row survived');
    const row = db.prepare("SELECT * FROM showtime_sources WHERE source = 'viff'").get();
    assert.equal(row.last_error, 'HTTP 503');
    assert.ok(row.last_ok_at, 'still remembers the last good read');
  });

  it('treats an empty result as a failure rather than wiping the listings', async () => {
    const run = (films) =>
      showtimes.refreshAll(db, { today: TODAY, sources: [fakeSource('rio', films)] });
    await run([film('a', 'Die Hard', [['2026-12-24', '21:00']])]);
    const [result] = await run([]);
    assert.equal(result.ok, false);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM showtimes').get().n, 1);
  });

  it('matches films to TMDB strictly, and only once', async () => {
    await showtimes.refreshAll(db, {
      today: TODAY,
      sources: [
        fakeSource('rio', [
          film('a', 'Spirited Away (35mm)', [['2026-12-24', '21:00']]),
          film('b', 'Program Two: Mother and Daughter', [['2026-12-20', '14:00']]),
          film('c', 'Dune', [['2026-12-21', '19:00']], { year: 1984 }),
        ]),
      ],
    });
    let calls = 0;
    const fetchJson = async (url) => {
      calls++;
      if (url.includes('Spirited'))
        return {
          results: [
            { id: 129, title: 'Spirited Away', release_date: '2001-07-20', poster_path: '/s.jpg' },
          ],
        };
      if (url.includes('Dune'))
        return {
          results: [
            { id: 438631, title: 'Dune', release_date: '2021-09-15', popularity: 90 },
            { id: 841, title: 'Dune', release_date: '1984-12-14', popularity: 20 },
          ],
        };
      // A near-miss must NOT be accepted.
      return { results: [{ id: 999, title: 'Mother and Daughter', release_date: '2010-01-01' }] };
    };
    const opts = { apiKey: 'k', fetchJson, pause: () => {} };
    assert.deepEqual(await showtimes.matchTmdb(db, opts), { checked: 3, matched: 2 });

    const byTitle = Object.fromEntries(
      db
        .prepare('SELECT title, tmdb_id, tmdb_poster_url FROM theatre_films')
        .all()
        .map((r) => [r.title, r])
    );
    assert.equal(byTitle['Spirited Away (35mm)'].tmdb_id, 129);
    assert.match(byTitle['Spirited Away (35mm)'].tmdb_poster_url, /\/s\.jpg$/);
    assert.equal(
      byTitle['Dune'].tmdb_id,
      841,
      'the year picks the 1984 film, not the popular remake'
    );
    assert.equal(byTitle['Program Two: Mother and Daughter'].tmdb_id, null);

    await showtimes.matchTmdb(db, opts);
    assert.equal(calls, 3, 'already-checked films are not looked up again');
  });

  it('GET /api/showtimes links films to the library and reports each cinema', async () => {
    db.prepare('UPDATE titles SET tmdb_id = 129, rt_score = 96 WHERE id = ?').run(
      ids.titles.spiritedAway
    );
    db.prepare("INSERT INTO viewings (title_id, date) VALUES (?, '2025-05-01')").run(
      ids.titles.spiritedAway
    );
    const far = '2099-01-0';
    await showtimes.refreshAll(db, {
      today: TODAY,
      sources: [
        fakeSource('rio', [
          film('a', 'Spirited Away', [
            [`${far}2`, '19:00'],
            [`${far}1`, '21:00'],
          ]),
        ]),
        fakeSource('viff', [
          film('b', 'Akashi', [[`${far}1`, '17:00']], {
            director: 'Mayumi Yoshida',
            runtime_minutes: 105,
          }),
        ]),
      ],
    });
    db.prepare("UPDATE theatre_films SET tmdb_id = 129 WHERE title = 'Spirited Away'").run();

    const res = await request(app).get('/api/showtimes');
    assert.equal(res.status, 200);
    assert.match(res.body.today, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(
      res.body.showtimes.map((s) => `${s.date} ${s.time}`),
      [`${far}1 17:00`, `${far}1 21:00`, `${far}2 19:00`],
      'ordered by date then time'
    );
    const spirited = res.body.films.find((f) => f.title === 'Spirited Away');
    assert.deepEqual(spirited.library, {
      title_id: ids.titles.spiritedAway,
      rt_score: 96,
      viewing_count: 1,
      list_count: 1,
    });
    assert.equal(spirited.runtime_minutes, 125, 'runtime borrowed from the library title');
    assert.equal(res.body.films.find((f) => f.title === 'Akashi').library, null);
    assert.deepEqual(
      res.body.sources.map((s) => s.source),
      ['rio', 'cinematheque', 'viff']
    );
    assert.equal(res.body.sources.find((s) => s.source === 'cinematheque').last_ok_at, null);

    const windowed = await request(app).get(`/api/showtimes?from=${far}2&to=${far}2`);
    assert.equal(windowed.body.showtimes.length, 1);
  });

  it('lists a Cineplex cinema only after it has been read here', async () => {
    const before = await request(app).get('/api/showtimes');
    assert.deepEqual(
      before.body.sources.map((s) => s.source),
      ['rio', 'cinematheque', 'viff']
    );
    await showtimes.refreshAll(db, {
      today: TODAY,
      sources: [fakeSource('cineplex-fifth', [film('a', 'Elsinore', [['2099-01-01', '19:00']])])],
    });
    const after = await request(app).get('/api/showtimes');
    assert.deepEqual(
      after.body.sources.map((s) => s.source),
      ['rio', 'cinematheque', 'viff', 'cineplex-fifth']
    );
    assert.equal(after.body.sources[3].name, 'Fifth Avenue Cinemas');
  });

  it('gives the same film at two cinemas one shared key, so the page can list it once', async () => {
    await showtimes.refreshAll(db, {
      today: TODAY,
      sources: [
        fakeSource('rio', [film('a', 'Werwulf', [['2099-01-01', '19:00']])]),
        fakeSource('viff', [
          film('b', 'WERWULF (35mm)', [['2099-01-01', '21:00']]),
          film('c', 'Elsinore', [['2099-01-01', '18:00']]),
        ]),
      ],
    });
    const res = await request(app).get('/api/showtimes');
    const key = (title) => res.body.films.find((f) => f.title === title).group_key;
    assert.ok(key('Werwulf'));
    assert.equal(key('Werwulf'), key('WERWULF (35mm)'));
    assert.notEqual(key('Werwulf'), key('Elsinore'));
    // tmdb_id is sent too (null when unmatched) so the page can log a viewing
    assert.ok(res.body.films.every((f) => 'tmdb_id' in f));
  });

  it('only switches the tab on once the fetch job has run', async () => {
    assert.equal(showtimes.isEnabled(db), false);
    await showtimes.refreshAll(db, {
      today: TODAY,
      sources: [fakeSource('rio', [film('a', 'Elf', [['2026-12-20', '14:00']])])],
    });
    assert.equal(showtimes.isEnabled(db), true);
  });
});
