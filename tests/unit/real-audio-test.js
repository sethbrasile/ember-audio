import { Oscillator, Sampler, Sound } from 'ember-audio';
import { module, test } from 'qunit';

const rate = 44100;

function constantSound(audioContext) {
  const audioBuffer = audioContext.createBuffer(1, audioContext.length, rate);
  audioBuffer.getChannelData(0).fill(1);
  return Sound.create({ audioContext, audioBuffer });
}

module('Unit | Real audio', function () {
  for (const pan of [-0.25, 0.25]) {
    test(`first sampler play renders gain 0.5 and pan ${pan}`, async function (assert) {
      const audioContext = new OfflineAudioContext(2, 2048, rate);
      const sampler = Sampler.create({
        sounds: new Set([constantSound(audioContext)]),
        gain: 0.5,
        pan,
      });

      sampler.play();
      const rendered = await audioContext.startRendering();
      // A mono source follows the StereoPannerNode's equal-power law.
      const angle = ((pan + 1) * Math.PI) / 4;
      assert.ok(
        Math.abs(rendered.getChannelData(0)[1024] - 0.5 * Math.cos(angle)) <
          0.001,
        'left channel'
      );
      assert.ok(
        Math.abs(rendered.getChannelData(1)[1024] - 0.5 * Math.sin(angle)) <
          0.001,
        'right channel'
      );
    });
  }

  test('an oscillator created with zero gain is silent on first play', async function (assert) {
    const audioContext = new OfflineAudioContext(1, 2048, rate);
    const oscillator = Oscillator.create({
      audioContext,
      frequency: 440,
      gain: 0,
    });

    oscillator.play();
    const rendered = await audioContext.startRendering();
    assert.strictEqual(Math.max(...rendered.getChannelData(0)), 0);
  });

  test('onPlaySet applies each step at its own start time', async function (assert) {
    const audioContext = new OfflineAudioContext(1, 2048, rate);
    const sound = constantSound(audioContext);
    sound.removeConnection('panner');
    const gain = sound.getConnection('gain');
    gain
      .onPlaySet('gain')
      .to(0.25)
      .at(512 / rate);
    gain
      .onPlaySet('gain')
      .to(0.75)
      .at(1024 / rate);

    sound.play();
    const rendered = await audioContext.startRendering();
    const samples = rendered.getChannelData(0);
    assert.strictEqual(samples[256], 1, 'initial gain');
    assert.strictEqual(samples[768], 0.25, 'first step');
    assert.strictEqual(samples[1536], 0.75, 'second step');
  });
});
