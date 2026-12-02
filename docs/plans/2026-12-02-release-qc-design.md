# Playback, routing and loader decisions for QC

This design accompanies the 2026-12-02 release-line review. Master is preparing 1.1.0-beta.1. Stable v1 is preparing 1.0.3. The review examined master 395ade5 and v1 9745e2d. The next tips, 2e9ba88 and b96ba8c respectively, add only CHANGELOG.md. Start changes from the current remote tips and carry this design into the fix branches as needed.

## Existing contracts

- One play starts one physical source. Only a successful start enters the voice registry. A replay can overlap earlier and future-scheduled plays. Keep the most recently started source addressable by stop after a route edit.
- The approved Dec 1 voice-ownership design keeps a destroyed sound's link claims until its last observable voice ends. An idle destroy preserves effect tails. A recorded removal can disconnect on final release, and a new claim clears that removal. Sources with no ended listener retain the existing fallback. See docs/plans/2026-12-01-ivi-voice-ownership.md on master.
- hqj concerns master's failed sampler retry. Both release lines have the other five planning beads. Public API changes outside the decisions below require separate consideration.

## Scheduled envelopes · ll5 · both lines

Seth accepted the compatibility recommendation on Dec 2. Keep the existing gain connection shared. A musician can give each hit an independent amplitude envelope today by inserting a factory-backed gain connection with `createdOnPlay: true` ahead of the ordinary shared gain. Document that recipe on the beta line. A dedicated sampler-envelope API is separate feature work.

A polyphonic sampler usually articulates each note independently and gives the player a volume control over the result. Ableton Simpler describes a voice with its own processing and defaults to polyphony in Classic mode. Tone.js Sampler constructs a buffer source with attack and release per trigger and connects it to the instrument output. Kontakt distinguishes voice processing from the summed bus. These are precedents for two controls with different jobs. They do not establish a user survey or a reason to change an existing explicit AudioNode's identity. [Ableton Simpler](https://www.ableton.com/en/live-manual/12/live-instrument-reference/#simpler) · [Tone.js Sampler source](https://github.com/Tonejs/Tone.js/blob/dev/Tone/instrument/Sampler.ts) · [Kontakt signal flow](https://docs.native-instruments.com/ni-tech-manuals/kontakt-manual/en/using-filters-and-effects-in-classic-view)

The bug is the clock used for a play's automation. Pass the requested absolute audio start from Playable._play through wireConnections to the code that schedules the AudioParam events. Keep the existing first Boolean argument and defaults for callers. Use the effective onset for a valid time already in the past and preserve existing invalid-start handling. A play's startingValues anchor at onset. Offsets for setValueAtTime and linear and exponential ramp endpoints are relative to that same onset. Preserve the immediate initialization of static node properties, explicit live volume changes, and the existing route-edit initialization of newly inserted nodes. Editing an existing route must not replay its envelopes. Preserve native timeline ordering for events on the same actual AudioParam. Avoid clearing automation installed by another play or an app.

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

Configure the connection before scheduling the hits. A directly supplied AudioNode is a single object. The factory supplies a fresh physical node per play. When the app explicitly automates an already shared connection, both voices hear its combined event timeline. The sound's existing gain remains the live fader for every hit. Ember's Sampler rotates Sound instances, so configure the member sounds that should have this envelope.

**Render checks.** With a constant-one mono source at 44.1 kHz and no pan stage, schedule a start at frame 1024 and a gain step to zero 512 frames later. Read 0, 1, 0 at frames 768, 1280 and 1792. Cover playAt and playIn plus an immediate-play control. Check a ramp's midpoint and endpoint and ensure a future start does not alter a prior voice before onset. For the overlap control, two simultaneous constant-one hits at gains 0.25 and 0.75 through a shared 0.5 fader render 0.50 with independent gains and 0.75 when both use one gain whose last value is 0.75. Chrome reproduced both levels on the unmodified master and stable builds. The opt-in render witnesses connection lifetime separately from the failing scheduling case.

## Editing routes with several outstanding voices · fic · both lines

Seth confirmed that a source follows every live edit downstream of it. This includes sources queued for later and earlier voices that still sound after a replay. In the dummy app's audio-routing controller, the distortion example inserts a WaveShaper after the source, then changes its curve and the sound's gain. That demonstrates both operations to preserve: editing the route and adjusting a node already in it.

Capture the routing snapshot used by the play, and publish the new voice record only after native start succeeds. At each successful play, retain the physical source and enough information to identify each per-play node in that voice's route. The public Connection.node can continue to expose the latest node. When the connection list changes, reconcile the actual adjacent nodes for every affected unfinished voice. Reuse the concrete per-play nodes that belong to that voice and the shared nodes that belong to the sound. For a newly inserted per-play factory connection, allocate once for each affected voice. Keep a sound's claim on a shared physical edge while any of its current paths needs it. Release the replaced edge through the existing port-specific link accounting. An edit at the first hop must disconnect the old bypass. A shared effect or bus still has one physical output link even with several incoming voices. Continue using the observer's synchronous, ArrayProxy-aware route snapshot.

Replay creates a new source and leaves earlier sources flowing. Route removal or replacement of the source connection remains an actual edit, and stop must still target the saved started source. Never re-start or re-time a source during rewiring. On ended, drop the finished voice's routing bookkeeping and preserve the Dec 1 rules for shared claims and effect tails. An unobservable source keeps the approved fallback. Keep Track's independent onended callback and the approved isPlaying boundary.

**Render checks.** Queue two constant-one sources at frames 256 and 512, with stops at 3072 and 2048. Insert a zero-gain connection immediately after the source after scheduling both. Expect silence at 384, 768 and 2304; a control without the mute yields 1, 2 and 1. Remove the mute while both voices are still in flight and measure resumed output at the correct play positions. Use a changing buffer or independent source/position witness to detect a restart. Exercise changing an already-routed shared distortion curve on sounds in flight, a distinct per-play gain followed by a shared effect, and a separately owned connection to the same bus. Keep the existing re-claim and destroy witnesses. Use paired offline renders if an engine cannot suspend an offline render midstream.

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
