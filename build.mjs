// Static site generator for the Bitcoin & Post-Quantum tracker.
//
//   node build.mjs          validate data, build into dist/ (swapped in atomically)
//   node build.mjs --check  validate data and build into a scratch dir, then discard it
//
// Data lives in data/*.yaml and content/*.md. See README.md.
// BTC_PQ_STATE_DIR (default state/) is where the refreshed counts are read from,
// BTC_PQ_DIST_DIR (default dist/) where the site goes; its .tmp and .old
// siblings must be on the same filesystem. Both let the checkout be read-only.
import { readFileSync, writeFileSync, mkdirSync, rmSync, renameSync, existsSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { marked } from 'marked';
import { weekOf, weeksBetween } from './scripts/mentions-lib.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const CHECK_ONLY = process.argv.includes('--check');
const STATE_DIR = resolve(process.env.BTC_PQ_STATE_DIR || join(ROOT, 'state'));
const DIST = resolve(process.env.BTC_PQ_DIST_DIR || join(ROOT, 'dist'));
const OUT = DIST + '.tmp';
// The commit the pages were built from, in <meta name="build">, so a deploy can
// check that the live site is this build. "-dirty" marks uncommitted changes to
// tracked files. BTC_PQ_BUILD_SHA overrides it (for a build outside a git checkout).
const BUILD = process.env.BTC_PQ_BUILD_SHA || (() => {
  try {
    const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return git('rev-parse', 'HEAD') + (git('status', '--porcelain', '--untracked-files=no') ? '-dirty' : '');
  } catch {
    return 'unknown';
  }
})();

// ---------- vocabularies ----------
const TRACKS = {
  'bitcoin-dev': 'Bitcoin dev',
  government: 'Government',
  'ai-labs': 'AI labs',
  quantum: 'Quantum',
  industry: 'Industry & market',
};
const CONFIRMATIONS = {
  primary: { label: 'Primary', help: 'Primary source read' },
  optech: { label: 'Optech', help: 'Via a Bitcoin Optech newsletter linking the primary' },
  secondary: { label: 'Secondary', help: 'News coverage only' },
  unconfirmed: { label: 'Unconfirmed', help: 'Not verified; treat as a lead' },
};
const ERAS = {
  early: 'Early awareness (2010–2023)',
  'proposals-2024': 'First concrete proposals (2024)',
  'freeze-debate-2025': 'The freeze debate and the research build-up (2025)',
  'drafts-2026': 'Drafts merged; the output-type debate (Jan–Nov 2026)',
  'december-2026': 'The December 2026 shock',
  'year-2027': '2027',
};
const LAYERS = {
  'full-upgrade': 'Full upgrade',
  'signature-scheme': 'Signature scheme',
  script: 'Script integration',
  trigger: 'Consensus trigger',
  'output-type': 'Output type',
  'legacy-coins': 'Legacy coins',
  'wallet-standard': 'Wallet standard',
  alternative: 'Alternative design',
};
const STAGES = {
  idea: 'Idea',
  design: 'Design',
  'draft-external': 'Draft (external)',
  'bip-pr': 'BIP PR open',
  'draft-merged': 'Merged BIP draft',
  implemented: 'Implemented',
  activated: 'Activated',
  dormant: 'Dormant',
  closed: 'Closed',
};
const NAV = [
  ['/', 'State of play'],
  ['/proposals/', 'Proposals'],
  ['/timeline/', 'Timeline'],
  ['/mentions/', 'Mentions'],
  ['/what-we-know/', 'What we know'],
  ['/exposure/', 'Exposure'],
  ['/sources/', 'Sources & method'],
];

// ---------- helpers ----------
const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const md = (s) => marked.parse(String(s ?? ''));
const mdi = (s) => marked.parseInline(String(s ?? ''));
const plain = (s) => String(s ?? '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`]/g, '');
const DATE_RE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const isUrl = (u) => typeof u === 'string' && /^https?:\/\/[^\s]+$/.test(u);
const load = (f) => YAML.parse(readFileSync(join(ROOT, f), 'utf8'));
const hash = (s, n = 8) => createHash('sha1').update(s).digest('hex').slice(0, n);
const sortKey = (d) => String(d).padEnd(10, '0');

function checkLinks(where, links) {
  if (!Array.isArray(links)) return fail(where, 'links/sources must be a list');
  links.forEach((l, i) => {
    if (!l || !l.label) fail(`${where} link ${i}`, 'missing label');
    if (!isUrl(l?.url)) fail(`${where} link ${i}`, `bad url ${JSON.stringify(l?.url)}`);
  });
}

// ---------- load + validate ----------
// local/site.yaml (gitignored) and the BASE_URL environment variable override data/site.yaml.
const site = { ...load('data/site.yaml'), ...(existsSync(join(ROOT, 'local/site.yaml')) ? load('local/site.yaml') : {}) };
if (process.env.BASE_URL) site.base_url = process.env.BASE_URL;
const timeline = load('data/timeline.yaml').entries;
const props = load('data/proposals.yaml');
const claims = load('data/claims.yaml');
const exposure = load('data/exposure.yaml');
const sourcesMd = readFileSync(join(ROOT, 'content/sources.md'), 'utf8');
const mentions = load('data/mentions.yaml');
// Live counts from the daily refresh if present, else the committed snapshot.
const countsFile = [join(STATE_DIR, 'mentions-counts.json'), join(ROOT, 'data/mentions-counts.json')].find((f) => existsSync(f));
const counts = countsFile ? JSON.parse(readFileSync(countsFile, 'utf8')) : null;

if (!isUrl(site.base_url) || !site.base_url.endsWith('/')) fail('site.yaml', 'base_url must be an http(s) URL ending in /');
if (!DATE_RE.test(String(site.last_updated))) fail('site.yaml', 'last_updated must be YYYY-MM-DD');
if (!isUrl(site.donate?.url) || !site.donate.label || !site.donate.short_label || !site.donate.footer) fail('site.yaml', 'donate needs url, label, short_label and footer');
for (const d of site.next_dates || []) if (!DATE_RE.test(String(d.date))) fail('site.yaml next_dates', `bad date ${d.date}`);

const seenIds = new Set();
timeline.forEach((e, i) => {
  const w = `timeline.yaml entry ${i} (${e.date})`;
  e.date = String(e.date);
  if (!DATE_RE.test(e.date)) fail(w, `bad date ${e.date}`);
  if (!(e.track in TRACKS)) fail(w, `unknown track ${e.track}`);
  if (!(e.confirmation in CONFIRMATIONS)) fail(w, `unknown confirmation ${e.confirmation}`);
  if (!(e.era in ERAS)) fail(w, `unknown era ${e.era}`);
  if (!e.text) fail(w, 'missing text');
  checkLinks(w, e.sources ?? []);
  if (!(e.sources?.length) && !e.source_note) fail(w, 'needs sources or source_note');
  e.id = 'e-' + hash(e.date + '|' + e.text);
  if (seenIds.has(e.id)) fail(w, 'duplicate entry');
  seenIds.add(e.id);
});

const propIds = new Set();
props.proposals.forEach((p, i) => {
  const w = `proposals.yaml ${p.id ?? i}`;
  if (!/^[a-z0-9-]+$/.test(p.id ?? '')) fail(w, 'id must be lower-case letters, digits, dashes');
  if (propIds.has(p.id)) fail(w, 'duplicate id');
  propIds.add(p.id);
  if (!(p.layer in LAYERS)) fail(w, `unknown layer ${p.layer}`);
  if (!(p.stage in STAGES)) fail(w, `unknown stage ${p.stage}`);
  p.last_change = String(p.last_change);
  if (!DATE_RE.test(p.last_change)) fail(w, `bad last_change ${p.last_change}`);
  for (const f of ['name', 'status', 'authors', 'summary', 'objection', 'what']) if (!p[f]) fail(w, `missing ${f}`);
  checkLinks(w, p.links ?? []);
});
for (const s of claims.statements) {
  s.date = String(s.date);
  if (!isUrl(s.url)) fail(`claims.yaml statement ${s.who}`, 'bad url');
}
for (const r of claims.rumours) if (r.url && !isUrl(r.url)) fail(`claims.yaml rumour ${r.claim}`, 'bad url');
for (const x of exposure.estimates) if (x.url && !isUrl(x.url)) fail(`exposure.yaml ${x.source}`, 'bad url');

mentions.start = String(mentions.start);
if (!/^\d{4}-\d{2}-\d{2}$/.test(mentions.start) || weekOf(mentions.start) !== mentions.start) fail('mentions.yaml', 'start must be a Monday, YYYY-MM-DD');
if (!counts) fail('mentions', 'no counts: run `npm run refresh` or restore data/mentions-counts.json');
for (const l of mentions.lines) {
  for (const s of l.sources) {
    if (!mentions.sources[s]) fail(`mentions.yaml line ${l.id}`, `unknown source ${s}`);
    else if (counts && !counts.sources[s]) fail(countsFile, `no counts for source ${s}: run \`npm run refresh -- ${s}\``);
  }
}
for (const [id, s] of Object.entries(mentions.sources)) if (!isUrl(s.url) || !s.how) fail(`mentions.yaml source ${id}`, 'needs url and how');
const chartNotes = timeline
  .filter((e) => e.chart)
  .sort((a, b) => a.date.localeCompare(b.date));
chartNotes.forEach((e, i) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) fail(`timeline.yaml ${e.date}`, 'a chart label needs a full date');
  if (typeof e.chart !== 'string' || e.chart.length > 48) fail(`timeline.yaml ${e.date}`, 'chart label must be text of at most 48 characters');
  e.chartN = i + 1;
});

if (errors.length) {
  console.error('Data errors:\n  ' + errors.join('\n  '));
  process.exit(1);
}

// ---------- assets ----------
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'assets'), { recursive: true });
const assetVer = {};
for (const f of readdirSync(join(ROOT, 'assets'))) {
  copyFileSync(join(ROOT, 'assets', f), join(OUT, 'assets', f));
  assetVer[f] = hash(readFileSync(join(ROOT, 'assets', f)));
}
const asset = (f) => `/assets/${f}?v=${assetVer[f]}`;

// ---------- layout ----------
function page({ path, title, description, body, scripts = [] }) {
  const nav = NAV.map(([href, label]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${esc(label)}</a>`).join('');
  const fullTitle = path === '/' ? site.title : `${title} · ${site.title}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="build" content="${esc(BUILD)}">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description || site.tagline)}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90' fill='%23b45309'%3E%E2%82%BF%3C/text%3E%3C/svg%3E">
<link rel="stylesheet" href="${asset('style.css')}">
<link rel="alternate" type="application/atom+xml" title="${esc(site.title)}: timeline" href="/feed.xml">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site">
  <div class="wrap">
    <a class="brand" href="/">${esc(site.title)}</a>
    <a class="support" href="${esc(site.donate.url)}" aria-label="${esc(site.donate.label)}"><span class="support-long">${esc(site.donate.label)}</span><span class="support-short" aria-hidden="true">${esc(site.donate.short_label)}</span></a>
    <nav aria-label="Main">${nav}</nav>
  </div>
</header>
<main id="main" class="wrap">
${body}
</main>
<footer class="site">
  <div class="wrap">
    <p class="fund">${esc(site.donate.footer)} <a href="${esc(site.donate.url)}">${esc(site.donate.label)} →</a></p>
    <p>Last updated <time datetime="${esc(site.last_updated)}">${esc(site.last_updated)}</time> · <a href="/feed.xml">Atom feed</a> · <a href="/sources/">Sources &amp; method</a></p>
  </div>
</footer>
${scripts.map((s) => `<script src="${asset(s)}" defer></script>`).join('\n')}
</body>
</html>
`;
}

const badgeConf = (c) => `<span class="badge conf-${c}" title="${esc(CONFIRMATIONS[c].help)}">${esc(CONFIRMATIONS[c].label)}</span>`;
const badgeTrack = (t) => `<span class="badge track">${esc(TRACKS[t])}</span>`;
const badgeStage = (s) => `<span class="badge stage-${s}">${esc(STAGES[s])}</span>`;
const linkList = (links) => links.map((l) => `<a href="${esc(l.url)}">${esc(l.label)}</a>`).join(' · ');
const shownDate = (e) => esc(e.when || e.date);

function entryHtml(e) {
  return `<li class="entry${e.key_moment ? ' key' : ''}" id="${e.id}" data-track="${e.track}" data-conf="${e.confirmation}" data-key="${e.key_moment ? 1 : 0}">
  <div class="meta"><a class="permalink" href="/timeline/#${e.id}"><time datetime="${esc(e.date)}">${shownDate(e)}</time></a>${badgeTrack(e.track)} ${badgeConf(e.confirmation)}${e.key_moment ? ' <span class="badge keym">Key moment</span>' : ''}</div>
  <p class="text">${mdi(e.text)}</p>
  ${e.who ? `<p class="who">${esc(e.who)}</p>` : ''}
  <p class="src">${e.sources?.length ? linkList(e.sources) : esc(e.source_note)}${e.confirmation_note ? ` <span class="note">(${esc(e.confirmation_note)})</span>` : ''}</p>
</li>`;
}

const byDateDesc = timeline
  .map((e, i) => ({ e, i }))
  .sort((a, b) => sortKey(b.e.date).localeCompare(sortKey(a.e.date)) || b.i - a.i)
  .map((x) => x.e);

// ---------- pages ----------
const pages = {};

// Home
pages['/'] = page({
  path: '/',
  title: 'State of play',
  body: `
<h1>State of play</h1>
<p class="lede">${esc(site.tagline)}. Updated <time datetime="${esc(site.last_updated)}">${esc(site.last_updated)}</time>.</p>
<section>
  <h2>In five lines</h2>
  <ul class="summary">${site.summary.map((s) => `<li>${mdi(s)}</li>`).join('')}</ul>
</section>
<section>
  <h2>Coming up</h2>
  <ul class="dates">${site.next_dates.map((d) => `<li><time datetime="${esc(d.date)}">${esc(d.date)}</time> <span>${mdi(d.what)}</span></li>`).join('')}</ul>
</section>
<section>
  <h2>Proposals at a glance</h2>
  <ul class="glance">${props.proposals.map((p) => `<li><a href="/proposals/#${p.id}">${esc(p.name)}</a> ${badgeStage(p.stage)}</li>`).join('')}</ul>
  <p><a href="/proposals/">All proposals, with criticisms →</a></p>
</section>
<section>
  <h2>Latest in the timeline</h2>
  <ol class="entries">${byDateDesc.slice(0, 8).map(entryHtml).join('\n')}</ol>
  <p><a href="/timeline/">Full timeline →</a></p>
</section>`,
});

// Proposals
const stageCounts = Object.keys(STAGES)
  .map((s) => [s, props.proposals.filter((p) => p.stage === s).length])
  .filter(([, n]) => n);
pages['/proposals/'] = page({
  path: '/proposals/',
  title: 'Proposals',
  description: 'Every Bitcoin post-quantum proposal on the table, its status and its main criticisms.',
  body: `
<h1>Proposals on the table</h1>
<p class="lede">Status as checked on ${esc(site.last_updated)}. <strong>Nothing post-quantum is merged into Bitcoin Core, and no activation is scheduled.</strong> A "merged BIP draft" has a number in bitcoin/bips; that is not approval.</p>
<p class="counts">${stageCounts.map(([s, n]) => `${badgeStage(s)} ${n}`).join(' ')}</p>
<div class="table-wrap">
<table class="status stack">
  <thead><tr><th>Proposal</th><th>Layer</th><th>Stage</th><th>Last change</th><th>What it is</th><th>Main objection</th></tr></thead>
  <tbody>
  ${props.proposals.map((p) => `<tr>
    <td data-label="Proposal"><a href="#${p.id}">${esc(p.name)}</a></td>
    <td data-label="Layer">${esc(LAYERS[p.layer])}</td>
    <td data-label="Stage">${badgeStage(p.stage)}</td>
    <td data-label="Last change"><time datetime="${esc(p.last_change)}">${esc(p.last_change)}</time></td>
    <td data-label="What it is">${mdi(p.summary)}</td>
    <td data-label="Main objection">${mdi(p.objection)}</td>
  </tr>`).join('')}
  </tbody>
</table>
</div>

${props.proposals.map((p) => `
<section class="proposal" id="${p.id}">
  <h2>${esc(p.name)} ${badgeStage(p.stage)}</h2>
  <dl class="facts">
    <dt>Layer</dt><dd>${esc(LAYERS[p.layer])}</dd>
    <dt>Status</dt><dd>${mdi(p.status)}</dd>
    <dt>Authors</dt><dd>${esc(p.authors)}</dd>
    <dt>Last change</dt><dd><time datetime="${esc(p.last_change)}">${esc(p.last_change)}</time></dd>
  </dl>
  <h3>What it does</h3>
  ${md(p.what)}
  <h3>Criticisms</h3>
  <ul>${(p.criticisms || []).map((c) => `<li>${mdi(c)}</li>`).join('')}</ul>
  ${p.links?.length ? `<p class="src"><strong>Sources:</strong> ${linkList(p.links)}</p>` : ''}
</section>`).join('\n')}

<section id="camps">
  <h2>The legacy-coin question</h2>
  <p>What happens to the roughly 7M BTC whose public keys are already visible? See <a href="/exposure/">Exposure</a> for the numbers.</p>
  <div class="table-wrap">
  <table class="stack">
    <thead><tr><th>Camp</th><th>Proposals</th><th>Argument</th></tr></thead>
    <tbody>${props.camps.map((c) => `<tr><td data-label="Camp"><strong>${esc(c.camp)}</strong></td><td data-label="Proposals">${esc(c.proposals)}</td><td data-label="Argument">${mdi(c.argument)}</td></tr>`).join('')}</tbody>
  </table>
  </div>
</section>

<section id="long-tail">
  <h2>Long tail</h2>
  ${md(props.long_tail)}
</section>`,
});

// Timeline
const eraSections = Object.entries(ERAS)
  .map(([era, title]) => {
    const items = timeline
      .map((e, i) => ({ e, i }))
      .filter((x) => x.e.era === era)
      .sort((a, b) => sortKey(a.e.date).localeCompare(sortKey(b.e.date)) || a.i - b.i)
      .map((x) => x.e);
    if (!items.length) return '';
    return `<section class="era" id="era-${era}">
  <h2>${esc(title)}</h2>
  <ol class="entries">${items.map(entryHtml).join('\n')}</ol>
</section>`;
  })
  .join('\n');
const checkboxes = (name, vocab, labelOf) =>
  Object.entries(vocab).map(([k, v]) => `<label class="chip"><input type="checkbox" name="${name}" value="${k}" checked> ${esc(labelOf(v))}</label>`).join('');
pages['/timeline/'] = page({
  path: '/timeline/',
  title: 'Timeline',
  description: 'Dated timeline of Bitcoin’s path to post-quantum signatures, with a confirmation label on every entry.',
  scripts: ['timeline.js'],
  body: `
<h1>Timeline</h1>
<p class="lede">${timeline.length} dated entries from 2010 to ${esc(byDateDesc[0].date)}. Each one links to its source and says how well it is confirmed (<a href="/sources/#confirmation-labels">key</a>). <a href="#era-december-2026">Jump to December 2026</a>.</p>
<form class="filters" id="filters" hidden>
  <fieldset><legend>Track</legend>${checkboxes('track', TRACKS, (v) => v)}</fieldset>
  <fieldset><legend>Confirmation</legend>${checkboxes('conf', CONFIRMATIONS, (v) => v.label)}</fieldset>
  <fieldset><legend>Show</legend><label class="chip"><input type="checkbox" name="key" value="1"> Key moments only</label> <button type="button" id="reset">Reset</button></fieldset>
  <p class="count" id="count" aria-live="polite"></p>
</form>
${eraSections}
<p class="empty" id="empty" hidden>No entries match these filters.</p>`,
});

// What we know
pages['/what-we-know/'] = page({
  path: '/what-we-know/',
  title: 'What we know',
  description: 'What governments, AI labs and Bitcoin developers actually said about the December 2026 cryptography disclosures, kept apart from rumour.',
  body: `
<h1>What we know</h1>
${md(claims.intro)}
<section>
  <h2>What was actually said</h2>
  ${claims.statements.map((s) => `<figure class="statement">
    <blockquote cite="${esc(s.url)}"><p>${esc(s.quote)}</p></blockquote>
    <figcaption><time datetime="${esc(s.date)}">${esc(s.date)}</time>, ${esc(s.who)} · <a href="${esc(s.url)}">source</a>${s.note ? `<br><span class="note">${mdi(s.note)}</span>` : ''}</figcaption>
  </figure>`).join('\n')}
</section>
<section>
  <h2>What nobody has said</h2>
  <ul>${claims.unknowns.map((u) => `<li>${mdi(u)}</li>`).join('')}</ul>
</section>
<section>
  <h2>Rumours and inferences</h2>
  <ul class="rumours">${claims.rumours.map((r) => `<li>
    <p class="claim">“${esc(r.claim)}”</p>
    <p><strong>Source:</strong> ${mdi(r.source)}${r.url ? ` · <a href="${esc(r.url)}">link</a>` : ''}</p>
    <p><strong>Status:</strong> ${mdi(r.status)}</p>
  </li>`).join('')}</ul>
</section>
<section>
  <h2>Related</h2>
  <ul>${claims.related.map((r) => `<li>${mdi(r)}</li>`).join('')}</ul>
</section>`,
});

// Exposure
pages['/exposure/'] = page({
  path: '/exposure/',
  title: 'Exposure',
  description: 'How much bitcoin is exposed to a key-recovery attack, and why the estimates disagree.',
  body: `
<h1>Exposure</h1>
${md(exposure.intro)}
<section>
  <h2>What counts as exposed</h2>
  <dl class="defs">${exposure.definitions.map((d) => `<dt>${esc(d.term)}</dt><dd>${mdi(d.meaning)}</dd>`).join('')}</dl>
</section>
<section>
  <h2>The estimates side by side</h2>
  <div class="table-wrap">
  <table class="stack">
    <thead><tr><th>Source</th><th>Figure</th><th>What it counts</th><th>As of</th><th>Updates</th><th>Note</th></tr></thead>
    <tbody>${exposure.estimates.map((x) => `<tr>
      <td data-label="Source">${x.url ? `<a href="${esc(x.url)}">${esc(x.source)}</a>` : esc(x.source)}</td>
      <td data-label="Figure"><strong>${esc(x.figure)}</strong></td>
      <td data-label="What it counts">${mdi(x.definition)}</td>
      <td data-label="As of">${esc(x.as_of)}</td>
      <td data-label="Updates">${esc(x.cadence)}</td>
      <td data-label="Note">${mdi(x.note || '')}</td>
    </tr>`).join('')}</tbody>
  </table>
  </div>
</section>
<section>
  <h2>Check an address</h2>
  <ul>${exposure.checkers.map((c) => `<li><a href="${esc(c.url)}">${esc(c.name)}</a>: ${mdi(c.note)}</li>`).join('')}</ul>
</section>`,
});

// Sources & method
pages['/sources/'] = page({
  path: '/sources/',
  title: 'Sources & method',
  description: 'How this tracker works: neutrality, confirmation labels, tracks, corrections and other resources.',
  body: `<h1>Sources &amp; method</h1>\n${marked.parse(sourcesMd.replaceAll('{{donate_url}}', site.donate.url), { gfm: true })
    .replace(/<h2>([^<]+)<\/h2>/g, (_, t) => `<h2 id="${t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}">${t}</h2>`)
    .replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, '</table></div>')}`,
});

// Mentions over time
const fmtNum = (n) => Math.round(n).toLocaleString('en-GB');
const fmtDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const refreshed = counts.refreshed.slice(0, 10);
const chartWeeks = weeksBetween(mentions.start, refreshed);
const chartLines = mentions.lines.map((l) => ({
  id: l.id,
  label: l.label,
  unit: l.unit,
  values: chartWeeks.map((w) => l.sources.reduce((sum, s) => sum + (counts.sources[s].weeks[w] || 0), 0)),
}));
const chartData = {
  start: mentions.start,
  through: refreshed,
  lines: chartLines,
  notes: chartNotes.map((e) => ({ n: e.chartN, date: e.date, label: e.chart, href: `/timeline/#${e.id}` })),
};
const months = [...new Set(chartWeeks.map((w) => w.slice(0, 7)))].reverse();
const monthly = months.map((m) => [m, ...mentions.lines.map((l) => l.sources.reduce(
  (sum, s) => sum + Object.entries(counts.sources[s].weeks).reduce((a, [w, n]) => a + (w.slice(0, 7) === m ? n : 0), 0), 0))]);
const sourceStatus = (id) => {
  const c = counts.sources[id];
  return `Last fetched ${esc(c.fetched?.slice(0, 10) ?? "never")}; ${fmtNum(c.counted ?? 0)} counted since ${esc(mentions.start.slice(0, 4))}${c.note ? ` (${esc(c.note)})` : ''}.${c.error ? ` <strong>Last refresh failed</strong> (${esc(c.error)}); older counts shown.` : ''}`;
};
const lastWeek = chartWeeks.at(-1);
pages['/mentions/'] = page({
  path: '/mentions/',
  title: 'Mentions over time',
  description: 'Weekly attention to Bitcoin’s post-quantum question since 2018: developer discussion, code and BIP work, and public interest.',
  scripts: ['mentions.js'],
  body: `
<h1>Mentions over time</h1>
<p class="lede">${esc(mentions.intro)}</p>
<form class="chart-controls" id="mentions-controls" hidden>
  <fieldset class="seg"><legend>Range</legend>
    <label><input type="radio" name="range" value="all" checked> Since 2018</label><label><input type="radio" name="range" value="2024"> Since 2024</label><label><input type="radio" name="range" value="12m"> Last 12 months</label>
  </fieldset>
  <label class="chip"><input type="checkbox" name="smooth" checked> 4-week average</label>
</form>
<figure class="chart" id="mentions">
  <figcaption><strong>Weekly mentions, as an index</strong> <span>100 = each line’s busiest week in the range shown</span></figcaption>
  <ul class="legend">${chartLines.map((l, i) => `<li><span class="swatch s${i + 1}"></span>${esc(l.label)} <span class="unit">(${esc(l.unit)})</span></li>`).join('')}</ul>
  <div class="chart-box" id="mentions-chart" role="img" aria-label="Line chart of three weekly series from ${esc(mentions.start.slice(0, 4))} to ${esc(refreshed)}, each indexed to its busiest week. The monthly table below has the numbers.">
    <noscript><p>The chart needs JavaScript. The monthly table below has the same numbers.</p></noscript>
  </div>
  <div class="chart-tip" id="mentions-tip" hidden></div>
  <p class="chart-note">Data refreshed ${esc(refreshed)}. The last week (from ${esc(fmtDay(lastWeek))}) is not over yet, so it reads low. Wikipedia figures run a day behind.</p>
</figure>

<section>
  <h2 id="events">Events marked on the chart</h2>
  <ol class="chart-notes">${chartNotes.map((e) => `<li id="note-${e.chartN}"><span class="num">${e.chartN}</span><time datetime="${esc(e.date)}">${esc(e.date)}</time> <a href="/timeline/#${e.id}">${esc(e.chart)}</a></li>`).join('')}</ol>
  <p class="note">Taken from the <a href="/timeline/">timeline</a>: entries carry a short chart label.</p>
</section>

<section>
  <h2 id="method">How each line is measured</h2>
  <p>Each week runs Monday to Sunday (UTC). A line’s weekly figure is the sum of its sources. The 4-week average smooths a line by averaging each week with the three before it. The index then divides each line by its own highest weekly figure in the range shown, so the lines share one scale without implying that a message, a commit and a page view weigh the same.</p>
  ${mentions.lines.map((l, i) => `<h3><span class="swatch s${i + 1}"></span>${esc(l.label)}: ${esc(l.unit)}</h3>
  <ul class="sources">${l.sources.map((s) => {
    const src = mentions.sources[s];
    return `<li><a href="${esc(src.url)}">${esc(src.label)}</a>. ${mdi(src.how)} <span class="note">${sourceStatus(s)}</span></li>`;
  }).join('')}</ul>`).join('\n  ')}
  <h3>Not included</h3>
  <ul>${mentions.not_included.map((x) => `<li>${mdi(x)}</li>`).join('')}</ul>
  <p>The counts are refreshed daily by <code>scripts/refresh-mentions.mjs</code>.</p>
</section>

<section>
  <h2 id="numbers">The numbers</h2>
  <details class="table-view">
    <summary>Monthly totals, in each line’s own units</summary>
    <div class="table-wrap">
    <table class="num">
      <thead><tr><th>Month</th>${chartLines.map((l) => `<th>${esc(l.label)}<br><span class="unit">${esc(l.unit)}</span></th>`).join('')}</tr></thead>
      <tbody>${monthly.map(([m, ...v]) => `<tr><th scope="row">${esc(m)}</th>${v.map((n) => `<td>${fmtNum(n)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>
    </div>
  </details>
</section>
<script type="application/json" id="mentions-data">${JSON.stringify(chartData).replace(/</g, '\\u003c')}</script>`,
});

for (const [p, html] of Object.entries(pages)) {
  const dir = join(OUT, p);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
}

// ---------- Atom feed ----------
const iso = (d) => {
  const [y, m = '01', day = '01'] = d.split('-');
  return `${y}-${m}-${day}T00:00:00Z`;
};
const feedEntries = byDateDesc.slice(0, 60);
const feed = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${esc(site.title)}: timeline</title>
  <subtitle>${esc(site.tagline)}</subtitle>
  <link href="${esc(site.base_url)}feed.xml" rel="self"/>
  <link href="${esc(site.base_url)}timeline/"/>
  <id>${esc(site.base_url)}feed.xml</id>
  <updated>${iso(String(site.last_updated))}</updated>
  <author><name>${esc(site.title)}</name></author>
${feedEntries.map((e) => {
  const title = plain(e.text);
  return `  <entry>
    <title>${esc(e.date)}: ${esc(title.length > 120 ? title.slice(0, 117) + '…' : title)}</title>
    <link href="${esc(site.base_url)}timeline/#${e.id}"/>
    <id>tag:btc-pq-tracker,2026:${e.id}</id>
    <updated>${iso(e.date)}</updated>
    <category term="${e.track}" label="${esc(TRACKS[e.track])}"/>
    <category term="confirmation-${e.confirmation}" label="${esc(CONFIRMATIONS[e.confirmation].label)}"/>
    <content type="html">${esc(`<p>${mdi(e.text)}</p>${e.who ? `<p>${esc(e.who)}</p>` : ''}<p>${CONFIRMATIONS[e.confirmation].label}${e.confirmation_note ? ` (${esc(e.confirmation_note)})` : ''}: ${e.sources?.length ? linkList(e.sources) : esc(e.source_note)}</p>`)}</content>
  </entry>`;
}).join('\n')}
</feed>
`;
writeFileSync(join(OUT, 'feed.xml'), feed);

// ---------- internal link check ----------
function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const htmlFiles = walk(OUT).filter((f) => f.endsWith('.html'));
const idsByFile = new Map(htmlFiles.map((f) => [f, new Set([...readFileSync(f, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));
for (const f of htmlFiles) {
  const html = readFileSync(f, 'utf8');
  const fromPath = '/' + relative(OUT, dirname(f)).replace(/\\/g, '/');
  for (const [, href] of html.matchAll(/\shref="([^"]+)"/g)) {
    if (/^(https?:|mailto:|data:)/.test(href)) continue;
    const [pathPart, frag] = href.split('#');
    const target = pathPart === '' ? f : (() => {
      const clean = pathPart.split('?')[0];
      const p = join(OUT, clean);
      return clean.endsWith('/') ? join(p, 'index.html') : p;
    })();
    if (!existsSync(target)) { fail(`link check ${fromPath}`, `broken link ${href}`); continue; }
    if (frag && target.endsWith('.html') && !idsByFile.get(target)?.has(frag)) fail(`link check ${fromPath}`, `missing anchor ${href}`);
  }
}
if (errors.length) {
  console.error('Build errors:\n  ' + errors.join('\n  '));
  rmSync(OUT, { recursive: true, force: true });
  process.exit(1);
}

// ---------- finish ----------
const summary = `${Object.keys(pages).length} pages, ${timeline.length} timeline entries, ${props.proposals.length} proposals, feed with ${feedEntries.length} entries`;
if (CHECK_ONLY) {
  rmSync(OUT, { recursive: true, force: true });
  console.log(`check ok: ${summary}`);
} else {
  const old = DIST + '.old';
  rmSync(old, { recursive: true, force: true });
  if (existsSync(DIST)) renameSync(DIST, old);
  renameSync(OUT, DIST);
  rmSync(old, { recursive: true, force: true });
  console.log(`built ${DIST}: ${summary}`);
}
