/**
 * A StereoPannerNode for browsers that have the Web Audio API but lack
 * `createStereoPanner` (Safari before 14.1).
 *
 * Adapted from stereo-panner-node 1.4.0:
 * https://github.com/mohayonao/stereo-panner-node
 *
 * The npm package reads the audio context classes from `global`, which
 * browser bundlers no longer define, so importing it threw
 * "global is not defined". This copy reads them from `window` instead.
 *
 * stereo-panner-node is used under the MIT License:
 *
 * Copyright (c) Nao Yonamine (http://mohayonao.mit-license.org/)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * @private
 * @module utils
 * @submodule stereo-panner-node
 */

// An odd number of samples places pan zero exactly on the stereo law's corner.
const WS_CURVE_SIZE = 4097;
const curveFix = new Float32Array([0, 0]);
const curveDC = new Float32Array([1, 1]);

// The native node pans mono and stereo input differently (Web Audio spec,
// StereoPannerNode). With pan p and g(x) = [cos(xπ/2), sin(xπ/2)]:
//
//   mono:            [L, R] = M · g((p + 1) / 2)
//   stereo, p <= 0:  [L, R] = [inL + inR · g(p + 1)[0], inR · g(p + 1)[1]]
//   stereo, p > 0:   [L, R] = [inL · g(p)[0], inR + inL · g(p)[1]]
//
// A node graph cannot read its input's channel count, so the panner derives
// three signals that tell the cases apart (see StereoPannerNode below):
//
//   a: the left channel                   mono M, stereo inL
//   b: the right channel, mono upmixed    mono M, stereo inR
//   c: the right channel, mono left out   mono 0, stereo inR
//
// Each output side is a·ka + b·kb + c·kc, with coefficients chosen so mono
// reduces to M·mono and stereo to the stereo law. Each coefficient is a curve
// that a WaveShaper reads at the current pan value.
const COEFFICIENTS = { L: [], R: [] };

for (let i = 0; i < WS_CURVE_SIZE; i++) {
  // The pan value at which a WaveShaper reads curve index i.
  const p = (2 * i) / (WS_CURVE_SIZE - 1) - 1;
  // The mono law, unchanged from stereo-panner-node 1.4.0.
  const monoAngle = ((p + 1) / 2) * (4095 / 4096) * Math.PI * 0.5;
  const monoL = Math.cos(monoAngle);
  const monoR = Math.sin(monoAngle);
  // The stereo law: what inL and inR contribute to each side.
  const x = (p <= 0 ? p + 1 : p) * Math.PI * 0.5;
  const leftToL = p <= 0 ? 1 : Math.cos(x);
  const rightToL = p <= 0 ? Math.cos(x) : 0;
  const rightToR = p <= 0 ? Math.sin(x) : 1;
  const leftToR = p <= 0 ? 0 : Math.sin(x);

  COEFFICIENTS.L[i] = [leftToL, monoL - leftToL, rightToL - monoL + leftToL];
  COEFFICIENTS.R[i] = [leftToR, monoR - leftToR, rightToR - monoR + leftToR];
}

// curves.L[0] is the curve for a's contribution to the left side, and so on.
const curves = {};

for (const side of ['L', 'R']) {
  curves[side] = [0, 1, 2].map((term) =>
    Float32Array.from(COEFFICIENTS[side], (row) => row[term])
  );
}

function setChannels(node, count, mode, interpretation) {
  node.channelCount = count;
  node.channelCountMode = mode;
  node.channelInterpretation = interpretation;
}

function getBaseAudioContext() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  const OfflineAudioContext =
    window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const BaseAudioContext =
    window.BaseAudioContext ||
    (OfflineAudioContext && Object.getPrototypeOf(OfflineAudioContext));

  return typeof BaseAudioContext === 'function' && BaseAudioContext.prototype
    ? BaseAudioContext
    : AudioContext;
}

function StereoPannerNode(audioContext, opts) {
  opts = opts || {};

  // The node callers connect to. Like the native panner's input, it keeps mono
  // as one channel and mixes anything wider down to stereo.
  const input = audioContext.createGain();
  // Splits the input as it arrives, so mono leaves the right channel silent (c).
  const split = audioContext.createChannelSplitter(2);
  // Upmixes mono to both channels before splitting (b).
  const upmix = audioContext.createGain();
  const upmixSplit = audioContext.createChannelSplitter(2);
  const wsDC = audioContext.createWaveShaper();
  const wsFix = audioContext.createWaveShaper();
  const pan = audioContext.createGain();
  const merger = audioContext.createChannelMerger(2);
  const panValue = typeof opts.pan === 'number' ? opts.pan : 0;

  setChannels(input, 2, 'clamped-max', 'speakers');
  input.connect(split);
  input.connect(upmix);

  setChannels(upmix, 2, 'explicit', 'speakers');
  upmix.connect(upmixSplit);

  split.connect(wsDC, 0);
  split.connect(wsFix, 0);

  setChannels(wsDC, 1, 'explicit', 'discrete');
  wsDC.curve = curveDC;
  wsDC.connect(pan);

  // A GainNode mutes its output when its gain is 0. This keeps the pan signal
  // flowing so a pan of 0 still positions the sound.
  setChannels(wsFix, 1, 'explicit', 'discrete');
  wsFix.curve = curveFix;
  wsFix.connect(pan.gain);

  setChannels(pan, 1, 'explicit', 'discrete');
  pan.gain.value = panValue;

  // a, b and c, as [node, output] pairs.
  const terms = [
    [split, 0],
    [upmixSplit, 1],
    [split, 1],
  ];

  ['L', 'R'].forEach((side, mergerInput) => {
    terms.forEach(([source, output], term) => {
      const shaper = audioContext.createWaveShaper();
      const gain = audioContext.createGain();

      setChannels(shaper, 1, 'explicit', 'discrete');
      shaper.curve = curves[side][term];
      pan.connect(shaper);
      shaper.connect(gain.gain);

      setChannels(gain, 1, 'explicit', 'discrete');
      gain.gain.value = 0;
      source.connect(gain, output);
      gain.connect(merger, 0, mergerInput);
    });
  });

  setChannels(merger, 1, 'explicit', 'discrete');

  Object.defineProperties(input, {
    pan: {
      value: pan.gain,
      enumerable: true,
      writable: false,
      configurable: true,
    },
    connect: {
      value: AudioNode.prototype.connect.bind(merger),
      enumerable: false,
      writable: false,
      configurable: true,
    },
    disconnect: {
      value: AudioNode.prototype.disconnect.bind(merger),
      enumerable: false,
      writable: false,
      configurable: true,
    },
  });

  return input;
}

/**
 * Adds `createStereoPanner` to audio contexts that do not have it. Does nothing
 * when the browser already provides one.
 *
 * @private
 * @method polyfill
 */
StereoPannerNode.polyfill = function () {
  const BaseAudioContext = getBaseAudioContext();

  if (
    BaseAudioContext &&
    !('createStereoPanner' in BaseAudioContext.prototype)
  ) {
    StereoPannerNode.install();
  }
};

/**
 * Replaces `createStereoPanner` on audio contexts with this implementation.
 *
 * @private
 * @method install
 */
StereoPannerNode.install = function () {
  Object.defineProperty(getBaseAudioContext().prototype, 'createStereoPanner', {
    value: function () {
      return new StereoPannerNode(this);
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
};

if (typeof Symbol === 'function' && typeof Symbol.hasInstance === 'symbol') {
  Object.defineProperty(StereoPannerNode, Symbol.hasInstance, {
    value: function (value) {
      return value instanceof AudioNode && value.pan instanceof AudioParam;
    },
  });
}

export default StereoPannerNode;
