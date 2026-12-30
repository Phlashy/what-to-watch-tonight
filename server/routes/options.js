const express = require('express');
const router = express.Router();
const { checkLength, LIMITS, ValidationError } = require('../lib/validate');

/**
 * "Options" boards — the ad-hoc "what are the options tonight?" feature.
 * See docs/DESIGN-options.md. Build a board, add/remove/reorder candidates, record
 * everyone's votes from one phone, pick a winner, keep a light history.
 *
 * "One board at a time": the current board is the latest whose status is still
 * building/deciding/decided. Starting a new board abandons any undecided open board.
 */

/** Parse a participants value into a clean array of non-empty strings. */
function parseParticipants(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new ValidationError('participants must be an array');
  const names = value.map((v) => String(v).trim()).filter(Boolean);
  for (const n of names) checkLength(n, LIMITS.shortText, 'Participant');
  return [...new Set(names)];
}

/**
 * Candidates for a board, each enriched with the same title metadata the watch
 * cards expect (poster, cert, genre, runtime, avg rating, last watched).
 */
function candidatesForBoard(db, boardId) {
  return db
    .prepare(
      `
    SELECT
      oc.id, oc.board_id, oc.title_id, oc.added_by, oc.source, oc.note, oc.position,
      oc.created_at,
      t.title, t.year, t.director, t.genre, t.runtime_minutes, t.poster_url,
      t.synopsis, t.type, t.cast, t.tmdb_id, t.content_rating, t.rt_score, t.watch_providers,
      -- When it joined your lists, not this board: a board started from a list gets
      -- everything at once, which would leave "Recently added" nothing to sort by.
      COALESCE((SELECT MAX(li.added_at) FROM list_items li WHERE li.title_id = t.id),
               oc.created_at) as added_at,
      (SELECT MAX(v.date) FROM viewings v WHERE v.title_id = t.id) as last_watched,
      (SELECT COUNT(*) FROM viewings v WHERE v.title_id = t.id) as view_count,
      (SELECT ROUND(AVG(r), 1) FROM (
        SELECT vp.rating as r FROM viewings v2
        JOIN viewing_people vp ON v2.id = vp.viewing_id
        WHERE v2.title_id = t.id AND vp.rating IS NOT NULL
        UNION ALL
        SELECT v3.rating as r FROM viewings v3
        WHERE v3.title_id = t.id AND v3.rating IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM viewing_people vp2 WHERE vp2.viewing_id = v3.id AND vp2.rating IS NOT NULL)
      )) as avg_rating
    FROM option_candidates oc
    JOIN titles t ON oc.title_id = t.id
    WHERE oc.board_id = ?
    ORDER BY oc.position ASC, oc.id ASC
  `
    )
    .all(boardId);
}

function storedParticipants(board) {
  try {
    return JSON.parse(board.participants || '[]');
  } catch {
    return [];
  }
}

/**
 * A board row with its participants parsed and its candidates attached, each with
 * `approvals` (names) and `vetoes` (names). Only people who are in tonight count: a
 * vote by someone since taken off the crew is kept, and returns if they do.
 */
function boardWithCandidates(db, board) {
  if (!board) return null;
  const participants = storedParticipants(board);
  const votes = db
    .prepare('SELECT candidate_id, person, kind FROM option_votes WHERE board_id = ?')
    .all(board.id);
  const voters = (candidateId, kind) =>
    participants.filter((p) =>
      votes.some((v) => v.candidate_id === candidateId && v.kind === kind && v.person === p)
    );
  return {
    ...board,
    participants,
    candidates: candidatesForBoard(db, board.id).map((c) => ({
      ...c,
      approvals: voters(c.id, 'approve'),
      vetoes: voters(c.id, 'veto'),
    })),
  };
}

function isCandidate(db, boardId, titleId) {
  return !!db
    .prepare('SELECT 1 FROM option_candidates WHERE board_id = ? AND title_id = ?')
    .get(boardId, titleId);
}

function getBoardOr404(db, id, res) {
  const board = db.prepare('SELECT * FROM option_boards WHERE id = ?').get(id);
  if (!board) {
    res.status(404).json({ error: 'Board not found' });
    return null;
  }
  return board;
}

/**
 * The live board, or undefined. Only the NEWEST board can be live: an older one
 * that was decided but never logged stays in history, and must not resurface as
 * "tonight's board" once the boards after it are finished.
 */
function currentBoard(db) {
  const newest = db.prepare('SELECT * FROM option_boards ORDER BY id DESC LIMIT 1').get();
  return newest && ['building', 'deciding', 'decided'].includes(newest.status) ? newest : undefined;
}

// GET /api/options/current — the live board (building/deciding/decided), or null.
router.get('/current', (req, res) => {
  const db = req.app.locals.db;
  res.json({ board: boardWithCandidates(db, currentBoard(db)) });
});

// GET /api/options/current/titles — just what's on the live board, or null. Small
// enough to ask for on every page, so any title can show whether it's an option.
router.get('/current/titles', (req, res) => {
  const db = req.app.locals.db;
  const board = currentBoard(db);
  if (!board) return res.json({ board: null });
  const titles = db
    .prepare(
      `SELECT oc.id as candidate_id, oc.title_id,
         (SELECT COUNT(*) FROM option_votes v WHERE v.candidate_id = oc.id) as votes
       FROM option_candidates oc WHERE oc.board_id = ?`
    )
    .all(board.id);
  res.json({ board: { id: board.id, decided_title_id: board.decided_title_id, titles } });
});

// GET /api/options/history — past boards, newest first (excludes the current one).
router.get('/history', (req, res) => {
  const db = req.app.locals.db;
  const rows = db
    .prepare(
      `
    SELECT b.*,
      (SELECT COUNT(*) FROM option_candidates c WHERE c.board_id = b.id) as candidate_count,
      wt.title as decided_title, wt.poster_url as decided_poster
    FROM option_boards b
    LEFT JOIN titles wt ON b.decided_title_id = wt.id
    WHERE b.id != ?
    ORDER BY b.id DESC
  `
    )
    .all(currentBoard(db)?.id ?? -1);
  res.json(rows.map((b) => ({ ...b, participants: storedParticipants(b) })));
});

// GET /api/options/:id — a specific board (for history detail).
router.get('/:id', (req, res) => {
  const db = req.app.locals.db;
  const board = getBoardOr404(db, req.params.id, res);
  if (!board) return;
  res.json({ board: boardWithCandidates(db, board) });
});

// POST /api/options — start a new board. Abandons any undecided open board first.
// Body: { created_by?, participants?: [], title?, seed_lists?: ['<list name>', ...] }
// (seed_list, a single name, still works for a phone with the older page open.)
router.post('/', (req, res) => {
  const db = req.app.locals.db;
  const { created_by, title, seed_list } = req.body;
  const seedLists = req.body.seed_lists ?? (seed_list ? [seed_list] : []);
  if (!Array.isArray(seedLists)) throw new ValidationError('seed_lists must be an array');
  const participants = parseParticipants(req.body.participants);
  checkLength(title, LIMITS.name, 'Board title');
  checkLength(created_by, LIMITS.shortText, 'Created by');

  const result = db.transaction(() => {
    // One board at a time: abandon any still-open (undecided) board.
    db.prepare(
      `UPDATE option_boards SET status = 'abandoned', updated_at = CURRENT_TIMESTAMP
       WHERE status IN ('building','deciding')`
    ).run();

    const insert = db
      .prepare(
        `INSERT INTO option_boards (title, created_by, participants, status)
         VALUES (?, ?, ?, 'building')`
      )
      .run(title || null, created_by || null, JSON.stringify(participants));
    const boardId = insert.lastInsertRowid;

    // Optional: seed candidates from standing lists, in the order given and keeping each
    // list's own order. A title on more than one of them goes on once.
    const addCandidate = db.prepare(
      `INSERT OR IGNORE INTO option_candidates (board_id, title_id, added_by, source, position)
       VALUES (?, ?, ?, ?, ?)`
    );
    let position = 0;
    for (const name of seedLists) {
      const list = db.prepare('SELECT id FROM lists WHERE name = ?').get(String(name));
      if (!list) throw new ValidationError(`Unknown seed list: ${name}`);
      const items = db
        .prepare(
          'SELECT title_id, added_by FROM list_items WHERE list_id = ? ORDER BY priority ASC, added_at ASC'
        )
        .all(list.id);
      for (const it of items)
        addCandidate.run(boardId, it.title_id, it.added_by, `list:${name}`, ++position);
    }

    return boardId;
  })();

  const board = db.prepare('SELECT * FROM option_boards WHERE id = ?').get(result);
  res.status(201).json({ board: boardWithCandidates(db, board) });
});

// PATCH /api/options/:id — update participants / title / status / winner / viewing link.
router.patch('/:id', (req, res) => {
  const db = req.app.locals.db;
  const board = getBoardOr404(db, req.params.id, res);
  if (!board) return;

  const sets = [];
  const params = [];

  if ('title' in req.body) {
    checkLength(req.body.title, LIMITS.name, 'Board title');
    sets.push('title = ?');
    params.push(req.body.title || null);
  }
  if ('participants' in req.body) {
    sets.push('participants = ?');
    params.push(JSON.stringify(parseParticipants(req.body.participants)));
  }
  if ('status' in req.body) {
    const valid = ['building', 'deciding', 'decided', 'watched', 'abandoned'];
    if (!valid.includes(req.body.status)) return res.status(400).json({ error: 'Invalid status' });
    sets.push('status = ?');
    params.push(req.body.status);
  }
  if ('decided_title_id' in req.body) {
    if (req.body.decided_title_id && !isCandidate(db, board.id, req.body.decided_title_id))
      return res.status(400).json({ error: 'That title is not a candidate on this board' });
    sets.push('decided_title_id = ?');
    params.push(req.body.decided_title_id || null);
  }
  if ('watched_viewing_id' in req.body) {
    const { watched_viewing_id: vid } = req.body;
    if (vid && !db.prepare('SELECT 1 FROM viewings WHERE id = ?').get(vid))
      return res.status(400).json({ error: 'Unknown watched_viewing_id' });
    sets.push('watched_viewing_id = ?');
    params.push(req.body.watched_viewing_id || null);
  }

  if (!sets.length) return res.status(400).json({ error: 'No updatable fields provided' });

  sets.push('updated_at = CURRENT_TIMESTAMP');
  db.prepare(`UPDATE option_boards SET ${sets.join(', ')} WHERE id = ?`).run(...params, board.id);

  const updated = db.prepare('SELECT * FROM option_boards WHERE id = ?').get(board.id);
  res.json({ board: boardWithCandidates(db, updated) });
});

// POST /api/options/:id/decide — pick the winner (must be a candidate on the board).
// Body: { title_id }
router.post('/:id/decide', (req, res) => {
  const db = req.app.locals.db;
  const board = getBoardOr404(db, req.params.id, res);
  if (!board) return;
  const { title_id } = req.body;
  if (!title_id) return res.status(400).json({ error: 'title_id required' });

  if (!isCandidate(db, board.id, title_id))
    return res.status(400).json({ error: 'That title is not a candidate on this board' });

  db.prepare(
    `UPDATE option_boards SET decided_title_id = ?, status = 'decided',
     updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(title_id, board.id);

  const updated = db.prepare('SELECT * FROM option_boards WHERE id = ?').get(board.id);
  res.json({ board: boardWithCandidates(db, updated) });
});

// POST /api/options/:id/candidates — add a candidate. Body: { title_id, source?, note?, added_by? }
router.post('/:id/candidates', (req, res) => {
  const db = req.app.locals.db;
  const board = getBoardOr404(db, req.params.id, res);
  if (!board) return;

  const { title_id, source, note, added_by } = req.body;
  if (!title_id) return res.status(400).json({ error: 'title_id required' });
  checkLength(source, LIMITS.shortText, 'Source');
  checkLength(note, LIMITS.notes, 'Note');
  checkLength(added_by, LIMITS.shortText, 'Added by');

  const title = db.prepare('SELECT id FROM titles WHERE id = ?').get(title_id);
  if (!title) return res.status(400).json({ error: 'Unknown title_id' });

  const existing = db
    .prepare('SELECT id FROM option_candidates WHERE board_id = ? AND title_id = ?')
    .get(board.id, title_id);
  if (existing) return res.status(409).json({ error: 'Already on this board' });

  const maxPos = db
    .prepare('SELECT COALESCE(MAX(position), 0) as m FROM option_candidates WHERE board_id = ?')
    .get(board.id).m;

  const result = db
    .prepare(
      `INSERT INTO option_candidates (board_id, title_id, added_by, source, note, position)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(board.id, title_id, added_by || null, source || null, note || null, maxPos + 1);

  db.prepare('UPDATE option_boards SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(board.id);

  const candidate = boardWithCandidates(db, board).candidates.find(
    (c) => c.id === result.lastInsertRowid
  );
  res.status(201).json(candidate);
});

// DELETE /api/options/:id/candidates/:cid — remove a candidate from the board.
// Removing the current winner re-opens the board, rather than leaving it "decided"
// on something that's no longer an option.
router.delete('/:id/candidates/:cid', (req, res) => {
  const db = req.app.locals.db;
  const candidate = db
    .prepare('SELECT * FROM option_candidates WHERE id = ? AND board_id = ?')
    .get(req.params.cid, req.params.id);
  if (!candidate) return res.status(404).json({ error: 'Candidate not found on this board' });

  db.transaction(() => {
    db.prepare('DELETE FROM option_votes WHERE candidate_id = ?').run(candidate.id);
    db.prepare('DELETE FROM option_candidates WHERE id = ?').run(candidate.id);
    db.prepare(
      `UPDATE option_boards SET decided_title_id = NULL, status = 'building'
       WHERE id = ? AND decided_title_id = ? AND status = 'decided'`
    ).run(candidate.board_id, candidate.title_id);
    db.prepare('UPDATE option_boards SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
      candidate.board_id
    );
  })();
  res.json({ success: true });
});

// PUT /api/options/:id/votes — record one person's vote on one option.
// Body: { candidate_id, person, vote: 'approve' | 'veto' | null }  (null = no vote)
// Anyone can approve as many options as they like, but has one veto per board:
// using it again moves it.
router.put('/:id/votes', (req, res) => {
  const db = req.app.locals.db;
  const board = getBoardOr404(db, req.params.id, res);
  if (!board) return;

  const { candidate_id, person, vote } = req.body;
  if (![null, 'approve', 'veto'].includes(vote))
    return res.status(400).json({ error: "vote must be 'approve', 'veto' or null" });
  if (!storedParticipants(board).includes(person))
    return res.status(400).json({ error: 'That person is not in tonight' });
  const candidate = db
    .prepare('SELECT id FROM option_candidates WHERE id = ? AND board_id = ?')
    .get(candidate_id, board.id);
  if (!candidate) return res.status(404).json({ error: 'Candidate not found on this board' });

  db.transaction(() => {
    db.prepare(
      `DELETE FROM option_votes
        WHERE candidate_id = ? AND person = ? AND kind IN ('approve','veto')`
    ).run(candidate.id, person);
    if (vote === 'veto')
      db.prepare(
        "DELETE FROM option_votes WHERE board_id = ? AND person = ? AND kind = 'veto'"
      ).run(board.id, person);
    if (vote)
      db.prepare(
        'INSERT INTO option_votes (board_id, candidate_id, person, kind) VALUES (?, ?, ?, ?)'
      ).run(board.id, candidate.id, person, vote);
    db.prepare('UPDATE option_boards SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
      board.id
    );
  })();

  const updated = db.prepare('SELECT * FROM option_boards WHERE id = ?').get(board.id);
  res.json({ board: boardWithCandidates(db, updated) });
});

// POST /api/options/:id/candidates/reorder — Body: { order: [candidateId, ...] }
router.post('/:id/candidates/reorder', (req, res) => {
  const db = req.app.locals.db;
  const { order } = req.body;
  if (!Array.isArray(order)) return res.status(400).json({ error: 'order array required' });
  const update = db.prepare(
    'UPDATE option_candidates SET position = ? WHERE id = ? AND board_id = ?'
  );
  db.transaction((ids) => {
    ids.forEach((id, i) => update.run(i + 1, id, req.params.id));
  })(order);
  res.json({ success: true });
});

module.exports = router;
