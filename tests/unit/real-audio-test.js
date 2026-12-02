import { A } from '@ember/array';
import { run } from '@ember/runloop';
import { Connection, Oscillator, Sampler, Sound } from 'ember-audio';
import { module, test } from 'qunit';

const rate = 44100;

function constantSound(audioContext) {
  const audioBuffer = audioContext.createBuffer(1, audioContext.length, rate);
  audioBuffer.getChannelData(0).fill(1);
  return Sound.create({ audioContext, audioBuffer });
}

module('Unit | Real audio', function () {
  test('a reclaimed shared bus keeps its output after idle owners release it', async function (assert) {
    const ctx = new window.OfflineAudioContext(1, 2048, 44100);
    const bus = ctx.createGain();
    const owners = [constantSound(ctx), constantSound(ctx)];
    owners.forEach((sound) => {
      sound.set(
        'connections',
        A([
          sound.getConnection('audioSource'),
          Connection.create({ name: 'bus', node: bus }),
          sound.getConnection('destination'),
        ])
      );
    });

    const b = owners[1];
    const destination = b.getConnection('destination');
    b.removeConnection('destination');
    b.get('connections').pushObject(destination);
    owners.forEach((sound) => run(() => sound.destroy()));

    const probe = ctx.createConstantSource();
    probe.offset.value = 0.25;
    probe.connect(bus);
    probe.start();
    const rendered = await ctx.startRendering();
    assert.strictEqual(rendered.getChannelData(0)[1024], 0.25);
  });

  test('stopping an idle sound or oscillator leaves a subsequent voice playing', async function (assert) {
    const ctx = new window.OfflineAudioContext(1, 4096, 44100);
    const sound = constantSound(ctx);
    const oscillator = Oscillator.create({ audioContext: ctx, frequency: 440 });
    for (const idle of [sound, oscillator]) {
      idle.stop();
      idle.stopIn(0.005);
      assert.strictEqual(idle.get('isPlaying'), false);
    }
    sound.play();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.strictEqual(sound.get('isPlaying'), true, 'idle stop left no timer');
    sound.stop();
  });

  test('stop cancels a scheduled native source before its onset', async function (assert) {
    const ctx = new window.OfflineAudioContext(1, 2048, 44100);
    const sound = constantSound(ctx);
    sound.playAt(1024 / 44100);
    const source = sound.getNodeFrom('audioSource');
    const ended = new Promise((resolve) =>
      source.addEventListener('ended', resolve)
    );
    source.connect(ctx.destination);
    sound.stopAt(512 / 44100);
    const rendered = await ctx.startRendering();
    await ended;
    assert.ok(rendered.getChannelData(0).every((sample) => sample === 0));
  });

  test('stop reaches a source started directly by the app', async function (assert) {
    const ctx = new window.OfflineAudioContext(1, 2048, 44100);
    const sound = constantSound(ctx);
    const source = sound.getNodeFrom('audioSource');
    source.connect(ctx.destination);
    source.start();
    sound.stopAt(1024 / 44100);
    const rendered = await ctx.startRendering();
    const samples = rendered.getChannelData(0);
    assert.ok(samples[512] > 0, 'directly started source was audible');
    assert.strictEqual(samples[1536], 0, 'fallback stop reached that source');
  });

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
