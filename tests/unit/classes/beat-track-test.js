import { BeatTrack, Sound } from 'ember-audio';
import ContextMock from '../../helpers/context-mock';
import AudioBufferMock from '../../helpers/audio-buffer-mock';
import { run } from '@ember/runloop';
import { module, test } from 'qunit';

module('Unit | Class | beat track', function () {
  test('it exists', function (assert) {
    let result = BeatTrack.create();
    assert.ok(result);
  });

  test('resizing limits playback to visible steps and restores the hidden pattern', function (assert) {
    const offsets = [];
    const track = BeatTrack.create({
      numBeats: 8,
      playIn(offset) {
        offsets.push(offset);
      },
    });
    const original = track.get('beats');
    original[0].set('active', true);
    original[6].set('active', true);

    track.set('numBeats', 4);
    const shortened = track.get('beats');
    assert.strictEqual(shortened.length, 4);
    assert.strictEqual(shortened[6], undefined);
    assert.ok(shortened.every((beat, i) => beat === original[i]));
    track.playBeats(120);
    assert.deepEqual(offsets, [0, 0.5, 1, 1.5]);
    offsets.length = 0;
    track.playActiveBeats(120);
    assert.deepEqual(offsets, [0]);

    track.set('duration', 35);
    assert.ok(track.get('beats').every((beat) => beat.get('duration') === 35));
    track.set('numBeats', 8);
    const restored = track.get('beats');
    assert.strictEqual(restored[6], original[6]);
    assert.ok(restored[6].get('active'));
    assert.ok(restored.every((beat) => beat.get('duration') === 35));
    offsets.length = 0;
    track.playActiveBeats(120);
    assert.deepEqual(offsets, [0, 3]);

    track.set('numBeats', 12);
    const extended = track.get('beats');
    assert.strictEqual(extended.length, 12);
    assert.ok(original.every((beat, i) => extended[i] === beat));
    const added = extended.slice(8);
    assert.ok(added.every((beat) => !beat.get('active')));
    assert.ok(added.every((beat) => beat.get('duration') === 35));
    run(() => extended.forEach((beat) => beat.destroy()));
  });

  test('playActiveBeats method calls _callPlayMethodOnBeats with "playIn" as first param', function (assert) {
    assert.expect(1);
    let result = BeatTrack.create();
    result._callPlayMethodOnBeats = (arg1) =>
      assert.strictEqual(arg1, 'playIn');
    result.playBeats(0, 0);
  });

  test('playActiveBeats method calls _callPlayMethodOnBeats with "ifActivePlayIn" as first param', function (assert) {
    assert.expect(1);
    let result = BeatTrack.create();
    result._callPlayMethodOnBeats = (arg1) =>
      assert.strictEqual(arg1, 'ifActivePlayIn');
    result.playActiveBeats(0, 0);
  });

  test('_callPlayMethodOnBeats method calls "method" arg on all beats in beats array', function (assert) {
    let audioContext = ContextMock.create();
    let audioBuffer = AudioBufferMock.create();
    let counter = 0;
    let sound = Sound.create({
      audioContext,
      audioBuffer,

      playIn() {
        counter++;
      },
    });

    let result = BeatTrack.create();
    let sounds = result.get('sounds');

    sounds.add(sound);

    result._callPlayMethodOnBeats('playIn', 120);
    assert.strictEqual(counter, 4);
  });
});
