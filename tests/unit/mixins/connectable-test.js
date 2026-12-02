import { A } from '@ember/array';
import ArrayProxy from '@ember/array/proxy';
import EmberObject from '@ember/object';
import { run } from '@ember/runloop';
import ContextMock from '../../helpers/context-mock';
import ConnectableMixin from 'ember-audio/mixins/connectable';
import { Connection, Oscillator, Sound, Track } from 'ember-audio';
import { module, skip, test } from 'qunit';

function constantSound(audioContext) {
  const audioBuffer = audioContext.createBuffer(
    1,
    audioContext.length,
    audioContext.sampleRate
  );
  audioBuffer.getChannelData(0).fill(1);
  return Sound.create({ audioContext, audioBuffer });
}

function useMaster(sound, master) {
  sound.set(
    'connections',
    A([
      sound.getConnection('audioSource'),
      Connection.create({ name: 'master', node: master }),
      sound.getConnection('destination'),
    ])
  );
}

module('Unit | Mixin | connectable', function () {
  // Replace this with your real tests.
  test('it works', function (assert) {
    let audioContext = ContextMock.create();
    let ConnectableObject = EmberObject.extend(ConnectableMixin);
    let subject = ConnectableObject.create({ audioContext });
    assert.ok(subject);
  });

  test('removeConnection removes a connection from the connections array by name', function (assert) {
    let audioContext = ContextMock.create();
    let ConnectableObject = EmberObject.extend(ConnectableMixin, {
      _initConnections() {
        // noop
      },
      wireConnections() {
        // noop
      },

      connections: A([{ name: 'milo' }, { name: 'otis' }]),
    });

    let subject = ConnectableObject.create({ audioContext });
    subject.removeConnection('milo');

    assert.strictEqual(subject.get('connections')[0].name, 'otis');
    assert.strictEqual(subject.get('connections').length, 1);
  });

  test('editing connections wires the new route before the next call', function (assert) {
    const sound = Sound.create({ audioContext: ContextMock.create() });
    const effect = Connection.create({
      name: 'meter',
      source: 'audioContext',
      createCommand: 'createAnalyser',
    });

    sound.connections.insertAt(1, effect);
    assert.ok(effect.node);
    const source = sound.getNodeFrom('audioSource');
    const gain = sound.getNodeFrom('gain');
    assert.deepEqual([...source.destinations], [effect.node]);
    assert.deepEqual([...effect.node.destinations], [gain]);

    sound.removeConnection('meter');
    assert.deepEqual([...source.destinations], [gain]);
    assert.strictEqual(effect.node.destinations.size, 0);
  });

  test('a direct ArrayProxy edit immediately changes the playing route', async function (assert) {
    const audioContext = new OfflineAudioContext(2, 2048, 44100);
    const sound = constantSound(audioContext);
    const route = ArrayProxy.create({
      content: A(sound.connections.toArray()),
    });
    sound.set('connections', route);
    sound.play();
    const trim = Connection.create({
      name: 'trim',
      source: 'audioContext',
      createCommand: 'createGain',
    });
    route.insertAt(1, trim);
    assert.ok(trim.node, 'direct insertion creates the node immediately');
    trim.node.gain.value = 0.25;
    sound.removeConnection('panner');
    const rendered = await audioContext.startRendering();
    assert.strictEqual(rendered.getChannelData(0)[1024], 0.25);
    assert.strictEqual(rendered.getChannelData(1)[1024], 0.25);
  });

  test('an oscillator can stop immediately after a live routing edit', async function (assert) {
    const audioContext = new OfflineAudioContext(1, 2048, 44100);
    const oscillator = Oscillator.create({ audioContext, frequency: 440 });
    oscillator.play();
    const source = oscillator.getNodeFrom('audioSource');
    source.frequency.value = 110;
    oscillator.removeConnection('panner');

    assert.strictEqual(oscillator.getNodeFrom('audioSource'), source);
    assert.strictEqual(source.frequency.value, 110);
    oscillator.stop();
    const rendered = await audioContext.startRendering();
    assert.true(rendered.getChannelData(0).every((sample) => sample === 0));
  });

  test('removing the panner during playback sends the oscillator to the output once', async function (assert) {
    assert.expect(6);
    const rate = 44100;
    const audioContext = new OfflineAudioContext(2, 4096, rate);
    const settings = { frequency: rate / 128, gain: 0.5 };
    const oscillator = Oscillator.create({ audioContext, ...settings });
    oscillator.play();
    let rendering;
    let control;
    if (audioContext.suspend) {
      const atEdit = audioContext.suspend(1024 / rate);
      rendering = audioContext.startRendering();
      await atEdit;
    } else {
      // Firefox cannot pause an offline render. Measure the original route
      // separately, then edit the started source before its render begins.
      const reference = new OfflineAudioContext(2, 4096, rate);
      Oscillator.create({ audioContext: reference, ...settings }).play();
      control = await reference.startRendering();
    }
    oscillator.removeConnection('panner');
    oscillator.stopAt(3072 / rate);
    if (rendering) {
      await audioContext.resume();
    } else {
      rendering = audioContext.startRendering();
    }
    const rendered = await rendering;

    for (const channel of [0, 1]) {
      const samples = rendered.getChannelData(channel);
      const original = (control || rendered).getChannelData(channel);
      const before = Math.max(...original.subarray(256, 768));
      const after = Math.max(...samples.subarray(1536, 2560));
      assert.ok(Math.abs(before - 0.5 * Math.SQRT1_2) < 0.001, 'panned output');
      assert.ok(Math.abs(after - 0.5) < 0.001, 'one direct output');
      assert.true(
        samples.subarray(3328).every((sample) => sample === 0),
        'stopped'
      );
    }
  });

  test('another sound using the same master bus remains audible', async function (assert) {
    const audioContext = new OfflineAudioContext(2, 2048, 44100);
    const master = audioContext.createGain();
    const a = constantSound(audioContext);
    const b = constantSound(audioContext);
    useMaster(a, master);
    useMaster(b, master);
    b.play();
    a.removeConnection('destination');

    const rendered = await audioContext.startRendering();
    assert.strictEqual(rendered.getChannelData(0)[1024], 1);
  });

  test('the last sound to release a shared bus disconnects its output', async function (assert) {
    const audioContext = new OfflineAudioContext(2, 2048, 44100);
    const master = audioContext.createGain();
    const a = constantSound(audioContext);
    const b = constantSound(audioContext);
    useMaster(a, master);
    useMaster(b, master);
    const probe = audioContext.createBufferSource();
    probe.buffer = a.audioBuffer;
    probe.connect(master);
    probe.start();
    a.removeConnection('destination');
    b.removeConnection('destination');

    const rendered = await audioContext.startRendering();
    assert.true(rendered.getChannelData(0).every((sample) => sample === 0));
  });

  test('editing the default port preserves an app-wired right channel', async function (assert) {
    const audioContext = new OfflineAudioContext(2, 2048, 44100);
    const sound = constantSound(audioContext);
    const splitter = audioContext.createChannelSplitter(2);
    const merger = audioContext.createChannelMerger(2);
    sound.set(
      'connections',
      A([
        sound.getConnection('audioSource'),
        sound.getConnection('panner'),
        Connection.create({ name: 'split', node: splitter }),
        Connection.create({ name: 'merge', node: merger }),
        sound.getConnection('destination'),
      ])
    );
    splitter.connect(merger, 1, 1);
    const mute = audioContext.createGain();
    mute.gain.value = 0;
    sound.connections.insertAt(
      3,
      Connection.create({ name: 'mute', node: mute })
    );
    sound.play();

    const rendered = await audioContext.startRendering();
    assert.strictEqual(rendered.getChannelData(0)[1024], 0);
    assert.ok(
      Math.abs(rendered.getChannelData(1)[1024] - Math.SQRT1_2) < 0.001
    );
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

  test('removing the source connection leaves a running oscillator stoppable', async function (assert) {
    const audioContext = new OfflineAudioContext(1, 2048, 44100);
    const oscillator = Oscillator.create({ audioContext, frequency: 440 });
    oscillator.play();
    const started = oscillator.getNodeFrom('audioSource');
    started.connect(audioContext.destination);
    oscillator.removeConnection('audioSource');
    oscillator.stopAt(1024 / 44100);

    const rendered = await audioContext.startRendering();
    const samples = rendered.getChannelData(0);
    assert.ok(samples.slice(0, 1024).some((sample) => sample !== 0));
    assert.ok(samples.slice(1024).every((sample) => sample === 0));
  });

  test('Connectable _createNode method throws when connection arg is missing props', function (assert) {
    let audioContext = ContextMock.create();
    let ConnectableObject = EmberObject.extend(ConnectableMixin);
    let subject = ConnectableObject.create({ audioContext });

    assert.ok(subject._createNode);

    let createNode = () => {
      subject._createNode({
        node: false,
        createdOnPlay: false,
        path: false,
        createCommand: false,
        source: false,
        name: 'test',
      });
    };

    assert.throws(createNode);
  });

  module('destroying a sound that is still playing', function () {
    const RATE = 44100;
    const at = (frame) => frame / RATE;
    const ended = (node) =>
      new Promise((resolve) => node.addEventListener('ended', resolve));
    // `destroy()` only schedules willDestroy. Run it so the claims are settled
    // before the next line, as they are in an app.
    const destroy = (sound) => run(() => sound.destroy());

    function sharedBus() {
      const audioContext = new OfflineAudioContext(1, 2048, RATE);
      const bus = audioContext.createGain();
      const a = constantSound(audioContext);
      const b = constantSound(audioContext);
      useMaster(a, bus);
      useMaster(b, bus);
      return { audioContext, bus, a, b };
    }

    // A steady 0.25 into the bus, so the bus's own link can be heard.
    function probe(audioContext, bus) {
      const source = audioContext.createConstantSource();
      source.offset.value = 0.25;
      source.connect(bus);
      source.start();
    }

    // Renders, pausing at each frame in `edits` to run its edit.
    async function render(audioContext, edits = {}) {
      const pauses = Object.keys(edits).map((frame) =>
        audioContext.suspend(at(Number(frame))).then(async () => {
          await edits[frame]();
          await audioContext.resume();
        })
      );
      const rendered = await audioContext.startRendering();
      await Promise.all(pauses);
      return rendered.getChannelData(0);
    }

    // Firefox cannot pause an offline render, so it cannot run a test that
    // edits the route after a voice has ended.
    const testWithPause = OfflineAudioContext.prototype.suspend ? test : skip;

    test('it is heard to its stop after another sound removes the shared output', async function (assert) {
      const { audioContext, a, b } = sharedBus();
      a.play();
      a.stopAt(at(1024));
      destroy(a);
      b.removeConnection('destination');

      const samples = await render(audioContext);
      assert.strictEqual(samples[512], 1, 'audible before its stop');
      assert.strictEqual(samples[1536], 0, 'silent after it');
    });

    test('a voice scheduled before the destroy is heard when it starts', async function (assert) {
      const { audioContext, a, b } = sharedBus();
      a.playAt(at(1024));
      a.stopAt(at(1536));
      destroy(a);
      b.removeConnection('destination');

      const samples = await render(audioContext);
      assert.strictEqual(samples[512], 0, 'not started yet');
      assert.strictEqual(samples[1280], 1, 'heard once it starts');
    });

    testWithPause(
      'a shared output another sound removed is disconnected once the destroyed sound finishes',
      async function (assert) {
        const { audioContext, bus, a, b } = sharedBus();
        probe(audioContext, bus);
        a.play();
        a.stopAt(at(512));
        const finished = ended(a.getNodeFrom('audioSource'));
        destroy(a);
        b.removeConnection('destination');

        const samples = await render(audioContext, { 1024: () => finished });
        assert.strictEqual(samples[256], 1.25, 'the sound and the bus');
        assert.strictEqual(samples[768], 0.25, 'the bus, while held');
        assert.strictEqual(samples[1536], 0, 'disconnected after release');
      }
    );

    testWithPause(
      'an earlier voice ending does not release links a later voice still uses',
      async function (assert) {
        const { audioContext, a, b } = sharedBus();
        a.play();
        a.stopAt(at(1536));
        a.playAt(at(256));
        a.stopAt(at(512));
        const shorter = ended(a.getNodeFrom('audioSource'));
        destroy(a);
        b.removeConnection('destination');

        const samples = await render(audioContext, { 1024: () => shorter });
        assert.strictEqual(samples[384], 2, 'both voices');
        assert.strictEqual(samples[1280], 1, 'the longer voice is still heard');
        assert.strictEqual(samples[1792], 0, 'until its stop');
      }
    );

    testWithPause(
      'after the destroyed sound releases, another sound can still remove and restore the output',
      async function (assert) {
        const { audioContext, bus, a, b } = sharedBus();
        probe(audioContext, bus);
        const destination = b.getConnection('destination');
        a.play();
        a.stopAt(at(256));
        const finished = ended(a.getNodeFrom('audioSource'));
        destroy(a);

        const samples = await render(audioContext, {
          512: async () => {
            await finished;
            b.removeConnection('destination');
          },
          1024: () => b.get('connections').pushObject(destination),
        });
        assert.strictEqual(samples[768], 0, 'removed');
        assert.strictEqual(samples[1536], 0.25, 'restored');
      }
    );

    test('destroying an idle sound disconnects only what another sound removed', async function (assert) {
      const kept = sharedBus();
      probe(kept.audioContext, kept.bus);
      destroy(kept.a);

      const removed = sharedBus();
      probe(removed.audioContext, removed.bus);
      removed.b.removeConnection('destination');
      destroy(removed.a);

      assert.strictEqual(
        (await render(kept.audioContext))[1024],
        0.25,
        'destroying one sharer leaves the output connected'
      );
      assert.strictEqual(
        (await render(removed.audioContext))[1024],
        0,
        'the output the other sound removed is disconnected'
      );
    });

    test('a voice that cannot report its end plays out after the destroy', async function (assert) {
      const audioContext = new OfflineAudioContext(1, 2048, RATE);
      const create = audioContext.createBufferSource.bind(audioContext);
      audioContext.createBufferSource = () => {
        const node = create();
        node.addEventListener = undefined;
        return node;
      };
      const sound = constantSound(audioContext);
      useMaster(sound, audioContext.createGain());
      sound.play();
      sound.stopAt(at(1024));
      destroy(sound);

      const samples = await render(audioContext);
      assert.strictEqual(samples[512], 1);
    });

    test('a destroyed track plays to its stop without touching the destroyed object', async function (assert) {
      const audioContext = new OfflineAudioContext(1, 2048, RATE);
      const audioBuffer = audioContext.createBuffer(1, 2048, RATE);
      audioBuffer.getChannelData(0).fill(1);
      const track = Track.create({ audioContext, audioBuffer });
      useMaster(track, audioContext.createGain());
      track.play();
      track.stopAt(at(1024));
      destroy(track);

      const samples = await render(audioContext);
      // The stop timer, the position loop and onended all fire after this.
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.strictEqual(samples[512], 1, 'audible before its stop');
      assert.strictEqual(samples[1536], 0, 'silent after it');
    });
  });
});
