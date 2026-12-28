#!/bin/sh
# Run one explicitly authorized trial in an existing Aqua session. The
# caller provides an absolute app directory, a unique label and database
# names relative to the private staging directory immediately above it.
set -eu
umask 077
test "$#" = 5 || test "$#" = 6 || exit 2
cd "$1"
kind=$2
case "$kind" in daily|weekly|monthly|quarterly|event) ;; *) exit 2 ;; esac
test "$3" = --quota-confirmed
label=$4
case "$label" in ''|-*|*[!A-Za-z0-9.-]*) exit 2 ;; esac
for name in "$5" "${6:-none}"; do
  case "$name" in ''|-*|*[!A-Za-z0-9_-]*) exit 2 ;; esac
done
# A launchctl submit job may restart before the SSH caller collects status.
(set -C; : > "$label.started") 2>/dev/null || exit 0
trap 'echo "$?" > "$label.status"' EXIT
test "$(launchctl managername)" = Aqua
node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
previous=${6:-}
set -- "../$5.sqlite" "$kind" --quota-confirmed
if test -n "$previous"; then set -- "$@" "../$previous.sqlite"; fi
status=0
"$node" scripts/phase-5/trial.ts "$@" > "$label.result" || status=$?
trap - EXIT
echo "$status" > "$label.status"
sleep 8
