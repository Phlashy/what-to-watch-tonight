import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import ErrorState from '../components/ErrorState';
import { usePersistedState } from '../lib/usePersistedState';

/**
 * In Theatres — one combined schedule for the Rio, the Cinematheque and VIFF
 * Centre. The data is gathered once a day by `npm run showtimes` on the server;
 * this page only reads what that job stored (GET /api/showtimes).
 *
 * Pick a day, optionally narrow by time of day and cinema, tap a film for its
 * blurb, its other screenings and a ticket link.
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

/**
 * One film at one cinema on the chosen day. A film showing once (typical for
 * the Rio or the Cinematheque) is a single line; a film with many showings
 * (typical for Cineplex) lists every time as a chip that opens its tickets.
 */
function FilmRow({ shows, film, expanded, onToggle, otherShows }) {
  const show = shows[0];
  const multi = shows.length > 1;
  const cinema = CINEMAS[film.source] || {
    short: film.source,
    chip: 'bg-slate-800 text-slate-300',
  };
  const seen = film.library && film.library.viewing_count > 0;
  const ends = endTime(show.time, film.runtime_minutes);
  const meta = [
    film.year,
    film.director && `Dir. ${film.director}`,
    film.runtime_minutes && `${film.runtime_minutes} min`,
  ].filter(Boolean);

  const byDay = new Map();
  for (const o of otherShows) byDay.set(o.date, [...(byDay.get(o.date) || []), o.time]);
  const otherDays = [...byDay.entries()];

  return (
    <li className="border-b border-slate-800/60">
      <button
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full text-left px-4 py-3 flex gap-3 items-start hover:bg-slate-900/60 transition-colors"
      >
        <div className="w-16 flex-shrink-0 pt-0.5">
          <div className="text-sm font-semibold text-slate-100 tabular-nums">
            {formatTime(show.time)}
          </div>
          {multi ? (
            <div className="text-[11px] text-slate-500">+{shows.length - 1} more</div>
          ) : (
            ends && <div className="text-[11px] text-slate-500 tabular-nums">to {ends}</div>
          )}
        </div>
        {film.poster_url || film.image_url ? (
          <img
            src={film.poster_url || film.image_url}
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
            {film.title}
          </div>
          {meta.length > 0 && (
            <div className="text-xs text-slate-500 mt-0.5 truncate">{meta.join(' · ')}</div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
            <span
              className={`text-[11px] font-medium border rounded-full px-2 py-0.5 ${cinema.chip}`}
            >
              {cinema.short}
              {!multi && show.venue ? ` · ${show.venue}` : ''}
            </span>
            {film.library?.rt_score != null && (
              <span className="text-[11px] text-slate-300">🍅 {film.library.rt_score}%</span>
            )}
            {seen && (
              <span className="text-[11px] text-emerald-400 font-medium">
                ✓ Seen{film.library.viewing_count > 1 ? ` ×${film.library.viewing_count}` : ''}
              </span>
            )}
            {!seen && film.library?.list_count > 0 && (
              <span className="text-[11px] text-amber-400 font-medium">★ On a list</span>
            )}
            {!multi && show.sold_out ? (
              <span className="text-[11px] text-red-400 font-medium">Sold out</span>
            ) : null}
          </div>
        </div>
      </button>

      {multi && (
        <div className="px-4 pb-3 pl-[5.75rem] flex flex-wrap gap-1.5">
          {shows.map((s) => {
            const label = (
              <>
                {formatTime(s.time)}
                {s.venue && <span className="opacity-60"> {s.venue}</span>}
              </>
            );
            const cls = 'text-xs rounded-md px-2 py-1 tabular-nums';
            return s.sold_out || !s.ticket_url ? (
              <span key={s.id} className={`${cls} bg-slate-900 text-slate-600 line-through`}>
                {label}
              </span>
            ) : (
              <a
                key={s.id}
                href={s.ticket_url}
                target="_blank"
                rel="noopener noreferrer"
                className={`${cls} bg-slate-800 hover:bg-slate-700 text-slate-200`}
              >
                {label}
              </a>
            );
          })}
        </div>
      )}

      {expanded && (
        <div className="px-4 pb-4 pl-[5.75rem] space-y-3">
          {film.synopsis && (
            <p className="text-sm text-slate-400 leading-relaxed">{film.synopsis}</p>
          )}
          {otherDays.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-500 mb-1">
                Other days here
              </div>
              <div className="space-y-1">
                {otherDays.slice(0, 7).map(([date, times]) => {
                  const p = dateParts(date);
                  return (
                    <div key={date} className="text-xs text-slate-400 tabular-nums">
                      <span className="text-slate-300">
                        {p.weekday} {p.month} {p.day}
                      </span>{' '}
                      · {times.slice(0, 5).map(formatTime).join(', ')}
                      {times.length > 5 ? ` +${times.length - 5}` : ''}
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
            {!multi && show.ticket_url && !show.sold_out && (
              <a
                href={show.ticket_url}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                Tickets ↗
              </a>
            )}
            {film.url && (
              <a
                href={film.url}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                {cinema.short} page ↗
              </a>
            )}
            {film.library && (
              <Link
                to={`/title/${film.library.title_id}`}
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
  // One row per film per cinema (a film row already belongs to one cinema),
  // ordered by its first showing that passes the time filter.
  const groups = [];
  const groupIndex = new Map();
  for (const s of todays) {
    if (!groupIndex.has(s.film_id)) {
      groupIndex.set(s.film_id, groups.length);
      groups.push([]);
    }
    groups[groupIndex.get(s.film_id)].push(s);
  }

  const failing = (data?.sources || []).filter((s) => s.last_error);

  function toggleCinema(id) {
    setHidden((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  return (
    <div className="pb-safe">
      <div className="bg-slate-950 sticky top-0 z-10 border-b border-slate-800/50">
        <div className="px-4 pt-safe pb-3">
          <h1 className="text-2xl font-bold">In Theatres</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {data
              ? data.sources.map((s) => CINEMAS[s.source]?.short || s.name).join(' · ')
              : 'Local cinemas'}
          </p>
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
            {data.sources.map(({ source: id, name }) => {
              const c = CINEMAS[id] || { short: name, chip: 'bg-slate-800 text-slate-300' };
              const on = !hidden.includes(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleCinema(id)}
                  aria-pressed={on}
                  className={`flex-shrink-0 rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                    on ? c.chip : 'bg-transparent text-slate-600 border-slate-800 line-through'
                  }`}
                >
                  {c.short}
                </button>
              );
            })}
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
              · {groups.length} films · {todays.length} screenings
            </span>
          </h2>
          <ul>
            {groups.map((shows) => {
              const filmId = shows[0].film_id;
              return (
                <FilmRow
                  key={filmId}
                  shows={shows}
                  film={filmsById.get(filmId)}
                  expanded={openId === filmId}
                  onToggle={() => setOpenId(openId === filmId ? null : filmId)}
                  otherShows={data.showtimes.filter(
                    (o) => o.film_id === filmId && o.date !== activeDay
                  )}
                />
              );
            })}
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

      {data && !activeDay && (
        <p className="text-center py-16 text-slate-500 text-sm px-8">
          {data.showtimes.length === 0
            ? 'No showtimes yet — they’re gathered once a day.'
            : 'Nothing matches these filters.'}
        </p>
      )}
    </div>
  );
}
