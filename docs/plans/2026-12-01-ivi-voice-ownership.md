# ember-audio-ivi: a destroyed sound keeps its links until its audio ends

Status: approved by Seth 2026-12-01, revised after an independent Fable review the same day (narrower disconnect rule; Track change moved to ember-audio-70l).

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

A *voice* is one started source node (an `AudioBufferSourceNode` or `OscillatorNode` from one `_play`). `Playable._play` adds each voice it starts to `this._voices` (a `Set`) and calls `node.addEventListener('ended', handler)` once. The voice is registered after `node.start()` returns, because `start` can throw. The set is created lazily per instance. The handler removes the voice from the set and, if the set is now empty and the sound is waiting to release its links (see 2), releases them. The release lives in the handler itself, not in an overridable hook, so a subclass cannot skip it.

Track keeps its own `onended` for now; `addEventListener` coexists with it. Moving Track onto the registry is part of ember-audio-70l.

`ended` covers every way a voice can finish:

- Natural end of a non-looping buffer.
- `stop`, `stopIn`, `stopAt`, `Track.pause` (all call `node.stop(t)`).
- A voice scheduled for the future (`playAt`, `playIn`): it is in the set from the moment `_play` schedules it, so it counts as unfinished until it has played out.
- Overlapping replays: each voice has its own entry.
- `stop(t)` before the scheduled start: the source finishes without playing and still fires `ended`.

A voice that never ends (an oscillator with no stop, a looping buffer) stays in the set forever. That is correct: its audio is still flowing through the links, and cutting them is the bug being fixed. The retained state is a few link records next to an audio graph that is already running indefinitely. A timeout would cut real audio, so there is none.

If a node has no `addEventListener` (test doubles, any engine without it), the voice is not added to the set. That sound falls back to today's behaviour: its claims are released at destroy.

The handler touches only plain JavaScript state (`Set`s, link records). It never calls `set` or the run loop, so it cannot trigger the autorun assertions of older Ember.

Two existing paths set properties on a sound after it may have been destroyed, and the ivi scenario (scheduled stop, then destroy) reaches both. They get guards in this patch: the `later()` timers in `_play`/`_stop` skip their `set` when `isDestroying || isDestroyed`, and Track's `onended` handler skips `stop()` likewise.

### 2. Connectable keeps claims while voices are unfinished

`willDestroy` in Connectable:

```text
remove the connections observer          (unchanged)
if this sound has no unfinished voices
  release all wired links now
else
  keep the claims; mark the sound as draining
when the last voice ends on a draining sound (in the registry handler)
  release all wired links
```

Release rule (revised after review). A link remembers when a sound asked for it to be disconnected while another sound still claimed it:

```text
releaseLink(link, disconnect)
  if disconnect and users === 1 → disconnect
  else if disconnect           → link.disconnectWanted = true
  users--
adding a claim                 → link.disconnectWanted = false
a destroyed sound's release    → releaseLink(link, link.disconnectWanted)
```

So destroying a sound never disconnects anything on its own, and a link someone removed while a destroyed sound was still holding it is disconnected when that sound lets go. This fixes the stuck link: if B removes its destination while A drains, B's release sees `users === 2` and marks the link; A's final release then disconnects it, so B does not keep playing through a route it removed.

Why not disconnect on every final release (Seth's first choice, revised 2026-12-01): `ended` fires when the source stops, not when a delay or reverb in the route stops ringing, so disconnecting the sound's own links then would cut tails that ring out today. And a sound whose voices cannot be tracked (see 1) would have its audio cut at destroy instead of playing out.

Behaviour change for the release notes: a destroyed sound with a voice that never ends (looping, or never stopped) holds its links forever, so a later removal of a shared link by another sound does not take effect while that voice plays. That follows from never cutting a playing voice.

Ordering detail: Connectable and Playable are separate mixins on the same objects (`Sound`, `Oscillator`). Connectable reads `this._voices` if present and treats a missing set as "no unfinished voices", so a Connectable without Playable releases at destroy, as today.

Replaced sources: today, a replay releases the old source's link (`old source → gain`) with `disconnect = false` so an overlapping earlier voice keeps sounding. That stays as it is. The old voice continues through the sound's own nodes and then through the links the sound still claims, which is what this design keeps alive.

### 3. Track: unchanged apart from the destroy guard

Moving Track's `onended` onto the registry moved to ember-audio-70l. Done here it caused a regression the review found (`play`, `stop`, `seek` would lose the seek when the stopped voice's `ended` arrived), and the ivi patch also lands on the stable `v1` line, which should not pick up Track behaviour changes.

### 4. Out of scope: `isPlaying` and Track on the registry

`isPlaying` is still driven by the `later()` timers in `_play`/`_stop`. Deriving it from the registry would fix two existing bugs (a plain `Sound` that plays to the end stays `isPlaying: true`; a stale `stopIn` timer can flip `isPlaying` false during a newer replay) but changes a public property's timing. Tracked as ember-audio-70l, together with moving Track's `onended` onto the registry.

## Ember 2.18–7.4 and v1/master

The change is plain JavaScript plus the Web Audio `ended` event. `willDestroy`, `_play`, `isDestroying` and `isDestroyed` exist across the whole supported range. No new Ember APIs. The routing code on `v1` is the same as on master apart from formatting, so the same patch applies: one PR for master, a matching one for `v1`.

## Tests (written first, real offline rendering)

Every destroy in the tests runs inside `run()`: `destroy()` only schedules `willDestroy`, so a destroy outside a run loop would let the next line run before any claim is given up.

1. Acceptance (bead): A and B share a bus to the destination. A plays with a stop scheduled, A is destroyed, then B removes its destination. A is audible up to its stop.
2. A future-scheduled voice: A is scheduled, destroyed before it starts, B edits. A's voice is heard.
3. The stuck link: as in 1, with a probe source feeding the bus. After A's voice has ended (suspend, await A's `ended`, resume), the bus is silent.
4. Overlapping voices: A's shorter voice ending does not release the links while the longer one still plays.
5. After a drain, B removing and re-adding its destination still disconnects and reconnects (no double release).
6. Destroying an idle sound: alone, it disconnects nothing; after B removed the shared link, it disconnects it.
7. A voice that cannot be tracked (no `addEventListener`) on a sound's own links plays out after destroy.
8. A destroyed Track with a scheduled stop plays to its stop, and its timers and `onended` do not set properties on the destroyed object.
9. Existing routing, playable and track tests pass unchanged.
