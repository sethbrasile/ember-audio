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
    link = { from, to, users: 0, disconnects: 0 };
    targets.set(to, link);
  }
  return link;
}

function disconnectLink(link) {
  try {
    link.from.disconnect(link.to, 0, 0);
  } catch (error) {
    // An app can disconnect the same link through the public AudioNode.
    if (error.name !== 'InvalidAccessError') {
      throw error;
    }
  }
  link.connected = false;
  link.disconnects++;
}

// Validate the physical connections before transferring any claims. A native
// connect can reject a cross-context node partway through an otherwise valid
// route. Roll back only outputs newly wired during this attempt.
function connectLinks(links) {
  // Let Web Audio report invalid native endpoints before touching any
  // existing app wiring. Identical native connections coalesce, so rolling
  // back a successful connect cannot distinguish an unregistered app wire.
  links.forEach((hops, { from, to }) => {
    if (
      (from.context && to.context && to.context !== from.context) ||
      from.numberOfOutputs === 0 ||
      to.numberOfInputs === 0
    ) {
      from.connect(to);
    }
  });
  const added = [];
  try {
    links.forEach((hops, link) => {
      link.from.connect(link.to);
      if (!link.connected) added.push(link);
      link.connected = true;
    });
  } catch (error) {
    added.forEach(disconnectLink);
    throw error;
  }
}

function releaseLink(link, disconnect) {
  if (disconnect && link.users === 1) {
    disconnectLink(link);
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
      this._wiredLinks.forEach((hops, link) =>
        releaseLink(link, link.disconnectWanted)
      );
      this._wiredLinks.clear();
      this._routes = [];
      this._routeHops = [];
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
    const connections = currentRoute(this.get('connections')).map(
      (connection) => connection
    );
    const now = this.get('audioContext.currentTime');
    const requested = Number(playAt);
    const onset = Number.isFinite(requested) ? Math.max(now, requested) : now;
    const routes = this._routes || [];
    const candidates =
      forPlayback || !routes.length
        ? [{ route: { onset }, nodes: new Map() }].concat(routes)
        : routes;
    const configured = new Set();
    routes.forEach(({ route, nodes }) => {
      if (route.source) configured.add(route.source);
      nodes.forEach((node) => configured.add(node));
    });
    const owners = new Map();
    const hops = connections
      .slice(1)
      .map((to, i) => ({ from: connections[i], to }));
    const saved = new Map(connections.map((c) => [c, c.node]));
    try {
      // Resolve the public route first. Older walks stop at its physical
      // nodes, without creating or programming anything downstream.
      const walks = candidates.map(({ route, nodes }, index) => {
        const visited = new Map();
        const links = new Map();
        let parent;
        let previous;
        const pass = {
          current: index === 0,
          play: forPlayback && index === 0,
          now,
          configured,
        };
        for (let i = 0; i < connections.length; i++) {
          const connection = connections[i];
          if (!visited.has(connection)) {
            visited.set(
              connection,
              this._resolveRouteNode(connection, route, nodes, pass)
            );
          }
          const node = visited.get(connection);
          if (i) {
            const link = getLink(previous, node);
            if (!links.has(link)) links.set(link, []);
            links.get(link).push(hops[i - 1]);
          }
          const owner = owners.get(node);
          if (owner && owner !== route) {
            parent = owner;
            break;
          }
          owners.set(node, route);
          previous = node;
        }
        const cache = new Map(nodes);
        visited.forEach((node, connection) => cache.set(connection, node));
        return { route, nodes: cache, links, parent };
      });
      this._reconcileRouteLinks(walks, hops, true);
    } catch (error) {
      saved.forEach((node, connection) => {
        connection.node = node;
      });
      throw error;
    }

    // Keep private nodes beyond a handover, including a still-ringing
    // orphan. A removed connection otherwise leaves no cached instance.
    const present = new Set(connections);
    this._routes.forEach(({ nodes }) => {
      nodes.forEach((node, connection) => {
        if (!present.has(connection) && !this._tailLinks.has(node)) {
          nodes.delete(connection);
        }
      });
    });
  },

  _resolveRouteNode(connection, route, nodes, pass) {
    const perPlay =
      connection.createdOnPlay &&
      (connection.path || (connection.source && connection.createCommand));
    const saved = connection.node;
    const existing =
      connection === route.sourceConnection
        ? route.source
        : perPlay && nodes.get(connection);
    try {
      if (existing) {
        connection.node = existing;
      } else if (pass.play || perPlay || !saved) {
        this._createNode(connection);
      }
      const node = connection.node;
      if (pass.play || !pass.configured.has(node)) {
        const onset =
          pass.play || perPlay ? Math.max(route.onset, pass.now) : pass.now;
        this._setAttrsOnNode(connection, onset);
        pass.configured.add(node);
      }
      return node;
    } finally {
      if (!pass.current) connection.node = saved;
    }
  },

  _reconcileRouteLinks(walks, adjacency, reconnect) {
    // A stopped walk depends only on a newer route. Walk from oldest to
    // newest to retain every transitive owner that a live voice still feeds.
    const keep = new Set([walks[0].route]);
    for (let i = walks.length - 1; i >= 0; i--) {
      const { route, parent } = walks[i];
      if (this._voices && this._voices.get(route.source) === route)
        keep.add(route);
      if (keep.has(route) && parent) keep.add(parent);
    }
    const retained = walks.filter(({ route }) => keep.has(route));

    const next = new Map();
    const touched = new Set();
    retained.forEach(({ links }) => {
      links.forEach((hops, link) => {
        next.set(link, hops);
        touched.add(link.from);
        touched.add(link.to);
      });
    });

    if (reconnect) connectLinks(next);
    if (!this._tailLinks) this._tailLinks = new WeakMap();
    const tails = this._tailLinks;
    const previous = this._wiredLinks || new Map();
    touched.forEach((node) => {
      const outputs = tails.get(node);
      if (!outputs) return;
      outputs.forEach((disconnects, link) => {
        // Another sound may have cut this tail and since wired the same
        // two ports again. Its fresh output is independent of our old tail.
        if (disconnects !== link.disconnects || next.has(link)) return;
        if (link.users) link.disconnectWanted = true;
        else disconnectLink(link);
      });
      tails.delete(node);
    });

    next.forEach((hops, link) => {
      if (!previous.has(link)) {
        link.users++;
        link.disconnectWanted = false;
      }
    });
    previous.forEach((hops, link) => {
      if (next.has(link)) return;
      // One physical edge may represent several adjacent Connection pairs
      // in a feedback path. Any removed hop requests the disconnect.
      const cut =
        touched.has(link.from) ||
        hops.some(
          (old) =>
            !adjacency.some((hop) => hop.from === old.from && hop.to === old.to)
        );
      if (!cut && !(link.disconnectWanted && link.users === 1)) {
        if (!tails.has(link.from)) tails.set(link.from, new Map());
        tails.get(link.from).set(link, link.disconnects);
      }
      releaseLink(link, cut || link.disconnectWanted);
    });
    this._wiredLinks = next;
    this._routes = retained;
    this._currentRoute = walks[0].route;
    this._routeHops = adjacency;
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
