// Helpers shared by the refresh script and the build: weeks and mbox dates.

const DAY = 86400000;

// Monday (UTC) of the week a timestamp falls in, as YYYY-MM-DD.
export function weekOf(input) {
  const t = typeof input === 'number' ? input : Date.parse(input);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return new Date(midnight - sinceMonday * DAY).toISOString().slice(0, 10);
}

// Every Monday from `start` (a Monday) up to and including the week of `end`.
export function weeksBetween(start, end) {
  const out = [];
  const last = Date.parse(weekOf(end));
  for (let t = Date.parse(start); t <= last; t += 7 * DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

// Parse an RFC 2822 Date header value. Drops "(UTC)"-style comments and
// tolerates the odd forms old mail clients wrote. Returns ms or NaN.
export function parseMailDate(value) {
  const v = String(value).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  let t = Date.parse(v);
  if (!Number.isNaN(t)) return t;
  // "Thu, 5 Dec 2026 18:40:00 UT" or a missing weekday comma
  t = Date.parse(v.replace(/^[A-Za-z]{3},?\s*/, '').replace(/\bUT\b/, 'UTC'));
  return t;
}

// The Date header of each message in an mbox (mboxrd, as public-inbox writes it).
// Header lines can be folded onto the next line; only the header block of each
// message is read, so a "Date:" line in a body never counts.
export function mboxDates(text) {
  const dates = [];
  let started = false;
  let inHeaders = false;
  let current = null;
  let found = null;
  const finish = () => { if (started) dates.push(found); };
  for (const line of text.split('\n')) {
    if (line.startsWith('From ')) {
      finish();
      started = true;
      current = null;
      found = null;
      inHeaders = true;
      continue;
    }
    if (!inHeaders) continue;
    if (line === '' || line === '\r') { inHeaders = false; continue; }
    if (/^[ \t]/.test(line) && current === 'date' && found !== null) { found += ' ' + line.trim(); continue; }
    const m = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    current = m[1].toLowerCase();
    if (current === 'date' && found === null) found = m[2];
  }
  finish();
  return dates;
}
