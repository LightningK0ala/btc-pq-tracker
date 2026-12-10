// The week bucketing and mbox date reading decide which week every count lands
// in; an off-by-one here shifts the whole chart against its event markers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekOf, weeksBetween, parseMailDate, mboxDates } from '../scripts/mentions-lib.mjs';

test('weekOf buckets by the UTC Monday, including across a timezone offset', () => {
  assert.equal(weekOf('2026-12-07T00:00:00Z'), '2026-12-07'); // Monday
  assert.equal(weekOf('2026-12-13T23:59:59Z'), '2026-12-07'); // Sunday night
  // Sunday 22:00 in New York is Monday 03:00 UTC: next week.
  assert.equal(weekOf(parseMailDate('Sun, 13 Dec 2026 22:00:00 -0500')), '2026-12-14');
  // A year boundary mid-week: 2026-01-01 is a Thursday.
  assert.equal(weekOf('2026-01-01T12:00:00Z'), '2025-12-29');
});

test('weeksBetween includes the week of the end date', () => {
  const w = weeksBetween('2026-11-30', '2026-12-10');
  assert.deepEqual(w, ['2026-11-30', '2026-12-07']);
});

test('parseMailDate reads the forms old mail clients wrote', () => {
  const want = Date.UTC(2017, 6, 10, 12, 0, 0);
  assert.equal(parseMailDate('Mon, 10 Jul 2017 12:00:00 +0000 (UTC)'), want);
  assert.equal(parseMailDate('10 Jul 2017 14:00:00 +0200'), want);
  assert.ok(Number.isNaN(parseMailDate('not a date')));
});

test('mboxDates reads one header Date per message, ignoring bodies', () => {
  const mbox = [
    'From mboxrd@z Thu Jan  1 00:00:00 1970',
    'Subject: [bitcoindev] quantum',
    'Date: Mon, 10 Jul 2017',
    ' 12:00:00 +0000',
    '',
    'Date: this line is in the body',
    '>From the archive',
    '',
    'From mboxrd@z Thu Jan  1 00:00:00 1970',
    'Subject: no date header',
    '',
    'body',
    'From mboxrd@z Thu Jan  1 00:00:00 1970',
    'Date: Tue, 1 Dec 2026 08:41:00 +0000',
    '',
    'last',
  ].join('\n');
  const dates = mboxDates(mbox);
  assert.equal(dates.length, 3);
  assert.equal(parseMailDate(dates[0]), Date.UTC(2017, 6, 10, 12, 0, 0));
  assert.equal(dates[1], null);
  assert.equal(parseMailDate(dates[2]), Date.UTC(2026, 11, 1, 8, 41, 0));
});
