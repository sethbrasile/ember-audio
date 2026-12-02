import StereoPannerNode from 'ember-audio/utils/stereo-panner-node';
import { module, test } from 'qunit';

// The panner only runs in browsers without a native one (Safari before 14.1).
// Its audio is checked by rendering it here next to the native node, and the
// settings old Safari depends on are checked against stand-in nodes.
function fakeContext() {
  const created = [];
  const node = (kind) => () => {
    const made = {
      kind,
      gain: { value: 1 },
      connections: [],
      connect(target, output, input) {
        this.connections.push({ target, output, input });
      },
    };
    created.push(made);
    return made;
  };

  return {
    created,
    ofKind: (kind) => created.filter((made) => made.kind === kind),
    createChannelSplitter: node('splitter'),
    createChannelMerger: node('merger'),
    createWaveShaper: node('shaper'),
    createGain: node('gain'),
  };
}

// Renders a steady input through a panner and returns the [left, right] output.
async function render(input, pan, makePanner) {
  const ctx = new window.OfflineAudioContext(2, 256, 44100);
  const buffer = ctx.createBuffer(input.length, 256, 44100);
  const source = ctx.createBufferSource();
  const panner = makePanner(ctx);

  input.forEach((value, i) => buffer.getChannelData(i).fill(value));
  source.buffer = buffer;
  panner.pan.value = pan;
  source.connect(panner);
  panner.connect(ctx.destination);
  source.start();

  const output = await ctx.startRendering();
  return [output.getChannelData(0)[128], output.getChannelData(1)[128]];
}

const polyfilled = (ctx) => new StereoPannerNode(ctx);
const native = (ctx) => ctx.createStereoPanner();
const PANS = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];

function assertClose(assert, actual, expected, message) {
  const close = actual.every(
    (value, i) => Math.abs(value - expected[i]) < 1e-3
  );
  assert.ok(close, `${message}: got [${actual}], expected [${expected}]`);
}

module('Unit | Utility | stereo panner node', function () {
  test('centered panner isolates each stereo channel below 1e-6', async function (assert) {
    assert.expect(4);
    for (const input of [
      [0, 1],
      [1, 0],
    ]) {
      const channels = await render(input, 0, polyfilled);
      channels.forEach((value, index) => {
        assert.ok(
          Math.abs(value - input[index]) < 1e-6,
          `channel ${index} rendered ${value}`
        );
      });
    }
  });

  test('stereo input at pan 0 passes through unchanged', async function (assert) {
    assert.expect(1);
    assertClose(
      assert,
      await render([0.5, 0.25], 0, polyfilled),
      [0.5, 0.25],
      'pan 0'
    );
  });

  test('right-only stereo input panned hard left is heard on the left', async function (assert) {
    assert.expect(2);
    assertClose(
      assert,
      await render([0, 0.5], -1, polyfilled),
      [0.5, 0],
      'pan -1'
    );
    assertClose(
      assert,
      await render([0.5, 0], 1, polyfilled),
      [0, 0.5],
      'left-only at pan 1 mirrors it'
    );
  });

  test('stereo input pans like the native StereoPannerNode', async function (assert) {
    assert.expect(36);
    for (const input of [
      [0.5, 0.25],
      [0, 0.5],
      [0.5, 0],
      [0.4, -0.3],
    ]) {
      for (const pan of PANS) {
        assertClose(
          assert,
          await render(input, pan, polyfilled),
          await render(input, pan, native),
          `[${input}] at pan ${pan}`
        );
      }
    }
  });

  test('mono input keeps the equal-power pan law', async function (assert) {
    assert.expect(18);
    for (const pan of PANS) {
      const angle = ((pan + 1) * Math.PI) / 4;
      const expected = [0.5 * Math.cos(angle), 0.5 * Math.sin(angle)];

      assertClose(
        assert,
        await render([0.5], pan, polyfilled),
        expected,
        `pan ${pan}`
      );
      assertClose(
        assert,
        await render([0.5], pan, native),
        expected,
        `the native node agrees at pan ${pan}`
      );
    }
  });

  test('it can be imported and offers polyfill and install', function (assert) {
    assert.strictEqual(typeof StereoPannerNode, 'function');
    assert.strictEqual(typeof StereoPannerNode.polyfill, 'function');
    assert.strictEqual(typeof StereoPannerNode.install, 'function');
  });

  test('polyfill leaves a native createStereoPanner alone', function (assert) {
    const original = window.AudioContext.prototype.createStereoPanner;
    assert.ok(original, 'this browser has a native panner');

    StereoPannerNode.polyfill();

    assert.strictEqual(
      window.AudioContext.prototype.createStereoPanner,
      original
    );
  });

  test('a native panner counts as a StereoPannerNode', function (assert) {
    const ctx = new window.OfflineAudioContext(2, 128, 44100);

    assert.ok(ctx.createStereoPanner() instanceof StereoPannerNode);
    assert.notOk(ctx.createGain() instanceof StereoPannerNode);
  });

  test('a panner exposes pan, starting at the value it was given', function (assert) {
    assert.strictEqual(
      new StereoPannerNode(fakeContext()).pan.value,
      0,
      'centered by default'
    );
    assert.strictEqual(
      new StereoPannerNode(fakeContext(), { pan: -0.5 }).pan.value,
      -0.5
    );
  });

  test('the pan signal is a constant that the pan value scales', function (assert) {
    const ctx = fakeContext();
    new StereoPannerNode(ctx);
    const [dc, fix] = ctx.ofKind('shaper');

    assert.deepEqual(
      Array.from(dc.curve),
      [1, 1],
      'any input becomes a steady 1 for pan to scale'
    );
    assert.deepEqual(
      Array.from(fix.curve),
      [0, 0],
      'the keep-alive signal adds nothing to pan'
    );
  });

  test('the input mixes like the native panner and splitters keep their defaults', function (assert) {
    assert.expect(24);
    const ctx = fakeContext();
    const panner = new StereoPannerNode(ctx, { pan: 0.25 });
    const [input, upmix, pan, ...coefficients] = ctx.ofKind('gain');
    const splitters = ctx.ofKind('splitter');
    const settings = (made) => [
      made.channelCount,
      made.channelCountMode,
      made.channelInterpretation,
    ];

    assert.strictEqual(panner, input, 'callers hold the input node');
    assert.strictEqual(panner.pan, pan.gain, 'pan is the gain of the pan node');
    assert.deepEqual(
      settings(input),
      [2, 'clamped-max', 'speakers'],
      'mono stays one channel and wider input mixes down to stereo'
    );
    assert.deepEqual(
      settings(upmix),
      [2, 'explicit', 'speakers'],
      'the upmix copies mono to both sides'
    );
    assert.strictEqual(splitters.length, 2);
    splitters.forEach((splitter) =>
      assert.deepEqual(
        settings(splitter),
        [undefined, undefined, undefined],
        'current browsers reject changes to a splitter'
      )
    );
    assert.strictEqual(coefficients.length, 6, 'three terms for each side');
    for (const made of ctx.created.filter(
      (made) => ![input, upmix, ...splitters].includes(made)
    )) {
      assert.deepEqual(
        settings(made),
        [1, 'explicit', 'discrete'],
        `${made.kind} carries one plain channel`
      );
    }
  });

  test('connecting or disconnecting a panner acts on its output side', function (assert) {
    const { connect, disconnect } = window.AudioNode.prototype;
    const calls = [];
    const target = {};
    let ctx, panner;

    // The panner borrows these two methods from AudioNode when it is built.
    try {
      window.AudioNode.prototype.connect = function (...args) {
        calls.push({ method: 'connect', node: this, args });
      };
      window.AudioNode.prototype.disconnect = function (...args) {
        calls.push({ method: 'disconnect', node: this, args });
      };
      ctx = fakeContext();
      panner = new StereoPannerNode(ctx);
    } finally {
      window.AudioNode.prototype.connect = connect;
      window.AudioNode.prototype.disconnect = disconnect;
    }

    const [merger] = ctx.ofKind('merger');

    panner.connect(target);
    panner.disconnect(target);

    assert.deepEqual(calls, [
      { method: 'connect', node: merger, args: [target] },
      { method: 'disconnect', node: merger, args: [target] },
    ]);
  });

  test('polyfill adds createStereoPanner to a context class that lacks it', function (assert) {
    const original = window.BaseAudioContext;
    function LegacyContext() {
      Object.assign(this, fakeContext());
    }

    try {
      window.BaseAudioContext = LegacyContext;
      StereoPannerNode.polyfill();
    } finally {
      window.BaseAudioContext = original;
    }

    const panner = new LegacyContext().createStereoPanner();

    assert.ok('createStereoPanner' in LegacyContext.prototype);
    assert.strictEqual(panner.pan.value, 0);
    assert.strictEqual(
      window.BaseAudioContext,
      original,
      'the real context class is back'
    );
  });
});
