import { A } from '@ember/array';
import ArrayProxy from '@ember/array/proxy';
import { module, skip, test } from 'qunit';
import { settled } from '@ember/test-helpers';
import { run } from '@ember/runloop';
import { Sound, Sampler, Oscillator, Connection, Track } from 'ember-audio';

// These tests use the browser's real Web Audio implementation. Each one renders
// a quarter second through an OfflineAudioContext and inspects the samples.
const RATE = 44100;
const FRAMES = RATE / 4;

function offlineContext() {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  return new Ctx(2, FRAMES, RATE);
}

// A mono buffer holding a constant 1.0, so rendered peaks equal the gain applied.
function constantBuffer(ctx) {
  const buffer = ctx.createBuffer(1, FRAMES, RATE);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = 1;
  }
  return buffer;
}

function newSound(ctx) {
  return Sound.create({ audioContext: ctx, audioBuffer: constantBuffer(ctx) });
}

function peak(rendered, channel) {
  const data = rendered.getChannelData(channel);
  let max = 0;
  for (let i = 0; i < data.length; i++) {
    const v = Math.abs(data[i]);
    if (v > max) {
      max = v;
    }
  }
  return max;
}

function near(assert, actual, expected, message) {
  assert.ok(
    Math.abs(actual - expected) < 0.01,
    `${message}: expected ~${expected.toFixed(4)}, got ${actual.toFixed(4)}`
  );
}

// StereoPannerNode equal-power law for a mono input.
function pannedPeaks(gain, pan) {
  const x = ((pan + 1) / 2) * (Math.PI / 2);
  return [gain * Math.cos(x), gain * Math.sin(x)];
}

module('Unit | Real audio', function () {
  test('a reclaimed shared bus keeps its output after idle owners release it', async function (assert) {
    const ctx = new window.OfflineAudioContext(1, 2048, 44100);
    const bus = ctx.createGain();
    const owners = [newSound(ctx), newSound(ctx)];
    owners.forEach((sound) => {
      sound.set('connections', A([
        sound.getConnection('audioSource'),
        Connection.create({ name: 'bus', node: bus }),
        sound.getConnection('destination'),
      ]));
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
    const sound = newSound(ctx);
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
    const sound = newSound(ctx);
    sound.playAt(1024 / 44100);
    const source = sound.getNodeFrom('audioSource');
    const ended = new Promise((resolve) => source.addEventListener('ended', resolve));
    source.connect(ctx.destination);
    sound.stopAt(512 / 44100);
    const rendered = await ctx.startRendering();
    await ended;
    assert.ok(rendered.getChannelData(0).every((sample) => sample === 0));
  });

  test('stop reaches a source started directly by the app', async function (assert) {
    const ctx = new window.OfflineAudioContext(1, 2048, 44100);
    const sound = newSound(ctx);
    const source = sound.getNodeFrom('audioSource');
    source.connect(ctx.destination);
    source.start();
    sound.stopAt(1024 / 44100);
    const rendered = await ctx.startRendering();
    const samples = rendered.getChannelData(0);
    assert.ok(samples[512] > 0, 'directly started source was audible');
    assert.strictEqual(samples[1536], 0, 'fallback stop reached that source');
  });

  test('gain and pan can be set on the line after a sound is created', function (assert) {
    const sound = newSound(offlineContext());

    sound.changeGainTo(0.5).from('ratio');
    sound.changePanTo(0.25);

    assert.strictEqual(sound.getNodeFrom('gain').gain.value, 0.5);
    assert.strictEqual(sound.getNodeFrom('panner').pan.value, 0.25);
  });

  test('a sampler plays a brand new sound with its gain and pan applied', async function (assert) {
    const ctx = offlineContext();
    const sampler = Sampler.create({
      sounds: new Set([newSound(ctx)]),
      gain: 0.5,
      pan: 0.25,
    });

    sampler.play();

    const rendered = await ctx.startRendering();
    const [left, right] = pannedPeaks(0.5, 0.25);
    near(assert, peak(rendered, 0), left, 'left channel');
    near(assert, peak(rendered, 1), right, 'right channel');
  });

  test('a sampler can pan a sound to the left on its first play', async function (assert) {
    const ctx = offlineContext();
    const sampler = Sampler.create({
      sounds: new Set([newSound(ctx)]),
      gain: 0.5,
      pan: -0.25
    });

    sampler.play();

    const rendered = await ctx.startRendering();
    const [left, right] = pannedPeaks(0.5, -0.25);
    near(assert, peak(rendered, 0), left, 'left channel');
    near(assert, peak(rendered, 1), right, 'right channel');
  });

  test('pan clamps to the left and right edges', function (assert) {
    const sound = newSound(offlineContext());
    sound.changePanTo(-2);
    assert.strictEqual(sound.getNodeFrom('panner').pan.value, -1);
    sound.changePanTo(2);
    assert.strictEqual(sound.getNodeFrom('panner').pan.value, 1);
  });

  test('an oscillator created with zero gain is silent on first play', async function (assert) {
    const ctx = offlineContext();
    const oscillator = Oscillator.create({ audioContext: ctx, frequency: 440, gain: 0 });
    oscillator.play();

    const rendered = await ctx.startRendering();
    assert.strictEqual(peak(rendered, 0), 0, 'left channel is silent');
    assert.strictEqual(peak(rendered, 1), 0, 'right channel is silent');
  });

  test('a filter accepts zero resonance at startup and live updates', function (assert) {
    const oscillator = Oscillator.create({
      audioContext: offlineContext(),
      lowpass: { frequency: 1200, q: 0 }
    });
    oscillator.play();
    assert.strictEqual(oscillator.getNodeFrom('lowpass').Q.value, 0);
    oscillator.update('lowpass.q', 2);
    assert.strictEqual(oscillator.getNodeFrom('lowpass').Q.value, 2);
  });

  test('a sound started before observers settle can still be stopped', async function (assert) {
    const ctx = offlineContext();
    const sound = newSound(ctx);

    sound.play();
    await settled();
    // Stops at context time zero, so the source that started must go silent.
    sound.stop();

    const rendered = await ctx.startRendering();
    assert.strictEqual(peak(rendered, 0), 0, 'left channel is silent');
    assert.strictEqual(peak(rendered, 1), 0, 'right channel is silent');
  });

  test('an inserted effect is usable on the next line and shapes the output', async function (assert) {
    const ctx = offlineContext();
    const sound = newSound(ctx);
    const trim = Connection.create({
      name: 'trim',
      source: 'audioContext',
      createCommand: 'createGain',
    });

    sound.get('connections').insertAt(1, trim);
    const node = sound.getNodeFrom('trim');
    assert.ok(node, 'the new connection has its audio node');
    node.gain.value = 0.5;

    sound.play();

    const rendered = await ctx.startRendering();
    const [left, right] = pannedPeaks(0.5, 0);
    near(assert, peak(rendered, 0), left, 'left channel');
    near(assert, peak(rendered, 1), right, 'right channel');
  });

  test('removing an effect restores the direct route', async function (assert) {
    const ctx = offlineContext();
    const sound = newSound(ctx);
    const mute = Connection.create({
      name: 'mute',
      source: 'audioContext',
      createCommand: 'createGain',
    });

    sound.get('connections').insertAt(1, mute);
    sound.getNodeFrom('mute').gain.value = 0;
    sound.removeConnection('mute');

    sound.play();

    const rendered = await ctx.startRendering();
    const [left, right] = pannedPeaks(1, 0);
    near(assert, peak(rendered, 0), left, 'left channel');
    near(assert, peak(rendered, 1), right, 'right channel');
  });

  // Every position past the first only works if the route it replaces is cut:
  // otherwise the sound reaches the output both through and around the effect.
  [
    { index: 2, where: 'between the gain and the panner' },
    { index: 3, where: 'between the panner and the output' },
  ].forEach(({ index, where }) => {
    test(`an effect inserted ${where} replaces the old route`, async function (assert) {
      const ctx = offlineContext();
      const sound = newSound(ctx);
      const trim = Connection.create({
        name: 'trim',
        source: 'audioContext',
        createCommand: 'createGain',
      });

      sound.get('connections').insertAt(index, trim);
      sound.getNodeFrom('trim').gain.value = 0.5;

      sound.play();

      const rendered = await ctx.startRendering();
      const [left, right] = pannedPeaks(0.5, 0);
      near(assert, peak(rendered, 0), left, 'left channel');
      near(assert, peak(rendered, 1), right, 'right channel');
    });
  });

  test('removing the panner leaves one route to the output', async function (assert) {
    const ctx = offlineContext();
    const sound = newSound(ctx);

    sound.removeConnection('panner');
    sound.play();

    // Without the panner the mono sound goes to both channels at full level.
    const rendered = await ctx.startRendering();
    near(assert, peak(rendered, 0), 1, 'left channel');
    near(assert, peak(rendered, 1), 1, 'right channel');
  });

  test('removing the last connection cuts the route to the output', async function (assert) {
    const ctx = offlineContext();
    const sound = newSound(ctx);

    sound.removeConnection('destination');
    sound.play();

    const rendered = await ctx.startRendering();
    near(assert, peak(rendered, 0), 0, 'left channel');
    near(assert, peak(rendered, 1), 0, 'right channel');
  });

  test('an effect can be removed while the sound plays, and inserted again', async function (assert) {
    const ctx = offlineContext();
    const sound = newSound(ctx);
    const trim = Connection.create({
      name: 'trim',
      source: 'audioContext',
      createCommand: 'createGain',
    });

    sound.get('connections').insertAt(2, trim);
    sound.getNodeFrom('trim').gain.value = 0.5;
    sound.play();
    sound.removeConnection('trim');
    sound.get('connections').insertAt(3, trim);

    const rendered = await ctx.startRendering();
    const [left, right] = pannedPeaks(0.5, 0);
    near(assert, peak(rendered, 0), left, 'left channel');
    near(assert, peak(rendered, 1), right, 'right channel');
  });

  test('a link the app made itself survives a change to the connections', async function (assert) {
    const ctx = offlineContext();
    const sound = newSound(ctx);
    const tap = ctx.createGain();
    const trim = Connection.create({
      name: 'trim',
      source: 'audioContext',
      createCommand: 'createGain',
    });

    // The app listens in on the gain node, the way it would to feed an analyser.
    tap.gain.value = 0.25;
    sound.getNodeFrom('gain').connect(tap);
    tap.connect(ctx.destination);

    sound.get('connections').insertAt(2, trim);
    sound.getNodeFrom('trim').gain.value = 0.5;
    sound.play();

    const rendered = await ctx.startRendering();
    const [left, right] = pannedPeaks(0.5, 0);
    near(assert, peak(rendered, 0), left + 0.25, 'left channel');
    near(assert, peak(rendered, 1), right + 0.25, 'right channel');
  });

  test('an oscillator makes sound right after it is created', async function (assert) {
    const ctx = offlineContext();
    const oscillator = Oscillator.create({
      audioContext: ctx,
      frequency: 440,
      gain: 0.5,
    });

    oscillator.play();

    const rendered = await ctx.startRendering();
    const [left, right] = pannedPeaks(0.5, 0);
    near(assert, peak(rendered, 0), left, 'left channel');
    near(assert, peak(rendered, 1), right, 'right channel');
  });

  test('an oscillator started before observers settle can still be stopped', async function (assert) {
    const ctx = offlineContext();
    const oscillator = Oscillator.create({ audioContext: ctx, frequency: 440 });

    oscillator.play();
    await settled();
    oscillator.stop();

    const rendered = await ctx.startRendering();
    assert.strictEqual(peak(rendered, 0), 0, 'left channel is silent');
    assert.strictEqual(peak(rendered, 1), 0, 'right channel is silent');
  });

  test('a destroyed sound stops reacting to routing edits', async function (assert) {
    const sound = newSound(offlineContext());
    const connections = sound.get('connections');

    // Ember 2.18 only allows destroy inside a run loop while testing.
    run(() => sound.destroy());
    await settled();
    assert.strictEqual(sound.isDestroyed, true);

    const late = Connection.create({
      name: 'late',
      source: 'audioContext',
      createCommand: 'createGain',
    });
    run(() => connections.insertAt(1, late));
    await settled();
    assert.strictEqual(late.node, null, 'no node was created for it');
  });

  test('an oscillator can stop after editing its live route', async function (assert) {
    const ctx = offlineContext();
    const oscillator = run(() => Oscillator.create({ audioContext: ctx, frequency: 440 }));

    run(() => {
      oscillator.play();
      oscillator.removeConnection('panner');
      oscillator.stop();
    });

    const rendered = await ctx.startRendering();
    assert.strictEqual(peak(rendered, 0), 0, 'left is silent');
    assert.strictEqual(peak(rendered, 1), 0, 'right is silent');
  });

  test('another sound using the same master bus remains audible', async function (assert) {
    const ctx = offlineContext();
    const master = ctx.createGain();
    const [a, b] = run(() => [newSound(ctx), newSound(ctx)]);
    for (const sound of [a, b]) {
      run(() => sound.set('connections', A([
        sound.getConnection('audioSource'),
        Connection.create({ name: 'master', node: master }),
        sound.getConnection('destination'),
      ])));
    }
    run(() => b.play());
    run(() => a.removeConnection('destination'));

    const rendered = await ctx.startRendering();
    assert.strictEqual(peak(rendered, 0), 1, 'B still reaches the destination');
  });

  test('editing the default port preserves an app-wired right channel', async function (assert) {
    const ctx = offlineContext();
    const sound = run(() => newSound(ctx));
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    run(() => sound.set('connections', A([
      sound.getConnection('audioSource'),
      sound.getConnection('panner'),
      Connection.create({ name: 'split', node: splitter }),
      Connection.create({ name: 'merge', node: merger }),
      sound.getConnection('destination'),
    ])));
    splitter.connect(merger, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    run(() => sound.connections.insertAt(3, Connection.create({ name: 'mute', node: mute })));
    run(() => sound.play());

    const rendered = await ctx.startRendering();
    assert.strictEqual(peak(rendered, 0), 0, 'the addon-managed channel is muted');
    assert.ok(Math.abs(peak(rendered, 1) - Math.SQRT1_2) < 0.01, 'the app channel passes audio');
  });

  test('a scheduled sound keeps its source, takes the new route, and overlaps a replay', async function (assert) {
    const rate = 44100;
    const audioContext = new OfflineAudioContext(2, 2048, rate);
    const audioBuffer = audioContext.createBuffer(1, 2048, rate);
    audioBuffer.getChannelData(0).fill(1);
    const sound = Sound.create({ audioContext, audioBuffer });
    sound.playAt(256 / rate);
    const first = sound.getNodeFrom('audioSource');
    const trim = Connection.create({
      name: 'trim',
      node: audioContext.createGain(),
      startingValues: [{ key: 'gain', value: 0.5 }],
    });
    sound.connections.insertAt(1, trim);
    assert.strictEqual(sound.getNodeFrom('audioSource'), first);
    sound.stopAt(1536 / rate);

    sound.playAt(512 / rate);
    assert.notStrictEqual(sound.getNodeFrom('audioSource'), first);
    sound.stopAt(1024 / rate);

    const rendered = await audioContext.startRendering();
    const samples = rendered.getChannelData(0);
    const oneVoice = 0.5 * Math.SQRT1_2;
    assert.strictEqual(samples[128], 0, 'both scheduled sources are silent');
    assert.ok(Math.abs(samples[384] - oneVoice) < 0.001, 'edited first voice');
    assert.ok(Math.abs(samples[768] - 2 * oneVoice) < 0.001, 'both voices');
    assert.ok(Math.abs(samples[1280] - oneVoice) < 0.001, 'first voice only');
    assert.strictEqual(samples[1792], 0, 'both scheduled stops took effect');
  });

  test('stop reaches the oscillator that started after its source connection is replaced', async function (assert) {
    const ctx = offlineContext();
    const oscillator = Oscillator.create({ audioContext: ctx, frequency: 440 });
    oscillator.play();
    const started = oscillator.getNodeFrom('audioSource');
    // The application can monitor the original oscillator independently.
    started.connect(ctx.destination);
    oscillator.connections.replace(0, 1, [Connection.create({
      name: 'audioSource', source: 'audioContext', createCommand: 'createOscillator', createdOnPlay: true,
    })]);
    oscillator.stop();
    const rendered = await ctx.startRendering();
    assert.strictEqual(peak(rendered, 0), 0);
  });

  test('the last sound to release a shared bus cuts its output', async function (assert) {
    const ctx = offlineContext();
    const master = ctx.createGain();
    const sounds = [newSound(ctx), newSound(ctx)];
    sounds.forEach((sound) => sound.set('connections', A([
      sound.getConnection('audioSource'),
      Connection.create({ name: 'master', node: master }),
      sound.getConnection('destination'),
    ])));
    const probe = ctx.createBufferSource();
    probe.buffer = constantBuffer(ctx);
    probe.connect(master);
    probe.start();
    sounds.forEach((sound) => sound.removeConnection('destination'));
    const rendered = await ctx.startRendering();
    assert.strictEqual(peak(rendered, 0), 0);
  });

  test('a sound can use and edit a route supplied as an Ember ArrayProxy', async function (assert) {
    const ctx = offlineContext();
    const sound = newSound(ctx);
    const route = ArrayProxy.create({ content: A(sound.connections.toArray()) });
    sound.set('connections', route);
    const trim = Connection.create({ name: 'trim', source: 'audioContext', createCommand: 'createGain' });
    route.insertAt(1, trim);
    assert.ok(trim.node, 'direct insertion creates the node immediately');
    sound.play();
    sound.removeConnection('panner');

    const rendered = await ctx.startRendering();
    near(assert, peak(rendered, 0), 1, 'left channel on the edited route');
    near(assert, peak(rendered, 1), 1, 'right channel on the edited route');
  });

  module('destroying a sound that is still playing', function() {
    const at = (frame) => frame / RATE;
    const ended = (node) =>
      new Promise((resolve) => node.addEventListener('ended', resolve));

    function bus(sound, node) {
      run(() => sound.set('connections', A([
        sound.getConnection('audioSource'),
        Connection.create({ name: 'master', node }),
        sound.getConnection('destination'),
      ])));
    }

    function sharedBus() {
      const ctx = new window.OfflineAudioContext(1, 2048, RATE);
      const master = ctx.createGain();
      const [a, b] = run(() => [newSound(ctx), newSound(ctx)]);
      bus(a, master);
      bus(b, master);
      return { ctx, master, a, b };
    }

    // A steady 0.25 into the bus, so the bus's own link can be heard.
    function probe(ctx, master) {
      const source = ctx.createConstantSource();
      source.offset.value = 0.25;
      source.connect(master);
      source.start();
    }

    // Renders, pausing at each frame in `edits` to run its edit.
    async function render(ctx, edits = {}) {
      const pauses = Object.keys(edits).map((frame) =>
        ctx.suspend(at(Number(frame))).then(async () => {
          await edits[frame]();
          await ctx.resume();
        })
      );
      const rendered = await ctx.startRendering();
      await Promise.all(pauses);
      return rendered.getChannelData(0);
    }

    // Firefox cannot pause an offline render, so it cannot run a test that
    // edits the route after a voice has ended.
    const testWithPause = window.OfflineAudioContext.prototype.suspend ? test : skip;

    test('it is heard to its stop after another sound removes the shared output', async function(assert) {
      const { ctx, a, b } = sharedBus();
      run(() => {
        a.play();
        a.stopAt(at(1024));
      });
      run(() => a.destroy());
      run(() => b.removeConnection('destination'));

      const samples = await render(ctx);
      assert.strictEqual(samples[512], 1, 'audible before its stop');
      assert.strictEqual(samples[1536], 0, 'silent after it');
    });

    test('a voice scheduled before the destroy is heard when it starts', async function(assert) {
      const { ctx, a, b } = sharedBus();
      run(() => {
        a.playAt(at(1024));
        a.stopAt(at(1536));
      });
      run(() => a.destroy());
      run(() => b.removeConnection('destination'));

      const samples = await render(ctx);
      assert.strictEqual(samples[512], 0, 'not started yet');
      assert.strictEqual(samples[1280], 1, 'heard once it starts');
    });

    testWithPause('a shared output another sound removed is disconnected once the destroyed sound finishes', async function(assert) {
      const { ctx, master, a, b } = sharedBus();
      probe(ctx, master);
      run(() => {
        a.play();
        a.stopAt(at(512));
      });
      const finished = ended(a.getNodeFrom('audioSource'));
      run(() => a.destroy());
      run(() => b.removeConnection('destination'));

      const samples = await render(ctx, { 1024: () => finished });
      assert.strictEqual(samples[256], 1.25, 'the sound and the bus');
      assert.strictEqual(samples[768], 0.25, 'the bus, while held');
      assert.strictEqual(samples[1536], 0, 'disconnected after release');
    });

    testWithPause('an earlier voice ending does not release links a later voice still uses', async function(assert) {
      const { ctx, a, b } = sharedBus();
      run(() => {
        a.play();
        a.stopAt(at(1536));
        a.playAt(at(256));
        a.stopAt(at(512));
      });
      const shorter = ended(a.getNodeFrom('audioSource'));
      run(() => a.destroy());
      run(() => b.removeConnection('destination'));

      const samples = await render(ctx, { 1024: () => shorter });
      assert.strictEqual(samples[384], 2, 'both voices');
      assert.strictEqual(samples[1280], 1, 'the longer voice is still heard');
      assert.strictEqual(samples[1792], 0, 'until its stop');
    });

    testWithPause('after the destroyed sound releases, another sound can still remove and restore the output', async function(assert) {
      const { ctx, master, a, b } = sharedBus();
      probe(ctx, master);
      const destination = b.getConnection('destination');
      run(() => {
        a.play();
        a.stopAt(at(256));
      });
      const finished = ended(a.getNodeFrom('audioSource'));
      run(() => a.destroy());

      const samples = await render(ctx, {
        512: async () => {
          await finished;
          run(() => b.removeConnection('destination'));
        },
        1024: () => run(() => b.get('connections').pushObject(destination)),
      });
      assert.strictEqual(samples[768], 0, 'removed');
      assert.strictEqual(samples[1536], 0.25, 'restored');
    });

    test('destroying an idle sound disconnects only what another sound removed', async function(assert) {
      const kept = sharedBus();
      probe(kept.ctx, kept.master);
      run(() => kept.a.destroy());

      const removed = sharedBus();
      probe(removed.ctx, removed.master);
      run(() => removed.b.removeConnection('destination'));
      run(() => removed.a.destroy());

      assert.strictEqual(
        (await render(kept.ctx))[1024],
        0.25,
        'destroying one sharer leaves the output connected'
      );
      assert.strictEqual(
        (await render(removed.ctx))[1024],
        0,
        'the output the other sound removed is disconnected'
      );
    });

    test('a voice that cannot report its end plays out after the destroy', async function(assert) {
      const ctx = new window.OfflineAudioContext(1, 2048, RATE);
      const create = ctx.createBufferSource.bind(ctx);
      ctx.createBufferSource = () => {
        const node = create();
        node.addEventListener = undefined;
        return node;
      };
      const sound = run(() => newSound(ctx));
      bus(sound, ctx.createGain());
      run(() => {
        sound.play();
        sound.stopAt(at(1024));
      });
      run(() => sound.destroy());

      const samples = await render(ctx);
      assert.strictEqual(samples[512], 1);
    });

    test('a destroyed track plays to its stop without touching the destroyed object', async function(assert) {
      const ctx = new window.OfflineAudioContext(1, 2048, RATE);
      const track = run(() =>
        Track.create({ audioContext: ctx, audioBuffer: constantBuffer(ctx) })
      );
      bus(track, ctx.createGain());
      run(() => {
        track.play();
        track.stopAt(at(1024));
      });
      run(() => track.destroy());

      const samples = await render(ctx);
      // The stop timer, the position loop and onended all fire after this.
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.strictEqual(samples[512], 1, 'audible before its stop');
      assert.strictEqual(samples[1536], 0, 'silent after it');
    });
  });
});
