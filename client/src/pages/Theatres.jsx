import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import ErrorState from '../components/ErrorState';
import LogViewing from '../components/LogViewing';
import { findOrCreateTitleFromTmdb } from '../lib/tmdb';
import { usePersistedState } from '../lib/usePersistedState';

/**
 * In Theatres — one combined schedule for the Rio, the Cinematheque and VIFF
 * Centre. The data is gathered once a day by `npm run showtimes` on the server;
 * this page only reads what that job stored (GET /api/showtimes).
 *
 * Pick a day, optionally narrow by time of day and tick or untick cinemas.
 * Each film is listed once per day; tap it for its times at each cinema (each
 * time opens its tickets), its blurb and the other days it plays.
 */

const CINEMAS = {
  rio: { short: 'Rio', chip: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  cinematheque: {
    short: 'Cinematheque',
    chip: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  viff: { short: 'VIFF', chip: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  // Cineplex cinemas only appear where the server reads them (see /api/showtimes `sources`).
  'cineplex-fifth': {
    short: 'Fifth Ave',
    chip: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  },
  'cineplex-scotiabank': {
    short: 'Scotiabank',
    chip: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  'cineplex-ivillage': {
    short: 'Intl Village',
    chip: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  },
};

const TIME_FILTERS = [
  { value: 'any', label: 'Any time', test: () => true },
  { value: 'day', label: 'Before 5pm', test: (t) => t < '17:00' },
  { value: 'evening', label: '5pm–8pm', test: (t) => t >= '17:00' && t < '20:00' },
  { value: 'late', label: 'After 8pm', test: (t) => t >= '20:00' },
];

// Dates are plain YYYY-MM-DD strings (the cinema's own wall-clock date), so
// build a Date at noon UTC and format in UTC — the label can't slip a day
// whatever zone the phone is in.
function dateParts(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  const fmt = (opts) => new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', ...opts }).format(d);
  return {
    weekday: fmt({ weekday: 'short' }),
    day: fmt({ day: 'numeric' }),
    month: fmt({ month: 'short' }),
    long: fmt({ weekday: 'long', month: 'long', day: 'numeric' }),
  };
}

function formatTime(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function endTime(hhmm, runtime) {
  if (!runtime) return null;
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + runtime;
  return formatTime(`${Math.floor(total / 60) % 24}:${String(total % 60).padStart(2, '0')}`);
}

const FALLBACK_CHIP = 'bg-slate-800 text-slate-300 border-slate-700';
const cinemaOf = (source) => CINEMAS[source] || { short: source, chip: FALLBACK_CHIP };
const firstOf = (entries, pick) => entries.map(pick).find((v) => v != null && v !== '') ?? null;

/** A showing as a chip: opens its tickets, or struck through when sold out. */
function TimeChip({ show }) {
  const label = (
    <>
      {formatTime(show.time)}
      {show.venue && <span className="opacity-60"> {show.venue}</span>}
    </>
  );
  const cls = 'text-xs rounded-md px-2 py-1 tabular-nums';
  return show.sold_out || !show.ticket_url ? (
    <span className={`${cls} bg-slate-900 text-slate-600 ${show.sold_out ? 'line-through' : ''}`}>
      {label}
    </span>
  ) : (
    <a
      href={show.ticket_url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${cls} bg-slate-800 hover:bg-slate-700 text-slate-200`}
    >
      {label}
    </a>
  );
}

/**
 * One film on the chosen day, listed once however many cinemas are showing it.
 * Closed, it shows the first time and which cinemas have it; tapped open, it
 * lists every time by cinema (each time opens its tickets), the blurb and the
 * other days it plays.
 *
 * `entries` is one item per cinema: { film, shows } — the same film is a
 * separate record at each cinema, matched up by the server's `group_key`.
 */
function FilmRow({ entries, expanded, onToggle, otherShows, filmsById, onLog }) {
  const shows = entries.flatMap((e) => e.shows).sort((x, y) => x.time.localeCompare(y.time));
  const first = shows[0];
  const title = entries[0].film.title;
  const library = firstOf(entries, (e) => e.film.library);
  const poster =
    firstOf(entries, (e) => e.film.poster_url) || firstOf(entries, (e) => e.film.image_url);
  const runtime = firstOf(entries, (e) => e.film.runtime_minutes);
  const year = firstOf(entries, (e) => e.film.year);
  const director = firstOf(entries, (e) => e.film.director);
  const synopsis = firstOf(entries, (e) => e.film.synopsis);
  const seen = library && library.viewing_count > 0;
  const ends = endTime(first.time, runtime);
  const meta = [year, director && `Dir. ${director}`, runtime && `${runtime} min`].filter(Boolean);
  const allSoldOut = shows.every((s) => s.sold_out);

  // Other days: date → cinema → times
  const byDay = new Map();
  for (const o of otherShows) {
    const source = filmsById.get(o.film_id).source;
    if (!byDay.has(o.date)) byDay.set(o.date, new Map());
    const day = byDay.get(o.date);
    day.set(source, [...(day.get(source) || []), o.time]);
  }
  const otherDays = [...byDay.entries()];

  return (
    <li className="border-b border-slate-800/60">
      <button
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full text-left px-4 py-3 flex gap-3 items-start hover:bg-slate-900/60 transition-colors"
      >
        <div className="w-16 flex-shrink-0 pt-0.5">
          <div className="text-sm font-semibold text-slate-100 tabular-nums whitespace-nowrap">
            {formatTime(first.time)}
          </div>
          {shows.length > 1 ? (
            <div className="text-[11px] text-slate-500">+{shows.length - 1} more</div>
          ) : (
            ends && <div className="text-[11px] text-slate-500 tabular-nums">to {ends}</div>
          )}
        </div>
        {poster ? (
          <img
            src={poster}
            alt=""
            loading="lazy"
            className="w-10 h-[60px] rounded object-cover flex-shrink-0 bg-slate-800"
          />
        ) : (
          <div className="w-10 h-[60px] rounded bg-slate-800 flex-shrink-0 flex items-center justify-center text-slate-600 text-lg">
            🎞️
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className={`font-medium leading-snug ${seen ? 'text-slate-400' : 'text-slate-100'}`}>
            {title}
          </div>
          {meta.length > 0 && (
            <div className="text-xs text-slate-500 mt-0.5 truncate">{meta.join(' · ')}</div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
            {entries.map(({ film }) => (
              <span
                key={film.id}
                className={`text-[11px] font-medium border rounded-full px-2 py-0.5 ${cinemaOf(film.source).chip}`}
              >
                {cinemaOf(film.source).short}
              </span>
            ))}
            {library?.rt_score != null && (
              <span className="text-[11px] text-slate-300">🍅 {library.rt_score}%</span>
            )}
            {seen && (
              <span className="text-[11px] text-emerald-400 font-medium">
                ✓ Seen{library.viewing_count > 1 ? ` ×${library.viewing_count}` : ''}
              </span>
            )}
            {!seen && library?.list_count > 0 && (
              <span className="text-[11px] text-amber-400 font-medium">★ On a list</span>
            )}
            {allSoldOut && <span className="text-[11px] text-red-400 font-medium">Sold out</span>}
          </div>
        </div>
        <span
          aria-hidden="true"
          className={`text-slate-600 text-xs pt-1 transition-transform ${expanded ? 'rotate-180' : ''}`}
        >
          ▼
        </span>
      </button>

      {expanded && (
        <div className="px-4 pb-4 pl-[5.75rem] space-y-3">
          <div className="space-y-2.5">
            {entries.map(({ film, shows: here }) => (
              <div key={film.id}>
                <div className="text-[11px] font-semibold text-slate-300 mb-1">
                  {cinemaOf(film.source).short}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {here.map((s) => (
                    <TimeChip key={s.id} show={s} />
                  ))}
                </div>
              </div>
            ))}
            <div className="text-[11px] text-slate-600">Tap a time for tickets</div>
          </div>
          {synopsis && <p className="text-sm text-slate-400 leading-relaxed">{synopsis}</p>}
          {otherDays.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-500 mb-1">
                Other days
              </div>
              <div className="space-y-1">
                {otherDays.slice(0, 7).map(([date, cinemas]) => {
                  const p = dateParts(date);
                  return (
                    <div key={date} className="text-xs text-slate-400 tabular-nums">
                      <span className="text-slate-300">
                        {p.weekday} {p.month} {p.day}
                      </span>
                      {[...cinemas.entries()].map(([source, times]) => (
                        <span key={source}>
                          {' · '}
                          {cinemaOf(source).short}{' '}
                          {times.length <= 3
                            ? times.map(formatTime).join(', ')
                            : `${times.length} times, ${formatTime(times[0])} to ${formatTime(times[times.length - 1])}`}
                        </span>
                      ))}
                    </div>
                  );
                })}
                {otherDays.length > 7 && (
                  <div className="text-xs text-slate-500">and {otherDays.length - 7} more days</div>
                )}
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() =>
                onLog({
                  title,
                  titleId: library?.title_id || null,
                  tmdbId: firstOf(entries, (e) => e.film.tmdb_id),
                })
              }
              className="bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg px-3 py-1.5 text-xs font-semibold"
            >
              Log a viewing
            </button>
            {entries.map(
              ({ film }) =>
                film.url && (
                  <a
                    key={film.id}
                    href={film.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  >
                    {cinemaOf(film.source).short} page ↗
                  </a>
                )
            )}
            {library && (
              <Link
                to={`/title/${library.title_id}`}
                state={{ from: '/theatres' }}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                In our library
              </Link>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export default function Theatres() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [day, setDay] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [timeFilter, setTimeFilter] = usePersistedState('wtw-theatres-time', 'any');
  const [hidden, setHidden] = usePersistedState('wtw-theatres-hidden-cinemas', []);
  const [hideSeen, setHideSeen] = usePersistedState('wtw-theatres-hide-seen', false);

  // { titleId, titleName } while the log form is open
  const [logging, setLogging] = useState(null);
  const [logError, setLogError] = useState('');

  const load = useCallback(() => {
    setError(null);
    api('/api/showtimes')
      .then((r) => r.json())
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const filmsById = useMemo(() => new Map((data?.films || []).map((f) => [f.id, f])), [data]);

  // Screenings that pass the cinema / seen filters (but not the day or time
  // ones) — the day strip counts are built from these.
  const eligible = useMemo(() => {
    if (!data) return [];
    return data.showtimes.filter((s) => {
      const film = filmsById.get(s.film_id);
      if (!film || hidden.includes(film.source)) return false;
      if (hideSeen && film.library?.viewing_count > 0) return false;
      return true;
    });
  }, [data, filmsById, hidden, hideSeen]);

  const days = useMemo(() => [...new Set(eligible.map((s) => s.date))], [eligible]);
  const activeDay = day && days.includes(day) ? day : days[0] || null;

  const timeTest = (TIME_FILTERS.find((t) => t.value === timeFilter) || TIME_FILTERS[0]).test;
  const todays = eligible.filter((s) => s.date === activeDay && timeTest(s.time));
  const hiddenByTime = eligible.filter((s) => s.date === activeDay).length - todays.length;
  // One row per film, however many cinemas show it, ordered by its first
  // showing that passes the time filter. Inside a row, one entry per cinema.
  const keyOf = (s) => {
    const film = filmsById.get(s.film_id);
    return film.group_key || `film:${film.id}`;
  };
  const groups = new Map();
  for (const s of todays) {
    const key = keyOf(s);
    if (!groups.has(key)) groups.set(key, new Map());
    const entries = groups.get(key);
    if (!entries.has(s.film_id))
      entries.set(s.film_id, { film: filmsById.get(s.film_id), shows: [] });
    entries.get(s.film_id).shows.push(s);
  }

  const failing = (data?.sources || []).filter((s) => s.last_error);

  // Log a viewing straight from a cinema listing. A film we already hold opens
  // the form on it; one matched to TMDB is added to the library first (the
  // server finds-or-creates on tmdb_id, so no duplicates); an unmatched one
  // opens the form with the name typed in, to pick or add by hand.
  async function startLog({ title, titleId, tmdbId }) {
    setLogError('');
    if (!titleId && tmdbId) {
      try {
        const row = await findOrCreateTitleFromTmdb({ id: tmdbId, media_type: 'movie', title });
        titleId = row.id;
        title = row.title || title;
      } catch {
        setLogError(`Couldn’t add ${title} to the library — try again.`);
        return;
      }
    }
    setLogging({ titleId, titleName: title });
  }

  const allIds = (data?.sources || []).map((s) => s.source);
  const anyHidden = allIds.some((id) => hidden.includes(id));

  function toggleCinema(id) {
    setHidden((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  return (
    <div className="pb-safe">
      <div className="bg-slate-950 sticky top-0 z-10 border-b border-slate-800/50">
        <div className="px-4 pt-safe pb-3">
          <h1 className="text-2xl font-bold">In Theatres</h1>
        </div>

        {days.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto px-4 pb-3 no-scrollbar">
            {days.map((d) => {
              const p = dateParts(d);
              const active = d === activeDay;
              return (
                <button
                  key={d}
                  onClick={() => {
                    setDay(d);
                    setOpenId(null);
                    window.scrollTo(0, 0);
                  }}
                  aria-pressed={active}
                  aria-label={p.long}
                  className={`flex-shrink-0 w-12 rounded-xl py-1.5 text-center transition-colors ${
                    active ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300'
                  }`}
                >
                  <div className="text-[10px] uppercase font-semibold opacity-80">
                    {d === data.today ? 'Today' : p.weekday}
                  </div>
                  <div className="text-base font-bold leading-tight">{p.day}</div>
                  <div className="text-[10px] opacity-70">{p.month}</div>
                </button>
              );
            })}
          </div>
        )}

        {data && (
          <div className="flex gap-1.5 overflow-x-auto px-4 pb-3 no-scrollbar">
            {TIME_FILTERS.map((t) => (
              <button
                key={t.value}
                onClick={() => setTimeFilter(t.value)}
                aria-pressed={timeFilter === t.value}
                className={`flex-shrink-0 rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                  timeFilter === t.value
                    ? 'bg-slate-100 text-slate-900 border-slate-100'
                    : 'bg-transparent text-slate-400 border-slate-700'
                }`}
              >
                {t.label}
              </button>
            ))}
            <span className="w-px bg-slate-800 flex-shrink-0 mx-1" />
            <button
              onClick={() => setHideSeen((v) => !v)}
              aria-pressed={hideSeen}
              className={`flex-shrink-0 rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                hideSeen
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-transparent text-slate-400 border-slate-700'
              }`}
            >
              Hide seen
            </button>
          </div>
        )}

        {data && (
          <div className="flex flex-wrap gap-1.5 px-4 pb-3">
            {data.sources.map(({ source: id, name }) => {
              const c = CINEMAS[id] || { short: name, chip: 'bg-slate-800 text-slate-300' };
              const on = !hidden.includes(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleCinema(id)}
                  aria-pressed={on}
                  className={`flex-shrink-0 rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                    on ? c.chip : 'bg-transparent text-slate-600 border-slate-800'
                  }`}
                >
                  <span aria-hidden="true">{on ? '✓ ' : ''}</span>
                  {c.short}
                </button>
              );
            })}
            <button
              onClick={() => setHidden(anyHidden ? [] : allIds)}
              className="rounded-full px-2 py-1 text-xs font-medium text-amber-400"
            >
              {anyHidden ? 'Tick all' : 'Untick all'}
            </button>
          </div>
        )}
      </div>

      {error && <ErrorState message={error} onRetry={load} />}
      {!data && !error && <div className="text-center py-16 text-slate-500">Loading…</div>}

      {data && failing.length > 0 && (
        <div className="mx-4 mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Couldn’t refresh {failing.map((s) => s.name).join(' or ')} on the last try, so{' '}
          {failing.length > 1 ? 'their listings' : 'its listings'} may be out of date.
        </div>
      )}

      {data && activeDay && (
        <>
          <h2 className="px-4 pt-4 pb-1 text-sm font-semibold text-slate-300">
            {dateParts(activeDay).long}
            <span className="text-slate-500 font-normal">
              {' '}
              · {groups.size} films · {todays.length} screenings
            </span>
          </h2>
          <ul>
            {[...groups.entries()].map(([key, entries]) => (
              <FilmRow
                key={key}
                entries={[...entries.values()]}
                expanded={openId === key}
                onToggle={() => setOpenId(openId === key ? null : key)}
                otherShows={eligible.filter((o) => o.date !== activeDay && keyOf(o) === key)}
                filmsById={filmsById}
                onLog={startLog}
              />
            ))}
          </ul>
          {todays.length === 0 && (
            <p className="text-center py-12 text-slate-500 text-sm">
              Nothing at that time of day.
              {hiddenByTime > 0 && (
                <>
                  {' '}
                  <button onClick={() => setTimeFilter('any')} className="text-amber-400 underline">
                    Show all {hiddenByTime}
                  </button>
                </>
              )}
            </p>
          )}
        </>
      )}

      {logError && (
        <div
          role="alert"
          className="fixed bottom-24 inset-x-4 z-20 rounded-xl bg-red-900/90 text-red-100 text-sm px-3 py-2"
        >
          {logError}
        </div>
      )}

      {logging && (
        <LogViewing
          {...(logging.titleId
            ? { titleId: logging.titleId, titleName: logging.titleName }
            : { initialQuery: logging.titleName })}
          defaultTags={['cinema']}
          onClose={() => setLogging(null)}
          onSaved={() => {
            setLogging(null);
            load();
          }}
        />
      )}

      {data && !activeDay && (
        <p className="text-center py-16 text-slate-500 text-sm px-8">
          {data.showtimes.length === 0
            ? 'No showtimes yet — they’re gathered once a day.'
            : allIds.every((id) => hidden.includes(id))
              ? 'No cinemas ticked — tick one above.'
              : 'Nothing matches these filters.'}
        </p>
      )}
    </div>
  );
}
