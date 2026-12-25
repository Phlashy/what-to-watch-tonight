/**
 * Keeping Options boards consistent when the rows they point at go away.
 *
 * Boards are kept as history, so any title or viewing that was ever on one stays
 * referenced for good. Foreign keys are ON: without these, deleting (or merging)
 * such a title would be rejected by SQLite. Call them inside the same transaction
 * as the delete.
 */

/** Take a title off every board. A live board that had picked it goes back to undecided. */
function detachTitle(db, titleId) {
  db.prepare(
    `DELETE FROM option_votes
      WHERE candidate_id IN (SELECT id FROM option_candidates WHERE title_id = ?)`
  ).run(titleId);
  db.prepare('DELETE FROM option_candidates WHERE title_id = ?').run(titleId);
  db.prepare(
    `UPDATE option_boards
        SET decided_title_id = NULL,
            status = CASE status WHEN 'decided' THEN 'building' ELSE status END,
            updated_at = CURRENT_TIMESTAMP
      WHERE decided_title_id = ?`
  ).run(titleId);
}

/** Forget a viewing that's about to be deleted. The board itself stays "watched". */
function detachViewing(db, viewingId) {
  db.prepare('UPDATE option_boards SET watched_viewing_id = NULL WHERE watched_viewing_id = ?').run(
    viewingId
  );
}

module.exports = { detachTitle, detachViewing };
