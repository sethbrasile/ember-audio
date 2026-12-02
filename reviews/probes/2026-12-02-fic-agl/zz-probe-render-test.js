import { module, test } from 'qunit';
import { setupRenderingTest } from 'ember-qunit';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { BeatTrack } from 'ember-audio';

module('ZZPROBE render', function (hooks) {
  setupRenderingTest(hooks);

  test('nested order: each beats then beat.duration', async function (assert) {
    const track = BeatTrack.create({ playIn() {}, play() {} });
    this.set('track', track);
    await render(
      hbs`{{#each this.track.beats as |beat|}}<i>{{beat.duration}}</i>{{/each}}`
    );
    track.set('duration', 35);
    await settled();
    assert.dom('i').hasText('35');
  });

  test('out of order: beat.duration consumed before beats re-read', async function (assert) {
    const track = BeatTrack.create({ playIn() {}, play() {} });
    this.set('track', track);
    this.set('first', track.get('beats')[0]);
    await render(
      hbs`<b>{{this.first.duration}}</b>{{#each this.track.beats as |beat|}}<i>{{beat.duration}}</i>{{/each}}`
    );
    track.set('duration', 35);
    await settled();
    assert.dom('b').hasText('35');
  });
});
