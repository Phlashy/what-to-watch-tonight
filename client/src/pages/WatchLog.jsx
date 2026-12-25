import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import SearchLink from '../components/SearchLink';
import LogViewing from '../components/LogViewing';
import { useFamily } from '../context/FamilyContext';
import { useFromState } from '../lib/useFromState';
import { tagLabel } from '../lib/tags';
import { parseJSON } from '../utils';

const STATUS_LABELS = {
  wishlist: 'Wishlist',
  watching: 'Watching',
  finished: 'Finished',
  dropped: 'Dropped',
};
const STATUS_COLORS = {
  wishlist: 'bg-slate-700 text-slate-300',
  watching: 'bg-blue-500/20 text-blue-300 border border-blue-500/30',
  finished: 'bg-green-500/20 text-green-300 border border-green-500/30',
  dropped: 'bg-slate-700 text-slate-500',
};

// ── Movie row (individual viewing) ────────────────────────────────────────────
function ViewingRow({ v }) {
  const fromState = useFromState();
  const people = parseJSON(v.people);
  const tags = parseJSON(v.tags);
  const watchers = people.map((p) => p.person);
  // Started but not finished. Normally still has the date it was watched.
  const inProgress = v.date_precision === 'in_progress';
  // Only the latest viewing of a title can still be "in progress". If there's a
  // later viewing, this one was just the first sitting — the later one says how
  // it ended.
  const continuedLater = Boolean(v.continued_later);

  const dateLabel = v.date
    ? new Date(v.date + 'T00:00:00').toLocaleDateString('en-CA', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : inProgress
      ? null
      : 'Date unknown';

  return (
    <Link to={`/title/${v.title_id}`} state={fromState} className="block">
      <div className="flex gap-3 p-3 bg-slate-800 rounded-xl hover:bg-slate-750 active:bg-slate-700 transition-colors">
        {v.poster_url ? (
          <img
            src={v.poster_url}
            alt={v.title}
            className="w-12 h-[4.5rem] object-cover rounded-lg flex-shrink-0"
            loading="lazy"
          />
        ) : (
          <div className="w-12 h-[4.5rem] bg-slate-700 rounded-lg flex-shrink-0 flex items-center justify-center text-slate-500 text-xs font-bold">
            {v.title
              ?.split(' ')
              .slice(0, 2)
              .map((w) => w[0])
              .join('')}
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-semibold text-slate-100 text-sm leading-tight">{v.title}</h3>
            {people.some((p) => p.rating != null) ? (
              <span className="flex-shrink-0 flex items-center gap-0.5 text-amber-400 text-xs font-medium">
                <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                </svg>
                {people
                  .filter((p) => p.rating != null)
                  .map((p) => `${p.person} ${p.rating}`)
                  .join(' · ')}
              </span>
            ) : v.rating ? (
              <span className="flex-shrink-0 flex items-center gap-0.5 text-amber-400 text-xs font-medium">
                <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                </svg>
                {v.rating}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
            {dateLabel && <span className="text-xs text-slate-500">{dateLabel}</span>}
            {inProgress && !continuedLater && (
              <span className="text-xs rounded-full px-2 py-0.5 font-medium bg-blue-500/20 text-blue-300 border border-blue-500/30">
                In progress
              </span>
            )}
            {inProgress && continuedLater && (
              <span className="text-xs rounded-full px-2 py-0.5 font-medium bg-slate-700 text-slate-400">
                Continued later
              </span>
            )}
          </div>
          {watchers.length > 0 && (
            <div className="text-xs text-slate-400 mt-0.5">Watched by {watchers.join(', ')}</div>
          )}
          {v.picked_by && (
            <div className="text-xs text-slate-400 mt-0.5">Chosen by {v.picked_by}</div>
          )}
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {tags.slice(0, 3).map((t) => (
                <span key={t} className="text-xs bg-slate-700 text-slate-400 rounded px-1.5 py-0.5">
                  {tagLabel(t)}
                </span>
              ))}
            </div>
          )}
          {v.notes && (
            <p className="text-xs text-slate-400 mt-1 italic line-clamp-2">"{v.notes}"</p>
          )}
        </div>
      </div>
    </Link>
  );
}

// ── Show row (one row per show, grouped) ──────────────────────────────────────
function ShowRow({ show }) {
  const fromState = useFromState();
  const people = parseJSON(show.people_json).filter((p) => p.person);
  const statuses = parseJSON(show.statuses_json).filter((s) => s.person && s.status);
  const uniqueWatchers = [...new Set(people.map((p) => p.person))];

  const lastWatchedLabel = show.last_watched
    ? new Date(show.last_watched + 'T00:00:00').toLocaleDateString('en-CA', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  return (
    <Link to={`/title/${show.title_id}`} state={fromState} className="block">
      <div className="flex gap-3 p-3 bg-slate-800 rounded-xl hover:bg-slate-750 active:bg-slate-700 transition-colors">
        {show.poster_url ? (
          <img
            src={show.poster_url}
            alt={show.title}
            className="w-12 h-[4.5rem] object-cover rounded-lg flex-shrink-0"
            loading="lazy"
          />
        ) : (
          <div className="w-12 h-[4.5rem] bg-slate-700 rounded-lg flex-shrink-0 flex items-center justify-center text-slate-500 text-xs font-bold">
            {show.title
              ?.split(' ')
              .slice(0, 2)
              .map((w) => w[0])
              .join('')}
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-semibold text-slate-100 text-sm leading-tight">{show.title}</h3>
            <span className="flex-shrink-0 text-xs text-slate-500">
              {show.viewing_count} {show.viewing_count === 1 ? 'session' : 'sessions'}
            </span>
          </div>
          {lastWatchedLabel && (
            <div className="text-xs text-slate-500 mt-0.5">Last watched {lastWatchedLabel}</div>
          )}
          {uniqueWatchers.length > 0 && (
            <div className="text-xs text-slate-400 mt-0.5">
              Watched by {uniqueWatchers.join(', ')}
            </div>
          )}
          {statuses.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {statuses.map((s) => (
                <span
                  key={s.person}
                  className={`text-xs rounded-full px-2 py-0.5 font-medium ${STATUS_COLORS[s.status] || 'bg-slate-700 text-slate-400'}`}
                >
                  {s.person} · {STATUS_LABELS[s.status] || s.status}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </Link>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function WatchLog() {
  const { allPeople: PEOPLE } = useFamily();
  // Tab lives in the URL (?tab=shows) so leaving for a title and coming back —
  // or refreshing — keeps you on the tab you were on, not the default.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'shows' ? 'shows' : 'movies'; // 'movies' | 'shows'
  const setTab = (next) =>
    setSearchParams(
      (prev) => {
        if (next === 'movies') prev.delete('tab');
        else prev.set('tab', next);
        return prev;
      },
      { replace: true }
    );

  // Movie state
  const [viewings, setViewings] = useState([]);
  const [moviesLoading, setMoviesLoading] = useState(false);
  const [moviesPage, setMoviesPage] = useState(1);
  const [moviesHasMore, setMoviesHasMore] = useState(true);

  // Show state
  const [shows, setShows] = useState([]);
  const [showsLoading, setShowsLoading] = useState(false);
  const [showsPage, setShowsPage] = useState(1);
  const [showsHasMore, setShowsHasMore] = useState(true);

  // Shared filters
  const [search, setSearch] = useState('');
  const [person, setPerson] = useState('');
  const [minRating, setMinRating] = useState('');
  const [tags, setTags] = useState('');
  const [hasNotes, setHasNotes] = useState(false);
  const [sort, setSort] = useState('date');
  const [showFilters, setShowFilters] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const debounceRef = useRef(null);

  // Reload whichever tab is active when filters change
  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (tab === 'movies') {
        setMoviesPage(1);
        loadMovies(1, true);
      } else {
        setShowsPage(1);
        loadShows(1, true);
      }
    }, 300);
    // loadMovies/loadShows also read the page state, but this effect must fire on
    // filter changes only (it resets to page 1; "Load more" drives later pages) —
    // so the loaders are deliberately not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, person, minRating, tags, hasNotes, sort, tab]);

  async function loadMovies(p = moviesPage, reset = false) {
    setMoviesLoading(true);
    const params = new URLSearchParams({ page: p, limit: 40, type: 'movie' });
    if (search) params.set('search', search);
    if (person) params.set('person', person);
    if (minRating) params.set('minRating', minRating);
    if (tags) params.set('tags', tags);
    if (hasNotes) params.set('hasNotes', 'true');
    if (sort !== 'date') params.set('sort', sort);
    try {
      const res = await api(`/api/viewings?${params}`);
      const data = await res.json();
      const items = data.viewings || [];
      setViewings((v) => (reset ? items : [...v, ...items]));
      setMoviesHasMore(items.length === 40);
    } finally {
      setMoviesLoading(false);
    }
  }

  async function loadShows(p = showsPage, reset = false) {
    setShowsLoading(true);
    const params = new URLSearchParams({ page: p, limit: 40 });
    if (search) params.set('search', search);
    try {
      const res = await api(`/api/show-status/log?${params}`);
      const data = await res.json();
      const items = data.shows || [];
      setShows((s) => (reset ? items : [...s, ...items]));
      setShowsHasMore(items.length === 40);
    } finally {
      setShowsLoading(false);
    }
  }

  const loading = tab === 'movies' ? moviesLoading : showsLoading;
  const hasMore = tab === 'movies' ? moviesHasMore : showsHasMore;

  function loadMore() {
    if (tab === 'movies') {
      const next = moviesPage + 1;
      setMoviesPage(next);
      loadMovies(next);
    } else {
      const next = showsPage + 1;
      setShowsPage(next);
      loadShows(next);
    }
  }

  return (
    <div className="pb-safe">
      {/* Header */}
      <div className="bg-slate-950 sticky top-0 z-10 border-b border-slate-800/50">
        <div className="px-4 pt-safe pb-3">
          <div className="flex items-center justify-between mb-3">
            <h1 className="text-2xl font-bold">Watch Log</h1>
            <div className="flex gap-2">
              <SearchLink />
              <button
                onClick={() => setShowLog(true)}
                className="bg-amber-500 text-black hover:bg-amber-400 rounded-full px-3 py-1.5 text-xs font-semibold flex items-center gap-1"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 4v16m8-8H4"
                  />
                </svg>
                Log
              </button>
            </div>
          </div>

          {/* Movies / Shows tab toggle */}
          <div className="flex rounded-xl bg-slate-800 p-1 mb-3">
            <button
              onClick={() => setTab('movies')}
              className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${tab === 'movies' ? 'bg-slate-600 text-white' : 'text-slate-400 hover:text-slate-300'}`}
            >
              🎬 Movies
            </button>
            <button
              onClick={() => setTab('shows')}
              className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${tab === 'shows' ? 'bg-slate-600 text-white' : 'text-slate-400 hover:text-slate-300'}`}
            >
              📺 Shows
            </button>
          </div>

          {/* Search */}
          <div className="flex gap-2">
            <div className="flex-1 relative">
              <svg
                className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tab === 'movies' ? 'Search movies...' : 'Search shows...'}
                className="w-full bg-slate-800 rounded-lg pl-9 pr-3 py-2 text-sm outline-none focus:ring-2 ring-amber-500"
              />
            </div>
            {/* Filters button — only shown for movies (shows tab has no person/rating filter for now) */}
            {tab === 'movies' && (
              <button
                onClick={() => setShowFilters((f) => !f)}
                className={`bg-slate-800 rounded-lg px-3 py-2 text-sm transition-colors ${showFilters || person || minRating || tags || hasNotes ? 'text-amber-400' : 'text-slate-400'}`}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2a1 1 0 01-.293.707L13 13.414V19a1 1 0 01-.553.894l-4 2A1 1 0 017 21v-7.586L3.293 6.707A1 1 0 013 6V4z"
                  />
                </svg>
              </button>
            )}
          </div>

          {/* Movies-only: sort + has-notes quick row */}
          {tab === 'movies' && (
            <div className="flex gap-2 mt-2">
              <div className="flex rounded-lg bg-slate-800 p-0.5 text-xs font-medium">
                <button
                  onClick={() => setSort('date')}
                  className={`px-2.5 py-1.5 rounded-md transition-colors ${sort === 'date' ? 'bg-slate-600 text-white' : 'text-slate-400 hover:text-slate-300'}`}
                >
                  Recent
                </button>
                <button
                  onClick={() => setSort('rating')}
                  className={`px-2.5 py-1.5 rounded-md transition-colors ${sort === 'rating' ? 'bg-slate-600 text-white' : 'text-slate-400 hover:text-slate-300'}`}
                >
                  Top rated
                </button>
              </div>
              <button
                onClick={() => setHasNotes((n) => !n)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${hasNotes ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' : 'bg-slate-800 text-slate-400 hover:text-slate-300'}`}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z"
                  />
                </svg>
                Reviews
              </button>
            </div>
          )}

          {/* Movies-only: expanded filters */}
          {tab === 'movies' && showFilters && (
            <div className="mt-3 space-y-2">
              <div className="flex gap-2 overflow-x-auto pb-0.5">
                {['', ...PEOPLE].map((p) => (
                  <button
                    key={p || 'all'}
                    onClick={() => setPerson(p)}
                    className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${person === p ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300'}`}
                  >
                    {p || 'Everyone'}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <select
                  value={minRating}
                  onChange={(e) => setMinRating(e.target.value)}
                  className="flex-1 bg-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-300 outline-none"
                >
                  <option value="">Any rating</option>
                  {[7, 8, 9, 10].map((r) => (
                    <option key={r} value={r}>
                      ≥ {r}/10
                    </option>
                  ))}
                </select>
                <input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="Filter by tag..."
                  className="flex-1 bg-slate-800 rounded-lg px-2 py-1.5 text-xs outline-none focus:ring-2 ring-amber-500"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* List */}
      <div className="px-4 pt-3 space-y-2">
        {tab === 'movies' && viewings.map((v) => <ViewingRow key={v.id} v={v} />)}
        {tab === 'shows' && shows.map((s) => <ShowRow key={s.title_id} show={s} />)}

        {loading &&
          [1, 2, 3].map((i) => (
            <div key={i} className="bg-slate-800 rounded-xl h-20 animate-pulse" />
          ))}
        {!loading && hasMore && (tab === 'movies' ? viewings : shows).length > 0 && (
          <button
            onClick={loadMore}
            className="w-full text-center text-sm text-slate-400 hover:text-slate-300 py-4"
          >
            Load more
          </button>
        )}
        {!loading && (tab === 'movies' ? viewings : shows).length === 0 && (
          <div className="text-center py-16 text-slate-500">
            <div className="text-4xl mb-3">{tab === 'movies' ? '🎬' : '📺'}</div>
            <p className="font-medium">No {tab === 'movies' ? 'movies' : 'shows'} found</p>
          </div>
        )}
      </div>

      {showLog && (
        <LogViewing
          onClose={() => setShowLog(false)}
          onSaved={() => {
            setShowLog(false);
            if (tab === 'movies') {
              setMoviesPage(1);
              loadMovies(1, true);
            } else {
              setShowsPage(1);
              loadShows(1, true);
            }
          }}
        />
      )}
    </div>
  );
}
