# Playback, routing and loader decisions for QC

This design accompanies the 2026-12-02 release-line review. Master is preparing 1.1.0-beta.1. Stable v1 is preparing 1.0.3. The review examined master 395ade5 and v1 9745e2d. The next tips, 2e9ba88 and b96ba8c respectively, add only CHANGELOG.md. Start changes from the current remote tips and carry this design into the fix branches as needed.

## Existing contracts

- One play starts one physical source. Only a successful start enters the voice registry. A replay can overlap earlier and future-scheduled plays. Keep the most recently started source addressable by stop after a route edit.
- The approved Dec 1 voice-ownership design keeps a destroyed sound's link claims until its last observable voice ends. An idle destroy preserves effect tails. A recorded removal can disconnect on final release, and a new claim clears that removal. Sources with no ended listener retain the existing fallback. See docs/plans/2026-12-01-ivi-voice-ownership.md on master.
- hqj concerns master's failed sampler retry. Both release lines have the other five planning beads. Public API changes outside the decisions below require separate consideration.

## Scheduled envelopes · ll5 · both lines

Seth accepted the compatibility recommendation on Dec 2. Keep the existing gain connection shared. For immediate hits on both lines, a factory-backed gain connection with `createdOnPlay: true` ahead of the shared gain gives each hit its own envelope. Future-scheduled hits need the clock fix below. Document the recipe on beta once both cases pass. A dedicated sampler-envelope API is separate feature work.

A polyphonic sampler usually articulates each note independently and gives the player a volume control over the result. Ableton Simpler describes a voice with its own processing and defaults to polyphony in Classic mode. Tone.js Sampler constructs a buffer source with attack and release per trigger and connects it to the instrument output. Kontakt distinguishes voice processing from the summed bus. These are precedents for two controls with different jobs. They do not establish a user survey or a reason to change an existing explicit AudioNode's identity. [Ableton Simpler](https://www.ableton.com/en/live-manual/12/live-instrument-reference/#simpler) · [Tone.js Sampler source](https://github.com/Tonejs/Tone.js/blob/dev/Tone/instrument/Sampler.ts) · [Kontakt signal flow](https://docs.native-instruments.com/ni-tech-manuals/kontakt-manual/en/using-filters-and-effects-in-classic-view)

The bug is the clock used for a play's automation. Pass the requested absolute audio start from Playable._play through wireConnections to the code that schedules the AudioParam events. Keep the existing first Boolean argument. When a caller omits the onset, default to the context’s currentTime. Use the effective onset for a valid time already in the past and preserve existing invalid-start handling. A play's startingValues anchor at onset. Offsets for setValueAtTime and linear and exponential ramp endpoints are relative to that same onset. Preserve the immediate initialization of static node properties, explicit live volume changes, and native behavior when a caller specifies a ramp endpoint alone. An explicit starting value at offset zero anchors the ramp at the hit. Do not synthesize that event on a shared parameter. Editing an existing route must not replay its envelopes. Preserve native timeline ordering for events on the same actual AudioParam. Avoid clearing automation installed by another play or an app.

On beta, show a connection inserted between the source and volume:

```js
const envelope = Connection.create({
  name: 'hitEnvelope',
  source: 'audioContext',
  createCommand: 'createGain',
  createdOnPlay: true,
});
sound.get('connections').insertAt(1, envelope);
envelope.onPlaySet('gain').to(1).at(0);
envelope.onPlaySet('gain').to(0).endingAt(0.1, 'linear');
```

Configure the connection before scheduling the hits. A directly supplied AudioNode is a single object. The factory supplies a fresh physical node per play. When the app explicitly automates an already shared connection, both voices hear its combined event timeline. The sound's existing gain remains the live fader for every hit. Ember's Sampler rotates Sound instances and writes the member’s shared gain when it schedules a hit. Give each member its own Connection instance because Connection stores the current node. Put each hit’s envelope on hitEnvelope. Use the shared gain for volume.

**Independent review and render evidence.** Claude CLI Fable 5.2 agreed with the compatibility decision and challenged the original test’s assumption about shared ramps. Chrome rendered two immediate triggers of a one-member Sampler at frames 0 and 1024, each fading linearly from 1 to 0 over 2048 frames. At frame 2304 the remaining hit measured 0.375 with private gains and 0 with one shared envelope on both reviewed builds. This exercises the recipe during an actual fade. It does not exercise scheduling ahead.

Chrome also rendered a native shared gain set to 1 at frame 0 and ramping to 0 at frame 2048. Adding a second hit’s set-to-1 event at 1024 and ramp-to-0 event at 3072 changed the sample at frame 512 from 0.75 to 1. In a separate native render with initial gain 0, a bare ramp to 1 at frame 2048 measured 0.25 at frame 512. Adding a starting event of 0 at frame 1024 yielded 0 at frame 512. Compare the addon against a native reference for merged timelines and endpoint-only ramps. An independent envelope can guarantee an earlier voice keeps its original fade.

**QC renders.**

- At a nonzero audio clock of frame 1024, schedule a constant-one source with playIn(1024 / sampleRate) and a gain step to zero 512 frames after onset. Expect 0, 1, 0 at frames 1792, 2304 and 2816. Compare playAt(2048 / sampleRate) from that same clock and use immediate play at 1024 as the control. Exercise explicit onset anchors and linear and exponential endpoints. Use a render suspension on a 128-frame boundary where supported.
- Queue staggered future hits with private, explicitly anchored fades and measure the output before the second onset, during overlap and after the first fade ends. Repeat with round-robin A, B, A while the first A still rings. Compare shared ramps to native automation and cover a live changeGainTo call with pending events on the shared fader. Keep intentional live volume writes observable.
- Keep the simultaneous overlap control. Two constant-one hits at gains 0.25 and 0.75 through a shared 0.5 fader render 0.50 with separate gains and 0.75 with one gain whose last value is 0.75. Chrome reproduced both levels on the unmodified master and stable builds.

## Editing routes with several outstanding voices · fic · both lines

Seth confirmed that a source follows every live edit downstream of it. This includes sources queued for later and earlier voices that still sound after a replay. In the dummy app's audio-routing controller, the distortion example inserts a WaveShaper after the source, then changes its curve and the sound's gain. That demonstrates both operations to preserve: editing the route and adjusting a node already in it.

Capture the routing snapshot used by the play, and publish the new voice record only after native start succeeds. At each successful play, retain the physical source and enough information to identify each per-play node in that voice's route. The public Connection.node can continue to expose the latest node. When the connection list changes, reconcile the actual adjacent nodes for every affected unfinished voice. Reuse the concrete per-play nodes that belong to that voice and the shared nodes that belong to the sound. Store each successful voice’s effective onset in its routing record. For a newly inserted per-play factory connection, allocate once per affected voice and anchor its envelope to the later of that voice’s onset and the edit time. A queued hit then starts its new envelope at its own onset, and a sounding hit starts the new effect when inserted. Initialize a newly added shared node once at edit time. Leave reused nodes’ automation intact. Keep a sound's claim on a shared physical edge while any of its current paths needs it. Release the replaced edge through the existing port-specific link accounting. An edit at the first hop must disconnect the old bypass. A shared effect or bus still has one physical output link even with several incoming voices. Continue using the observer's synchronous, ArrayProxy-aware route snapshot.

Replay creates a new source and leaves earlier sources flowing. Route removal or replacement of the source connection remains an actual edit, and stop must still target the saved started source. Never re-start or re-time a source during rewiring. On ended, drop the finished voice's routing bookkeeping and preserve the Dec 1 rules for shared claims and effect tails. An unobservable source keeps the approved fallback. Keep Track's independent onended callback and the approved isPlaying boundary.

**Render checks.** Queue two constant-one sources at frames 256 and 512, with stops at 3072 and 2048. Insert a zero-gain connection immediately after the source after scheduling both. Expect silence at 384, 768 and 2304; a control without the mute yields 1, 2 and 1. Remove the mute while both voices are still in flight and measure resumed output at the correct play positions. Use a changing buffer or independent source/position witness to detect a restart. Exercise changing an already-routed shared distortion curve on sounds in flight, a distinct per-play gain followed by a shared effect, and a separately owned connection to the same bus. Insert a fresh per-play envelope while one voice is sounding and two others have different future onsets. Measure each envelope against its own start. Insert a shared mute after two successive per-play nodes and verify it silences the older voice too. Keep the existing re-claim and destroy witnesses. Use paired offline renders if an engine cannot suspend an offline render midstream.

## Failed sampler retry · hqj · master

Follow the Dec 1 c5u decision. Preserve a previously registered sampler and any pre-existing sounds on failure. Decode missing members into a private map using the existing targetRegister argument to _load. Construct and publish a sampler only after every member succeeds. Commit the new sound entries synchronously after validation. Never overwrite a sound the app registered while this request was in flight. For member selection follow the existing beat-track distinction: keep an initially cached object in the returned sampler, and use a concurrently registered winner for a slot that was initially missing. Preserve the sampler's existing same-name completion policy; do not import the beat-track eviction or generation rules as part of atomic failure handling.

**Checks.** Fail [old.wav, missing.wav] and retry the same name with [new.wav, good.wav]. Assert the failure returned undefined, no new member keys appeared (including a late successful decode), the successful retry fetched new.wav, and its first round-robin member uses that buffer. Check pre-existing entries and an app replacement with controlled promise completion.

## Stopping before first play · 362 · both lines

Give idle Sound and Oscillator a harmless stop while preserving the fallback used by Playable mixin consumers. There is no portable public native “started” flag. Prefer the last successfully started source. On the existing fallback path, still forward stop(t) to the supplied source; for a valid stop time, a native InvalidStateError on that path is the expected result for an unstarted scheduled source. Limit handling to that case. Preserve unrelated errors, invalid-time errors, and the existing forwarding behavior for a custom node or a node started directly by the app. Keep the idle object idle without scheduling a stale false timer for a stop that had no voice.

**Checks.** Stop a freshly constructed Sound and Oscillator. Start a source directly via a mixin consumer, call its public stop, and observe ended or monitor the saved source independently. Schedule an addon voice, stop before onset, and verify silence and ended. Keep the source-replacement and removal cases, with a probe that still hears the source if stop is disabled.

## BeatTrack length and indicators · 3va and agl · both lines

On both reviewed builds, start with eight beats and activate step 7. After setting numBeats to four, the exposed array still has eight entries and playActiveBeats(120) still schedules a hit at three seconds. Growing back to eight returns the identical active Beat. This is the current bug on both Ember lines. In contrast, ez-web-audio slices its public array to the requested length, suppresses hidden steps, and explicitly tests restoration of their old active state on regrowth.

There are two established editing operations. Circuit Tracks keeps notes beyond a shortened playback range. OpenMPT's pattern row count discards removed rows. Ableton exposes both a loop range and an explicit crop that discards MIDI outside the range. The public Ember property is described as the number of Beat instances in the track. [Circuit Tracks](https://userguides.novationmusic.com/hc/en-gb/articles/26207128061458-Using-Circuit-Tracks-Synths-MIDI-Tracks-and-Drums) · [OpenMPT pattern size](https://wiki.openmpt.org/Manual%3A_Pattern_Properties) · [Ableton crop](https://help.ableton.com/hc/en-us/articles/22998838817820-Committing-Audio-in-Live)

Use the exposed beat list for scheduling. Preserve the object identity and active state of surviving steps. Apply the current track duration to retained and newly created beats; the next indicator pulse after a duration change should use the new interval. Keep already-scheduled audio under the existing scheduler's contract. A subsequent call to schedule the shortened pattern must omit every removed step.

**Published contract and independent review.** npm latest 1.0.2 and the stable review tree have byte-identical addon/classes/beat-track.js. Its public beats documentation promises a list as long as numBeats and reuse of prior beats so they keep their active state. A Claude CLI Fable 5.2 reviewer considered the source excerpt, release targets and reproduced outputs. It recommended exposing only the active pattern length and restoring cached objects on regrowth on both lines. It ranked a separate additive crop operation next, leaving the stable overhang untouched third, and rejected silently discarding steps on either 1.x line. It did not run the probes or survey dependent apps. The lead verified that playBeats and playActiveBeats both enumerate the same public list. [Published release source](https://github.com/sethbrasile/ember-audio/blob/2df10b24a4ee33306fccc5fdb14d809a424ef24f/addon/classes/beat-track.js#L45)

**Decision approved by Seth, Dec 2.** Fix length and preserve hidden steps on both master (1.1.0-beta.1) and v1 (1.0.3). Record the observable scheduling change in each release’s changelog.

**Implementation.** Keep the per-track bank. Create Beat objects only for previously unallocated indices. Return the bank's visible prefix from the computed property so both playback methods enumerate exactly numBeats entries. Propagate duration to the reused objects, including restored steps, while keeping their active flags and identity. Treat existing returned arrays as the result of their own reads; obtain the current view through the property after a resize. An explicit destructive crop can be evaluated separately as a new API.

**Regression checks and release-note facts.** At 120 BPM with quarter-note steps, activate steps 1 and 7 in an eight-step pattern. Shrink to four: four identical prefix objects remain, playBeats emits at 0, 0.5, 1 and 1.5 seconds, and playActiveBeats emits only at 0. Restore eight: the very same step 7 (zero-based index 6) reappears active and plays at 3 seconds. Change duration to 35 while shortened and assert 35 on visible and restored beats. Expand to twelve: the first eight retain identity and four new steps are inactive. In release notes say that an app that previously heard or indexed steps beyond the new length will now hear only the visible pattern and get undefined from an out-of-range lookup; growing the track restores previous steps.

## Related work in ez-web-audio

At main 80d899e, Sampler rotates Sound instances. Sound.setup() replaces its buffer source, gives an outgoing playing source a short release, and sends the requested start time to its controller. The public guide recommends separate Sound instances for overlapping hits. Open bead ez-audio-32u.11 carries the chosen design for per-voice shaping and shared user volume. ez-audio-32u.21 records the design question; ez-audio-bab owns the distinct decision about true overlap when retriggering one Sound. Existing Chromium measurements on bab distinguish a second Sound from replaying the same instance. The design records Seth's choice of per-voice gain and also calls out sampler velocity. These existing items cover the question raised here. [EZ gain design](https://github.com/sethbrasile/ez-web-audio/blob/80d899edbb4b9d56bb0275bd057532ee8c657b8e/.planning/specs/2026-12-01-per-voice-gain-design.md) · [Sound](https://github.com/sethbrasile/ez-web-audio/blob/80d899edbb4b9d56bb0275bd057532ee8c657b8e/packages/core/src/sound.ts#L103) · [Sampler](https://github.com/sethbrasile/ez-web-audio/blob/80d899edbb4b9d56bb0275bd057532ee8c657b8e/packages/core/src/sampler.ts#L217)

## QC scope and evidence

Use the 14 existing beads from reviews/2026-12-02-deep-review.md and its release-line labels. The three blockers remain hqj (master), ll5 and fic (both). Pair 3va with agl. The other findings already have individual acceptance criteria. Keep 70l, alm, fda and the v1 panner backport outside this cycle. Supply each executor with the relevant decisions and its own failing witness. Preserve source and test compatibility with both release toolchains.

Master uses Node 18.20.4, npm run test:ember, npx eslint . and npx ember try:each. The separate packed-consumer runs cover 2.18 through 7.4. Stable uses Node 8.17.0 in its own worktree with scripts/test-ember.sh, scripts/test-ember.sh 2.18 and scripts/test-ember.sh 3.24. The locked 3.8 run takes no argument. Skip the known master template-lint backlog. Keep incomplete fixes on release-specific branches and publish no packages as part of QC.

## Re-review addendum, 2026-12-02 · fic and agl reopened

A re-review of the QC candidates (beta `6458315`, stable `d778def`) reopened fic and agl. The "closed" rows for those two beads in reviews/qc-cycle-summary-2026-12-02.md are superseded by this section. The other twelve findings stay closed. The ll5 envelope decisions and the Dec 1 voice-ownership decisions stand unchanged. Seth approved every decision below on Dec 2.

Probe tests and their measured results are in reviews/probes/2026-12-02-fic-agl/ on this branch.

### fic · the candidates multiply output after a shared node · both lines · blocks release

Measured in Chrome on Ember 4.10, with constant-one sources and the route source → shared gain → per-play gain (`createdOnPlay` with `createCommand`) → output:

| Case | Master `2e9ba88` | Beta `6458315` |
| --- | --- | --- |
| Two plays (onsets at frames 0 and 512), read at frames 256, 1024, 2048 | 1, 2, 2 | 2, 4, 4 |
| Three plays (onsets at 0, 512, 1024), read at 256, 768, 2048 | 1, 2, 3 | 3, 6, 9 |
| Per-play gain inserted after the shared gain at frame 1024 while two voices play, read at 2048 | 2 | 4 |
| Control: the per-play gain placed before the shared gain, two plays | 1, 2, 2 | 1, 2, 2 |

The plays do not need to overlap. Two queued hits are enough, because both are wired when they are scheduled.

**Cause.** In beta addon/mixins/connectable.js, `wireConnections` keeps every link of a previous route that still has a voice (:307-315), `_wireRoute` allocates a per-play node for every voice during an edit (:334), and it connects every adjacent pair of every route (:365). A shared node carries the mix of all the sound's voices. Each voice's route then connects that shared node to its own per-play node, so the mix is copied once per voice. Stable has the same code (:303-306, :321, :347). Master and origin/v1 avoid this on replay by cutting the shared → per-play input with `releaseLink(link, !replacedSources.has(link.from))`.

**Why the rule below is the only one available.** Past the first shared node there is one mixed signal. A per-play node placed after it can only process the mix, never one voice. Exactly one path may carry the mix out of each shared node. The only open choice is when the mix moves to a newer node, and that is decision (a).

#### Decisions

- **(a) The newest scheduled play owns the mix. No onset-timed gate.** The handover happens when `play`, `playIn` or `playAt` is called, as on master and v1. In a queued run through an envelope placed after a shared node, each earlier hit passes through the newest hit's node, which sits at its resting values until its own onset. No release has done better: before the ll5 fix, every queued envelope ran at schedule time. A gate would need hidden gain nodes and a second scheduling state machine that handles out-of-order scheduling, a stop before onset and route edits. Per-hit shaping has a supported place that needs none of this: before the first shared node.
- **(b) An older voice does not get its node back.** The current route stays wired after its own source ends or is stopped. It is retired only by the next play. An older voice therefore keeps sounding through the current route's nodes, and nothing goes silent. Moving the mix back would be an audible jump onto automation that has already run out. Master never restored it either.
- **(c) Alternating chains follow the same rule at every shared node.** An older voice's route ends at its first shared node. Everything after that belongs to the current route only.
- **(d) An edit reconciles each older voice's private part only.** Only the current route allocates per-play nodes past the first shared node. The two prefix-change cases are defined under "Route edits".
- **(e) Link accounting, destroyed-sound claims and onset anchoring keep their rules.** See "Interactions".
- **(f) Stable gets the same rule and the same tests.** See "Stable parity".

#### The routing rule

Terms. A *route* is the record one play keeps: its source, its nodes and the links it claims. The *current route* is the route wired by the most recent call that prepared a play (`wireConnections(true)`), or the idle route before any play. It is the newest scheduled play, whatever its onset. An *older route* is any other route whose source has started and has not ended.

**Invariant.** When more than one of a sound's routes uses a node, only the current route holds links that leave that node.

**Prefix.** An older route keeps a *private prefix*: its source, then each following node that belongs to that route alone, then the first node it shares with the current route. It claims the links between those nodes, including the link into the shared node, and nothing after it.

- Decide "shares with the current route" by node identity: the older route's node for a connection is the same object as the current route's node for that connection.
- A factory connection (`createdOnPlay`, `source`, `createCommand`, no `path`) never shares. A connection that is not `createdOnPlay` always shares. A `createdOnPlay` connection with a `path` shares when the path resolved to the same node.
- If the source connection itself is shared, the older route claims nothing.
- If no node is shared, the prefix is the whole route.
- Use this one test for allocating nodes and for classifying links. The candidates use the `perPlay` test at :327 for one and the `createdOnPlay` flags at :363 for the other.

**Orphaned nodes.** A per-play node an older route holds past its prefix is *orphaned*. For an orphaned node:

- Disconnect every link into it from a node that still carries live signal: a shared node, or a node still in the route's prefix.
- Release links between orphaned nodes, and from an orphaned node onward, without disconnecting them, so a delay or reverb finishes ringing. This is what the `cutInput` comment at :361 describes.
- The route remembers the orphaned node and the output link it left connected. See "Route edits" for when it is used again.

**On a play.**

1. Wire the new current route in full, as today: fresh per-play nodes, automation anchored at its onset, every adjacent pair connected and claimed.
2. Trim every other route to its prefix. This includes the previous current route. Apply the orphan rule to what it drops.
3. A previous current route with no unfinished voice (its source ended, could not be tracked, or never started) is retired as today: its shared → per-play inputs are cut and its other links are released without disconnecting.
4. Release dropped links only after every route has been reconciled, through the existing deferred release (`_dropRouteLink`, `_releaseRetiredLinks`). A link the current route also holds then survives. Disconnect a released link when any route that dropped it asked for a disconnect, independent of the order the routes were visited.

**When a voice ends.**

- An older route releases its prefix links without disconnecting and forgets its orphaned nodes.
- The current route stays wired and claimed. Its onset resets to zero as today, so a per-play node inserted later is anchored at the edit time.
- A destroyed sound follows the Dec 1 rule unchanged.

**Never** restart or re-time a source, and never replay automation on a node a route already holds.

#### Route edits

For the current route, an edit behaves as it does on the candidates. For each older route, against the new connection list:

1. Work out the new prefix with the identity test above.
2. Reuse the route's source and the per-play nodes it already holds for connections in the prefix.
3. Allocate a per-play node only for a prefix connection the route holds no node for. Anchor its automation at the later of the route's onset and the edit time. This is the existing fic rule.
4. Never allocate a node for a connection past the first shared node. This removes the multiplication in the edit probe.
5. Connect and claim the prefix links. Disconnect links for hops the edit removed or replaced, as edits do today.

Two cases move the end of the prefix:

- **A shared node is inserted ahead of a private node** (`[source, P, S]` becomes `[source, M, P, S]`). The prefix shrinks to source → M. The route's P is orphaned: source → P is disconnected, because leaving it would bypass M, and P → S stays connected for its tail. The voice now passes through the current route's P.
- **The first shared node is removed** (`[source, S1, P, S2]` becomes `[source, P, S2]`). The prefix grows over P. If the route holds an orphaned node for P, it takes that node back with its automation untouched. Before reconnecting it, disconnect the node's remembered output link if the new prefix does not use that link, so the voice cannot leak into a node that has left the route. If the route never held a node for P, rule 3 applies.

An edit made after the current route's source has ended, while older voices still sound, follows the same steps.

#### Interactions

- **Link accounting.** `_wiredLinks` still counts how many of the sound's routes hold a link, and `link.users` still counts sounds. Older routes now hold fewer links. A cut on a shared → per-play link releases with `disconnect` set. With one user it disconnects at once. With more it sets `disconnectWanted`, as the Dec 1 design specifies.
- **Destroyed sounds (ivi).** Unchanged. A destroyed sound no longer plays or observes edits, so the rule never runs for it. Its current route's claims carry its older voices past the first shared node until the last voice ends, and the release then honors `disconnectWanted`.
- **Sources that cannot report their end.** They are not in the voice registry, so the next play retires their route under step 3. The old source keeps flowing into the shared node. This matches master.
- **A play whose native `start` throws.** The route is already current and older routes are already trimmed. Older voices continue through the new route's nodes. Nothing is restored. The next play retires the unvoiced route. This matches master.
- **Onset anchoring (ll5).** The rule adds and removes links only. A node's automation is still installed once, when a route allocates it. After a replay, a voice downstream of a shared node hears the current route's per-play node, whose automation is anchored at the current route's onset.
- **`stop`.** Still targets the last started source.

#### Documentation

Add one sentence to the beta README, after the paragraph that begins "The sampler rotates through its sounds":

> Put per-hit shaping before the first shared node: a `createdOnPlay` connection placed after the sound's gain processes every hit that is still playing, and each new play replaces it.

Stable's README has no recipe section and needs no change. The multiplication never shipped, so neither changelog needs an entry for it.

#### Tests

Use real offline rendering and constant-one sources. Expected values marked *derived* were worked out from the rule and have not been rendered. Confirm each against a native Web Audio graph built by hand before relying on it. Every new test must fail on the candidate it replaces (beta `6458315`, stable `d778def`).

1. **The four probes**, as named tests: two plays, three plays, the insert during playback, and the control. Expected values are the master column of the table above.
2. **A queued pair that never overlaps.** Route source → shared gain → per-play gain → output, with the per-play gain resting at 1 and stepping to 0.5 at its onset. Hit A sounds for frames 0 to 512 and hit B for 1024 to 1536, both scheduled before rendering. Expect 1, 0, 0.5 at frames 256, 768 and 1280 (*derived*; the candidates double the first and third). This pins decision (a): A is heard through B's node at rest.
3. **The same pair with the per-play gain before the shared gain.** Expect 0.5, 0, 0.5 (*derived*). This is the README recipe.
4. **Per-play → shared → per-play.** Route source → P1 → shared gain → P2 → output. P1 steps from 1 to 0.5 at 1024 frames after its onset. P2 rests at 1. Plays at frames 0 and 512. Expect 1, 2, 1.5, 1 at frames 256, 768, 1280 and 1792 (*derived*; the candidates render double). Each voice keeps its own P1 and nothing multiplies at P2.
5. **The newest voice ends first.** Shared gain → per-play gain. A long voice at frame 0 and a second voice from 512 to 1024. Expect 1, 2, 1 at frames 256, 768 and 2048 (*derived*). The older voice stays audible and is not doubled.
6. **A tail survives the handover.** Shared gain → per-play delay of 1024 frames. Play a 128-frame burst at frame 0, suspend at 512, schedule a second play for a later frame, resume. Expect the first burst out of the first delay at frames 1024 to 1152. Skip where the engine cannot suspend an offline render.
7. **A shared mute inserted ahead of a private node** while two voices play. Expect silence from both voices after the edit, and the original level again after the mute is removed.
8. **The first shared node removed** from source → S1 → per-play envelope → S2 while two voices play. Expect no doubling, and no envelope replayed on the older voice.
9. **Destroy with this topology.** Two voices through shared gain → per-play gain, destroy the sound, expect the Dec 1 witnesses to hold: both voices are heard to their ends and a link another sound removed is disconnected afterward.
10. **Everything already passing still passes**, in particular the fic render checks earlier in this document, the ll5 renders, and the re-claim and teardown witnesses.

#### Stable parity

Stable's routing code differs from beta's only in formatting, so the same change applies with stable's line numbers. Stable builds with Ember CLI 3.8 and ember-cli-babel 7.4 on Node 8.17.0: use only syntax the file already uses. Stable's gate (scripts/checked-run.sh) counts the tests declared in tests/unit and requires that many unit passes, so new tests go in tests/unit and are written as plain `test(` calls. Run `scripts/test-ember.sh` with no argument, then with `2.18` and `3.24`.

### agl · existing Beats miss a duration change until `beats` is read again · both lines · low

A Beat picks up a new track duration only inside the `beats` getter (beta addon/classes/beat-track.js:59, stable :60). A beat held from an earlier read still reports 100 after `track.set('duration', 35)`. A template that reads a beat's duration before `{{#each track.beats}}` stays at 100. The design above requires the next indicator pulse to use the new interval.

**Fix.**

- In `init`, after `_super`, add a synchronous observer on `duration`, following addon/mixins/connectable.js:84: `this.addObserver('duration', this, '<handler>', true)`. Remove it in `willDestroy` with the same arguments, then call `_super`.
- The handler sets the track's current duration on every Beat in the track's bank: visible steps and hidden ones. It does nothing when the bank does not exist yet. It skips a Beat that is destroying or destroyed.
- Remove the write from the `beats` getter. The getter still creates new Beats with the current duration. Keep the dependent keys as they are, so `beats` recomputes on the same changes in every Ember version.
- Pulses already scheduled keep their timers.

One narrow consequence: an app that sets `duration` on a single Beat directly used to have it overwritten by any recompute of `beats`, including a change to `numBeats`. It is now overwritten only when the track's duration changes.

**Why the observer is synchronous in every supported version.** The `sync` argument to `addObserver` arrived in Ember 3.13. From 3.13 on, passing `true` forces a synchronous observer whatever the app's `_DEFAULT_ASYNC_OBSERVERS` setting is. Before 3.13, `addObserver` takes four arguments, ignores the fifth, and every observer is synchronous. The installed sources confirm both signatures (3.28.12 on beta, 3.8.0-beta.1 on stable). Inside `setProperties`, the observer fires when the batch ends, which is still before the next statement. This is reasoning from source plus the existing connections observer, which already passes in every scenario. The fix session must confirm it with the tests below in each scenario.

**Tests.**

1. A held beat reads 35 on the line after `set('duration', 35)`, without reading `beats` again (the probe).
2. Shrink eight to four, keep a reference to a hidden step, set duration to 35: the hidden Beat reads 35 before regrowth and after it. New steps created by growing read 35.
3. `set('duration', 35)` then `playIn` on a held beat on the next line: the indicator resets after 35 ms, measured the way the existing Beat timer tests measure it.
4. `setProperties({ duration: 35, numBeats: 6 })`: all six read 35 on the next line.
5. A destroyed Beat in the bank does not raise, and a destroyed track no longer pushes.
6. Beta only: a rendering test in which `{{this.first.duration}}` appears before `{{#each this.track.beats}}` shows 35 after the change (the render probe). Stable has no rendering tests; do not add a rendering harness there.
7. Run the suite across beta's range (ember-try 3.8 to 4.12 plus classic) and stable's range (2.18, locked 3.8, and 3.24 with sync and async observers).

Changelogs: beta's existing agl entry stays accurate. Wording on stable is optional.

### Verification notes for the fix session

- /tmp/ember-qc-beta has leftover ember-try state: `node_modules` holds ember-source 3.28.12 against `~4.10.0` in package.json, and `.node_modules.ember-try`, `package.json.ember-try` and `yarn.lock.ember-try` are present. Before any run, remove the ember-try leftovers and `node_modules`, reinstall from yarn.lock, and confirm ember-source resolves to 4.10.x.
- Fix on the existing branches: `qc/dec2-beta` in /tmp/ember-qc-beta and `qc/dec2-stable` in /tmp/ember-qc-stable. Push them as `pending/dec2-release-qc-beta` and `pending/dec2-release-qc-v1`.
- Rerun the full matrices from "QC scope and evidence", then update the cycle summary and close the two beads.
