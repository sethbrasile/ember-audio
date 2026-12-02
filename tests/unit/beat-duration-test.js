import { run } from '@ember/runloop';
import { BeatTrack } from 'ember-audio';
import { module, test } from 'qunit';

module('Unit | Beat duration', function (hooks) {
  let track;
  hooks.beforeEach(function () {
    track = BeatTrack.create({ play() {}, playIn() {} });
  });
  hooks.afterEach(function () {
    if (!track.isDestroyed) run(() => track.destroy());
  });

  test('a held beat changes on the line after a duration write', function (assert) {
    const beat = track.get('beats')[0];
    track.set('duration', 35);
    assert.strictEqual(beat.get('duration'), 35);
  });

  test('hidden, restored and new steps use the track duration', function (assert) {
    track.set('numBeats', 8);
    const hidden = track.get('beats')[7];
    track.set('numBeats', 4);
    assert.strictEqual(track.get('beats').length, 4);
    track.set('duration', 35);
    assert.strictEqual(hidden.get('duration'), 35);
    track.set('numBeats', 9);
    const beats = track.get('beats');
    assert.strictEqual(beats[7], hidden);
    assert.strictEqual(beats[7].get('duration'), 35);
    assert.strictEqual(beats[8].get('duration'), 35);
  });

  test('playIn arms both indicator resets for the new duration', function (assert) {
    const beat = track.get('beats')[0];
    const calls = [];
    beat._scheduleIndicator = (callback, delay) =>
      calls.push({ callback, delay });
    track.set('duration', 35);
    beat.playIn(0.25);
    assert.deepEqual(
      calls.map((call) => call.delay),
      [250, 250]
    );
    calls.slice().forEach((call) => call.callback());
    assert.deepEqual(
      calls.slice(2).map((call) => call.delay),
      [35, 35]
    );
  });

  test('batched duration and length reach held steps before the next beats read', function (assert) {
    const held = track.get('beats');
    track.setProperties({ duration: 35, numBeats: 6 });
    assert.deepEqual(
      held.map((beat) => beat.get('duration')),
      [35, 35, 35, 35]
    );
    assert.deepEqual(
      track.get('beats').map((beat) => beat.get('duration')),
      [35, 35, 35, 35, 35, 35]
    );
  });

  test('a destroyed beat leaves its live sibling responsive to duration', function (assert) {
    const [first, second] = track.get('beats');
    run(() => first.destroy());
    track.set('duration', 35);
    assert.strictEqual(second.get('duration'), 35);
  });

  test('the track releases its duration observer at destroy', function (assert) {
    // Observe the explicit instance API. The computed dependency on duration
    // differs across Ember versions and is independent of this observer.
    const registrations = new Set();
    const Tracked = BeatTrack.extend({
      addObserver(key, target, method, sync) {
        if (key === 'duration' && target === this && sync)
          registrations.add(method);
        return this._super(...arguments);
      },
      removeObserver(key, target, method, sync) {
        if (key === 'duration' && target === this && sync)
          registrations.delete(method);
        return this._super(...arguments);
      },
    });
    const observed = Tracked.create();
    run(() => observed.destroy());
    assert.strictEqual(registrations.size, 0);
  });
});
