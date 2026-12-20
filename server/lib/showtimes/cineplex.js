/**
 * Cineplex — three Vancouver cinemas only (Fifth Avenue, Scotiabank Theatre,
 * International Village).
 *
 * UNOFFICIAL. Cineplex has no public feed. This asks the same data service the
 * cineplex.com website itself uses, with the key that site hands to every
 * visitor's browser. Their site asks automated readers to stay away, so this is
 * kept deliberately small: three cinemas, the next two weeks only, run twice a
 * week (not daily like the others), with a pause between requests. It may stop
 * working without warning — when it does, these cinemas keep their last
 * listings and the page says so, exactly like any other cinema.
 *
 * The key is NOT in this repo. It is read from CINEPLEX_API_KEY in .env; with no
 * key set these cinemas are simply skipped (see docs/SHOWTIMES.md for where the
 * key comes from). That also keeps other installs of this app from using it.
 *
 * Cineplex only posts a week at a time (new week appears mid-week), which is
 * why a couple of runs a week is enough.
 */
const API = 'https://apis.cineplex.com/prod/cpx/theatrical/api/v1';
const DAYS_AHEAD = 14;

const THEATRES = [
  { id: 'cineplex-fifth', name: 'Fifth Avenue Cinemas', locationId: 1149 },
  { id: 'cineplex-scotiabank', name: 'Scotiabank Theatre', locationId: 1422 },
  { id: 'cineplex-ivillage', name: 'International Village', locationId: 1147 },
];

// The formats worth showing on a screening. Everything else Cineplex lists
// ("Regular", "Laser Projection", "Dolby Atmos", "D-BOX" seats…) is noise here.
const HEADLINE_FORMATS = ['IMAX', 'UltraAVX', 'VIP', 'ScreenX', '4DX', '3D'];

function formatLabel(experienceTypes) {
  const kept = HEADLINE_FORMATS.filter((f) =>
    (experienceTypes || []).some((t) => String(t).toLowerCase().startsWith(f.toLowerCase()))
  );
  return kept.length ? kept.join(' ') : null;
}

function addDays(iso, days) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ["2026-12-19T00:00:00", …] → the dates from today to DAYS_AHEAD days out. */
function datesToFetch(bookable, today) {
  if (!Array.isArray(bookable)) throw new Error('Cineplex dates were not a list');
  const last = addDays(today, DAYS_AHEAD);
  return [...new Set(bookable.map((d) => String(d).slice(0, 10)))]
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today && d <= last)
    .sort();
}

/**
 * One day's showtimes response → films with screenings.
 *
 * The same physical screening is listed several times (once per ticket type,
 * e.g. with and without D-BOX seats), so screenings are de-duplicated by
 * start time + auditorium.
 */
function parseDay(payload) {
  if (!Array.isArray(payload)) throw new Error('Cineplex showtimes were not a list');
  const films = new Map();
  const seen = new Set();
  for (const theatre of payload) {
    for (const day of theatre.dates || []) {
      for (const movie of day.movies || []) {
        if (!movie || !movie.name) continue;
        const key = String(movie.id || movie.filmUrl || movie.name);
        if (!films.has(key)) {
          films.set(key, {
            source_key: key,
            title: String(movie.name).trim(),
            url: movie.detailPageUrl || null,
            runtime_minutes: Number(movie.runtimeInMinutes) || null,
            year: null,
            image_url: movie.mediumPosterImageUrl || null,
            showtimes: [],
          });
        }
        for (const exp of movie.experiences || []) {
          for (const s of exp.sessions || []) {
            // The cinema's own local time, e.g. "2026-12-20T19:10:00".
            const m = String(s.showStartDateTime || '').match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
            if (!m) continue;
            const dedupe = `${key}|${m[1]}|${m[2]}|${s.auditorium || exp.experienceTypes}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            films.get(key).showtimes.push({
              date: m[1],
              time: m[2],
              venue: formatLabel(exp.experienceTypes),
              ticket_url: s.ticketingUrl || movie.detailPageUrl || null,
              sold_out: s.isSoldOut ? 1 : 0,
            });
          }
        }
      }
    }
  }
  return [...films.values()];
}

/** Combine several days' films into one list per film. */
function mergeFilms(days) {
  const merged = new Map();
  for (const films of days) {
    for (const film of films) {
      const existing = merged.get(film.source_key);
      if (existing) existing.showtimes.push(...film.showtimes);
      else merged.set(film.source_key, { ...film, showtimes: [...film.showtimes] });
    }
  }
  return [...merged.values()];
}

function makeSource(theatre, apiKey) {
  return {
    id: theatre.id,
    name: theatre.name,
    async fetchFilms({ fetchText, pause = () => {}, today }) {
      const headers = { 'Ocp-Apim-Subscription-Key': apiKey };
      const get = async (path) => JSON.parse(await fetchText(`${API}${path}`, { headers }));
      const dates = datesToFetch(
        await get(`/dates/bookable?language=en&locationId=${theatre.locationId}`),
        today
      );
      const days = [];
      for (const date of dates) {
        await pause();
        const [y, m, d] = date.split('-');
        days.push(
          parseDay(
            await get(`/showtimes?language=en&locationId=${theatre.locationId}&date=${m}/${d}/${y}`)
          )
        );
      }
      return mergeFilms(days);
    },
  };
}

/** The Cineplex cinemas to read — none unless a key is configured. */
function sources(apiKey = process.env.CINEPLEX_API_KEY) {
  return apiKey ? THEATRES.map((t) => makeSource(t, apiKey)) : [];
}

module.exports = { THEATRES, sources, parseDay, datesToFetch, mergeFilms, formatLabel };
