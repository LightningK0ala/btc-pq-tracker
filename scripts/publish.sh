#!/usr/bin/env bash
# Publish a content-only change: the last step of the daily editorial run (EDITORIAL.md).
#
#   scripts/publish.sh "docs(timeline): daily update 2026-12-11" [body-file]
#
# In order, stopping at the first failure:
#   1. refuse unless every change is under data/ or content/ (nothing else may change);
#   2. scrub: refuse if the diff contains a secret-like string or a pattern from
#      local/scrub-patterns.txt (one extended regex per line, kept out of git);
#   3. npm run check;
#   4. signed commit, rebase onto origin/main, check again;
#   5. npm run deploy (the public site), then push to main;
#   6. check the live pages answer 200 and the home page is this commit's build.
# On a failure before the push it puts the checkout back to origin/main, so
# nothing broken is pushed or left behind. Exit codes: 0 published or nothing
# to do, 2 path rule, 3 scrub, 4 check, 5 commit/sign, 6 rebase, 7 deploy, 8 push, 9 live check.
set -uo pipefail
cd "$(dirname "$0")/.."

msg=${1:?usage: scripts/publish.sh "<commit subject>" [body-file]}
body_file=${2:-}
SITE=https://quantum.satoshis.place

fail() { echo "publish: $2" >&2; exit "$1"; }
restore() { git rebase --abort >/dev/null 2>&1; git reset -q --hard origin/main; git clean -qfd -- data content; }

changed=$( { git diff --name-only HEAD; git ls-files --others --exclude-standard; } | sort -u)
[ -z "$changed" ] && { echo "publish: nothing to publish"; exit 0; }
outside=$(grep -vE '^(data|content)/' <<<"$changed")
[ -n "$outside" ] && fail 2 "changes outside data/ and content/, left for the owner:
$outside"

git add -A -- data content
diff=$(git diff --cached -U0 | grep -E '^\+' | grep -vE '^\+\+\+ ')
secrets='(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|sk-ant-|sk-[A-Za-z0-9]{32,}|AKIA[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY|xox[abp]-|/home/[a-z])'
hit=$(grep -nE "$secrets" <<<"$diff")
if [ -f local/scrub-patterns.txt ]; then
  while IFS= read -r pat; do
    [ -z "$pat" ] || [[ $pat == \#* ]] && continue
    hit+=$(grep -niE -- "$pat" <<<"$diff")
  done < local/scrub-patterns.txt
fi
[ -n "$hit" ] && { git reset -q; fail 3 "scrub found private or secret-like text in the diff; nothing committed"; }

npm run --silent check >/tmp/btc-pq-check.log 2>&1 || { git reset -q; tail -20 /tmp/btc-pq-check.log >&2; fail 4 "npm run check failed (edits left in place, nothing committed)"; }

msg_file=$(mktemp); printf '%s\n' "$msg" >"$msg_file"
[ -n "$body_file" ] && { printf '\n' >>"$msg_file"; cat "$body_file" >>"$msg_file"; }
git commit -S -q -F "$msg_file" || { rm -f "$msg_file"; git reset -q; fail 5 "signed commit failed; nothing committed"; }
rm -f "$msg_file"
[ "$(git log -1 --format=%G?)" = G ] || { git reset -q --soft HEAD~1; git reset -q; fail 5 "commit is not signed with a good signature; undone"; }

git fetch -q origin main && git rebase -q origin/main || { restore; fail 6 "rebase onto origin/main failed; checkout reset to origin/main"; }
npm run --silent check >/tmp/btc-pq-check.log 2>&1 || { tail -20 /tmp/btc-pq-check.log >&2; restore; fail 4 "check failed after rebase; checkout reset to origin/main"; }

npm run --silent deploy || { restore; fail 7 "deploy failed; nothing pushed, checkout reset to origin/main"; }
git push -q origin HEAD:main || fail 8 "deployed but push failed: the live site is ahead of main until this is pushed"

for p in / /timeline/ /proposals/ /what-we-know/ /exposure/ /mentions/ /sources/ /feed.xml; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$SITE$p")
  [ "$code" = 200 ] || fail 9 "$SITE$p answered $code after deploy"
done
# The build stamps every page with the commit it was built from; the live home
# page must carry exactly this commit. (Fetched into a variable first: piping
# curl into grep -q fails under pipefail when grep exits early.)
sha=$(git rev-parse HEAD)
home=$(curl -s "$SITE/")
[[ $home == *"<meta name=\"build\" content=\"$sha\">"* ]] || fail 9 "live home page is not build $sha"

echo "publish: $(git rev-parse --short HEAD) pushed to main and live at $SITE/"
