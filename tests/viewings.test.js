const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createTestDb, seedTestData, createTestApp } = require('./helpers');

// Integration tests — exercise the REAL viewings routes (server/routes/viewings.js):
// create/update/delete plus the GET filtering & sorting.
describe('Viewings API', () => {
  let app, db, ids;

  before(() => {
    db = createTestDb();
    ids = seedTestData(db);
    app = createTestApp(db);
  });

  describe('POST /api/viewings', () => {
    it('creates a viewing with people and per-person ratings', async () => {
      const res = await request(app)
        .post('/api/viewings')
        .send({
          title_id: ids.titles.princessBride,
          date: '2025-03-15',
          notes: 'Great movie!',
          tags: ['family_movie_night'],
          people: [
            { person: 'Gordon', role: 'chooser', rating: 9 },
            { person: 'Davin', role: 'viewer', rating: 7 },
          ],
        });
      assert.equal(res.status, 200);
      assert.equal(res.body.title, 'The Princess Bride');
      const vp = db.prepare('SELECT * FROM viewing_people WHERE viewing_id = ?').all(res.body.id);
      assert.equal(vp.length, 2);
      assert.equal(vp.find((p) => p.person === 'Gordon').rating, 9);
    });

    it('requires title_id (400)', async () => {
      const res = await request(app).post('/api/viewings').send({ date: '2025-01-01' });
      assert.equal(res.status, 400);
    });

    it('allows a null date and defaults date_precision to day', async () => {
      const res = await request(app)
        .post('/api/viewings')
        .send({ title_id: ids.titles.spiritedAway, people: [] });
      assert.equal(res.status, 200);
      const v = db.prepare('SELECT * FROM viewings WHERE id = ?').get(res.body.id);
      assert.equal(v.date, null);
      assert.equal(v.date_precision, 'day');
    });
  });

  describe('GET /api/viewings — filtering & sorting', () => {
    before(async () => {
      await request(app)
        .post('/api/viewings')
        .send({
          title_id: ids.titles.princessBride,
          date: '2025-01-10',
          notes: 'Loved it',
          tags: ['family_movie_night'],
          people: [
            { person: 'Gordon', role: 'chooser', rating: 9 },
            { person: 'Davin', role: 'viewer', rating: 7 },
          ],
        });
      await request(app)
        .post('/api/viewings')
        .send({
          title_id: ids.titles.breakingBad,
          date: '2025-03-01',
          tags: [],
          people: [{ person: 'Gordon', role: 'chooser', rating: 6 }],
        });
    });

    it('keeps the date on an in-progress viewing and sorts it by that date', async () => {
      const started = await request(app).post('/api/viewings').send({
        title_id: ids.titles.spiritedAway,
        date: '2025-02-01',
        date_precision: 'in_progress',
      });
      const res = await request(app).get('/api/viewings');
      const row = res.body.viewings.find((v) => v.id === started.body.id);
      assert.equal(row.date, '2025-02-01');
      assert.equal(row.date_precision, 'in_progress');
      // Not pinned to the top: it sits between the Mar 1 and Jan 10 viewings.
      const dates = res.body.viewings.filter((v) => v.date).map((v) => v.date);
      assert.deepEqual(dates, [...dates].sort().reverse());
      assert.notEqual(res.body.viewings[0].id, started.body.id);
    });

    it('sorts an old undated in-progress viewing by when it was logged, not last', async () => {
      const legacy = await request(app)
        .post('/api/viewings')
        .send({ title_id: ids.titles.spiritedAway, date: null, date_precision: 'in_progress' });
      const res = await request(app).get('/api/viewings');
      const at = res.body.viewings.findIndex((v) => v.id === legacy.body.id);
      // Logged just now, so it leads the 2025-dated rows; plain "date unknown"
      // viewings still sink to the end.
      assert.equal(at, 0);
      const unknown = res.body.viewings.findIndex(
        (v) => !v.date && v.date_precision !== 'in_progress'
      );
      assert.ok(unknown > res.body.viewings.findIndex((v) => v.date));
    });

    it('can mark a viewing finished again without touching its date', async () => {
      const started = await request(app).post('/api/viewings').send({
        title_id: ids.titles.spiritedAway,
        date: '2025-02-02',
        date_precision: 'in_progress',
      });
      const res = await request(app)
        .put(`/api/viewings/${started.body.id}`)
        .send({ date_precision: 'day' });
      assert.equal(res.body.date_precision, 'day');
      assert.equal(res.body.date, '2025-02-02');
    });

    describe('in progress applies only to the latest viewing of a title', () => {
      // Its own database so the other tests' viewings can't count as "later".
      let app2, ids2;
      const log = (body) =>
        request(app2)
          .post('/api/viewings')
          .send({ title_id: ids2.titles.spiritedAway, ...body });
      const flags = async () => {
        const res = await request(app2).get('/api/viewings');
        return Object.fromEntries(res.body.viewings.map((v) => [v.id, v.continued_later]));
      };

      before(() => {
        const db2 = createTestDb();
        ids2 = seedTestData(db2);
        app2 = createTestApp(db2);
      });

      it('a lone in-progress viewing is not marked as continued', async () => {
        const first = await log({ date: '2025-05-01', date_precision: 'in_progress' });
        assert.equal((await flags())[first.body.id], 0);
      });

      it('a later viewing marks the earlier one as continued, in the log and on the title', async () => {
        const second = await log({ date: '2025-05-03' });
        const res = await request(app2).get('/api/viewings');
        const [latest, earlier] = res.body.viewings;
        assert.equal(latest.id, second.body.id);
        assert.equal(latest.continued_later, 0);
        assert.equal(earlier.date_precision, 'in_progress');
        assert.equal(earlier.continued_later, 1);

        const title = await request(app2).get(`/api/titles/${ids2.titles.spiritedAway}`);
        assert.deepEqual(
          title.body.viewings.map((v) => v.continued_later),
          [0, 1]
        );
      });

      it('a second viewing on the same day counts as later', async () => {
        const third = await log({ date: '2025-05-03', date_precision: 'in_progress' });
        const f = await flags();
        assert.equal(f[third.body.id], 0);
        assert.equal(Object.values(f).filter((x) => x === 0).length, 1);
      });

      it('a viewing with an unknown date never counts as later', async () => {
        const other = await request(app2).post('/api/viewings').send({
          title_id: ids2.titles.princessBride,
          date: '2025-06-01',
          date_precision: 'in_progress',
        });
        await request(app2)
          .post('/api/viewings')
          .send({ title_id: ids2.titles.princessBride, date: null, date_precision: 'unknown' });
        assert.equal((await flags())[other.body.id], 0);
      });

      it("another title's viewings don't count", async () => {
        const f = await flags();
        // Spirited Away's latest is still the only one of its three not continued.
        assert.equal(Object.values(f).filter((x) => x === 1).length, 2);
      });
    });

    it('filters by person', async () => {
      const res = await request(app).get('/api/viewings?person=Davin');
      assert.ok(res.body.viewings.length >= 1);
      assert.ok(
        res.body.viewings.every((v) => JSON.parse(v.people).some((p) => p.person === 'Davin'))
      );
    });

    it('filters by date range', async () => {
      const res = await request(app).get('/api/viewings?from=2025-02-01&to=2025-04-01');
      assert.ok(res.body.viewings.every((v) => v.date >= '2025-02-01' && v.date <= '2025-04-01'));
    });

    it('filters by tag', async () => {
      const res = await request(app).get('/api/viewings?tags=family_movie_night');
      assert.ok(res.body.viewings.length >= 1);
      assert.ok(res.body.viewings.every((v) => v.tags.includes('family_movie_night')));
    });

    it('filters by hasNotes', async () => {
      const res = await request(app).get('/api/viewings?hasNotes=true');
      assert.ok(res.body.viewings.every((v) => v.notes && v.notes.length > 0));
    });

    it('filters by type=movie / type=show', async () => {
      const movies = await request(app).get('/api/viewings?type=movie');
      assert.ok(movies.body.viewings.every((v) => v.type === 'movie'));
      const shows = await request(app).get('/api/viewings?type=show');
      assert.ok(shows.body.viewings.every((v) => v.type === 'show'));
      assert.ok(shows.body.viewings.some((v) => v.title === 'Breaking Bad'));
    });

    it('filters by minRating (uses best per-person rating)', async () => {
      const res = await request(app).get('/api/viewings?minRating=8');
      assert.ok(res.body.viewings.length >= 1);
      assert.ok(res.body.viewings.some((v) => v.title === 'The Princess Bride'));
      assert.ok(!res.body.viewings.some((v) => v.title === 'Breaking Bad')); // best rating 6
    });

    it('supports sort=rating', async () => {
      const res = await request(app).get('/api/viewings?sort=rating');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.viewings));
    });
  });

  describe('PUT /api/viewings/:id', () => {
    it('updates notes, preserves unset fields, and replaces people', async () => {
      const created = await request(app)
        .post('/api/viewings')
        .send({
          title_id: ids.titles.spiritedAway,
          date: '2025-01-01',
          rating: 7,
          notes: 'Original',
          people: [{ person: 'Gordon', role: 'chooser' }],
        });
      const id = created.body.id;
      const res = await request(app)
        .put(`/api/viewings/${id}`)
        .send({
          notes: 'Updated',
          people: [
            { person: 'Nupur', role: 'chooser' },
            { person: 'Gordon', role: 'viewer' },
          ],
        });
      assert.equal(res.status, 200);
      const v = db.prepare('SELECT * FROM viewings WHERE id = ?').get(id);
      assert.equal(v.notes, 'Updated');
      assert.equal(v.date, '2025-01-01'); // preserved
      assert.equal(v.rating, 7); // preserved
      const people = db.prepare('SELECT * FROM viewing_people WHERE viewing_id = ?').all(id);
      assert.equal(people.length, 2);
      assert.ok(people.some((p) => p.person === 'Nupur' && p.role === 'chooser'));
    });
  });

  describe('DELETE /api/viewings/:id', () => {
    it('deletes a viewing and its people', async () => {
      const created = await request(app)
        .post('/api/viewings')
        .send({
          title_id: ids.titles.breakingBad,
          date: '2025-01-01',
          people: [{ person: 'Gordon', role: 'chooser' }],
        });
      const id = created.body.id;
      const res = await request(app).delete(`/api/viewings/${id}`);
      assert.equal(res.status, 200);
      assert.equal(db.prepare('SELECT * FROM viewings WHERE id = ?').get(id), undefined);
      assert.equal(
        db.prepare('SELECT * FROM viewing_people WHERE viewing_id = ?').all(id).length,
        0
      );
    });
  });

  describe('robustness', () => {
    it('404s when updating or deleting a viewing that does not exist', async () => {
      const put = await request(app).put('/api/viewings/999999').send({ notes: 'nope' });
      assert.equal(put.status, 404);
      const del = await request(app).delete('/api/viewings/999999');
      assert.equal(del.status, 404);
    });

    it('clamps an oversized limit to 200', async () => {
      const res = await request(app).get('/api/viewings?limit=99999');
      assert.equal(res.status, 200);
      assert.equal(res.body.limit, 200);
    });

    it('tag filtering matches whole tags, not substrings', async () => {
      await request(app)
        .post('/api/viewings')
        .send({ title_id: ids.titles.princessBride, date: '2025-07-01', tags: ['comedy'] });
      await request(app)
        .post('/api/viewings')
        .send({ title_id: ids.titles.spiritedAway, date: '2025-07-02', tags: ['dark_comedy'] });

      const res = await request(app).get('/api/viewings?tags=comedy');
      const tagSets = res.body.viewings.map((v) => v.tags);
      assert.ok(tagSets.some((t) => t.includes('"comedy"')));
      // "comedy" must NOT match the viewing tagged dark_comedy
      assert.ok(!tagSets.some((t) => t.includes('dark_comedy')));
      assert.equal(res.body.total, 1);
    });
  });

  describe('atomicity', () => {
    it('rolls back the whole viewing if a people insert fails mid-way', async () => {
      // person is NOT NULL, so the second insert throws after the viewing row
      // and the first person have already been written — the transaction must
      // undo both, leaving no half-logged viewing.
      const countBefore = db.prepare('SELECT COUNT(*) c FROM viewings').get().c;
      const peopleBefore = db.prepare('SELECT COUNT(*) c FROM viewing_people').get().c;

      const res = await request(app)
        .post('/api/viewings')
        .send({
          title_id: ids.titles.spiritedAway,
          date: '2025-06-01',
          people: [{ person: 'Gordon', rating: 8 }, { person: null }],
        });

      assert.equal(res.status, 500);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM viewings').get().c, countBefore);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM viewing_people').get().c, peopleBefore);
    });

    it('keeps existing people if a PUT people replacement fails mid-way', async () => {
      const created = await request(app)
        .post('/api/viewings')
        .send({
          title_id: ids.titles.breakingBad,
          date: '2025-06-02',
          people: [
            { person: 'Gordon', rating: 7 },
            { person: 'Nupur', rating: 8 },
          ],
        });
      const id = created.body.id;

      // The replacement deletes the old people first, then the bad row throws —
      // without the transaction this would wipe Gordon and Nupur.
      const res = await request(app)
        .put(`/api/viewings/${id}`)
        .send({ people: [{ person: null }] });

      assert.equal(res.status, 500);
      const people = db
        .prepare('SELECT person FROM viewing_people WHERE viewing_id = ? ORDER BY person')
        .all(id);
      assert.deepEqual(
        people.map((p) => p.person),
        ['Gordon', 'Nupur']
      );
    });
  });
});
