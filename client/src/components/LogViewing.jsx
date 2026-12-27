import { useState, useEffect } from 'react';
import { api } from '../api';
import { usePerson } from '../context/PersonContext';
import { useFamily } from '../context/FamilyContext';
import { useOnEscape } from '../lib/a11y';
import { findOrCreateTitleFromTmdb } from '../lib/tmdb';
import { COMMON_TAGS, tagLabel, normalizeTag } from '../lib/tags';

// Today's date as YYYY-MM-DD in the *viewer's* timezone. NOT new Date().toISOString()
// — that's UTC, which rolls over to "tomorrow" on Pacific-evening logs.
function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function LogViewing({
  titleId,
  titleName,
  initialQuery = '', // start the title search with this typed in (no title chosen yet)
  defaultMovieNight = false,
  defaultTags = [], // tags to pre-tick (e.g. 'cinema' when logging from a cinema listing)
  defaultPeople = [], // who to pre-tick; friends outside the family config are fine
  onClose,
  onSaved,
}) {
  const { currentPerson } = usePerson();
  const { allPeople: PEOPLE, memberNames } = useFamily();
  const [pickedBy, setPickedBy] = useState(currentPerson ? [currentPerson] : []);
  const [rotation, setRotation] = useState(null);
  const [form, setForm] = useState(() => ({
    date: todayLocal(),
    date_precision: 'day',
    rating: '',
    notes: '',
    tags: [...(defaultMovieNight ? ['family_movie_night'] : []), ...defaultTags],
    // Pre-select the crew we were given, else the current person if they're known
    people: (defaultPeople.length
      ? defaultPeople
      : [currentPerson].filter((p) => PEOPLE.includes(p))
    ).map((person) => ({ person, role: 'chooser' })),
  }));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [customTag, setCustomTag] = useState('');
  const [searchQuery, setSearchQuery] = useState(initialQuery || titleName || '');
  const [searchResults, setSearchResults] = useState([]);
  const [tmdbResults, setTmdbResults] = useState([]);
  const [creatingTitle, setCreatingTitle] = useState(false);
  const [selectedTitleId, setSelectedTitleId] = useState(titleId || null);
  const [selectedTitleName, setSelectedTitleName] = useState(titleName || '');

  useEffect(() => {
    api('/api/family-rotation')
      .then((r) => r.json())
      .then((rot) => {
        setRotation(rot);
        // Opened pre-tagged as a movie night → default the chooser to whose turn
        // it is (mirrors what toggleTag does when you switch it on manually).
        if (defaultMovieNight && rot?.nextChooser) setPickedBy([rot.nextChooser]);
      })
      .catch(() => {});
  }, [defaultMovieNight]);

  useEffect(() => {
    if (!titleId && searchQuery.length > 1) {
      const timer = setTimeout(async () => {
        // Local DB search
        const res = await api(`/api/titles?q=${encodeURIComponent(searchQuery)}&limit=8`);
        const data = await res.json();
        setSearchResults(data.titles || []);

        // TMDB search (find titles not in our DB)
        try {
          const tmdbRes = await api(
            `/api/tmdb/search?q=${encodeURIComponent(searchQuery)}&type=multi`
          );
          const tmdbData = await tmdbRes.json();
          setTmdbResults(Array.isArray(tmdbData) ? tmdbData : []);
        } catch {
          setTmdbResults([]);
        }
      }, 300);
      return () => clearTimeout(timer);
    } else {
      setSearchResults([]);
      setTmdbResults([]);
    }
  }, [searchQuery, titleId]);

  function toggleTag(tag) {
    setForm((f) => {
      const adding = !f.tags.includes(tag);
      if (tag === 'family_movie_night' && adding && rotation?.nextChooser) {
        setPickedBy([rotation.nextChooser]);
      } else if (tag === 'family_movie_night' && !adding) {
        setPickedBy(currentPerson ? [currentPerson] : []);
      }
      return { ...f, tags: adding ? [...f.tags, tag] : f.tags.filter((t) => t !== tag) };
    });
  }

  // Add a tag the user typed (normalised). family_movie_night has its own toggle,
  // so it's never created this way.
  function addCustomTag() {
    const tag = normalizeTag(customTag);
    if (tag && tag !== 'family_movie_night' && !form.tags.includes(tag)) {
      setForm((f) => ({ ...f, tags: [...f.tags, tag] }));
    }
    setCustomTag('');
  }

  function togglePerson(person) {
    setForm((f) => ({
      ...f,
      people: f.people.find((p) => p.person === person)
        ? f.people.filter((p) => p.person !== person)
        : [...f.people, { person, role: 'chooser' }],
    }));
  }

  async function selectTmdbResult(tmdbItem) {
    setCreatingTitle(true);
    try {
      // Reuses the library's existing row if we already have this title —
      // picking the TMDB result instead of the local one above shouldn't
      // silently fork the film into two records.
      const titleData = await findOrCreateTitleFromTmdb(tmdbItem);

      setSelectedTitleId(titleData.id);
      setSelectedTitleName(titleData.title || tmdbItem.title || tmdbItem.name);
      setSearchResults([]);
      setTmdbResults([]);
    } finally {
      setCreatingTitle(false);
    }
  }

  async function handleSave() {
    if (!selectedTitleId) return;
    setSaving(true);
    setSaveError('');
    try {
      const res = await api('/api/viewings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title_id: selectedTitleId,
          date: form.date || null,
          date_precision: form.date_precision,
          // Use currentPerson's rating as group rating for backward compat; fall back to first person
          rating:
            form.people.find((p) => p.person === currentPerson)?.rating ||
            form.people[0]?.rating ||
            null,
          notes: form.notes || null,
          tags: form.tags,
          people: form.people,
          picked_by: pickedBy.length > 0 ? pickedBy.join(',') : currentPerson || null,
        }),
      });
      onSaved?.(await res.json());
      onClose();
    } catch (e) {
      // api() throws on non-OK; without this the modal just stopped spinning and
      // the user couldn't tell whether the viewing actually saved.
      setSaveError(e.message || 'Could not save the viewing. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  useOnEscape(onClose);

  return (
    <div
      className="fixed inset-0 bg-black/70 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Log a viewing"
    >
      <div className="bg-slate-900 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="px-4 pt-4 pb-modal-safe">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold">Log a Viewing</h2>
            <button
              onClick={onClose}
              aria-label="Close"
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

          {/* Title search */}
          {!titleId && (
            <div className="mb-4">
              <label className="text-xs text-slate-400 font-medium mb-1 block">Title</label>
              {selectedTitleName ? (
                <div className="flex items-center gap-2">
                  <span className="bg-slate-700 rounded-lg px-3 py-2 text-sm flex-1">
                    {selectedTitleName}
                  </span>
                  <button
                    onClick={() => {
                      setSelectedTitleId(null);
                      setSelectedTitleName('');
                      setSearchQuery('');
                    }}
                    className="text-slate-400 text-xs"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <>
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search titles..."
                    className="w-full bg-slate-800 rounded-lg px-3 py-2.5 text-sm outline-none focus:ring-2 ring-amber-500"
                    autoFocus
                  />
                  {/* Local DB results */}
                  {searchResults.length > 0 && (
                    <div className="mt-1 bg-slate-800 rounded-lg divide-y divide-slate-700">
                      {searchResults.map((t) => (
                        <button
                          key={t.id}
                          onClick={() => {
                            setSelectedTitleId(t.id);
                            setSelectedTitleName(t.title);
                            setSearchResults([]);
                            setTmdbResults([]);
                          }}
                          className="w-full text-left px-3 py-2.5 text-sm hover:bg-slate-700"
                        >
                          {t.title} {t.year && <span className="text-slate-400">({t.year})</span>}
                        </button>
                      ))}
                    </div>
                  )}
                  {/* TMDB results — titles not yet in our database */}
                  {tmdbResults.length > 0 && (
                    <>
                      <div className="flex items-center gap-2 mt-3 mb-1">
                        <div className="h-px bg-slate-700 flex-1" />
                        <span className="text-xs text-slate-500 font-medium">From TMDB</span>
                        <div className="h-px bg-slate-700 flex-1" />
                      </div>
                      <div className="bg-slate-800 rounded-lg divide-y divide-slate-700">
                        {tmdbResults.map((r) => (
                          <button
                            key={r.id}
                            onClick={() => selectTmdbResult(r)}
                            disabled={creatingTitle}
                            className="w-full flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-slate-700 text-left disabled:opacity-50"
                          >
                            {r.poster_path ? (
                              <img
                                src={`https://image.tmdb.org/t/p/w92${r.poster_path}`}
                                alt=""
                                className="w-8 h-12 object-cover rounded flex-shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-12 bg-slate-700 rounded flex-shrink-0" />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="font-medium truncate">{r.title || r.name}</div>
                              <div className="text-xs text-slate-400">
                                {(r.release_date || r.first_air_date || '').split('-')[0]}
                                {r.media_type && (
                                  <span className="text-slate-500">
                                    {' '}
                                    · {r.media_type === 'tv' ? 'TV' : 'Movie'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {creatingTitle && (
                    <p className="text-xs text-amber-400 text-center mt-2">Setting up title...</p>
                  )}
                </>
              )}
            </div>
          )}

          {titleName && <p className="text-amber-400 font-medium mb-4">{titleName}</p>}

          {/* Date */}
          <div className="mb-4">
            <label className="text-xs text-slate-400 font-medium mb-1 block">Date</label>
            <div className="flex gap-2 items-center">
              <input
                type="date"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                className="flex-1 bg-slate-800 rounded-lg px-3 py-2.5 text-sm outline-none focus:ring-2 ring-amber-500"
              />
              {/* "In progress" = started but not finished. It's a marker beside the
                  date, not instead of it — the viewing still has the day you watched. */}
              <button
                type="button"
                aria-pressed={form.date_precision === 'in_progress'}
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    date_precision: f.date_precision === 'in_progress' ? 'day' : 'in_progress',
                  }))
                }
                className={`flex-shrink-0 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors ${
                  form.date_precision === 'in_progress'
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                    : 'bg-slate-800 text-slate-400 hover:text-slate-300'
                }`}
              >
                In progress
              </button>
            </div>
          </div>

          {/* Family movie night — prominent toggle (drives the choosing rotation),
              lifted out of the incidental Tags row so it's never missed. */}
          {selectedTitleId && (
            <div className="mb-4">
              <button
                type="button"
                onClick={() => toggleTag('family_movie_night')}
                aria-pressed={form.tags.includes('family_movie_night')}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border transition-colors ${
                  form.tags.includes('family_movie_night')
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span aria-hidden="true">🍿</span>
                  <span className="text-sm font-medium">Family movie night</span>
                </span>
                <span
                  className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
                    form.tags.includes('family_movie_night') ? 'bg-amber-500' : 'bg-slate-600'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      form.tags.includes('family_movie_night') ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
              {form.tags.includes('family_movie_night') && (
                <p className="text-[11px] text-slate-500 mt-1 px-1">
                  Advances the choosing rotation to the next person.
                </p>
              )}
            </div>
          )}

          {/* Picked by — right after date so it's always visible on mobile without scrolling */}
          {selectedTitleId && (
            <div className="mb-4">
              <div className="mb-2">
                <label className="text-xs text-slate-400 font-medium">
                  {form.tags.includes('family_movie_night')
                    ? 'Who chose Movie Night?'
                    : 'Picked by'}
                </label>
                {form.tags.includes('family_movie_night') && rotation?.nextChooser && (
                  <span className="text-xs text-slate-500 ml-2">
                    rotation: {rotation.nextChooser}'s turn
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {memberNames.map((name) => {
                  const isSelected = pickedBy.includes(name);
                  const isFamilyNight = form.tags.includes('family_movie_night');
                  return (
                    <button
                      key={name}
                      onClick={() =>
                        setPickedBy(
                          isFamilyNight
                            ? [name]
                            : isSelected
                              ? pickedBy.filter((p) => p !== name)
                              : [...pickedBy, name]
                        )
                      }
                      className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                        isSelected
                          ? 'bg-amber-500 text-black'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Who watched */}
          <div className="mb-4">
            <label className="text-xs text-slate-400 font-medium mb-1 block">Who watched</label>
            <div className="flex flex-wrap gap-2">
              {[...new Set([...PEOPLE, ...defaultPeople])].map((p) => (
                <button
                  key={p}
                  onClick={() => togglePerson(p)}
                  className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${form.people.find((pp) => pp.person === p) ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Per-person ratings */}
          {form.people.length > 0 && (
            <div className="mb-4">
              <label className="text-xs text-slate-400 font-medium mb-2 block">Ratings</label>
              <div className="space-y-2.5">
                {form.people.map(({ person }) => (
                  <div key={person}>
                    <span className="text-xs text-slate-400 mb-1 block">{person}</span>
                    <div className="flex gap-2 flex-wrap">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                        <button
                          key={n}
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              people: f.people.map((pp) =>
                                pp.person === person
                                  ? { ...pp, rating: pp.rating === n ? null : n }
                                  : pp
                              ),
                            }))
                          }
                          className={`w-9 h-9 rounded-lg text-xs font-semibold transition-colors ${
                            form.people.find((pp) => pp.person === person)?.rating === n
                              ? 'bg-amber-500 text-black'
                              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tags */}
          <div className="mb-4">
            <label className="text-xs text-slate-400 font-medium mb-1 block">Tags</label>
            <div className="flex flex-wrap gap-2">
              {/* Suggested tags, plus any custom ones already picked (so a typed
                  tag shows as a removable chip too). family_movie_night has its
                  own toggle above, so exclude it here. */}
              {[
                ...COMMON_TAGS,
                ...form.tags.filter((t) => t !== 'family_movie_night' && !COMMON_TAGS.includes(t)),
              ].map((t) => (
                <button
                  key={t}
                  onClick={() => toggleTag(t)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${form.tags.includes(t) ? 'bg-slate-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
                >
                  {tagLabel(t)}
                </button>
              ))}
            </div>
            {/* Free-text: add a tag that isn't in the suggested list. */}
            <div className="flex gap-2 mt-2">
              <input
                value={customTag}
                onChange={(e) => setCustomTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomTag();
                  }
                }}
                placeholder="Add your own tag…"
                className="flex-1 bg-slate-800 rounded-lg px-3 py-1.5 text-xs outline-none focus:ring-2 ring-amber-500"
              />
              <button
                type="button"
                onClick={addCustomTag}
                disabled={!normalizeTag(customTag)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-700 text-slate-200 hover:bg-slate-600 disabled:opacity-40"
              >
                Add
              </button>
            </div>
          </div>

          {/* Notes */}
          <div className="mb-4">
            <label className="text-xs text-slate-400 font-medium mb-1 block">Notes / Review</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              rows={3}
              placeholder="Quick thoughts..."
              className="w-full bg-slate-800 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 ring-amber-500 resize-none"
            />
          </div>

          {saveError && <p className="text-sm text-red-400 mb-2">{saveError}</p>}
          <button
            onClick={handleSave}
            disabled={!selectedTitleId || saving}
            className="w-full bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black font-semibold py-3 rounded-xl transition-colors"
          >
            {saving ? 'Saving...' : 'Save Viewing'}
          </button>
        </div>
      </div>
    </div>
  );
}
