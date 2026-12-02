import { module, skip, test } from 'qunit';
import { Connection, Sampler, Sound } from 'ember-audio';

const rate = 44100;
const canPause = Boolean(OfflineAudioContext.prototype.suspend);
const testWithPause = canPause ? test : skip;
const at = (frame) => frame / rate;

function context() {
  return new OfflineAudioContext(1, 4096, rate);
}

function makeSound(ctx, changing = false) {
  // Stereo unity remains unity through the sampler's centered panner.
  const buffer = ctx.createBuffer(2, ctx.length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      data[i] = changing ? i / 4096 : 1;
    }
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

function measure(assert, buffer, frames, expected, witness) {
  const channel = buffer.getChannelData(0);
  frames.forEach((frame, i) => {
    const actual = channel[frame];
    assert.ok(
      Math.abs(actual - expected[i]) < 0.001,
      `${witness}, frame ${frame}: expected ${expected[i]}, heard ${actual}`
    );
  });
}

async function editAt(ctx, frame, edit) {
  // Firefox can render the edited graph after all voices are queued.
  // Tests that require an actual mid-render clock use testWithPause.
  if (!canPause) {
    edit();
    return ctx.startRendering();
  }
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

module('Unit | Play routing', function () {
  test('scheduled automation starts at the source onset', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const sound = makeSound(ctx);
    sound.getConnection('gain').onPlaySet('gain').to(0).at(at(512));
    sound.playAt(at(1024));
    measure(
      assert,
      await ctx.startRendering(),
      [768, 1280, 1792],
      [0, 1, 0],
      'original step'
    );
  });

  testWithPause(
    'steps use playAt, playIn and immediate onset at a nonzero clock',
    async function (assert) {
      assert.expect(16);
      for (const method of ['playIn', 'playAt', 'play', 'past']) {
        const ctx = context();
        const sound = makeSound(ctx);
        sound.getConnection('gain').onPlaySet('gain').to(0).at(at(512));
        const immediate = method === 'play' || method === 'past';
        const result = await editAt(ctx, 1024, () => {
          assert.strictEqual(Math.round(ctx.currentTime * rate), 1024);
          if (method === 'past') {
            sound.playAt(at(256));
          } else {
            sound[method](at(method === 'playAt' ? 2048 : 1024));
          }
        });
        measure(
          assert,
          result,
          immediate ? [768, 1280, 1792] : [1792, 2304, 2816],
          [0, 1, 0],
          method
        );
      }
    }
  );

  test('explicitly anchored linear and exponential ramps use the scheduled onset', async function (assert) {
    assert.expect(8);
    for (const type of ['linear', 'exponential']) {
      const ctx = context();
      const sound = makeSound(ctx);
      const volume = sound.getConnection('gain');
      volume.onPlaySet('gain').to(0.25);
      volume.onPlaySet('gain').to(1).endingAt(at(1024), type);
      sound.playAt(at(1024));
      measure(
        assert,
        await ctx.startRendering(),
        [512, 1024, 1536, 2560],
        [0, 0.25, type === 'linear' ? 0.625 : 0.5, 1],
        type
      );
    }
  });

  test('edits reach every queued first hop', async function (assert) {
    assert.expect(10);
    for (const mute of [false, true]) {
      const ctx = context();
      const sound = makeSound(ctx);
      sound.playAt(at(256));
      sound.stopAt(at(3072));
      sound.playAt(at(512));
      sound.stopAt(at(2048));
      if (mute) {
        const node = ctx.createGain();
        node.gain.value = 0;
        sound
          .get('connections')
          .insertAt(1, Connection.create({ name: 'mute', node }));
      }
      measure(
        assert,
        await ctx.startRendering(),
        [128, 384, 768, 2304, 3328],
        mute ? [0, 0, 0, 0, 0] : [0, 1, 2, 1, 0],
        'queued first hop'
      );
    }
  });

  test('removing a mute restores both voices at their original positions', async function (assert) {
    assert.expect(5);
    const ctx = context();
    const sound = makeSound(ctx, true);
    sound.playAt(at(256));
    sound.stopAt(at(3072));
    sound.playAt(at(512));
    sound.stopAt(at(2048));
    const mute = gain('mute');
    mute.onPlaySet('gain').to(0);
    sound.get('connections').insertAt(1, mute);
    const result = await editAt(ctx, 1024, () =>
      sound.removeConnection('mute')
    );
    measure(
      assert,
      result,
      [384, 768, 1280, 2304, 3328],
      [
        canPause ? 0 : 128 / 4096,
        canPause ? 0 : 768 / 4096,
        (1024 + 768) / 4096,
        2048 / 4096,
        0,
      ],
      'continuous positions'
    );
  });

  test('scheduled sampler hits keep independent fades', async function (assert) {
    assert.expect(16);
    for (const memberCount of [1, 2]) {
      const ctx = context();
      const members = [];
      for (let i = 0; i < memberCount; i++) {
        const sound = makeSound(ctx);
        const envelope = gain('hitEnvelope', true);
        sound.get('connections').insertAt(1, envelope);
        envelope.onPlaySet('gain').to(1).at(0);
        envelope.onPlaySet('gain').to(0).endingAt(at(2048), 'linear');
        members.push(sound);
      }
      const sampler = Sampler.create({ sounds: new Set(members) });
      const starts = memberCount === 1 ? [256, 1280] : [256, 768, 1280];
      starts.forEach((frame) => sampler.playAt(at(frame)));
      const frames = [128, 512, 1024, 1536, 2304, 2560, 3072, 3584];
      const expected = frames.map((frame) =>
        starts.reduce(
          (sum, start) =>
            sum + (frame < start ? 0 : Math.max(0, 1 - (frame - start) / 2048)),
          0
        )
      );
      measure(
        assert,
        await ctx.startRendering(),
        frames,
        expected,
        'queued sampler'
      );
    }
  });

  testWithPause(
    'immediate sampler retriggers fade independently',
    async function (assert) {
      assert.expect(4);
      for (const privateGain of [true, false]) {
        const ctx = context();
        const sound = makeSound(ctx);
        const sampler = Sampler.create({ sounds: new Set([sound]) });
        const envelope = gain('envelope', privateGain);
        sound.get('connections').insertAt(1, envelope);
        envelope.onPlaySet('gain').to(1).at(0);
        envelope.onPlaySet('gain').to(0).endingAt(at(2048), 'linear');
        sampler.play();
        const before = envelope.node;
        const rendered = await editAt(ctx, 1024, () => sampler.play());
        assert.strictEqual(envelope.node !== before, privateGain);
        measure(
          assert,
          rendered,
          [2304],
          [privateGain ? 0.375 : 0],
          'immediate retrigger'
        );
      }
    }
  );

  test('simultaneous hits retain a live shared fader', async function (assert) {
    assert.expect(6);
    for (const privateGain of [true, false]) {
      const ctx = context();
      const sound = makeSound(ctx);
      const envelope = gain('envelope', privateGain);
      sound.get('connections').insertAt(1, envelope);
      const fader = sound.getNodeFrom('gain');
      envelope.onPlaySet('gain').to(0.25);
      sound.play();
      const first = envelope.node;
      envelope.get('startingValues').clear();
      envelope.onPlaySet('gain').to(0.75);
      sound.play();
      sound.changeGainTo(0.5).from('ratio');
      assert.strictEqual(fader, sound.getNodeFrom('gain'));
      assert.strictEqual(envelope.node !== first, privateGain);
      measure(
        assert,
        await ctx.startRendering(),
        [1024],
        [privateGain ? 0.5 : 0.75],
        'two hits'
      );
    }
  });

  test('shared and endpoint-only automation follows the native parameter timeline', async function (assert) {
    assert.expect(29);
    for (const scenario of ['merged', 'bare', 'anchored', 'live volume']) {
      const frames = [512, 1280, 1792, 2304, 2816, 3584];
      const renders = [];
      for (const native of [true, false]) {
        const ctx = context();
        const sound = makeSound(ctx);
        const connection = sound.getConnection('gain');
        const node = native ? ctx.createGain() : connection.node;
        if (native) {
          node.connect(ctx.destination);
        }
        // A continuously sounding independent input also reveals changes
        // before the scheduled hit begins. The triggered sources are silent.
        sound.get('audioBuffer').getChannelData(0).fill(0);
        sound.get('audioBuffer').getChannelData(1).fill(0);
        const probe = ctx.createConstantSource();
        probe.connect(node);
        probe.start();
        if (scenario === 'merged') {
          if (native) {
            for (const start of [0, 1024]) {
              node.gain.setValueAtTime(1, at(start));
              node.gain.linearRampToValueAtTime(0, at(start + 2048));
            }
          } else {
            connection.onPlaySet('gain').to(1).at(0);
            connection.onPlaySet('gain').to(0).endingAt(at(2048), 'linear');
            sound.play();
            sound.playAt(at(1024));
          }
        } else if (scenario === 'live volume') {
          if (native) {
            node.gain.setValueAtTime(0.75, at(2048));
          } else {
            connection.onPlaySet('gain').to(0.75).at(at(1024));
            sound.playAt(at(1024));
          }
          renders.push(
            await editAt(ctx, 512, () => {
              if (native) {
                node.gain.value = 0.25;
              } else {
                sound.changeGainTo(0.25).from('ratio');
              }
            })
          );
          continue;
        } else {
          node.gain.setValueAtTime(0, 0);
          if (native) {
            if (scenario === 'anchored') {
              node.gain.setValueAtTime(0, at(1024));
            }
            node.gain.linearRampToValueAtTime(1, at(2048));
          } else {
            if (scenario === 'anchored') {
              connection.onPlaySet('gain').to(0).at(0);
            }
            connection.onPlaySet('gain').to(1).endingAt(at(1024), 'linear');
            sound.playAt(at(1024));
          }
        }
        renders.push(await ctx.startRendering());
      }
      const reference = renders[0].getChannelData(0);
      measure(
        assert,
        renders[1],
        frames,
        frames.map((frame) => reference[frame]),
        scenario
      );
      if (scenario === 'live volume') {
        measure(assert, renders[1], [1280, 2304], [0.25, 0.75], scenario);
      } else {
        measure(
          assert,
          renders[1],
          [512],
          [scenario === 'bare' ? 0.25 : scenario === 'merged' ? 1 : 0],
          scenario
        );
      }
    }
  });

  test('inserting an envelope uses the edit time or each future onset', async function (assert) {
    assert.expect(10);
    for (const perPlay of [true, false]) {
      const ctx = context();
      const sound = makeSound(ctx);
      [256, 1536, 2304].forEach((start) => sound.playAt(at(start)));
      const envelope = gain('inserted', perPlay);
      envelope.onPlaySet('gain').to(0).at(0);
      envelope.onPlaySet('gain').to(1).endingAt(at(1024), 'linear');
      const rendered = await editAt(ctx, 1024, () =>
        sound.get('connections').insertAt(1, envelope)
      );
      const frames = [512, 1280, 1792, 2432, 2816];
      const editTime = canPause ? 1024 : 0;
      const expected = frames.map((frame) =>
        [256, 1536, 2304].reduce((sum, start) => {
          if (frame < start) return sum;
          if (frame < editTime) return sum + 1;
          const onset = perPlay ? Math.max(start, editTime) : editTime;
          return sum + Math.min(1, (frame - onset) / 1024);
        }, 0)
      );
      measure(assert, rendered, frames, expected, 'inserted envelope');
    }
  });

  test('mute after successive per-play effects also mutes older voices and leaves the bus usable', async function (assert) {
    assert.expect(4);
    const ctx = context();
    const sound = makeSound(ctx);
    sound.get('connections').insertAt(1, gain('first', true));
    sound.get('connections').insertAt(2, gain('second', true));
    const bus = ctx.createGain();
    sound
      .get('connections')
      .insertAt(5, Connection.create({ node: bus, name: 'bus' }));
    const other = makeSound(ctx);
    other
      .get('connections')
      .insertAt(3, Connection.create({ node: bus, name: 'bus' }));
    other.changeGainTo(0.25).from('ratio');
    other.play();
    sound.playAt(at(256));
    sound.playAt(at(512));
    const mute = gain('mute');
    mute.onPlaySet('gain').to(0);
    const rendered = await editAt(ctx, 1024, () =>
      sound.get('connections').insertAt(3, mute)
    );
    measure(
      assert,
      rendered,
      [128, 384, 768, 1280],
      canPause ? [0.25, 1.25, 2.25, 0.25] : [0.25, 0.25, 0.25, 0.25],
      'owned bus'
    );
  });

  test('voices through private gains hear a live shared distortion edit', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const sound = makeSound(ctx);
    const envelope = gain('envelope', true);
    sound.get('connections').insertAt(1, envelope);
    const shaper = ctx.createWaveShaper();
    shaper.curve = new Float32Array([-1, 0, 1]);
    sound
      .get('connections')
      .insertAt(2, Connection.create({ name: 'distortion', node: shaper }));
    envelope.onPlaySet('gain').to(0.25);
    sound.playAt(at(256));
    envelope.get('startingValues').clear();
    envelope.onPlaySet('gain').to(0.5);
    sound.playAt(at(512));
    const rendered = await editAt(ctx, 1024, () => {
      shaper.curve = new Float32Array([-0.5, 0, 0.5]);
      sound.changeGainTo(0.5).from('ratio');
    });
    measure(
      assert,
      rendered,
      [384, 768, 1280],
      canPause ? [0.25, 0.75, 0.1875] : [0.0625, 0.1875, 0.1875],
      'shared distortion'
    );
  });

  test('a wireConnections override can call super without a return value', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const Extended = Sound.extend({
      wireConnections() {
        this._super(...arguments);
      },
    });
    const sound = Extended.create({
      audioContext: ctx,
      audioBuffer: makeSound(ctx).get('audioBuffer'),
    });
    sound.playAt(at(256));
    sound.stopAt(at(1536));
    sound.playAt(at(512));
    const mute = gain('mute');
    mute.onPlaySet('gain').to(0);
    sound.get('connections').insertAt(1, mute);
    measure(
      assert,
      await ctx.startRendering(),
      [384, 768, 2304],
      [0, 0, 0],
      'overridden wiring'
    );
  });

  test('failed starts leave the last started source stoppable and editable', async function (assert) {
    assert.expect(6);
    const ctx = context();
    const sound = makeSound(ctx);
    sound.playAt(at(256));
    assert.throws(() => sound.playAt(-1));
    assert.throws(() => sound.playAt(Infinity));
    sound.stopAt(at(1536));
    const effect = gain('trim');
    effect.onPlaySet('gain').to(0.5);
    sound.get('connections').insertAt(1, effect);
    measure(
      assert,
      await ctx.startRendering(),
      [128, 384, 768, 2048],
      [0, 0.5, 0.5, 0],
      'successful voice'
    );
  });

  test('replacing the source removes the old voices until their source connection is restored', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const sound = makeSound(ctx, true);
    // Keep both sources pulling audio while their addon route is detached.
    // A very quiet independent monitor makes playback position observable.
    const monitor = ctx.createGain();
    monitor.gain.value = 0.00001;
    monitor.connect(ctx.destination);
    sound.playAt(at(256));
    sound.getNodeFrom('audioSource').connect(monitor);
    sound.playAt(at(512));
    sound.getNodeFrom('audioSource').connect(monitor);
    const list = sound.get('connections');
    const original = sound.getConnection('audioSource');
    const replacement = Connection.create({
      name: 'audioSource',
      node: ctx.createBufferSource(),
    });
    list.replace(0, 1, [replacement]);
    const rendered = await editAt(ctx, 1024, () =>
      list.replace(0, 1, [original])
    );
    measure(
      assert,
      rendered,
      [384, 768, 1280],
      [
        canPause ? 0 : 128 / 4096,
        canPause ? 0 : 768 / 4096,
        (1024 + 768) / 4096,
      ],
      'restored original sources'
    );
  });

  test('the first play disconnects the idle input to a downstream per-play effect', async function (assert) {
    assert.expect(2);
    const ctx = context();
    const sound = makeSound(ctx);
    sound.get('connections').insertAt(2, gain('effect', true));
    sound.play();
    measure(
      assert,
      await ctx.startRendering(),
      [512, 2048],
      [1, 1],
      'one effect path'
    );
  });
});
