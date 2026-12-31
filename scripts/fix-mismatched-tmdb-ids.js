#!/usr/bin/env node
/**
 * One-off repair: titles pointing at the wrong TMDB entry.
 *
 * The 25 Feb 2026 seed import matched every title by name. Where the name was
 * slightly wrong ("Dune II", "Ladybird", "Infinity Wars", "Mamma Mia") the search
 * couldn't find the real film and latched onto an obscure entry with the same
 * name. Those entries have no IMDb id on TMDB, so the nightly ratings job could
 * never rate them — it just failed on them every night for ten months. A few
 * others had the right id under the wrong media type, which 404s.
 *
 * Each correction below was verified against the TMDB API on 30 Dec 2026, and the
 * three genuinely ambiguous ones were confirmed by Gordon:
 *   - "Ladybird" is Greta Gerwig's Lady Bird (2017) — the viewing note mentions
 *     Sacramento and Timothée Chalamet.
 *   - "Victoria" is Schipper's one-take 2015 film, not the ITV series — it was
 *     sitting on movie lists, and matched to a 2022 Polish drama by mistake.
 *   - "Can I Get a Witness" is Ann Marie Fleming's 2024 film, watched 27 Sep 2024
 *     — VIFF's opening weekend.
 *
 * Safe to re-run: every row is checked against the state this script expects, and
 * anything already corrected (or unexpectedly different) is skipped, not forced.
 *
 * Run: node scripts/fix-mismatched-tmdb-ids.js [--dry-run]
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env'), override: true });

const Database = require('better-sqlite3');
const path = require('path');
const os = require('os');
const { mergeGroup } = require('../server/lib/merge-titles');

const DRY_RUN = process.argv.includes('--dry-run');
const TMDB_API_KEY = process.env.TMDB_API_KEY;
const TMDB_BASE = 'https://api.themoviedb.org/3';
const DB_PATH = (process.env.DB_PATH || path.join(os.homedir(), 'movie-night-data', 'movies.db'))
  .replace(/^~/, os.homedir());

if (!TMDB_API_KEY) {
  console.error('TMDB_API_KEY not set in .env');
  process.exit(1);
}

/**
 * `was` is what the row should currently look like — the guard that stops this
 * script touching a database that has moved on. `to` is the verified correction.
 */
const CORRECTIONS = [
  { id: 84, was: { title: 'Ladybird', tmdb_id: 1511237 }, to: { title: 'Lady Bird', type: 'movie', tmdb_id: 391713 }, why: 'obscure 2022 "Ladybird" → Greta Gerwig, 2017' },
  { id: 195, was: { title: 'Can I Get a Witness', tmdb_id: 362496 }, to: { title: 'Can I Get a Witness?', type: 'movie', tmdb_id: 1042687 }, why: 'untraceable 2002 entry → Ann Marie Fleming, 2024' },
  { id: 257, was: { title: 'Dune II', tmdb_id: 1492509 }, to: { title: 'Dune: Part Two', type: 'movie', tmdb_id: 693134 }, why: 'a French bullfighting documentary → the actual film' },
  { id: 281, was: { title: 'Mamma Mia', tmdb_id: 1402539 }, to: { title: 'Mamma Mia!', type: 'movie', tmdb_id: 11631 }, why: 'obscure 2010 entry → the 2008 musical' },
  { id: 335, was: { title: 'Land Before Time 2', tmdb_id: 596770 }, to: { title: 'The Land Before Time II: The Great Valley Adventure', type: 'movie', tmdb_id: 15997 }, why: '2006 compilation → the 1994 sequel' },
  { id: 446, was: { title: 'The Good Mothers', tmdb_id: 718750 }, to: { title: 'The Good Mothers', type: 'show', tmdb_id: 119064 }, why: 'it is a 2023 series, not a film' },
  { id: 452, was: { title: 'Kin', tmdb_id: 112693 }, to: { title: 'Kin', type: 'show', tmdb_id: 112693 }, why: 'right id, wrong media type — the 2021 series' },
  { id: 508, was: { title: 'Nickel Boys', tmdb_id: 1028196 }, to: { title: 'Nickel Boys', type: 'movie', tmdb_id: 1028196 }, why: 'right id, wrong media type — it is a film' },
  { id: 510, was: { title: 'A Real Pain', tmdb_id: 1013850 }, to: { title: 'A Real Pain', type: 'movie', tmdb_id: 1013850 }, why: 'right id, wrong media type — it is a film' },
  { id: 519, was: { title: 'Victoria', tmdb_id: 1000270 }, to: { title: 'Victoria', type: 'movie', tmdb_id: 320007 }, why: '2022 Polish drama → Schipper, 2015' },
];

/** "Infinity Wars" (#358) duplicates the correctly matched "Infinity War" (#185). */
const MERGE = { duplicateId: 358, canonicalId: 185 };

const db = new Database(DB_PATH);

async function tmdbFetch(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  return res.json();
}

/** Re-fetch the metadata, because the row still carries the wrong film's blurb. */
async function refreshMetadata(row, correction) {
  const endpoint = correction.to.type === 'show' ? 'tv' : 'movie';
  const d = await tmdbFetch(
    `${TMDB_BASE}/${endpoint}/${correction.to.tmdb_id}?api_key=${TMDB_API_KEY}&append_to_response=credits`
  );
  const yearStr = (d.release_date || d.first_air_date || '').split('-')[0];
  return {
    year: yearStr ? parseInt(yearStr) : null,
    director: d.credits?.crew?.find((c) => c.job === 'Director')?.name || null,
    cast: JSON.stringify(d.credits?.cast?.slice(0, 5).map((c) => c.name) || []),
    genre: JSON.stringify(d.genres?.map((g) => g.name) || []),
    runtime_minutes: d.runtime || d.episode_run_time?.[0] || null,
    poster_url: d.poster_path ? `https://image.tmdb.org/t/p/w500${d.poster_path}` : null,
    synopsis: d.overview || null,
  };
}

// Clearing the ratings columns puts the row back in the nightly job's scope, so
// it picks up real scores on its next run instead of needing a manual refresh.
const applyFix = db.prepare(`
  UPDATE titles SET
    title = ?, type = ?, tmdb_id = ?, year = ?, director = ?, cast = ?, genre = ?,
    runtime_minutes = ?, poster_url = ?, synopsis = ?,
    imdb_id = NULL, rt_score = NULL, imdb_rating = NULL, metacritic_score = NULL,
    content_rating = NULL, ratings_updated_at = NULL,
    ratings_attempts = 0, ratings_attempted_at = NULL,
    updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);

async function main() {
  console.log(`\n${DRY_RUN ? 'DRY RUN — ' : ''}Repairing mismatched TMDB ids in ${DB_PATH}\n`);
  let fixed = 0,
    skipped = 0;

  for (const c of CORRECTIONS) {
    const row = db.prepare('SELECT * FROM titles WHERE id = ?').get(c.id);
    if (!row) {
      console.log(`  – #${c.id} not found — skipped`);
      skipped++;
      continue;
    }
    if (row.title !== c.was.title || row.tmdb_id !== c.was.tmdb_id) {
      console.log(
        `  – #${c.id} "${row.title}" (tmdb ${row.tmdb_id}) is not what this fix expects — skipped`
      );
      skipped++;
      continue;
    }
    // The unique index on tmdb_id would reject this anyway; a clear message beats a constraint error.
    const clash = db
      .prepare('SELECT id, title FROM titles WHERE tmdb_id = ? AND id != ?')
      .get(c.to.tmdb_id, c.id);
    if (clash) {
      console.log(`  – #${c.id} "${row.title}" → tmdb ${c.to.tmdb_id} already on #${clash.id} "${clash.title}" — skipped`);
      skipped++;
      continue;
    }

    const meta = await refreshMetadata(row, c);
    if (!DRY_RUN) {
      applyFix.run(
        c.to.title, c.to.type, c.to.tmdb_id, meta.year, meta.director, meta.cast, meta.genre,
        meta.runtime_minutes, meta.poster_url, meta.synopsis, c.id
      );
    }
    console.log(`  ✓ #${c.id} "${c.was.title}" → "${c.to.title}" (${meta.year}) — ${c.why}`);
    fixed++;
  }

  const dup = db.prepare('SELECT * FROM titles WHERE id = ?').get(MERGE.duplicateId);
  const canon = db.prepare('SELECT * FROM titles WHERE id = ?').get(MERGE.canonicalId);
  if (dup && canon) {
    console.log(`\n  ✓ merging #${dup.id} "${dup.title}" into #${canon.id} "${canon.title}" (viewings are kept)`);
    if (!DRY_RUN) {
      db.transaction(() => mergeGroup(db, [MERGE.canonicalId, MERGE.duplicateId], MERGE.canonicalId))();
    }
  } else {
    console.log(`\n  – merge skipped: #${MERGE.duplicateId} or #${MERGE.canonicalId} is gone (already merged?)`);
  }

  console.log(`\n─────────────────────────────`);
  console.log(`${DRY_RUN ? 'Would fix' : 'Fixed'}: ${fixed}, skipped: ${skipped}`);
  console.log(`Next: npm run enrich:ratings   (the repaired rows are back in scope)\n`);
  db.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
