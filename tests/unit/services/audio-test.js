import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import { Promise as RSVPPromise } from 'rsvp';
import { run, schedule } from '@ember/runloop';
import { getApplication } from '@ember/test-helpers';
import wav, { base64 } from '../../helpers/wav';

const SOUNDFONT = [
  "if (typeof(MIDI) === 'undefined') var MIDI = {};",
  "if (typeof(MIDI.Soundfont) === 'undefined') MIDI.Soundfont = {};",
  'MIDI.Soundfont.unit_instrument = {',
  `"A4": "data:audio/mp3;base64,${base64(wav(0.05, 440))}",`,
  `"C4": "data:audio/mp3;base64,${base64(wav(0.05, 261.63))}",`,
  `"Db4": "data:audio/mp3;base64,${base64(wav(0.05, 277.18))}",`,
  '}',
].join('\n');

module('Unit | Service | audio', function (hooks) {
  setupTest(hooks);

  // Files are served from memory as blob URLs and go through the browser's real
  // fetch and the real decoder. `this.requests` records what the service asked for.
  hooks.beforeEach(function () {
    // The dummy app mocks AudioContext. Give this service a real decoder and graph.
    const service = this.owner.lookup('service:audio');
    service.set(
      'audioContext',
      new window.OfflineAudioContext(2, 44100, 44100)
    );
    const originalFetch = window.fetch;
    const urls = [];

    this.requests = [];
    this.urlFor = (body, type = 'audio/wav') => {
      const url = URL.createObjectURL(new Blob([body], { type }));
      urls.push(url);
      return url;
    };

    window.fetch = (...args) => {
      this.requests.push(args[0]);
      return originalFetch.apply(window, args);
    };

    this.restore = () => {
      window.fetch = originalFetch;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  });

  hooks.afterEach(function () {
    this.restore();
  });

  test('it exists', function (assert) {
    let service = this.owner.lookup('service:audio');
    assert.ok(service);
    assert.ok(service.get('audioContext'), 'it has an audio context');
  });

  test('separate owners keep independent registers for the same names', async function (assert) {
    assert.expect(10);
    const first = this.owner.lookup('service:audio');
    const owner = getApplication().buildInstance();
    try {
      await owner.boot({ shouldRender: false });
      const second = owner.lookup('service:audio');
      second.set(
        'audioContext',
        new window.OfflineAudioContext(2, 44100, 44100)
      );
      const name = 'shared-kit-name';
      const original = await first
        .load([this.urlFor(wav(0.1))])
        .asSampler(name);
      assert.strictEqual(second.getSampler(name), undefined);
      second.removeFromRegister('sampler', name);
      assert.strictEqual(first.getSampler(name), original);
      const other = await second.load([this.urlFor(wav(0.2))]).asSampler(name);
      assert.strictEqual(second.getSampler(name), other);
      assert.strictEqual(first.getSampler(name), original);
      assert.notStrictEqual(
        first.getSound(name + '0'),
        second.getSound(name + '0')
      );
      for (const type of ['sound', 'track', 'sampler', 'font', 'beatTrack']) {
        assert.notStrictEqual(
          first._getRegisterFor(type),
          second._getRegisterFor(type),
          type
        );
      }
    } finally {
      run(() => owner.destroy());
    }
  });

  test('Oscillator instance update() method sets Oscillator instance frequency to new value', function (assert) {
    let service = this.owner.lookup('service:audio');

    let osc = service.createOscillator({ frequency: 440 });
    assert.strictEqual(osc.get('frequency'), 440);
    osc.update('frequency', 220);
    assert.strictEqual(osc.get('frequency'), 220);
  });

  test('createOscillator returns an oscillator that is wired and can play', function (assert) {
    let service = this.owner.lookup('service:audio');
    let osc = service.createOscillator({ frequency: 440, gain: 0.3 });

    assert.ok(osc.getNodeFrom('gain'), 'gain node exists right away');
    assert.ok(osc.getNodeFrom('panner'), 'panner node exists right away');

    osc.play();
    osc.stop();
    assert.ok(true, 'it plays and stops on a real audio context');
  });

  test('createWhiteNoise returns a sound with one second of audio', function (assert) {
    let service = this.owner.lookup('service:audio');
    let noise = service.createWhiteNoise();

    assert.ok(Math.abs(noise.get('audioBuffer.duration') - 1) < 0.01);
  });

  test('createNoteArray builds a note for every frequency it knows', function (assert) {
    let service = this.owner.lookup('service:audio');
    let notes = service.createNoteArray();

    assert.ok(notes.length > 80, `${notes.length} notes`);
    assert.ok(notes[0].get('frequency') > 0);
  });

  test('load().asSound fetches, decodes and registers a sound', async function (assert) {
    let service = this.owner.lookup('service:audio');
    let url = this.urlFor(wav(0.1));

    let sound = await service.load(url).asSound('unit-tone');

    assert.deepEqual(this.requests, [url]);
    assert.ok(
      Math.abs(sound.get('audioBuffer.duration') - 0.1) < 0.01,
      'the audio was decoded'
    );
    assert.strictEqual(
      service.getSound('unit-tone'),
      sound,
      'the sound is registered by name'
    );

    sound.changeGainTo(0.5).from('ratio');
    assert.strictEqual(
      sound.getNodeFrom('gain').gain.value,
      0.5,
      'gain can be set right away'
    );
  });

  test('load().asSound reuses a sound that is already registered', async function (assert) {
    let service = this.owner.lookup('service:audio');
    let url = this.urlFor(wav(0.1));

    let first = await service.load(url).asSound('unit-reused');
    let second = await service.load(url).asSound('unit-reused');

    assert.strictEqual(second, first);
    assert.strictEqual(this.requests.length, 1, 'it was fetched once');
  });

  test('a load returns an RSVP promise and runs its callbacks inside a run loop', async function (assert) {
    let service = this.owner.lookup('service:audio');
    let promise = service.load(this.urlFor(wav(0.1))).asSound('unit-run-loop');
    let scheduled = false;

    assert.ok(promise instanceof RSVPPromise, 'the promise is an RSVP promise');

    // Before Ember 3, scheduling outside a run loop throws while testing.
    await promise.then(() => schedule('actions', () => (scheduled = true)));

    assert.ok(scheduled);
  });

  test('load().asSound resolves with nothing when the file is not audio', async function (assert) {
    let service = this.owner.lookup('service:audio');

    let sound = await service
      .load(this.urlFor('not audio', 'text/plain'))
      .asSound('unit-broken');

    assert.strictEqual(sound, undefined);
    assert.strictEqual(
      service.getSound('unit-broken'),
      undefined,
      'nothing is registered'
    );
  });

  test('load().asSound resolves with nothing when the request fails', async function (assert) {
    let service = this.owner.lookup('service:audio');

    window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    assert.strictEqual(
      await service.load('unreachable.wav').asSound('unit-unreachable'),
      undefined
    );

    assert.strictEqual(
      service.getSound('unit-unreachable'),
      undefined,
      'nothing is registered'
    );
  });

  test('a non-2xx response is a failed load even when its body is audio', async function (assert) {
    let service = this.owner.lookup('service:audio');
    let respondWith = (status) => () =>
      Promise.resolve(new Response(wav(0.1), { status }));

    window.fetch = respondWith(200);
    assert.ok(
      await service.load('found.wav').asSound('unit-status-200'),
      'the same body loads with a 200'
    );

    window.fetch = respondWith(404);
    assert.strictEqual(
      await service.load('missing.wav').asSound('unit-status-404'),
      undefined
    );
    assert.strictEqual(
      service.getSound('unit-status-404'),
      undefined,
      'nothing is registered'
    );
  });

  test('a load in a browser without fetch fails through its promise', async function (assert) {
    let service = this.owner.lookup('service:audio');
    let promise;

    window.fetch = undefined;
    promise = service.load('anything.wav').asSound('unit-no-fetch');

    assert.ok(
      promise instanceof RSVPPromise,
      'it returns a promise and does not throw'
    );
    assert.strictEqual(await promise, undefined);
  });

  test('load().asTrack registers a track with a duration', async function (assert) {
    let service = this.owner.lookup('service:audio');

    let track = await service.load(this.urlFor(wav(0.1))).asTrack('unit-track');

    assert.ok(Math.abs(track.get('duration.raw') - 0.1) < 0.01);
    assert.strictEqual(service.getTrack('unit-track'), track);
  });

  test('load([...]).asSampler loads every sound into a sampler that plays', async function (assert) {
    let service = this.owner.lookup('service:audio');
    let urls = [this.urlFor(wav(0.1, 440)), this.urlFor(wav(0.1, 660))];

    let sampler = await service.load(urls).asSampler('unit-sampler');

    assert.deepEqual(this.requests, urls);
    assert.strictEqual(sampler.get('sounds').size, 2);
    assert.strictEqual(service.getSampler('unit-sampler'), sampler);

    sampler.play();
    sampler.play();
  });

  test('a failed sampler leaves no member keys and retries with fresh buffers', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const requests = [];
    window.fetch = (url) => {
      requests.push(url);
      return Promise.resolve(
        new Response(wav(url === 'new.wav' ? 0.2 : 0.1), {
          status: url === 'missing.wav' ? 404 : 200,
        })
      );
    };

    const failed = await service
      .load(['old.wav', 'missing.wav'])
      .asSampler('kit');
    assert.strictEqual(failed, undefined);
    assert.strictEqual(service.getSampler('kit'), undefined);
    assert.strictEqual(service.getSound('kit0'), undefined);
    assert.strictEqual(service.getSound('kit1'), undefined);

    const retried = await service
      .load(['new.wav', 'good.wav'])
      .asSampler('kit');
    assert.deepEqual(requests, [
      'old.wav',
      'missing.wav',
      'new.wav',
      'good.wav',
    ]);
    assert.strictEqual(service.getSampler('kit'), retried);
    const [first, second] = retried.get('sounds');
    assert.strictEqual(first, service.getSound('kit0'));
    assert.strictEqual(second, service.getSound('kit1'));
    const idleSource = first.getNodeFrom('audioSource');
    retried.play();
    assert.notStrictEqual(first.getNodeFrom('audioSource'), idleSource);
    assert.strictEqual(first.getNodeFrom('audioSource').buffer.duration, 0.2);
  });

  test('a failed sampler replacement preserves its previous sampler and cached members', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const original = await service
      .load([this.urlFor(wav(0.1))])
      .asSampler('replace-kit');
    const [cached] = original.get('sounds');
    let finishLate;
    window.fetch = (url) =>
      url === 'missing.wav'
        ? Promise.resolve(new Response(null, { status: 404 }))
        : new Promise((resolve) => {
            finishLate = resolve;
          });
    const replacement = service
      .load(['cached.wav', 'missing.wav', 'late.wav'])
      .asSampler('replace-kit');
    finishLate(new Response(wav(0.3)));
    assert.strictEqual(await replacement, undefined);
    assert.strictEqual(service.getSampler('replace-kit'), original);
    assert.strictEqual(service.getSound('replace-kit0'), cached);
    assert.strictEqual(service.getSound('replace-kit1'), undefined);
    assert.strictEqual(service.getSound('replace-kit2'), undefined);
  });

  test('a sampler retains cached identities and adopts a concurrent winner for a missing slot', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const cached = await service
      .load(this.urlFor(wav(0.1)))
      .asSound('racing-kit0');
    const originalFetch = window.fetch;
    let finish;
    window.fetch = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const older = service
      .load(['cached.wav', 'slow.wav'])
      .asSampler('racing-kit');
    window.fetch = originalFetch;
    service.removeFromRegister('sound', 'racing-kit0');
    const replacement = await service
      .load(this.urlFor(wav(0.2)))
      .asSound('racing-kit0');
    const newer = await service
      .load(['cached.wav', this.urlFor(wav(0.3))])
      .asSampler('racing-kit');
    const [, winner] = newer.get('sounds');
    finish(new Response(wav(0.4)));
    const completedLast = await older;
    const [first, second] = completedLast.get('sounds');
    assert.strictEqual(first, cached);
    assert.strictEqual(second, winner);
    assert.strictEqual(service.getSound('racing-kit0'), replacement);
    assert.strictEqual(service.getSound('racing-kit1'), winner);
    assert.strictEqual(service.getSampler('racing-kit'), completedLast);
  });

  test('load([...]).asBeatTrack loads every sound into a beat track that plays', async function (assert) {
    let service = this.owner.lookup('service:audio');
    let urls = [this.urlFor(wav(0.1, 440)), this.urlFor(wav(0.1, 660))];

    let beatTrack = await service.load(urls).asBeatTrack('unit-beats');

    assert.strictEqual(service.getBeatTrack('unit-beats'), beatTrack);
    assert.strictEqual(beatTrack.get('sounds').size, 2);
    assert.strictEqual(
      beatTrack.get('beats.length'),
      4,
      'four beats by default'
    );

    beatTrack.get('beats')[0].set('active', true);
    beatTrack.playActiveBeats(240, 1 / 4);
    beatTrack.playBeats(240, 1 / 4);
    service.removeFromRegister('beatTrack', 'unit-beats');
    assert.strictEqual(service.getBeatTrack('unit-beats'), undefined);
  });

  test('a beat track registers only when every sample can play', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const name = 'unit-retried-beats';
    const tone = this.urlFor(wav(0.1));
    const cached = await service.load(tone).asSound(name + '0');
    const failed = service
      .load([tone, tone, this.urlFor('invalid')])
      .asBeatTrack(name);
    assert.ok(failed instanceof RSVPPromise);
    assert.strictEqual(await failed, undefined);
    assert.strictEqual(service.getBeatTrack(name), undefined);
    assert.strictEqual(service.getSound(name + '0'), cached);
    assert.strictEqual(service.getSound(name + '1'), undefined);
    assert.strictEqual(service.getSound(name + '2'), undefined);

    const retried = await service.load([tone, tone, tone]).asBeatTrack(name);
    const samples = Array.from(retried.get('sounds'));
    assert.strictEqual(samples[0], cached);
    assert.deepEqual(
      samples,
      [0, 1, 2].map((i) => service.getSound(name + i))
    );
    assert.strictEqual(service.getBeatTrack(name), retried);
    retried.play();

    const replacement = await service
      .load([tone, tone, tone, this.urlFor('invalid')])
      .asBeatTrack(name);
    assert.strictEqual(replacement, undefined);
    assert.strictEqual(service.getSound(name + '3'), undefined);
    assert.strictEqual(
      service.getBeatTrack(name),
      retried,
      'a failed replacement preserves the last playable track'
    );
    service.removeFromRegister('beatTrack', name);
    assert.strictEqual(
      service.getSound(name + '0'),
      cached,
      'removing a track retains registered sounds'
    );
  });

  test('an initially empty beat track can be populated and played', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const name = 'unit-empty-beats';
    const track = await service.load([]).asBeatTrack(name);
    assert.strictEqual(service.getBeatTrack(name), track);
    assert.strictEqual(track.get('sounds').size, 0);
    const sound = service.createWhiteNoise();
    track.get('sounds').add(sound);
    track.play();
    // eslint-disable-next-line qunit/no-assert-equal-boolean -- QUnit 2.9 in the Node 6 host predates assert.true.
    assert.strictEqual(sound.get('isPlaying'), true);
  });

  for (const evict of [true, false]) {
    test(`the newest beat track owns its samples ${
      evict ? 'after eviction' : 'during overlapping loads'
    }`, async function (assert) {
      const service = this.owner.lookup('service:audio');
      const name = 'unit-overlap-beats-' + evict;
      const fetch = window.fetch;
      let finish;
      window.fetch = () =>
        new Promise((resolve) => {
          finish = resolve;
        });
      const older = service.load(['slow.wav']).asBeatTrack(name);
      if (evict) service.removeFromRegister('beatTrack', name);
      window.fetch = fetch;
      const newest = await service
        .load([this.urlFor(wav(0.2))])
        .asBeatTrack(name);
      finish(new Response(wav(0.1)));
      const original = await older;
      const [oldSample] = original.get('sounds');
      const [newSample] = newest.get('sounds');
      assert.ok(Math.abs(oldSample.get('duration.raw') - 0.1) < 0.001);
      assert.ok(Math.abs(newSample.get('duration.raw') - 0.2) < 0.001);
      assert.strictEqual(service.getBeatTrack(name), newest);
      assert.strictEqual(service.getSound(name + '0'), newSample);
    });
  }

  test('removing an unfinished beat track leaves its new samples unregistered', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const name = 'unit-removed-beats';
    const load = service.load([this.urlFor(wav(0.1))]).asBeatTrack(name);
    service.removeFromRegister('beatTrack', name);
    const track = await load;
    assert.strictEqual(
      track.get('sounds').size,
      1,
      'the caller can still use the track'
    );
    assert.strictEqual(service.getBeatTrack(name), undefined);
    assert.strictEqual(service.getSound(name + '0'), undefined);
  });

  test('finishing a beat track preserves eviction of a previously cached sample', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const name = 'unit-evicted-beat-sample';
    const url = this.urlFor(wav(0.1));
    const cached = await service.load(url).asSound(name + '0');
    const load = service.load([url, url]).asBeatTrack(name);
    service.removeFromRegister('sound', name + '0');
    const [first, second] = (await load).get('sounds');
    assert.strictEqual(first, cached);
    assert.strictEqual(service.getSound(name + '0'), undefined);
    assert.strictEqual(service.getSound(name + '1'), second);
  });

  test('a beat track keeps a cached sample that is replaced while it loads', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const name = 'unit-replaced-beat-sample';
    const cached = await service
      .load(this.urlFor(wav(0.1)))
      .asSound(name + '0');
    const fetch = window.fetch;
    let finish;
    window.fetch = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const load = service.load(['cached.wav', 'slow.wav']).asBeatTrack(name);
    window.fetch = fetch;
    service.removeFromRegister('sound', name + '0');
    const replacement = await service
      .load(this.urlFor(wav(0.2)))
      .asSound(name + '0');
    finish(new Response(wav(0.1)));
    const [first] = (await load).get('sounds');
    assert.strictEqual(
      first,
      cached,
      'the track keeps the sample it started with'
    );
    assert.strictEqual(service.getSound(name + '0'), replacement);
  });

  test('a beat track reuses a standalone sound registered while it loads', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const name = 'unit-standalone-race';
    const fetch = window.fetch;
    let finish;
    window.fetch = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const load = service.load(['slow.wav']).asBeatTrack(name);
    window.fetch = fetch;
    const known = await service.load(this.urlFor(wav(0.2))).asSound(name + '0');
    finish(new Response(wav(0.1)));
    const [member] = (await load).get('sounds');
    assert.strictEqual(member, known);
    assert.strictEqual(service.getSound(name + '0'), known);
  });

  test('load().asFont decodes each note of a soundfont', async function (assert) {
    let service = this.owner.lookup('service:audio');

    let font = await service
      .load(this.urlFor(SOUNDFONT, 'text/javascript'))
      .asFont('unit-font');

    assert.strictEqual(font.get('notes.length'), 3);
    assert.strictEqual(font.getNote('Db4').get('accidental'), 'b');
    assert.strictEqual(service.getFont('unit-font'), font);

    font.play('A4');
  });

  test('load().asFont resolves with nothing when the file is not a soundfont', async function (assert) {
    let service = this.owner.lookup('service:audio');

    let font = await service
      .load(this.urlFor('not a soundfont', 'text/plain'))
      .asFont('unit-broken-font');

    assert.strictEqual(font, undefined);
  });

  test('a failed font load can be retried under the same name', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const name = 'unit-retried-font';
    const failed = await service.load(this.urlFor('not a font')).asFont(name);
    assert.strictEqual(failed, undefined);
    assert.strictEqual(service.getFont(name), undefined);

    const url = this.urlFor(SOUNDFONT);
    const result = await service.load(url).asFont(name);
    assert.strictEqual(result.get('notes.length'), 3);
    assert.strictEqual(await service.load(url).asFont(name), result);
    assert.strictEqual(this.requests.length, 2);
  });

  test('concurrent font callers receive decoded notes on the first request', async function (assert) {
    const service = this.owner.lookup('service:audio');
    const name = 'unit-concurrent-font';
    let release;
    const response = new Promise((resolve) => {
      release = resolve;
    });
    let requests = 0;
    window.fetch = () => {
      requests++;
      return response;
    };

    const first = service.load('font.js').asFont(name);
    const visibleWhileLoading = service.getFont(name);
    const second = service.load('font.js').asFont(name);
    const noteCount = second.then((font) => font.get('notes.length'));
    assert.ok(second instanceof RSVPPromise);
    release(new Response(SOUNDFONT));
    const font = await first;
    assert.strictEqual(await noteCount, 3);
    assert.strictEqual(await second, font);
    assert.strictEqual(visibleWhileLoading, font);
    assert.strictEqual(requests, 1);
  });

  for (const succeeds of [true, false]) {
    test(`an older font's ${
      succeeds ? 'success' : 'failure'
    } leaves its replacement intact`, async function (assert) {
      const service = this.owner.lookup('service:audio');
      const name = 'unit-replaced-font';
      const fetch = window.fetch;
      let release;
      window.fetch = () =>
        new Promise((resolve) => {
          release = resolve;
        });
      const older = service.load('slow.js').asFont(name);
      const original = service.getFont(name);
      service.removeFromRegister('font', name);
      window.fetch = fetch;

      const replacement = await service
        .load(this.urlFor(SOUNDFONT))
        .asFont(name);
      const replacementNotes = replacement.get('notes');
      release(new Response(succeeds ? SOUNDFONT : 'not a font'));
      assert.strictEqual(await older, succeeds ? original : undefined);
      assert.strictEqual(service.getFont(name), replacement);
      assert.strictEqual(replacement.get('notes'), replacementNotes);
      service.removeFromRegister('font', name);
    });
  }

  test('load().asNoteArray builds a note for every key in the json', async function (assert) {
    let service = this.owner.lookup('service:audio');
    let url = this.urlFor(
      JSON.stringify({ A4: 440, A5: 880 }),
      'application/json'
    );

    let notes = await service.load(url).asNoteArray();

    assert.deepEqual(
      notes.map((note) => note.get('frequency')),
      [440, 880]
    );
  });
});
