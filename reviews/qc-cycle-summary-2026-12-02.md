# December 2 release-line QC

**Closed December 2. All 14 findings were fixed and verified, including the three release blockers.** Re-review reopened fic and agl on both candidates. Their second fix round passed independent code review and the release matrices on beta `fa58d2a` and stable `6bf23ee`.

The [review](2026-12-02-deep-review.md) and [approved implementation decisions](../docs/plans/2026-12-02-release-qc-design.md) at `4e97950` define the 14 findings in this cycle. Beta started at `origin/master` `2e9ba88` and stable at `origin/v1` `b96ba8c`. The main checkout stayed on master. The [approved re-review addendum](../docs/plans/2026-12-02-release-qc-design.md#re-review-addendum-2026-12-02--fic-and-agl-reopened) at `9b4c579` governs the two reopened findings.

| Bead | Priority | Line | Verification |
| --- | --- | --- | --- |
| hqj | P1 | Beta | Failed and late decodes left no new member keys. The retry fetched new.wav and good.wav, and the first hit played the new 0.2-second buffer. Prior registrations, initially cached members, concurrent winners and same-name completion order have separate assertions. |
| ll5 | P1 | Both | From frame 1024, playIn and playAt both rendered 0, 1, 0 at frames 1792, 2304, 2816. Immediate and past-onset controls, linear and exponential ramps, endpoint-only ramps, native merged timelines, and live fader edits passed. At frame 2304, private fades rendered 0.375 and the shared fade rendered 0. The A/B/A round-robin retained the first A’s fade. |
| fic | P1 | Both | Two queued voices rendered 0, 1, 2, 1, 0 without a mute and five zeroes with one inserted at the first hop. A changing buffer verified both positions after unmuting. Additional renders checked per-voice insertion times, successive private effects feeding a shared mute, live distortion changes and independently owned bus output. The reopened mix ownership renders are below. |
| 3va | P2 | Both | The original four-to-two resize stopped scheduling step four. On an eight-to-four resize, all-beat offsets were 0, 0.5, 1 and 1.5 seconds, and only the active first beat played at 0. The identical active seventh Beat returned at three seconds after regrowth. Four newly allocated steps were inactive. |
| agl | P2 | Both | Duration changed from 100 to 35 on retained, restored and newly allocated Beats. The reopened tests also verified held references and the next indicator reset before a second read of the beat list. Both changelogs describe the shorter playable range, out-of-range lookup and restoration. |
| epk | P2 | Both | Destroying an active Beat before its scheduled indicator started, and a rest before its indicator reset, reproduced Ember assertions at baseline. Both cases passed after cancellation of Beat-owned timers. |
| ytu | P2 | Both | Two Ember owners with the same sampler name kept independent lookups and eviction. Each of the five registers belongs to its service instance. |
| 362 | P2 | Both | Fresh Sound and Oscillator objects could stop before play without leaving a stale timer. Directly started native sources still received stop. A future source stopped before onset rendered silence and emitted ended. Invalid times and unrelated errors propagated. |
| 2u5 | P3 | Both | The partial font’s original note objects sorted as C4, Db4, A4. A reversed 88-key piano sorted in ascending order. |
| dov | P3 | Beta | The original centered fallback leaked 0.000191778 from right to left. Both isolated stereo inputs passed the 0.000001 threshold after the curve change. Existing mono and stereo pan sweeps passed. |
| aqn | P3 | Both | Removing the new-owner clear in isolated copies of both the baseline and the finished candidate made the independent bus probe silent. The intact re-claim path rendered 0.25 after both idle owners released. |
| bkd | P3 | Beta | An independent connection heard the removed oscillator before the scheduled stop and silence afterward. Disabling saved-source stop targeting failed this assertion on both the baseline and the finished beta candidate. |
| 67z | P3 | Beta | The archived 7.4 candidate log contained real-audio tests but zero named re-claim passes. The packed script now requires the specific public-API teardown result from the candidate in every applicable observer mode. |
| awe | P3 | Stable | Omitting Real audio previously passed the locked gate with 251 total checks. Repeating the exclusion during QC gave Testem 268 passing checks. The gate rejected 151 unit passes against the 184 declared at that point. A full run must also include the named re-claim and requested observer-mode results. |

## Reopened findings

Chrome 158 ran the new tests against the unmodified implementations at beta `6458315` and stable `d778def`. All 13 fic witnesses failed on each. The private-prefix controls passed. The failed-start test kept its previous stop target and the destroyed sound released its final bus claim on both baselines. All existing tests passed. Before the beta run, a frozen-lockfile reinstall replaced the leftover ember-try installation and resolved Ember 4.10.0 on Node 18.20.4.

The two baselines produced identical samples. Eight independent [native Web Audio tests](probes/2026-12-02-fic-agl/native-route-reference-test.js) confirmed every derived value in the addendum. To reproduce the native measurements, copy that file into beta’s `tests/unit` and run `npx ember test --filter 'Native route reference'`.

| Route or edit | Frames | Before, both candidates | After, both lines |
| --- | --- | --- | --- |
| Two plays through a downstream private gain | 256, 1024, 2048 | 2, 4, 4 | 1, 2, 2 |
| Three plays through that gain | 256, 768, 2048 | 3, 6, 9 | 1, 2, 3 |
| Insert the private gain while two voices sound | 512, 2048 | 2, 4 | 2, 2 |
| Disjoint hits with a downstream onset step | 256, 768, 1280 | 1.5, 0, 1 | 1, 0, 0.5 |
| Private step, shared gain, private effect | 256, 768, 1280, 1792 | 2, 4, 3, 2 | 1, 2, 1.5, 1 |
| Newest voice ends first | 256, 768, 2048 | 0.75, 1.5, 0.75 | 0.5, 1, 0.5 |
| Handover between delays, first and last sample of each burst | 1024, 1151, 3072, 3199 | 1, 1, 2, 2 | 1, 1, 1, 1 |
| Insert a shared half-gain ahead of private nodes, then remove it | 256, 768, 2048 | 2, 2, 2 | 2, 1, 2 |
| Remove the first shared node | 512, 2048 | 1.5, 0.75 | 1, 0.75 |
| Two voices feed U, a third feeds V, then the middle voice ends | 512, 2048 | 2.5, 1.75 | 2, 1.5 |
| Return to an old path node after inserting a mute | 256, 2560 | 4, 2 | 2, 0 |
| Destroy while two voices share a bus with a 0.25 probe | 512, 1536, 3072 | 4.25, 2.25, 0 | 2.25, 1.25, 0 |
| Failed future start, mute insertion, scheduled stop with a separate 0.25 tap | 512, 1536, 2560 | 1.25, 1.25, 0 | 1.25, 0.25, 0 |

The private-before-shared controls stayed at 1, 2, 2 for overlapping hits and 0.5, 0, 0.5 for disjoint hits. The beta README now places per-hit shaping before the first shared node. The known path limitation still applies when another sound continuously feeds a bus that a per-play path has left behind.

For agl, the five unit witnesses failed on both candidates and the template-order witness also failed on beta. A held Beat and its rendered duration stayed at 100. The fixes updated visible and hidden Beats synchronously to 35, armed both indicator resets for 35 ms, and updated held Beats after a batched duration and length change. A destroyed Beat did not interrupt propagation to its sibling. Track teardown removed the observer. On Ember 3.13 and later, an app that removes a BeatTrack from the service should destroy the track when finished with it, so Ember can release its synchronous observer.

Independent code review covered both final diffs. Four additional regression tests exercise a fresh bus claim after an old tail was physically cut, a repeated delay Connection in a feedback loop, replacement of a standing source after a failed start, and an invalid cross-context edit with existing app wiring. The reviewer verified the corrections and approved both release lines.

## Compatibility runs after re-review

| Candidate | Toolchain and checks | Result |
| --- | --- | --- |
| Beta `fa58d2a` | Node 18.20.4, `npx eslint .`, `npm run test:ember`, locked Ember 4.10.0 | Lint clean. All 225 Chrome tests passed both before ember-try and after restoring the frozen lockfile and confirming Ember 4.10.0. |
| Beta `fa58d2a` | `npx ember try:each` on 3.8, 3.12, 3.16, 3.20, 3.24, 3.28, 4.4, 4.8, 4.12 and classic | All ten scenarios passed 225 tests each. |
| Beta packed consumer | `scripts/test-upgrade.sh` upgraded published 1.0.1 to the same local tarball in six generated apps. Node 18.20.4 for Ember 2.18.3, 3.28.12, 4.12.4. Node 22.23.4 for 5.12.0 and 6.12.1. Node 24.21.0 for 7.4.2. | All six upgrades passed. The candidate passed 60 checks in 2.18 sync and 50 checks in each of the other ten sync/async runs. All eleven ran the named bus re-claim witness. |
| Stable `6bf23ee` | Node 8.17.0, `scripts/test-ember.sh` with no argument, then `2.18` and `3.24` | 337 checks passed in each of four runs. Locked 3.8.0-beta.1 and 2.18.3 used sync observers. 3.24.7 passed with sync and async observers. |

The package came from a clean archive of beta commit `fa58d2a`. Its SHA-256 was `40ddfa65461c949c5792f83df8f1d6cf6be8cad2a0b8ff7a5671bc1ad5ec259a`. Stable and packed counts include the harness checks.

## Release scope

The implementation branches are [beta](https://github.com/sethbrasile/ember-audio/tree/pending/dec2-release-qc-beta) and [v1](https://github.com/sethbrasile/ember-audio/tree/pending/dec2-release-qc-v1). Package publication and release-line merges were outside this verification. The existing template-lint backlog, beads 70l, alm and fda, and the v1 panner backport were excluded.
