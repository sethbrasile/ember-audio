import { Beat } from 'ember-audio';
import { module, test } from 'qunit';
import { run } from '@ember/runloop';
import { settled } from '@ember/test-helpers';

module('Unit | Class | beat', function () {
  // Replace this with your real tests.
  test('it exists', function (assert) {
    let result = Beat.create();
    assert.ok(result);
  });

  test('_markPlaying sets `isPlaying` to `true` and sets up a timer that sets * `isPlaying` back to false after `duration` has elapsed.', async function (assert) {
    let result = Beat.create({ duration: 1 });
    assert.notOk(result.get('isPlaying'));

    result._markPlaying();
    assert.ok(result.get('isPlaying'));

    await settled();
    assert.notOk(result.get('isPlaying'));
  });

  test('_markCurrentTimePlaying sets `currentTimeIsPlaying` to `true` and sets up a timer that sets * `currentTimeIsPlaying` back to false after `duration` has elapsed.', async function (assert) {
    let result = Beat.create({ duration: 1 });
    assert.notOk(result.get('currentTimeIsPlaying'));

    result._markCurrentTimePlaying();
    assert.ok(result.get('currentTimeIsPlaying'));

    await settled();
    assert.notOk(result.get('currentTimeIsPlaying'));
  });

  test('destroying a scheduled active beat leaves its indicators idle', async function (assert) {
    const offsets = [];
    const beat = Beat.create({
      active: true,
      _parentPlayIn(offset) {
        offsets.push(offset);
      },
    });

    beat.playIn(0.01);
    run(() => beat.destroy());
    await settled();

    assert.deepEqual(offsets, [0.01]);
    assert.notOk(beat.get('isPlaying'));
    assert.notOk(beat.get('currentTimeIsPlaying'));
  });

  test('destroying a playing rest prevents its pending indicator reset', async function (assert) {
    const rest = Beat.create({ duration: 10 });
    rest.playIfActive();
    assert.ok(rest.get('currentTimeIsPlaying'));

    run(() => rest.destroy());
    await settled();

    assert.ok(
      rest.get('currentTimeIsPlaying'),
      'the timer did not write to the destroyed rest'
    );
  });
});
