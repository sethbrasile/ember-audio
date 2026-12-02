# Changelog

Every release since 1.0.0, newest first. Each heading links to that version's full release notes.

`ember install ember-audio` installs the current stable release. To try a 1.1.0 beta, run `ember install ember-audio@beta`.

## 1.1.0-beta.1 (unreleased)

- Lowering a BeatTrack’s `numBeats` now shortens the pattern you hear. Looking up a step past the new end returns `undefined`. Increase `numBeats` again to restore those steps with their active settings. Changing the track’s `duration` updates the indicator timing for existing steps as well as new ones.

## [1.1.0-beta.0](https://github.com/sethbrasile/ember-audio/releases/tag/v1.1.0-beta.0) (2026-12-02, beta)

A preview of 1.1.0, built from `master`. The public API, dependencies and Node range are unchanged from 1.0.2, and every 1.0.2 fix is in. If something that works on 1.0.2 behaves differently on the beta, please [open an issue](https://github.com/sethbrasile/ember-audio/issues).

- Fixed: `audio.getBeatTrack(name)` returns the track after `asBeatTrack(name)` loads it (in 1.0.2 a loaded beat track was never registered). If a sample fails to load, nothing is registered and you can call `asBeatTrack(name)` again.
- Fixed: concurrent `asFont(name)` calls wait for the same decoded font (in 1.0.2 the second caller could get a font with no notes), and a failed load can be retried under the same name.
- Added: `createTimeObject` is exported from `ember-audio/utils`.

## [1.0.2](https://github.com/sethbrasile/ember-audio/releases/tag/v1.0.2) (2026-12-02)

- Negative pan moves a sound to the left. Before 1.0.2 it played centered.
- A `0` for an oscillator's `gain` or `frequency`, or for a filter's `frequency`, `q` or `gain`, is applied. Before 1.0.2 a zero was treated as unset and the Web Audio default played.
- A filter's `q` takes effect, both when the oscillator starts and through `oscillator.update('lowpass.q', 2)`. Before 1.0.2 it was ignored.

Upgrading needs no code changes, but negative pan, a `0` gain or frequency, and a filter `q` now sound the way you set them. The [1.0.2 release notes](https://github.com/sethbrasile/ember-audio/releases/tag/v1.0.2) say how to keep the old sound for the first two.

## [1.0.1](https://github.com/sethbrasile/ember-audio/releases/tag/v1.0.1) (2026-12-01)

- You can set gain and pan, and start a sampler, right after creating a sound, with either setting of Ember's `default-async-observers`.
- Editing the route of a playing or scheduled sound leaves it stoppable. Inserting or removing an effect disconnects the old signal path, so audio reaches the output once.
- Sounds can share an output bus, and app-wired stereo channels stay connected when another route changes. A route supplied as an Ember `ArrayProxy` picks up live edits.
- Fixes to the audio service and module exports let the addon load on newer Ember versions and build with Vite. Tested on Ember 2.18 through 7.4.

Upgrading from 1.0.0: audio now loads through `window.fetch`. If your app imports `fetch` from `'fetch'`, add `ember-fetch` to your own dependencies. If your tests mock requests, the mock has to intercept `window.fetch` (the [1.0.1 release notes](https://github.com/sethbrasile/ember-audio/releases/tag/v1.0.1) list which Pretender versions do).

## [1.0.0](https://github.com/sethbrasile/ember-audio/releases/tag/v1.0.0) (2023-02-21)

First stable release, identical to 1.0.0-beta.1 apart from the version number.
