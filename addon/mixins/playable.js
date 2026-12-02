import { later } from '@ember/runloop';
import Mixin from '@ember/object/mixin';

// A timer can fire after a sound's Ember object is destroyed while its audio
// keeps playing. Setting a property on a destroyed object asserts.
function setUnlessDestroyed(object, key, value) {
  if (!object.isDestroying && !object.isDestroyed) {
    object.set(key, value);
  }
}

/**
 * A mixin that allows an object to start and stop an audio source, now or in
 * the future, as well as track whether the audio source is currently playing or
 * not.
 *
 * Consuming object must implement `wireConnections` and `getNodeFrom` methods.
 * These methods are included in the {{#crossLink "Connectable"}}{{/crossLink}}
 * mixin.
 *
 * @public
 * @class Playable
 */
export default Mixin.create({
  /**
   * Whether an audio source is playing or not.
   *
   * @public
   * @property isPlaying
   * @type {boolean}
   * @default false
   */
  isPlaying: false,

  /**
   * Plays the audio source immediately.
   *
   * @public
   * @method play
   */
  play() {
    this._play(this.get('audioContext.currentTime'));
  },

  /**
   * Plays the audio source at the specified moment in time. A "moment in time"
   * is measured in seconds from the moment that the
   * {{#crossLink "AudioContext"}}{{/crossLink}} was instantiated.
   *
   * Functionally equivalent to {{#crossLink "Playable/_play:method"}}{{/crossLink}}.
   *
   * @param {number} time The moment in time (in seconds, relative to the
   * {{#crossLink "AudioContext"}}AudioContext's{{/crossLink}} "beginning of
   * time") when the audio source should be played.
   *
   * @public
   * @method playAt
   */
  playAt(time) {
    this._play(time);
  },

  /**
   * Plays the audio source in specified amount of seconds from "now".
   *
   * @public
   * @method playIn
   *
   * @param {number} seconds Number of seconds from "now" that the audio source
   * should be played.
   */
  playIn(seconds) {
    this._play(this.get('audioContext.currentTime') + seconds);
  },

  /**
   * Starts playing the audio source immediately, but stops after specified
   * seconds have elapsed.
   *
   * @public
   * @method playFor
   *
   * @param {number} seconds The amount of time after which the audio source is
   * stopped.
   */
  playFor(seconds) {
    this.play();
    this.stopIn(seconds);
  },

  /**
   * Starts playing the audio source after `playIn` seconds have elapsed, then
   * stops the audio source `stopAfter` seconds after it started playing.
   *
   * @public
   * @method playInAndStopAfter
   *
   * @param {number} playIn Number of seconds from "now" that the audio source
   * should play.
   *
   * @param {number} stopAfter Number of seconds from when the audio source
   * started playing that the audio source should be stopped.
   */
  playInAndStopAfter(playIn, stopAfter) {
    this.playIn(playIn);
    this.stopIn(playIn + stopAfter);
  },

  /**
   * Stops the audio source immediately.
   *
   * @public
   * @method stop
   */
  stop() {
    this._stop(this.get('audioContext.currentTime'));
  },

  /**
   * Stops the audio source after specified seconds have elapsed.
   *
   * @public
   * @method stopIn
   *
   * @param {number} seconds Number of seconds from "now" that the audio source
   * should be stopped.
   */
  stopIn(seconds) {
    this._stop(this.get('audioContext.currentTime') + seconds);
  },

  /**
   * Stops the audio source at the specified "moment in time" relative to the
   * "beginning of time" according to the `audioContext`.
   *
   * Functionally equivalent to the `_stop` method.
   *
   * @public
   * @method stopAt
   *
   * @param {number} time The time that the audio source should be stopped.
   */
  stopAt(time) {
    this._stop(time);
  },

  /**
   * The underlying method that backs all of the `stop` methods. Stops sound and
   * set `isPlaying` to false at specified time.
   *
   * Functionally equivalent to the `stopAt` method.
   *
   * @private
   * @method _stop
   *
   * @param {number} stopAt The moment in time (in seconds, relative to the
   * {{#crossLink "AudioContext"}}AudioContext's{{/crossLink}} "beginning of
   * time") when the audio source should be stopped.
   */
  _stop(stopAt) {
    // The current route can have a different source by the time stop is called.
    const node = this._lastStartedSource || this.getNodeFrom('audioSource');
    const currentTime = this.get('audioContext.currentTime');

    if (node) {
      try {
        node.stop(stopAt);
      } catch (error) {
        // A native source exists before first play. Still forward the stop:
        // the app may have started that same node itself.
        if (
          !this._lastStartedSource &&
          Object.prototype.toString.call(error) === '[object DOMException]' &&
          error.name === 'InvalidStateError' &&
          Number.isFinite(stopAt) &&
          stopAt >= 0
        ) {
          return;
        }
        throw error;
      }
    }

    if (stopAt === currentTime) {
      this.set('isPlaying', false);
    } else {
      later(
        () => setUnlessDestroyed(this, 'isPlaying', false),
        (stopAt - currentTime) * 1000
      );
    }
  },

  /**
   * The underlying method that backs all of the `play` methods. Plays sound and
   * sets `isPlaying` to true at specified time.
   *
   * Functionally equivalent to `playAt`.
   *
   * @param {number} time The moment in time (in seconds, relative to the
   * {{#crossLink "AudioContext"}}AudioContext's{{/crossLink}} "beginning of
   * time") when the audio source should be played.
   *
   * @method _play
   * @private
   */
  _play(playAt) {
    const currentTime = this.get('audioContext.currentTime');

    this.wireConnections(true, playAt);
    const route = this._currentRoute;

    const node = this.getNodeFrom('audioSource');

    try {
      node.start(playAt, this.get('startOffset'));
    } catch (error) {
      if (route) route.onset = 0;
      throw error;
    }
    if (route) {
      route.sourceConnection = this.getConnection('audioSource');
      route.source = node;
    }
    this._lastStartedSource = node;
    this._trackVoice(node, route);

    this.set('_startedPlayingAt', playAt);

    if (playAt === currentTime) {
      this.set('isPlaying', true);
    } else {
      later(
        () => setUnlessDestroyed(this, 'isPlaying', true),
        (playAt - currentTime) * 1000
      );
    }
  },

  /**
   * Records a started source until it ends. A destroyed sound keeps its links
   * while any of its voices still play (see Connectable). A source that cannot
   * report its end is not recorded, so its links are released at destroy.
   *
   * @private
   * @method _trackVoice
   *
   * @param {AudioScheduledSourceNode} node A source that has been started.
   */
  _trackVoice(node, route) {
    if (typeof node.addEventListener !== 'function') {
      return;
    }
    if (!this._voices) {
      this._voices = new Map();
    }
    const voices = this._voices;
    const onEnded = () => {
      node.removeEventListener('ended', onEnded);
      voices.delete(node);
      // Plain state only: this runs outside the run loop, maybe after destroy.
      if (!voices.size && this._releaseWhenSilent) {
        this._releaseWiredLinks();
      } else if (route && !this._releaseWhenSilent) {
        if (route === this._currentRoute) route.onset = 0;
        this._reconcileRouteLinks(this._routes, this._routeHops, false);
      }
    };

    voices.set(node, route);
    node.addEventListener('ended', onEnded);
  },
});
