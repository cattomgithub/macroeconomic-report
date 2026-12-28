#!/bin/sh
# Operate the verified deployment from the development checkout. Only fixed
# commands and a validated provider name cross the remote shell boundary.
set -eu
usage() {
  echo "npm run cts4 -- status | check | plan | audit | releases | agent | start | stop | restart | pause PROVIDER | resume PROVIDER" >&2
  echo "npm run cts4 -- release CN-PMI|US-NFP|US-CPI" >&2
  exit 1
}
case "$#" in
  1) case "$1" in status|check|plan|audit|releases|agent|start|stop|restart) ;; *) usage ;; esac ;;
  2) case "$1" in
       pause|resume) case "$2" in ''|-*|*[!a-z0-9-]*) usage ;; esac ;;
       release) case "$2" in CN-PMI|US-NFP|US-CPI) ;; *) usage ;; esac ;;
       *) usage ;;
     esac ;;
  *) usage ;;
esac

exec ssh -T -o BatchMode=yes -o ConnectTimeout=10 cts4 sh -s -- "$@" <<'MAC'
set -eu
umask 077
root="$HOME/Library/Application Support/macroeconomic-report"
node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
cd "$root/p4-20261228/app"
case "$1" in
  agent) exec "$node" scripts/phase-3/launchagent.ts status ;;
  audit) exec "$node" scripts/phase-3/overnight.ts show ;;
  start|stop|restart) exec "$node" scripts/phase-3/launchagent.ts "$1" ;;
  plan) exec "$node" server/resident.ts plan public ;;
  status|check) exec "$node" server/resident.ts "$1" "$root/resident.sqlite" ;;
  pause|resume) exec "$node" server/resident.ts "$1" "$root/resident.sqlite" "$2" ;;
  releases) exec "$node" scripts/phase-3/release-checks.ts show ;;
  release) exec "$node" scripts/phase-3/release-checks.ts show "$2" ;;
esac
MAC
