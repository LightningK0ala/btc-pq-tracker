# Bitcoin & Post-Quantum tracker

A neutral reference on Bitcoin's move to post-quantum signatures: where each proposal stands, a dated and sourced timeline, what has actually been said about the December 2026 cryptography disclosures, how much bitcoin is exposed, and how much attention the question gets over time. Every timeline entry links its source and carries a confirmation label.

Live at **https://quantum.satoshis.place**.

**Support:** the tracker is funded by reader donations, with no sponsors. If you find it useful, [support it here](https://everpaid.app/pay/lightningk0ala/quantum-sats-4s7kz).

It is a static site built from YAML data files by one Node script. Pages:

- State of play
- Proposals
- Timeline (filterable by track and confirmation label)
- Mentions over time (weekly chart of developer discussion, code work and public interest)
- What we know
- Exposure
- Sources & method
- an Atom feed of the timeline

## Quick start

```sh
npm ci
npm run check      # tests + validate data and build into a scratch dir
npm run build      # build into dist/
python3 -m http.server -d dist 8000   # preview at http://localhost:8000/
```

Needs Node 24 or later (tested on 24 and 26).

## How it works

- `data/*.yaml` holds all the content. Each file starts with a comment explaining its fields.
  - `timeline.yaml`: dated entries.
  - `proposals.yaml`: proposals, the legacy-coin camps and the long tail.
  - `claims.yaml`: the "What we know" page.
  - `exposure.yaml`: exposure estimates.
  - `mentions.yaml`: the Mentions chart's lines and sources, and the text explaining them.
  - `site.yaml`: the home page summary, upcoming dates, `last_updated`, `base_url` and the donation link (`donate`).
- `content/sources.md` is the Sources & method page, in Markdown.
- `build.mjs` validates the data, renders the pages into `dist/`, writes `dist/feed.xml`, and checks every internal link and anchor. It needs two packages, `yaml` and `marked`.
  - On any error it stops and leaves `dist/` untouched. It builds into `dist.tmp/` and only swaps that into `dist/` once everything has passed.
- `assets/` holds the CSS, the small script behind the timeline filters, and `mentions.js`, which draws the Mentions chart. Without JavaScript the timeline still shows every entry, and the Mentions page still has its monthly table.
- Timeline entries with a `chart:` label are marked on the Mentions chart.
- `scripts/refresh-mentions.mjs` fetches the weekly counts from free, public sources into `state/mentions-counts.json`: the bitcoin-dev archive at gnusha.org, Delving Bitcoin, the GitHub API and Wikimedia pageviews. `state/` is not in git. The build uses that file, or falls back to `data/mentions-counts.json`, the committed snapshot.

## Configuration

`base_url` in `data/site.yaml` is the site's public address, used for the absolute links in the feed. It is a placeholder (`https://example.invalid/`). Set yours without editing that file:

- `BASE_URL=https://your.site/ npm run build`, or
- a `local/site.yaml` file, which is gitignored, with `base_url: https://your.site/`. Any key in it overrides `data/site.yaml`.

The build and the refresh write into the checkout by default (`dist/`, `state/`). To run them from a read-only copy, for example a package on a server, point them elsewhere:

- `BTC_PQ_STATE_DIR`: where `npm run refresh` writes `mentions-counts.json` and the build reads it (default `state/`).
- `BTC_PQ_DIST_DIR`: where the build puts the site (default `dist/`). It builds into a `.tmp` sibling and swaps it in, so the parent directory must be writable.

## Update content and redeploy

```sh
$EDITOR data/timeline.yaml        # or another data file
$EDITOR data/site.yaml            # bump last_updated
npm run check                     # validate only
npm run build                     # rebuild dist/
```

`npm run deploy` publishes the public site, https://quantum.satoshis.place/: it builds into `.deploy/site` with that address as `base_url` (leaving `dist/` alone), then uploads it with `site-deploy`, the maintainer's upload tool for the site's host. The host also rebuilds the site from `main` once a day after refreshing the counts, so push changes to `main` or the next daily build replaces them.

## Hosting

The output is plain static files in `dist/`. Serve that folder with any static host or web server, for example nginx, Caddy, GitHub Pages or `tailscale serve`. If your server points straight at `dist/`, a rebuild goes live at once with no restart, because the build swaps the new folder in. Clean URLs (`/timeline/`) map to `index.html` in each folder.

## Mentions chart: refreshing the counts

```sh
npm run refresh                          # all sources, about 2.5 minutes; then npm run build
npm run refresh -- wikipedia delving     # only some sources
npm run snapshot                         # copy the fetched counts into data/ to commit them
```

Each run refetches every source from scratch, so there is no incremental state to drift. A source that fails keeps its previous counts, and the page says that its last refresh failed. The script then exits non-zero.

The GitHub calls need a token, because the unauthenticated limits are too low. The script uses `GITHUB_TOKEN` if set, otherwise it asks a signed-in [GitHub CLI](https://cli.github.com/) (`gh auth token`). It needs no scopes beyond reading public data.

To change what a line counts, edit `data/mentions.yaml`, plus the fetcher in `scripts/refresh-mentions.mjs` if it is a new kind of source. Then run `npm run refresh` and `npm run build`. `npm test` runs the tests for the week bucketing and the mailing-list date parsing.

### Optional: a daily systemd timer

`deploy/btc-pq-refresh.service` and `deploy/btc-pq-refresh.timer` are example systemd user units. They refresh the counts and rebuild the site once a day.

```sh
cp deploy/btc-pq-refresh.{service,timer} ~/.config/systemd/user/
$EDITOR ~/.config/systemd/user/btc-pq-refresh.service   # set WorkingDirectory (and PATH/GITHUB_TOKEN if needed)
systemctl --user daemon-reload && systemctl --user enable --now btc-pq-refresh.timer
journalctl --user -u btc-pq-refresh -n 30                # last run
```

## Daily updates

A scheduled agent updates the site once a day, following [EDITORIAL.md](EDITORIAL.md):

1. `npm run collect` (`scripts/collect.mjs`) fetches what is new since the last run from the sources in the runbook: Delving Bitcoin, bitcoin-dev, bitcoin/bips and bitcoin/bitcoin, the SHRINCS and pqc-workgroup repos, Optech, NSA, CISA and NIST, Anthropic and OpenAI, arXiv and IACR ePrint. It writes `state/candidates.json` and leaves out anything already cited in `data/` or `content/`. It takes a few seconds and makes no choices.
2. The agent reads the digest (and, optionally, key accounts on X in a browser), checks each item against its primary source, and edits `data/` and `content/` only.
3. `scripts/publish.sh` refuses changes outside those folders, scrubs the diff, runs `npm run check`, makes a signed commit, deploys, pushes and checks the live pages. If any step before the push fails, it resets the checkout to `origin/main`.
4. `node scripts/collect.mjs --mark-seen` records the digest's items as handled, so the next run starts from there.

The scrub reads extra private patterns from `local/scrub-patterns.txt` if it exists (gitignored).

## Not included

Accounts, comments, a newsletter, its own exposure data, and price or market content.
