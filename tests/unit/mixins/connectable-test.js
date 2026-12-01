import { A } from '@ember/array';
import EmberObject from '@ember/object';
import ContextMock from '../../helpers/context-mock';
import ConnectableMixin from 'ember-audio/mixins/connectable';
import { Connection, Oscillator, Sound } from 'ember-audio';
import { module, test } from 'qunit';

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
    assert.strictEqual(
      sound.getNodeFrom('audioSource').connectedObject,
      effect.node
    );
    assert.strictEqual(effect.node.connectedObject, sound.getNodeFrom('gain'));

    sound.removeConnection('meter');
    assert.strictEqual(
      sound.getNodeFrom('audioSource').connectedObject,
      sound.getNodeFrom('gain')
    );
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
    oscillator.removeConnection('audioSource');
    oscillator.stop();

    const rendered = await audioContext.startRendering();
    assert.true(rendered.getChannelData(0).every((sample) => sample === 0));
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
});
