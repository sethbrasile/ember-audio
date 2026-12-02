# ember-audio-ivi: a destroyed sound keeps its links until its audio ends

Status: design approved by Seth 2026-12-01 (disconnect on final release). Pending independent review.

## Problem

`addon/mixins/connectable.js`. Web Audio coalesces identical port connections, so two sounds whose routes both contain the same pair of nodes (for example an app-supplied master bus followed by `audioContext.destination`) share one physical link. `getLink`/`releaseLink` reference-count these links: a sound adds a claim when its route includes the link and gives the claim up when its route stops including it. The last claimant to give up a link disconnects it.

`willDestroy` gives up every claim immediately, without disconnecting:

```text
A and B share bus → destination (users = 2)
A plays a long sample
A.destroy()                → releaseLink(link, false); users = 1
B.removeConnection('destination')
                           → releaseLink(link, true); users === 1 → disconnect
A's still-playing voice goes silent
```

The comment in `willDestroy` states the intended policy: "A previously scheduled sound may finish after its Ember object dies." The early release contradicts it. The `v1` branch has the same routing logic (formatting differs only), so the fix lands on both lines.

## Design

### 1. One voice registry in Playable, one `ended` listener per voice

A *voice* is one started source node (an `AudioBufferSourceNode` or `OscillatorNode` from one `_play`). `Playable._play` adds each voice it starts to `this._voices` (a `Set`) and calls `node.addEventListener('ended', handler)` once. The handler removes the voice from the set and then calls `this._voiceEnded(node)`, a hook that does nothing by default.

This is the only `ended` listener the addon registers. `Track` stops assigning `onended` (see 3).

`ended` covers every way a voice can finish:

- Natural end of a non-looping buffer.
- `stop`, `stopIn`, `stopAt`, `Track.pause` (all call `node.stop(t)`).
- A voice scheduled for the future (`playAt`, `playIn`): it is in the set from the moment `_play` schedules it, so it counts as unfinished until it has played out.
- Overlapping replays: each voice has its own entry.
- `stop(t)` before the scheduled start: the source finishes without playing and still fires `ended`.

A voice that never ends (an oscillator with no stop, a looping buffer) stays in the set forever. That is correct: its audio is still flowing through the links, and cutting them is the bug being fixed. The retained state is a few link records next to an audio graph that is already running indefinitely. A timeout would cut real audio, so there is none.

If a node has no `addEventListener` (test doubles, any engine without it), the voice is not added to the set. That sound falls back to today's behaviour: its claims are released at destroy.

The handler touches only plain JavaScript state (`Set`s, link records) for ivi's purposes. Anything that sets Ember properties from it is wrapped in `join` from `@ember/runloop` and skipped when `isDestroying || isDestroyed` (see 3). `ended` fires outside the run loop, and older Ember (2.18 era) asserts on autoruns in tests.

### 2. Connectable keeps claims while voices are unfinished

`willDestroy` in Connectable:

```text
remove the connections observer          (unchanged)
if this sound has no unfinished voices
  release all wired links now
else
  keep the claims; mark the sound as draining
when the last voice ends on a draining sound (from _voiceEnded / the registry)
  release all wired links
```

"Release" here means `releaseLink(link, true)` for each link in `_wiredLinks`: the last claimant disconnects. This changes today's `releaseLink(link, false)` at destroy.

Why disconnect (Seth, 2026-12-01): waiting without disconnecting leaves a stuck link in exactly the ivi sequence. If B removes its destination while A still holds the shared link, B's `releaseLink` sees `users === 2` and leaves the link connected. When A later finishes and releases without disconnecting, `users` reaches 0 and nothing ever disconnects it, so B keeps playing through a route it removed. Disconnecting on the final release matches how route edits already behave.

Consequence to note in the release notes: destroying a sound that was the last ember-audio user of a link now disconnects that link. An app that also feeds its own raw Web Audio nodes into such a bus loses that path when the sound is destroyed. Route edits already have this effect today.

Ordering detail: Connectable and Playable are separate mixins on the same objects (`Sound`, `Oscillator`). Connectable reads `this._voices` if present and treats a missing set as "no unfinished voices", so a Connectable without Playable keeps today's immediate release (now with disconnect).

Replaced sources: today, a replay releases the old source's link (`old source → gain`) with `disconnect = false` so an overlapping earlier voice keeps sounding. That stays as it is. The old voice continues through the sound's own nodes and then through the links the sound still claims, which is what this design keeps alive.

### 3. Track uses the registry instead of `onended`

Today `Track.play` assigns `source.onended = () => this.stop()` so a natural end resets `startOffset` to 0, and `pause`/`stop` overwrite it with a no-op. Moving this onto the registry:

```text
Track._voiceEnded(node)
  if node is not this track's current source → ignore
  if node was ended by pause                 → ignore
  if destroying or destroyed                 → ignore
  join(() => this.stop())
```

`pause` records the paused source (for example in a `WeakSet`) before calling `node.stop()`. `Track.stop` no longer needs to clear `onended`.

Behaviour differences, both fixes:

- Calling `play()` twice without stopping: today the first source's `onended` is still set, so when the first voice ends it calls `stop()` and kills the second. With the current-source check, only the newest voice's end resets the track.
- `this.stop()` from `ended` now runs inside a run loop.

`stopIn`/`stopAt` on a Track keep today's behaviour: the voice's end resets `startOffset` to 0.

### 4. Out of scope: `isPlaying` from the registry

`isPlaying` is still driven by the `later()` timers in `_play`/`_stop`. Deriving it from the registry would fix two existing bugs (a plain `Sound` that plays to the end stays `isPlaying: true`; a stale `stopIn` timer can flip `isPlaying` false during a newer replay) but changes a public property's timing. Tracked separately as its own bead.

## Ember 2.18–7.4 and v1/master

The change is plain JavaScript plus the Web Audio `ended` event. `willDestroy`, `_play`, `join`, `isDestroying` and `isDestroyed` exist across the whole supported range. No new Ember APIs. The routing code on `v1` is the same as on master apart from formatting, so the same patch applies: one PR for master, a matching one for `v1`.

## Tests (written first, real offline rendering)

1. Acceptance (bead): A and B share a bus to the destination. A plays a constant buffer with a stop scheduled. A is destroyed, then B removes its destination connection. A's output is audible up to its scheduled stop and silent after. All steps happen before rendering starts, so the test also runs where an offline render cannot be suspended (Firefox).
2. Final release disconnects (Chrome, `suspend`): same setup, but suspend after A's voice has ended and its `ended` event has fired, then have B remove its destination while a probe source feeds the bus. The bus is silent after the edit.
3. A future-scheduled voice: A is scheduled with `playAt`, destroyed before it starts, B edits. A's voice is heard when it starts.
4. A destroyed sound with no unfinished voices releases and disconnects immediately (the existing "last sound to release a shared bus" behaviour, through destroy).
5. Track: the natural end of the current voice resets `startOffset`; the end of a paused voice does not; the end of an older overlapping voice does not stop the newer one.
6. A node without `addEventListener` falls back to release at destroy.
7. Existing routing, playable and track tests pass unchanged, except where they assert `onended` assignment directly.
