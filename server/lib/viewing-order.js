// Shared SQL for putting viewings in "when it happened" order.
//
// A viewing normally has a date. Older "in progress" viewings were saved with
// no date at all; for those we fall back to the day the row was logged. Any
// other undated viewing ("date unknown") has no usable position — the key is
// NULL, so it sorts last and never counts as "later" than anything.

/** SQL expression: the day a viewing happened, for the given table alias. */
function sortKey(alias) {
  return `COALESCE(${alias}.date, CASE WHEN ${alias}.date_precision = 'in_progress' THEN date(${alias}.created_at) END)`;
}

/**
 * SQL expression (1/0): is there a later viewing of the same title?
 *
 * "In progress" describes where you are with a title *now*, so only the most
 * recent viewing can really be in progress. An earlier in-progress viewing that
 * has a later one after it was simply continued — the later viewing says how
 * it ended (finished, unless that one is marked in progress too). Same-day
 * viewings fall back to the order they were logged in.
 */
function continuedLater(alias) {
  const mine = sortKey(alias);
  const theirs = sortKey('later');
  return `EXISTS (
    SELECT 1 FROM viewings later
    WHERE later.title_id = ${alias}.title_id AND later.id != ${alias}.id
      AND (${theirs} > ${mine} OR (${theirs} = ${mine} AND later.id > ${alias}.id))
  )`;
}

module.exports = { sortKey, continuedLater };
