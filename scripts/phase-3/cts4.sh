#!/bin/sh
# Operate the verified deployment from the development checkout. Only fixed
# commands and a validated provider name cross the remote shell boundary.
set -eu
usage() {
  echo "npm run cts4 -- status | check | plan | audit | releases | agent | start | stop | restart | pause PROVIDER | resume PROVIDER" >&2
  echo "npm run cts4 -- release CN-PMI|US-NFP|US-CPI" >&2
  echo "npm run cts4 -- monitor | calendar | editions | flashes | event FAMILY PERIOD" >&2
  echo "npm run cts4 -- research | research-agent | research-start | research-stop | report REPORT_ID" >&2
  echo "npm run cts4 -- site | site-start | site-stop | site-restart" >&2
  exit 1
}
case "$#" in
  1) case "$1" in status|check|plan|audit|releases|agent|start|stop|restart|monitor|calendar|editions|flashes|research|research-agent|research-start|research-stop|site|site-start|site-stop|site-restart) ;; *) usage ;; esac ;;
  2) case "$1" in
       report) case "$2" in ''|-*|*[!A-Za-z0-9_-]*) usage ;; esac ;;
       pause|resume) case "$2" in ''|-*|*[!a-z0-9-]*) usage ;; esac ;;
       release) case "$2" in CN-PMI|US-NFP|US-CPI) ;; *) usage ;; esac ;;
       *) usage ;;
     esac ;;
  3) test "$1" = event || usage
     case "$2" in ''|-*|*[!A-Za-z0-9-]*) usage ;; esac
     case "$3" in ''|-*|*[!0-9Q-]*) usage ;; esac ;;
  *) usage ;;
esac

exec ssh -T -o BatchMode=yes -o ConnectTimeout=10 cts4 sh -s -- "$@" <<'MAC'
set -eu
umask 077
root="$HOME/Library/Application Support/macroeconomic-report"
node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
cd "$root/p4-20261228/app"
case "$1" in
  site) exec "$node" scripts/phase-8/site.ts status ;;
  site-start|site-stop|site-restart) exec "$node" scripts/phase-8/site.ts "${1#site-}" ;;
  research) exec "$node" server/research.ts audit "$root/resident.sqlite" ;;
  report) exec "$node" server/research.ts read "$root/resident.sqlite" "$2" ;;
  research-agent) exec "$node" scripts/phase-5/agent.ts status ;;
  research-start) exec "$node" scripts/phase-5/agent.ts start ;;
  research-stop) exec "$node" scripts/phase-5/agent.ts stop ;;
  agent) exec "$node" scripts/phase-3/launchagent.ts status ;;
  audit) exec "$node" scripts/phase-3/overnight.ts show ;;
  start|stop|restart) exec "$node" scripts/phase-3/launchagent.ts "$1" ;;
  plan) exec "$node" server/resident.ts plan public ;;
  status|check) exec "$node" server/resident.ts "$1" "$root/resident.sqlite" ;;
  monitor) exec "$node" server/monitor.ts status "$root/resident.sqlite" ;;
  calendar|editions|flashes) exec "$node" server/monitor.ts "$1" "$root/resident.sqlite" ;;
  event) exec "$node" server/monitor.ts event "$root/resident.sqlite" "$2" "$3" ;;
  pause|resume) exec "$node" server/resident.ts "$1" "$root/resident.sqlite" "$2" ;;
  releases) exec "$node" scripts/phase-3/release-checks.ts show ;;
  release) exec "$node" scripts/phase-3/release-checks.ts show "$2" ;;
esac
MAC
