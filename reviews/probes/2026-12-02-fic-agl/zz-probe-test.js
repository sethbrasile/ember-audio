import { module, test } from 'qunit';
import { BeatTrack, Connection, Sound } from 'ember-audio';

const rate = 44100;
const at = (frame) => frame / rate;
const canPause = Boolean(OfflineAudioContext.prototype.suspend);

function context() {
  return new OfflineAudioContext(1, 4096, rate);
}
function makeSound(ctx) {
  const buffer = ctx.createBuffer(2, ctx.length, rate);
  for (let ch = 0; ch < 2; ch++) {
    buffer.getChannelData(ch).fill(1);
  }
  return Sound.create({ audioContext: ctx, audioBuffer: buffer });
}
function gain(name, perPlay = false) {
  return Connection.create({
    name,
    source: 'audioContext',
    createCommand: 'createGain',
    createdOnPlay: perPlay,
  });
}
async function editAt(ctx, frame, edit) {
  const paused = ctx.suspend(at(frame));
  const done = ctx.startRendering();
  await paused;
  try {
    edit();
  } finally {
    await ctx.resume();
  }
  return done;
}

module('ZZPROBE', function () {
  test('replay: shared gain upstream of per-play node', async function (assert) {
    const ctx = context();
    const sound = makeSound(ctx);
    // source, gain(shared), effect(per-play), panner, destination
    sound.get('connections').insertAt(2, gain('effect', true));
    sound.play();
    sound.playAt(at(512));
    const data = (await ctx.startRendering()).getChannelData(0);
    assert.strictEqual(
      [256, 1024, 2048].map((f) => data[f].toFixed(3)).join(','),
      '1.000,2.000,2.000',
      'two unit voices sum to 2'
    );
  });

  test('replay x3: shared gain upstream of per-play node', async function (assert) {
    const ctx = context();
    const sound = makeSound(ctx);
    sound.get('connections').insertAt(2, gain('effect', true));
    sound.play();
    sound.playAt(at(512));
    sound.playAt(at(1024));
    const data = (await ctx.startRendering()).getChannelData(0);
    assert.strictEqual(
      [256, 768, 2048].map((f) => data[f].toFixed(3)).join(','),
      '1.000,2.000,3.000',
      'three unit voices sum to 3'
    );
  });

  test('edit: per-play node inserted after shared gain with two voices', async function (assert) {
    if (!canPause) {
      assert.ok(true, 'skipped');
      return;
    }
    const ctx = context();
    const sound = makeSound(ctx);
    sound.play();
    sound.playAt(at(256));
    const rendered = await editAt(ctx, 1024, () =>
      sound.get('connections').insertAt(2, gain('effect', true))
    );
    const data = rendered.getChannelData(0);
    assert.strictEqual(
      [512, 2048].map((f) => data[f].toFixed(3)).join(','),
      '2.000,2.000',
      'two unit voices still sum to 2 after the insert'
    );
  });

  test('control: per-play node before shared gain', async function (assert) {
    const ctx = context();
    const sound = makeSound(ctx);
    sound.get('connections').insertAt(1, gain('effect', true));
    sound.play();
    sound.playAt(at(512));
    const data = (await ctx.startRendering()).getChannelData(0);
    assert.strictEqual(
      [256, 1024, 2048].map((f) => data[f].toFixed(3)).join(','),
      '1.000,2.000,2.000'
    );
  });

  test('agl: held beats array after duration change', function (assert) {
    const track = BeatTrack.create({ playIn() {}, play() {} });
    const held = track.get('beats');
    track.set('duration', 35);
    assert.strictEqual(held[0].get('duration'), 35, 'held beat sees 35');
  });
});
