# December 2 release-line QC

**Closed December 2. All 14 findings were fixed and verified, including the three release blockers.** One fix round and a targeted verification pass covered 10 product findings and four test or gate findings.

The [review](2026-12-02-deep-review.md) and [approved implementation decisions](../docs/plans/2026-12-02-release-qc-design.md) at `4e97950` define the 14 findings in this cycle. Beta started at `origin/master` `2e9ba88` and stable at `origin/v1` `b96ba8c`. The main checkout stayed on master.

| Bead | Priority | Line | Verification |
| --- | --- | --- | --- |
| hqj | P1 | Beta | Failed and late decodes left no new member keys. The retry fetched new.wav and good.wav, and the first hit played the new 0.2-second buffer. Prior registrations, initially cached members, concurrent winners and same-name completion order have separate assertions. |
| ll5 | P1 | Both | From frame 1024, playIn and playAt both rendered 0, 1, 0 at frames 1792, 2304, 2816. Immediate and past-onset controls, linear and exponential ramps, endpoint-only ramps, native merged timelines, and live fader edits passed. At frame 2304, private fades rendered 0.375 and the shared fade rendered 0. The A/B/A round-robin retained the first A’s fade. |
| fic | P1 | Both | Two queued voices rendered 0, 1, 2, 1, 0 without a mute and five zeroes with one inserted at the first hop. A changing buffer verified both positions after unmuting. Additional renders checked per-voice insertion times, successive private effects feeding a shared mute, live distortion changes and independently owned bus output. |
| 3va | P2 | Both | The original four-to-two resize stopped scheduling step four. On an eight-to-four resize, all-beat offsets were 0, 0.5, 1 and 1.5 seconds, and only the active first beat played at 0. The identical active seventh Beat returned at three seconds after regrowth. Four newly allocated steps were inactive. |
| agl | P2 | Both | Duration changed from 100 to 35 on retained, restored and newly allocated Beats. Both changelogs describe the shorter playable range, out-of-range lookup and restoration. |
| epk | P2 | Both | Destroying an active Beat before its scheduled indicator started, and a rest before its indicator reset, reproduced Ember assertions at baseline. Both cases passed after cancellation of Beat-owned timers. |
| ytu | P2 | Both | Two Ember owners with the same sampler name kept independent lookups and eviction. Each of the five registers belongs to its service instance. |
| 362 | P2 | Both | Fresh Sound and Oscillator objects could stop before play without leaving a stale timer. Directly started native sources still received stop. A future source stopped before onset rendered silence and emitted ended. Invalid times and unrelated errors propagated. |
| 2u5 | P3 | Both | The partial font’s original note objects sorted as C4, Db4, A4. A reversed 88-key piano sorted in ascending order. |
| dov | P3 | Beta | The original centered fallback leaked 0.000191778 from right to left. Both isolated stereo inputs passed the 0.000001 threshold after the curve change. Existing mono and stereo pan sweeps passed. |
| aqn | P3 | Both | Removing the new-owner clear in isolated copies of both the baseline and the finished candidate made the independent bus probe silent. The intact re-claim path rendered 0.25 after both idle owners released. |
| bkd | P3 | Beta | An independent connection heard the removed oscillator before the scheduled stop and silence afterward. Disabling saved-source stop targeting failed this assertion on both the baseline and the finished beta candidate. |
| 67z | P3 | Beta | The archived 7.4 candidate log contained real-audio tests but zero named re-claim passes. The packed script now requires the specific public-API teardown result from the candidate in every applicable observer mode. |
| awe | P3 | Stable | Omitting Real audio previously passed the locked gate with 251 total checks. Repeating the exclusion during QC gave Testem 268 passing checks. The gate rejected 151 unit passes against the 184 declared at that point. A full run must also include the named re-claim and requested observer-mode results. |

## Compatibility runs

| Candidate | Toolchain and checks | Result |
| --- | --- | --- |
| Beta `6458315` | Node 18.20.4, JavaScript ESLint, addon tests on Ember 4.10.0 | Lint clean. 199 Chrome tests passed. |
| Beta `6458315` | Node 18.20.4, `npx ember try:each` on 3.8, 3.12, 3.16, 3.20, 3.24, 3.28, 4.4, 4.8, 4.12 and classic | All ten scenarios passed 199 tests each. |
| Beta package | Local `scripts/test-upgrade.sh` installed published 1.0.1 and then the same candidate tarball into each generated app. Node 18.20.4 for Ember 2.18.3, 3.28.12, 4.12.4, Node 22.23.4 for 5.12.0 and 6.12.1, Node 24.21.0 for 7.4.2. | All six upgrades passed. The candidate passed 60 checks in the 2.18 sync run and 50 checks in each of the other ten sync/async runs. All eleven included the named bus re-claim witness. |
| Stable `d778def` | Node 8.17.0, `scripts/test-ember.sh` with no argument, then `2.18` and `3.24` | 310 checks in each of four Chrome runs. Locked 3.8.0-beta.1 and 2.18.3 used sync observers. 3.24.7 passed with sync and async observers. |

The packed tarball came from the clean beta commit and had SHA-256 `59c253a8d5751f61f8a7f65313c182686527faff60f29d322978a081f8571d12`. Counts in the stable and packed rows include their harness checks.

## Release scope

The implementation branches are [beta](https://github.com/sethbrasile/ember-audio/tree/pending/dec2-release-qc-beta) and [v1](https://github.com/sethbrasile/ember-audio/tree/pending/dec2-release-qc-v1). Package publication and release-line merges were outside this verification. The existing template-lint backlog, beads 70l, alm and fda, and the v1 panner backport were excluded.
