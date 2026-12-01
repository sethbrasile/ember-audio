import EmberObject, { computed } from '@ember/object';
import { addObserver } from '@ember/object/observers';
import { run } from '@ember/runloop';
import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import { BeatTrack, Note, Sampler, Sound } from 'ember-audio';
import { flatten } from 'consumer/utils/array-methods';
import { zeroify } from 'consumer/utils/utils';

function observerMode() {
  const subject = EmberObject.create({ value: 0 });
  let fired = false;
  let immediate;
  addObserver(subject, 'value', null, () => {
    fired = true;
  });
  run(() => {
    subject.set('value', 1);
    immediate = fired;
  });
  subject.destroy();
  return immediate ? 'sync' : 'async';
}

module('Packed addon upgrade', function (hooks) {
  setupTest(hooks);

  test(`published API with ${observerMode()} observers`, async function (assert) {
    const audio = this.owner.lookup('service:audio');
    assert.ok(audio, 'the app resolves the service');
    assert.strictEqual(zeroify(3), '03');
    assert.deepEqual(Array.from(flatten([[1], [2]])), [1, 2]);
    assert.strictEqual(Note.create({ identifier: 'A4' }).get('frequency'), 440);

    const offsets = [];
    const beatTrack = BeatTrack.create({
      numBeats: 2,
      playIn(offset) {
        offsets.push(offset);
      },
    });
    beatTrack.playBeats(120);
    assert.deepEqual(offsets, [0, 0.5], 'the host can schedule its beats');

    const ctx = new OfflineAudioContext(2, 1024, 44100);
    const buffer = ctx.createBuffer(1, 1024, 44100);
    buffer.getChannelData(0).fill(1);
    const sound = Sound.create({ audioContext: ctx, audioBuffer: buffer });
    Sampler.create({ sounds: new Set([sound]), gain: 0.5, pan: 0 }).play();
    const rendered = await ctx.startRendering();
    for (const channel of [0, 1]) {
      assert.ok(
        Math.abs(rendered.getChannelData(channel)[512] - Math.SQRT1_2 * 0.5) <
          0.001,
        `channel ${channel} plays at the requested level`
      );
    }
  });

  test('sampler subclasses can compute their gain and pan', function (assert) {
    const MixerChannel = Sampler.extend({
      gain: computed('volume', function () {
        return this.get('volume') / 100;
      }),
      pan: computed('balance', function () {
        return this.get('balance') / 100;
      }),
    });
    const ctx = new OfflineAudioContext(2, 1024, 44100);
    const buffer = ctx.createBuffer(1, 1024, 44100);
    const sound = Sound.create({ audioContext: ctx, audioBuffer: buffer });
    const channel = MixerChannel.create({
      sounds: new Set([sound]),
      volume: 25,
      balance: 75,
    });
    channel.play();
    assert.strictEqual(sound.getNodeFrom('gain').gain.value, 0.25);
    assert.strictEqual(sound.getNodeFrom('panner').pan.value, 0.75);
    channel.set('volume', 50);
    channel.play();
    assert.strictEqual(sound.getNodeFrom('gain').gain.value, 0.5);
  });
});
