import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normUrl, urlsIn, parseFeed } from '../scripts/collect-lib.mjs';

// The collector drops items already cited in the data files; a mismatch in
// spelling would re-offer them every day.
test('a cited link matches the collected link despite spelling differences', () => {
  const cited = urlsIn(`
    sources:
      - url: https://twitter.com/TheBlueMatt/status/2131027485630533720?s=20
    text: "see [the post](https://gnusha.org/pi/bitcoindev/abc@mail.example/)."
    - { label: x, url: "https://www.delvingbitcoin.org/t/design/3338" }`);
  assert.ok(cited.has(normUrl('https://x.com/TheBlueMatt/status/2131027485630533720')));
  assert.ok(cited.has(normUrl('https://gnusha.org/pi/bitcoindev/abc@mail.example')));
  assert.ok(cited.has(normUrl('https://delvingbitcoin.org/t/design/3338')));
  assert.ok(!cited.has(normUrl('https://delvingbitcoin.org/t/design/3338/12')), 'a reply is not its topic');
});

test('parseFeed reads RSS and Atom links and dates', () => {
  const rss = parseFeed('<rss><channel><item><title>A &amp; B</title><link>https://a.example/1</link><pubDate>Thu, 10 Dec 2026 21:22:13 GMT</pubDate><description><![CDATA[<p>Hi</p>]]></description></item></channel></rss>');
  assert.deepEqual([rss[0].title, rss[0].url, rss[0].date], ['A & B', 'https://a.example/1', '2026-12-10T21:22:13.000Z']);
  const atom = parseFeed('<feed><entry><title>T</title><link rel="alternate" href="https://b.example/2"/><updated>2026-12-10T18:52:30Z</updated></entry></feed>');
  assert.deepEqual([atom[0].url, atom[0].date], ['https://b.example/2', '2026-12-10T18:52:30.000Z']);
});
