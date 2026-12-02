import { A } from '@ember/array';
import { run } from '@ember/runloop';
import { module, skip, test } from 'qunit';
import { Connection, Sound } from 'ember-audio';

const rate = 44100;
const at = (frame) => frame / rate;
const context = () => new OfflineAudioContext(1, 4096, rate);

function soundIn(ctx, effects, burst = false) {
  const buffer = ctx.createBuffer(1, ctx.length, rate);
  buffer.getChannelData(0).fill(1, 0, burst ? 128 : ctx.length);
  const sound = Sound.create({ audioContext: ctx, audioBuffer: buffer });
  const route = [sound.getConnection('audioSource')].concat(
    effects,
    sound.getConnection('destination')
  );
  sound.set('connections', A(route));
  return sound;
}

function gain(name, perPlay = false) {
  return Connection.create({
    name,
    createdOnPlay: perPlay,
    source: 'audioContext',
    createCommand: 'createGain',
  });
}

function levelGain() {
  const connection = gain('level', true);
  connection.set('onPlaySetAttrsOnNode', [
    { attrNameOnNode: 'gain.value', relativePath: 'level' },
  ]);
  return connection;
}

function play(sound, start, stop, level) {
  if (level !== undefined) sound.set('level', level);
  sound.playAt(at(start));
  if (stop !== undefined) sound.stopAt(at(stop));
  return sound.getNodeFrom('audioSource');
}

function ended(source) {
  return new Promise((resolve) => source.addEventListener('ended', resolve));
}

async function render(ctx, edits = []) {
  const changes = edits.map(([frame, edit]) =>
    ctx.suspend(at(frame)).then(async () => {
      try {
        await edit();
      } finally {
        await ctx.resume();
      }
    })
  );
  const buffer = await ctx.startRendering();
  await Promise.all(changes);
  return buffer.getChannelData(0);
}

function samples(assert, data, frames, expected) {
  frames.forEach((f, i) => {
    assert.ok(
      Math.abs(data[f] - expected[i]) < 0.0001,
      'frame ' + f + ' expected ' + expected[i] + ', heard ' + data[f]
    );
  });
}

module('Unit | Mix ownership', function () {
  test('a repeated per-play delay is one physical node in a feedback loop', async function (assert) {
    const ctx = context();
    const delay = Connection.create({
      source: 'audioContext',
      createCommand: 'createDelay',
      createdOnPlay: true,
      onPlaySetAttrsOnNode: [
        { attrNameOnNode: 'delayTime.value', value: at(512) },
      ],
    });
    const feedback = gain('feedback');
    feedback.onPlaySet('gain').to(0);
    const sound = soundIn(ctx, [delay, feedback, delay]);
    play(sound, 0);
    const data = await render(ctx);
    assert.strictEqual(
      data[2048],
      1,
      'the delay feeds the output as well as the silent feedback path'
    );
  });

  test('a failed start leaves a standing source replaceable for the next play', async function (assert) {
    const ctx = context();
    const sound = soundIn(ctx, []);
    const first = ctx.createBufferSource(),
      second = ctx.createBufferSource();
    first.buffer = second.buffer = sound.get('audioBuffer');
    const source = Connection.create({ name: 'audioSource', node: first });
    sound.get('connections').replace(0, 1, [source]);
    play(sound, 0);
    assert.throws(() => play(sound, 1024), /start/i);
    source.node = second;
    sound.get('connections').insertAt(1, gain('mix'));
    assert.strictEqual(source.node, second);
    play(sound, 512);
    const data = await render(ctx);
    assert.strictEqual(
      data[1024],
      2,
      'both successfully started sources reach the mix'
    );
  });

  test('a rejected route preserves existing app wiring and adds no bus output', async function (assert) {
    const ctx = context();
    const bus = gain('bus'),
      discarded = ctx.createGain();
    const sound = soundIn(ctx, [bus]);
    const valid = sound.get('connections').slice();
    const extra = ctx.createGain();
    const invalid = [
      valid[0],
      bus,
      Connection.create({ node: discarded }),
      Connection.create({ node: extra }),
      Connection.create({ node: context().createGain() }),
      valid[2],
    ];
    // Coalesced native app wiring shares its default ports with this proposed hop.
    bus.node.connect(discarded);
    assert.throws(() => sound.set('connections', A(invalid)));
    sound.set('connections', A(valid));
    discarded.connect(ctx.destination);
    extra.connect(ctx.destination);
    play(sound, 0);
    const data = await render(ctx);
    assert.strictEqual(
      data[512],
      2,
      'the pre-existing app wire survived the rejected edit'
    );
  });

  test('a fresh claim after a physical cut is independent of an earlier tail', async function (assert) {
    assert.expect(2);
    for (const cutFirst of [false, true]) {
      const ctx = context();
      const x = ctx.createGain(),
        y = ctx.createGain(),
        mute = ctx.createGain();
      mute.gain.value = 0;
      const wrap = (node) => Connection.create({ node });
      const ax = wrap(x),
        ay = wrap(y);
      const a = soundIn(ctx, [ax, ay]),
        b = soundIn(ctx, [wrap(x), wrap(y)]);
      const cut = () => b.get('connections').replace(2, 1, [wrap(mute)]);
      if (cutFirst) cut();
      ax.node = ctx.createGain();
      ay.node = ctx.createGain();
      a.set('connections', A(a.get('connections').slice()));
      if (!cutFirst) cut();
      const fresh = soundIn(ctx, [wrap(x), wrap(y)]);
      a.get('connections').replace(1, 2, [wrap(x), wrap(mute)]);
      run(() => fresh.destroy());
      const probe = ctx.createConstantSource();
      probe.connect(x);
      probe.start();
      const data = await render(ctx);
      assert.strictEqual(
        data[512],
        1,
        'the fresh idle owner preserved its output'
      );
    }
  });

  test('two plays sum once through the downstream effect', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const sound = soundIn(ctx, [gain('shared'), gain('effect', true)]);
    play(sound, 0);
    play(sound, 512);
    samples(assert, await render(ctx), [256, 1024, 2048], [1, 2, 2]);
  });

  test('three plays sum once through the downstream effect', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const sound = soundIn(ctx, [gain('shared'), gain('effect', true)]);
    [0, 512, 1024].forEach((start) => play(sound, start));
    samples(assert, await render(ctx), [256, 768, 2048], [1, 2, 3]);
  });

  test('two voices with private gains before the shared node sum once', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const sound = soundIn(ctx, [gain('effect', true), gain('shared')]);
    play(sound, 0);
    play(sound, 512);
    samples(assert, await render(ctx), [256, 1024, 2048], [1, 2, 2]);
  });

  async function queuedPair(assert, privatePrefix) {
    const ctx = context();
    const shared = gain('shared'),
      envelope = gain('envelope', true);
    const sound = soundIn(
      ctx,
      privatePrefix ? [envelope, shared] : [shared, envelope]
    );
    envelope.onPlaySet('gain').to(0.5).at(0);
    play(sound, 0, 512);
    play(sound, 1024, 1536);
    samples(
      assert,
      await render(ctx),
      [256, 768, 1280],
      [privatePrefix ? 0.5 : 1, 0, 0.5]
    );
  }

  test('disjoint hits use the newest downstream envelope immediately', async function (assert) {
    assert.expect(3);
    await queuedPair(assert, false);
  });

  test('disjoint hits before the shared gain use their own envelopes', async function (assert) {
    assert.expect(3);
    await queuedPair(assert, true);
  });

  test('private envelopes keep independent steps before a shared mix and private effect', async function (assert) {
    assert.expect(4);
    const ctx = context();
    const prefix = gain('prefix', true);
    const sound = soundIn(ctx, [prefix, gain('shared'), gain('effect', true)]);
    prefix.onPlaySet('gain').to(0.5).at(at(1024));
    play(sound, 0);
    play(sound, 512);
    samples(assert, await render(ctx), [256, 768, 1280, 1792], [1, 2, 1.5, 1]);
  });
});

const suspendTest = OfflineAudioContext.prototype.suspend ? test : skip;

module('Unit | Mix ownership during rendering', function () {
  const test = suspendTest;
  test('inserting an effect downstream processes the mix once', async function (assert) {
    assert.expect(2);
    const ctx = context();
    const sound = soundIn(ctx, [gain('shared')]);
    play(sound, 0);
    play(sound, 256);
    const data = await render(ctx, [
      [1024, () => sound.get('connections').insertAt(2, gain('effect', true))],
    ]);
    samples(assert, data, [512, 2048], [2, 2]);
  });

  test('the newest level keeps processing an older voice after its own voice ends', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const sound = soundIn(ctx, [gain('shared'), levelGain()]);
    play(sound, 0, 4096, 0.25);
    const finished = ended(play(sound, 512, 1024, 0.5));
    samples(
      assert,
      await render(ctx, [[1536, () => finished]]),
      [256, 768, 2048],
      [0.5, 1, 0.5]
    );
  });

  test('a delay rings through handover and the next burst passes through one delay', async function (assert) {
    assert.expect(8);
    const ctx = context();
    const delay = Connection.create({
      name: 'delay',
      source: 'audioContext',
      createCommand: 'createDelay',
      createdOnPlay: true,
      onPlaySetAttrsOnNode: [
        { attrNameOnNode: 'delayTime.value', value: at(1024) },
      ],
    });
    const sound = soundIn(ctx, [gain('shared'), delay], true);
    play(sound, 0);
    const data = await render(ctx, [[512, () => play(sound, 2048)]]);
    samples(
      assert,
      data,
      [1023, 1024, 1151, 1152, 3071, 3072, 3199, 3200],
      [0, 1, 1, 0, 0, 1, 1, 0]
    );
  });

  test('inserting a shared half-gain before a private node and removing it', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const sound = soundIn(ctx, [gain('private', true), gain('shared')]);
    play(sound, 0);
    play(sound, 0);
    const half = gain('half');
    half.onPlaySet('gain').to(0.5);
    const data = await render(ctx, [
      [512, () => sound.get('connections').insertAt(1, half)],
      [1536, () => sound.removeConnection('half')],
    ]);
    samples(assert, data, [256, 768, 2048], [2, 1, 2]);
  });

  test('removing the first shared node gives an older voice its private prefix', async function (assert) {
    assert.expect(2);
    const ctx = context();
    const sound = soundIn(ctx, [gain('first'), levelGain(), gain('second')]);
    play(sound, 0, 4096, 0.25);
    play(sound, 0, 4096, 0.5);
    const data = await render(ctx, [
      [1024, () => sound.removeConnection('first')],
    ]);
    samples(assert, data, [512, 2048], [1, 0.75]);
  });

  test('the middle play owns a reused path node while an older voice feeds it', async function (assert) {
    assert.expect(2);
    const ctx = context();
    const sound = soundIn(ctx, [levelGain()]);
    sound.set('selected', ctx.createGain());
    sound.get('connections').insertAt(
      1,
      Connection.create({
        name: 'branch',
        path: 'selected',
        createdOnPlay: true,
      })
    );
    sound.set('selected', ctx.createGain());
    play(sound, 0, 4096, 0.25);
    const finished = ended(play(sound, 0, 1024, 0.5));
    sound.set('selected', ctx.createGain());
    play(sound, 0, 4096, 1);
    const data = await render(ctx, [[1536, () => finished]]);
    samples(assert, data, [512, 2048], [2, 1.5]);
  });

  test('returning to an orphaned path node clears its old output bypass', async function (assert) {
    assert.expect(2);
    const ctx = context();
    const sound = soundIn(ctx, [gain('shared')]);
    const first = ctx.createGain();
    sound.set('selected', first);
    sound.get('connections').insertAt(
      2,
      Connection.create({
        name: 'branch',
        path: 'selected',
        createdOnPlay: true,
      })
    );
    const finished = ended(play(sound, 0, 1024));
    sound.set('selected', ctx.createGain());
    play(sound, 0);
    const data = await render(ctx, [
      [
        1536,
        async () => {
          await finished;
          const mute = gain('mute');
          mute.onPlaySet('gain').to(0);
          sound.get('connections').insertAt(3, mute);
          sound.set('selected', first);
          play(sound, 2048);
        },
      ],
    ]);
    samples(assert, data, [256, 2560], [2, 0]);
  });

  test('a destroyed sound holds the bus through both voices and releases it once', async function (assert) {
    assert.expect(3);
    const ctx = context();
    const bus = ctx.createGain();
    const sound = soundIn(ctx, [
      gain('shared'),
      gain('effect', true),
      Connection.create({ node: bus }),
    ]);
    const other = soundIn(ctx, [Connection.create({ node: bus })]);
    const probe = ctx.createConstantSource();
    probe.offset.value = 0.25;
    probe.connect(bus);
    probe.start();
    const first = ended(play(sound, 0, 1024));
    const second = ended(play(sound, 0, 2048));
    run(() => sound.destroy());
    other.removeConnection('destination');
    const data = await render(ctx, [
      [1280, () => first],
      [2560, () => second],
    ]);
    samples(assert, data, [512, 1536, 3072], [2.25, 1.25, 0]);
  });

  test('a failed future start keeps the stop target and anchors an insertion at the edit', async function (assert) {
    assert.expect(4);
    const ctx = context();
    const sound = soundIn(ctx, [gain('shared')]);
    const src = ctx.createBufferSource();
    src.buffer = sound.get('audioBuffer');
    sound
      .get('connections')
      .replace(0, 1, [Connection.create({ name: 'audioSource', node: src })]);
    play(sound, 0);
    assert.throws(() => play(sound, 3072), /start/i);
    // A separate tap hears stop even after the route has been muted.
    const tap = ctx.createGain();
    tap.gain.value = 0.25;
    src.connect(tap).connect(ctx.destination);
    sound.stopAt(at(2048));
    const data = await render(ctx, [
      [
        1024,
        () => {
          const mute = gain('mute', true);
          mute.onPlaySet('gain').to(0).at(0);
          sound.get('connections').insertAt(2, mute);
        },
      ],
    ]);
    samples(assert, data, [512, 1536, 2560], [1.25, 0.25, 0]);
  });
});
