---
status: final
mode: pre-delivery
scope: audio routing, lifecycle, loading and behavioral compatibility on master and v1
verdict: NOT READY
blocking: 3
findings: 14
---

# Ember Audio release-line review · 2026-12-02

**NOT READY within the reviewed scope.** The highest priorities are a failed sampler retry on master and two audible routing and scheduling defects on both lines. The latter two also reproduce on stable. The review does not attribute those older behaviors to the recent merges.

## Revisions and test evidence

- GitHub and local revisions matched. Master was 395ade5728482061f811b310fb4e1588a108c90a (#74), with #73 merged. Stable was 9745e2d805c9d639561295994616234a665aabf7 (#75), reviewed in a detached worktree off origin/v1.
- Master on Node 18.20.4 passed 171 local Chrome tests on Ember 4.10.0 and JavaScript lint. All ten local ember-try scenarios on Node 18.20.4 passed 171 tests each, spanning 3.8–4.12 plus classic. Six separate packed-upgrade CI jobs passed on 2.18, 3.28, 4.12, 5.12, 6.12 and 7.4. The 7.4 job recorded 43 candidate passes in each observer mode. [Master CI](https://github.com/sethbrasile/ember-audio/actions/runs/46924457237)
- Stable on Node 8.17.0 passed 284 Testem checks per run on the locked 3.8.0-beta.1, 2.18.3 and 3.24.7. The last ran in both observer modes. These totals include lint and harness checks.
- Additional witnesses used Chrome OfflineAudioContext, source mutations in temporary copies, compiled-addon browser probes, and controlled loader inputs on Ember 2.18.2. The panner comparison forced the fallback in Chrome. No claim is made about a physical Safari device.
- The HTTP status test now compares the same WAV served as 200 and 404. The beat-track replacement test separately asserts the sample on the returned track and the replacement in the register. The destroyed-Track test failed when the onended guard or scheduled-stop timer guard was removed.
- Approved Dec 1 voice policy applies to both lines. Running and future voices retain their claims, new owners clear pending disconnects, untrackable voices and effect tails can play out, and a never-ending voice may keep a link indefinitely. 70l, alm, fda, the 1q1 stable backport and changelog PRs were excluded.

## Ranked findings

### 1. A failed sampler load leaves sample keys that corrupt a retry · ember-audio-hqj

**High · master · product**. addon/services/audio.js:267,583,738 and tests/unit/services/audio-test.js:245 (master).

Load [old.wav, missing.wav] as kit, then retry [new.wav, good.wav] under kit. The first result is undefined, but kit0 remains old.wav. The retry uses old.wav and never fetches new.wav. The existing test asserts absence of the sampler, leaving the public sound register unchecked.

Stage newly decoded members until all succeed. Assert that kit0 is absent after failure, a pre-existing cached member survives, and the retry plays new.wav. This completes the no-registration decision in c5u without changing the undefined return.

### 2. Scheduled voices run their automation before their start time · ember-audio-ll5

**High · both · product**. addon/mixins/playable.js:195 (both), addon/mixins/connectable.js:385 (master), :373 (v1).

At 44.1 kHz, give a constant-one sound a gain step to zero 512 frames after play, then call playAt(1024/44100). Frames 768, 1280 and 1792 render 0,0,0 on both lines. The middle frame should be 1. The immediate-play envelope test cannot distinguish the two clock origins.

Anchor play-time automation to the scheduled source start. Check both playAt and playIn against an immediate-play control, retaining route-edit behavior.

### 3. An older overlapping voice bypasses an effect inserted at the start of the route · ember-audio-fic

**High · both · product**. addon/mixins/connectable.js:318 (master), :309 (v1).

Queue constant-one voices at frames 256 and 512, stopping at 3072 and 2048. Then insert a zero-gain connection at index 1. At frames 128, 384, 768, 2304 and 3328 both lines render 0,1,1,1,0. All five frames should be silent. Only the newest source picks up the mute.

Keep earlier sources connected across replay as approved on Dec 1. When the app subsequently changes the first hop, apply the edit to each unfinished source. Verify the mute and unmute while voices overlap.

### 4. Shortening a BeatTrack still schedules removed beats · ember-audio-3va

**Medium · both · product**. addon/classes/beat-track.js:61,75 (master), :62,76 (v1).

Activate steps 1 and 4 of a four-step track, shrink numBeats to 2 and call playActiveBeats(120). The exposed array still has four beats and the scheduler emits at 0 and 1.5 seconds. The resize test inspects only the active flags of a retained prefix.

Limit the returned and scheduled beats to numBeats while preserving the identities and active flags of retained beats. Assert both length and the emitted offsets after shrinking.

### 5. Beat timers call Ember.set after destruction · ember-audio-epk

**Medium · both · product**. addon/classes/beat.js:98,174,186 (master), :99,175,187 (v1).

Schedule Beat.playIn(0.01), then destroy the Beat in an Ember run loop. Chrome reports an uncaught assertion setting isPlaying on the destroyed object. Playing an inactive rest and destroying it before its duration expires also asserts on currentTimeIsPlaying. Reproduced in both compiled addons.

Cancel or guard both Beat start and reset callbacks on destruction. Cover an active beat and a rest. This concerns Beat UI timers, independently of Playable voice-registry work in 70l.

### 6. Separate audio service instances can return and evict each other's sounds · ember-audio-ytu

**Medium · both · product**. addon/services/audio.js:113 (master), :105 (v1), and the four following register declarations.

Load a nonempty sampler through service A. A separately created service B returns that same sampler by name. Removing it through B also removes it from A. Both lines allocate the five Maps on the service definition, which shares them across Ember owners.

Give each service instance its own registers. Verify identical names in separate owners are isolated while each owner retains its own cache.

### 7. Stopping a fresh Sound or Oscillator throws InvalidStateError · ember-audio-362

**Medium · both · product**. addon/mixins/playable.js:162,166 (both).

Construct a Sound or Oscillator with a real OfflineAudioContext and call stop() before any play. Both public classes throw because the eagerly allocated source has never been started. The current mixin doubles accept this stop.

Make an idle addon-owned sound safe to stop and keep cancellation of already scheduled future voices working. Preserve the mixin contract for consumers that supply a started source.

### 8. Changing BeatTrack.duration leaves existing beats on the old timing · ember-audio-agl

**Medium · both · product**. addon/classes/beat-track.js:66,75 (master), :67,76 (v1).

Read the four beats at duration 100, set duration to 35, then grow to five beats. Both lines expose durations [100,100,100,100,35], giving steps in one track different indicator times.

Refresh duration on retained beats when the track duration changes while preserving active state and identity. Test already-created and newly added steps.

### 9. A partial soundfont exposes its notes in the wrong piano order · ember-audio-2u5

**Low · both · product**. addon/utils/note-methods.js:35,64 (both), addon/services/audio.js:811 (master), :738 (v1).

sortNotes([A4,C4,Db4]) returns [A4,C4,Db4] on both lines. Ascending piano order is [C4,Db4,A4]. The master asFont fixture contains exactly those notes but checks lookup and size only. Playback by identifier still works.

Sort by octave and chromatic pitch, retaining note objects. Assert ordering on a partial single octave as well as a full piano.

### 10. Centered fallback panner leaks a right-only signal into the left channel · ember-audio-dov

**Low · master · product**. addon/utils/stereo-panner-node.js:39,64,69 and tests/unit/utils/stereo-panner-node-test.js:56 (master).

At pan 0 with stereo input [0,1], Chrome OfflineAudioContext measures left 0.000191778, approximately −74.3 dBFS. Native measures 6.12e-17. The even-length coefficient table interpolates across the change in slope at zero. The current tolerance of 0.001 accepts this.

Represent zero exactly in the stereo transfer curves and test center channel isolation below 1e-6. Preserve the established mono path. This is distinct from the tracked v1 mixing backport.

### 11. Teardown tests pass when a new owner fails to clear the pending disconnect · ember-audio-aqn

**Low · both · test**. tests/unit/mixins/connectable-test.js:392 and addon/mixins/connectable.js:328 (master), tests/unit/real-audio-test.js:578 and addon/mixins/connectable.js:319 (v1).

Removing only the clear of disconnectWanted leaves all eight merged teardown tests green on both lines. With A and B sharing a bus, remove then re-add B's destination before A releases. Destroy both idle sounds and render a separate bus probe. Shipped code renders 0.25, the mutation renders 0.

Test re-claim while a disconnect is pending, before the previous owner releases, and measure a separate bus source. The shipped implementation honors the approved Dec 1 rule.

### 12. Removed-source oscillator test also passes when stop never reaches the source · ember-audio-bkd

**Low · master · test**. tests/unit/mixins/connectable-test.js:254 (master). Stable has a stronger witness in tests/unit/real-audio-test.js:419.

The test removes audioSource before calling stop and reads only the disconnected route. Clearing _lastStartedSource after removal left all samples silent while the saved oscillator produced no ended event. The same assertion passes.

Monitor the original oscillator independently as stable does, or assert its ended event. A disabled stop call must fail the regression test.

### 13. Consumer compatibility jobs omit the new shared-link teardown tests · ember-audio-67z

**Low · master · gate**. scripts/test-upgrade.sh:83 and tests/unit/mixins/connectable-test.js:281 (master).

The candidate consumers copy real-audio, service and app-export tests. The eight teardown cases live in connectable-test.js. The Ember 7.4 job passed 43 tests in each candidate mode with none of the teardown cases. The same copy list is used for 2.18, 5.12 and 6.12, outside the local ember-try range.

Run a public-API shared-bus teardown witness in the packed consumer suites and verify its named result. Keep the existing observer-mode and published-package checks.

### 14. Compatibility test count accepts a run missing the real-audio suite · ember-audio-awe

**Low · v1 · gate**. scripts/checked-run.sh:7,21 and scripts/test-ember.sh (v1).

With the normal declared-tests floor of 164 and sync observer witness, run checked_run against the locked suite with the QUnit filter !Unit | Real audio. It returned success with 251 passes. The full run has 284. The check counts framework and lint results, including 95 ESLint checks, toward a floor derived only from unit tests.

Count relevant unit passes and require the named audio modules or representative tests. Exercise the guard with a deliberately missing audio module and verify it fails.

## Verification and triage

The first three findings block the affected release behaviors. The remaining product findings are reproducible secondary issues. The four test and gate findings describe missing evidence and carry no separate release block. There were no critical findings, competing design recommendations, or prior review entries in the review directory.

## Structural patterns

**BeatTrack reuses children without reconciling them with the track settings.** Findings 4 and 8 share the same cache of Beat instances. Each recomputation appends new children and returns every old child untouched. Reconcile the visible list and retained children's duration in the same operation, with a regression test that changes length in both directions and preserves active state. The existing WeakMap and computed property can support this change. First appearance in this review history.

## Proposed action plan

- Reproduce findings 1–3 independently in the owning release lines and use the listed output samples and retry URLs as acceptance criteria. The first-hop change must preserve overlapping voices on ordinary replay and the Dec 1 rules for destroy and effect tails.
- Address BeatTrack reconciliation (4 and 8) together. Beat timer teardown (5) has its own witness. Preserve active state, Beat identity for retained steps and the existing distinction between an audible beat and a rest.
- Handle service register isolation (6), idle stop (7), note order (9) and panner center isolation (10) as independent issues. Retain same-owner cache behavior, scheduled cancellation, note identity and legacy mono behavior respectively.
- Strengthen the four verification checks (11–14) with the respective negative controls. The live implementation of the approved clear-on-new-owner rule already produces the expected output.

## Source inventory

Paths below are relative to each release tree. Directory braces list the specific files inspected.

- Both releases — addon/mixins/{playable,connectable,musical-identity}.js, addon/classes/{beat,beat-track,connection,font,layered-sound,note,oscillator,sampled-note,sampler,sound,track}.js, addon/services/audio.js, addon/utils/{array-methods,decode-base64,note-methods,stereo-panner-node,zeroify}.js, tests/unit/real-audio-test.js, tests/unit/classes/{beat,beat-track,font,sampler,track}-test.js, tests/unit/mixins/{connectable,playable}-test.js, tests/unit/utils/stereo-panner-node-test.js, tests/unit/services/audio-test.js, package.json, testem.js, .github/workflows/ci.yml.
- Master — addon/utils/create-time-object.js, tests/unit/utils/note-methods-test.js, tests/helpers/context-mock.js, tests/consumer/upgrade.js, tests/dummy/config/{ember-try,environment,targets}.js, tests/dummy/app/controllers/{timing/drum-machine,synthesis/drum-kit}.js, tests/dummy/app/templates/synthesis/drum-kit.hbs, tests/test-helper.js, scripts/test-upgrade.sh, README.md, CONTRIBUTING.md, docs/plans/{2026-11-20-issue-64,2026-12-01-ivi-voice-ownership}.md.
- Stable — scripts/{test-ember,test-consumer,checked-run}.sh and tests/unit/observer-mode-test.js.

## Review record

Three parallel reviewers covered routing and voice ownership, loading and cache ordering, and panner fidelity. The lead inspected playback classes and compatibility checks, reviewed the code for each finding, and verified witnesses or independently replayed probes.

Seth approved the reviewer split and retained the ranked findings at the live checkpoint. All 14 beads were read back and verified in the local tracker. The tracker has no configured Dolt remote or tracked JSONL snapshot. The report records each ID, release line, witness and acceptance criterion.

The review counted 19 candidate observations, including four duplicates and one refuted test-gap hypothesis about the destroyed Track. All 14 retained findings received code and witness checks. No measured token total was available. BeatTrack child reconciliation has one recorded appearance.
