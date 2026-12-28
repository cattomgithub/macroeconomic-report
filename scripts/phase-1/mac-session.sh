#!/bin/sh
# Run from the development checkout. The remote Mac needs an existing GUI login.
set -eu
script=benchmark.mjs
case "$#" in
  2) case "$2" in inspect) ;; futunn|futunn-auth|futunn-market|futunn-pmi|futunn-pmi-study|futunn-window) script=futunn.mjs ;; *) exit 2 ;; esac ;;
  3|4)
    if [ "$2" = futunn-p2 ]; then
      [ "$1" = cts4 ] || exit 2
      case "$3" in
        permission) [ "$#" = 3 ] || exit 2 ;;
        state|snapshot|daily)
          [ "$#" = 4 ] || exit 2
          case "$4" in ''|*[!a-z0-9.,]*) exit 2 ;; esac ;;
        *) exit 2 ;;
      esac
    elif [ "$2" = futunn-cross ]; then
      [ "$#" = 4 ] || exit 2
      case "$3" in pmi|nfp|cpi|fomc) ;; *) exit 2 ;; esac
      case "$4" in 20[0-9][0-9]-[01][0-9]-[0-3][0-9]) ;; *) exit 2 ;; esac
      script=futunn.mjs
    else
      case "$2" in run) [ "$#" = 3 ] || exit 2 ;; cpi|cpi-april|cpi-november|nfp-march|pmi-march|hicp-march|afre-q1) ;; *) exit 2 ;; esac
      [ "$3" = --quota-confirmed ] || exit 2
      [ "$#" = 3 ] || [ "$4" = --show-reviewed ] || exit 2
    fi ;;
  *) echo "Usage: sh mac-session.sh SSH_ALIAS {inspect|futunn|futunn-auth|futunn-market|futunn-pmi|futunn-pmi-study|futunn-window} | SSH_ALIAS futunn-cross pmi|nfp|cpi|fomc YYYY-MM-DD | SSH_ALIAS {run|cpi|cpi-april|cpi-november|nfp-march|pmi-march|hicp-march|afre-q1} --quota-confirmed [--show-reviewed (real samples only)]" >&2; exit 2 ;;
esac
case "$1" in ''|-*|*[!a-zA-Z0-9_.-]*) exit 2 ;; esac
remote=$(cat <<'REMOTE'
set -eu
umask 077
dir=$(mktemp -d "${TMPDIR:-/tmp}/macro-check.XXXXXXXX")
job="local.macro.check.$(uuidgen)"
mode=$1
cleanup() {
  launchctl remove "$job" >/dev/null 2>&1 || true
  rm -f "$dir/benchmark.mjs" "$dir/official.mjs" "$dir/check.sh" "$dir/started" "$dir/result" "$dir/status"
  if [ "$mode" = futunn-p2 ]; then
    rm -f "$dir/phase-1/futunn.mjs" "$dir/phase-3/futu.mjs"
    rmdir "$dir/phase-1" "$dir/phase-3" 2>/dev/null || true
  fi
  rmdir "$dir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
if [ "$1" = futunn-p2 ]; then
  tar -xf - -C "$dir" phase-1/futunn.mjs phase-3/futu.mjs
elif [ "$1" = hicp-march ] || [ "$1" = afre-q1 ]; then
  tar -xf - -C "$dir" benchmark.mjs official.mjs
else
  cat > "$dir/benchmark.mjs"
fi
cat > "$dir/check.sh" <<'CHECK'
#!/bin/sh
set -eu
cd "$1"
# launchctl submit may restart an exited process before the SSH client collects the result.
(set -C; : > started) 2>/dev/null || exit 0
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:/usr/bin:/bin:/usr/sbin:/sbin"
status=0
if [ "$(launchctl managername)" != Aqua ]; then
  echo '{"stopped":"no_aqua_session"}' > result
  status=1
elif ! command -v node >/dev/null; then
  echo '{"stopped":"missing_node"}' > result
  status=1
else
  shift
  script=benchmark.mjs
  if [ "$1" = futunn-p2 ]; then script=phase-3/futu.mjs; shift; fi
  node "$script" "$@" > result || status=$?
fi
echo "$status" > status
sleep 8
CHECK
deadline=$(($(date +%s) + 3900))
if [ "$1" = futunn-p2 ]; then deadline=$(($(date +%s) + 75)); fi
launchctl submit -l "$job" -o /dev/null -e /dev/null -- /bin/sh "$dir/check.sh" "$dir" "$@"
until [ -s "$dir/status" ]; do
  if [ "$(date +%s)" -gt "$deadline" ]; then echo "Timed out waiting for the GUI session" >&2; exit 1; fi
  sleep 1
done
cat "$dir/result"
exit "$(cat "$dir/status")"
REMOTE
)
target=$1
shift
# Parse the entire dispatch before waiting for any long-running remote process.
run_session() {
  exec ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=10 \
    "$target" "set -- $*; $remote"
}
case "$1" in
  futunn-p2)
    COPYFILE_DISABLE=1 tar -cf - -C "$(dirname "$0")/.." phase-1/futunn.mjs phase-3/futu.mjs | run_session "$@"
    exit $? ;;
  hicp-march|afre-q1)
    COPYFILE_DISABLE=1 tar -cf - -C "$(dirname "$0")" benchmark.mjs official.mjs | run_session "$@"
    exit $? ;;
  *) run_session "$@" < "$(dirname "$0")/$script" ;;
esac
