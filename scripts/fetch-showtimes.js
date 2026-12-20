#!/usr/bin/env node
/**
 * Fetch cinema showtimes (Rio Theatre, The Cinematheque, VIFF Centre) into the
 * database, for the "In Theatres" page.
 *
 *   npm run showtimes                      every cinema this install can read
 *   npm run showtimes -- --skip=cineplex   the everyday cinemas only (daily cron)
 *   npm run showtimes -- --only=cineplex   just the Cineplex cinemas (twice a week)
 *
 * `--only` / `--skip` match the start of a cinema's id (rio, cinematheque, viff,
 * cineplex-fifth, cineplex-scotiabank, cineplex-ivillage). Cineplex is only read
 * at all when CINEPLEX_API_KEY is set in .env.
 *
 * Meant to run from cron. Each cinema is independent: if one can't
 * be read, it keeps yesterday's listings and the others still update. Exits
 * with code 1 if any cinema failed, so cron/health checks can notice; if
 * NTFY_TOPIC is set, a push notification says which one.
 *
 * Uses the same database as the server (DB_PATH in .env, or
 * ~/movie-night-data/movies.db).
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env'), override: true });

const db = require('../server/db');
const { refreshAll, matchTmdb, allSources } = require('../server/lib/showtimes');

const flag = (name) => {
  const arg = process.argv.find((a) => a.startsWith(`--${name}=`));
  return arg
    ? arg
        .slice(name.length + 3)
        .split(',')
        .filter(Boolean)
    : null;
};
const only = flag('only');
const skip = flag('skip');
const sources = allSources().filter(
  (s) =>
    (!only || only.some((p) => s.id.startsWith(p))) &&
    !(skip && skip.some((p) => s.id.startsWith(p)))
);

(async () => {
  if (!sources.length) {
    console.log('No cinemas to read (is CINEPLEX_API_KEY set in .env?)');
    db.close();
    return;
  }
  const results = await refreshAll(db, { sources });
  for (const r of results) {
    console.log(
      r.ok
        ? `✓ ${r.name}: ${r.count} screenings`
        : `✗ ${r.name}: ${r.error} (kept previous listings)`
    );
  }

  const key = process.env.TMDB_API_KEY;
  if (key && key !== 'your_tmdb_api_key_here') {
    const { checked, matched } = await matchTmdb(db, { apiKey: key });
    if (checked) console.log(`  TMDB: matched ${matched} of ${checked} new films`);
  } else {
    console.log('  TMDB_API_KEY not set — skipping poster/library matching');
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    try {
      await require('../server/lib/notify').notify({
        title: 'Movie Night - showtimes',
        message: `Couldn't read: ${failed.map((f) => `${f.name} (${f.error})`).join('; ')}`,
        tags: 'clapper',
      });
    } catch {
      /* a failed alert shouldn't mask the real error */
    }
    process.exitCode = 1;
  }
  db.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
