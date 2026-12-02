# Ember-audio

[![CircleCI](https://circleci.com/gh/sethbrasile/ember-audio.svg?style=svg)](https://circleci.com/gh/sethbrasile/ember-audio)
[![codecov](https://codecov.io/gh/sethbrasile/ember-audio/branch/master/graph/badge.svg)](https://codecov.io/gh/sethbrasile/ember-audio) [![Code Climate](https://codeclimate.com/github/sethbrasile/ember-audio/badges/gpa.svg)](https://codeclimate.com/github/sethbrasile/ember-audio) [![Issue Count](https://codeclimate.com/github/sethbrasile/ember-audio/badges/issue_count.svg)](https://codeclimate.com/github/sethbrasile/ember-audio) [![Ember Observer Score](https://emberobserver.com/badges/ember-audio.svg)](http://emberobserver.com/addons/ember-audio) [![Greenkeeper badge](https://badges.greenkeeper.io/sethbrasile/ember-audio.svg)](https://greenkeeper.io/)

#### Installation
`ember install ember-audio`

#### [Interactive Demo/Documentation](http://sethbrasile.github.io/ember-audio)

Ember Audio provides an `audio` service and various classes/mixins that make
working with the Web Audio API super EZ.

Ember Audio aims to simplify sampling, triggering, routing, scheduling,
synthesizing, soundfonts, and working with audio in-general.

[EZ Web Audio](https://sethbrasile.github.io/ez-web-audio/) brings Ember Audio's
sounds, tracks, and samplers to a standalone TypeScript library. It's designed
as a natural replacement for Ember Audio, including in existing Ember apps.
Ember Audio remains maintained. A migration guide and a detailed comparison of
the two libraries are planned.

___

**Note**: Target browsers must be modern! The list of supported browsers at
the moment is pretty small. Please check http://caniuse.com/#feat=audio-api.

#### Need your help!
Please give me feedback/suggestions if you have any. Pull requests and issues
are welcome. You can also contact me on the Ember community discord: `@sethbrasile`.

#### Using Ember Audio?
Please let me know if you're building something with Ember Audio! It's a fairly
large project, and I would love to know if it's working out for people! You can
contact me via `@sethbrasile` on the ember community slack, or via email.


Compatibility
------------------------------------------------------------------------------

* Ember.js v2.18 through v7.4
* Ember CLI v3.8 through v7.4, with either the classic build or Vite
* Ember CLI v2.13 through v3.7 probably work, but aren't tested
* Node.js v10 or above (v6 and v8 still work too)
  * On Node.js below v20, a new install with yarn stops on an engine check, because some of `ember-cli-babel` 7's current dependencies require Node.js v20. Install with `yarn add --dev ember-audio --ignore-engines` (the addon itself runs fine there)
* Should work in any browser with the Web Audio API and `fetch`. Tested in Chrome and Firefox; Safari isn't tested

ember-audio works whether Ember's `default-async-observers` optional feature is on or off.

* `ember serve`
* Visit your app at http://localhost:4200/ember-audio/.


Upgrading from 1.0.1 to 1.0.2
------------------------------------------------------------------------------

Negative pan values now move sounds and samples to the left. Use `-1` for
full left, `0` for center, and `1` for full right. If you used a negative
value and want to keep the centered sound you heard in 1.0.1, use `0`.

An oscillator created with `gain: 0` starts muted. Filter resonance accepts
zero as well. For example, `oscillator.update('lowpass.q', 2)` changes the
resonance of an existing low-pass filter while the oscillator plays.


Upgrading from 1.0.0 to 1.0.1
------------------------------------------------------------------------------

Audio loads now use `window.fetch`. If your app uses `import fetch from 'fetch'`
and relied on ember-audio to install `ember-fetch`, add `ember-fetch` to your
app's own dependencies.

If you mock audio requests in tests, make sure your mock intercepts
`window.fetch`. With Pretender 2.0.0 the request reached the network.
Pretender 2.1.0, 2.1.2, and 3.4.7 intercepted it.

Ember's `settled()` can finish while audio is still loading. To wait for a
decoded sound, await the promise returned by `asSound()` before asserting on it.

```js
const sound = await audio.load('/audio/kick.wav').asSound('kick');
```


Usage
------------------------------------------------------------------------------

## Building yuidoc Documentation

* `ember ember-cli-yuidoc`

For more information on using ember-cli, visit [http://ember-cli.com/](http://ember-cli.com/).
[Longer description of how to use the addon in apps.]


Contributing
------------------------------------------------------------------------------

See the [Contributing](CONTRIBUTING.md) guide for details.


License
------------------------------------------------------------------------------

This project is licensed under the [MIT License](LICENSE.md).
