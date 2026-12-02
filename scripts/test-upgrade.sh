#!/usr/bin/env bash
# Check a packed addon against the published 1.0.1 in the same generated app.
# Usage: scripts/test-upgrade.sh <ember-cli version> <ember major.minor> <tarball>
set -euo pipefail
cli="${1:?Ember CLI version required}"
runtime="${2:?Ember runtime major.minor required}"
source_archive="$(realpath "${3:?Path to the candidate tarball required}")"
repo="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# Yarn 1 can reuse a local tarball with the same basename and version. Give
# each build its own filename even when a developer rebuilds the same version.
digest="$(sha256sum "$source_archive" | cut -d ' ' -f 1)"
archive="$work/candidate-$digest.tgz"
cp "$source_archive" "$archive"
cd "$work"
npx --yes "ember-cli@$cli" new consumer --skip-npm --skip-git --no-welcome
cd consumer

# Exercise the app's real dependency resolver and keep its lockfile across the
# upgrade. The 3.8 blueprint predates Octane and can run the 2.18 runtime.
node - "$runtime" <<'JS'
const fs = require('fs');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const deps = pkg.devDependencies;
const runtime = process.argv[2];
deps['ember-source'] = '~' + runtime + '.0';
delete deps['ember-fetch'];
if (parseInt(runtime, 10) < 5) {
  pkg.resolutions = Object.assign({}, pkg.resolutions, { testem: '3.10.1' });
}
if (runtime === '2.18') {
  delete deps['ember-data'];
  delete deps['ember-ajax'];
  deps['ember-qunit'] = '^4.2.0';
}
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
JS

# Latest transitive build tools reject old Node engines, as on published 1.0.1.
install=(yarn add --dev --non-interactive --ignore-engines)
"${install[@]}" ember-audio@1.0.1
test "$(node -p "require('ember-audio/package.json').version")" = 1.0.1
host_version="$(node -p "require('ember-source/package.json').version")"
[[ "$host_version" == "$runtime".* ]]
echo "Testing Ember $host_version, Ember CLI $(node -p "require('ember-cli/package.json').version"), Node $(node -v)"
mkdir -p tests/unit
cp "$repo/tests/consumer/upgrade.js" tests/unit/upgrade-test.js

run_browser() {
  local stage="$1" mode="$2" log="$work/$1-$2.log"
  local port="${TEST_PORT:-7357}"
  if [[ "$runtime" == 2.18 ]]; then
    unset EMBER_OPTIONAL_FEATURES
  elif [[ "$mode" == async ]]; then
    export EMBER_OPTIONAL_FEATURES='{"default-async-observers":true}'
  else
    export EMBER_OPTIONAL_FEATURES='{"default-async-observers":false}'
  fi
  if [[ -f vite.config.mjs ]]; then
    ./node_modules/.bin/vite build --mode development
    ./node_modules/.bin/testem ci --port "$port" | tee "$log"
  else
    ./node_modules/.bin/ember test --test-port "$port" | tee "$log"
  fi
  grep -Eq "^ok .*Packed addon upgrade: published API with $mode observers" "$log"
  if [[ "$stage" == candidate ]]; then
    grep -Eq '^ok .*Unit \| Real audio: a reclaimed shared bus keeps its output after idle owners release it$' "$log"
    grep -Eq '^ok .*Unit \| App re-exports:' "$log"
    grep -Eq '^ok .*Unit \| Service \| audio:' "$log"
  fi
}

mode=async
if [[ "$runtime" == 2.18 ]]; then mode=sync; fi
run_browser published "$mode"
"${install[@]}" "ember-audio@file:$archive"
test "$(node -p "require('ember-source/package.json').version")" = "$host_version"
mkdir "$work/unpacked"
tar -xzf "$archive" -C "$work/unpacked"
diff -qr --exclude=node_modules "$work/unpacked/package" node_modules/ember-audio

# These regression tests run through the package's public imports in the host.
mkdir -p tests/unit/services tests/helpers
sed "s@from 'dummy/@from 'consumer/@g" "$repo/tests/unit/app-reexports-test.js" > tests/unit/app-reexports-test.js
cp "$repo/tests/unit/real-audio-test.js" tests/unit/
cp "$repo/tests/unit/services/audio-test.js" tests/unit/services/
cp "$repo/tests/helpers/wav.js" tests/helpers/
run_browser candidate "$mode"
if [[ "$mode" == async ]]; then run_browser candidate sync; fi
