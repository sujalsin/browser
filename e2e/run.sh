#!/bin/bash
# Runs the end-to-end tests against the built app (npm run build first).
#   e2e/run.sh            all of them
#   e2e/run.sh windows    one of them
# On Linux they run in a virtual display; on a Mac they open real windows for a minute.
cd "$(dirname "$0")/.."
ELECTRON=node_modules/electron/dist/electron
[ -x "$ELECTRON" ] || ELECTRON="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
node e2e/server.cjs & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1
FAILED=0
for test in ${@:-windows loading}; do
  PROFILE=$(mktemp -d)
  # nosuch.test stands for a name that cannot be looked up.
  CMD=("$ELECTRON" "e2e/$test.cjs" --no-sandbox "--user-data-dir=$PROFILE" "--host-resolver-rules=MAP nosuch.test ~NOTFOUND")
  if command -v xvfb-run >/dev/null; then CMD=(xvfb-run -a -s "-screen 0 1440x900x24" "${CMD[@]}"); fi
  echo "== $test"
  no_proxy=localhost,127.0.0.1,nosuch.test NO_PROXY=localhost,127.0.0.1,nosuch.test timeout -s KILL 240 "${CMD[@]}" 2>/dev/null | grep --line-buffered -E "^T |^ALL PASS|^FAILED" | sed -u 's/^T //'
  [ "${PIPESTATUS[0]}" = "0" ] || FAILED=1
  rm -rf "$PROFILE"
done
exit $FAILED
