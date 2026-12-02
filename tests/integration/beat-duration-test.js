import { module, test } from 'qunit';
import { setupRenderingTest } from 'ember-qunit';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { run } from '@ember/runloop';
import { BeatTrack } from 'ember-audio';

module('Integration | Beat duration', function (hooks) {
  setupRenderingTest(hooks);

  test('a duration read before iterating the beats updates in the same render', async function (assert) {
    const track = BeatTrack.create({ playIn() {}, play() {} });
    this.set('track', track);
    this.set('first', track.get('beats')[0]);
    try {
      await render(
        hbs`<b>{{this.first.duration}}</b>{{#each this.track.beats as |beat|}}<i>{{beat.duration}}</i>{{/each}}`
      );
      assert.dom('b').hasText('100');
      track.set('duration', 35);
      await settled();
      assert.dom('b').hasText('35');
    } finally {
      run(() => track.destroy());
    }
  });
});
