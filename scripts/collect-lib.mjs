// Pure helpers for scripts/collect.mjs: feed parsing, URL normalisation, text cleanup.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

// HTML or Markdown-ish text to one plain line, cut to `max` characters.
export function plain(html, max = 400) {
  const text = decodeEntities(String(html ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' '))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
};

// Items of an RSS 2.0 or Atom feed: { title, url, date (ISO or ''), body (raw) }.
export function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map((b) => {
    const href = b.match(/<link\b[^>]*\bhref="([^"]+)"/i);
    const url = decodeEntities(href ? href[1] : tag(b, 'link')).trim();
    const rawDate = tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date');
    const ms = Date.parse(decodeEntities(rawDate).trim());
    return {
      title: plain(tag(b, 'title'), 200),
      url,
      date: Number.isNaN(ms) ? '' : new Date(ms).toISOString(),
      body: tag(b, 'description') || tag(b, 'summary') || tag(b, 'content') || tag(b, 'content:encoded'),
    };
  });
}

// One spelling per page, so a link cited in the data files matches the same
// link found by the collector. The fragment is kept: the collector uses it to
// tell a PR being merged (#merged) from the same PR being opened.
export function normUrl(u) {
  let s = String(u).trim().replace(/[)\]>"'.,;]+$/, '');
  try {
    const url = new URL(s);
    url.hostname = url.hostname.toLowerCase().replace(/^(www|mobile)\./, '');
    if (url.hostname === 'twitter.com') url.hostname = 'x.com';
    url.protocol = 'https:';
    for (const p of [...url.searchParams.keys()]) if (/^utm_|^(s|t|ref)$/.test(p)) url.searchParams.delete(p);
    s = url.toString();
  } catch {
    return s;
  }
  return s.replace(/\/(?=$|#|\?)/, '');
}

// Every URL mentioned anywhere in a text (YAML values, Markdown links).
export function urlsIn(text) {
  return new Set((String(text).match(/https?:\/\/[^\s)"'<>\]]+/g) || []).map(normUrl));
}
