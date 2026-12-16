/**
 * VIFF Centre (viff.org) — the year-round cinema, not the autumn festival.
 *
 * The "What's On" listing is spread over several pages of film cards. Each card
 * has the title, director, running time, blurb, and the film's next THREE
 * screenings. A film with more than three shows a "View N more dates" link, and
 * for those (only) we read the film's own page, which lists every screening.
 *
 * So one refresh is ~7 listing pages plus one page per long-running film. The
 * requests are spaced out (see `pause`) to be a polite visitor.
 */
const {
  text,
  to24h,
  monthNumber,
  isoDate,
  inferYear,
  decodeEntities,
  vancouverToday,
} = require('./util');

const LISTING_URL = 'https://viff.org/whats-on/';
const MAX_PAGES = 25; // safety stop; the listing is normally under 10 pages

/** Shorten "VIFF Centre - Lochmaddy Studio Theatre" to "Lochmaddy Studio Theatre". */
function cleanVenue(raw) {
  const v = text(raw).replace(/^VIFF Centre\s*[-–]\s*/i, '');
  return v || null;
}

/** Pull the screenings out of one or more <div class="c-event-instance"> blocks. */
function parseInstances(html, today, fixedDate = null) {
  const out = [];
  for (const block of html.split(/<div class="c-event-instance">/).slice(1)) {
    const time = to24h(text((block.match(/c-event-instance__time">([\s\S]*?)<\/div>/) || [])[1]));
    let date = fixedDate;
    if (!date) {
      // "Mon Dec 14" — no year on the listing cards.
      const d = text((block.match(/c-event-instance__date">([\s\S]*?)<\/div>/) || [])[1]);
      const m = d.match(/([A-Za-z]{3,})\s+(\d{1,2})$/);
      const month = m && monthNumber(m[1]);
      if (month) date = inferYear(month, Number(m[2]), today);
    }
    if (!time || !date) continue;
    const venue = block.match(/c-event-instance__venue">([\s\S]*?)<\/span>/);
    const book = block.match(/class="c-event-instance__btn[^"]*"\s+href="([^"]+)"/);
    out.push({
      date,
      time,
      venue: venue ? cleanVenue(venue[1]) : null,
      ticket_url: book ? decodeEntities(book[1]) : null,
      sold_out: /sold\s*out/i.test(text(block)) ? 1 : 0,
    });
  }
  return out;
}

/**
 * One listing page → films (each with up to three screenings) and whether there
 * is a following page.
 */
function parseListing(html, today = vancouverToday()) {
  const films = [];
  for (const card of html.split(/<div class="c-event-card c-event-card--listing[^"]*">/).slice(1)) {
    const title = card.match(
      /<h3 class="c-event-card__title">\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/
    );
    if (!title) continue;
    const url = decodeEntities(title[1]);
    const subtitle = text((card.match(/c-event-card__subtitle">([\s\S]*?)<\/div>/) || [])[1]);
    const duration = text((card.match(/c-event-card__duration">([\s\S]*?)<\/div>/) || [])[1]);
    const image = card.match(/<img\s+src="([^"?]+)/);
    films.push({
      source_key: url.replace(/^https?:\/\/[^/]+/, ''),
      title: text(title[2]),
      url,
      director: subtitle.replace(/^Dirs?\.\s*/i, '') || null,
      runtime_minutes: Number((duration.match(/(\d+)\s*min/) || [])[1]) || null,
      year: null,
      synopsis: text((card.match(/c-event-card__excerpt">([\s\S]*?)<\/p>/) || [])[1]) || null,
      image_url: image ? decodeEntities(image[1]) : null,
      hasMoreDates: /c-event-instance__show-more/.test(card),
      showtimes: parseInstances(card, today),
    });
  }
  const pages = [...html.matchAll(/\/whats-on\/page\/(\d+)\//g)].map((m) => Number(m[1]));
  return { films, lastPage: pages.length ? Math.max(...pages) : 1 };
}

/**
 * A film's own page → every screening, plus its year. Screenings there are
 * grouped under a "Monday December 14" heading per day. Only the booking
 * section is read, so the "Also Playing" cards further down are ignored.
 */
function parseDetail(html, today = vancouverToday()) {
  const showtimes = [];
  const sections = html.match(/<section class="c-event__instances[\s\S]*?<\/section>/g) || [];
  for (const section of sections) {
    for (const group of section.split(/<div class="c-event-instance__date-group">/).slice(1)) {
      const heading = text((group.match(/<h4[^>]*>([\s\S]*?)<\/h4>/) || [])[1]);
      const m = heading.match(/([A-Za-z]{3,})\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
      const month = m && monthNumber(m[1]);
      if (!month) continue;
      const date = m[3]
        ? isoDate(Number(m[3]), month, Number(m[2]))
        : inferYear(month, Number(m[2]), today);
      showtimes.push(...parseInstances(group, today, date));
    }
  }
  const year = html.match(
    /c-event__details-title">\s*Year\s*<\/div>\s*<div class="c-event__details-details">\s*<p>\s*(\d{4})/
  );
  return { showtimes, year: year ? Number(year[1]) : null };
}

async function fetchFilms({ fetchText, pause = () => {}, today = vancouverToday() }) {
  const films = new Map();
  let lastPage = 1;
  for (let page = 1; page <= lastPage && page <= MAX_PAGES; page++) {
    if (page > 1) await pause();
    const html = await fetchText(page === 1 ? LISTING_URL : `${LISTING_URL}page/${page}/`);
    const parsed = parseListing(html, today);
    if (page === 1 && parsed.films.length === 0) {
      throw new Error('VIFF listing had no film cards (page layout changed?)');
    }
    lastPage = Math.max(lastPage, parsed.lastPage);
    for (const film of parsed.films)
      if (!films.has(film.source_key)) films.set(film.source_key, film);
  }

  for (const film of films.values()) {
    if (film.hasMoreDates) {
      await pause();
      try {
        const detail = parseDetail(await fetchText(film.url), today);
        // Only trust the film page if it found at least what the card showed.
        if (detail.showtimes.length >= film.showtimes.length) film.showtimes = detail.showtimes;
        if (detail.year) film.year = detail.year;
      } catch (e) {
        // Keep the three dates from the card rather than losing the film.
        console.warn(`[showtimes] VIFF: couldn't read ${film.url}: ${e.message}`);
      }
    }
    delete film.hasMoreDates;
  }
  return [...films.values()];
}

module.exports = {
  id: 'viff',
  name: 'VIFF Centre',
  parseListing,
  parseDetail,
  fetchFilms,
  LISTING_URL,
};
