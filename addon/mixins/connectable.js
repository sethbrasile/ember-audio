import EmberError from '@ember/error';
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
    // A previously scheduled sound may finish after its Ember object dies.
    if (this._wiredLinks) {
      this._wiredLinks.forEach((link) => releaseLink(link, false));
      this._wiredLinks.clear();
    }
    this._super(...arguments);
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
    return this.connections.findBy('name', name);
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
    this.connections.removeObject(this.getConnection(name));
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
    this.connections.map((connection) => {
      connection.get('onPlaySetAttrsOnNode').map((attr) => {
        const path = get(attr, 'relativePath');

        if (key === path) {
          const pathChunks = path.split('.');
          connection.get('node')[pathChunks.pop()].value = value;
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
  wireConnections(forPlayback = true) {
    const connections = currentRoute(this.connections);
    if (!this._wiredLinks) {
      this._wiredLinks = new Set();
      this._configuredNodes = new WeakMap();
    }
    const next = new Set();
    const replacedSources = new Set();

    connections.forEach((connection) => {
      const node = connection.node;
      if (!node || forPlayback) {
        this._createNode(connection);
      }
      if (
        forPlayback ||
        this._configuredNodes.get(connection) !== connection.node
      ) {
        this._setAttrsOnNode(connection);
        this._configuredNodes.set(connection, connection.node);
      }
      if (
        forPlayback &&
        node &&
        node !== connection.node &&
        connection.createdOnPlay
      ) {
        // Earlier plays can overlap this one, or be scheduled for the future.
        replacedSources.add(node);
      }
    });

    let previousNode;
    connections.forEach((connection, index) => {
      if (index > 0) {
        next.add(getLink(previousNode, connection.node));
      }
      previousNode = connection.node;
    });

    this._wiredLinks.forEach((link) => {
      if (!next.has(link)) {
        releaseLink(link, !replacedSources.has(link.from));
        this._wiredLinks.delete(link);
      }
    });

    next.forEach((link) => {
      // Reconnect even a retained link: an app may have disconnected it.
      link.from.connect(link.to);
      if (!this._wiredLinks.has(link)) {
        link.users++;
        this._wiredLinks.add(link);
      }
    });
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
      throw new EmberError(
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
  _setAttrsOnNode(connection) {
    connection.get('onPlaySetAttrsOnNode').map((attr) => {
      const { attrNameOnNode, relativePath, value } = attr;
      const attrValue =
        relativePath && this.get(relativePath) ? this.get(relativePath) : value;

      if (connection.node && attrNameOnNode && attrValue) {
        set(connection.node, attrNameOnNode, attrValue);
      }
    });

    this._setConnectionValues(connection, 'exponentialRampToValuesAtTime');
    this._setConnectionValues(connection, 'linearRampToValuesAtTime');
    this._setConnectionValues(connection, 'setValuesAtTime');
    this._setConnectionValues(connection, 'startingValues', 'setValueAtTime');

    return connection;
  },

  /**
   * Gets a Connection instance's `onPlaySetAttrsOnNode` and sets them on it's
   * node.
   *
   * @private
   * @method _setConnectionValues
   *
   * @param {Connection} connection The Connection instance that needs it's
   * node's attrs set.
   *
   * @param {string} attr The attr that needs it's values set. By default, the
   * method called to set this attr's value is identical in name, but the word
   * "Values" is singularized. In the example, `someKey` is a key that
   * comes from `onPlaySetAttrsOnNode`.
   *
   * @example
   *   // this
   *   this._setConnectionValues(connection, 'setValuesAtTime');
   *   // ends up like
   *   connection.node.someKey.setValueAtTime(value, time);
   *
   * @param {string} optionalMethodKey Optionally specifies the method which
   * should be called to set the attr. This would override the `setValueAtTime
   * method in the example.
   */
  _setConnectionValues(connection, attr, optionalMethodKey) {
    const currentTime = this.get('audioContext.currentTime');

    connection.get(attr).map((opts) => {
      const time = currentTime + (opts.endTime || 0);
      attr = optionalMethodKey || attr.replace('Values', 'Value');
      connection.node[opts.key][attr](opts.value, time);
    });
  },
});
