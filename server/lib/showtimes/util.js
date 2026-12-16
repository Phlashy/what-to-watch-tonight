/**
 * Small text helpers shared by the cinema readers.
 *
 * The readers pick data out of web pages with regular expressions rather than
 * an HTML-parsing library, so nothing extra needs installing on the Pi. The
 * trade-off is that they depend on each site's current markup — which is why
 * every reader has a test against a saved sample page (tests/fixtures/showtimes).
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  eacute: 'é',
  egrave: 'è',
  agrave: 'à',
  ccedil: 'ç',
  uuml: 'ü',
  ouml: 'ö',
};

/** Turn `&amp;`, `&#8217;`, `&#x27;` etc. back into real characters. */
function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m);
}

/** Strip tags, decode entities, collapse whitespace. */
function text(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** "7:05 pm" / "7:05" + "pm" → "19:05". Returns null if it isn't a time. */
function to24h(clock, meridiem) {
  const m = String(clock || '').match(/(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?m?\.?/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] || 0);
  const half = (meridiem || m[3] || '').toLowerCase()[0];
  if (hour > 23 || minute > 59) return null;
  if (half === 'p' && hour < 12) hour += 12;
  if (half === 'a' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** "December" / "Dec" → 12. Returns null if unrecognised. */
function monthNumber(name) {
  const key = String(name || '')
    .trim()
    .toLowerCase()
    .slice(0, 3);
  const i = MONTHS.findIndex((m) => m.startsWith(key));
  return key.length === 3 && i >= 0 ? i + 1 : null;
}

function isoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Some sites print dates without a year ("Mon Dec 14"). Pick the year that puts
 * the date nearest to today without being more than ~2 months in the past — so
 * a "Jan 3" seen in December means next January.
 * @param {string} today - YYYY-MM-DD
 */
function inferYear(month, day, today) {
  const [ty, tm] = today.split('-').map(Number);
  // Months since today, wrapped into the range -2..+9.
  let diff = month - tm;
  if (diff < -2) diff += 12;
  if (diff > 9) diff -= 12;
  const year = ty + Math.floor((tm - 1 + diff) / 12);
  return isoDate(year, month, day);
}

/** Today's date in Vancouver, as YYYY-MM-DD — never the host's own clock/zone. */
function vancouverToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Vancouver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * A film title boiled down for comparing: no accents, punctuation, case, or
 * trailing "(Special Screening + Q&A)"-style notes.
 */
function normalizeTitle(title) {
  return String(title || '')
    .replace(/\([^)]*\)/g, ' ')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

module.exports = {
  decodeEntities,
  text,
  to24h,
  monthNumber,
  isoDate,
  inferYear,
  vancouverToday,
  normalizeTitle,
};
