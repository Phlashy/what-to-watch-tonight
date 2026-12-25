import { useState, useEffect } from 'react';
import { api } from '../api';
import { usePerson } from '../context/PersonContext';
import { useOnEscape } from '../lib/a11y';
import { findOrCreateTitleFromTmdb } from '../lib/tmdb';

const TMDB_POSTER = 'https://image.tmdb.org/t/p/w92';
const tmdbKey = (isShow, tmdbId) => `${isShow ? 'show' : 'movie'}-${tmdbId}`;

/**
 * Add candidates to an Options board from three sources, all in one sheet:
 *   • Search  — the library + TMDB (a TMDB-only result is created on the fly,
 *               the "something on Netflix right now" case; it is NOT added to any
 *               standing list, only to this board).
 *   • From a list — browse a standing list and tap titles to pull across.
 *
 * Stays open after each add so you can build the whole shortlist in one go.
 * Titles already on the board show as "Added" and can't be double-added.
 */
export default function AddOptionSheet({ boardId, candidates, onChanged, onClose }) {
  useOnEscape(onClose);
  const { currentPerson } = usePerson();
  const [mode, setMode] = useState('search'); // 'search' | 'lists'
  const [busyKey, setBusyKey] = useState(null);
  const [error, setError] = useState('');

  const onBoard = new Set(candidates.map((c) => c.title_id));
  // TMDB numbers films and shows separately, so the type has to be part of the key.
  const tmdbOnBoard = new Set(candidates.map((c) => tmdbKey(c.type === 'show', c.tmdb_id)));

  /** Put a title on the board. `getTitleId` may have to create the title first. */
  async function add(getTitleId, source, key) {
    setBusyKey(key);
    setError('');
    try {
      const titleId = await getTitleId();
      // Look up where it's streaming (cached after the first time) so the card can
      // show it. Nice to have: never let it stop the title being added.
      await api(`/api/tmdb/watch-providers/${titleId}`).catch(() => {});
      await api(`/api/options/${boardId}/candidates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title_id: titleId, source, added_by: currentPerson || null }),
      }).catch((e) => {
        if (e.status !== 409) throw e; // already on the board is what was asked for
      });
      await onChanged?.();
    } catch (e) {
      setError(e.message || 'Could not add that.');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/70 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add options"
    >
      <div className="bg-slate-900 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="px-4 pt-4 pb-modal-safe">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-bold">Add options</h2>
            <button
              onClick={onClose}
              aria-label="Done"
              className="text-slate-400 hover:text-white p-2"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>

          {/* Source toggle */}
          <div className="flex gap-2 mb-4">
            {[
              ['search', 'Search'],
              ['lists', 'From a list'],
            ].map(([id, label]) => (
              <button
                key={id}
                onClick={() => setMode(id)}
                className={`flex-1 rounded-lg py-2 text-sm font-semibold transition-colors ${mode === id ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {error && <div className="text-sm text-amber-400 mb-3">{error}</div>}

          {mode === 'search' ? (
            <SearchSource
              onBoard={onBoard}
              tmdbOnBoard={tmdbOnBoard}
              busyKey={busyKey}
              onAddLibrary={(r) => add(async () => r.titleId, 'search', r.key)}
              onAddTmdb={(r) =>
                add(
                  async () => (await findOrCreateTitleFromTmdb(r.tmdbItem)).id,
                  'quick-add',
                  r.key
                )
              }
            />
          ) : (
            <ListsSource
              onBoard={onBoard}
              busyKey={busyKey}
              onAdd={(titleId, listName, key) => add(async () => titleId, `list:${listName}`, key)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** Search the library + TMDB (mirrors QuickAdd's dual search, deduped). */
function SearchSource({ onBoard, tmdbOnBoard, busyKey, onAddLibrary, onAddTmdb }) {
  const [query, setQuery] = useState('');
  const [library, setLibrary] = useState([]);
  const [tmdb, setTmdb] = useState([]);

  useEffect(() => {
    if (query.length < 2) {
      setLibrary([]);
      setTmdb([]);
      return;
    }
    const timer = setTimeout(async () => {
      const [lib, tm] = await Promise.all([
        api(`/api/titles?q=${encodeURIComponent(query)}&limit=6`)
          .then((r) => r.json())
          .then((d) => d.titles || [])
          .catch(() => []),
        api(`/api/tmdb/search?q=${encodeURIComponent(query)}&type=multi`)
          .then((r) => r.json())
          .then((d) => (Array.isArray(d) ? d : []))
          .catch(() => []),
      ]);
      setLibrary(lib);
      setTmdb(tm);
    }, 400);
    return () => clearTimeout(timer);
  }, [query]);

  const heldTmdbIds = new Set(library.map((r) => r.tmdb_id).filter(Boolean));
  const newFromTmdb = tmdb.filter((r) => !heldTmdbIds.has(r.id));

  return (
    <>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search for a movie or show..."
        className="w-full bg-slate-800 rounded-lg px-3 py-2.5 text-sm outline-none focus:ring-2 ring-amber-500 mb-4"
        autoFocus
      />

      {library.length > 0 && (
        <div className="mb-4">
          <div className="text-xs text-slate-400 font-medium mb-2">In your library</div>
          <div className="space-y-2">
            {library.map((r) => {
              const key = `local-${r.id}`;
              return (
                <ResultRow
                  key={key}
                  poster={r.poster_url}
                  name={r.title}
                  sub={`${r.year || ''}${r.type === 'show' ? ' · TV' : ''}`}
                  added={onBoard.has(r.id)}
                  busy={busyKey === key}
                  onAdd={() => onAddLibrary({ titleId: r.id, key })}
                />
              );
            })}
          </div>
        </div>
      )}

      {newFromTmdb.length > 0 && (
        <div className="mb-4">
          <div className="text-xs text-slate-400 font-medium mb-2">Add something new</div>
          <div className="space-y-2">
            {newFromTmdb.map((r) => {
              const key = `tmdb-${r.media_type}-${r.id}`;
              const year = (r.release_date || r.first_air_date || '').split('-')[0];
              return (
                <ResultRow
                  key={key}
                  poster={r.poster_path ? `${TMDB_POSTER}${r.poster_path}` : null}
                  name={r.title || r.name}
                  sub={`${year || ''}${r.media_type === 'tv' ? ' · TV' : ''}`}
                  added={tmdbOnBoard.has(tmdbKey(r.media_type === 'tv', r.id))}
                  busy={busyKey === key}
                  onAdd={() => onAddTmdb({ tmdbItem: r, key })}
                />
              );
            })}
          </div>
        </div>
      )}

      {query.length >= 2 && library.length === 0 && newFromTmdb.length === 0 && (
        <p className="text-sm text-slate-500 text-center py-6">No matches.</p>
      )}
    </>
  );
}

/** Browse a standing list and tap titles to pull onto the board. */
function ListsSource({ onBoard, busyKey, onAdd }) {
  const [lists, setLists] = useState([]);
  const [active, setActive] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api('/api/lists')
      .then((r) => r.json())
      .then(setLists)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!active) return;
    setLoading(true);
    api(`/api/lists/${active}/items`)
      .then((r) => r.json())
      .then((d) => setItems(d.items || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [active]);

  return (
    <>
      <div className="flex flex-wrap gap-2 mb-4">
        {lists.map((l) => (
          <button
            key={l.name}
            onClick={() => setActive(l.name)}
            className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${active === l.name ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
          >
            {l.display_name} <span className="opacity-60">{l.item_count}</span>
          </button>
        ))}
      </div>

      {!active ? (
        <p className="text-sm text-slate-500 text-center py-6">Pick a list to browse.</p>
      ) : loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-slate-800 rounded-xl h-16 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((it) => {
            const key = `list-${active}-${it.id}`;
            return (
              <ResultRow
                key={key}
                poster={it.poster_url}
                name={it.title}
                sub={`${it.year || ''}${it.type === 'show' ? ' · TV' : ''}`}
                added={onBoard.has(it.title_id)}
                busy={busyKey === key}
                onAdd={() => onAdd(it.title_id, active, key)}
              />
            );
          })}
        </div>
      )}
    </>
  );
}

function ResultRow({ poster, name, sub, added, busy, onAdd }) {
  return (
    <div className="w-full flex items-center gap-3 bg-slate-800 rounded-xl p-2.5">
      {poster ? (
        <img src={poster} alt="" className="w-10 h-14 object-cover rounded" loading="lazy" />
      ) : (
        <div className="w-10 h-14 bg-slate-700 rounded" />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium truncate">{name}</div>
        <div className="text-xs text-slate-400">{sub}</div>
      </div>
      {added ? (
        <span className="text-xs text-emerald-400 font-semibold flex items-center gap-1 pr-1">
          <svg
            className="w-4 h-4"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
          Added
        </span>
      ) : (
        <button
          onClick={onAdd}
          disabled={busy}
          className="flex-shrink-0 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-sm font-semibold rounded-full px-3 py-1.5"
        >
          {busy ? '…' : 'Add'}
        </button>
      )}
    </div>
  );
}
