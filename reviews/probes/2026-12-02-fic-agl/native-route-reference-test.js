import { module, test } from 'qunit';

const rate = 44100;
const at = (frame) => frame / rate;

function graph() {
  const ctx = new OfflineAudioContext(1, 4096, rate);
  function gain(value = 1) {
    const node = ctx.createGain();
    node.gain.value = value;
    return node;
  }
  function voice(to, start, stop = 4096, burst = false) {
    const src = ctx.createBufferSource();
    src.buffer = ctx.createBuffer(1, 4096, rate);
    src.buffer.getChannelData(0).fill(1, 0, burst ? 128 : 4096);
    src.connect(to);
    src.start(at(start));
    src.stop(at(stop));
    return src;
  }
  return { ctx, gain, voice, out: ctx.destination };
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
  assert.deepEqual(
    frames.map((f) => data[f]),
    expected,
    'native frames ' + frames.join(', ')
  );
}

module('Unit | Native route reference', function () {
  test('queued mix and private envelopes on disjoint bursts', async function (assert) {
    for (const privatePrefix of [false, true]) {
      const { ctx, gain, voice, out } = graph();
      const shared = gain();
      const a = gain();
      const b = gain();
      a.gain.setValueAtTime(0.5, 0);
      b.gain.setValueAtTime(0.5, at(1024));
      if (privatePrefix) {
        voice(a, 0, 512);
        voice(b, 1024, 1536);
        a.connect(shared);
        b.connect(shared);
        shared.connect(out);
      } else {
        voice(shared, 0, 512);
        voice(shared, 1024, 1536);
        shared.connect(b);
        b.connect(out);
      }
      samples(
        assert,
        await render(ctx),
        [256, 768, 1280],
        [privatePrefix ? 0.5 : 1, 0, 0.5]
      );
    }
  });

  test('private steps feed a shared mix and its single downstream effect', async function (assert) {
    const { ctx, gain, voice, out } = graph();
    const shared = gain();
    shared.connect(gain()).connect(out);
    for (const start of [0, 512]) {
      const prefix = gain();
      prefix.gain.setValueAtTime(0.5, at(start + 1024));
      voice(prefix, start);
      prefix.connect(shared);
    }
    samples(assert, await render(ctx), [256, 768, 1280, 1792], [1, 2, 1.5, 1]);
  });

  test('newest level still carries the older source after the newer one ends', async function (assert) {
    const { ctx, gain, voice, out } = graph();
    const shared = gain();
    shared.connect(gain(0.5)).connect(out);
    voice(shared, 0);
    voice(shared, 512, 1024);
    samples(assert, await render(ctx), [256, 768, 2048], [0.5, 1, 0.5]);
  });

  test('cutting the input to a delay preserves its first burst', async function (assert) {
    if (!OfflineAudioContext.prototype.suspend) {
      assert.ok(true, 'requires offline suspension');
      return;
    }
    const { ctx, gain, voice, out } = graph();
    const shared = gain();
    const first = ctx.createDelay();
    first.delayTime.value = at(1024);
    shared.connect(first).connect(out);
    voice(shared, 0, 4096, true);
    const data = await render(ctx, [
      [
        512,
        () => {
          shared.disconnect(first);
          const second = ctx.createDelay();
          second.delayTime.value = at(1024);
          shared.connect(second).connect(out);
          voice(shared, 2048, 4096, true);
        },
      ],
    ]);
    assert.ok(
      data.every((sample, frame) => {
        const inBurst =
          (frame >= 1024 && frame < 1152) || (frame >= 3072 && frame < 3200);
        return sample === (inBurst ? 1 : 0);
      }),
      'two unit bursts of exactly 128 frames, with silence elsewhere'
    );
  });

  test('inserting and removing a shared gain ahead of two private gains', async function (assert) {
    if (!OfflineAudioContext.prototype.suspend) {
      assert.ok(true, 'requires offline suspension');
      return;
    }
    const { ctx, gain, voice, out } = graph();
    const a = gain(),
      b = gain(),
      mid = gain(0.5),
      shared = gain();
    const sa = voice(a, 0),
      sb = voice(b, 0);
    a.connect(shared);
    b.connect(shared).connect(out);
    const data = await render(ctx, [
      [
        512,
        () => {
          sa.disconnect(a);
          sb.disconnect(b);
          sa.connect(mid);
          sb.connect(mid);
          mid.connect(b);
        },
      ],
      [
        1536,
        () => {
          mid.disconnect(b);
          sa.disconnect(mid);
          sb.disconnect(mid);
          sa.connect(a);
          sb.connect(b);
        },
      ],
    ]);
    samples(assert, data, [256, 768, 2048], [2, 1, 2]);
  });

  test('removing the first shared node restores the two private levels', async function (assert) {
    if (!OfflineAudioContext.prototype.suspend) {
      assert.ok(true, 'requires offline suspension');
      return;
    }
    const { ctx, gain, voice, out } = graph();
    const shared = gain(),
      a = gain(0.25),
      b = gain(0.5),
      sum = gain();
    const sa = voice(shared, 0),
      sb = voice(shared, 0);
    a.connect(sum);
    shared.connect(b).connect(sum).connect(out);
    const data = await render(ctx, [
      [
        1024,
        () => {
          sa.disconnect(shared);
          sb.disconnect(shared);
          shared.disconnect(b);
          sa.connect(a);
          sb.connect(b);
        },
      ],
    ]);
    samples(assert, data, [512, 2048], [1, 0.75]);
  });

  test('two voices sharing U use the second level while V carries the third', async function (assert) {
    const { ctx, gain, voice, out } = graph();
    const u = gain(),
      v = gain();
    u.connect(gain(0.5)).connect(out);
    v.connect(gain(1)).connect(out);
    voice(u, 0);
    voice(u, 0, 1024);
    voice(v, 0);
    samples(assert, await render(ctx), [512, 2048], [2, 1.5]);
  });

  test('a second input on the bus is heard up to the last release', async function (assert) {
    if (!OfflineAudioContext.prototype.suspend) {
      assert.ok(true, 'requires offline suspension');
      return;
    }
    const { ctx, gain, voice, out } = graph();
    const shared = gain(),
      bus = gain(),
      probe = gain(0.25);
    voice(shared, 0, 1024);
    voice(shared, 0, 2048);
    voice(probe, 0);
    shared.connect(gain()).connect(bus).connect(out);
    probe.connect(bus);
    const data = await render(ctx, [[2560, () => bus.disconnect(out)]]);
    samples(assert, data, [512, 1536, 3072], [2.25, 1.25, 0]);
  });
});
