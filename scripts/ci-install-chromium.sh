#!/usr/bin/env bash
# CI: Chromium for Playwright, without the chance to hang. On 26 December an install stalled and took the whole
# Browser smoke job to its 35-minute limit. Each part here has its own time limit and one retry, then fails with a
# message that names it.
#
#   bash scripts/ci-install-chromium.sh deps      the system packages (apt)
#   bash scripts/ci-install-chromium.sh browser   the browser itself (at once when the CI cache already holds it)
#
# ATTEMPT_SECONDS: the limit of one attempt (default 150).
set -uo pipefail
limit="${ATTEMPT_SECONDS:-150}"

case "${1:-}" in
  # As root, so that the time limit can stop apt itself (a normal user's signal can't reach a sudo child).
  # "dpkg --configure -a" first: it repairs what a stopped first attempt left half-configured, and otherwise does nothing.
  deps) what="Chromium's system packages (apt)"
        cmd=(sudo env "PATH=$PATH" timeout --kill-after=10 "$limit" bash -c "dpkg --configure -a && node_modules/.bin/playwright install-deps chromium") ;;
  browser) what="the Chromium download"
        cmd=(timeout --kill-after=10 "$limit" npx playwright install chromium) ;;
  *) echo "usage: $0 deps|browser" >&2; exit 2 ;;
esac

for attempt in 1 2; do
  "${cmd[@]}" && exit 0
  code=$?
  # 124: stopped at the limit; 137: it had to be killed.
  if [ "$code" -eq 124 ] || [ "$code" -eq 137 ]; then why="hung: stopped after ${limit} s"; else why="failed (exit $code)"; fi
  if [ "$attempt" -eq 1 ]; then echo "::warning title=Browser install::$what $why; trying once more."; fi
done
echo "::error title=Browser install::$what $why, twice. No browser test ran: this is the runner or the network, not the app. Re-run the job."
exit 1
