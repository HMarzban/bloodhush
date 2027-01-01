#!/usr/bin/env bash
# The built Linux app without a desktop: open it twice, kill it, ask it as another user, quit it.
#   bash tests/linux/check.sh out/bloodhush     (from the repository root; the other user needs sudo without a password)
set -u
app=$(realpath "$1")
dir=$(mktemp -d)
pid=
failed=0
trap '[ -n "$pid" ] && kill -9 "$pid" 2>/dev/null; rm -rf "$dir"' EXIT

mkdir "$dir/bin" "$dir/home"
printf '#!/bin/sh\necho "$1" >> "%s/opened"\n' "$dir" > "$dir/bin/xdg-open"
chmod +x "$dir/bin/xdg-open"
touch "$dir/opened"
export HOME="$dir/home" PATH="$dir/bin:$PATH"
unset XDG_DATA_HOME XDG_CACHE_HOME XDG_CONFIG_HOME

check() { # what, command...
  local what=$1; shift
  if "$@"; then echo "ok   $what"; else echo "FAIL $what"; failed=1; return 1; fi
}
opened() { sed -n "$1p" "$dir/opened"; }
# Waits until the browser was asked for the n-th time
wait_opened() { for _ in $(seq 100); do [ -n "$(opened "$1")" ] && return 0; sleep 0.1; done; return 1; }
start() { "$app" >> "$dir/log" 2>&1 & pid=$!; }
ask() { "${@:2}" curl -s -m 5 -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$1\",\"params\":{}}" "${page%/index.html}/rpc"; }
ended() { for _ in $(seq 50); do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.1; done; return 1; }

start
check "the first start opens its page" wait_opened 1
page=$(opened 1)
second=$("$app" 2>&1); rc=$?
check "the second start says so and ends well" test "$rc" = 0 -a "$second" = "bloodhush: already running, opening $page"
check "and opens the same page" wait_opened 2
check "at the same address" test "$(opened 2)" = "$page"
check "while the first one runs on" kill -0 "$pid"

kill -9 "$pid"; wait "$pid" 2>/dev/null
start
check "after a crash it starts again" wait_opened 3
check "at the address that an open page knows" test "$(opened 3)" = "$page"

check "its own user may read the state" grep -q '"history"' <<< "$(ask state.getSnapshot)"
if sudo -n -u nobody true 2>/dev/null; then
  check "another user of the computer may not" grep -q "another user" <<< "$(ask state.getSnapshot sudo -n -u nobody)"
  ask app.quit sudo -n -u nobody > /dev/null
  sleep 0.5
  check "and cannot quit it" kill -0 "$pid"
else
  echo "skip another user: no sudo without a password"
fi

ask app.quit > /dev/null
check "Quit ends it" ended && pid=

[ "$failed" = 0 ] || cat "$dir/log"
exit "$failed"
