/**
 * The Cinematheque (thecinematheque.ca).
 *
 * No feed, but the calendar page is one tidy list: a <li> per day, and inside it
 * a <li class="programScreening"> per screening with the time, title, film link
 * and (once on sale) a ticket link. One page covers roughly three months.
 *
 * The calendar doesn't carry director/runtime — only titles — so those stay
 * blank for this cinema unless the TMDB match fills them in.
 */
const { text, to24h, monthNumber, isoDate, decodeEntities } = require('./util');

const CALENDAR_URL = 'https://thecinematheque.ca/films/calendar';

function parse(html) {
  const start = html.indexOf('id="eventCalendar"');
  if (start < 0) throw new Error('Cinematheque calendar list not found (page layout changed?)');

  const films = new Map();
  // Split into day blocks: each begins with <li data-dom="13" data-dow="sunday" …>
  const days = html
    .slice(start)
    .split(/<li\s+data-dom="/)
    .slice(1);
  for (const day of days) {
    const dom = Number((day.match(/class="dom">\s*(\d{1,2})/) || [])[1]);
    const month = monthNumber((day.match(/class="mon">\s*([A-Za-z]+)/) || [])[1]);
    const year = Number((day.match(/class="year">\s*(\d{4})/) || [])[1]);
    if (!dom || !month || !year) continue;
    const date = isoDate(year, month, dom);

    for (const block of day.split(/<li class="programScreening[^"]*">/).slice(1)) {
      const time = block.match(/class="time\s*([ap]m)?[^"]*">\s*([\d:]+)/i);
      const title = block.match(/<a href="([^"]+)"[^>]*class="programTitle"[^>]*>([\s\S]*?)<\/a>/);
      if (!time || !title) continue;
      const hhmm = to24h(time[2], time[1]);
      if (!hhmm) continue;
      const url = decodeEntities(title[1]);
      const ticket = block.match(/<a href="([^"]+)"[^>]*class="cta"/);

      if (!films.has(url)) {
        films.set(url, {
          source_key: url.replace(/^https?:\/\/[^/]+/, ''),
          title: text(title[2]),
          url,
          year: null,
          showtimes: [],
        });
      }
      films.get(url).showtimes.push({
        date,
        time: hhmm,
        venue: null,
        ticket_url: ticket ? decodeEntities(ticket[1]) : url,
        sold_out: /sold\s*out/i.test(text(block)) ? 1 : 0,
      });
    }
  }
  return [...films.values()];
}

async function fetchFilms({ fetchText }) {
  return parse(await fetchText(CALENDAR_URL));
}

module.exports = { id: 'cinematheque', name: 'The Cinematheque', parse, fetchFilms, CALENDAR_URL };
