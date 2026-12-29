// Host-only candidate for the loop player's two private source buffers. The graph selects one
// channel and fans that mono signal out to both sides of each enabled jack. No files or playback.
// Run: node --test tests/oscillator-noise.js
const assert = require("node:assert/strict");
const { test } = require("node:test");

const rate = 48000;
const frames = 1 << 17;
const rms = 10 ** (-18 / 20);  // dBFS relative to a sample of 1, before the graph's test gain
const scale = 32768;

// Populate integer harmonics of the loop so the seam is just another sample interval.
// Uniform phase with unit amplitude gives flat power per Hz. The pink channel needs 1/f
// power, hence 1/sqrt(f) amplitude. Conjugate bins make the time-domain samples real.
function noise(pink, seed) {
  const re = new Float64Array(frames), im = new Float64Array(frames);
  for (let k = Math.ceil(20 * frames / rate); k <= Math.floor(20000 * frames / rate); k++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const phase = 2 * Math.PI * (seed >>> 0) / 2 ** 32;
    const amplitude = pink ? 1 / Math.sqrt(k) : 1;
    re[frames - k] = re[k] = amplitude * Math.cos(phase);
    im[k] = amplitude * Math.sin(phase);
    im[frames - k] = -im[k];
  }
  inverse(re, im);
  const gain = rms / Math.sqrt(re.reduce((sum, x) => sum + x * x, 0) / frames);
  return re.map((x) => x * gain);
}

// Radix two keeps the host fixture dependency-free. Normalizing to RMS above absorbs the 1/N factor.
function inverse(re, im) {
  for (let k = 1, reversed = 0; k < frames; k++) {
    let bit = frames >> 1;
    while (reversed & bit) {
      reversed ^= bit;
      bit >>= 1;
    }
    reversed ^= bit;
    if (k < reversed) {
      [re[k], re[reversed]] = [re[reversed], re[k]];
      [im[k], im[reversed]] = [im[reversed], im[k]];
    }
  }
  for (let width = 2; width <= frames; width *= 2) {
    const half = width / 2;
    for (let k = 0; k < half; k++) {
      const angle = 2 * Math.PI * k / width;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      for (let i = k; i < frames; i += width) {
        const j = i + half;
        const x = re[j] * cos - im[j] * sin;
        const y = re[j] * sin + im[j] * cos;
        re[j] = re[i] - x;
        im[j] = im[i] - y;
        re[i] += x;
        im[i] += y;
      }
    }
  }
}

function noisePcm() {
  const pink = noise(true, 0x32df1725), white = noise(false, 0x6f048ab3);
  const pcm = Buffer.alloc(4 * frames);
  for (let i = 0; i < frames; i++) {
    pcm.writeInt16LE(Math.round(scale * pink[i]), i * 4);
    pcm.writeInt16LE(Math.round(scale * white[i]), i * 4 + 2);
  }
  return pcm;
}

const pcm = noisePcm();
const samples = (side) => Float64Array.from({ length: frames }, (_, i) => pcm.readInt16LE(4 * i + side * 2) / scale);

// Project the finished 16-bit loop onto individual bins independently of the inverse transform.
function power(x, bin) {
  const angle = 2 * Math.PI * bin / frames;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  let r = 1, j = 0, a = 0, b = 0;
  for (const v of x) {
    a += r * v;
    b += j * v;
    const next = cos * r - sin * j;
    j = sin * r + cos * j;
    r = next;
  }
  return (a * a + b * b) / (frames * frames);
}

for (const [side, name] of ["pink", "white"].entries()) {
  const x = samples(side);
  test(name + ": mono source RMS, headroom, DC and wraparound", () => {
    let sum = 0, squares = 0, peak = 0, delta = 0;
    for (const [i, v] of x.entries()) {
      sum += v;
      squares += v * v;
      peak = Math.max(peak, Math.abs(v));
      if (i) delta = Math.max(delta, Math.abs(v - x[i - 1]));
    }
    assert.ok(Math.abs(sum / frames) < 1e-6);
    assert.ok(Math.abs(Math.sqrt(squares / frames) - rms) < 1e-6);
    assert.ok(peak < 10 ** (-3 / 20), "at least 3 dB of peak headroom");
    assert.ok(Math.abs(x[0] - x.at(-1)) < delta, "wrap step below largest internal step");
  });

  test(name + ": power per octave and band edges after quantization", () => {
    const low = Math.ceil(20 * frames / rate), high = Math.floor(20000 * frames / rate);
    assert.ok(power(x, low - 1) < 1e-12 && power(x, high + 1) < 1e-12);
    assert.ok(power(x, low) > 1e-9 && power(x, high) > 1e-9);
    let previous = 0;
    for (let first = low; first * 2 <= high; first *= 2) {
      // Sample equal widths in each octave. Its bandwidth doubles at every step.
      let sum = 0;
      for (let i = 0; i < 8; i++) sum += power(x, first + Math.floor((i + 0.5) * first / 8));
      const octave = sum * first / 8;
      const expected = name === "pink" ? 0 : 10 * Math.log10(2);
      if (previous) assert.ok(Math.abs(10 * Math.log10(octave / previous) - expected) < 0.08, name + " bin " + first);
      previous = octave;
    }
  });
}
