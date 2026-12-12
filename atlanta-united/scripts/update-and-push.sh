#!/usr/bin/env bash
set -euo pipefail

# Daily updater for server cron:
# - pull latest main
# - run data refresh
# - commit/push only when tracked data files changed

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BRANCH="${BRANCH:-main}"
LOCK_FILE="${LOCK_FILE:-/tmp/atlanta-united-update.lock}"

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

notify() {
  local message="$1"
  log "$message" >&2
  logger -t atlanta-united -p user.warning -- "$message" || true
  if [[ -n "${ATLANTA_ALERT_EMAIL:-}" ]]; then
    printf 'Subject: Atlanta United refresh alert\n\n%s\n' "$message" |
      sendmail -- "$ATLANTA_ALERT_EMAIL" || log "Alert delivery failed."
  fi
}

trap 'notify "Refresh failed at line $LINENO. Check atlanta-update.log."' ERR

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  log "Another update process is running; exiting."
  exit 0
fi

cd "${REPO_DIR}"

log "Pulling latest ${BRANCH}..."
git pull --ff-only origin "${BRANCH}"

log "Running data update..."
warnings=$(mktemp)
trap 'rm -f "$warnings"' EXIT
npm run update-data 2>"$warnings" || {
  cat "$warnings" >&2
  notify "Data refresh failed. Check atlanta-update.log. No changes published."
  exit 1
}
if [[ -s "$warnings" ]]; then
  cat "$warnings" >&2
  notify "Data refresh completed with warnings. Check atlanta-update.log."
fi

outputs=(data.js history-data.js historical-data.json 'lineups/*.js')
git add -- "${outputs[@]}"
if git diff --cached --quiet -- "${outputs[@]}"; then
  log "No data changes detected; nothing to commit."
  exit 0
fi

log "Data changes detected. Committing..."
git commit -m "chore(data): automated daily refresh ($(date '+%Y-%m-%d'))" -- "${outputs[@]}"

log "Pushing ${BRANCH}..."
git push origin "${BRANCH}"
log "Done."
