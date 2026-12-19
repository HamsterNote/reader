#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

die() {
  printf 'FAIL: %s\n' "$*" >&2
  exit 1
}

for path in node_modules app/node_modules app/.expo; do
  if [[ -e "$path" || -L "$path" ]]; then
    die "Run from a fresh clone (found $path)."
  fi
done

printf 'Checkout: %s\nCommit: %s\nTime: %s\n' "$PWD" "$(git rev-parse HEAD)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf 'Before install: no node_modules, app/node_modules, or app/.expo\n'
uname -sm
node --version
yarn --version
printf '$ yarn install --frozen-lockfile\n'
yarn install --frozen-lockfile
printf '$ yarn build:webview\n'
yarn build:webview

# The root-only install must not create an app-local dependency tree or link.
printf '$ ls -la app/node_modules/\n'
if [[ -e app/node_modules || -L app/node_modules ]]; then
  ls -ld app/node_modules
  die 'Expected all dependencies in the root installation.'
fi
ls -la app/node_modules/ || :

scratch=$(mktemp -d)
expo_pid=
cleanup() {
  if [[ -n "$expo_pid" ]]; then
    if [[ "$(jobs -pr)" == "$expo_pid" ]]; then
      kill "$expo_pid" 2>/dev/null || :
    fi
    wait "$expo_pid" 2>/dev/null || :
    cat "$scratch/expo.log"
  fi
  rm -f "$scratch/expo.log" "$scratch/manifest.json" "$scratch/ios.bundle"
  rmdir "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

project_root=$(cd app && pwd -P)
# Expo URI-encodes the project root in the /status response header.
expected_status_root=$(node -p 'encodeURI(process.argv[1])' "$project_root")
port=$(node -e "
  const server = require('node:net').createServer()
  server.listen(0, '127.0.0.1', () => {
    console.log(server.address().port)
    server.close()
  })
")
base_url="http://127.0.0.1:$port"
printf '$ (cd app && CI=1 EXPO_OFFLINE=1 node ../node_modules/expo/bin/cli start --dev-client --localhost --port %s --max-workers 2)\n' "$port"
(
  cd "$project_root"
  export CI=1 EXPO_OFFLINE=1
  exec node ../node_modules/expo/bin/cli start --dev-client --localhost --port "$port" --max-workers 2
) > "$scratch/expo.log" 2>&1 &
expo_pid=$!

deadline=$((SECONDS + 120))
while :; do
  status_root=$(curl -fsS --noproxy '*' --max-time 2 -D - -o /dev/null "$base_url/status" 2>/dev/null |
    awk 'tolower($0) ~ /^x-react-native-project-root:/ {
      sub(/^[^:]*:[ \t]*/, "")
      sub(/[ \t\r]+$/, "")
      print
    }') || status_root=

  if kill -0 "$expo_pid" 2>/dev/null && (( SECONDS < deadline )); then
    [[ "$status_root" == "$expected_status_root" ]] && break
    sleep 1
    continue
  fi

  if [[ -n "$status_root" && "$status_root" != "$expected_status_root" ]]; then
    die "Port $port is occupied by another checkout ($status_root). Expected $expected_status_root."
  fi
  kill -0 "$expo_pid" 2>/dev/null || die 'Expo exited before Metro was ready.'
  die 'Timed out waiting for Metro.'
done
printf 'Metro project root: %s\n' "$project_root"

printf "\$ curl -H 'expo-platform: ios' -H 'Accept: application/expo+json,application/json' %s/\n" "$base_url"
manifest_status=$(curl -sS --noproxy '*' --max-time 30 -o "$scratch/manifest.json" \
  --write-out '%{http_code}' -H 'expo-platform: ios' \
  -H 'Accept: application/expo+json,application/json' "$base_url/")
printf 'Manifest HTTP %s\n' "$manifest_status"
cat "$scratch/manifest.json"
printf '\n'
[[ "$manifest_status" == 200 ]] || die 'Expected HTTP 200 from the iOS manifest.'

bundle_url=$(node -e '
  const { launchAsset } = require(process.argv[1])
  if (typeof launchAsset?.url !== "string" || launchAsset.url.includes("/../")) {
    throw new Error("Expected an iOS launchAsset.url without /../")
  }
  console.log(launchAsset.url)
' "$scratch/manifest.json")
printf '$ curl --path-as-is %s\n' "$bundle_url"
bundle_response=$(curl -sS --path-as-is --noproxy '*' --max-time 300 -o "$scratch/ios.bundle" \
  --write-out 'http_code=%{http_code}\ncontent-type=%{content_type}' "$bundle_url")
printf '%s\nBundle first 200 bytes:\n' "$bundle_response"
head -c 200 "$scratch/ios.bundle"
printf '\n'
[[ "$bundle_response" == $'http_code=200\ncontent-type=application/javascript' ||
   "$bundle_response" == $'http_code=200\ncontent-type=application/javascript;'* ]] ||
  die 'Expected an HTTP 200 JavaScript bundle.'
kill -0 "$expo_pid" 2>/dev/null || die 'Expo exited before validation completed.'
printf '%s\n' \
  'PASS A3: no app/node_modules or dependency symlink after installation' \
  'PASS A1: Expo started from a fresh clone and served the iOS manifest' \
  'PASS A2: launchAsset.url served a JavaScript bundle without /../' \
  'PASS A1–A3'
