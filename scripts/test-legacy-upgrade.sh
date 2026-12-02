#!/usr/bin/env bash
# On Node 6 with Yarn Classic, upgrade a locked app from 1.0.1 to this checkout's tarball.
# scripts/test-legacy-upgrade.sh candidate.tgz /path/to/v1.0.1/yarn.lock
set -euo pipefail
archive="$(realpath "${1:?Path to the candidate tarball required}")"
lock="$(realpath "${2:?Path to the v1.0.1 yarn.lock required}")"
repo="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"

echo "Testing $(node -v), Yarn $(yarn --version)"
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 6 ]]
[[ "$(yarn --version)" == 1.* ]]
export YARN_IGNORE_ENGINES=false
# Yarn Classic caches file dependencies by path, including across runs.
hash="$(sha256sum "$archive" | cut -d' ' -f1)"
candidate="candidate-$hash.tgz"
cp "$archive" "$candidate"
tar -xzf "$candidate"
cmp "$repo/package.json" package/package.json

curl --fail --silent --show-error --location --retry 3 \
  https://registry.npmjs.org/ember-audio/-/ember-audio-1.0.1.tgz -o published.tgz
echo 'ad8e983f7f8cd02bfd22c3c2621289c258a750085250ceff278d02f7a5bb9131  published.tgz' | sha256sum --check

# Install the old CLI from the release lockfile to generate the host itself.
mkdir toolchain
cp "$repo/tests/consumer/legacy-package.json" toolchain/package.json
cp "$lock" toolchain/yarn.lock
(cd toolchain && yarn add --dev ember-audio@file:../published.tgz --non-interactive)
toolchain/node_modules/.bin/ember new consumer --skip-npm --skip-git --no-welcome
mv toolchain/{package.json,yarn.lock,node_modules} consumer/
cd consumer
mkdir -p tests/unit
cp "$repo/tests/consumer/upgrade.js" tests/unit/upgrade-test.js

run_browser() {
  local log="$work/$1.log"
  ./node_modules/.bin/ember test --test-port "${TEST_PORT:-7357}" | tee "$log"
  grep -Eq '^ok .*Packed addon upgrade: published API with sync observers$' "$log"
  grep -Eq '^ok .*Packed addon upgrade: sampler subclasses can compute their gain and pan$' "$log"
}

other_dependencies() {
  # Yarn Classic stores each package (including all its selectors) as a paragraph.
  # Compare the entire contents of every other stanza across the two installs.
  awk 'BEGIN { RS=""; ORS="\n\n" } !/^"ember-audio@file:/ { print }' yarn.lock
}

run_browser published
other_dependencies > "$work/published.lock"
yarn add --dev "ember-audio@file:../$candidate" --non-interactive
other_dependencies > "$work/candidate.lock"
diff -u "$work/published.lock" "$work/candidate.lock"

# Require a fresh install from the locked graph and compare the actual archive.
rm -rf node_modules
yarn install --offline --frozen-lockfile --non-interactive
diff -qr --exclude=node_modules "$work/package" node_modules/ember-audio
mkdir -p tests/unit/services tests/helpers
cp "$repo/tests/unit/services/audio-test.js" tests/unit/services/
cp "$repo/tests/helpers/wav.js" tests/helpers/
run_browser candidate
grep -Eq '^ok .*Unit \| Service \| audio: a beat track registers only when every sample can play$' "$work/candidate.log"
