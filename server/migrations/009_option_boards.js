/**
 * 009 — "Options" boards: the ad-hoc "what are the options tonight?" feature.
 *
 * See docs/DESIGN-options.md. An Options board is a throwaway-feeling *event* (one
 * night's decision for a specific crew), deliberately separate from the standing
 * `lists` / `list_items` / `shortlists` tables:
 *
 *   option_boards      — one board = one night's decision (who's in, status, winner).
 *   option_candidates  — the 3–10 titles on a board (references titles, not list_items).
 *   option_votes       — optional votes: 'approve' and 'veto' (one per person per
 *                        board, enforced by the route). 'h2h_win' is not used yet.
 *
 * "One board at a time": the current board is the latest one whose status is still
 * building/deciding/decided; starting a new board abandons any undecided open board.
 */
module.exports = {
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS option_boards (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        title              TEXT,               -- optional label ("Friday with friends")
        created_by         TEXT,               -- person name
        participants       TEXT NOT NULL DEFAULT '[]',  -- JSON array of names (members + guests)
        status             TEXT NOT NULL DEFAULT 'building'
                             CHECK(status IN ('building','deciding','decided','watched','abandoned')),
        decided_title_id   INTEGER REFERENCES titles(id),   -- the winner, once chosen
        watched_viewing_id INTEGER REFERENCES viewings(id), -- link to the logged viewing
        created_at         DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at         DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_option_boards_status ON option_boards(status)');

    db.exec(`
      CREATE TABLE IF NOT EXISTS option_candidates (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        board_id   INTEGER NOT NULL REFERENCES option_boards(id),
        title_id   INTEGER NOT NULL REFERENCES titles(id),
        added_by   TEXT,
        source     TEXT,     -- 'list:<name>' | 'search' | 'quick-add' | 'seed'
        note       TEXT,
        position   INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(board_id, title_id)
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_option_candidates_board_id ON option_candidates(board_id)'
    );

    // Dormant until Phase 3 — created now so voting needs no later migration.
    db.exec(`
      CREATE TABLE IF NOT EXISTS option_votes (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        board_id     INTEGER NOT NULL REFERENCES option_boards(id),
        candidate_id INTEGER NOT NULL REFERENCES option_candidates(id),
        person       TEXT NOT NULL,
        kind         TEXT NOT NULL CHECK(kind IN ('approve','veto','h2h_win')),
        value        INTEGER,
        created_at   DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_option_votes_board_id ON option_votes(board_id)');
  },

  down(db) {
    db.exec('DROP TABLE IF EXISTS option_votes');
    db.exec('DROP TABLE IF EXISTS option_candidates');
    db.exec('DROP TABLE IF EXISTS option_boards');
  },
};
