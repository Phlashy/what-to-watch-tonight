const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, seedTestData, createTestApp, request } = require('./helpers');

// Integration tests — exercise the REAL options routes (server/routes/options.js).
// See docs/DESIGN-options.md. Board lifecycle, candidates, votes, decide, history.
describe('Options API', () => {
  let app, db, ids;

  beforeEach(() => {
    // Fresh DB per test — board state is global ("one board at a time"), so tests
    // must not leak boards into each other.
    db = createTestDb();
    ids = seedTestData(db);
    app = createTestApp(db);
  });

  describe('GET /api/options/current', () => {
    it('returns null when no board exists', async () => {
      const res = await request(app).get('/api/options/current');
      assert.equal(res.status, 200);
      assert.equal(res.body.board, null);
    });
  });

  describe('GET /api/options/current/titles', () => {
    const summary = async () => (await request(app).get('/api/options/current/titles')).body.board;

    it('is null with no live board', async () => {
      assert.equal(await summary(), null);
    });

    it('lists what is on the board, with vote counts and the pick', async () => {
      const { id } = (
        await request(app)
          .post('/api/options')
          .send({ participants: ['Gordon'] })
      ).body.board;
      const title_id = ids.titles.princessBride;
      const candidate_id = (
        await request(app).post(`/api/options/${id}/candidates`).send({ title_id })
      ).body.id;
      await request(app)
        .put(`/api/options/${id}/votes`)
        .send({ candidate_id, person: 'Gordon', vote: 'approve' });
      await request(app).post(`/api/options/${id}/decide`).send({ title_id });
      assert.deepEqual(await summary(), {
        id,
        decided_title_id: title_id,
        titles: [{ candidate_id, title_id, votes: 1 }],
      });
    });
  });

  describe('POST /api/options', () => {
    it('starts a board with participants and no candidates', async () => {
      const res = await request(app)
        .post('/api/options')
        .send({ created_by: 'Gordon', participants: ['Gordon', 'Davin'] });
      assert.equal(res.status, 201);
      assert.equal(res.body.board.status, 'building');
      assert.deepEqual(res.body.board.participants, ['Gordon', 'Davin']);
      assert.deepEqual(res.body.board.candidates, []);
    });

    it('dedupes and trims participants', async () => {
      const res = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon', ' Gordon ', 'Davin', ''] });
      assert.equal(res.status, 201);
      assert.deepEqual(res.body.board.participants, ['Gordon', 'Davin']);
    });

    it('seeds candidates from a list when seed_list is given', async () => {
      const res = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon'], seed_list: 'family_to_watch' });
      assert.equal(res.status, 201);
      // family_to_watch has Princess Bride + Spirited Away
      assert.equal(res.body.board.candidates.length, 2);
      const titles = res.body.board.candidates.map((c) => c.title).sort();
      assert.deepEqual(titles, ['Spirited Away', 'The Princess Bride']);
      assert.ok(res.body.board.candidates.every((c) => c.source === 'list:family_to_watch'));
    });

    it('a seeded candidate keeps whoever added it to the list', async () => {
      const res = await request(app).post('/api/options').send({ seed_list: 'solo_gordon' });
      assert.equal(res.body.board.candidates[0].added_by, 'Gordon');
    });

    it('seeds from several lists, in order, adding a shared title once', async () => {
      const listId = (name) => db.prepare('SELECT id FROM lists WHERE name = ?').get(name).id;
      db.prepare('INSERT OR IGNORE INTO list_items (list_id, title_id) VALUES (?, ?)').run(
        listId('solo_gordon'),
        ids.titles.princessBride
      );
      const seed = async (...seed_lists) =>
        (await request(app).post('/api/options').send({ seed_lists })).body.board.candidates;
      const solo = await seed('solo_gordon');
      const family = await seed('family_to_watch');
      const both = await seed('solo_gordon', 'family_to_watch');

      const titles = (candidates) => candidates.map((c) => c.title_id);
      assert.deepEqual(titles(both), [...new Set([...titles(solo), ...titles(family)])]);
      assert.ok(both.length < solo.length + family.length, 'the lists share a title');
    });

    it('rejects an unknown list among several, starting nothing', async () => {
      const res = await request(app)
        .post('/api/options')
        .send({ seed_lists: ['family_to_watch', 'nope'] });
      assert.equal(res.status, 400);
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM option_boards').get().c, 0);
      const notAList = await request(app).post('/api/options').send({ seed_lists: 'solo_gordon' });
      assert.equal(notAList.status, 400);
    });

    it('dates an option by when it joined a list, or the board if it is on none', async () => {
      db.prepare("UPDATE list_items SET added_at = '2026-01-02 03:04:05' WHERE title_id = ?").run(
        ids.titles.princessBride
      );
      db.prepare('DELETE FROM list_items WHERE title_id = ?').run(ids.titles.asterix);
      const { id } = (await request(app).post('/api/options').send({})).body.board;
      const add = async (title_id) =>
        (await request(app).post(`/api/options/${id}/candidates`).send({ title_id })).body;
      assert.equal((await add(ids.titles.princessBride)).added_at, '2026-01-02 03:04:05');
      const unlisted = await add(ids.titles.asterix);
      assert.equal(unlisted.added_at, unlisted.created_at);
    });

    it('rejects an unknown seed list', async () => {
      const res = await request(app).post('/api/options').send({ seed_list: 'nope' });
      assert.equal(res.status, 400);
    });

    it('abandons a previous undecided board (one board at a time)', async () => {
      const first = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon'] });
      const firstId = first.body.board.id;
      await request(app)
        .post('/api/options')
        .send({ participants: ['Davin'] });

      const prev = db.prepare('SELECT status FROM option_boards WHERE id = ?').get(firstId);
      assert.equal(prev.status, 'abandoned');

      const current = await request(app).get('/api/options/current');
      assert.deepEqual(current.body.board.participants, ['Davin']);
    });
  });

  describe('candidates', () => {
    let boardId;
    beforeEach(async () => {
      const res = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon'] });
      boardId = res.body.board.id;
    });

    it('adds a candidate with enriched title metadata', async () => {
      const res = await request(app)
        .post(`/api/options/${boardId}/candidates`)
        .send({ title_id: ids.titles.princessBride, source: 'search', added_by: 'Gordon' });
      assert.equal(res.status, 201);
      assert.equal(res.body.title, 'The Princess Bride');
      assert.equal(res.body.runtime_minutes, 98);
      assert.equal(res.body.added_by, 'Gordon');
    });

    it('rejects a duplicate title on the same board (409)', async () => {
      await request(app)
        .post(`/api/options/${boardId}/candidates`)
        .send({ title_id: ids.titles.princessBride });
      const dup = await request(app)
        .post(`/api/options/${boardId}/candidates`)
        .send({ title_id: ids.titles.princessBride });
      assert.equal(dup.status, 409);
    });

    it('rejects an unknown title_id', async () => {
      const res = await request(app)
        .post(`/api/options/${boardId}/candidates`)
        .send({ title_id: 99999 });
      assert.equal(res.status, 400);
    });

    it('removes a candidate', async () => {
      const add = await request(app)
        .post(`/api/options/${boardId}/candidates`)
        .send({ title_id: ids.titles.spiritedAway });
      const del = await request(app).delete(`/api/options/${boardId}/candidates/${add.body.id}`);
      assert.equal(del.status, 200);
      const current = await request(app).get('/api/options/current');
      assert.equal(current.body.board.candidates.length, 0);
    });

    it('reorders candidates by position', async () => {
      const a = await request(app)
        .post(`/api/options/${boardId}/candidates`)
        .send({ title_id: ids.titles.princessBride });
      const b = await request(app)
        .post(`/api/options/${boardId}/candidates`)
        .send({ title_id: ids.titles.spiritedAway });
      // Reverse the order
      await request(app)
        .post(`/api/options/${boardId}/candidates/reorder`)
        .send({ order: [b.body.id, a.body.id] });
      const current = await request(app).get('/api/options/current');
      assert.equal(current.body.board.candidates[0].title, 'Spirited Away');
      assert.equal(current.body.board.candidates[1].title, 'The Princess Bride');
    });
  });

  describe('deciding a winner', () => {
    let boardId;
    beforeEach(async () => {
      const res = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon'] });
      boardId = res.body.board.id;
      await request(app)
        .post(`/api/options/${boardId}/candidates`)
        .send({ title_id: ids.titles.princessBride });
    });

    it('marks a candidate as the winner and sets status decided', async () => {
      const res = await request(app)
        .post(`/api/options/${boardId}/decide`)
        .send({ title_id: ids.titles.princessBride });
      assert.equal(res.status, 200);
      assert.equal(res.body.board.status, 'decided');
      assert.equal(res.body.board.decided_title_id, ids.titles.princessBride);
    });

    it('refuses a title that is not a candidate', async () => {
      const res = await request(app)
        .post(`/api/options/${boardId}/decide`)
        .send({ title_id: ids.titles.breakingBad });
      assert.equal(res.status, 400);
    });

    it('removing the winner re-opens the board', async () => {
      await request(app)
        .post(`/api/options/${boardId}/decide`)
        .send({ title_id: ids.titles.princessBride });
      const { candidates } = (await request(app).get('/api/options/current')).body.board;
      await request(app).delete(`/api/options/${boardId}/candidates/${candidates[0].id}`);

      const { board } = (await request(app).get('/api/options/current')).body;
      assert.equal(board.status, 'building');
      assert.equal(board.decided_title_id, null);
    });

    it('a decided board stays current until a new board starts', async () => {
      await request(app)
        .post(`/api/options/${boardId}/decide`)
        .send({ title_id: ids.titles.princessBride });
      const current = await request(app).get('/api/options/current');
      assert.equal(current.body.board.id, boardId);
      assert.equal(current.body.board.status, 'decided');
    });
  });

  describe('voting', () => {
    let boardId, bride, spirited;
    const vote = (candidate_id, person, v) =>
      request(app).put(`/api/options/${boardId}/votes`).send({ candidate_id, person, vote: v });
    const tally = async () => {
      const { candidates } = (await request(app).get('/api/options/current')).body.board;
      return Object.fromEntries(candidates.map((c) => [c.id, [c.approvals, c.vetoes]]));
    };

    beforeEach(async () => {
      const start = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon', 'Davin', 'Sam'] });
      boardId = start.body.board.id;
      const add = async (title_id) =>
        (await request(app).post(`/api/options/${boardId}/candidates`).send({ title_id })).body;
      bride = (await add(ids.titles.princessBride)).id;
      spirited = (await add(ids.titles.spiritedAway)).id;
    });

    it('a new option starts with no votes', async () => {
      assert.deepEqual(await tally(), { [bride]: [[], []], [spirited]: [[], []] });
    });

    it('records several people, friends included, on as many options as they like', async () => {
      await vote(bride, 'Sam', 'approve');
      await vote(bride, 'Gordon', 'approve');
      const res = await vote(spirited, 'Gordon', 'approve');
      assert.equal(res.status, 200);
      assert.deepEqual(await tally(), {
        [bride]: [['Gordon', 'Sam'], []],
        [spirited]: [['Gordon'], []],
      });
    });

    it('the same vote twice counts once, and null clears it', async () => {
      await vote(bride, 'Davin', 'approve');
      await vote(bride, 'Davin', 'approve');
      assert.deepEqual((await tally())[bride], [['Davin'], []]);
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM option_votes').get().c, 1);
      await vote(bride, 'Davin', null);
      assert.deepEqual((await tally())[bride], [[], []]);
    });

    it('a veto replaces that person’s approval, and using it again moves it', async () => {
      await vote(bride, 'Davin', 'approve');
      await vote(bride, 'Davin', 'veto');
      assert.deepEqual((await tally())[bride], [[], ['Davin']]);
      await vote(bride, 'Gordon', 'veto');
      await vote(spirited, 'Davin', 'veto');
      assert.deepEqual(await tally(), {
        [bride]: [[], ['Gordon']],
        [spirited]: [[], ['Davin']],
      });
    });

    it('only counts people who are in; votes come back if they do', async () => {
      await vote(bride, 'Sam', 'approve');
      const crew = (participants) =>
        request(app).patch(`/api/options/${boardId}`).send({ participants });
      await crew(['Gordon', 'Davin']);
      assert.deepEqual((await tally())[bride], [[], []]);
      await crew(['Gordon', 'Davin', 'Sam']);
      assert.deepEqual((await tally())[bride], [['Sam'], []]);
    });

    it('refuses strangers, unknown votes, and options on another board', async () => {
      assert.equal((await vote(bride, 'Nupur', 'approve')).status, 400);
      assert.equal((await vote(bride, 'Gordon', 'maybe')).status, 400);
      assert.equal((await vote(bride, 'Gordon')).status, 400);
      assert.equal((await vote(99999, 'Gordon', 'approve')).status, 404);
    });

    it('an option with votes can be removed', async () => {
      await vote(bride, 'Gordon', 'approve');
      const res = await request(app).delete(`/api/options/${boardId}/candidates/${bride}`);
      assert.equal(res.status, 200);
      assert.deepEqual(await tally(), { [spirited]: [[], []] });
    });

    it('merging two options leaves each person one vote, a veto beating an approval', async () => {
      await vote(bride, 'Gordon', 'approve');
      await vote(spirited, 'Gordon', 'approve');
      await vote(bride, 'Davin', 'veto');
      await vote(spirited, 'Davin', 'approve');
      await request(app).post(
        `/api/titles/${ids.titles.princessBride}/merge-into/${ids.titles.spiritedAway}`
      );
      assert.deepEqual(await tally(), { [spirited]: [['Gordon'], ['Davin']] });
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM option_votes').get().c, 2);
    });
  });

  // Boards are kept forever, so a title or viewing that was ever on one must still
  // be deletable and mergeable — foreign keys are ON and would otherwise refuse.
  describe('deleting and merging things a board points at', () => {
    let boardId;
    const board = () => db.prepare('SELECT * FROM option_boards WHERE id = ?').get(boardId);
    const titlesOnBoard = () =>
      db
        .prepare('SELECT title_id FROM option_candidates WHERE board_id = ? ORDER BY position')
        .all(boardId)
        .map((r) => r.title_id);

    beforeEach(async () => {
      boardId = (await request(app).post('/api/options').send({})).body.board.id;
      for (const title_id of [ids.titles.princessBride, ids.titles.spiritedAway]) {
        await request(app).post(`/api/options/${boardId}/candidates`).send({ title_id });
      }
      await request(app)
        .post(`/api/options/${boardId}/decide`)
        .send({ title_id: ids.titles.princessBride });
    });

    it('deletes the winning title, and the live board goes back to undecided', async () => {
      const res = await request(app).delete(`/api/titles/${ids.titles.princessBride}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.removed.optionBoards, 1);
      assert.deepEqual(titlesOnBoard(), [ids.titles.spiritedAway]);
      assert.equal(board().decided_title_id, null);
      assert.equal(board().status, 'building');
    });

    it('merging the winner into another title carries the board across', async () => {
      const res = await request(app).post(
        `/api/titles/${ids.titles.princessBride}/merge-into/${ids.titles.asterix}`
      );
      assert.equal(res.status, 200);
      assert.deepEqual(titlesOnBoard(), [ids.titles.asterix, ids.titles.spiritedAway]);
      assert.equal(board().decided_title_id, ids.titles.asterix);
    });

    it('merging two titles on the same board leaves one, and keeps its votes', async () => {
      const dropped = db
        .prepare('SELECT id FROM option_candidates WHERE title_id = ?')
        .get(ids.titles.princessBride).id;
      db.prepare(
        "INSERT INTO option_votes (board_id, candidate_id, person, kind) VALUES (?, ?, 'Davin', 'approve')"
      ).run(boardId, dropped);
      const res = await request(app).post(
        `/api/titles/${ids.titles.princessBride}/merge-into/${ids.titles.spiritedAway}`
      );
      assert.equal(res.status, 200);
      assert.deepEqual(titlesOnBoard(), [ids.titles.spiritedAway]);
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM option_votes').get().c, 1);
    });

    it('deletes a viewing the board is linked to; the board stays watched', async () => {
      const viewing = await request(app)
        .post('/api/viewings')
        .send({ title_id: ids.titles.princessBride, date: '2026-12-24' });
      await request(app)
        .patch(`/api/options/${boardId}`)
        .send({ status: 'watched', watched_viewing_id: viewing.body.id });

      const res = await request(app).delete(`/api/viewings/${viewing.body.id}`);
      assert.equal(res.status, 200);
      assert.equal(board().watched_viewing_id, null);
      assert.equal(board().status, 'watched');
    });

    it('deletes a title whose own viewing is linked to the board', async () => {
      const viewing = await request(app)
        .post('/api/viewings')
        .send({ title_id: ids.titles.princessBride, date: '2026-12-24' });
      await request(app)
        .patch(`/api/options/${boardId}`)
        .send({ status: 'watched', watched_viewing_id: viewing.body.id });
      const res = await request(app).delete(`/api/titles/${ids.titles.princessBride}`);
      assert.equal(res.status, 200);
    });
  });

  describe('PATCH and history', () => {
    it('links a logged viewing and marks the board watched', async () => {
      const start = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon'] });
      const boardId = start.body.board.id;
      // A real viewing must exist — watched_viewing_id has a FK to viewings(id).
      const viewing = db
        .prepare("INSERT INTO viewings (title_id, date) VALUES (?, '2026-12-24')")
        .run(ids.titles.princessBride);
      const viewingId = viewing.lastInsertRowid;
      const res = await request(app)
        .patch(`/api/options/${boardId}`)
        .send({ status: 'watched', watched_viewing_id: viewingId });
      assert.equal(res.status, 200);
      assert.equal(res.body.board.status, 'watched');
      assert.equal(res.body.board.watched_viewing_id, viewingId);
    });

    it('rejects an invalid status', async () => {
      const start = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon'] });
      const res = await request(app)
        .patch(`/api/options/${start.body.board.id}`)
        .send({ status: 'nonsense' });
      assert.equal(res.status, 400);
    });

    it('history lists past boards but not the current one', async () => {
      // Board 1: decided then superseded → history.
      const b1 = await request(app)
        .post('/api/options')
        .send({ participants: ['Gordon'] });
      await request(app)
        .post(`/api/options/${b1.body.board.id}/candidates`)
        .send({ title_id: ids.titles.princessBride });
      await request(app)
        .post(`/api/options/${b1.body.board.id}/decide`)
        .send({ title_id: ids.titles.princessBride });
      // Board 2 becomes the current board; board 1 drops into history.
      await request(app)
        .post('/api/options')
        .send({ participants: ['Davin'] });

      const history = await request(app).get('/api/options/history');
      assert.equal(history.status, 200);
      const b1row = history.body.find((b) => b.id === b1.body.board.id);
      assert.ok(b1row, 'board 1 should be in history');
      assert.equal(b1row.decided_title, 'The Princess Bride');
      assert.equal(b1row.candidate_count, 1);
      // The current board (board 2) must NOT appear in history.
      assert.ok(!history.body.some((b) => b.participants.includes('Davin')));
    });

    it('an old decided-but-never-logged board does not come back as current', async () => {
      const b1 = (await request(app).post('/api/options').send({})).body.board.id;
      await request(app)
        .post(`/api/options/${b1}/candidates`)
        .send({ title_id: ids.titles.princessBride });
      await request(app)
        .post(`/api/options/${b1}/decide`)
        .send({ title_id: ids.titles.princessBride });
      const b2 = (await request(app).post('/api/options').send({})).body.board.id;
      await request(app).patch(`/api/options/${b2}`).send({ status: 'watched' });

      const current = await request(app).get('/api/options/current');
      assert.equal(current.body.board, null);
      const history = await request(app).get('/api/options/history');
      assert.deepEqual(
        history.body.map((b) => b.id),
        [b2, b1],
        'both boards are history, newest first'
      );
    });

    it('rejects a winner that is not on the board, and a viewing that does not exist', async () => {
      const id = (await request(app).post('/api/options').send({})).body.board.id;
      const winner = await request(app)
        .patch(`/api/options/${id}`)
        .send({ decided_title_id: ids.titles.breakingBad });
      assert.equal(winner.status, 400);
      const viewing = await request(app)
        .patch(`/api/options/${id}`)
        .send({ watched_viewing_id: 99999 });
      assert.equal(viewing.status, 400);
    });

    it('404 for an unknown board', async () => {
      const res = await request(app).get('/api/options/99999');
      assert.equal(res.status, 404);
    });
  });
});
