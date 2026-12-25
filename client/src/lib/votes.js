/**
 * Voting on an Options board. Each candidate carries `approvals` and `vetoes`, both
 * lists of names. One phone records everyone's votes, so these work on the board as
 * it is on screen; the server applies the same rules when it saves.
 */

/** How someone voted on an option: 'approve', 'veto' or null. */
export function voteOf(candidate, person) {
  if (candidate.vetoes.includes(person)) return 'veto';
  return candidate.approvals.includes(person) ? 'approve' : null;
}

/** The option someone has used their one veto on, if any. */
export function vetoedBy(candidates, person) {
  return candidates.find((c) => c.vetoes.includes(person));
}

/** The candidates after one person's vote. A veto moves: it leaves any other option. */
export function applyVote(candidates, candidateId, person, vote) {
  const without = (names) => names.filter((n) => n !== person);
  return candidates.map((c) => {
    if (c.id !== candidateId) return vote === 'veto' ? { ...c, vetoes: without(c.vetoes) } : c;
    return {
      ...c,
      approvals: vote === 'approve' ? [...without(c.approvals), person] : without(c.approvals),
      vetoes: vote === 'veto' ? [...without(c.vetoes), person] : without(c.vetoes),
    };
  });
}

/** Most-liked first, vetoed last; ties keep the board's own order. */
export function rankByVotes(candidates) {
  return [...candidates].sort(
    (a, b) =>
      (a.vetoes.length > 0) - (b.vetoes.length > 0) || b.approvals.length - a.approvals.length
  );
}

/** Put candidates in a remembered order of ids; ones it doesn't know go at the end. */
export function inOrder(candidates, ids) {
  const place = (c) => (ids.includes(c.id) ? ids.indexOf(c.id) : ids.length);
  return [...candidates].sort((a, b) => place(a) - place(b));
}
