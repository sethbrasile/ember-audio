# Shared by test-ember.sh and test-consumer.sh. Not meant to be run directly.

# A module that fails to load can leave the test run waiting forever.
limit() { if command -v timeout > /dev/null; then timeout 600 "$@"; else "$@"; fi; }

# The number of tests written out in a tests/unit folder. Tests made in a loop
# count once, so a run should pass at least this many.
declared_tests() { grep -rhE "^[[:space:]]*test\\(" "$1" | wc -l | tr -d ' '; }

# checked_run <sync|async> <fewest tests> <command...>
#
# Runs a test command and fails unless it passed, ran at least that many tests,
# and ran them with the observer mode that was asked for. A run can otherwise
# be green having loaded none of the tests, or having ignored the setting.
checked_run() {
  local mode="$1" fewest="$2" log passed
  shift 2
  log="$(mktemp)"

  limit "$@" 2>&1 | tee "$log"

  # The declaration floor comes from tests/unit. Testem also reports lint and
  # harness passes, and marks skipped tests as TAP ok with a SKIP directive.
  passed="$(awk '/^ok [0-9]+ .* - Unit \| / && !/ #[Ss][Kk][Ii][Pp]/ { n++ } END { print n+0 }' "$log")"
  if [ "${passed:-0}" -lt "$fewest" ]; then
    echo "Only ${passed:-0} unit tests passed; expected at least $fewest." >&2
    rm -f "$log"
    return 1
  fi
  if ! grep -q '^ok .* - Unit | Real audio: a reclaimed shared bus keeps its output after idle owners release it$' "$log"; then
    echo "Missing the real-audio shared bus check." >&2
    rm -f "$log"
    return 1
  fi
  if ! grep -q "^ok .* - Unit | Observer mode: observers are $mode by default in this run$" "$log"; then
    echo "This run did not use $mode observers." >&2
    rm -f "$log"
    return 1
  fi
  rm -f "$log"
}
