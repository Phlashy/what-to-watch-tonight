import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { usePerson } from '../context/PersonContext';
import { useFamily } from '../context/FamilyContext';
import { parseJSON } from '../utils';
import { useFromState } from '../lib/useFromState';
import { useOnEscape } from '../lib/a11y';
import { isFamilyMovieNight } from '../lib/movieNight';
import { myProviders } from '../lib/providers';
import { usePersistedState } from '../lib/usePersistedState';
import { TITLE_SORTS, sortTitles } from '../lib/sortTitles';
import { applyVote, inOrder, rankByVotes, vetoedBy, voteOf } from '../lib/votes';
import PixelAvatar from '../components/PixelAvatar';
import CertificateBadge from '../components/CertificateBadge';
import AddOptionSheet from '../components/AddOptionSheet';
import LogViewing from '../components/LogViewing';
import ErrorState from '../components/ErrorState';
import ProviderIcons from '../components/ProviderIcons';
import SearchLink from '../components/SearchLink';
import SortSelect from '../components/SortSelect';
import { useConfirm } from '../components/ConfirmDialog';

// Switching between the start screen and a board swaps the page's content without
// changing the URL, so the browser would otherwise keep the old scroll position.
const toTop = () => window.scrollTo(0, 0);

const SORT_OPTIONS = [{ value: 'votes', label: 'Most votes' }, ...TITLE_SORTS];

/**
 * "Options" — the ad-hoc "what are the options tonight?" board.
 * See docs/DESIGN-options.md. Start a board for tonight's crew, add candidates from
 * any source, record everyone's votes, crown a winner, log it. One board at a time.
 */
export default function Options() {
  const { currentPerson } = usePerson();
  const { memberNames } = useFamily();
  const [board, setBoard] = useState(undefined); // undefined = loading, null = none
  const [history, setHistory] = useState([]);
  const [error, setError] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [editingCrew, setEditingCrew] = useState(false);
  const [startingNew, setStartingNew] = useState(false);
  const confirm = useConfirm();
  // Changes are sent one at a time, in the order they were tapped, so quick taps
  // on several names can't overtake each other.
  const lastChange = useRef(Promise.resolve());
  const votesInFlight = useRef(0);

  const loadBoard = useCallback(async () => {
    setError(false);
    try {
      await lastChange.current;
      const res = await api('/api/options/current');
      const data = await res.json();
      setBoard(data.board);
    } catch {
      setError(true);
      setBoard(null);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const res = await api('/api/options/history');
      setHistory(await res.json());
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    loadBoard();
    loadHistory();
  }, [loadBoard, loadHistory]);

  /** Run a change to the board; if it fails, say so rather than doing nothing. */
  async function attempt(change) {
    try {
      await change();
    } catch (e) {
      await confirm({
        title: "That didn't work",
        message: e.message || 'Something went wrong.',
        cancelLabel: null,
        confirmLabel: 'OK',
      });
    }
  }

  function send(method, path, body) {
    const result = lastChange.current.then(async () => {
      const res = await api(`/api/options${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return res.json();
    });
    lastChange.current = result.catch(() => {}); // one failure mustn't block the next
    return result;
  }

  const startBoard = (participants, seedLists) =>
    attempt(async () => {
      const data = await send('POST', '', {
        created_by: currentPerson || null,
        participants,
        seed_lists: seedLists,
      });
      setBoard(data.board);
      setStartingNew(false);
      toTop();
      loadHistory();
    });

  const removeCandidate = (candidateId) =>
    attempt(async () => {
      await send('DELETE', `/${board.id}/candidates/${candidateId}`);
      await loadBoard();
    });

  const decide = (titleId) =>
    attempt(async () => {
      setBoard((await send('POST', `/${board.id}/decide`, { title_id: titleId })).board);
    });

  // Show the vote straight away, then save it. The saved board only replaces what's on
  // screen once no newer vote is waiting, or taps would flicker off and on again.
  const castVote = (candidateId, person, vote) =>
    attempt(async () => {
      setBoard((b) => ({ ...b, candidates: applyVote(b.candidates, candidateId, person, vote) }));
      votesInFlight.current += 1;
      let saved;
      try {
        saved = await send('PUT', `/${board.id}/votes`, {
          candidate_id: candidateId,
          person,
          vote,
        });
      } catch (e) {
        loadBoard(); // put back what's really saved
        throw e;
      } finally {
        votesInFlight.current -= 1;
      }
      if (votesInFlight.current === 0) setBoard(saved.board);
    });

  const updateBoard = (changes) =>
    attempt(async () => {
      setBoard((await send('PATCH', `/${board.id}`, changes)).board);
      setEditingCrew(false);
    });

  // The winner has been logged → link the viewing and move the board to history.
  const onLogged = (viewing) =>
    attempt(async () => {
      setShowLog(false);
      try {
        await send('PATCH', `/${board.id}`, { status: 'watched', watched_viewing_id: viewing.id });
      } catch {
        throw new Error(
          "The viewing is saved, but the board couldn't be closed. Start a fresh board when you're ready."
        );
      }
      await loadBoard();
      loadHistory();
      toTop();
    });

  if (board === undefined) {
    return (
      <Shell>
        <div className="space-y-2 px-4 pt-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-slate-800 rounded-xl h-24 animate-pulse" />
          ))}
        </div>
      </Shell>
    );
  }

  if (error) {
    return (
      <Shell>
        <div className="px-4 pt-4">
          <ErrorState message="Couldn’t load tonight’s options." onRetry={loadBoard} />
        </div>
      </Shell>
    );
  }

  const choosing = !board || startingNew;
  return (
    <Shell
      onStartOver={
        choosing
          ? null
          : () => {
              setStartingNew(true);
              toTop();
            }
      }
    >
      {choosing ? (
        <StartScreen
          previousCrew={board?.participants}
          onStart={startBoard}
          history={history}
          onBack={board ? () => setStartingNew(false) : null}
        />
      ) : (
        <ActiveBoard
          key={board.id}
          board={board}
          onVote={castVote}
          onAdd={() => setShowAdd(true)}
          onRemove={removeCandidate}
          onDecide={decide}
          onClearWinner={() => updateBoard({ decided_title_id: null, status: 'building' })}
          history={history}
          onLog={() => setShowLog(true)}
          onEditCrew={() => setEditingCrew(true)}
        />
      )}

      {showAdd && board && (
        <AddOptionSheet
          boardId={board.id}
          candidates={board.candidates}
          onChanged={loadBoard}
          onClose={() => setShowAdd(false)}
        />
      )}

      {editingCrew && board && (
        <CrewEditor
          participants={board.participants}
          onSave={(participants) => updateBoard({ participants })}
          onClose={() => setEditingCrew(false)}
        />
      )}

      {showLog && board?.decided_title_id && (
        <LogViewing
          titleId={board.decided_title_id}
          titleName={board.candidates.find((c) => c.title_id === board.decided_title_id)?.title}
          defaultPeople={board.participants}
          defaultMovieNight={isFamilyMovieNight(board.participants, memberNames)}
          onClose={() => setShowLog(false)}
          onSaved={onLogged}
        />
      )}
    </Shell>
  );
}

function Shell({ children, onStartOver }) {
  return (
    <div className="pb-safe min-h-screen">
      <div className="bg-slate-950 sticky top-0 z-10 border-b border-slate-800/50">
        <div className="px-4 pt-safe pb-3">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-white">Options</h1>
              <p className="text-xs text-slate-500">What are we watching?</p>
            </div>
            <div className="flex items-center gap-2">
              {onStartOver && (
                <button
                  onClick={onStartOver}
                  className="bg-slate-800 text-slate-300 hover:bg-slate-700 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  Start over
                </button>
              )}
              <SearchLink />
            </div>
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

/* ---- Empty state: start a board -------------------------------------- */

function StartScreen({ onStart, history, onBack, previousCrew }) {
  const { memberNames, guests } = useFamily();
  const { currentPerson } = usePerson();
  // Starting over usually means new options for the same people.
  const [crew, setCrew] = useState(() => previousCrew ?? (currentPerson ? [currentPerson] : []));
  const [seeds, setSeeds] = useState([]); // list names, in the order they were tapped
  const [lists, setLists] = useState([]);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    api('/api/lists')
      .then((r) => r.json())
      .then(setLists)
      .catch(() => {});
  }, []);

  async function go() {
    setStarting(true);
    try {
      await onStart(crew, seeds);
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="px-4 pt-5">
      <div className="text-center mb-6">
        <div className="text-4xl mb-2">🍿</div>
        <h2 className="text-lg font-bold text-white">Start tonight's options</h2>
        <p className="text-sm text-slate-400 mt-1">
          Build a shortlist for whoever's watching tonight.
        </p>
      </div>

      <PeoplePicker
        label="Who's in?"
        members={memberNames}
        guests={guests}
        selected={crew}
        onChange={setCrew}
        allowFriends
      />

      <div className="mt-5">
        <label className="text-xs text-slate-400 font-medium mb-2 block uppercase tracking-wider">
          Start from your lists{' '}
          <span className="text-slate-600 normal-case">(optional, pick as many as you like)</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Chip active={!seeds.length} onClick={() => setSeeds([])} label="Blank" />
          {lists.map((l) => (
            <Chip
              key={l.name}
              active={seeds.includes(l.name)}
              onClick={() =>
                setSeeds((names) =>
                  names.includes(l.name) ? names.filter((n) => n !== l.name) : [...names, l.name]
                )
              }
              label={`${l.display_name} (${l.item_count})`}
            />
          ))}
        </div>
        {seeds.length > 1 && (
          <p className="text-xs text-slate-500 mt-2">
            Up to {lists.reduce((n, l) => n + (seeds.includes(l.name) ? l.item_count : 0), 0)}{' '}
            titles. Anything on more than one list is added once.
          </p>
        )}
      </div>

      <button
        onClick={go}
        disabled={starting}
        className="w-full mt-6 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black font-semibold py-3 rounded-xl transition-colors"
      >
        {starting ? 'Starting…' : "Let's go"}
      </button>

      {onBack && (
        <div className="text-center mt-3">
          <p className="text-xs text-slate-500">
            This replaces the board you have open, which moves to Recent nights.
          </p>
          <button
            onClick={onBack}
            className="text-sm text-slate-400 hover:text-slate-200 py-2 transition-colors"
          >
            Back to the current board
          </button>
        </div>
      )}

      <HistoryList history={history} />
    </div>
  );
}

/* ---- Active board ---------------------------------------------------- */

function ActiveBoard({
  board,
  onAdd,
  onRemove,
  onVote,
  onDecide,
  onClearWinner,
  onLog,
  onEditCrew,
  history,
}) {
  const [sort, setSort] = usePersistedState('wtw-sort-options', 'votes');
  // "Most votes" sorts when the board opens, then holds still: if cards moved on every
  // tap, the next tap would land on the wrong one. "Update order" re-sorts them.
  const byVotes = (candidates) => rankByVotes(candidates).map((c) => c.id);
  const [order, setOrder] = useState(() => byVotes(board.candidates));
  const sortingByVotes = sort === 'votes';
  const candidates = sortingByVotes
    ? inOrder(board.candidates, order)
    : sortTitles(board.candidates, sort);
  const needsSort = sortingByVotes && byVotes(candidates).some((id, i) => id !== candidates[i].id);
  function changeSort(value) {
    if (value === 'votes') setOrder(byVotes(board.candidates));
    setSort(value);
  }
  const winner = board.decided_title_id
    ? board.candidates.find((c) => c.title_id === board.decided_title_id)
    : null;

  return (
    <div className="px-4 pt-4">
      {/* Crew */}
      <button
        onClick={onEditCrew}
        className="w-full flex items-center justify-between bg-slate-900 rounded-xl px-3 py-2 mb-3 hover:bg-slate-800/70 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs text-slate-400 font-medium flex-shrink-0">Who's in</span>
          <div className="flex -space-x-1.5">
            {board.participants.map((p) => (
              <PixelAvatar key={p} name={p} size={24} className="ring-2 ring-slate-900" />
            ))}
          </div>
          <span className="text-sm text-slate-300 truncate">
            {board.participants.join(', ') || 'Nobody yet'}
          </span>
        </div>
        <span className="text-xs text-amber-400 font-medium flex-shrink-0">Edit</span>
      </button>

      {/* Winner banner */}
      {winner && (
        <div className="mb-4 ring-2 ring-amber-500 rounded-xl overflow-hidden">
          <div className="bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-400 flex justify-between items-center">
            <span>🏆 Tonight's pick</span>
            <button onClick={onClearWinner} className="text-amber-600 hover:text-amber-400">
              Change
            </button>
          </div>
          <CandidateRow candidate={winner} />
          <div className="p-3 pt-0">
            <button
              onClick={onLog}
              className="w-full bg-amber-500 hover:bg-amber-400 text-black font-semibold py-2.5 rounded-xl transition-colors"
            >
              Log it watched
            </button>
          </div>
        </div>
      )}

      {/* Candidate list */}
      <div className="flex items-center justify-between min-h-[28px] mb-1">
        <h2 className="font-semibold text-slate-300 text-sm flex-1">
          {winner ? 'All options' : 'The options'} ·{' '}
          <span className="text-slate-500">{board.candidates.length}</span>
        </h2>
        <button
          onClick={onAdd}
          className="text-xs text-amber-400 hover:text-amber-300 font-medium flex items-center gap-1"
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add
        </button>
      </div>

      {candidates.length > 1 && (
        <div className="flex items-center gap-2 mb-2">
          <SortSelect
            value={sort}
            onChange={changeSort}
            options={SORT_OPTIONS}
            label="Sort options"
          />
          {needsSort && (
            <button
              onClick={() => setOrder(byVotes(candidates))}
              className="text-xs text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 font-medium rounded-full px-3 py-1.5 transition-colors"
            >
              Update order
            </button>
          )}
        </div>
      )}

      {candidates.length > 0 && (
        <p className="text-xs text-slate-500 mb-2">
          {board.participants.length
            ? 'Tap a name to give their 👍. One veto each.'
            : "Add who's in tonight to record votes."}
        </p>
      )}

      {candidates.length === 0 ? (
        <div className="text-center py-12 text-slate-500">
          <p className="font-medium">No options yet</p>
          <p className="text-sm mt-1">Add 3–10 things you might watch tonight.</p>
          <button
            onClick={onAdd}
            className="mt-4 bg-amber-500 hover:bg-amber-400 text-black font-semibold rounded-xl px-5 py-2.5 text-sm"
          >
            Add options
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {candidates.map((c) => (
            <CandidateRow
              key={c.id}
              candidate={c}
              isWinner={winner?.id === c.id}
              voting={
                board.participants.length > 0 && {
                  people: board.participants,
                  onVote: (person, vote) => onVote(c.id, person, vote),
                  vetoUsedOn: (person) => vetoedBy(candidates, person),
                }
              }
              onRemove={() => onRemove(c.id)}
              onPick={() => onDecide(c.title_id)}
            />
          ))}
        </div>
      )}

      <HistoryList history={history} />
    </div>
  );
}

function CandidateRow({ candidate: c, isWinner, voting, onRemove, onPick }) {
  const fromState = useFromState();
  const { streamingServiceIds } = useFamily();
  const genres = parseJSON(c.genre).slice(0, 2);
  const providers = myProviders(c.watch_providers, streamingServiceIds);
  const [choosingVeto, setChoosingVeto] = useState(false);
  const vetoed = c.vetoes.length > 0;

  return (
    <div className="bg-slate-800 rounded-xl p-3">
      <div className={`flex gap-3 ${isWinner || (vetoed && onPick) ? 'opacity-50' : ''}`}>
        <Link to={`/title/${c.title_id}`} state={fromState} className="flex-shrink-0">
          {c.poster_url ? (
            <img
              src={c.poster_url}
              alt={c.title}
              className="w-14 h-20 object-cover rounded-lg"
              loading="lazy"
            />
          ) : (
            <div className="w-14 h-20 bg-slate-700 rounded-lg flex items-center justify-center text-slate-500 text-xs font-bold">
              {c.title.slice(0, 2)}
            </div>
          )}
        </Link>

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <Link to={`/title/${c.title_id}`} state={fromState} className="min-w-0">
              <h3 className="font-semibold text-slate-100 leading-tight">{c.title}</h3>
            </Link>
            {c.approvals.length > 0 && (
              <span className="text-sm font-bold text-emerald-300 flex-shrink-0">
                👍 {c.approvals.length}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 mt-0.5 text-xs text-slate-400 flex-wrap">
            {c.year && <span>{c.year}</span>}
            {c.runtime_minutes && (
              <>
                <span>·</span>
                <span>{c.runtime_minutes}m</span>
              </>
            )}
            <CertificateBadge rating={c.content_rating} />
            {c.rt_score != null && (
              <>
                <span>·</span>
                <span className="text-slate-300">🍅 {c.rt_score}%</span>
              </>
            )}
            {c.avg_rating != null && (
              <>
                <span>·</span>
                <span className="text-amber-400">★ {c.avg_rating}</span>
              </>
            )}
          </div>
          {genres.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {genres.map((g) => (
                <span key={g} className="text-xs bg-slate-700 text-slate-300 rounded px-1.5 py-0.5">
                  {g}
                </span>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 mt-1.5 text-xs text-slate-500 flex-wrap empty:hidden">
            <ProviderIcons providers={providers} />
            {c.added_by && <span>Added by {c.added_by.split(',').join(', ')}</span>}
            {c.last_watched && <span>Last seen {c.last_watched}</span>}
          </div>
        </div>
      </div>

      {vetoed && (
        <p className="text-xs font-medium text-red-300 mt-2">🚫 Vetoed by {c.vetoes.join(', ')}</p>
      )}

      {voting && (
        <div
          className="flex flex-wrap gap-1.5 mt-2.5"
          role="group"
          aria-label={`Votes for ${c.title}`}
        >
          {voting.people.map((person) => (
            <VoteChip
              key={person}
              person={person}
              vote={voteOf(c, person)}
              onVote={(vote) => voting.onVote(person, vote)}
            />
          ))}
        </div>
      )}

      {(onPick || onRemove) && (
        <div className="flex items-center gap-2 mt-2.5">
          {onPick && !isWinner && (
            <button
              onClick={onPick}
              className="text-xs font-semibold bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 rounded-full px-3 py-1.5 transition-colors"
            >
              Pick this
            </button>
          )}
          {voting && (
            <button
              onClick={() => setChoosingVeto(!choosingVeto)}
              aria-expanded={choosingVeto}
              className="text-xs text-slate-400 hover:text-red-300 rounded-full px-2 py-1.5 transition-colors"
            >
              {choosingVeto ? 'Cancel veto' : 'Veto'}
            </button>
          )}
          {onRemove && (
            <button
              onClick={onRemove}
              className="text-xs text-slate-500 hover:text-red-400 rounded-full px-2 py-1.5 ml-auto transition-colors"
            >
              Remove
            </button>
          )}
        </div>
      )}

      {voting && choosingVeto && (
        <VetoPicker
          candidate={c}
          voting={voting}
          onChosen={(person) => {
            voting.onVote(person, 'veto');
            setChoosingVeto(false);
          }}
        />
      )}
    </div>
  );
}

/** One person's vote on one option: tap for 👍, tap again to clear it (or a veto). */
function VoteChip({ person, vote, onVote }) {
  const look = {
    approve: 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/60',
    veto: 'bg-red-500/20 text-red-200 ring-1 ring-red-500/60',
  };
  const spoken = { approve: 'likes this', veto: 'vetoed this' }[vote] || 'no vote';
  return (
    <button
      onClick={() => onVote(vote ? null : 'approve')}
      aria-pressed={!!vote}
      aria-label={`${person}: ${spoken}`}
      className={`flex items-center gap-1.5 pl-1 pr-2.5 py-1 min-h-[34px] rounded-full text-sm font-medium transition-colors ${look[vote] || 'bg-slate-700/60 text-slate-400 hover:bg-slate-700'}`}
    >
      <PixelAvatar name={person} size={22} />
      {person}
      {/* Always there, so a button doesn't change width under the next tap. */}
      <span aria-hidden="true" className={vote ? '' : 'grayscale opacity-30'}>
        {vote === 'veto' ? '🚫' : '👍'}
      </span>
    </button>
  );
}

/** Who's vetoing this one? Someone who has already used theirs can move it here. */
function VetoPicker({ candidate, voting, onChosen }) {
  const people = voting.people.filter((p) => !candidate.vetoes.includes(p));
  return (
    <div className="mt-2 bg-slate-900 rounded-lg p-3">
      <p className="text-xs text-slate-400 mb-2">
        {people.length ? "Who's vetoing this? One veto each." : 'Everyone has vetoed this one.'}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {people.map((person) => {
          const used = voting.vetoUsedOn(person);
          return (
            <button
              key={person}
              onClick={() => onChosen(person)}
              className="flex items-center gap-1.5 pl-1 pr-2.5 py-1 min-h-[34px] rounded-full text-sm font-medium bg-slate-800 text-slate-300 hover:bg-red-500/20 transition-colors text-left"
            >
              <PixelAvatar name={person} size={22} />
              <span>
                {person}
                {used && <span className="text-xs text-slate-500"> · move from {used.title}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---- History --------------------------------------------------------- */

function HistoryList({ history }) {
  if (!history.length) return null;
  const shown = history.slice(0, 8);
  return (
    <div className="mt-8">
      <h3 className="text-xs text-slate-400 font-medium mb-2 uppercase tracking-wider">
        Recent nights
      </h3>
      <div className="space-y-1.5">
        {shown.map((b) => (
          <div
            key={b.id}
            className="flex items-center gap-2 bg-slate-900 rounded-lg px-3 py-2 text-sm"
          >
            {b.decided_poster ? (
              <img src={b.decided_poster} alt="" className="w-7 h-10 object-cover rounded" />
            ) : (
              <div className="w-7 h-10 bg-slate-800 rounded" />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-slate-200 truncate">
                {b.decided_title || <span className="text-slate-500">No pick</span>}
              </div>
              <div className="text-xs text-slate-500 truncate">
                {b.candidate_count} options
                {b.participants.length > 0 && ` · ${b.participants.join(', ')}`}
              </div>
            </div>
            <StatusPill status={b.status} />
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusPill({ status }) {
  const map = {
    watched: ['Watched', 'text-emerald-400 bg-emerald-500/10'],
    decided: ['Decided', 'text-amber-400 bg-amber-500/10'],
    abandoned: ['Dropped', 'text-slate-500 bg-slate-800'],
  };
  const [label, cls] = map[status] || [status, 'text-slate-500 bg-slate-800'];
  return (
    <span className={`text-xs font-medium rounded-full px-2 py-0.5 flex-shrink-0 ${cls}`}>
      {label}
    </span>
  );
}

/* ---- Shared people picker ------------------------------------------- */

function PeoplePicker({ label, members, guests, selected, onChange, allowFriends }) {
  const [friend, setFriend] = useState('');
  const everyone = [...members, ...guests];
  const extras = selected.filter((p) => !everyone.includes(p));

  function toggle(name) {
    onChange(selected.includes(name) ? selected.filter((p) => p !== name) : [...selected, name]);
  }
  function addFriend() {
    const name = friend.trim();
    if (name && !selected.includes(name)) onChange([...selected, name]);
    setFriend('');
  }

  return (
    <div>
      <label className="text-xs text-slate-400 font-medium mb-2 block uppercase tracking-wider">
        {label}
      </label>
      <div className="flex flex-wrap gap-2">
        {[...everyone, ...extras].map((name) => (
          <button
            key={name}
            onClick={() => toggle(name)}
            className={`flex items-center gap-1.5 pl-1 pr-3 py-1 rounded-full text-sm font-medium transition-colors ${selected.includes(name) ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
          >
            <PixelAvatar name={name} size={22} />
            {name}
          </button>
        ))}
      </div>
      {allowFriends && (
        <div className="flex gap-2 mt-2">
          <input
            value={friend}
            onChange={(e) => setFriend(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addFriend())}
            placeholder="+ add a friend"
            className="flex-1 bg-slate-800 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 ring-amber-500"
          />
          {friend.trim() && (
            <button
              onClick={addFriend}
              className="bg-slate-700 hover:bg-slate-600 text-slate-200 text-sm font-medium rounded-lg px-4"
            >
              Add
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CrewEditor({ participants, onSave, onClose }) {
  useOnEscape(onClose);
  const { memberNames, guests } = useFamily();
  const [crew, setCrew] = useState(participants);
  return (
    <div
      className="fixed inset-0 bg-black/70 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit who's in"
    >
      <div className="bg-slate-900 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg">
        <div className="px-4 pt-4 pb-modal-safe">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold">Who's in?</h2>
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
          <PeoplePicker
            label="Tonight's crew"
            members={memberNames}
            guests={guests}
            selected={crew}
            onChange={setCrew}
            allowFriends
          />
          <button
            onClick={() => onSave(crew)}
            className="w-full mt-6 bg-amber-500 hover:bg-amber-400 text-black font-semibold py-3 rounded-xl transition-colors"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function Chip({ active, onClick, label }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${active ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
    >
      {label}
    </button>
  );
}
