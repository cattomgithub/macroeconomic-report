#!/bin/sh
# Two approved one-shot observations, scoped to this date and the existing Aqua session.
# No LaunchAgent plist, system configuration, token inspection or unattended model calls.
set -eu
[ "$#" = 2 ] || exit 2
case "$1" in ''|-*|*[!a-zA-Z0-9_.-]*) exit 2 ;; esac
case "$2" in status|selftest|schedule-20261228) ;; *) exit 2 ;; esac
remote=$(cat <<'REMOTE'
set -eu
umask 077
export TZ=Asia/Shanghai
dir="$HOME/Library/Application Support/macroeconomic-report/observations-20261228"
prefix=local.macro.observe.20261228
if [ "$1" = status ]; then
  cd "$dir"
  for name in auth market; do
    if [ -f "$name.jsonl" ]; then
      cat "$name.jsonl"
    elif launchctl list "$prefix.$name" >/dev/null 2>&1; then
      echo "$name pending"
    else
      echo "$name missing"
      exit 1
    fi
  done
  exit 0
fi
if [ "$1" = selftest ]; then
  dir=$(mktemp -d "${TMPDIR:-/tmp}/macro-observe.XXXXXXXX")
  prefix="local.macro.observe.test.$(uuidgen)"
else
  auth=$(date -j -f '%Y%m%d %H:%M:%S' '20261228 02:40:00' +%s)
  market=$(date -j -f '%Y%m%d %H:%M:%S' '20261228 10:15:00' +%s)
  [ "$(date +%Y%m%d)" = 20261228 ] && [ "$(date +%s)" -lt "$auth" ] || exit 2
  # Exclusive directory prevents a second submission, including after the jobs have exited.
  mkdir -p "$(dirname "$dir")"
  mkdir "$dir" || exit 1
fi
cd "$dir"
cat > futunn.mjs
cat > run.sh <<'RUN'
set -eu
umask 077
cd "$1"
name=$2
target=$3
job=$4
export TZ=Asia/Shanghai
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:/usr/bin:/bin:/usr/sbin:/sbin"
finish() {
  launchctl remove "$job" >/dev/null 2>&1 || true
}
trap finish EXIT
if [ "$(launchctl managername)" != Aqua ] || ! command -v node >/dev/null; then
  echo '{"stopped":"session_unavailable"}' > "$name.jsonl"
  exit 1
fi
echo "$target" > "$name.ready"
while [ "$(date +%s)" -lt "$target" ]; do
  left=$((target - $(date +%s)))
  if [ "$left" -gt 0 ]; then sleep "$left"; fi
done
# Never repeat a call after launchd recovery or poll indefinitely after a missed window.
(set -C; : > "$name.started") 2>/dev/null || exit 0
code=0
{
  printf '{"probe":"%s","scheduledEpoch":%s,"startedEpoch":%s}\n' "$name" "$target" "$(date +%s)"
  if [ "$(date +%s)" -gt $((target + 300)) ]; then
    echo '{"stopped":"missed_window"}'
    code=1
  elif [ "$name" = selftest ]; then
    node --check futunn.mjs || code=$?
  elif [ "$name" = auth ]; then
    node futunn.mjs futunn-auth || code=$?
  elif [ "$name" = market ]; then
    # Query only, no clock adjustment. Discard server addresses and all other NTP output.
    /usr/bin/sntp -n 1 -t 4 time.apple.com 2>/dev/null |
      awk 'NR==1 && $1~/^[+-]?[0-9]+[.][0-9]+$/ && $3~/^[0-9]+[.][0-9]+$/ {
        printf "{\"clockOffsetSeconds\":%.6f,\"uncertaintySeconds\":%.6f}\n",$1,$3
      }'
    node futunn.mjs futunn-window || code=$?
  else
    code=2
  fi
  printf '{"probe":"%s","exit":%s,"endedEpoch":%s}\n' "$name" "$code" "$(date +%s)"
} > "$name.part"
mv "$name.part" "$name.jsonl"
RUN
submit() {
  launchctl submit -l "$prefix.$1" -o /dev/null -e /dev/null -- /bin/sh "$dir/run.sh" "$dir" "$1" "$2" "$prefix.$1"
  deadline=$(($(date +%s) + 20))
  until [ -s "$1.ready" ]; do
    [ "$(date +%s)" -le "$deadline" ] || return 1
    sleep 1
  done
}
if [ "$1" = selftest ]; then
  submit selftest $(($(date +%s) + 3))
  until [ -s selftest.jsonl ]; do
    [ "$(date +%s)" -le "$deadline" ] || exit 1
    sleep 1
  done
  cat selftest.jsonl
  grep -q '"exit":0' selftest.jsonl
  sleep 1
  if launchctl list "$prefix.selftest" >/dev/null 2>&1; then exit 1; fi
  rm -f selftest.jsonl selftest.ready selftest.started run.sh futunn.mjs
  cd /
  rmdir "$dir"
else
  cleanup() {
    launchctl remove "$prefix.auth" >/dev/null 2>&1 || true
    launchctl remove "$prefix.market" >/dev/null 2>&1 || true
  }
  trap cleanup EXIT
  submit auth "$auth"
  submit market "$market"
  for name in auth market; do
    launchctl list "$prefix.$name" >/dev/null
    date -r "$(cat "$name.ready")" "+$name %Y-%m-%d %H:%M:%S %z"
  done
  trap - EXIT
fi
REMOTE
)
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=10 \
  "$1" "set -- $2; $remote" < "$(dirname "$0")/futunn.mjs"
