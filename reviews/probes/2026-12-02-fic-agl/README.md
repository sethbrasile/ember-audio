# Probes for the reopened fic and agl findings · 2026-12-02

These two files reproduce the findings that the December 2 re-review reopened. They are witnesses, not regression tests. The fix session turns them into named tests.

To run them, copy `zz-probe-test.js` to `tests/unit/` and `zz-probe-render-test.js` to `tests/integration/` in a worktree of the line under test, then run `npx ember test --filter ZZPROBE` (Chrome, Node 18.20.4 on beta).

## Results as measured (Chrome 158, Ember 4.10)

| Probe | Master `2e9ba88` | Beta `6458315` |
| --- | --- | --- |
| replay: shared gain upstream of a per-play node, frames 256, 1024, 2048 | 1, 2, 2 | 2, 4, 4 |
| replay ×3, same chain, one sample after each onset | 1, 2, 3 | 3, 6, 9 |
| edit: per-play node inserted after the shared gain while two voices play, frame 2048 | 2 | 4 |
| control: per-play node before the shared gain | 1, 2, 2 | 1, 2, 2 |
| agl: a held beat after `set('duration', 35)` | 100 | 100 |
| agl render: beat duration read before `{{#each track.beats}}` | not run | stays 100 |

The master column and the beta render row come from saved test logs. The other beta numbers were recorded in the re-review. Stable `d778def` carries the same routing code as beta and was not run separately.
