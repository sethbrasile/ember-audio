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

A re-review of the QC candidates (beta `6458315`, stable `d778def`) reopened fic and agl. The "closed" rows for those two beads in reviews/qc-cycle-summary-2026-12-02.md are superseded by this section. The other twelve findings stay closed. The ll5 envelope decisions and the Dec 1 voice-ownership decisions stand unchanged. Seth approved the decisions below on Dec 2. An independent Codex review (gpt-6.2-astra, xhigh, two rounds) then tightened how they are stated; the decisions themselves did not change. The second round's points were applied and not reviewed again.

Probe tests and their measured results are in reviews/probes/2026-12-02-fic-agl/ on this branch.

### fic · the candidates multiply output after a shared node · both lines · blocks release

Measured in Chrome on Ember 4.10, with constant-one sources and the route source → shared gain → per-play gain (`createdOnPlay` with `createCommand`) → output:

| Case | Master `2e9ba88` | Beta `6458315` |
| --- | --- | --- |
| Two plays (onsets at frames 0 and 512), read at frames 256, 1024, 2048 | 1, 2, 2 | 2, 4, 4 |
| Three plays (onsets at 0, 512, 1024), read at 256, 768, 2048 | 1, 2, 3 | 3, 6, 9 |
| Per-play gain inserted after the shared gain at frame 1024 while two voices play, read at 2048 | 2 | 4 |
| Control: the per-play gain placed before the shared gain, two plays | 1, 2, 2 | 1, 2, 2 |

The plays do not need to overlap. Two queued hits are enough, because both are wired when they are scheduled. Stable was not rendered separately; its route accounting is the same code.

**Cause.** In beta addon/mixins/connectable.js, `wireConnections` keeps every link of a previous route that still has a voice (:307-315). During an edit, `_wireRoute` creates or resolves a node for every voice at each per-play connection (:334). It then connects every adjacent pair of every route (:365). A shared node carries the mix of all the sound's voices, and each voice's route connects that node to its own per-play node, so the mix is copied once per voice. Stable has the same accounting (:305-306, :321, :347). Master and origin/v1 avoid this on replay: a link from a node that persists into a node the play replaced is disconnected (`releaseLink(link, !replacedSources.has(link.from))`).

**Why the rule below is the only one available.** Past a node that carries more than one voice there is one mixed signal. A per-play node placed after it can only process the mix, never one voice. Exactly one path may carry the mix onward. The only open choice is when the mix moves to a newer node, and that is decision (a).

#### Decisions

- **(a) The newest scheduled play owns the mix. No onset-timed gate.** The handover happens when `play`, `playIn` or `playAt` is called, as on master and v1. In a queued run through an envelope placed after a shared node, each earlier hit passes through the newest hit's node and hears that node's own automation timeline, which is anchored at the newest onset. No release has done better: before the ll5 fix, every queued envelope ran at schedule time. A gate would need hidden gain nodes and a second scheduling state machine that handles out-of-order scheduling, a stop before onset and route edits. Per-hit shaping has a supported place that needs none of this: before the first shared node.
- **(b) An older voice does not get its node back.** A route's onward links stay in place after its own source ends, for as long as another voice still feeds them. Moving the mix back would be an audible jump onto automation that has already run. Master never restored it either. The older voice keeps flowing; the newest node's envelope may still shape or mute it.
- **(c) Alternating chains follow the same rule at every node.**
- **(d) An edit reconciles every route with the same rule.** No route creates a node past the point where a newer route takes over.
- **(e) Link accounting, destroyed-sound claims and onset anchoring keep their rules.** See "Interactions".
- **(f) Stable gets the same rule and the same tests.** See "Stable parity".

#### The routing rule

**Terms.**

- A *route* is the record one prepared play keeps: its source, the node it uses for each connection, its onset and the links it claims. Routes are ordered by when they were prepared. That is scheduling order, whatever the onsets.
- The *current route* is the most recently prepared one, or the idle route before any play.
- A route is *live* while its source has started and has not ended.
- A route's *path* is the connection list resolved to that route's nodes. The route's started source stands in for its own source connection only. If that connection is removed or replaced, the path starts at whatever is first in the list. This keeps the candidates' behaviour and the existing witness in tests/unit/play-routing-test.js ("replacing the source removes the old voices until their source connection is restored").

**Invariant.** Among the links this sound claims, all the links leaving a node belong to one route: the newest route whose path uses that node. That route may claim more than one link out of the node. A feedback loop built from two Connections that resolve to one delay node is an example, and it keeps working.

Identity is by node object, never by Connection or by flags. Two Connections that resolve to one node, a supplied node marked `createdOnPlay`, a `path` that returns the same node twice and a `createCommand` that returns a cached node are all covered by this. The guarantee covers the links this sound claims. If the app or another sound connects a shared bus somewhere else as well, both outputs carry the bus mix, as they should.

**Reconciliation.** One procedure runs at every play and every edit.

1. Resolve the current route's nodes first. A play creates fresh per-play nodes and applies the play settings to every node on the path, shared parameters included, as the candidates do. An edit reuses the route's nodes.
2. Visit the routes newest first: the current route, then every other kept route in order. Record which route *decided* each node. A route decides every node it walks through, including the last node of its path.
3. Walk each route along its path. At each hop, if a newer route decided the upstream node, stop: that route carries the signal from there. Otherwise resolve the downstream node for this route and claim the link. A route does not stop at a node it decided itself.
4. Resolve a node for a route the way the candidates do (the `perPlay` test at :327). A standing connection, one that is not created per play, always resolves to the Connection's present node, so a node the app replaced takes effect for every route. A per-play connection resolves to the node the route already holds for it, including one it kept as an orphan (see "Tail links"); if it holds none, create or resolve one as `_createNode` does. The route's started source stands in for its source connection. Resolution uses the connection's kind. Ownership in steps 2 and 3 uses node identity only.
5. Set a node up once, when it first enters use and no route already uses it. A fresh per-play node is anchored at the later of its route's onset and the edit time. A newly added standing node is initialized once at the edit time, whatever the onsets. Both are the existing fic rules, and the existing test of the two clocks in tests/unit/play-routing-test.js must keep passing. A route never resolves a node past the hop where it stopped.
6. When the procedure returns, every `Connection.node` is the current route's node.
7. After the pass, each claimed link has exactly one route holding it.

For the common routes (factory per-play nodes and shared nodes) this reduces to: an older voice keeps its source, the per-play nodes that follow it, and the link into its first shared node. Everything past that node belongs to the current route.

**Dropped links.** A link a route held before the pass and no route holds after it is dropped. Decide what to do with it after the whole pass:

- *The edit removed the hop*: the two connections are no longer adjacent in the list. Disconnect it, as edits do today. Removing an effect still cuts the instances that routes claim at once. An instance that was already an orphan finishes its tail.
- *The hop is still in the list and the upstream node is still on some route's claimed links.* Disconnect it. This is the cut of a live node's input into a node that was left behind, the case the `cutInput` comment at :361 describes.
- *The hop is still in the list and the upstream node is on no claimed link.* Release the claim and leave the link connected as a *tail link*, so a delay or reverb finishes ringing.

The third case cannot tell a node that is only ringing from an app node that something else still drives. One known limit follows, and master has it too: if a `createdOnPlay` connection with a `path` pointed at a bus another sound still feeds, and the path then moves to a different node, the bus keeps feeding the old per-play effect. This cycle does not address it.

**Kept routes.** After each pass and each `ended` event, release every route that is not current, is not live, and that no live route depends on. A live route depends on a route when its walk stopped at a node that route decided, directly or through another kept route. With factory and shared nodes only, nothing ever depends on an ended older route, and it is released as soon as its source ends. The current route is always kept until the next play, and its onset resets to zero when its source ends, as today.

Releasing a route drops its links under the rules above. The dependency test decides in every case, including a route whose source could not be tracked and a route whose `start` threw. A source that could not be tracked is never live, so the next play releases its route unless a live route depends on it. The link from its source into the shared node then stays connected as a tail link and the source keeps sounding, as on master. Later edits cannot reach it. That is the approved fallback.

**Tail links.** A node left behind with its output connected is an *orphan*. Keep a record of tail links by upstream node, in a WeakMap so it outlives the route and costs nothing once the node is collected. A route keeps its own orphaned nodes while it is kept.

- Before any route's claimed links touch a node again, disconnect that node's tail links, except one that is about to be claimed. This applies whichever route returns to the node, and whichever Connection resolves to it.
- A tail link holds no claim. Cleaning one up changes no count. Disconnect it only when `link.users` is zero. When another sound claims that link, leave it connected and set `link.disconnectWanted`, so that sound's final release removes it. A fresh claim clears the request, as the Dec 1 design specifies. Claiming a tail link again from this sound simply removes it from the record.
- A tail link is never re-routed. If an edit removes the node a tail feeds, that tail ends.
- An effect is assumed to decay once its input is cut. One that produces output from silence, such as a WaveShaper whose curve maps zero to a nonzero value, keeps sounding until its node is collected. Master behaves the same way. This cycle does not change it.

**Release accounting.** The candidates' `_dropRouteLink` records a disconnect request only on the drop that reaches zero, so the result depends on visiting order. Specify three separate operations instead:

1. Every drop in a pass adds its disconnect request to that link's request for the pass (a logical OR).
2. At the end of the pass, each link no route holds releases the sound's claim exactly once: `releaseLink(link, requested || link.disconnectWanted)`.
3. Tail cleanup, as above, touches neither `_wiredLinks` nor `link.users`.

**A play whose native `start` throws.** The prepared route is already current and the other routes are already reconciled. Keep it as an unvoiced current route, keep the previous stop target, and reset the route's onset to zero so a later insertion anchors at the edit time. Older voices continue through it. Nothing is restored. This matches master apart from the onset reset.

**Automation.** A play programs its nodes as today, including the shared parameters whose merged timeline the ll5 section approved. An edit, a handover and taking back an orphan never replay automation on a node that is already in use. Never restart or re-time a source.

#### Worked cases

`S` is shared, `P` is a factory per-play node, subscripts name the play.

- **Replay.** `[source, S, P, out]`, plays A then B. B claims every hop. A claims source_A → S and stops at S. The link S → P_A is dropped with S still in use, so it is disconnected. P_A → out becomes a tail link. Output is the plain sum.
- **The newest voice ends first.** B's route is current and stays. A keeps sounding through P_B.
- **Alternating chain.** `[source, P1, S1, P2, S2, P3, out]`. A keeps source_A → P1_A → S1. S1 → P2_A and S2 → P3_A are disconnected. P2_A → S2 and P3_A → out become tail links.
- **Per-play node inserted after the shared node** while A and B play. Only B's walk reaches the new connection. A stops at S and creates nothing.
- **Shared node M inserted ahead of a private node.** `[source, P, S]` becomes `[source, M, P, S]`. A now claims source_A → M and stops. source_A → P_A is a removed hop and is disconnected, so nothing bypasses M. P_A → S becomes a tail link and P_A is A's orphan.
- **First shared node removed.** `[source, S1, P, S2]` becomes `[source, P, S2]`. A's walk now reaches P and takes back its orphan P_A with its automation untouched. Its old output link is cleaned up first if the new path does not use it. A route that never held a node for P gets a fresh one under step 4.
- **A path whose node changes.** `[source, X, P, out]` where X is `createdOnPlay` with a `path`. Plays A and B resolve X to U, play C resolves it to V. C claims its whole path. B claims source_B → U → P_B → out. A claims source_A → U and stops. If B ends before A, B's route is kept because A depends on it, and A keeps sounding through P_B.

#### Interactions

- **Link accounting across sounds.** `link.users` still counts sounds, and `disconnectWanted` keeps its Dec 1 meaning. A cut releases with a disconnect request. With one user it disconnects at once. With more it sets `disconnectWanted`.
- **Destroyed sounds (ivi).** Unchanged. A destroyed sound no longer plays or observes edits, so no pass runs for it. While it drains, an `ended` event releases nothing until the last voice ends. The final release then gives up each claimed link once and honors `disconnectWanted`. The candidates already order this correctly; keep that order.
- **Onset anchoring (ll5).** The rule adds and removes links only. A voice downstream of a shared node hears the newest route's nodes and their automation.
- **`stop`.** Still targets the last successfully started source.

#### Documentation

Add one sentence to the beta README, after the paragraph that begins "The sampler rotates through its sounds":

> Put per-hit shaping before the first shared node: a `createdOnPlay` connection placed after the sound's gain processes every hit that is still playing, and each new play replaces it.

Stable's README has no recipe section and needs no change. The multiplication never shipped, so neither changelog needs an entry for it.

#### Tests

Use real offline rendering and constant-one sources unless a test says otherwise. Expected values marked *derived* were worked out from the rule and Web Audio semantics, checked by the independent reviewer, and have not been rendered. Confirm each against a hand-built native graph. Tests marked **witness** must fail on the candidate they replace (beta `6458315`, stable `d778def`). Tests marked **control** pass today and must keep passing.

Where a test needs a different level per play, give the per-play gain an `onPlaySetAttrsOnNode` entry that reads a property of the sound, and change that property between plays. Where a test waits for an `ended` event, suspend the render after the stop, await the event, then resume, as the Dec 1 tests do. Skip a suspend-dependent test where the engine cannot suspend an offline render.

1. **The probes.** Two plays, three plays and the insert during playback are witnesses with the master column above as expected values. The per-play-before-shared probe is a control.
2. **Witness: a queued pair that never overlaps.** Route source → shared gain → per-play gain → output. The per-play gain has an intrinsic value of 1 and a step to 0.5 at its onset. Hit A sounds for frames 0 to 512 and hit B for 1024 to 1536, both scheduled before rendering. Expect 1, 0, 0.5 at frames 256, 768 and 1280 (*derived*). Frame 256 is the deterministic witness: the candidates render 1.5 there. This pins decision (a): A is heard through B's node before B's step.
3. **Control: the same pair with the per-play gain before the shared gain.** Expect 0.5, 0, 0.5 (*derived*). This is the README recipe.
4. **Witness: per-play → shared → per-play.** Route source → P1 → shared gain → P2 → output. P1 steps from 1 to 0.5 at 1024 frames after its onset. P2 stays at 1. Plays at frames 0 and 512, both lasting past frame 1792. Expect 1, 2, 1.5, 1 at frames 256, 768, 1280 and 1792 (*derived*; the candidates render 2, 4, 3, 2).
5. **Witness: the newest voice ends first.** Shared gain → per-play gain with a level of 0.25 for play A and 0.5 for play B. A is long and starts at frame 0. B runs from 512 to 1024. Both are scheduled before rendering. Suspend after 1024, await B's `ended`, resume. Expect 0.5, 1, 0.5 at frames 256, 768 and 2048 (*derived*). A hand-back to A's node would give 0.25 at the end. The candidates render 0.75 at frame 256.
6. **Witness: a tail survives the handover and nothing doubles.** Shared gain → per-play delay of 1024 frames. Buffer: 128 frames of ones, then silence for the rest of the render, so A's source is still live while B's burst passes. Play at frame 0, suspend at 512, schedule B at frame 2048, resume. Expect A's burst at frames 1024 to 1151 at level 1 and B's burst at 3072 to 3199 at level 1 (*derived*). The candidates send B's burst through both delays.
7. **Witness: a shared gain inserted ahead of a private node.** Route source → per-play gain → shared gain → output, two unit voices sounding. Insert a shared gain of 0.5 at index 1, then remove it. Expect 2 before, 1 while it is in, 2 after (*derived*). A bypass or a doubled branch both raise the middle value.
8. **Witness: the first shared node removed.** Route source → S1 → per-play gain → S2 → output, with per-play levels 0.25 for A and 0.5 for B. Sample before the edit: expect 1 (*derived*; the candidates render 1.5). Remove S1. Expect 0.75 (*derived*): A has its own node back at 0.25. A fresh node for A would read the current level and give 1.
9. **Witness: a path whose node changes.** The U, U, V case above, with a per-play gain after X at levels 0.25, 0.5 and 1 for A, B and C. Inserting the connection wires an idle route that also resolves the path, so point the path at a third node W for the insert and at U before play A. Schedule B's stop before playing C, because `stop` targets the last started source. With all three sounding expect 2 (*derived*; the candidates render 2.5). After B's `ended`, expect 1.5 while A and C sound (*derived*; the candidates render 1.75).
10. **Witness: a stale tail link.** Route source → shared gain → X → output, where X is `createdOnPlay` with a `path`. Play A with the path at node X1 and B with the path at X2. Let A end and await its `ended`. Insert a shared mute between X and the output. Point the path back at X1 and play C. Expect silence: the old X1 → output link must not carry C.
11. **Witness: destroy with this topology.** Two unit voices through shared gain → per-play gain at 1 into a bus that a second sound also routes to the destination, with the existing 0.25 probe source on the bus. Destroy the first sound and remove the second sound's destination. Expect 2.25 while both voices sound, 1.25 with one left, and 0 after the last voice ends (*derived*; the candidates render 4.25 and 2.25 for the first two). The final silence is the drain control.
12. **Witness for the onset reset, control for the rest: a failed start.** A route whose source connection supplies one native source node. The second play asks for a valid future time and its `start` throws. Expect the first voice still audible at its level and `stop` still reaching it. Then insert a per-play gain that steps to zero at its onset: it must mute at once, because the failed route's onset was reset. The candidates keep the future onset.
13. **Control: everything already passing still passes**, in particular the fic render checks earlier in this document, the ll5 renders, the source-replacement witness and the re-claim and teardown witnesses.

#### Stable parity

Stable's route accounting is the same code as beta's with different formatting, so the same change applies with stable's line numbers. Its automation helper differs slightly (no zero fallback on a missing offset) and is not part of this change. Stable builds with Ember CLI 3.8 and ember-cli-babel 7.4 on Node 8.17.0: use only syntax the file already uses. Stable's gate (scripts/checked-run.sh) counts `test(` declarations in tests/unit and requires that many passing results labeled `Unit |`. New tests go in tests/unit, in a module whose name starts with `Unit | `, as plain `test(` calls. Run `scripts/test-ember.sh` with no argument, then with `2.18` and `3.24`.

### agl · existing Beats miss a duration change until `beats` is read again · both lines · low

A Beat picks up a new track duration only inside the `beats` getter (beta addon/classes/beat-track.js:59, stable :60). A beat held from an earlier read still reports 100 after `track.set('duration', 35)`. A template that reads a beat's duration before `{{#each track.beats}}` stays at 100. The design above requires the next indicator pulse to use the new interval.

**Fix.**

- In `init`, after `_super`, add a synchronous observer on `duration`, following addon/mixins/connectable.js:84: `this.addObserver('duration', this, '<handler>', true)`. Remove it in `willDestroy` with the same arguments, then call `_super`. Sampler's own init hook only sets up `sounds`, so the order is safe.
- The handler sets the track's current duration on every Beat in the track's bank: visible steps and hidden ones. It does nothing when the bank does not exist yet. It skips a Beat that is destroying or destroyed.
- Remove the write from the `beats` getter. The getter still creates new Beats with the current duration. Keep each line's dependent keys as they are.

**What changes for an app.**

- A reset timer that is already armed keeps its deadline. A pulse scheduled with `playIn` whose onset has not arrived reads the duration when the onset arrives, so it uses the new value.
- An app that sets `duration` on one Beat directly used to have it overwritten by any recompute of `beats`, such as a change to `numBeats`. It is now overwritten only when the track's duration changes.
- Inside a batch of property changes, the push happens when the outermost batch ends. After a standalone `setProperties` returns, held beats are current.
- Like the connections observer every sound already has, a synchronous observer on Ember 3.13 and later keeps its object reachable until the object is destroyed. Removing a track from the audio service only deletes the register entry. A track the app is finished with should be destroyed. Record this; no code or README change in this cycle.

**Why the observer is synchronous in every supported version.** From Ember 3.13 on, the fourth argument `true` to the instance method forces a synchronous observer whatever the app's `_DEFAULT_ASYNC_OBSERVERS` setting is. Before 3.13 the instance method takes three arguments, ignores the fourth, and every observer is synchronous. The installed sources agree (3.28.12 on beta, 3.8.0-beta.1 on stable), and the existing connections observer already passes in every scenario. This is reasoning from source. The fix session confirms it with the tests below in each scenario.

**Tests.**

1. **Witness.** A held beat reads 35 on the line after `set('duration', 35)`, without reading `beats` again (the probe).
2. **Witness.** Shrink eight to four while holding a reference to a hidden step, then set duration to 35. The held hidden Beat reads 35 before regrowth. After regrowth, restored and newly created steps read 35.
3. **Witness.** `set('duration', 35)` then `playIn` on a held beat. Capture the delays passed to `_scheduleIndicator`, or drive a controlled clock, and assert the reset is armed at 35. The existing timer tests only wait for the indicator to clear, which 100 would also satisfy.
4. **Witness.** Hold the existing beats, call `setProperties({ duration: 35, numBeats: 6 })`, and read the held beats before reading `beats`. They read 35. Then read `beats`: six entries, all 35.
5. **Witness.** With one Beat in the bank destroyed, a duration change reaches a held live sibling and raises nothing. On the candidates the sibling stays at 100. **Control**, separately: after the track is destroyed its observer is gone; show that without setting a property on the destroyed track.
6. **Witness, beta only.** A rendering test in which `{{this.first.duration}}` appears before `{{#each this.track.beats}}` shows 35 after the change (the render probe). Stable has no rendering tests; do not add a rendering harness there.
7. Run the suite across beta's range (ember-try 3.8 to 4.12 plus classic) and stable's range (2.18, locked 3.8, and 3.24 with sync and async observers).

Changelogs: beta's existing agl entry stays accurate. Wording on stable is optional.

### Verification notes for the fix session

- /tmp/ember-qc-beta has leftover ember-try state: `node_modules` holds ember-source 3.28.12 against `~4.10.0` in package.json, and `.node_modules.ember-try`, `package.json.ember-try` and `yarn.lock.ember-try` are present. Before any run, remove the ember-try leftovers and `node_modules`, reinstall from yarn.lock, and confirm ember-source resolves to 4.10.x.
- Fix on the existing branches: `qc/dec2-beta` in /tmp/ember-qc-beta and `qc/dec2-stable` in /tmp/ember-qc-stable. Push them as `pending/dec2-release-qc-beta` and `pending/dec2-release-qc-v1`.
- Rerun the full matrices from "QC scope and evidence", then update the cycle summary and close the two beads.
