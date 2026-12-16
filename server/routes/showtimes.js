const express = require('express');
const router = express.Router();
const { listShowtimes } = require('../lib/showtimes');

/**
 * GET /api/showtimes?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Upcoming cinema screenings (Rio, Cinematheque, VIFF Centre), as stored by the
 * nightly `npm run showtimes` job — this route never contacts the cinemas' sites
 * itself. Defaults to everything from today (Vancouver) onward.
 *
 * Returns { today, sources, films, showtimes }: `showtimes` are ordered by date
 * and time and point at `films` by film_id; `sources` says when each cinema was
 * last read successfully (and the error, if last night's read failed).
 */
router.get('/', (req, res) => {
  res.json(listShowtimes(req.app.locals.db, { from: req.query.from, to: req.query.to }));
});

module.exports = router;
