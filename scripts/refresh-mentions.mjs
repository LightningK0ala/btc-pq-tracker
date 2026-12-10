// Fetch weekly counts for the "Mentions over time" chart from free, public
// sources, and write them to state/mentions-counts.json.
//
//   node scripts/refresh-mentions.mjs              refresh every source
//   node scripts/refresh-mentions.mjs wikipedia    refresh only the named sources
//
// Each source is fetched in full every run (a few hundred requests in all), so
// there is no incremental state to get wrong. A source that fails keeps its
// previous counts and the error is recorded; the exit code is 1 if any failed.
// What each source counts is described in data/mentions.yaml.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { weekOf, parseMailDate, mboxDates } from './mentions-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = YAML.parse(readFileSync(join(ROOT, 'data/mentions.yaml'), 'utf8'));
// BTC_PQ_STATE_DIR moves state/ elsewhere, e.g. out of a read-only checkout.
const STATE = join(process.env.BTC_PQ_STATE_DIR || join(ROOT, 'state'), 'mentions-counts.json');
const SEED = join(ROOT, 'data/mentions-counts.json');
const START = String(CONFIG.start);
const UA = 'btc-pq-tracker/1.1 (weekly mention counts)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function get(url, { headers = {}, method = 'GET', body, tries = 4, as = 'json' } = {}) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { method, body, headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(120000) });
    } catch (err) {
      if (attempt >= tries) throw new Error(`${url}: ${err.message}`);
      await sleep(2000 * attempt);
      continue;
    }
    if (res.ok) return as === 'json' ? { data: await res.json(), res } : { data: Buffer.from(await res.arrayBuffer()), res };
    const retryable = res.status === 429 || res.status >= 500 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
    if (!retryable || attempt >= tries) throw new Error(`${url}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    const wait = Number(res.headers.get('retry-after')) * 1000 || (reset ? Math.max(0, reset * 1000 - Date.now()) + 1000 : 0) || 5000 * attempt;
    log(`  HTTP ${res.status}, waiting ${Math.round(wait / 1000)}s`);
    await sleep(Math.min(wait, 120000));
  }
}

// Tally timestamps into { week: count }, ignoring anything before START or in the future.
function tally(times, weights) {
  const weeks = {};
  const now = Date.now();
  let used = 0;
  times.forEach((t, i) => {
    const ms = typeof t === 'number' ? t : Date.parse(t);
    if (Number.isNaN(ms) || ms > now + 86400000) return;
    const w = weekOf(ms);
    if (w < START) return;
    weeks[w] = (weeks[w] || 0) + (weights ? weights[i] : 1);
    used += weights ? weights[i] : 1;
  });
  return { weeks: Object.fromEntries(Object.entries(weeks).sort()), counted: used };
}

// ---------- bitcoin-dev mailing list (public-inbox at gnusha.org) ----------
async function mailingList(cfg) {
  const url = `https://gnusha.org/pi/bitcoindev/?q=${encodeURIComponent(cfg.query)}&x=m`;
  const { data } = await get(url, { method: 'POST', body: new URLSearchParams({ z: 'results only' }), as: 'buffer', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const headers = mboxDates(gunzipSync(data).toString('utf8'));
  const times = headers.map((h) => (h ? parseMailDate(h) : NaN));
  const bad = times.filter((t) => Number.isNaN(t)).length;
  if (headers.length === 0) throw new Error('mbox had no messages');
  const r = tally(times);
  return { ...r, items: headers.length, note: bad ? `${bad} messages without a readable date skipped` : undefined };
}

// ---------- Delving Bitcoin (Discourse) ----------
async function delving(cfg) {
  const base = 'https://delvingbitcoin.org';
  const topics = new Map();
  for (let page = 0; page < 50; page++) {
    const { data } = await get(`${base}/tag/${encodeURIComponent(cfg.tag)}.json?page=${page}`);
    const list = data.topic_list?.topics ?? [];
    for (const t of list) topics.set(t.id, t);
    if (!list.length || !data.topic_list.more_topics_url) break;
    await sleep(300);
  }
  if (!topics.size) throw new Error('tag has no topics');
  const times = [];
  for (const id of topics.keys()) {
    await sleep(300);
    const { data } = await get(`${base}/t/${id}.json`);
    const seen = new Map(data.post_stream.posts.map((p) => [p.id, p.created_at]));
    const missing = data.post_stream.stream.filter((pid) => !seen.has(pid));
    for (let i = 0; i < missing.length; i += 20) {
      await sleep(300);
      const qs = missing.slice(i, i + 20).map((pid) => `post_ids[]=${pid}`).join('&');
      const { data: more } = await get(`${base}/t/${id}/posts.json?${qs}`);
      for (const p of more.post_stream.posts) seen.set(p.id, p.created_at);
    }
    if (seen.size < data.post_stream.stream.length) throw new Error(`topic ${id}: got ${seen.size} of ${data.post_stream.stream.length} posts`);
    times.push(...seen.values());
  }
  return { ...tally(times), items: times.length, note: `${topics.size} topics` };
}

// ---------- GitHub ----------
function githubToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], cwd: ROOT }).trim();
  } catch {
    return '';
  }
}
let ghHeaders;
async function gh(path) {
  ghHeaders ??= (() => {
    const token = githubToken();
    if (!token) throw new Error('no GitHub token: set GITHUB_TOKEN or sign in with gh (unauthenticated limits are too low)');
    return { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${token}` };
  })();
  return get(path.startsWith('http') ? path : `https://api.github.com${path}`, { headers: ghHeaders });
}
// Every page of a list endpoint, following the Link header.
async function ghAll(path) {
  const out = [];
  let url = path + (path.includes('?') ? '&' : '?') + 'per_page=100';
  while (url) {
    const { data, res } = await gh(url);
    out.push(...(Array.isArray(data) ? data : data.items));
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') || '')?.[1];
    if (url && path.startsWith('/search/')) await sleep(2500); // search: 30 requests a minute
  }
  return out;
}
async function orgRepos(org) {
  return (await ghAll(`/orgs/${org}/repos?type=public`)).filter((r) => !r.fork).map((r) => r.full_name);
}

async function githubDiscussion(cfg) {
  const about = new RegExp(cfg.topic_pattern, 'i');
  const mentions = /quantum/i;
  const times = [];
  const seen = new Set();
  let threads = 0;
  let partial = 0;
  for (const q of cfg.search) {
    const items = await ghAll(`/search/issues?q=${encodeURIComponent(q)}`);
    for (const it of items) {
      if (seen.has(it.url)) continue;
      seen.add(it.url);
      // A thread about post-quantum work counts in full. One that search found
      // only through a passing mention counts just the comments that mention it.
      const onTopic = about.test(`${it.title}\n${it.body ?? ''}`);
      if (onTopic) { threads++; times.push(it.created_at); } else partial++;
      const keep = (c) => onTopic || mentions.test(c.body ?? '');
      const repo = it.repository_url.replace('https://api.github.com/repos/', '');
      if (it.comments) for (const c of await ghAll(`/repos/${repo}/issues/${it.number}/comments`)) if (keep(c)) times.push(c.created_at);
      if (it.pull_request) for (const c of await ghAll(`/repos/${repo}/pulls/${it.number}/comments`)) if (keep(c)) times.push(c.created_at);
    }
  }
  for (const org of cfg.orgs ?? []) {
    for (const repo of await orgRepos(org)) {
      const issues = await ghAll(`/repos/${repo}/issues?state=all`);
      threads += issues.length;
      times.push(...issues.map((i) => i.created_at));
      times.push(...(await ghAll(`/repos/${repo}/issues/comments`)).map((c) => c.created_at));
      times.push(...(await ghAll(`/repos/${repo}/pulls/comments`)).map((c) => c.created_at));
    }
  }
  return { ...tally(times), items: times.length, note: `${threads} threads counted in full, quantum comments only from ${partial} more` };
}

async function githubCommits(cfg) {
  const commits = new Map(); // sha -> author date
  const add = (c) => commits.set(c.sha, c.commit.author?.date || c.commit.committer?.date);
  for (const q of cfg.commit_search) for (const c of await ghAll(`/search/commits?q=${encodeURIComponent(q)}`)) add(c);
  for (const { repo, branches, paths } of cfg.paths) {
    for (const branch of branches) {
      for (const p of paths) {
        try {
          for (const c of await ghAll(`/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&path=${encodeURIComponent(p)}`)) add(c);
        } catch (err) {
          if (!/HTTP 404|HTTP 409/.test(err.message)) throw err; // branch gone or empty: nothing to count
        }
      }
    }
  }
  for (const org of cfg.orgs ?? []) {
    for (const repo of await orgRepos(org)) {
      try {
        for (const c of await ghAll(`/repos/${repo}/commits`)) add(c);
      } catch (err) {
        if (!/HTTP 409/.test(err.message)) throw err; // empty repository
      }
    }
  }
  return { ...tally([...commits.values()]), items: commits.size };
}

// ---------- Wikipedia pageviews ----------
async function wikipedia(cfg) {
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
  const end = ymd(new Date(Date.now() - 86400000));
  const times = [];
  const views = [];
  for (const article of cfg.articles) {
    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(article)}/daily/${START.replace(/-/g, '')}/${end}`;
    const { data } = await get(url);
    if (!data.items?.length) throw new Error(`${article}: no data`);
    for (const it of data.items) {
      const s = it.timestamp;
      times.push(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T12:00:00Z`);
      views.push(it.views);
    }
    await sleep(200);
  }
  const r = tally(times, views);
  return { ...r, items: r.counted, note: `${cfg.articles.length} articles, data to ${end.slice(0, 4)}-${end.slice(4, 6)}-${end.slice(6)}` };
}

// ---------- run ----------
const FETCHERS = { 'mailing-list': mailingList, delving, 'github-discussion': githubDiscussion, 'github-commits': githubCommits, wikipedia };
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CONFIG.sources);
for (const id of wanted) if (!FETCHERS[id] || !CONFIG.sources[id]) { console.error(`unknown source ${id}`); process.exit(2); }

const previous = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : existsSync(SEED) ? JSON.parse(readFileSync(SEED, 'utf8')) : { sources: {} };
const out = { refreshed: new Date().toISOString(), sources: { ...previous.sources } };
let failed = 0;
for (const id of wanted) {
  const t0 = Date.now();
  log(`${id}: fetching`);
  try {
    const r = await FETCHERS[id](CONFIG.sources[id]);
    out.sources[id] = { fetched: new Date().toISOString(), items: r.items, counted: r.counted, ...(r.note ? { note: r.note } : {}), weeks: r.weeks };
    log(`${id}: ${r.items} items, ${r.counted} since ${START}, ${Object.keys(r.weeks).length} weeks (${Math.round((Date.now() - t0) / 1000)}s)`);
  } catch (err) {
    failed++;
    out.sources[id] = { ...(previous.sources[id] ?? { weeks: {} }), error: `${new Date().toISOString().slice(0, 10)}: ${err.message}` };
    console.error(`${id}: FAILED, keeping previous counts: ${err.message}`);
  }
}
// Order sources as in the config, and write atomically.
out.sources = Object.fromEntries(Object.keys(CONFIG.sources).filter((k) => out.sources[k]).map((k) => [k, out.sources[k]]));
mkdirSync(dirname(STATE), { recursive: true });
const json = JSON.stringify(out, null, 1);
writeFileSync(STATE + '.tmp', json + '\n');
renameSync(STATE + '.tmp', STATE);
log(`wrote ${STATE.replace(ROOT + '/', '')}${failed ? `, ${failed} source(s) failed` : ''}`);
process.exit(failed ? 1 : 0);
