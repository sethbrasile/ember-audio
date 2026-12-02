import { A } from '@ember/array';
import ArrayProxy from '@ember/array/proxy';
import { on } from '@ember/object/evented';
import { set, get } from '@ember/object';
import Mixin from '@ember/object/mixin';
import { Connection } from 'ember-audio';

// Web Audio coalesces identical port connections. Two sounds can therefore
// share one physical link, for instance from a master gain to the output.
const linksBySource = new WeakMap();

function getLink(from, to) {
  let targets = linksBySource.get(from);
  if (!targets) {
    targets = new WeakMap();
    linksBySource.set(from, targets);
  }
  let link = targets.get(to);
  if (!link) {
    link = { from, to, users: 0 };
    targets.set(to, link);
  }
  return link;
}

function releaseLink(link, disconnect) {
  if (disconnect && link.users === 1) {
    try {
      link.from.disconnect(link.to, 0, 0);
    } catch (error) {
      // An app can disconnect the same link through the public AudioNode.
      if (error.name !== 'InvalidAccessError') {
        throw error;
      }
    }
  } else if (disconnect) {
    // Another sound still uses the link. Remember the request so the link is
    // removed when that sound lets go after its Ember object is destroyed.
    link.disconnectWanted = true;
  }
  link.users--;
}

function currentRoute(connections) {
  if (!(connections instanceof ArrayProxy)) {
    return connections;
  }

  // Some Ember versions notify [] observers before the proxy refreshes its
  // objectAt cache. Read its arranged order and preserve subclass transforms.
  const count = get(connections, 'arrangedContent.length') || 0;
  const route = [];
  for (let index = 0; index < count; index++) {
    route.push(connections.objectAtContent(index));
  }
  return route;
}

/**
 * A mixin that allows an object to create AudioNodes and connect them together.
 * Depends on `audioContext` being available on the consuming object.
 *
 * @public
 * @class Connectable
 * @todo figure out how to augment Ember.MutableArray so that the connections
 * array can have methods like addConnection, removeConnection, addFilter, disableNode
 */
export default Mixin.create({
  /**
   * An array of Connection instances. Determines which AudioNode instances are
   * connected to one-another and the order in which they are connected. Starts
   * as `null` but set to an array on `init` via the
   * {{#crossLink "Connectable/_initConnections:method"}}{{/crossLink}} method.
   *
   * @public
   * @property connections
   * @type {Ember.MutableArray}
   */
  connections: null,

  init() {
    this._super(...arguments);
    // A sound or a newly inserted effect can be used on the very next line.
    this.addObserver('connections.[]', this, '_watchConnectionChanges', true);
  },

  willDestroy() {
    this.removeObserver(
      'connections.[]',
      this,
      '_watchConnectionChanges',
      true
    );
    // A previously scheduled sound may finish after its Ember object dies, so
    // it keeps its links until its last voice ends (see Playable).
    if (this._voices && this._voices.size) {
      this._releaseWhenSilent = true;
    } else {
      this._releaseWiredLinks();
    }
    this._super(...arguments);
  },

  /**
   * Gives up this object's links after it is destroyed. Destroying never
   * disconnects a link by itself: a link is disconnected only if another
   * sound asked for that while this one still used it.
   *
   * @private
   * @method _releaseWiredLinks
   */
  _releaseWiredLinks() {
    this._releaseWhenSilent = false;
    if (this._wiredLinks) {
      this._wiredLinks.forEach((count, link) =>
        releaseLink(link, link.disconnectWanted)
      );
      this._wiredLinks.clear();
      this._currentRoute = null;
    }
  },

  /**
   * returns a connection's AudioNode from the connections array by the
   * connection's `name`.
   *
   * @public
   * @method getNodeFrom
   *
   * @param {string} name The name of the AudioNode that should be returned.
   *
   * @return {AudioNode} The requested AudioNode.
   */
  getNodeFrom(name) {
    const connection = this.getConnection(name);

    if (connection) {
      return get(connection, 'node');
    }
  },

  /**
   * returns a connection from the connections array by it's name
   *
   * @public
   * @method getConnection
   *
   * @param {string} name The name of the AudioNode that should be returned.
   *
   * @return {Connection} The requested Connection.
   */
  getConnection(name) {
    return this.get('connections').findBy('name', name);
  },

  /**
   * Find's a connection in the connections array by it's `name` and removes it.
   *
   * @param {string} name The name of the connection that should be removed.
   *
   * @public
   * @method removeConnection
   */
  removeConnection(name) {
    this.get('connections').removeObject(this.getConnection(name));
  },

  /**
   * Updates an AudioNode's property in real time by setting the property on the
   * connectable object (which affects the next play) and also sets it on it's
   * corresponding `connection.node` (which affects the audio in real time).
   *
   * If a connection is pulling a property from a connectable object via
   * `onPlaySetAttrsOnNode[index].relativePath`, this method will update that
   * property directly on the Connection's `node` as well as on the connectable
   * object.
   *
   * Important to note that this only works for properties that are set directly
   * on a connectable object and then proxied/set on a node via
   * `onPlaySetAttrsOnNode`.
   *
   * @example
   *     // With `set`
   *     const osc = audioService.createOscillator({ frequency: 440 });
   *     osc.play(); // playing at 440Hz
   *     osc.set('frequency', 1000); // still playing at 440Hz
   *     osc.stop();
   *     osc.play(); // now playing at 1000Hz
   *
   * @example
   *     // With `update`
   *     const osc = audioService.createOscillator({ frequency: 440 });
   *     osc.play(); // playing at 440Hz
   *     osc.update('frequency', 1000); // playing at 1000Hz
   *
   * @public
   * @method update
   *
   * @param key {string} The name/path to a property on an Oscillator instance
   * that should be updated.
   *
   * @param value {string} The value that the property should be set to.
   */
  update(key, value) {
    this.get('connections').forEach((connection) => {
      connection.get('onPlaySetAttrsOnNode').forEach((attr) => {
        if (key === get(attr, 'relativePath') && attr.attrNameOnNode) {
          set(connection.get('node'), attr.attrNameOnNode, value);
        }
      });
    });

    this.set(key, value);
  },

  /**
   * Initializes default connections on Sound instantiation. Runs `on('init')`.
   *
   * @protected
   * @method _initConnections
   */
  _initConnections: on('init', function () {
    const bufferSource = Connection.create({
      name: 'audioSource',
      createdOnPlay: true,
      source: 'audioContext',
      createCommand: 'createBufferSource',
      onPlaySetAttrsOnNode: [
        {
          attrNameOnNode: 'buffer',
          relativePath: 'audioBuffer',
        },
      ],
    });

    const gain = Connection.create({
      name: 'gain',
      source: 'audioContext',
      createCommand: 'createGain',
    });

    const panner = Connection.create({
      name: 'panner',
      source: 'audioContext',
      createCommand: 'createStereoPanner',
    });

    const destination = Connection.create({
      name: 'destination',
      path: 'audioContext.destination',
    });

    this.set('connections', A([bufferSource, gain, panner, destination]));
  }),

  /**
   * Observes the connections array and runs wireConnections each time it
   * changes.
   *
   * @private
   * @method _watchConnectionChanges
   */
  _watchConnectionChanges() {
    this.wireConnections(false);
  },

  /**
   * Creates, configures and connects the nodes in their routing order.
   * Playback creates fresh one-shot nodes and applies the play settings.
   * A routing edit keeps existing nodes and their scheduled automation.
   *
   * @protected
   * @method wireConnections
   *
   * @param {boolean} forPlayback Whether to prepare the nodes for a new play.
   */
  wireConnections(forPlayback = true, playAt) {
    const connections = currentRoute(this.get('connections'));
    const now = this.get('audioContext.currentTime');
    // Leave invalid start arguments to the source's native start method.
    const requested = Number(playAt);
    const onset = Number.isFinite(requested) ? Math.max(now, requested) : now;

    if (!this._wiredLinks) {
      this._wiredLinks = new Map();
      this._configuredNodes = new WeakMap();
    }

    const retired = new Map();
    if (!forPlayback && this._voices) {
      this._voices.forEach((route) => {
        if (route && route !== this._currentRoute) {
          this._wireRoute(connections, route, false, now, retired);
        }
      });
    }

    // Resolve the public route last so Connection.node exposes its nodes.
    // A mixin consumer can also wire an idle route without ever playing it.
    const route =
      forPlayback || !this._currentRoute
        ? { nodes: new Map(), onset }
        : this._currentRoute;
    const previous = this._currentRoute;
    this._wireRoute(connections, route, forPlayback, now, retired);
    this._currentRoute = route;
    if (
      previous &&
      previous !== route &&
      !(this._voices && this._voices.get(previous.source) === previous)
    ) {
      previous.links.forEach((cutInput, link) =>
        this._dropRouteLink(link, retired, cutInput)
      );
    }
    this._releaseRetiredLinks(retired);
  },

  _wireRoute(connections, route, forPlayback, now, retired) {
    const nodes = new Map();
    connections.forEach((connection) => {
      const factory =
        connection.createdOnPlay &&
        connection.createCommand &&
        connection.source &&
        !connection.path;
      const perPlay = factory || (connection.createdOnPlay && connection.path);
      const existing =
        connection === route.sourceConnection
          ? route.source
          : route.nodes.get(connection);
      if (perPlay && existing) {
        connection.node = existing;
      } else if (forPlayback || perPlay || !connection.node) {
        this._createNode(connection);
      }
      const node = connection.node;
      const freshPrivate = factory && !existing;
      const needsSetup =
        (!existing || !perPlay) &&
        this._configuredNodes.get(connection) !== node;
      if (forPlayback || freshPrivate || needsSetup) {
        this._setAttrsOnNode(
          connection,
          forPlayback || freshPrivate ? Math.max(now, route.onset) : now
        );
        this._configuredNodes.set(connection, node);
      }
      nodes.set(connection, node);
    });

    // Resolve all nodes before taking any claims. A malformed Connection can
    // throw during creation. Once resolved, each adjacent pair is a real edge.
    const links = new Map();
    let previous;
    connections.forEach((connection) => {
      if (previous) {
        const from = nodes.get(previous);
        const to = nodes.get(connection);
        const link = getLink(from, to);
        // A shared input must stop feeding a retired per-play effect. Its
        // output stays connected so the effect can finish ringing.
        const cutInput = !previous.createdOnPlay && connection.createdOnPlay;
        // An app can disconnect a retained link via the public AudioNode.
        from.connect(to);
        if (!links.has(link) && !(route.links && route.links.has(link))) {
          if (!this._wiredLinks.has(link)) {
            link.users++;
            link.disconnectWanted = false;
          }
          this._wiredLinks.set(link, (this._wiredLinks.get(link) || 0) + 1);
        }
        links.set(link, cutInput);
      }
      previous = connection;
    });
    if (forPlayback) {
      route.sourceConnection = this.getConnection('audioSource');
      route.source = nodes.get(route.sourceConnection);
    }
    if (route.links) {
      route.links.forEach((cutInput, link) => {
        if (!links.has(link)) {
          this._dropRouteLink(link, retired, true);
        }
      });
    }
    route.nodes = nodes;
    route.links = links;
  },

  // Several voice paths can share one sound's claim on a physical edge.
  // Wait until every path has been reconciled before releasing that claim.
  _dropRouteLink(link, retired, disconnect) {
    const count = this._wiredLinks.get(link) - 1;
    this._wiredLinks.set(link, count);
    if (count === 0) {
      retired.set(link, disconnect);
    }
  },

  _releaseRetiredLinks(retired) {
    retired.forEach((disconnect, link) => {
      if (this._wiredLinks.get(link) === 0) {
        releaseLink(link, disconnect || link.disconnectWanted);
        this._wiredLinks.delete(link);
      }
    });
  },

  _retireVoiceRoute(route) {
    const retired = new Map();
    route.links.forEach((cutInput, link) =>
      this._dropRouteLink(link, retired, cutInput)
    );
    this._releaseRetiredLinks(retired);
  },

  /**
   * Creates an AudioNode instance for a Connection instance and sets it on it's
   * `node` property. Unless the Connection instance's `createdOnPlay` property
   * is true, does nothing if the AudioNode instance has already been created.
   *
   * Also sets any properties from a connection's `onPlaySetAttrsOnNode` array
   * on the node.
   *
   * @private
   * @method _createNode
   *
   * @param {Connection} connection A Connection instance that should have it's
   * node created (if needed).
   *
   * @return {Connection} The input Connection instance after having it's node
   * created.
   */
  _createNode(connection) {
    const { path, name, createdOnPlay, source, createCommand, node } =
      connection;

    if (node && !createdOnPlay) {
      // The node is already created and doesn't need to be created again
      return connection;
    } else if (path) {
      connection.node = this.get(path);
    } else if (createCommand && source) {
      connection.node = this.get(source)[createCommand]();
    } else if (!connection.node) {
      throw new Error(
        `ember-audio: The ${name} connection is not configured correctly. Please fix this connection.`
      );
    }

    return connection;
  },

  /**
   * Gets a Connection instance's `onPlaySetAttrsOnNode` and sets them on it's
   * node.
   *
   * @private
   * @method _setAttrsOnNode
   *
   * @param {Connection} connection The Connection instance that needs it's
   * node's attrs set.
   *
   * @return {Connection} The input Connection instance after having it's nodes
   * attrs set.
   */
  _setAttrsOnNode(connection, onset = this.get('audioContext.currentTime')) {
    connection.get('onPlaySetAttrsOnNode').forEach((attr) => {
      const { attrNameOnNode, relativePath, value } = attr;
      const fromSound = relativePath ? this.get(relativePath) : undefined;
      const attrValue = fromSound == null ? value : fromSound;

      if (connection.node && attrNameOnNode && attrValue != null) {
        set(connection.node, attrNameOnNode, attrValue);
      }
    });

    connection.get('exponentialRampToValuesAtTime').forEach((step) => {
      connection.node[step.key].exponentialRampToValueAtTime(
        step.value,
        onset + (step.endTime || 0)
      );
    });
    connection.get('linearRampToValuesAtTime').forEach((step) => {
      connection.node[step.key].linearRampToValueAtTime(
        step.value,
        onset + (step.endTime || 0)
      );
    });
    connection.get('setValuesAtTime').forEach((step) => {
      connection.node[step.key].setValueAtTime(
        step.value,
        onset + (step.startTime || 0)
      );
    });
    connection.get('startingValues').forEach((step) => {
      connection.node[step.key].setValueAtTime(step.value, onset);
    });

    return connection;
  },
});
