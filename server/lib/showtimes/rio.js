/**
 * Rio Theatre (riotheatre.ca).
 *
 * The easy one: the site publishes a feed of its film screenings as JSON
 * (structured data meant for programs), so there is no page-reading here.
 * Live events (comedy, burlesque, concerts) are in a different feed and are
 * deliberately left out — this page is about films.
 */
const { decodeEntities } = require('./util');

const FEED_URL = 'https://riotheatre.ca/wp-json/barker/v1/movies-feed';

/** @param {Array} feed - the parsed movies-feed JSON */
function parse(feed) {
  if (!Array.isArray(feed)) throw new Error('Rio feed was not a list');
  const films = [];
  for (const entry of feed) {
    const movie = entry && entry.movie;
    if (!movie || !movie.name) continue;
    const showtimes = (entry.sessions || [])
      .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && /^\d{2}:\d{2}$/.test(s.time))
      .map((s) => ({
        date: s.date,
        time: s.time,
        venue: null,
        ticket_url: s.purchase_link || movie.link || null,
        sold_out: s.sold_out ? 1 : 0,
      }));
    films.push({
      source_key: String(movie.id || movie.link),
      title: decodeEntities(movie.name).trim(),
      url: movie.link || null,
      year: Number(movie.release_year) || null,
      showtimes,
    });
  }
  return films;
}

async function fetchFilms({ fetchText }) {
  return parse(JSON.parse(await fetchText(FEED_URL)));
}

module.exports = { id: 'rio', name: 'Rio Theatre', parse, fetchFilms, FEED_URL };
