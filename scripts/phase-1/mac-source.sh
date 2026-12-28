#!/bin/sh
# A pipe carries the secret from SSH to the logged-in Aqua user. Never persist the input.
set -eu
[ "$#" = 3 ] || [ "$#" = 5 ] || exit 2
case "$1" in ''|-*|*[!a-zA-Z0-9_.-]*) exit 2 ;; esac
if [ "$#" = 5 ]; then
  if [ "$2" = fuyao-daily ]; then
    [ "$1" = cts4 ] || exit 2
    exec </dev/null
    case "$3" in query|confirm) ;; *) exit 2 ;; esac
    case "$4" in 20[0-9][0-9]-[01][0-9]-[0-3][0-9]) ;; *) exit 2 ;; esac
  else
    case "$2" in calendar) exec </dev/null ;; calendar-pipe) [ ! -t 0 ] || exit 2 ;; *) exit 2 ;; esac
    case "$3" in indicators|events) ;; *) exit 2 ;; esac
    case "$4" in cn|us) ;; *) exit 2 ;; esac
  fi
  case "$5" in 20[0-9][0-9]-[01][0-9]-[0-3][0-9]) ;; *) exit 2 ;; esac
else
  case "$2" in add) [ ! -t 0 ] || exit 2 ;; check|probe) exec </dev/null ;; *) exit 2 ;; esac
  case "$3" in fuyao|wind) ;; wind-calendar) [ "$2" != probe ] || exit 2 ;; *) exit 2 ;; esac
fi
remote=$(cat <<'REMOTE'
set -eu
umask 077
bin="$HOME/.local/libexec/macroeconomic-report/source-check"
timeout=45
if [ "$1" = fuyao-daily ]; then
  bin="$HOME/.local/libexec/macroeconomic-report/fuyao-daily"
  shift
  timeout=180
elif [ "$#" = 4 ] || [ "$2" = wind-calendar ]; then
  bin="$HOME/.local/libexec/macroeconomic-report/wind-calendar"
fi
[ -x "$bin" ] || exit 2
dir=$(mktemp -d "${TMPDIR:-/tmp}/macro-source.XXXXXXXX")
job="local.macro.source.$(uuidgen)"
cleanup() {
  launchctl remove "$job" >/dev/null 2>&1 || true
  if [ -n "${sender:-}" ]; then kill "$sender" 2>/dev/null || true; fi
  rm -f "$dir/in" "$dir/start" "$dir/status" "$dir/run.sh" "$dir/result"
  rmdir "$dir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
mkfifo "$dir/in"
cat > "$dir/run.sh" <<'RUN'
set -eu
cd "$1"
(set -C; : > start) 2>/dev/null || exit 0
code=0
if [ "$(launchctl managername)" != Aqua ]; then
  echo no_aqua_session > result
  code=1
else
  shift
  "$@" < in > result || code=$?
fi
echo "$code" > status
sleep 5
RUN
launchctl submit -l "$job" -o /dev/null -e /dev/null -- /bin/sh "$dir/run.sh" "$dir" "$bin" "$@"
# Explicit fd 3 avoids the shell substituting /dev/null for the background process.
exec 3<&0
cat <&3 > "$dir/in" &
sender=$!
deadline=$(($(date +%s) + timeout))
until [ -s "$dir/status" ]; do
  [ "$(date +%s)" -le "$deadline" ] || { echo source_timeout >&2; exit 1; }
  sleep 1
done
cat "$dir/result"
exit "$(cat "$dir/status")"
REMOTE
)
target=$1
shift
exec ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=10 \
  "$target" "set -- $*; $remote"
