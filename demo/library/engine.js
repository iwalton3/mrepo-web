self.GM = (() => {
// ---- kernels.js
const { KERNELS } = (() => {
// Made by tools/kernels.sh from kernels.c, do not edit.
const KERNELS = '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///fQWQbIAQgBGIbIQAgCP0hACIERAAAAAAAAODBZiEKAkACQCAEmUQAAAAAAADgQWNFDQAgBKohCwwBC0GAgICAeCELCyAB/QwAAAAAAADwPwAAAAAAAPA/IgxBAEH/////ByALQYCAgIB4IAobIAREAADA////30FkGyAEIARiG/0RIAD9HAJBNP3LASAMIAwgCSAI/QzvOfr+Qi7mv+85+v5CLua//fIB/fABIgj9DORE9WdF5lo+5ET1Z0XmWj798gH9DFyfeLdPfpI+XJ94t09+kj798AEgCP3yAf0MNMdWpeMdxz40x1al4x3HPv3wASAI/fIB/QwaoAEaoAH6PhqgARqgAfo+/fABIAj98gH9DBqgARqgASo/GqABGqABKj/98AEgCP3yAf0MF2zBFmzBVj8XbMEWbMFWP/3wASAI/fIB/QwRERERERGBPxEREREREYE//fABIAj98gH9DFVVVVVVVaU/VVVVVVVVpT/98AEgCP3yAf0MVVVVVVVVxT9VVVVVVVXFP/3wASAI/fIB/QwAAAAAAADgPwAAAAAAAOA//fABIAj98gH98AEgCP3yAf3wAf3OAf3xASII/SEAtv0TIAj9IQG2/SAB/VsAAAAgAUEIaiEBIAVBAmoiBSACSA0ACwsLsgwJAXwBfwJ8An8CfAJ/AnsDfw17AkAgAkEBSA0ARAAAAAAAAAAAIQZBASEHA0AgB7ggA6IiCCAInaEhCQJAAkAgCJlEAAAAAAAA4EFjRQ0AIAiqIQoMAQtBgICAgHghCgsgBSAKQQR0IgpBCHIiC2orAwAgCaIgBSAKaisDAKBEg8jJbTBfxD+iIQwgBiADoiIIIAidoSENAkACQCAImUQAAAAAAADgQWNFDQAgCKohDgwBC0GAgICAeCEOCyAFIA5BBHQiDkEIciIPaisDACANoiAFIA5qKwMAoESDyMltMF/EP6L9FCAM/SIBIhD9DAAAAAAAABBAAAAAAAAAEED98gH9lAEiEf0hASIIRAAAAAAAAODBZiESAkACQCAImUQAAAAAAADgQWNFDQAgCKohEwwBC0GAgICAeCETC0EAQf////8HIBNBgICAgHggEhsgCEQAAMD////fQWQbIAggCGIbIRIgEf0hACIIRAAAAAAAAODBZiETAkACQCAImUQAAAAAAADgQWNFDQAgCKohFAwBC0GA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';

return { KERNELS };
})();
// ---- fast.js
const { fast } = (() => {
// The innermost loops as WebAssembly (kernels.c), 2 to 5 times faster than in JavaScript. Where it is missing `fast.on` stays false and the callers run their own loops, which sound the same.
// Its memory never grows, because growing it would cut off every array that looks into it. Working space is a stack: const at = fast.enter(); ... fast.leave(at).

const SIZE = 64 << 20, BIG = 1 << 16;
const fast = (() => {
  const off = { on: false, enter: () => 0, leave() {}, fits: () => false }; try {
    const bytes = Uint8Array.from(atob(KERNELS), c => c.charCodeAt(0)), memory = new WebAssembly.Memory({ initial: SIZE >> 16, maximum: SIZE >> 16 }), run = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env: { memory } }).exports, M = memory.buffer; let top = run.__heap_base.value + 15 & ~15, end = SIZE;
    const f32 = n => { const a = new Float32Array(M, top, n); top += n * 4 + 31 & ~15; return a; }, f64 = n => { const a = new Float64Array(M, top, n); top += n * 8 + 31 & ~15; return a; };
    // turns for the Fourier transform, the same for every size
    const cs = f64(BIG), sn = f64(BIG); for (let h = 1; h < BIG; h <<= 1) for (let k = 0; k < h; k++) { cs[h + k] = Math.cos(Math.PI * k / h); sn[h + k] = Math.sin(Math.PI * k / h); }
    return { on: true, sizes: BIG, memory: M, run, f32, f64, cs, sn, enter: () => top, leave: at => { top = at; }, /** Whether so many bytes are left. */ fits: bytes => fast.on && top + bytes + 4096 < end,
      /** Space that is never given back, from the far end. */ keep32: n => { end = end - n * 4 & ~15; return new Float32Array(M, end, n); } };
  } catch { return off; }
})();

return { fast };
})();
// ---- dsp.js
const { SR, TAU, hz, clamp, lerp, dB, buf, rng, gauss, ring, together, biquad, noise, mix, wavetable, FFT, filterPair, body, resound, loudness } = (() => {
// Shared building blocks. Everything works on plain Float32Arrays, so it runs in a browser, a worker or Node.

const SR = 44100, TAU = Math.PI * 2;
const hz = key => 440 * 2 ** ((key - 69) / 12);
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
const dB = x => 10 ** (x / 20);
const buf = s => new Float32Array(Math.ceil(s * SR));

/** Seeded random numbers in 0..1, so every render of a note is identical. */
function rng(seed) {
  let t = Math.imul(seed + 1, 2654435761) >>> 0 || 1;
  return () => { t ^= t << 13; t >>>= 0; t ^= t >>> 17; t ^= t << 5; t >>>= 0; return t / 4294967296; };
}
const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(TAU * r());

/** Sounds that are being put together in fast memory: out -> its place there. */
const held = new Map();
/** Runs fn, in which ring() may add to these buffers and nothing else may touch them. Going to and fro for every partial would cost more than the partial. */
function together(outs, fn) {
  if (!fast.fits(outs.length * (outs[0].length * 4 + 32))) return fn(); const at = fast.enter(); for (const o of outs) held.set(o, fast.f32(o.length).fill(0));
  try { fn(); } finally { for (const o of outs) { const x = held.get(o); held.delete(o); for (let i = 0; i < o.length; i++) o[i] += x[i]; } fast.leave(at); }
}
/** Add one decaying sine. t60 = seconds to fall 60 dB; rise = seconds of soft start. Stops once inaudible. */
function ring(out, f, amp, t60, { phase = 0, at = 0, rise = 0 } = {}) {
  if (f <= 0 || f > SR * .45 || Math.abs(amp) < 1e-6) return;
  const w = TAU * f / SR, g = 10 ** (-3 / (t60 * SR)), c = Math.cos(w) * g, s = Math.sin(w) * g, i0 = Math.round(at * SR);
  const n = Math.min(out.length, i0 + Math.ceil(t60 * SR * Math.max(.05, Math.log10(Math.abs(amp) / 3e-6) / 3)));
  let x = Math.cos(phase) * amp, y = Math.sin(phase) * amp, k = rise ? 0 : 1; const dk = rise ? 1 - Math.exp(-1 / (rise * SR)) : 0, there = held.size && held.get(out);
  if (there) { fast.run.ring(there.byteOffset, i0, n, x, y, c, s, k, dk); return; }
  for (let i = i0; i < n; i++) { out[i] += y * k; const nx = x * c - y * s; y = x * s + y * c; x = nx; k += (1 - k) * dk; }
}

function filterOf(type, f, q = .707, gain = 0) {
  const w = TAU * Math.min(f, SR * .48) / SR, cs = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (gain / 40);
  let b0, b1, b2, a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  if (type === 'lp') { b1 = 1 - cs; b0 = b2 = b1 / 2; }
  else if (type === 'hp') { b1 = -1 - cs; b0 = b2 = -b1 / 2; }
  else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; }
  else { b0 = 1 + al * A; b1 = a1; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
/** RBJ biquad, in place. type: lp hp bp peak */
function biquad(x, type, f, q, gain) {
  const [b0, b1, b2, a1, a2] = filterOf(type, f, q, gain); let p = 0, r = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + p; p = b1 * v - a1 * y + r; r = b2 * v - a2 * y; x[i] = y; }
  return x;
}

/** The same filter over two arrays in fast memory. */
const filterPair = (a, b, ...how) => fast.run.filter(a.byteOffset, b.byteOffset, a.length, ...filterOf(...how));

/** White noise burst with an exponential decay. */
function noise(r, secs, t60, { at = 0, rise = 0 } = {}) {
  const o = buf(secs), g = 10 ** (-3 / (t60 * SR)), i0 = Math.round(at * SR); let a = 1;
  for (let i = i0; i < o.length; i++) { o[i] = (r() * 2 - 1) * a * (rise ? Math.min(1, (i - i0) / (rise * SR)) : 1); a *= g; }
  return o;
}
function mix(out, x, g = 1) { const n = Math.min(out.length, x.length); for (let i = 0; i < n; i++) out[i] += x[i] * g; return out; }

/** One cycle built from harmonic amplitudes; the extra sample saves a wrap when interpolating. */
function wavetable(amps, r, size = 2048) {
  const t = new Float32Array(size + 1);
  for (let h = 1; h < amps.length; h++) {
    if (!amps[h]) continue; const p = r() * TAU, w = TAU * h / size;
    const c = 2 * Math.cos(w); let y1 = Math.sin(p - w), y2 = Math.sin(p - 2 * w);
    for (let i = 0; i < size; i++) { const y = c * y1 - y2; t[i] += amps[h] * y; y2 = y1; y1 = y; }
  }
  t[size] = t[0]; return t;
}

/** Peak of a rough loudness curve: RMS of the loudest quarter second after a gentle bass cut. */
function loudness(l, r) {
  const n = Math.round(.25 * SR), N = l.length; if (fast.fits(N * 8 + 64)) { const at = fast.enter(), a = fast.f32(N), b = fast.f32(N); a.set(l); b.set(r); filterPair(a, b, 'hp', 150, .6); filterPair(a, b, 'peak', 3000, .7, 4); const e = fast.run.loudest(a.byteOffset, b.byteOffset, N, n); fast.leave(at); return Math.sqrt(e / n / 2); }
  let best = 0; const a = biquad(biquad(l.slice(), 'hp', 150, .6), 'peak', 3000, .7, 4), b = biquad(biquad(r.slice(), 'hp', 150, .6), 'peak', 3000, .7, 4);
  for (let s = 0; s === 0 || s + n <= l.length; s += n >> 1) { let e = 0; for (let i = s; i < Math.min(s + n, l.length); i++) e += a[i] * a[i] + b[i] * b[i]; best = Math.max(best, e / n / 2); }
  return Math.sqrt(best);
}

/** In-place complex FFT, size a power of two. inverse() is unscaled. */
class FFT {
  constructor(n) { this.n = n; this.c = new Float64Array(n / 2); this.s = new Float64Array(n / 2); for (let i = 0; i < n / 2; i++) { this.c[i] = Math.cos(TAU * i / n); this.s[i] = Math.sin(TAU * i / n); } this.rev = new Uint16Array(n); for (let i = 1; i < n; i++) this.rev[i] = this.rev[i >> 1] >> 1 | (i & 1 ? n >> 1 : 0); }
  forward(re, im, sign = -1) {
    if (this.n > 4 && this.n <= fast.sizes && fast.fits(this.n * 16)) { const { n } = this; if (re.buffer === fast.memory) { fast.run.fft(re.byteOffset, im.byteOffset, n, sign, fast.cs.byteOffset, fast.sn.byteOffset); return; } const at = fast.enter(), a = fast.f64(n), b = fast.f64(n); a.set(re); b.set(im); fast.run.fft(a.byteOffset, b.byteOffset, n, sign, fast.cs.byteOffset, fast.sn.byteOffset); re.set(a); im.set(b); fast.leave(at); return; }
    const { n, c, s, rev } = this; for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let h = 1, st = n >> 1; h < n; h <<= 1, st >>= 1) for (let k = 0; k < h; k++) { const wr = c[k * st], wi = sign * s[k * st]; for (let i = k; i < n; i += h << 1) { const j = i + h, a = re[j] * wr - im[j] * wi, b = re[j] * wi + im[j] * wr; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; } }
  }
  inverse(re, im) { this.forward(re, im, 1); }
}

// What a body does to a moving pitch. Wood, a chest or a small room has hundreds of narrow resonances that ring on for a moment, so a note with vibrato sweeps every
// harmonic across several of them and each one flickers, up to 70 times a second. It also scatters the treble in time. Without that a harmonic is a clean wire of sound:
// a violin sounds like metal, and a voice buzzes because all its treble snaps together once per cycle.
const M = 8192;
/** A body's response, the direct sound included. bands: [Hz where the band ends, seconds to fall 60 dB, strength against the direct sound], from `lo` Hz up. */
function body(seed, bands, lo = 150, ears = 2) {
  const fft = new FFT(2 * M), r = rng(seed); return { fft, ears: Array.from({ length: ears }, () => {
    const re = new Float64Array(2 * M), im = new Float64Array(2 * M); let from = lo; re[0] = 1;
    for (const [to, t60, mix] of bands) { const x = Float32Array.from({ length: M }, () => gauss(r)); for (const q of [.54, 1.3]) { biquad(x, 'hp', from, q); if (to < 16000) biquad(x, 'lp', to, q); } let e = 0; for (let i = 0; i < M; i++) { x[i] *= Math.exp(-6.9 * i / SR / t60) * Math.min(1, i / 20) * Math.min(1, (M - i) / 400); e += x[i] * x[i]; } const g = mix * Math.sqrt((Math.min(to, SR / 2) - from) / (SR / 2) / e); for (let i = 0; i < M; i++) re[i] += x[i] * g; from = to; }
    fft.forward(re, im); return [re, im]; }) };
}
/** Play sounds through a body, in place: one channel per ear. Two blocks at a time, one in the real part and one in the imaginary part. */
function resound(o, chans) {
  if (fast.fits(chans[0].length * 8 + M * 64)) { const at = fast.enter(), n = chans[0].length, x = fast.f32(n), y = fast.f32(n), [hr, hi, re, im] = [0, 1, 2, 3].map(() => fast.f64(2 * M)); chans.forEach((c, e) => { x.set(c); y.fill(0); hr.set(o.ears[e][0]); hi.set(o.ears[e][1]); fast.run.through(x.byteOffset, y.byteOffset, n, M, hr.byteOffset, hi.byteOffset, re.byteOffset, im.byteOffset, fast.cs.byteOffset, fast.sn.byteOffset); c.set(y); }); fast.leave(at); return; }
  chans.forEach((x, c) => { const [hr, hi] = o.ears[c], out = new Float32Array(x.length), re = new Float64Array(2 * M), im = new Float64Array(2 * M);
    for (let a = 0; a < x.length; a += 2 * M) { re.fill(0); im.fill(0); for (let i = 0; i < M; i++) { re[i] = x[a + i] || 0; im[i] = x[a + M + i] || 0; } o.fft.forward(re, im); for (let k = 0; k < 2 * M; k++) { const u = re[k], v = im[k]; re[k] = (u * hr[k] - v * hi[k]) / 2 / M; im[k] = (u * hi[k] + v * hr[k]) / 2 / M; } o.fft.inverse(re, im); for (let i = 0; i < 2 * M; i++) { if (a + i < x.length) out[a + i] += re[i]; if (a + M + i < x.length) out[a + M + i] += im[i]; } }
    x.set(out); });
}

return { SR, TAU, hz, clamp, lerp, dB, buf, rng, gauss, ring, together, biquad, noise, mix, wavetable, FFT, filterPair, body, resound, loudness };
})();
// ---- instruments.js
const { ensemble, harmonics, bump, piano, epiano, marimba, organ, guitar, strings, choir, synbass, square, supersaw } = (() => {
// Each instrument: (key, vel) -> { l, r, loop?: [start, end], release }.
// `vel` changes the TIMBRE only. The caller applies loudness, as a SoundFont player does.



const seedOf = (id, key) => id * 1000 + key;

// ---------------------------------------------------------------- struck and plucked: additive, modal, waveguide

function piano(key, vel) {
  const r = rng(seedOf(1, key)), f0 = hz(key) * 2 ** ((key - 60) * .2 / 1200), v = vel / 127;
  const B = 3.1e-4 * 2 ** ((key - 60) * .14) + 7e-5 * 2 ** (-(key - 33) / 9);      // stiffness: partials run sharp
  const T1 = clamp(2.6 * 2 ** (-(key - 60) / 18), .35, 8), T2 = T1 * 5;             // fast decay, then the slow "aftersound"
  const secs = clamp(T2 * .7, 1.2, 9), l = buf(secs), R = buf(secs);
  const slope = lerp(21, 6.2, v ** .8), strings = key < 32 ? 1 : key < 44 ? 2 : 3, tail = dB(-13 - clamp((60 - key) * .1, -4, 4));
  const rise = clamp(.0035 * 2 ** (-(key - 48) / 24), .0008, .006);
  together([l, R], () => { for (let n = 1; n < 90; n++) {
    const f = f0 * n * Math.sqrt((1 + B * n * n) / (1 + B)); if (f > 14000) break;
    const comb = .13 + .87 * Math.abs(Math.sin(Math.PI * n / 8.3));                  // hammer strikes ~1/8 along the string
    const board = 1 / Math.sqrt(1 + (120 / f) ** 4);                                // the soundboard barely moves at very low f
    const roll = f < 3000 ? -slope * f / 1000 : -slope * (3 + 1.9 * Math.log(f / 3000));
    const a = comb * board * dB(roll + gauss(r) * 2.4) / n ** clamp(.25 + (key - 48) * .035, .25, 1); if (a < 2e-5) continue;
    const t = T1 * (.75 + .7 * r()) / (1 + f / 5200), pan = .5 + clamp((key - 64) * .004, -.14, .14) + (r() - .5) * .22, ph = r() * TAU;
    for (let s = 0; s < strings; s++) {
      const det = 2 ** ((s ? (s === 1 ? 1 : -1) * (.35 + .5 * r()) : 0) / 1200), main = s === 0;
      const g = a * (main ? 1 : tail * (.7 + .6 * r())), d = main ? t : t * T2 / T1, p = ph + (main ? 0 : (r() - .5) * 1.2);
      ring(l, f * det, g * Math.sqrt(1 - pan), d, { phase: p, rise }); ring(R, f * det, g * Math.sqrt(pan), d, { phase: p + (r() - .5) * .7, rise });
    }
  } });
  // the knock: hammer, key bed and soundboard, much more obvious in the treble
  const k = noise(r, .25, .11, { rise: .001 }); biquad(k, 'lp', 700 + 1500 * v, .6); biquad(k, 'hp', 90, .7); biquad(k, 'peak', 135, 1.4, 9);
  const kg = .13 * (.5 + v) * clamp(2 ** ((key - 60) / 18), .5, 3); mix(l, k, kg); mix(R, k, kg * .92);
  return { l, r: R, release: key > 88 ? 1.2 : .22 };
}

function epiano(key, vel) {
  // A tine swinging in front of a magnetic pickup. The tone is nearly a pure sine; the uneven magnetic field
  // is what adds harmonics, so harder playing barks and every note mellows as it fades.
  const r = rng(seedOf(2, key)), f = hz(key), v = vel / 127, T = clamp(12 * 2 ** (-(key - 60) / 15), 1.4, 15);
  const secs = clamp(T * .55, 1.5, 7), n = Math.ceil(secs * SR), x = new Float32Array(n), l = new Float32Array(n);
  const swing = (.42 + .6 * v ** 1.4) * clamp(2 ** (-(key - 60) / (key > 60 ? 11 : 15)), .1, 3.2), off = .4 + .1 * (r() - .5);
  ring(x, f, swing, T, { rise: .0012 });
  ring(x, f * 6.27, .035 * (.3 + v) * clamp(2 ** (-(key - 60) / 9), .02, 1.6), .55); ring(x, f * 17.55, .012 * v * clamp(2 ** (-(key - 60) / 9), .02, 1.6), .16);
  let last = 1 / (1 + off * off);
  for (let i = 0; i < n; i++) { const d = x[i] + off, y = 1 / (1 + d * d); l[i] = (y - last) * SR / (TAU * f); last = y; }
  const th = noise(r, .08, .035); biquad(th, 'lp', 900, .7); biquad(th, 'hp', 120, .7); mix(l, th, .05 * (.4 + v));
  biquad(l, 'lp', 5200, .6); biquad(l, 'peak', 220, .7, 2);
  return { l, r: l.slice(), release: .18 };
}

function marimba(key, vel, take = 0) {
  const r = rng(seedOf(3, key) + take * 977), stray = a => take ? (r() - .5) * 2 * a : 0, f = hz(key), v = vel / 127, T = clamp(1.6 * 2 ** (-(key - 60) / 14), .25, 4.5);
  const secs = clamp(T * 1.1, .5, 4), l = buf(secs), low = 2 ** (-(key - 60) / 12);
  const build = clamp(.006 * low, .001, .02);                                        // the tube under the bar takes a moment to speak
  ring(l, f, 1, T, { rise: build });
  ring(l, f * 3.98, dB(lerp(-24, -11, v) + stray(3)) * clamp(low, .35, 1.6), T * .4, { phase: .6 });
  ring(l, f * 9.9, dB(lerp(-29, -13, v) + stray(3.5)) * clamp(low ** 1.2, .2, 2.2), T * .17, { phase: 1.1 });
  ring(l, f * 17.6, dB(-36 + 8 * v) * clamp(low, .1, 2), T * .05);
  const c = noise(r, .06, .022); biquad(c, 'bp', clamp(420 + key * 9, 500, 1500), .8); mix(l, c, .16 * (.4 + v));
  return { l, r: l.slice(), release: .5 };
}

function guitar(key, vel, take = 0) {
  // Digital waveguide: a pluck shape circulating in a delay line, losing a little treble on every trip.
  const r = rng(seedOf(4, key) + take * 977), flesh = take ? .85 + .3 * r() : 1, f0 = hz(key), v = vel / 127, secs = clamp(6.5 * 2 ** (-(key - 40) / 26), 1.6, 6.5), n = Math.ceil(secs * SR), out = new Float32Array(n);
  const beta = .23 + .03 * r() + (take ? (r() - .5) * .05 : 0), fHi = 2600, tLo = clamp(5.6 * 2 ** (-(key - 40) / 38), 1, 6), tHi = .75 * clamp(2 ** (-(key - 60) / 40), .6, 1.4);
  for (let pol = 0; pol < 2; pol++) {                                                 // the string swings in two planes that decay differently
    const f = f0 * 2 ** ((pol ? .8 : 0) / 1200), T = tLo * (pol ? 1.7 : .75);
    const want = 10 ** (-3 / (f * tHi)) / 10 ** (-3 / (f * T)), mag = (a, w) => (1 - a) / Math.sqrt(1 + a * a - 2 * a * Math.cos(w));
    const w0 = TAU * f / SR, w1 = TAU * Math.max(fHi, f * 3) / SR; let lo = 0, hi = .98;
    for (let i = 0; i < 40; i++) { const a = (lo + hi) / 2; mag(a, w1) / mag(a, w0) > want ? lo = a : hi = a; }
    const a = lo, g = 10 ** (-3 / (f * T)) / mag(a, w0), delay = Math.atan2(a * Math.sin(w0), 1 - a * Math.cos(w0)) / w0;
    const len = SR / f - delay, N = Math.floor(len - .3), fr = len - N, ap = (1 - fr) / (1 + fr);
    const line = new Float32Array(N), W = Math.max(2, Math.round(beta * N));
    for (let i = 0; i < N; i++) line[i] = (i < W ? 1 - W / N : -W / N) + (r() - .5) * .12;
    // finger flesh rounds the corners; run the smoother twice round so the period stays seamless
    const sm = 1 - Math.exp(-TAU * flesh * lerp(800, 2800, v) * clamp(f0 / 220, .5, 4.5) / SR); for (let k = 0; k < 2; k++) { let s = 0; for (let i = 0; i < 2 * N; i++) { s += (line[i % N] - s) * sm; if (i >= N) line[i - N] = s; } }
    let p = 0, z = 0, xi = 0, yo = 0; const G = pol ? .38 : 1;
    for (let i = 0; i < n; i++) { const o = line[p]; out[i] += o * G; z = (1 - a) * o * g + a * z; const y = ap * z + xi - ap * yo; xi = z; yo = y; line[p] = y; if (++p === N) p = 0; }
  }
  const dry = out.slice(); for (let i = 0; i < n; i++) out[i] *= .35;                  // body: air, top plate and back resonances
  for (const [f, q, g] of [[104, 9, .75], [196, 11, 1], [262, 12, .5], [398, 10, .55], [560, 9, .32], [780, 7, .25], [1150, 4, .2]]) mix(out, biquad(dry.slice(), 'bp', f, q), g);
  const t = noise(r, .3, .16); biquad(t, 'bp', 125, 1.3); mix(out, t, .55 * (.3 + v)); const nail = noise(r, .05, .02); biquad(nail, 'bp', 3400, .5); mix(out, nail, .16 * v * clamp(2 ** ((key - 60) / 12), .5, 3));
  biquad(out, 'hp', 70, .7); const R = out.slice(); biquad(R, 'peak', 700, .8, 1.2); biquad(out, 'peak', 1500, .8, .8);
  return { l: out, r: R, release: .16 };
}

// ---------------------------------------------------------------- sustained: exactly periodic, so the loop has no seam

function organ(key, vel) {
  const r = rng(seedOf(5, key)), f = hz(key), cycles = 2 * Math.round(f * 2.7 / 2), L = Math.round(cycles / f * SR), A = Math.round(.75 * SR), n = A + L;
  // drawbar -> [harmonic, level 0..8]. Upper drawbars fold back an octave when they would run off the top, as on the real thing.
  const bars = [[.5, 7], [1.5, 6], [1, 8], [2, 5], [3, 3], [4, 3], [6, 1], [8, 2]], horn = new Float32Array(L + 1), drum = new Float32Array(L + 1);
  const each = (h, amp, to) => { const c = Math.round(cycles * h), p = r() * TAU, w = TAU * c / L; for (let i = 0; i < L; i++) to[i] += amp * Math.sin(w * i + p); };
  for (let [h, lev] of bars) { while (h * f > 5900) h /= 2; const a = dB((lev - 8) * 3); each(h, a, h * f > 700 ? horn : drum); each(h * 2, a * .012, horn); each(h * 3, a * .008, horn); }
  horn[L] = horn[0]; drum[L] = drum[0];
  const l = new Float32Array(n), R = new Float32Array(n), at = (b, x) => { x = ((x % L) + L) % L; const i = x | 0; return b[i] + (b[i + 1] - b[i]) * (x - i); };
  for (let i = 0; i < n; i++) for (const [o, mic] of [[l, 0], [R, 1.75]]) {             // rotating speaker, slow: 2 horn turns per loop, 1 drum turn
    const h = TAU * 2 * i / L + mic, d = -TAU * i / L + mic;
    o[i] = at(horn, i + 15 * Math.sin(h)) * (1 + .26 * Math.cos(h)) + at(drum, i + 7 * Math.sin(d)) * (1 + .12 * Math.cos(d));
  }
  const pc = new Float32Array(A); ring(pc, f * 2, .55 * vel / 127, .42, { rise: .001 });
  const click = noise(r, .02, .007); biquad(click, 'bp', 2200, .6); mix(pc, click, .5);
  const q = Math.round(.004 * SR); for (let i = 0; i < q; i++) { l[i] *= i / q; R[i] *= i / q; }
  mix(l, pc, 1); mix(R, pc, .9);
  for (const b of [l, R]) for (let i = 0; i < n; i++) b[i] = Math.tanh(b[i] * .33) * 3;   // a warm valve preamp
  for (const b of [l, R]) { let m = 0; for (let i = A; i < n; i++) m += b[i] / L; for (let i = 0; i < n; i++) b[i] -= m * Math.min(1, i / q); }   // which leaves a DC offset
  return { l, r: R, loop: [A, n], release: .05 };
}

/** A section of players or singers. Every wobble completes whole cycles in L samples, which is what makes the loop seamless. */
function ensemble(key, { seed, voices, spread, vibHz, vib, drift, amps, soft, attack, width, secs = 4, breath }) {
  const r = rng(seed), f = hz(key), L = Math.round(secs * SR), A = Math.round(Math.max(.9, attack * 3.2) * SR), n = A + L, l = new Float32Array(n), R = new Float32Array(n);
  const room = fast.fits(n * 8 + A * 4 + 20000) && fast.enter(), F = room && { l: fast.f32(n).fill(0), r: fast.f32(n).fill(0), full: fast.f32(2049), dull: fast.f32(2049), rot: fast.f64(40), env: fast.f32(A + 2) };
  for (let k = 0; k < voices; k++) {
    const cyc = Math.round(f * 2 ** (gauss(r) * spread / 1200) * secs), full = wavetable(amps(r, k), r), dull = wavetable(soft(r, k), r), M = 2048;
    const wob = []; const add = (rate, cents) => { const m = Math.max(1, Math.round(rate * secs)); wob.push([TAU * m / L, f * secs * (2 ** (cents / 1200) - 1) / (TAU * m), r() * TAU]); };
    const vr = lerp(vibHz[0], vibHz[1], r()), vd = vib * (.6 + .8 * r()); add(vr, vd * .75); add(vr + .5, vd * .35); add(vr - .5, vd * .35); add(.5, drift); add(1.25, drift * .7); add(2.5, drift * .4);
    const am = [TAU * Math.round(lerp(1, 4, r())) / L, TAU * Math.round(lerp(5, 11, r())) / L, r() * TAU, r() * TAU];
    const pan = clamp(.5 + ((k + .5) / voices - .5) * width, .04, .96), gl = Math.sqrt(1 - pan), gr = Math.sqrt(pan), t0 = r() * .05, at = attack * (.7 + .6 * r()), p0 = r();
    // eight slow sines, as pointers that turn a little with every sample: computing the sines themselves took most of the time of a whole song
    const N = 8, all = [...wob, [am[0], .13, am[2]], [am[1], .09, am[3]]], first = Math.floor(t0 * SR) + 1, si = new Float64Array(N), co = new Float64Array(N), sw = new Float64Array(N), cw = new Float64Array(N), deep = new Float64Array(N); all.forEach(([w, a, q], j) => { si[j] = Math.sin(w * first + q); co[j] = Math.cos(w * first + q); sw[j] = Math.sin(w); cw[j] = Math.cos(w); deep[j] = a; });
    if (F) { F.full.set(full); F.dull.set(dull); for (let j = 0; j < 8; j++) { F.rot[j] = si[j]; F.rot[8 + j] = co[j]; F.rot[16 + j] = sw[j]; F.rot[24 + j] = cw[j]; F.rot[32 + j] = deep[j]; } fast.run.speak(F.env.byteOffset, first, A, 1 / SR / at, -t0 / at);
      fast.run.pad(F.l.byteOffset, F.r.byteOffset, F.full.byteOffset, F.dull.byteOffset, F.rot.byteOffset, F.env.byteOffset, first, A, n, p0, cyc / L, gl, gr); continue; }
    for (let i = first; i < n; i++) {
      let e = 1; if (i < A) { const t = (i / SR - t0) / at; e = 1 - Math.exp(-4 * t * Math.sqrt(t)); } const b = e * e;
      let p = p0 + cyc * i / L; for (let j = 0; j < 6; j++) { const x = si[j], y = co[j]; p += deep[j] * x; si[j] = x * cw[j] + y * sw[j]; co[j] = y * cw[j] - x * sw[j]; } const x6 = si[6], x7 = si[7], m = 1 + deep[6] * x6 + deep[7] * x7; si[6] = x6 * cw[6] + co[6] * sw[6]; co[6] = co[6] * cw[6] - x6 * sw[6]; si[7] = x7 * cw[7] + co[7] * sw[7]; co[7] = co[7] * cw[7] - x7 * sw[7];
      p = (p - Math.floor(p)) * M; const q = p | 0, u = p - q; let s = full[q] + (full[q + 1] - full[q]) * u; if (b < 1) s = s * b + (dull[q] + (dull[q + 1] - dull[q]) * u) * (1 - b);
      const y = s * e * m; l[i] += y * gl; R[i] += y * gr;
    }
  }
  if (F) { l.set(F.l); R.set(F.r); fast.leave(room); }
  if (breath) for (const o of [l, R]) {                                                // looped noise: filter two copies and keep the second, so its ends meet
    const z = new Float32Array(2 * L); for (let i = 0; i < L; i++) z[i] = z[i + L] = r() * 2 - 1;
    for (const [t, fr, q] of breath.filters) biquad(z, t, fr, q);
    for (let i = 0; i < n; i++) o[i] += z[L + i % L] * breath.level * (i < A ? 1 - Math.exp(-5 * i / SR / attack) : 1);
  }
  return { l, r: R, loop: [A, n] };
}
const harmonics = (f, fn, top = 13000) => { const a = [0]; for (let h = 1; h * f < top && h < 220; h++) a[h] = fn(h, h * f); return a; };
const bump = (f, c, w) => Math.exp(-(((f - c) / w) ** 2));

function strings(key, vel) {
  const f = hz(key), v = vel / 127, cut = lerp(2700, 3800, v) * clamp(2 ** ((key - 60) / 17), .33, 2.3);
  const shape = (c, j) => (h, fr) => h ** -.8 * (.55 + .5 * bump(fr, 290, 90) + .55 * bump(fr, 480, 130) + .5 * bump(fr, 1150, 420) + .75 * bump(fr, 2500, 800)) / (1 + (fr / c) ** 4) * dB(j());
  const res = ensemble(key, { seed: seedOf(6, key), voices: 11, spread: 5, vibHz: [5, 6.6], vib: 13, drift: 3, attack: lerp(.3, .16, v), width: 1.1,
    amps: r => harmonics(f, shape(cut * (.85 + .3 * r()), () => gauss(r) * 2.6)), soft: r => harmonics(f, shape(cut * .4, () => gauss(r) * 2)),
    breath: { level: .03 * clamp(2 ** ((key - 60) / 20), .4, 2), filters: [['hp', 1200, .7], ['lp', 5200, .7]] } });
  return { ...res, release: .35 };
}

// "ah" for bass, tenor, alto and soprano: [centre Hz, level dB, bandwidth Hz]
const AH = [[[560, 0, 80], [960, -7, 60], [2150, -14, 90], [2450, -15, 100], [2750, -24, 120]], [[640, 0, 80], [1020, -5, 70], [2600, -12, 110], [2900, -13, 120], [3250, -22, 140]],
  [[780, 0, 90], [1130, -3, 90], [2800, -23, 130], [3500, -26, 150], [4950, -40, 200]], [[800, 0, 90], [1150, -4, 90], [2900, -15, 300], [3900, -15, 300], [4950, -22, 400]]];
function choir(key, vel) {
  const f = hz(key), v = vel / 127, pos = clamp((key - 42) / 12, 0, 3), i = Math.min(2, Math.floor(pos)), u = pos - i;
  const F = AH[i].map((a, j) => a.map((x, m) => lerp(x, AH[i + 1][j][m], u)));
  const shape = (size, bright, j) => (h, fr) => {
    let s = 0; F.forEach(([c, lev, bw], m) => { const cc = Math.max(c * size, m ? 0 : f * .95), w = bw * 1.15; s += dB(lev + (m ? bright : 0)) / (1 + ((fr - cc) / w) ** 2) ** .8; });
    s += .3 * (pos / 3) ** 6 * bump(fr, 2150, 500);
    return s * (1 + (fr / 500) ** 2) ** -.3 / (1 + (fr / lerp(3600, 6500, pos / 3)) ** 6) ** .5 * dB(j());                                 // voice source gets weaker with frequency
  };
  const res = ensemble(key, { seed: seedOf(7, key), voices: 12, spread: 8, vibHz: [4.7, 6], vib: 16, drift: 7, attack: lerp(.26, .14, v), width: 1.2,
    amps: r => harmonics(f, shape(.93 + .14 * r(), lerp(-5, 0, v), () => gauss(r) * 1.6), 9000), soft: r => harmonics(f, shape(.8 + .1 * r(), -16, () => gauss(r)), 9000),
    breath: { level: .012, filters: [['bp', 1500, .5], ['lp', 4500, .7]] } });
  return { ...res, release: .4 };
}

// ---------------------------------------------------------------- synthesizers: no real instrument to match, so these are tuned by taste

function synbass(key, vel) {
  // A filter closing after each note, done by letting every harmonic fade at its own speed.
  const r = rng(seedOf(8, key)), f = hz(key), v = vel / 127, l = buf(2.4);
  together([l], () => { for (let h = 1; h * f < 9000 && h < 90; h++) { const fr = h * f, a = (h === 1 ? 1.25 : 1) / h ** .95 / (1 + (fr / lerp(1800, 4200, v)) ** 2) ** .5, t = clamp(3.2 / (1 + (fr / 420) ** 1.1), .09, 3); for (const d of [-3, 3]) ring(l, fr * 2 ** (d / 1200), a * .5, t, { phase: h % 2 ? 0 : Math.PI, rise: .0015 }); } });
  const c = noise(r, .012, .005); biquad(c, 'bp', 2400, .7); mix(l, c, .15 * v); return { l, r: l.slice(), release: .07 };
}
function square(key, vel) {
  const r = rng(seedOf(9, key)), f = hz(key), v = vel / 127, l = buf(1.8), R = buf(1.8);
  together([l, R], () => { for (let h = 1; h * f < 12000 && h < 80; h++) { const w = Math.abs(Math.sin(Math.PI * h * .42)) / h; if (w < .004) continue; const fr = h * f, t = clamp(2.2 / (1 + fr / 2600), .16, 1.6), a = w / (1 + (fr / lerp(3500, 8000, v)) ** 2); ring(l, fr * 1.0012, a, t, { rise: .001 }); ring(R, fr * .9988, a, t, { rise: .001, phase: r() * .3 }); } });
  return { l, r: R, release: .09 };
}
function supersaw(key, vel) {
  const f = hz(key), v = vel / 127, cut = lerp(3200, 9000, v), saw = c => harmonics(f, (h, fr) => 1 / h / (1 + (fr / c) ** 2) ** .75, 15000);
  const res = ensemble(key, { seed: seedOf(10, key), voices: 7, spread: 9, vibHz: [4, 5], vib: .3, drift: 1.2, attack: .02, width: 1.15, secs: 3, amps: () => saw(cut), soft: () => saw(cut * .5) }); return { ...res, release: .14 };
}

return { ensemble, harmonics, bump, piano, epiano, marimba, organ, guitar, strings, choir, synbass, square, supersaw };
})();
// ---- grand.js
const { grand } = (() => {
// A grand piano worked out from its parts instead of drawn: a felt hammer hits a stiff string, two or three strings share a bridge, and all
// of it is heard through one soundboard. Brightness that follows strength, the two-stage decay, beating and the knock come out of that.
// Hammer and string sizes: Chaigne & Askenfelt 1994 (C2, C4, C7), joined by smooth curves. Checked with tools/realpiano.py.


const curve = (key, c2, c4, c7) => { const x = (key - 60) / (key < 60 ? 24 : 36); return c4 * (key < 60 ? (c2 / c4) ** -x : (c7 / c4) ** x); };
const N = 65536, TAIL = 16384;                                                        // FFT size, soundboard length in samples
let board;
/** The soundboard: one mode every 16 Hz or so, each dying in its own time. Same board for every note. Left ear in re, right ear in im. */
function soundboard() {
  if (board) return board; const r = rng(11001), l = new Float32Array(TAIL), R = new Float32Array(TAIL);
  // tone: how well the board speaks at f. Two layers with the same tone: the wood, which damps quickly, and the room behind it.
  const tone = f => (1 + .9 * Math.exp(-((Math.log2(f / 235) / .7) ** 2))) / (1 + (150 / f) ** 3) / (1 + (f / 3500) ** 1.2);
  for (const [level, time] of [[1, f => Math.min(.45, 88 / f) + .012], [.2, f => .95 / (1 + (f / 2500) ** .9)]]) for (let f = 52, gap; f < 12000; f += gap * (.6 + .8 * r())) {
    gap = 15 * (1 + Math.max(0, f - 2500) / 1800); const t = time(f), g = level * tone(f) * Math.sqrt(gap / t) * (.8 + .4 * r()) * (r() < .5 ? -1 : 1);
    const wide = clamp((f - 120) / 900, 0, 1) * .8, p = r() * TAU, s = 1 + (r() * 2 - 1) * wide, d = (r() - .5) * 2.4 * wide; ring(l, f, g * s, t, { phase: p }); ring(R, f, g * (2 - s), t, { phase: p + d });
  }
  let e = 0; for (let i = 0; i < TAIL; i++) { const w = i > TAIL * .8 ? .5 + .5 * Math.cos(Math.PI * (i / TAIL - .8) / .2) : 1; l[i] *= w; R[i] *= w; e += l[i] ** 2 + R[i] ** 2; }
  const fft = new FFT(N), re = new Float64Array(N), im = new Float64Array(N), k = Math.sqrt(2 / e); for (let i = 0; i < TAIL; i++) { re[i] = l[i] * k; im[i] = R[i] * k; } fft.forward(re, im);
  /** How strongly the board takes energy at f, 1 on average: partials that sound louder also die sooner. */
  const near = f => { const b = Math.round(f * N / SR), at = i => (re[i] ** 2 + im[i] ** 2 + re[N - i] ** 2 + im[N - i] ** 2) / 2; let s = 0; const w = Math.max(20, b >> 2); for (let i = -w; i <= w; i += 4) s += at(clamp(b + i, 1, N / 2)); return at(clamp(b, 1, N / 2)) / (s / (2 * Math.floor(w / 4) + 1)); };
  // a voiced piano is more even from note to note than a random board, so halve its peaks and dips, then trim it back to length
  const level = new Float64Array(N); for (let i = 1; i < N / 2; i++) level[i] = level[N - i] = near(i * SR / N) ** -.25; for (let i = 0; i < N; i++) { re[i] *= level[i] / N; im[i] *= level[i] / N; }
  fft.inverse(re, im); for (let i = 0; i < N; i++) { const w = i < TAIL ? Math.min(1, (TAIL - i) / (TAIL * .2)) : 0; re[i] *= w; im[i] *= w; } fft.forward(re, im);
  return board = { fft, re, im, near };
}
/** Everything the bridge does, as heard through the board. */
function through(x) {
  const { fft, re: hr, im: hi } = soundboard(), step = N - TAIL, l = new Float32Array(x.length), R = new Float32Array(x.length), re = new Float64Array(N), im = new Float64Array(N);
  for (let s = 0; s < x.length; s += step) {
    re.fill(0); im.fill(0); for (let i = 0; i < step && s + i < x.length; i++) re[i] = x[s + i]; fft.forward(re, im);
    for (let i = 0; i < N; i++) { const a = re[i], b = im[i]; re[i] = a * hr[i] - b * hi[i]; im[i] = a * hi[i] + b * hr[i]; } fft.inverse(re, im);
    for (let i = 0; i < N && s + i < x.length; i++) { l[s + i] += re[i] / N; R[s + i] += im[i] / N; }
  }
  return { l, r: R };
}

/** take: 0 is the note as designed. Others are the same string struck again, never quite the same way. */
function grand(key, vel, take = 0, held = Infinity) {
  const r = rng(11000 + key), again = rng(11500 + key * 8 + take), stray = a => take ? 1 + gauss(again) * a : 1, v = clamp(vel / 127, .05, 1), f0 = hz(key) * 2 ** (((key - 60) * .13 + ((key - 62) / 24) ** 3 * .9) / 1200);
  const B = 3.1e-4 * 2 ** ((key - 60) * .15) + 7e-5 * 2 ** (-(key - 33) / 9), strings = key < 31 ? 1 : key < 45 ? 2 : 3;
  const len = Math.min(2.1, curve(key, 1.9, .62, .09)), mass = curve(key, .035, .0039, .00047), head = curve(key, .0049, .003, .0022), felt = stray(.1) * Math.max(7, curve(key, 6.1, 14, 64)) * (1 - .6 * Math.exp(-(((key - 78) / 12) ** 2))), p = lerp(2.6, 3.2, clamp((key - 36) / 60, 0, 1)), hit = stray(.012) * (key < 60 ? .12 : lerp(.12, .0625, clamp((key - 60) / 36, 0, 1)));
  const w = [], shape = [], pull = [], f = []; for (let n = 1; n < 120; n++) { const fr = f0 * n * Math.sqrt((1 + B * n * n) / (1 + B)); if (fr > 13500) break; const u = Math.PI * n * .011 / len / 2; f.push(fr); w.push(TAU * fr); shape.push(Math.sin(Math.PI * n * hit) * (Math.sin(u) / u || 1)); pull.push(n); }
  const M = f.length, over = 4, dt = 1 / SR / over, secs = Math.min(clamp(11 * 2 ** (-(key - 48) / 26), 1.3, 11), Math.max(1.3, held + 1.2)), x = new Float32Array(Math.ceil(secs * SR));
  // 1. The hammer. Felt gets stiffer as it is squeezed, so a hard blow is shorter and brighter. Runs until it lets go of the string.
  const q = new Float64Array(M), d = new Float64Array(M), cs = w.map(o => Math.cos(o * dt)), sn = w.map(o => Math.sin(o * dt)); let z = 0, speed = 6 * v * v * stray(.05), i = 0, away = 0;
  for (; i < .016 * SR * over && away < 40; i++) {
    let y = 0; for (let n = 0; n < M; n++) y += q[n] * shape[n]; const gap = z - y, F = gap > 0 ? felt * (gap / 4e-4) ** p : 0; if (i > 20 && !F) away++; else away = 0;
    speed -= F / head * dt; z += speed * dt; let out = 0;
    for (let n = 0; n < M; n++) { d[n] += 2 / mass * F * shape[n] / w[n] * dt; const a = q[n] * cs[n] + d[n] * sn[n]; d[n] = d[n] * cs[n] - q[n] * sn[n]; q[n] = a; out += a * pull[n]; }
    if (i % over === 0) x[i / over] = out;
  }
  // 2. The strings. They share a bridge, so together they lose energy fast; as small tuning differences pull them apart, what is left rings on.
  const { near } = soundboard(), start = Math.ceil(i / over), back = (start * over - i) * dt, H = 256, off = Array.from({ length: strings }, (_, s) => ((s - (strings - 1) / 2) * .5 + gauss(r) * .2) * clamp(1 + (key - 60) / 16, 1, 1.8)), lop = off.map(() => (1 + gauss(r) * .07) * stray(.06));
  for (let n = 0; n < M; n++) {
    const amp = Math.hypot(q[n], d[n]) * pull[n]; if (amp < 1e-12) continue; let ph = Math.atan2(q[n], d[n]) + w[n] * back; const fr = f[n];
    const lose = 6.9 * (.025 + fr * 4.5e-5 * lerp(.55, 1, clamp((key - 36) / 36, 0, 1)) * (1 + clamp((key - 72) / 24, 0, 1) * .6)), take = 6.9 * .22 * (f0 / 262) ** .15 / (1 + Math.max(0, 40 - key) / 10) * (1 + fr / 1500) / (1 + fr / 6000) * clamp(near(fr), .2, 3.5) ** .6 / strings * lerp(.27, 1, clamp((key - 28) / 44, 0, 1));   // heavy strings hardly move the bridge, so they ring far longer
    const re = lop.slice(), im = lop.map(() => 0), turn = off.map(c => w[n] * (2 ** (c / 1200) - 1)), sideways = .06 + (strings < 3 ? .14 + .22 * clamp(fr / 1500, 0, 1) : 0), drift = (w[n] * (2 ** (gauss(r) * .9 / 1200) - 1) + (strings < 3 ? TAU * .4 * gauss(r) : 0)) * H / SR, sub = H / SR / 4, whole = lop.reduce((a, b) => a + b) + sideways * strings; for (let j = 0; j < strings; j++) re[j] *= strings / whole; let g0 = 1, h0 = 0, side = sideways * strings / whole, lean = 0; const c1 = Math.cos(w[n] / SR), s1 = Math.sin(w[n] / SR), top = amp; let c = Math.cos(ph), s = Math.sin(ph);
    for (let k = start; k < x.length; k += H) {
      for (let u = 0; u < 4; u++) { let sr = 0, si = 0; for (let j = 0; j < strings; j++) { sr += re[j]; si += im[j]; } for (let j = 0; j < strings; j++) { const a = re[j], b = im[j]; re[j] += (-lose * a - take * sr - turn[j] * b) * sub; im[j] += (-lose * b - take * si + turn[j] * a) * sub; } }
      side *= Math.exp(-lose * H / SR * 1.1); lean += drift; let g1 = side * Math.cos(lean), h1 = side * Math.sin(lean); for (let j = 0; j < strings; j++) { g1 += re[j] / strings; h1 += im[j] / strings; }
      const dg = (g1 - g0) / H, dh = (h1 - h0) / H, m = Math.min(H, x.length - k); let a = g0 * top, b = h0 * top; const da = dg * top, db = dh * top;
      for (let u = 0; u < m; u++) { x[k + u] += s * a + c * b; a += da; b += db; const t = c * c1 - s * s1; s = s * c1 + c * s1; c = t; } g0 = g1; h0 = h1; if (top * Math.hypot(g1, h1) < amp0(x) * 1e-6) break;
    }
  }
  return finish(x, key, v, len, r);
}
let peakOf = null, peakVal = 0; const amp0 = x => { if (peakOf !== x) { peakOf = x; peakVal = 0; for (let i = 0; i < 2000 && i < x.length; i++) peakVal = Math.max(peakVal, Math.abs(x[i])); } return peakVal; };

function finish(x, key, v, len, r) {
  const pk = amp0(x) || 1, halo = .9; for (let i = 0; i < x.length; i++) x[i] /= pk;
  // a string stretched hard also pulls lengthways: the metallic edge of loud bass notes
  if (key < 66) { const y = x.map(a => a * a); biquad(y, 'bp', clamp(1500 / len, 700, 4000), 1.6); mix(x, y, .3 * v * v * clamp((66 - key) / 24, 0, 1)); }
  // the treble bridge sits near the rim, where the board hardly moves at low frequencies; what is heard there is the key hitting its bed
  if (key > 48) biquad(x, 'hp', hz(key) * lerp(.3, .8, clamp((key - 48) / 24, 0, 1)), .6);
  const T = Math.round(.0011 * SR), knock = .1 * clamp(2 ** ((key - 84) / 14), 1, 2) * (.35 + .65 * v); for (let i = 0; i < T; i++) x[i] += knock * Math.sin(TAU * i / T);
  for (let i = 0; i < 9 * T; i++) x[i] += .09 * clamp(2 ** ((key - 60) / 18), .4, 2.4) * (.35 + .65 * v) * Math.sin(Math.PI * i / 9 / T) ** 2;
  const o = through(x);
  // other strings that share a partial with this note start to ring along: slowly, slightly out of tune, and from all over the instrument
  together([o.l, o.r], () => { for (const [up, h] of [[-12, 2], [0, 1], [7, 2], [12, 1], [12, 2], [19, 1], [24, 1], [28, 1], [31, 1], [36, 1]]) for (const b of [o.l, o.r]) {
    const f = hz(key + up) * h; if (f > 6000 || key + up < 24) continue; const g = dB(-33 - 5 * Math.log2(Math.max(1, f / hz(key))) + gauss(r) * 2.5) * halo;
    for (const c of [-.9, 1.1]) ring(b, f * 2 ** ((c + gauss(r) * .5) / 1200), g, clamp(9 * 2 ** (-(key + up - 60) / 20), 1, 14), { rise: .12 + .25 * r(), phase: r() * TAU });
  } });
  return { ...o, release: key > 88 ? 1.2 : lerp(.4, .2, clamp((key - 28) / 40, 0, 1)) };
}

return { grand };
})();
// ---- solo.js
const { VIOLIN, CELLO, BASS, through, violin, cello, flute, oboe, clarinet, trumpet, horn, viola, bass, bassoon, trombone, line } = (() => {
// Solo instruments of the orchestra. Every harmonic is drawn separately, so each can waver by itself and pass through the body's resonances
// as the vibrato moves it. note() makes one looped note for a keyboard; line() plays a whole phrase in one breath or bow, sliding between notes.
// The tone formulas are fitted by eye to tools/realsolo.py. d = how hard it is played: 0 very soft, 1 very loud.



const oct = Math.log2, above = (f, at) => Math.max(0, (f - at) / 1000), hill = (f, c, w) => Math.exp(-(((f - c) / w) ** 2)), pow = x => 10 ** (x / 10), ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
/** A curve through [Hz, dB] points, straight on a log scale. */
const through = pts => f => { let i = 1; while (i < pts.length - 1 && pts[i][0] < f) i++; const [a, x] = pts[i - 1], [b, y] = pts[i]; return x + (y - x) * clamp(oct(f / a) / oct(b / a), 0, 1.6); };
/** A wooden body: the broad curve plus dozens of narrow resonances, which turn vibrato into a shimmer that differs for every harmonic. */
function wood(seed, pts, ripple) {
  const r = rng(seed), base = through(pts), grid = []; for (let f = 50; f < 16000; f += Math.max(48, f / 22)) grid.push([f, gauss(r) * ripple]); const fine = through(grid), T = new Float32Array(2400); for (let i = 0; i < 2400; i++) { const f = 40 * 2 ** (i / 270); T[i] = base(f) + fine(f); }
  return f => { const x = clamp(oct(f / 40) * 270, 0, 2398), i = x | 0; return T[i] + (T[i + 1] - T[i]) * (x - i); };
}
const VIOLIN = wood(21, [[180, -24], [262, 0], [330, -3], [440, 2], [560, 2], [700, -2], [1000, -8], [1400, -8], [1700, -4], [2100, 5], [2600, 4], [3200, 3], [4000, -2], [5200, -4], [6500, -8], [8000, -12], [10000, -18], [13000, -28]], 3.6);
const CELLO = wood(22, [[60, -20], [98, -2], [130, 3], [180, 5], [220, 2], [300, -2], [400, 3], [500, -2], [650, 1], [800, -6], [1000, -2], [1300, -3], [1700, -2], [2100, 3], [2600, -2], [3300, -4], [4500, -11], [6500, -15], [9000, -21], [13000, -32]], 3.6);

const VIOLA = wood(259, [[100, -30], [131, -26], [180, -19], [200, -4], [225, 2], [290, 1], [400, 0], [600, -1], [800, -3], [1050, -3], [1400, -1], [1800, 0], [2200, -1], [2800, -4], [3600, -9], [4700, -12], [6500, -16], [10000, -21], [13000, -28]], 2.6);
const BASS = wood(413, [[30, -30], [41, -25], [55, -7], [75, 1], [100, 1], [130, -1], [170, -3], [220, -6], [290, -8], [480, -11], [1000, -12], [1300, -13], [1700, -15], [2200, -18], [2800, -21], [3600, -23], [6000, -26], [12000, -33]], 3.2);
const REED = wood(157, [[40, -10], [60, -7], [150, -6], [260, -3], [340, 0], [440, 2], [560, 1], [700, -8], [850, -12], [1000, -15], [1200, -17], [1450, -23], [1750, -30], [2100, -33], [2600, -39], [4000, -46], [8500, -56]], 2.6);   // the bassoon's tube, uneven from note to note like the real one

// The same bodies under a bow, where body() adds ripples of its own. The curves above also serve the plucked strings in struck.js.
const BOWED = { violin: wood(21, [[180, -24], [262, 0], [330, -3], [440, 2], [560, 2], [700, -2], [1000, -8], [1400, -8], [1700, -4], [2100, 1.5], [2600, 1], [3200, 1], [4000, -1], [5200, -2.5], [6500, -7], [8000, -11], [10000, -16], [13000, -25]], 2.6), cello: wood(22, [[60, -20], [98, -2], [130, 3], [180, 5], [220, 2], [300, -2], [400, 3], [500, -2], [650, 1], [800, -6], [1000, -2], [1300, -3], [1700, -2], [2100, 3], [2600, -2], [3300, -4], [4500, -11], [6500, -15], [9000, -21], [13000, -32]], 2.6), bass: wood(413, [[30, -30], [41, -25], [55, -7], [75, 1], [100, 1], [130, -1], [170, -3], [220, -6], [290, -8], [480, -11], [1000, -12], [1300, -13], [1700, -15], [2200, -18], [2800, -21], [3600, -23], [6000, -26], [12000, -33]], 2.4) };

// tone(h, f, d, key) -> dB. vib: Hz, cents, seconds before it starts. shake: how much vibrato moves the strength instead. waver: dB for low and high
// harmonics. bend: how much it moves the hardness. most: hardness at full strength. speak: seconds to sound, soft and loud. late: how much longer the bright part takes. noise: level and filters. chiff: extra noise at the start.
// box: the wooden body, see body() in dsp.js.
// swell: dB a held note grows and falls, measured on real players. Without it a line is in tune, in time and lifeless.
const PLAYERS = {
  violin: { box: [[900, .22, .85], [2500, .17, 1], [6000, .12, 1.1], [16000, .08, 1.1]], swell: 4.5, id: 11, lo: 55, tone: (h, f, d, key) => -20 * Math.log10(h) + BOWED.violin(f) - (1 - d) * 1.8 * above(f, 900) + .11 * (key - 70) * Math.min(4, above(f, 2800)), vib: [5.5, 16, .16], shake: .05, waver: [.9, 2.4], speak: [.3, .16], late: 1.6, noise: [-34, [['hp', 420, .7], ['peak', 1900, .8, 5], ['lp', 3600, .6]]], chiff: 3.2, glide: .05, scoop: 12, tail: .16, drift: 3 },
  cello: { box: [[500, .28, .75], [1500, .2, .85], [4000, .14, 1], [16000, .09, 1]], swell: 5, id: 12, lo: 36, tone: (h, f, d) => -20 * Math.log10(h) + BOWED.cello(f) - (1 - d) * 2.2 * above(f, 700), vib: [5.1, 15, .2], shake: .05, waver: [.9, 2.4], speak: [.34, .19], late: 1.5, noise: [-34, [['hp', 220, .7], ['peak', 1500, .7, 6], ['lp', 3600, .7]]], chiff: 3, glide: .06, scoop: 12, tail: .2, drift: 3 },
  flute: { swell: 3, id: 13, lo: 59, tone: (h, f, d, key) => (h === 1 ? -9 * clamp((67 - key) / 7, 0, 1) : -15 * clamp((key - 71) / 6, 0, 1) - 17 * (1 - d) ** 1.2) - 11 * Math.min(3.2, above(f, 1500)) - 3 * above(f, 4700) - 4.5 * Math.log2(h), vib: [5, 14, .22], shake: .6, bend: .42, most: .84, waver: [.5, 2.4], speak: [.15, .09], late: 2.4, noise: [-38, [['hp', 420, .7], ['peak', 1200, .6, 7], ['lp', 4000, .6]]], chiff: 4, glide: .022, scoop: 14, tail: .13, drift: 2.4 },
  oboe: { swell: 1.2, id: 14, lo: 58, tone: (h, f, d, key) => { const soft = 22 * (1 - d) ** 1.3 + clamp((72 - key) * 1.1, 0, 14), tail = f > 3e3 ? -7.5 * above(f, 2900) - 3 : -60; return 10 * Math.log10(pow(-11 - 24 * above(f, 1450)) + pow(-7 * (1 - d)) * hill(f, 1200, 330) + pow(-6 - soft) * hill(f, 3000, 480) + pow(-8 - soft + tail) + pow(-24 - soft * .6) * hill(f, 2200, 900) + 1e-9); }, vib: [5.2, 8, .25], shake: .2, waver: [.25, 1.2], speak: [.12, .045], late: 1.8, noise: [-35, [['hp', 600, .7], ['lp', 3800, .6]]], chiff: 2, glide: .018, scoop: 10, tail: .09, drift: 2 },
  clarinet: { swell: 1.6, id: 15, lo: 49, tone: (h, f, d, key) => { const up = clamp((key - 68) / 5, 0, 1); return -(13 + 32 * (1 - d) ** 2.6) * above(f, lerp(250, 620, Math.min(1, d * 2.4))) * (1 - .3 * up) - (h % 2 ? 0 : 36 * Math.max(0, 1 - f / 1700) * (1 - .7 * up)) - (h > 1 ? 9 * up : 0); }, vib: [4.6, 1.2, .4], shake: .03, waver: [.2, 1.1], speak: [.17, .08], late: 2, noise: [-36, [['hp', 500, .7], ['lp', 3000, .6]]], chiff: 1.6, glide: .016, scoop: 6, tail: .1, drift: 1.8 },
  trumpet: { swell: 2.4, id: 16, lo: 52, tone: (h, f, d) => (f < 1250 ? -10 * oct(1250 / f) : -(7.2 + 8.5 * (1 - d) ** 1.2) * (f - 1250) / 1000), vib: [4.9, 7, .35], shake: .07, waver: [.25, 1], speak: [.08, .035], late: 7.5, noise: [-34, [['hp', 700, .7], ['lp', 3500, .6]]], chiff: 2.4, glide: .02, scoop: 26, tail: .11, drift: 2.2 },
  horn: { swell: 1.8, id: 17, lo: 34, tone: (h, f, d) => (f < 450 ? -7 * oct(450 / f) : -12 * oct(f / 450) + 8 * hill(f, 2100, 600) - 30 * (1 - d) ** 2.2 * (f - 450) / 1000), vib: [4.7, 2, .4], shake: .04, waver: [.25, 1.1], speak: [.14, .07], late: 5, noise: [-34, [['hp', 250, .7], ['lp', 1800, .6]]], chiff: 2, glide: .03, scoop: 22, tail: .16, drift: 2 },
  viola: { box: [[700, .24, .75], [2000, .18, .85], [5000, .13, 1], [16000, .08, 1]], swell: 4.5, id: 18, lo: 48, tone: (h, f, d, key) => -20 * Math.log10(h) + VIOLA(f) - (1 - d) * 1.8 * above(f, 900) + .1 * (key - 66) * Math.min(5, above(f, 2200)), vib: [5.3, 16, .18], shake: .05, waver: [.9, 2.4], speak: [.36, .2], late: 1.4, noise: [-34, [['hp', 320, .7], ['peak', 1700, .8, 5], ['lp', 3600, .6]]], chiff: 3, glide: .055, scoop: 12, tail: .18, drift: 3 },
  bass: { box: [[300, .35, .55], [1000, .25, .7], [3000, .16, .85], [16000, .1, .9]], swell: 4, id: 19, lo: 24, tone: (h, f, d, key) => -20 * Math.log10(h) + BOWED.bass(f) - (1 - d) * 1.6 * above(f, 500) + .15 * (key - 46) * Math.min(5, above(f, 900)), vib: [4.6, 9, .3], shake: .04, waver: [.9, 2.2], speak: [.4, .22], late: 1.2, noise: [-38, [['hp', 120, .7], ['peak', 900, .7, 5], ['lp', 2600, .7]]], chiff: 3, glide: .07, scoop: 10, tail: .24, drift: 2.6 },
  bassoon: { swell: 2.2, id: 20, lo: 34, tone: (h, f, d, key) => REED(f * 2 ** (-Math.max(0, key - 58) / 26)) - (h === 1 ? (3 + 5 * d) * clamp((71 - key) / 4, 0, 1) : 0) - 13 * (1 - d) ** 1.5 * ease((f - 700) / 1100), vib: [4.5, 6, .3], shake: .12, waver: [.3, 1.3], speak: [.12, .055], late: 2.8, noise: [-39, [['hp', 350, .7], ['lp', 2600, .6]]], chiff: 1.8, glide: .02, scoop: 9, tail: .1, drift: 2 },
  trombone: { swell: 2.8, id: 21, lo: 40, tone: (h, f, d, key) => (f < 440 ? -(1 + 4 * d) * oct(440 / f) : 0) - (h === 1 ? 3.5 * clamp((69 - key) / 6, 0, 1) : 0) - (8 + 34 * (1 - d) ** 2.6) * above(f, 850) ** .85, vib: [4.8, 4, .4], shake: .05, waver: [.25, 1.1], speak: [.17, .09], late: 4.5, noise: [-34, [['hp', 350, .7], ['lp', 3000, .6]]], chiff: 2.2, glide: .035, scoop: 24, tail: .14, drift: 2.2 },
};
const bodies = new Map();   // three of each instrument, by different makers, so the players of a section do not all own the same one
const STEP = 64, hard = vel => clamp((vel / 127 - .24) / .68, 0, 1.08);

/** The sound itself. at(i, o) fills in pitch (Hz), loudness (1 = full) and hardness at sample i. period: samples after which every slow movement repeats. */
function sound(P, key, n, at, r, period, maker = 0) {
  const K = Math.ceil(n / STEP), f = new Float64Array(K + 1), loud = new Float32Array(K + 1), d = new Float32Array(K + 1), ph = new Float64Array(K + 1), o = {}, l = new Float32Array(n), R = new Float32Array(n); let low = 1e9, top = 0;
  for (let k = 0; k <= K; k++) { at(k * STEP, o); f[k] = o.f; loud[k] = o.loud; d[k] = clamp(o.d, 0, 1); if (k) ph[k] = ph[k - 1] + (f[k - 1] + f[k]) / 2 * STEP / SR; low = Math.min(low, o.f); }
  const cyc = o.cycles; if (cyc) { const s = cyc / (ph[K] - ph[K - period / STEP]); for (let k = 0; k <= K; k++) ph[k] *= s; }   // land on a whole number of cycles, so the loop closes
  const room = fast.fits((n + 64) * 8 + K * 12 + 256) && fast.enter(), F = room && { l: fast.f32(n + 64).fill(0), r: fast.f32(n + 64).fill(0), ph: fast.f64(K + 1), amp: fast.f32(K + 1) }; if (F) F.ph.set(ph);
  const amp = F ? F.amp : new Float32Array(K + 1), slow = (lo, hi) => TAU * Math.max(1, Math.round(lerp(lo, hi, r()) * period / SR)) * STEP / period;
  for (let h = 1; h * low < 14500 && h < 150; h++) {
    const w = lerp(P.waver[0], P.waver[1], Math.min(1, (h - 1) / 9)) * 1.41, m = [[slow(.5, 1.4), r() * TAU, w * .5], [slow(1.6, 3.6), r() * TAU, w * .62], [slow(4, 9), r() * TAU, w * .6]], start = r(), pan = (r() - .5) * .5 * Math.min(1, h / 5), turn = (r() - .5) * 1.7 * Math.min(1, h * low / 900), gl = 1 - pan, gr = 1 + pan, ct = Math.cos(turn), st = Math.sin(turn); let best = 0;
    for (let k = 0; k <= K; k++) { let q = 0; if (loud[k] > 1e-5 && h * f[k] < 15000) { q = P.tone(h, h * f[k], d[k], key); for (const [a, b, c] of m) q += c * Math.sin(a * k + b); q = dB(q) * loud[k]; } amp[k] = q; if (q > best) best = q; }
    top = Math.max(top, best); if (best < top * 3e-5) continue;
    if (F) { fast.run.partial(F.l.byteOffset, F.r.byteOffset, F.ph.byteOffset, amp.byteOffset, K, n, h, start, gl, gr, ct, st); continue; }
    for (let k = 0; k < K; k++) {
      let a = amp[k]; const da = (amp[k + 1] - a) / STEP; if (a < 1e-7 && da <= 0) continue; const p = (ph[k] * h + start) % 1 * TAU, w = (ph[k + 1] - ph[k]) * h * TAU / STEP, cw = Math.cos(w), sw = Math.sin(w), end = Math.min(n, (k + 1) * STEP); let c = Math.cos(p), s = Math.sin(p);
      for (let i = k * STEP; i < end; i++) { l[i] += s * a * gl; R[i] += (s * ct + c * st) * a * gr; const t = c * cw - s * sw; s = s * cw + c * sw; c = t; a += da; }
    }
  }
  if (F) { l.set(F.l.subarray(0, n)); R.set(F.r.subarray(0, n)); fast.leave(room); }
  // breath or bow: noise that repeats with the same period, shaped once and then following the loudness
  const [level, filters] = P.noise, N = Math.min(period, n), g = dB(level) * top * 3;
  if (fast.fits(N * 16 + n * 8 + K * 4 + 512)) { const at = fast.enter(), Z = [0, 1].map(() => fast.f32(2 * N)), O = [l, R].map(o => { const x = fast.f32(n + 2); x.set(o); return x; }), E = fast.f32(K + 1); E.set(loud); for (const z of Z) for (let i = 0; i < N; i++) z[i] = z[i + N] = r() * 2 - 1;
    for (const [t, fr, q, gain] of filters) filterPair(...Z, t, fr * clamp(2 ** ((key - 66) / 40), .7, 1.5), q, gain); fast.run.breath(O[0].byteOffset, O[1].byteOffset, Z[0].byteOffset + N * 4, Z[1].byteOffset + N * 4, N, n + 1 & ~1, E.byteOffset, K, g, P.chiff, Math.exp(-1 / SR / .035)); l.set(O[0].subarray(0, n)); R.set(O[1].subarray(0, n)); fast.leave(at); } else
  for (const out of [l, R]) { const z = new Float32Array(2 * N); for (let i = 0; i < N; i++) z[i] = z[i + N] = r() * 2 - 1; for (const [t, fr, q, gain] of filters) biquad(z, t, fr * clamp(2 ** ((key - 66) / 40), .7, 1.5), q, gain); for (let i = 0; i < n; i++) { const k = i / STEP, j = k | 0, u = k - j, e = loud[j] + (loud[Math.min(K, j + 1)] - loud[j]) * u; out[i] += z[N + i % N] * g * e ** .7 * (1 + P.chiff * Math.exp(-i / SR / .035)); } }
  if (P.box) { const id = P.id * 10 + maker; if (!bodies.has(id)) bodies.set(id, body(P.id * 77 + 5 + maker * 1009, P.box)); resound(bodies.get(id), [l, R]); }
  return { l, r: R };
}

function note(name, key, vel) {
  const P = PLAYERS[name], r = rng(P.id * 1000 + key), f = hz(key), d0 = hard(vel); let period = 0, best = 1; for (let k = Math.round(3.2 * SR / STEP); k < 4 * SR / STEP; k++) { const c = f * k * STEP / SR, e = Math.abs(c - Math.round(c)) / c; if (e < best * .7) { best = e; period = k * STEP; } }
  const A = Math.round((P.box ? 1.4 : 1.25) * SR / STEP) * STEP, n = A + period, whole = x => TAU * Math.max(1, Math.round(x * period / SR)) / period, speak = lerp(P.speak[0], P.speak[1], clamp(d0, 0, 1)) * clamp(2 ** ((60 - key) / 40), .7, 1.6), [rate, cents, wait] = P.vib, w = whole(rate), w2 = whole(.6), w3 = whole(1.7), a = r() * TAU, b = r() * TAU, cycles = Math.round(f * period / SR);
  const o = sound(P, key, n, (i, o) => {
    const t = i / SR, grown = ease((t - wait) / .7), v = Math.sin(w * i + a) * grown, wander = P.drift * (.7 * Math.sin(w2 * i + b) + .5 * Math.sin(w3 * i + a * 2)), rest = 1 - ease(t / 1.2), up = 1 - rest * Math.exp(-3 * (t / speak) ** 1.4), bright = 1 - rest * Math.exp(-3 * (t / speak / P.late) ** 1.2);
    o.f = f * 2 ** ((v * cents + wander - P.scoop * Math.exp(-t / .03)) / 1200); const grow = P.swell * .22 * Math.sin(w2 * i + a * 3) * (1 - rest); o.loud = up * dB(v * P.shake * 2.2 + grow); o.d = grow * .03 + d0 * (P.most || 1) * (.3 + .7 * bright) + v * (P.bend || P.shake * .3); o.cycles = cycles;
  }, r, period);
  return { ...o, loop: [A, n], release: P.tail };
}

/** A phrase: notes [{ t, d, key, vel }] in seconds from its start, played without letting go. Same pitch twice is tongued or bowed again; a step slides. */
function line(name, notes, seed = 1) {
  const P = PLAYERS[name], r = rng(P.id * 1000 + 500 + seed), end = Math.max(...notes.map(q => q.t + q.d)), n = Math.ceil((end + P.tail * 1.6 + .1) * SR), period = Math.ceil(7.3 * SR / STEP) * STEP, [rate, cents, wait] = P.vib, mid = notes.reduce((s, q) => s + q.key, 0) / notes.length, peak = Math.max(...notes.map(q => q.vel));
  const top = notes.map(q => (q.vel / peak) ** 2), a = r() * TAU, b = r() * TAU, own = notes.map(q => { const apex = .4 + .3 * r(); return [gauss(r) * 2.2, .9 + .2 * r(), .7 + .6 * r(), Math.log(.5) / Math.log(apex), P.swell * (.6 + .7 * r()) * clamp((q.d - .3) / 1.1, 0, 1)]; }); let j = 0, phase = a, vr = rate; const slurred = i => i > 0 && notes[i].t - notes[i - 1].t - notes[i - 1].d < .05;
  return sound(P, mid, n, (i, o) => {
    const t = i / SR; while (j < notes.length - 1 && t >= notes[j + 1].t) j++; const q = notes[j], tied = slurred(j), u = t - q.t, prev = notes[j - 1], speak = lerp(P.speak[0], P.speak[1], clamp(hard(q.vel), 0, 1)) * clamp(2 ** ((60 - q.key) / 40), .7, 1.6) * clamp(q.d / .4, .3, 1);
    const slide = tied && prev.key !== q.key ? ease(u / P.glide) : 1, pitch = slide < 1 ? lerp(prev.key + own[j - 1][0] / 100, q.key + own[j][0] / 100, slide) : q.key + own[j][0] / 100, k = clamp(q.d / .5, .25, 1);
    phase += TAU * vr * own[j][1] * STEP / SR; const grown = ease((u - wait * k) / .45) * clamp((q.d - .12) / .4, 0, 1) * own[j][2], v = Math.sin(phase) * grown, wander = P.drift * (Math.sin(4.1 * t + a) + .6 * Math.sin(9.7 * t + b));
    // loudness: speak at the start, breathe on long notes, a small dip where notes join
    const [, , , bend, deep] = own[j], arc = deep * (Math.sin(Math.PI * clamp(u / q.d, 0, 1) ** bend) - .5), join = tied ? -own[j - 1][4] / 2 : arc, grow = lerp(join, arc, ease(u / .07)) + P.swell * .11 * (Math.sin(2.3 * t + a) + .7 * Math.sin(5.1 * t + b)), from = tied ? lerp(top[j - 1], top[j], ease(u / .07)) : top[j], dip = tied ? 1 - (prev.key === q.key ? .85 : .22) * Math.exp(-(((u - .012) / .02) ** 2)) : 1 - Math.exp(-3 * (Math.max(0, u) / speak) ** 1.4);
    const last = !notes[j + 1] || !slurred(j + 1), off = last && u > q.d ? 10 ** (-3 * (u - q.d) / P.tail / 1.6) : 1, bright = tied ? 1 : 1 - Math.exp(-3 * (Math.max(0, u) / speak / P.late) ** 1.2);
    o.f = hz(pitch) * 2 ** ((v * cents + wander - (tied ? 0 : P.scoop * Math.exp(-Math.max(0, u) / .03))) / 1200); o.loud = t < notes[0].t ? 0 : from * dB(grow) * dip * off * dB(v * P.shake * 2.2); o.d = hard(q.vel) * (P.most || 1) * (.3 + .7 * bright) * (off < 1 ? .4 + .6 * off : 1) + grow * .035 + v * (P.bend || P.shake * .3);
  }, r, period, seed % 3);
}
const SOLOISTS = Object.keys(PLAYERS), lowest = name => PLAYERS[name].lo;
const violin = (k, v) => note('violin', k, v), cello = (k, v) => note('cello', k, v), flute = (k, v) => note('flute', k, v), oboe = (k, v) => note('oboe', k, v), clarinet = (k, v) => note('clarinet', k, v), trumpet = (k, v) => note('trumpet', k, v), horn = (k, v) => note('horn', k, v), viola = (k, v) => note('viola', k, v), bass = (k, v) => note('bass', k, v), bassoon = (k, v) => note('bassoon', k, v), trombone = (k, v) => note('trombone', k, v);

return { VIOLIN, CELLO, BASS, through, violin, cello, flute, oboe, clarinet, trumpet, horn, viola, bass, bassoon, trombone, line };
})();
// ---- struck.js
const { harp, pizz, glock, timpani, upright, vibes } = (() => {
// The plucked and struck instruments: harp, pizzicato strings, jazz bass, vibraphone, glockenspiel, timpani. The jazz bass and the vibraphone are fitted to tools/realstruck.py.



const pair = (l, R, f, a, t, r, { split = .5, pan = 0, rise = 0, phase = 0 } = {}) => {     // every string and skin swings two ways at slightly different pitch
  ring(l, f, a * (1 - pan), t, { phase, rise }); ring(R, f, a * (1 + pan), t, { phase: phase + (r() - .5) * .8, rise });
  ring(l, f + split, a * .3, t * 1.6, { phase: r() * 6.3, rise }); ring(R, f + split, a * .3, t * 1.6, { phase: r() * 6.3, rise });
};
const HARP = through([[60, -18], [110, -8], [200, 0], [400, 2], [800, 0], [1500, 3], [3000, 0], [6000, -8], [12000, -20]]);
/** Every take after 0 is the same string or skin, struck in a slightly different place and way. */
const hand = (id, key, take) => { const q = rng(id + 500 + key * 8 + take); return a => take ? gauss(q) * a : 0; };
function harp(key, vel, take = 0) {
  const h_ = hand(20000, key, take), place = .455 + h_(.012), flesh = 1 + h_(.09);
  // Plucked near the middle, so even harmonics are weak. No dampers: every other string is free to join in.
  const r = rng(20000 + key), f0 = hz(key), v = vel / 127, T = clamp(5.6 * 2 ** (-(key - 60) / 40), 2.4, 8.5), secs = clamp(T * .95, 2.4, 7), l = buf(secs), R = buf(secs), soft = flesh * lerp(300, 950, v ** 1.3) * clamp(2 ** ((key - 60) / 13), .75, 4), B = 5e-5 * 2 ** ((key - 60) / 12);
  together([l, R], () => { for (let h = 1; h < 60; h++) { const f = f0 * h * Math.sqrt(1 + B * h * h); if (f > 13000) break; const a = Math.max(.05, Math.abs(Math.sin(Math.PI * h * place))) / h / (1 + (f / soft) ** 2) * dB(HARP(f) + gauss(r) * 2 + h_(1)), t = 1 / (1 / T + 1.2 * (f / 2600) ** 2); pair(l, R, f, a, t, r, { split: f * .0003 * (1 + r()), pan: (r() - .5) * .3, phase: .2, rise: .0006 }); } });
  together([l, R], () => { for (const [up, h] of [[12, 1], [19, 1], [24, 1], [28, 1], [-12, 2], [7, 2], [36, 1]]) { const f = hz(key + up) * h; if (f > 5000 || key + up < 24) continue; for (const b of [l, R]) ring(b, f * 2 ** (gauss(r) * 1.4 / 1200), dB(-30 - up * .12 + gauss(r) * 2) * (1 + .5 * v), 5, { rise: .1 + .2 * r(), phase: r() * 6.3 }); } });
  const k = noise(r, .2, .07, { rise: .001 }); biquad(k, 'bp', 240, .8); const nail = noise(r, .03, .012); biquad(nail, 'bp', 2600, .6); mix(k, nail, .5 * v); const nk = .2 * (.4 + v) * clamp(2 ** ((key - 60) / 7), .6, 12); mix(l, k, nk); mix(R, k, nk * .9);
  return { l, r: R, release: 2.2 };
}

function pizz(key, vel, take = 0) {
  // Five players who almost pluck together, and never twice alike. The body swallows the string's energy within a tenth of a second.
  const r = rng(21000 + key + take * 131), v = vel / 127, T = clamp(1.6 * 2 ** (-(key - 60) / 14), .45, 4.5), secs = clamp(T * .9, .7, 3), l = buf(secs), R = buf(secs), low = clamp((60 - key) / 8, 0, 1), soft = lerp(700, 2600, v ** 1.2) * clamp(2 ** ((key - 60) / 13), .22, 2);
  together([l, R], () => { for (let p = 0; p < 5; p++) {
    const f0 = hz(key) * 2 ** (gauss(r) * 3 / 1200), at = p ? r() * .016 : 0, pan = clamp((p - 2) * .3 + (r() - .5) * .2, -.8, .8), spot = .24 + .1 * r(), g = p ? .8 : 1;
    for (let h = 1; h < 45; h++) { const f = f0 * h; if (f > 11000) break; const body = lerp(VIOLIN(f), CELLO(f), low), a = g * Math.max(.06, Math.abs(Math.sin(Math.PI * h * spot))) / h / (1 + (f / soft) ** 1.6) * dB(body * .6 + gauss(r) * 2), t = 1 / (1 / T + (f / 1450) ** 1.9) * (.8 + .4 * r()); ring(l, f, a * (1 - pan * .7), t, { at, phase: .3 + r() * .3, rise: .0007 }); ring(R, f, a * (1 + pan * .7), t, { at, phase: .3 + r() * .6, rise: .0007 }); }
  } });
  const k = noise(r, .2, .06, { rise: .001 }); biquad(k, 'bp', lerp(330, 170, low), .9); const nail = noise(r, .03, .01); biquad(nail, 'bp', 2800, .5); mix(k, nail, .35 * v); const nk = .7 * (.4 + v) * clamp(2 ** ((key - 66) / 14), .6, 2); mix(l, k, nk); mix(R, k, nk * .94); return { l, r: R, release: .25 };
}

function upright(key, vel, take = 0, held = Infinity) {
  // One bass player, two fingers. A string swings two ways: across the top, which hands its energy to the body at once, and along it, which rings on. So a note thumps, then sings.
  const r = rng(24000 + key), h_ = hand(24000, key, take), f0 = hz(key), v = vel / 127, long = clamp(6.4 * 2 ** (-(key - 36) / 48), 4, 8), secs = Math.min(clamp(long * .7, 2.5, 5), held + .5), l = buf(secs), soft = lerp(170, 860, v ** 1.2) * (1 + h_(.1)), spot = .27 + h_(.015);
  together([l], () => { for (let h = 1; h < 48; h++) {
    const f = f0 * h * Math.sqrt(1 + 2.4e-4 * h * h); if (f > 7000) break; const a = Math.sqrt(Math.sin(Math.PI * h * spot) ** 2 + .1) / h / (1 + (f / soft) ** 1.4) * dB(BASS(f) + gauss(r) * 1.5 + h_(1)), p = .3 + r() * .5;
    ring(l, f, a, 1 / (1 / 1.2 + (f / 800) ** 1.5), { phase: p, rise: .004 + (h < 3 ? .012 : 0) }); ring(l, f * (1 + .0006 * r()), a * .27 * (1 + h_(.2)) / (1 + (f / 800) ** 1.5), 1 / (1 / long + .5 * (f / 900) ** 1.5), { phase: p + .5 * r(), rise: .04 });
  } });
  const body = noise(r, .5, .45, { rise: .002 }); biquad(biquad(biquad(body, 'bp', 90, 1), 'lp', 400, .5), 'hp', 45, .7); mix(l, body, 1.3 * (.4 + v)); const flesh = noise(r, .3, .25, { rise: .002 }); biquad(biquad(flesh, 'bp', 330, .6), 'lp', lerp(500, 1100, v), .5); mix(l, flesh, .3 * (.3 + v)); return { l, r: l.slice(), release: .14 };
}

function vibes(key, vel, take = 0, held = Infinity) {
  // Aluminium bars tuned 1 : 4 : 10 over tubes, and a motor that turns discs in the tubes. Only the fundamental goes through a tube, so only the fundamental swells and thins.
  const r = rng(25000 + key), h_ = hand(25000, key, take), f = hz(key), v = vel / 127, T = 14 * 2 ** (-(key - 60) / 30), secs = Math.min(clamp(T * .62, 3, 9), held + .7), main = buf(secs), up = Math.max(0, key - 74), hit = dB(lerp(-13, 0, v ** 1.3));
  ring(main, f, 1, T, { rise: clamp(.012 * 2 ** (-(key - 60) / 12), .002, .02) }); const l = buf(secs), R = buf(secs), at = r() * 6.3 + take * 2.4; for (let i = 0; i < main.length; i++) { const p = 6.283185 * 4.8 * i / SR + at; l[i] = main[i] * (1 + .2 * Math.sin(p)); R[i] = main[i] * (1 + .2 * Math.sin(p - .5)); }
  for (const [m, level, t] of [[2, -42, T * .6], [4, -13 - 2.4 * up + h_(1.5), 5 * 2 ** (-(key - 60) / 9)], [10, 2 - 1.9 * Math.max(0, key - 55) + h_(2), .6 * 2 ** (-(key - 60) / 9)], [15.4, -12 - 3 * Math.max(0, key - 53), .5],
    /* the bar twisting */ [3.35 + gauss(r) * .06, -41 + h_(2), .9], [7.9 + gauss(r) * .4, -35 - .6 * Math.max(0, key - 60) + h_(2), .8]]) { const p = r() * 6.3, a = dB(level) * hit; ring(l, f * m, a, t, { phase: p }); ring(R, f * m, a, t, { phase: p + .4 }); }
  for (const b of [l, R]) { const c = noise(r, .4, .24); biquad(biquad(c, 'bp', 1300, .32), 'lp', 3400, .5); mix(b, c, .45 * hit); } return { l, r: R, release: .35 };
}

function glock(key, vel, take = 0) {
  // A steel bar held at its two still points. Real bars put the overtones near 2.93, 5.6 and 9.4 times the pitch (measured on the Iowa bells).
  const r = rng(22000 + key), h_ = hand(22000, key, take), f = hz(key), v = vel / 127, T = clamp(9 * 2 ** (-Math.max(0, key - 95) / 7), 1, 9), secs = clamp(T * .7, 1.2, 5), l = buf(secs), R = buf(secs);
  pair(l, R, f, 1, T, r, { split: .35, rise: .0004 }); for (const [m, soft, loud, t] of [[2.93, -36, -19, .45], [5.6, -34, -7, .24], [9.4, -52, -27, .12]]) pair(l, R, f * m, dB(lerp(soft, loud, v) + h_(2.2)), t * clamp(2 ** (-(key - 88) / 24), .5, 2), r, { split: 2, pan: (r() - .5) * .3, phase: r() * 6 });
  const c = noise(r, .02, .006); biquad(c, 'bp', 5200, .6); mix(l, c, .16 * v); mix(R, c, .16 * v); return { l, r: R, release: 1.6 };
}

function timpani(key, vel, take = 0) {
  // A skin over a kettle. The air inside pulls its first modes to nearly 1 : 1.5 : 2 : 2.44 : 2.9, which is why a drum can carry a pitch.
  const r = rng(23000 + key), h_ = hand(23000, key, take), f = hz(key), v = vel / 127, k = clamp(2 ** (-(key - 45) / 24), .6, 1.6), l = buf(4.2 * k), R = buf(4.2 * k), bright = lerp(-9, 0, v ** .8);
  for (const [m, a, t] of [[1, 0, 2.9], [1.5, -3, 3.1], [1.985, -7, 2.4], [2.44, -11, 2], [2.89, -14, 1.7], [3.36, -18, 1.3], [.85, -3, .32], [1.72, -8, .22], [2.72, -11, .16], [3.8, -15, .14], [4.6, -18, .12]]) pair(l, R, f * m, dB(a + bright * clamp(m - 1, 0, 3) + gauss(r) * .8 + h_(1.6)), t * k, r, { split: .18 + .3 * r(), pan: (r() - .5) * .35, rise: .0012, phase: .2 });
  ring(l, f * 1.012, .35 * v, .16); ring(R, f * 1.012, .35 * v, .16);                                                            // a hard blow stretches the skin for a moment
  const n = noise(r, .5, .2, { rise: .0015 }); biquad(n, 'lp', lerp(260, 900, v), .7); biquad(n, 'hp', 60, .7); mix(l, n, 1.1 * (.3 + v)); const n2 = noise(r, .5, .2, { rise: .0015 }); biquad(n2, 'lp', lerp(260, 900, v), .7); biquad(n2, 'hp', 60, .7); mix(R, n2, 1.1 * (.3 + v));
  return { l, r: R, release: 1.1 };
}

return { harp, pizz, glock, timpani, upright, vibes };
})();
// ---- drums.js
const { bed, plate, drum, DRUM_KEYS } = (() => {
// The drum machine. Its swooping kick and toms are part of the charm; for a real kit see kit.js.
// GM drum map, keys 35-59. Each drum is a few ringing modes plus a "bed" of noise.
// The bed is a table of seven frequency bands, [level dB, seconds to fall 30 dB], because in real drums
// every band dies at its own speed. That one idea does most of the work here, cymbals included.
// No two hits are alike: `r` is new for each variant and nudges level, length and strike position. What belongs to the
// instrument itself (a cymbal's set of tones) comes from `r.fixed`, which is the same every time.


const EDGE = [40, 120, 300, 800, 2000, 5000, 9000, 16000], MID = EDGE.slice(1).map((b, i) => Math.sqrt(b * EDGE[i]));
function bed(o, r, table, gain = 1, opt = {}) {
  table.forEach((t, i) => {
    if (!t) return; const lev = t[0] + (r() - .5) * 3 * r.loose, t30 = t[1] * (1 + (r() - .5) * .22 * r.loose), slow = opt.bloom ? opt.bloom[i] : 0, x = noise(r, o.length / SR, t30 * 2, slow ? { ...opt, rise: slow } : opt); for (let k = 0; k < 2; k++) { biquad(x, 'hp', EDGE[i], .6); biquad(x, 'lp', EDGE[i + 1], .6); }
    const a = Math.round(((opt.at || 0) + slow) * SR), n = Math.min(x.length, a + 1300); let e = 0; for (let j = a; j < n; j++) e += x[j] * x[j];
    mix(o, x, gain * dB(lev) * .7 / Math.sqrt(e / (n - a) + 1e-12));
  });
}
const curve = (table, f, col) => { const T = table.map((t, i) => t && [Math.log(MID[i]), t[col]]).filter(Boolean), x = Math.log(f); if (x <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (x < T[i][0]) return lerp(T[i - 1][1], T[i][1], (x - T[i - 1][0]) / (T[i][0] - T[i - 1][0])); return T.at(-1)[1]; };
/** Hundreds of unrelated tones following the same table: the metallic part of a cymbal. */
function plate(o, r, table, lo, count, amp, bloom) { together([o], () => { for (let i = 0; i < count; i++) { const f = lo * (15000 / lo) ** r.fixed(), a = .2 + 1.6 * r.fixed() ** 2, t = .6 + .9 * r.fixed(); ring(o, f, amp * dB(curve(table, f, 0)) * a * dB((r() - .5) * 9 * r.loose) / Math.sqrt(count) * 3, curve(table, f, 1) * 2 * t, { phase: r() * TAU, rise: bloom ? Math.max(.001, curve(bloom.map(b => [b]), f, 0) * .5) : .001 }); } }); }
/** A sine that starts sharp and settles: a drumhead tightening back up. */
function thump(o, f0, f1, drop, t60, amp) { let p = 0, a = amp; const g = 10 ** (-3 / (t60 * SR)); for (let i = 0; i < o.length; i++) { p += TAU * (f1 + (f0 - f1) * Math.exp(-i / SR / drop)) / SR; o[i] += Math.sin(p) * a * Math.min(1, i / 40); a *= g; } }
const click = (o, r, v, g, f = 3000) => mix(o, biquad(noise(r, .012, .004), 'hp', f, .7), g * (.3 + v));

function kick(o, r, v, f) { thump(o, f * 2.6, f, .022, .36, 1); ring(o, f * 1.85, .5, .16); bed(o, r, [0, [-13, .07], [-19, .1], [-22, .1], [-16 + 6 * (v - .8), .06], [-25, .06], [-38, .05]]); click(o, r, v, .12, 1800); }
function snare(o, r, v, k) {
  const bend = 1 + (r() - .5) * .012 * r.loose;
  for (const [f, a, t] of [[178, .95, .3], [205, .5, .24], [331, .3, .2], [452, .2, .16], [610, .1, .1]]) ring(o, f * k * bend, a * dB((r() - .5) * 5 * r.loose), t, { rise: .0006 });
  bed(o, r, [0, [-9, .1], [-9, .14], [-11, .17], [-10, .18], [-13, .19], [-20, .17]]); click(o, r, v, .35);
}
function tom(o, r, f, v) {
  f *= 1 + (r() - .5) * .012 * r.loose; const hit = () => dB((r() - .5) * 6 * r.loose);
  thump(o, f * 1.28, f, .05, clamp(210 / f, 1.1, 2.6), 1); ring(o, f * 1.09, .4 * hit(), .9); ring(o, f * 1.62, .22 * hit(), .4); ring(o, f * 2.2, .2 * hit(), .32); ring(o, f * 2.9, .1 * hit(), .2);
  bed(o, r, [0, [-14, .2], [-9, .15], [-11, .13], [-13, .11], [-17, .08], [-27, .05]]); click(o, r, v, .1, 1500);
}
const HAT = [0, [-27, .12], [-19, .13], [-14, .13], [-5, .13], [-2, .12], [0, .1]], OPEN = [0, [-25, .5], [-14, .8], [-10, 1.1], [-3, 1.25], [-1, 1.15], [0, 1]];
const CRASH = [0, [-21, .95], [-4, .85], [-4, 1.4], [0, 1.55], [-1, 1.4], [-5, 1.1]], RIDE = [0, [-26, 1.3], [-18, 1.6], [-16, 1.7], [-5, 1.25], [-5, .75], [0, .4]];
const BELL = [0, [-26, .9], [-18, 1], [-14, 1.4], [-6, 1.1], [-3, .55], [-3, .3]], CHINA = [0, [-22, .65], [-13, 1], [-7, 1.05], [0, .92], [-4, .75], [-10, .75]], SPLASH = [0, [-35, .7], [-13, .52], [-5, .65], [-2, .78], [0, .8], [-3, .68]], TAMB = [0, 0, [-44, .2], [-30, .2], [-10, .24], [-2, .25], [0, .24]];
const short = (t, k) => t.map(b => b && [b[0], b[1] * k]);
function cymbal(o, r, t, count, lo = 300, wash = .55) { bed(o, r, t, wash, { rise: .002 }); plate(o, r, t, lo, count, .8); }
const modes = (o, r, list, t) => { for (const [f, a, k = 1] of list) ring(o, f, a * dB((r() - .5) * 5 * r.loose), t * k, { phase: f % 6 }); };

const KIT = {
  35: [.6, (o, r, v) => kick(o, r, v, 47)], 36: [.55, (o, r, v) => kick(o, r, v, 52)],
  37: [.3, (o, r, v) => { modes(o, r, [[342, .4], [1215, .8], [1760, .7], [3080, .55], [4200, .4]], .12); bed(o, r, [0, [-14, .06], [-8, .08], [-1, .1], [-2, .1], [-5, .1], [-13, .1]], .7); click(o, r, v, .6); }],
  38: [.7, (o, r, v) => snare(o, r, v, 1)], 40: [.6, (o, r, v) => snare(o, r, v, 1.18)],
  39: [.7, (o, r) => { const t = [0, [-24, .12], [-9, .15], [0, .17], [-3, .17], [-8, .14], [-11, .11]]; for (const at of [0, .011, .021]) bed(o, r, short(t, .07), .8, { at }); bed(o, r, t, .8, { at: .031 }); }],
  41: [2, (o, r, v) => tom(o, r, 60, v)], 43: [1.8, (o, r, v) => tom(o, r, 84, v)], 45: [1.7, (o, r, v) => tom(o, r, 102, v)], 47: [1.6, (o, r, v) => tom(o, r, 124, v)], 48: [1.5, (o, r, v) => tom(o, r, 146, v)], 50: [1.4, (o, r, v) => tom(o, r, 175, v)],
  42: [.4, (o, r, v) => { cymbal(o, r, HAT, 120, 1500, .8); click(o, r, v, .3); }], 44: [.35, (o, r) => cymbal(o, r, short(HAT, .75), 110, 1200, .8)], 46: [2.2, (o, r, v) => { cymbal(o, r, OPEN, 220, 500, .6); click(o, r, v, .3); }],
  49: [3, (o, r, v) => { cymbal(o, r, CRASH, 320, 380); click(o, r, v, .3); }], 57: [3, (o, r, v) => { cymbal(o, r, short(CRASH, 1.1), 320, 460); click(o, r, v, .3); }],
  55: [1.8, (o, r, v) => { cymbal(o, r, SPLASH, 240, 600); click(o, r, v, .3); }], 52: [2.4, (o, r) => { cymbal(o, r, CHINA, 260, 420, .7); let p = 0; for (const x of o) p = Math.max(p, Math.abs(x)); for (let i = 0; i < o.length; i++) o[i] = Math.tanh(o[i] / p * 2); }],
  51: [2.8, (o, r, v) => { cymbal(o, r, RIDE, 240, 330, .4); modes(o, r, [[371, .1], [1030, .07], [2710, .12], [3512, .3], [6330, .12]], 2.4); click(o, r, v, .5, 5000); }], 59: [2.8, (o, r, v) => { cymbal(o, r, RIDE, 240, 400, .5); modes(o, r, [[440, .1], [928, .1], [3020, .16], [4034, .22]], 2.4); click(o, r, v, .4, 5000); }],
  53: [2.8, (o, r, v) => { cymbal(o, r, BELL, 160, 500, .25); modes(o, r, [[620, .1], [1752, .3], [2012, .35], [2790, 1], [3530, .6], [4290, .45, .7], [5210, .2, .5]], 2.3); click(o, r, v, .4, 5000); }],
  54: [.8, (o, r) => { for (const [at, g] of [[0, 1], [.022, .5], [.05, .35]]) bed(o, r, TAMB, .4 * g, { at }); plate(o, r, TAMB, 4500, 40, 1); }],
  56: [.6, (o, r, v) => { modes(o, r, [[486, 1], [512, .6], [806, .35, .8], [1985, .12, .6], [2490, .25, .7], [3664, .2, .6], [4650, .22, .5]], .24); bed(o, r, [0, [-24, .08], [-14, .06], [-14, .06], [-12, .05], [-14, .05], [-16, .03]]); click(o, r, v, .2); }],
};
const LEVEL = { 35: 0, 36: 0, 37: -8, 38: -2, 39: -6, 40: -2, 41: -3, 42: -13, 43: -3, 44: -16, 45: -3, 46: -11, 47: -3, 48: -3, 49: -7, 50: -3, 51: -12, 52: -9, 53: -11, 54: -13, 55: -9, 56: -9, 57: -7, 59: -12 };
const PAN = { 41: .62, 43: .57, 45: .5, 47: .46, 48: .42, 50: .36, 42: .38, 44: .38, 46: .38, 49: .3, 57: .7, 51: .66, 59: .7, 53: .66, 55: .4 };
const DRUM_KEYS = Object.keys(KIT).map(Number);

/** variant 0 is the plain hit; 1, 2, 3... are other strokes on the same drum. */
function drum(key, vel, variant = 0) {
  const [secs, make] = KIT[key], o = buf(secs), r = rng(9000 + key + variant * 131), v = vel / 127; r.fixed = rng(7000 + key); r.loose = variant ? 1 : 0; make(o, r, v);
  if (v < .8) biquad(o, 'lp', 5000 + 14000 * v, .6);
  let pk = 0; for (const x of o) pk = Math.max(pk, Math.abs(x)); const g = dB(LEVEL[key]) / pk, fade = Math.round(Math.min(.25, secs * .15) * SR);
  for (let i = 0; i < fade; i++) o[o.length - 1 - i] *= i / fade;
  const p = PAN[key] ?? .5, gl = g * Math.sqrt(1 - p) * 1.18, gr = g * Math.sqrt(p) * 1.18;   // 1.18: the hardest pan (.7) stays under full scale
  return { l: o.map(x => x * gl), r: o.map(x => x * gr), release: 3, oneShot: true, choke: [42, 44, 46].includes(key) ? 1 : 0 };
}

return { bed, plate, drum, DRUM_KEYS };
})();
// ---- kit.js
const { acoustic } = (() => {
// An acoustic kit in one small room. The numbers come from measuring Virtuosity Drums (CC0) with tools/realdrums.py:
// - Pitch hardly moves. Toms settle about 5%, the kick not at all. Big swoops are what makes a drum sound electronic.
// - Kick and toms gain attack when hit hard, far more than they gain level. The snare keeps nearly the same tone at any strength.
// - A hard kick rattles the snare wires. A hard crash swells for 0.1 to 0.2 s, a soft one does not.
// - Hats and rides start with a click about 10 dB above the wash that is gone in 5 ms.



const tones = (o, r, list, k = 1) => { for (const [f, a, t] of list) ring(o, f * k, a * dB((r() - .5) * 4 * r.loose), t * (1 + (r() - .5) * .12 * r.loose), { rise: .0007, phase: .3 }); };
const lift = (table, add, k) => table.map((b, i) => b && [b[0] + add[i] * k, b[1]]);
/** 0 = full strength, 1 = barely touched, following loudness in dB as the ear and the measurements do. Attack goes first. */
const softness = v => 1 - Math.exp(-4 * clamp(-40 * Math.log10(v) / 30, 0, 1.2));
const LOSS = [0, 0, -4, -7, -8, -9, -9];
/** The snare wires buzzing because something else shook them. */
const wires = (o, r, level, at = .008) => bed(o, r, [0, 0, 0, [-6, .2], [0, .26], [-1, .24], [-7, .19]], dB(level), { at, rise: .012 });

function kick(o, r, v, f) {
  const s = softness(v); tones(o, r, [[f, 1, .7], [f * 1.07, .3, .5], [f * 1.62, .34, .55], [f * 2.35, .22, .5], [f * 3.1, .14, .4], [f * 4.2, .09, .34], [f * 5.6, .05, .3]]);
  bed(o, r, lift([0, [-18, .14], [-19, .16], [-25, .13], [-28, .06], [-38, .05], [-48, .04]], LOSS, s)); if (v > .5) wires(o, r, -37 + 12 * (v - .5));
}
function snare(o, r, v, k, rim) {
  const s = softness(v), tight = 1 + (r() - .5) * .01 * r.loose; tones(o, r, [[186, .5, .2], [206, .75, .19], [227, 1, .2], [336, .42, .22], [393, .4, .22], [551, .5, .26], [702, .2, .2], [884, .14, .17]], k * tight);
  bed(o, r, lift([0, [-12, .07], [-10, .13], [-14, .24], [-17, .28], [-22, .28], [-27, .22]], [0, 0, -1, 1, 2, 4, 5], s)); bed(o, r, [0, 0, [-16, .006], [-10, .005], [-9, .005], [-13, .004], [-18, .004]], 1.05 * (1.1 - .6 * s));
  if (rim) tones(o, r, [[1150, .5, .1], [1730, .4, .08], [2590, .25, .06]]);
}
function tom(o, r, v, f) {
  const s = softness(v), T = clamp(210 / f, .75, 2.6), bend = 1 + .045 * (1 - s * .7); // the bend: a second, sharper copy that dies first
  tones(o, r, [[f, 1, T], [f * 1.043, .32, T * .7], [f * bend, .3, .12], [f * 1.7, .2, T * .5], [f * 2.55, .17, T * .42], [f * 3.4, .09, T * .34], [f * 4.6, .05, T * .26]]);
  bed(o, r, lift([0, [-17, .15], [-13, .2], [-16, .17], [-20, .1], [-29, .07], [-39, .05]], LOSS, s)); wires(o, r, -39 + 6 * v, .01);
}
/** table: the wash. click: dB of the stick above it. bloom: seconds each band takes to swell at full strength. */
function cymbal(o, r, v, table, { lo = 320, count = 260, click = 9, bloom, noise = .5 } = {}) {
  const hard = clamp((v - .4) / .6, 0, 1), slow = bloom && hard > .02 && bloom.map(b => b * hard);
  bed(o, r, table, noise, slow ? { bloom: slow } : { rise: .001 }); plate(o, r, table, lo, count, .85, slow);
  if (click > -20) bed(o, r, table.map(b => b && [b[0], .005]), noise * dB(click) * (.75 + .5 * v)); }

const HAT = [0, [-19, .14], [-13, .14], [-13, .14], [-8, .17], [-6, .17], [-4, .11]], HALF = [0, [-24, .5], [-9, .5], [-13, .65], [-7, .75], [-8, .72], [-4, .62]], OPEN = [0, [-31, 1.8], [-11, 1.8], [-10, 2.6], [-9, 2], [-9, 1], [-3, .45]];
const RIDE = [0, [-23, .8], [-19, 2.6], [-18, 3], [-9, 1.7], [-10, .65], [-4, .34]], BELL = [0, [-20, .4], [-20, 1.4], [-23, 2], [-14, 1.5], [-8, .7], [-10, .42]], CRASH = [0, [-13, 1.8], [-7, 2.2], [-8, 3], [-3, 2.9], [-5, 2], [-15, 1.5]];
const CHINA = [0, [-20, .6], [-11, .9], [-5, 1.05], [0, .95], [-4, .8], [-10, .7]], SPLASH = [0, [-30, .5], [-11, .5], [-5, .6], [-2, .7], [0, .7], [-4, .55]], SWELL = [0, .008, .012, .035, .1, .16, .006], longer = (t, k) => t.map(b => b && [b[0], b[1] * k]);

const KIT = {
  35: [.9, (o, r, v) => kick(o, r, v, 56)], 36: [.8, (o, r, v) => kick(o, r, v, 64)], 38: [.6, (o, r, v) => snare(o, r, v, .97)], 40: [.6, (o, r, v) => snare(o, r, v, 1.06, true)],
  41: [2.2, (o, r, v) => tom(o, r, v, 74)], 43: [2.1, (o, r, v) => tom(o, r, v, 87)], 45: [2, (o, r, v) => tom(o, r, v, 104)], 47: [1.8, (o, r, v) => tom(o, r, v, 122)], 48: [1.6, (o, r, v) => tom(o, r, v, 146)], 50: [1.4, (o, r, v) => tom(o, r, v, 176)],
  42: [.6, (o, r, v) => cymbal(o, r, v, longer(HAT, .75 + .5 * v), { lo: 420, count: 150 })], 44: [.5, (o, r, v) => cymbal(o, r, v, longer(HAT, .8), { lo: 420, count: 140, click: -30 })], 46: [3, (o, r, v) => cymbal(o, r, v, v < .45 ? HALF : OPEN, { lo: 380, count: 240 })],
  49: [4.2, (o, r, v) => cymbal(o, r, v, CRASH, { count: 340, click: 1, bloom: SWELL })], 57: [4, (o, r, v) => cymbal(o, r, v, longer(CRASH, .88), { lo: 390, count: 340, click: 1, bloom: SWELL })], 55: [2, (o, r, v) => cymbal(o, r, v, SPLASH, { lo: 600, count: 240, click: 2 })], 52: [2.6, (o, r, v) => cymbal(o, r, v, CHINA, { lo: 420, count: 280, click: 2, bloom: SWELL.map(b => b * .5) })],
  51: [4, (o, r, v) => { cymbal(o, r, v, RIDE, { count: 260, click: 11 }); tones(o, r, [[383, .05, 3], [510, .05, 2.5], [1221, .06, 2.6], [2415, .05, 2], [3289, .07, 1.6], [3465, .06, 1.6]]); }], 59: [4, (o, r, v) => { cymbal(o, r, v, longer(RIDE, .85), { lo: 400, count: 260, click: 10 }); tones(o, r, [[440, .05, 2.8], [1390, .06, 2.4], [2740, .06, 1.8], [3710, .07, 1.5]]); }],
  53: [3.4, (o, r, v) => { cymbal(o, r, v, BELL, { count: 160, click: 6, noise: .35 }); tones(o, r, [[401, .14, .9], [1579, .28, 2.2], [2061, .5, 2.4], [2341, .22, 2], [2715, .22, 1.9], [2970, .32, 1.8], [3171, .36, 1.8], [4122, .42, 1.5], [5002, .2, 1.2]]); }],
};
const LEVEL = { 35: 0, 36: 0, 37: -9, 38: -1, 39: -8, 40: -1, 41: -2, 42: -14, 43: -2, 44: -20, 45: -2, 46: -13, 47: -2, 48: -2, 49: -8, 50: -2, 51: -13, 52: -9, 53: -12, 54: -14, 55: -10, 56: -11, 57: -8, 59: -13 };
/** Where each piece stands: left to right 0..1 as the audience sees it, and metres back from the microphones. */
const PLACE = { 35: [.5, 1.6], 36: [.5, 1.6], 38: [.54, 1.1], 40: [.54, 1.1], 37: [.54, 1.1], 41: [.24, 1.4], 43: [.3, 1.4], 45: [.38, 1.3], 47: [.44, 1.2], 48: [.5, 1.2], 50: [.58, 1.2], 42: [.72, 1.2], 44: [.72, 1.4], 46: [.72, 1.2], 49: [.7, 1.5], 57: [.27, 1.5], 51: [.25, 1.4], 53: [.25, 1.4], 59: [.2, 1.5], 55: [.6, 1.4], 52: [.18, 1.7], 39: [.5, 2], 54: [.6, 1.8], 56: [.42, 1.4] };

/** One room for the whole kit: the same walls for every drum, reached from a different spot. A feedback network of eight delays. */
const WALLS = [521, 617, 743, 859, 1013, 1151, 1327, 1543];
function room(l, r, dry, back, wet, t60 = .42) {
  const n = l.length, line = WALLS.map(w => new Float32Array(w)), g = WALLS.map(w => 10 ** (-3 * w / SR / t60)), lp = new Float32Array(8), s = new Float32Array(8), wait = Math.round((back + 1.9) / 343 * SR), pos = new Int32Array(8);
  for (let i = 0; i < n; i++) { const x = i >= wait ? dry[i - wait] || 0 : 0; let sum = 0; for (let k = 0; k < 8; k++) { lp[k] += (line[k][pos[k]] - lp[k]) * .52; s[k] = lp[k] * g[k]; sum += s[k]; }
    sum *= .25; for (let k = 0; k < 8; k++) { line[k][pos[k]] = s[k] - sum + x * (k & 1 ? -.5 : .5); if (++pos[k] === WALLS[k]) pos[k] = 0; } l[i] += (s[0] - s[2] + s[5] + s[7]) * wet; r[i] += (s[1] + s[3] - s[4] + s[6]) * wet; }
}

function acoustic(key, vel, variant = 0) {
  const v = clamp(vel / 127, .05, 1), [side, back] = PLACE[key]; let o;
  if (KIT[key]) { const r = rng(5000 + key + variant * 173); r.fixed = rng(4000 + key); r.loose = variant ? 1 : .001; o = buf(KIT[key][0]); KIT[key][1](o, r, v); }
  else { const d = drum(key, vel, variant); o = d.l.map((x, i) => x + d.r[i]); }                       // stick on rim, clap, tambourine and cowbell are the machine's, played in this room
  let pk = 0; for (const x of o) pk = Math.max(pk, Math.abs(x)); const g = dB(LEVEL[key]) / pk * .8, fade = Math.round(Math.min(.3, o.length / SR * .15) * SR); for (let i = 0; i < o.length; i++) o[i] *= g; for (let i = 0; i < fade; i++) o[o.length - 1 - i] *= i / fade;
  const n = o.length + Math.round(.45 * SR), l = new Float32Array(n), R = new Float32Array(n), gl = Math.cos(side * Math.PI / 2) * 1.2, gr = Math.sin(side * Math.PI / 2) * 1.2, late = Math.round((side - .5) * 22);   // two overheads: the nearer one hears it first
  for (let i = 0; i < o.length; i++) { l[i + Math.max(0, late)] += o[i] * gl; R[i + Math.max(0, -late)] += o[i] * gr; } room(l, R, o, back, .3); let top = 0; for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(l[i]), Math.abs(R[i]));
  if (top > .99) for (let i = 0; i < n; i++) { l[i] *= .99 / top; R[i] *= .99 / top; } const end = Math.round(.1 * SR); for (let i = 0; i < end; i++) { l[n - 1 - i] *= i / end; R[n - 1 - i] *= i / end; }
  return { l, r: R, release: 3, oneShot: true, choke: [42, 44, 46].includes(key) ? 1 : 0 };
}

/** A drummer's timing. Errors are not random: the snare sits late, the kick leans early, and the whole feel wanders slowly together. */
function drummer(seed, bpm) { const r = rng(seed), ms = bpm / 60000, own = { 35: -3, 36: -3, 37: 6, 38: 7, 40: 7, 42: 1, 46: 1 }; let w = 0; return (t, key) => { w = w * .94 + (r() - .5) * 2.4; return Math.max(0, t + (w + (own[key] || 0) + (r() - .5) * 2.5) * ms); }; }

return { acoustic };
})();
// ---- club.js
const { cycle, read, closing, hyper, pluck, acid, wire, crunch, gust, slide, MONOS } = (() => {
// Synths for dance tracks: a hard lead of detuned saws, a trance pluck, an electric guitar to be distorted by fx.js, noise for risers, and two synths that play one
// note at a time and slide (acid, wire). Like the older synths these are machines on purpose: the same note is the same sound every time. Only the guitar varies.


const M = 2048, tables = new Map();
/** One cycle of a saw or square wave with no harmonics above 17 kHz for notes up to f Hz. A few sizes serve all notes, so a slide only ever changes the top of the treble. */
function cycle(f, odd = false) {
  const i = Math.ceil(Math.log2(f / 20) * 3), id = i * 2 + odd; let t = tables.get(id); if (t) return t; t = new Float32Array(M + 1); const top = 17000 / (20 * 2 ** (i / 3));
  for (let h = 1; h <= Math.max(1, top) && h < M / 2; h += odd ? 2 : 1) for (let k = 0; k <= M; k++) t[k] += Math.sin(TAU * ((h * k) % M) / M) / h; tables.set(id, t); return t;
}
const read = (t, p) => { p = (p - Math.floor(p)) * M; const i = p | 0; return t[i] + (t[i + 1] - t[i]) * (p - i); };
/** A 24 dB lowpass whose cutoff moves: hzAt(seconds). res: 0 to 1, 1 is just short of whistling by itself. */
function closing(x, hzAt, res = 0) {
  const k = [1.85, 2 - 1.9 * res]; for (const kk of k) { let u = 0, v = 0; for (let a = 0; a < x.length; a += 16) { const g = Math.tan(Math.PI * clamp(hzAt(a / SR), 20, 18000) / SR), h = 1 / (1 + g * (g + kk)), z = Math.min(x.length, a + 16); for (let i = a; i < z; i++) { const hi = (x[i] - (g + kk) * u - v) * h, b = g * hi, bp = b + u, l = g * bp, lo = l + v; u = bp + b; v = lo + l; x[i] = lo; } } } return x;
}

/** How far the seven saws lie apart: uneven, so that their beats never line up. */
const APART = [-.11, -.0629, -.0195, 0, .0199, .0622, .1075], SEAT = [.1, .82, .3, .5, .7, .18, .9];
function hyper(key, vel) {
  const f = hz(key), v = vel / 127, r = rng(41000 + key), secs = 4, L = secs * SR, A = SR >> 1, n = A + L, l = new Float32Array(n), R = new Float32Array(n), wide = .2 * 2 ** (-(key - 60) / 60);
  const add = (freq, amp, seat) => { const c = Math.round(freq * secs), t = cycle(freq), p = r(), gl = amp * Math.sqrt(1 - seat), gr = amp * Math.sqrt(seat); for (let i = 0; i < n; i++) { const y = read(t, p + c * i / L); l[i] += y * gl; R[i] += y * gr; } };
  APART.forEach((d, i) => { add(f * (1 + d * wide), i === 3 ? 1.05 : .5, SEAT[i]); if (i % 2 && f < 2000) add(2 * f * (1 - d * wide * .8), .2, 1 - SEAT[i]); });
  // softer strokes are darker. The first moment is louder and brighter than the rest, which is what makes it hit
  const cut = lerp(3800, 15000, v ** 1.5); for (const b of [l, R]) { const dark = b.slice(); biquad(dark, 'lp', Math.max(cut * .5, f * 2), .6); biquad(b, 'lp', cut, .6); for (let i = 0; i < n; i++) { const s = i < A ? Math.exp(-i / SR / .075) : 0, m = .62 + .38 * s; b[i] = (b[i] * m + dark[i] * (1 - m)) * (1 + .45 * s) * Math.min(1, i / 60); } }
  return seam(l, R, A, .11);
}
/** Filters leave the two ends of a loop a hair apart: fade the last bit of the loop into what came just before it. */
function seam(l, r, A, release) { const W = 2048; for (const b of [l, r]) { const n = b.length; for (let i = 0; i < W; i++) { const u = (i + 1) / W; b[n - W + i] = b[n - W + i] * (1 - u) + b[A - W + i] * u; } } return { l, r, loop: [A, l.length], release }; }

function pluck(key, vel) {
  const f = hz(key), v = vel / 127, r = rng(42000 + key), l = buf(1.5), R = buf(1.5), t = cycle(f), up = cycle(f * 2);
  for (const [c, g, seat] of [[-12, .5, .2], [-5, .5, .75], [0, 1.3, .5], [5, .5, .25], [12, .5, .8]]) { const w = f * 2 ** (c / 1200) / SR, p = r(), q = r(); for (let i = 0; i < l.length; i++) { const y = (read(t, p + w * i) + .35 * read(up, q + 2 * w * i)) * g; l[i] += y * Math.sqrt(1 - seat); R[i] += y * Math.sqrt(seat); } }
  const top = lerp(2200, 11000, v), low = clamp(f * 1.6, 350, 2400); for (const b of [l, R]) { closing(b, s => low + (top - low) * Math.exp(-s / .085), .42); for (let i = 0; i < b.length; i++) b[i] *= Math.exp(-i / SR / .24) * Math.min(1, i / 50); }
  return { l, r: R, release: .16 };
}

/** The strings of an electric guitar as its pickup hears them, thin and clean: fx.js makes the noise. Below strength 75 the palm rests on the strings. */
function crunch(key, vel, take = 0) {
  const f = hz(key), v = vel / 127, r = rng(43000 + key + take * 977), mute = vel < 75, secs = mute ? .7 : clamp(7 * 2 ** (-(key - 40) / 30), 2.5, 7), l = buf(secs), T = mute ? .42 : secs * 1.3, hit = .13 + .035 * (r() - .5), B = 4e-5;
  together([l], () => { for (let h = 1; h * f < 7500; h++) { const fr = f * h * Math.sqrt(1 + B * h * h), a = Math.abs(Math.sin(Math.PI * h * hit)) * Math.abs(Math.sin(Math.PI * h * .19) + .15) / h ** .75 * 10 ** (gauss(r) * 1.6 / 20) / (1 + (fr / lerp(1800, 4200, v)) ** 2); ring(l, fr, a, T / (1 + (fr / (mute ? 420 : 1500)) ** 1.15), { rise: .0006, phase: h % 2 ? 0 : 1 }); ring(l, fr * 1.0006, a * .4, T * .8 / (1 + (fr / (mute ? 420 : 1500)) ** 1.15), { rise: .0006 }); } });
  const pick = noise(r, .03, .012); biquad(pick, 'bp', 2600, .6); mix(l, pick, .5); return { l, r: l.slice(), release: .06 };
}

/** Steady noise without end. fx.js moves a filter over it and the song a swell: risers, falls, breath between two parts. */
function gust(key) { const r = rng(44000 + key), A = 4096, l = new Float32Array(A + 5 * SR).map(() => gauss(r) * .3), R = l.map(() => gauss(r) * .3); for (const b of [l, R]) biquad(b, 'hp', 140, .7); return { ...seam(l, R, A, .06) }; }

// One note at a time. saws and squares: [cents, strength]. open: cutoff at rest in Hz at middle C, and how many octaves the envelope lifts it, softly and hard played.
// env: seconds it takes to close, hold: how much of it stays. glide: seconds, only between joined notes. vib: Hz, cents, seconds before it starts. dirt: into a tanh.
const MONO = {
  acid: { saws: [[0, 1]], squares: [], open: [260, 2.2, 4.1], env: [.24, .1], hold: 0, res: .86, follow: .35, glide: .035, dirt: 1.6, level: [.25, .9], release: .03 },
  wire: { saws: [[-8, .7], [0, 1], [9, .7]], squares: [[-1200, .35]], open: [1900, 1.2, 2.3], env: [.5, .5], hold: .45, res: .3, follow: .6, glide: .045, vib: [5.9, 26, .3], dirt: .9, level: [2.5, .8], release: .06 },
};
const MONOS = Object.keys(MONO);
/** notes [{ t, d, key, vel }] in seconds. A note that begins where the last one ends is slid to and does not start again. */
function slide(name, notes) {
  const P = MONO[name], last = notes.at(-1), n = Math.ceil((last.t + last.d + P.release * 3) * SR), x = new Float32Array(n), cut = new Float32Array((n >> 4) + 2), osc = [...P.saws.map(o => [...o, false]), ...P.squares.map(o => [...o, true])].map(([c, g, odd], i) => ({ w: 2 ** (c / 1200), g, odd, p: i * .37 % 1 }));
  let j = -1, pitch = notes[0].key, lift = 0, start = 0, amp = 0, long = 0, seen = null, T = []; const slur = 1 - Math.exp(-1 / (P.glide * SR / 3));
  for (let i = 0; i < n; i++) { const t = i / SR; while (j < notes.length - 1 && t >= notes[j + 1].t) { j++; const prev = notes[j - 1], joined = prev && notes[j].t - prev.t - prev.d < .006; long = t; if (!joined) { start = t; pitch = notes[j].key; lift = lerp(P.open[1], P.open[2], notes[j].vel / 127); } } if (j < 0) continue;
    const q = notes[j]; pitch += (q.key - pitch) * slur; const s = t - start, on = t < q.t + q.d; let bend = pitch; if (P.vib) bend += P.vib[1] / 100 * clamp((t - long - P.vib[2]) / .3, 0, 1) * Math.sin(TAU * P.vib[0] * (t - long)); const f = hz(bend); if (seen === null || Math.abs(bend - seen) > .9) { T = osc.map(o => cycle(f * o.w * 1.06, o.odd)); seen = bend; }
    if (!(i & 15)) cut[i >> 4] = P.open[0] * 2 ** ((pitch - 60) / 12 * P.follow + lift * (P.hold + (1 - P.hold) * Math.exp(-s / lerp(P.env[0], P.env[1], q.vel / 127))));
    const want = on ? P.level[1] + (1 - P.level[1]) * Math.exp(-s / P.level[0]) : 0; amp += (want - amp) * (on ? .012 : 1 - Math.exp(-1 / (P.release * SR / 4))); let y = 0; for (let k = 0; k < osc.length; k++) { const o = osc[k]; o.p += f * o.w / SR; if (o.p >= 1) o.p -= 1; y += read(T[k], o.p) * o.g; } x[i] = y * amp * .4; }
  closing(x, s => cut[Math.round(s * SR / 16)], P.res); for (let i = 0; i < n; i++) x[i] = Math.tanh(x[i] * P.dirt * 1.4) * .7; biquad(x, 'hp', P.vib ? 130 : 40, .7); for (let i = 0; i < 400; i++) x[n - 1 - i] *= i / 400; return { l: x, r: x.slice() };
}
const alone = name => (key, vel) => ({ ...slide(name, [{ t: 0, d: 2.4, key, vel }]), release: .05 });
const acid = alone('acid'), wire = alone('wire');

return { cycle, read, closing, hyper, pluck, acid, wire, crunch, gust, slide, MONOS };
})();
// ---- dance.js
const { dance } = (() => {
// A kit for dance tracks. Two drummers in one: a tight machine that is the same every time, and a "break" (kick 35, snare 40, hat 44, ride 53), which is the acoustic kit
// treated the way samplers treated old records: faster, squashed, gritty. For the friendlier drum machine see drums.js.




/** A sine whose pitch falls in two stages, a snap and a swoop. */
function drop(o, f, [snap, ts], [swoop, tw], t60, amp = 1) { let p = 0, a = amp; const g = 10 ** (-3 / (t60 * SR)); for (let i = 0; i < o.length; i++) { const t = i / SR; p += TAU * (f + snap * Math.exp(-t / ts) + swoop * Math.exp(-t / tw)) / SR; o[i] += Math.sin(p) * a; a *= g; } }
const press = (o, by) => { let pk = 0; for (const x of o) pk = Math.max(pk, Math.abs(x)); for (let i = 0; i < o.length; i++) o[i] = Math.tanh(o[i] / pk * by); }, burst = (o, r, t60, g, filters, opt) => { const x = noise(r, o.length / SR, t60, opt); for (const [t, f, q, a] of filters) biquad(x, t, f, q, a); mix(o, x, g); };
const HAT = [0, 0, [-40, .05], [-28, .06], [-14, .07], [-3, .07], [0, .06]], AIR = [0, 0, [-34, .2], [-22, .3], [-9, .42], [-2, .42], [0, .36]], CRASH = [0, [-30, .5], [-15, .9], [-8, 1.7], [-1, 2.1], [0, 2], [-3, 1.6]], RIDE = [0, 0, [-30, .5], [-20, .9], [-7, .9], [-2, .7], [0, .5]];
const metal = (o, r, t, lo, count, wash) => { bed(o, r, t, wash); plate(o, r, t, lo, count, .8); };
function tom(o, r, f) { drop(o, f, [f * 2.2, .006], [f * .9, .07], .62); burst(o, r, .12, .28, [['bp', 1400, .6]]); press(o, 1.5); }

const KIT = {
  36: [.5, (o, r, v) => { drop(o, 49, [1500, .0032], [150, .024], .46); burst(o, r, .012, .22 * v, [['hp', 2500, .7]]); press(o, 2.1); biquad(o, 'peak', 3200, .8, 3); biquad(o, 'peak', 260, .9, -4); }],
  38: [.5, (o, r, v) => { drop(o, 196, [500, .004], [70, .02], .16, .8); ring(o, 331, .35, .1); burst(o, r, .26, .8 * (.6 + .4 * v), [['hp', 1100, .7], ['peak', 4600, .6, 5]]); clap(o, r, .6); press(o, 1.8); }],
  39: [.6, (o, r) => { clap(o, r, 1); press(o, 1.3); }],
  37: [.15, (o, r) => { ring(o, 1720, 1, .05); ring(o, 820, .7, .04); burst(o, r, .02, .5, [['hp', 2000, .7]]); }],
  42: [.16, (o, r) => metal(o, r, HAT, 3200, 120, .7)], 46: [.7, (o, r) => metal(o, r, AIR, 2600, 160, .7)], 54: [.2, (o, r) => { burst(o, r, .09, 1, [['hp', 5200, .8], ['peak', 8000, 1, 4]], { rise: .012 }); }],
  49: [3.6, (o, r) => metal(o, r, CRASH, 420, 340, .75)], 51: [1.6, (o, r) => { metal(o, r, RIDE, 1200, 200, .4); for (const [f, a] of [[3120, .1], [4480, .08], [5790, .06]]) ring(o, f, a, .5); }],
  56: [.3, (o, r) => { for (const f of [562, 845]) for (let h = 1; h < 12; h += 2) ring(o, f * h, 1 / h, .22 / h ** .4); biquad(o, 'bp', 1100, .5); }],
  // the end of a build: a sub falling away under a wave of noise that closes
  57: [3.9, (o, r) => { drop(o, 29, [240, .012], [62, .45], 2.6, 1); const x = noise(r, 3.9, 3); let y = 0, z = 0; for (let i = 0; i < x.length; i++) { const c = 1 - Math.exp(-TAU * (180 + 9000 * Math.exp(-i / SR / .28)) / SR); y += (x[i] - y) * c; z += (y - z) * c; o[i] += z * .9; } const c = buf(3.9); metal(c, r, CRASH, 420, 260, .6); mix(o, c, .35); press(o, 1.4); }],
  // a crash played backwards, 1.8 s long: start it that much before the beat it should land on
  55: [1.85, (o, r) => { const c = buf(1.8); metal(c, r, CRASH.map(b => b && [b[0], b[1] * .8]), 420, 300, .75); for (let i = 0; i < c.length; i++) o[i] = c[c.length - 1 - i] * Math.min(1, i / 9000); }],
  52: [.5, (o, r) => { drop(o, 180, [5200, .035], [0, 1], .3, .8); burst(o, r, .2, .3, [['hp', 3000, .7]]); press(o, 1.4); }],   // a zap
  59: [1.2, (o, r) => { metal(o, r, RIDE, 1700, 160, .5); }],
  41: [.8, (o, r) => tom(o, r, 72)], 43: [.8, (o, r) => tom(o, r, 88)], 45: [.75, (o, r) => tom(o, r, 108)], 47: [.7, (o, r) => tom(o, r, 134)], 48: [.65, (o, r) => tom(o, r, 164)], 50: [.6, (o, r) => tom(o, r, 200)],
};
function clap(o, r, g) { const f = [['hp', 700, .7], ['peak', 1250, 1.1, 9], ['lp', 9000, .7]]; for (const at of [0, .0105, .0205]) burst(o, r, .02, g * .8, f, { at }); burst(o, r, .26, g * .55, f, { at: .03 }); }
/** [which acoustic piece, how much faster, how squashed, treble limit, seconds, how even in level] */
const BREAK = { 35: [36, 1.12, 2.2, 7000, .32], 40: [38, 1.17, 3, 11000, .42], 44: [42, 1.1, 1.6, 12000, .3, .2], 53: [51, 1.1, 1.6, 11000, 1.6, .25] };
const LEVEL = { 35: -1, 36: 0, 37: -9, 38: -2, 39: -6, 40: -2, 41: -3, 42: -14, 43: -3, 44: -14, 45: -3, 46: -11, 47: -3, 48: -3, 49: -7, 50: -3, 51: -13, 52: -9, 53: -13, 54: -15, 55: -9, 56: -11, 57: -1, 59: -14 };
const PAN = { 41: .7, 43: .62, 45: .55, 47: .45, 48: .38, 50: .3, 42: .56, 46: .56, 54: .3, 49: .36, 51: .64, 59: .36, 55: .4, 52: .5 };

function dance(key, vel, variant = 0) {
  const v = vel / 127, br = BREAK[key]; let l, r;
  if (br) {
    const [from, fast, by, top, secs, even = .55] = br, a = acoustic(from, vel, variant), n = Math.round(secs * SR); [l, r] = [a.l, a.r].map(x => { const o = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i * fast, k = p | 0; o[i] = (x[k] || 0) + ((x[k + 1] || 0) - (x[k] || 0)) * (p - k); } return o; });
    let pk = 0; for (const o of [l, r]) for (const x of o) pk = Math.max(pk, Math.abs(x)); for (const o of [l, r]) { let e = 0; for (let i = 0; i < n; i++) { const x = o[i] / pk; e = Math.max(Math.abs(x), e * .9994); o[i] = Math.tanh(x / Math.max(.16, e) ** even * by); } biquad(o, 'lp', top, .8); biquad(o, 'hp', 60, .7); for (let i = 0; i < n; i++) o[i] = Math.round(o[i] * 700) / 700 * (1 - (i / n) ** 3); }
  } else { const [secs, make] = KIT[key], o = buf(secs), rr = rng(46000 + key); rr.fixed = rng(47000 + key); rr.loose = 0; make(o, rr, v); if (v < .75) biquad(o, 'lp', 4000 + 17000 * v, .6); const p = PAN[key] ?? .5; l = o.map(x => x * Math.sqrt(1 - p) * 1.18); r = o.map(x => x * Math.sqrt(p) * 1.18); }
  let pk = 0; for (const o of [l, r]) for (const x of o) pk = Math.max(pk, Math.abs(x)); const g = dB(LEVEL[key]) * .84 / pk, n = l.length, fade = Math.round(Math.min(.2, n / SR * .15) * SR); for (const o of [l, r]) for (let i = 0; i < n; i++) o[i] *= g * clamp((n - 1 - i) / fade, 0, 1);
  return { l, r, release: 3, oneShot: true, choke: [42, 44, 46].includes(key) ? 2 : 0 };
}

return { dance };
})();
// ---- station.js
const { dulcimer, fantasy, halo, crystal, brass, hands, HAND_KEYS } = (() => {
// The keyboards every studio had around 2000: bright, wide, a little glassy. A hammered dulcimer, two pads, a crystal bell, synth brass, and a table of hand percussion.





/** A hammered dulcimer: two light wooden hammers on courses of steel strings, with nothing to damp them. touch: how long the push on the string lasts, in seconds. A hammer rests there for 2 to 4 ms, most of it hardly pressing. The longer, the rounder the treble. */
let board; function struck(key, vel, take, { touch, hit, sharp, fade, courses, knock }) {
  const r = rng(58000 + key), q = rng(58500 + key * 8 + take), hand = a => take ? gauss(q) * a : 0, f0 = hz(key), v = vel / 127, T = clamp(4.6 * 2 ** (-(key - 60) / 20), .9, 7.5) * fade, secs = clamp(T, 1.4, 6), l = buf(secs), R = buf(secs), B = 9e-5 * 2 ** ((key - 60) / 14), rest = touch * (1.35 - .6 * v) * 2 ** (-(key - 66) / 30), place = hit + hand(.006);
  together([l, R], () => { for (let h = 1; h < 50; h++) { const f = f0 * h * Math.sqrt((1 + B * h * h) / (1 + B)); if (f > 13000) break; const x = f * rest, push = (1 + (1.25 * x) ** 2) ** -.55;   // not the textbook half-sine push: its notch near 2 kHz makes every note say "all"
    const a = Math.max(.06, Math.abs(Math.sin(Math.PI * h * place))) * push / h ** .35 / Math.sqrt(1 + (170 / f) ** 2) * dB(gauss(r) * 2.6 + hand(1.2)) * sharp ** Math.log2(h); if (a < 1e-4) continue; const t = 1 / (1 / T + 1.1 * (f / 3000) ** 1.4) * (.75 + .5 * r());
    for (let s = 0; s < courses; s++) { const c = s ? gauss(r) * .55 + (s % 2 ? .5 : -.5) : 0, g = a * (s ? .55 : 1), pan = clamp(.5 + (key - 72) * .006 + (r() - .5) * .35, .12, .88), p = r() * .5; ring(l, f * 2 ** (c / 1200), g * Math.sqrt(1 - pan), s ? t * 1.5 : t, { phase: p, rise: rest * .3 }); ring(R, f * 2 ** (c / 1200), g * Math.sqrt(pan), s ? t * 1.5 : t, { phase: p + (r() - .5) * .8, rise: rest * .3 }); } } });
  const k = noise(q, .16, .05, { rise: .0008 }); for (const [f, w, g] of [[205, 4, 8], [330, 5, 7], [610, 5, 5], [1080, 4, 4]]) biquad(k, 'peak', f, w, g); biquad(k, 'lp', 1500 + 2600 * v, .7); biquad(k, 'hp', 120, .7); mix(l, k, knock * (.4 + v)); mix(R, k, knock * .9 * (.4 + v));
  resound(board ||= body(233, [[700, .16, .5], [2500, .11, .7], [16000, .06, .6]], 180), [l, R]); return { l, r: R, release: 1.5 };
}
const PLUCKED = { touch: .0007, hit: .27, sharp: .86, fade: .85, courses: 2, knock: .13 };
function dulcimer(key, vel) { const root = Math.round((key - 2) / 5) * 5 + 2, fast = 2 ** ((key - root) / 12), o = struck(root, vel > 80 ? 110 : 70, 0, { ...PLUCKED, touch: .0008, hit: .18, sharp: .97, knock: .2 }), n = Math.floor(o.l.length / fast) - 2, at = x => { const y = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i * fast, k = p | 0; y[i] = x[k] + (x[k + 1] - x[k]) * (p - k); } biquad(y, 'lp', 13500, .8); return y; }; return { l: at(o.l), r: at(o.r), release: 1.2 }; }

/** One more turn of the loop in front of it, so that something can ring over the pad for as long as that. */
function longer({ l, r, loop: [A, n] }) { const add = b => { const o = new Float32Array(2 * n - A); o.set(b); o.set(b.subarray(A), n); return o; }; return { l: add(l), r: add(r), loop: [n, 2 * n - A] }; }
const glass = (l, R, f, g, t, r) => together([l, R], () => { for (const [q, a, k] of [[1, 1, 1], [2, .3, .7], [3.53, .55, .5], [5.93, .3, .3], [8.21, .2, .2], [11.4, .1, .12]]) for (const [o, c] of [[l, -2.5], [R, 2.5]]) ring(o, f * q * 2 ** (c / 1200), g * a, t * k, { phase: r() * TAU, rise: .0015 }); });
/** A bell on top, a warm pad underneath. */
function fantasy(key, vel) {
  const f = hz(key), v = vel / 127, r = rng(52000 + key), warm = c => harmonics(f, (h, fr) => (h % 2 ? 1 : .6) / h ** 1.05 / (1 + (fr / c) ** 2), 9000);
  const p = longer(ensemble(key, { seed: 52000 + key, voices: 8, spread: 7, vibHz: [.6, 1.1], vib: 5, drift: 2.5, attack: .28, width: 1.25, secs: 4, amps: () => warm(lerp(1300, 2600, v)), soft: () => warm(700) })), n = p.loop[0], l = p.l.subarray(0, n), R = p.r.subarray(0, n); glass(l, R, f * 2, 1.5 * (.4 + v), clamp(3.6 * 2 ** (-(key - 60) / 24), 1, 4), r); return { ...p, release: .7 };
}
/** Voices, strings and air, always slowly turning. */
function halo(key, vel) {
  const f = hz(key), v = vel / 127, open = (c, a) => harmonics(f, (h, fr) => h ** -.75 * (.4 + a * bump(fr, 780, 240) + .7 * a * bump(fr, 1180, 300) + .55 * bump(fr, 2900, 700) + .5 * bump(fr, 6200, 2200)) / (1 + (fr / c) ** 3), 14000);
  const p = ensemble(key, { seed: 53000 + key, voices: 14, spread: 9, vibHz: [.4, 5], vib: 7, drift: 5, attack: .55, width: 1.3, secs: 5, amps: (r, k) => open(lerp(3800, 7500, v), k % 2 ? 1.6 : .3), soft: (r, k) => open(1600, k % 2 ? 1.6 : .3), breath: { level: .035, filters: [['hp', 3500, .7], ['lp', 11000, .7]] } });
  const L = p.loop[1] - p.loop[0]; for (const [b, z] of [[p.l, 0], [p.r, 1.9]]) { const turn = (w, q) => [Math.sin(q), Math.cos(q), Math.sin(w), Math.cos(w)]; let [s, c, sw, cw] = turn(TAU * 2 / L, z), [u, v, uw, vw] = turn(TAU * 5 / L, z * 2); for (let i = 0; i < b.length; i++) { b[i] *= 1 + .16 * s + .08 * u; let t = s * cw + c * sw; c = c * cw - s * sw; s = t; t = u * vw + v * uw; v = v * vw - u * uw; u = t; } } return { ...p, release: .9 };
}
function crystal(key, vel) { const r = rng(54000 + key), v = vel / 127, l = buf(3.2), R = buf(3.2), f = hz(key); glass(l, R, f, .6 + .4 * v, clamp(3.4 * 2 ** (-(key - 72) / 20), .7, 4), r); for (const [o, s] of [[l, 1], [R, -1]]) ring(o, f * 4.01 * 2 ** (s * 4 / 1200), .3 * v, .5, { rise: .001 }); const t = noise(r, .02, .006); biquad(t, 'hp', 5000, .7); mix(l, t, .3 * v); mix(R, t, .3 * v); return { l, r: R, release: .8 }; }

/** Brass without the beating of detuned copies. players: each wanders by itself, a few cents and never in circles. wood: a little of the bell's own colour. */
function horns(key, vel, { players, stray, air, attack }) {
  const f = hz(key), v = vel / 127, r = rng(59000 + key), n = 3 * SR, l = new Float32Array(n), R = new Float32Array(n), t = cycle(f * 1.03);
  for (let k = 0; k < players; k++) { const seat = players > 1 ? .2 + .6 * k / (players - 1) : .5, late = k * .004 * r() * SR, g = 1 / Math.sqrt(players); let p = r(), w = 0, z = 0; for (let i = 0; i < n; i++) { if (!(i & 63)) { w += (r() - .5) * .5 - w * .012; z += (w - z) * .05; } const s = i - late; if (s < 0) continue; p += f / SR * 2 ** ((z * stray - 45 * Math.exp(-s / SR / attack)) / 1200); const y = read(t, p) * g * Math.min(1, s / 300); l[i] += y * Math.sqrt(1 - seat); R[i] += y * Math.sqrt(seat); } }
  const top = lerp(1900, 6800, v); for (const b of [l, R]) { closing(b, s => f * .8 + top * (s < attack * 2 ? (s / attack / 2) ** .8 : .5 + .5 * Math.exp(-(s - attack * 2) / .22)), .08); biquad(b, 'peak', 1250, .9, 3.5); if (air) { const x = noise(r, .3, .12, { rise: .004 }); biquad(x, 'bp', 2200, .6); mix(b, x, air); } for (let i = 0; i < n; i++) b[i] *= Math.min(1, (n - i) / 9000); } return { l, r: R, release: .12 };
}
/** Synth brass for stabs. One oscillator: several detuned ones beat against each other and sound flanged. */
const brass = (key, vel) => horns(key, vel, { players: 1, stray: 2, air: 0, attack: .018 });

const skin = (o, r, f, t, slap) => { ring(o, f, 1, t, { rise: .0006 }); ring(o, f * 1.02, .4, t * .4); ring(o, f * 1.59, .32, t * .45); ring(o, f * 2.3, .2, t * .3); ring(o, f * 3.1, .1, t * .2); const n = noise(r, .05, .018); biquad(n, 'bp', slap ? 2600 : 1100, .7); mix(o, n, slap ? 1.1 : .5); }, bar = (o, f, g, t, at = 0) => { ring(o, f, g, t, { at }); ring(o, f * 2.756, g * .4, t * .5, { at }); ring(o, f * 5.4, g * .15, t * .25, { at }); };
const JINGLE = [0, 0, 0, [-34, .2], [-12, .22], [-2, .24], [0, .22]], BEADS = [0, 0, 0, [-30, .1], [-9, .1], [0, .1], [-3, .09]];
const chimes = down => (l, r, R) => { const n = 32; for (let i = 0; i < n; i++) { const u = down ? i / n : 1 - i / n, f = 6200 * 2 ** (-u * 1.75) * (1 + .012 * gauss(r)), at = (i + .5 * r()) * .042 * (1 + .5 * i / n), g = (.6 + .5 * r()) * .5, p = .15 + .7 * u; bar(l, f, g * Math.sqrt(1 - p), 2.4 - u * .3, at); bar(R, f, g * Math.sqrt(p), 2.4 - u * .3, at); } };
/** key: [seconds, make(left, random, right), level dB, seat 0..1]. A piece that fills only the left buffer is panned to its seat. */
const HANDS = {
  54: [.5, (o, r) => { bed(o, r, JINGLE, .8); bed(o, r, JINGLE, .35, { at: .018 }); plate(o, r, JINGLE, 4600, 60, 1); }, -11, .62], 70: [.18, (o, r) => bed(o, r, BEADS, 1, { rise: .016 }), -13, .32], 82: [.2, (o, r) => { bed(o, r, BEADS, .6, { rise: .02 }); bed(o, r, BEADS, 1, { at: .045, rise: .004 }); }, -13, .32],
  60: [.4, (o, r) => skin(o, r, 392, .22), -6, .6], 61: [.45, (o, r) => skin(o, r, 294, .26), -6, .66], 62: [.3, (o, r) => skin(o, r, 262, .1, true), -5, .4], 63: [.7, (o, r) => skin(o, r, 247, .42), -5, .4], 64: [.8, (o, r) => skin(o, r, 175, .5), -4, .34],
  65: [.9, (o, r) => { skin(o, r, 415, .45, true); bar(o, 1240, .2, .25); }, -6, .3], 66: [1, (o, r) => { skin(o, r, 311, .55, true); bar(o, 930, .2, .28); }, -6, .36], 75: [.2, o => bar(o, 2450, 1, .09), -9, .55], 76: [.2, o => { ring(o, 1180, 1, .08); ring(o, 2120, .4, .05); }, -8, .58], 77: [.25, o => { ring(o, 790, 1, .1); ring(o, 1480, .4, .06); }, -8, .46],
  81: [2.6, o => { for (const [f, a] of [[3860, .5], [5230, 1], [7480, .7], [9900, .5], [12400, .3]]) ring(o, f, a, 2.4); }, -14, .7], 83: [1, (o, r) => { for (const at of [0, .03, .07]) for (let i = 0; i < 9; i++) ring(o, 5200 * (1 + i * .13 + .02 * r()), .3, .4, { at }); }, -15, .64], 84: [3.9, chimes(true), -9], 85: [3.9, chimes(false), -9],
};
const HAND_KEYS = Object.keys(HANDS).map(Number);
function hands(key, vel, variant = 0) {
  const [secs, make, level, seat] = HANDS[key], r = rng(56000 + key + variant * 131), v = vel / 127, o = buf(secs), R = buf(secs); r.fixed = rng(57000 + key); r.loose = variant ? 1 : 0; make(o, r, R); let l = o, rr = R; if (seat !== undefined) { l = o.map(x => x * Math.sqrt(1 - seat) * 1.18); rr = o.map(x => x * Math.sqrt(seat) * 1.18); }
  let pk = 0; for (const b of [l, rr]) { if (v < .75) biquad(b, 'lp', 3000 + 18000 * v, .6); for (const x of b) pk = Math.max(pk, Math.abs(x)); } const g = dB(level) * .84 / pk, n = o.length, fade = Math.round(Math.min(.3, secs * .15) * SR); for (const b of [l, rr]) for (let i = 0; i < n; i++) b[i] *= g * clamp((n - 1 - i) / fade, 0, 1); return { l, r: rr, release: 3, oneShot: true, choke: 0 };
}

return { dulcimer, fantasy, halo, crystal, brass, hands, HAND_KEYS };
})();
// ---- plan.js
const { TUNE_POP, smooth, plan, TUNE } = (() => {
// What to sing and when, shared by both singing engines: phonemes in, smooth control tracks out.
// Phoneme names are ARPABET. Nothing in this file makes a sound.


// Vowels: first three resonances in Hz. A second row is where a diphthong ends up.
const VOWELS = {
  IY: [[290, 2230, 2950]], IH: [[400, 1920, 2560]], EH: [[550, 1770, 2490]], AE: [[690, 1660, 2430]], AA: [[740, 1110, 2450]], AO: [[570, 850, 2430]], AH: [[620, 1200, 2480]], UH: [[450, 1050, 2300]], UW: [[310, 900, 2230]], ER: [[480, 1290, 1650]],
  a: [[740, 1230, 2520]], i: [[300, 2220, 2980]], u: [[340, 1230, 2260]], e: [[490, 1880, 2520]], o: [[480, 860, 2450]],                                  // the five Japanese vowels
  EY: [[500, 1900, 2560], [310, 2250, 2900]], AY: [[730, 1180, 2480], [350, 2120, 2700]], OW: [[540, 930, 2350], [350, 780, 2280]],
};
// Consonants. F: resonances. av: voicing. f: noise level in each band of BANDS (see hiss.js). d: seconds.
const C = {
  W: { F: [300, 620, 2200], av: .62, d: .075 }, Y: { F: [270, 2200, 3000], av: .6, d: .075 }, R: { F: [330, 1100, 1480], av: .7, d: .085, cd: .13 }, L: { F: [350, 1080, 2800], av: .6, d: .075, cd: .115, coda: [450, 800, 2650] },
  M: { F: [460, 1080, 2150], av: .5, d: .09, cd: .1, nas: 1, z: 750 }, N: { F: [460, 1550, 2550], av: .5, d: .08, cd: .095, nas: 1, z: 1700 },
  F: { F: [340, 1100, 2100], f: [.07, .08, .08, .1, .14, .17], d: .11 }, V: { F: [250, 1100, 2100], av: .26, f: [.03, .03, .03, .04, .05, .06], d: .07 }, DH: { F: [280, 1350, 2540], av: .24, f: [.02, .03, .03, .04, .06, .08], d: .05 },
  TH: { F: [320, 1300, 2540], f: [.05, .06, .06, .08, .12, .14], d: .1 },
  S: { F: [320, 1450, 2550], f: [0, 0, .01, .05, .38, .85], d: .125 }, Z: { F: [260, 1500, 2550], av: .2, f: [0, 0, .01, .04, .26, .6], d: .11 }, SH: { F: [320, 1850, 2700], f: [0, .02, .3, .62, .38, .16], d: .12 },
  HH: { asp: .8, d: .075 },
  P: { F: [350, 900, 2100], stop: 1, f: [.4, .12, .05, .04, .03, .02] }, T: { F: [350, 1700, 2650], stop: 1, f: [0, .03, .1, .3, .6, .55] }, K: { F: [320, 0, 0], stop: 1, f: [0, .6, .95, .22, .09, .05] },
  B: { F: [220, 900, 2100], stop: 2, f: [.22, .06, .03, .02, .02, .01] }, D: { F: [230, 1700, 2650], stop: 2, f: [0, .02, .06, .16, .3, .22] }, G: { F: [230, 0, 0], stop: 2, f: [0, .35, .3, .06, .03, .02] },
  CH: { F: [330, 1850, 2700], stop: 1, after: 'SH', d: .06 }, TS: { F: [330, 1500, 2600], stop: 1, after: 'S', d: .06 }, DX: { F: [330, 1500, 2450], av: .3, d: .036 }, Q: { F: [350, 1700, 2650], d: .11 },   // DX: the Japanese r, one flick of the tongue. Q: a held consonant, as in natte
  JH: { F: [260, 1850, 2700], stop: 2, after: 'ZH' }, ZH: { F: [280, 1850, 2700], av: .25, f: [0, .02, .2, .42, .25, .1], d: .07 },
};

/** Balance between the parts of speech, as multipliers. Found by tools/tune.py, which asks a speech recognizer. */
const TUNE = { closure: 1.13, puff: 1.01, puffLen: .8, burst: 1.11, hissLen: .87, softLen: .68, hiss: 1.07, sh: .94, f: .86, buzz: .73, soft: 1.06, nasal: 1.18, glide: 1.66, upper: .85, tilt: .94, even: .87 };

/** The same for the pulse voice. */
const TUNE_POP = { ...TUNE, glide: 1.3 };

/** Turn a phoneme into one or more timed pieces. near = the vowel it leans on. */
function pieces(TUNE, ph, near, { coda = false, prev } = {}) {
  const c = C[ph]; if (!c) throw Error('unknown phoneme ' + ph);
  if (ph === 'HH') return [{ d: c.d, F: near, asp: c.asp * TUNE.puff }];
  if (!c.stop) return [{ d: (coda ? c.cd || c.d * 1.15 : c.d) * (c.f ? TUNE.hissLen : TUNE.softLen), F: coda && c.coda || c.F, av: (c.av || 0) * (c.f ? TUNE.buzz : c.nas ? TUNE.nasal : TUNE.soft), f: c.f && c.f.map(x => x * TUNE[ph === 'S' || ph === 'Z' ? 'hiss' : ph === 'SH' || ph === 'ZH' ? 'sh' : 'f']), nas: c.nas, z: c.z, hiss: !!c.f }];
  const F = c.F[1] ? c.F : near[1] > 1500 ? [c.F[0], 2250, 2700] : [c.F[0], lerp(near[1], 1500, .4), 2300];      // k and g are made wherever the tongue already is
  const f = F !== c.F && c.f ? (near[1] > 1500 ? [0, .12, .95, .5, .12, .05] : c.f).map(x => x * (c.stop === 2 ? .6 : 1)) : c.f, hit = f && f.map(x => x * TUNE.burst);
  if (c.stop === 2) return [{ d: (coda ? .055 : .05) * TUNE.closure, F, av: .09 }, ...(c.after ? pieces(TUNE, c.after, near) : [{ d: .011, F, av: coda ? 0 : .25, f: hit }])];
  if (c.after) return [{ d: .05 * TUNE.closure, F }, ...pieces(TUNE, c.after, near).map(s => ({ ...s, d: c.d }))];
  const out = [{ d: (coda ? .055 : .06) * TUNE.closure, F }, { d: ph === 'K' ? .022 : .014, F, f: hit }]; if (prev !== 'S') out.push({ d: (coda ? .035 : .05) * TUNE.puffLen, F: F.map((x, i) => lerp(x, near[i], coda ? .2 : .6)), asp: (coda ? .25 : .8) * TUNE.puff }); return out;
}

const smooth = (x, ms) => { const h = Math.max(1, Math.round(ms / 2)), w = Array.from({ length: 2 * h + 1 }, (_, i) => .5 + .5 * Math.cos(Math.PI * (i - h) / (h + 1))), s = w.reduce((a, b) => a + b), n = x.length, o = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = 0; for (let j = -h; j <= h; j++) v += x[clamp(i + j, 0, n - 1)] * w[j + h]; o[i] = v / s; } return o; };

/** Pitch habits. w: how fast it moves between notes. lead: how early it sets off. scoop: semitones below the first note of a phrase.
 *  live: 0 to 1 and up, how much of a real phrase there is in it, by tools/phrases.py: no two notes start, sit, swell or shake alike, high notes are louder, phrases sink,
 *  consonants tug at the pitch and vowels lean on their neighbours. long: seconds a note must last to get vibrato. sloppy: seconds of bad timing, for a second take.
 *  steady: 0 to 1, how much of that loudness a studio evens out again. The effort stays audible, as brightness (push in pulse-voice.js). */
const HUMAN = { w: 30, z: .68, lead: .065, scoop: 1.2, depth: .42, delay: .28, grow: .45, rate: 5.35, drift: 1 };

/** What makes each note of a phrase its own. Measured on nine singers with tools/phrases.py. */
function alive(P, live, hb, r) {
  const g = () => clamp(gauss(r), -2, 2); for (let i = 0; i < P.length; i++) { let b = i; while (b < P.length - 1 && P[b + 1].t - P[b].t - P[b].d < .02) b++; const from = P[i].t, len = P[b].t + P[b].d - from, mean = P.slice(i, b + 1).reduce((s, n) => s + n.key, 0) / (b - i + 1), sink = .7 + .6 * r();
    for (let j = i; j <= b; j++) { const n = P[j]; n.lift = clamp((n.key - mean) * .28, -2.5, 2.5) + g() * .9 + (n.d < .22 ? -1.2 : 0) + sink * (1 - 2.4 * (n.t - from) / Math.max(1, len)) * Math.min(1, len / 2); n.sit = g() * .03 * live; if (j > i) { const k = lerp(1, clamp(P[j - 1].d / .36, hb.haste ?? .58, 1), Math.min(1, live)); n.on = n.on.map(s => ({ ...s, d: s.d * k })); n.onD *= k; }   // in fast singing the consonants hurry, not the vowels
      n.shake = 1 + g() * .22 * live; n.quick = g() * .28 * live; n.scoop = hb.scoop * (.35 + .75 * r()) - .25 * r() * live;
      const open = 1 + g() * .035 * live, near = P[j - 1] && j > i ? P[j - 1].vow.at(-1) : null; n.vow = n.vow.map((F, q) => [F[0] * open, F[1] * (1 + g() * .02 * live), F[2]].map((x, k) => near && !q && n.vow.length === 1 && n.d < .3 ? lerp(x, near[k], .1 * live) : x)); }
    i = b; }
  if (hb.sloppy) P.forEach((n, i) => { const by = clamp(g() * hb.sloppy, -.03, .03); const o = P[i - 1], joined = o && n.t - o.t - o.d < .02; n.t = Math.max(o ? o.t + .1 : 0, n.t + by); if (joined) o.d = n.t - o.t; });
}

/**
 * notes: [{ ph: 'D EY', key, t, d }], t and d in seconds; the VOWEL lands on t, consonants come before it.
 * Returns control tracks with one value per millisecond, plus the timeline of sounds.
 */
function plan(notes, { vibrato = 1, seed = 3, habits = {}, tune = TUNE, vowels = {} } = {}) {
  const V = { ...VOWELS, ...vowels };
  const r = rng(seed), hb = { ...HUMAN, ...habits }, isV = p => p in V, segs = [];
  const parsed = notes.map(n => { const p = n.ph.split(' '), i = p.findIndex(isV); if (i < 0) throw Error('no vowel in ' + n.ph); const vow = V[p[i]], on = [], co = []; p.slice(0, i).forEach((c, j) => { const nx = C[p[j + 1]]; on.push(...pieces(tune, c, j + 1 < i && nx.F && !nx.f && !nx.stop ? nx.F : vow[0], { prev: p[j - 1] })); }); p.slice(i + 1).forEach(c => co.push(...pieces(tune, c, vow.at(-1), { coda: true }))); const sum = a => a.reduce((s, x) => s + x.d, 0); return { ...n, vow, on, co, onD: sum(on), coD: sum(co) }; });
  const live = hb.live || 0, own = rng(seed + 900); if (live) alive(parsed, live, hb, own);
  parsed.forEach((n, i) => {
    const nx = parsed[i + 1], end = Math.min(n.t + n.d, nx ? nx.t - nx.onD : 1e9), room = end - n.t, k = Math.min(1, room * .55 / (n.coD || 1)); let t = n.t - n.onD; n.on0 = t; n.end = end;
    n.legato = !!nx && nx.t - (n.t + n.d) < .02; n.first = !i || !parsed[i - 1].legato;
    for (const s of n.on) { segs.push({ ...s, t0: t, t1: t += s.d }); } segs.push({ t0: n.t, t1: t = end - n.coD * k, vow: n.vow, F: n.vow[0], av: 1, note: n }); for (const s of n.co) segs.push({ ...s, t0: t, t1: t += s.d * k });
  });
  const pad = .35, N = Math.ceil((segs.at(-1).t1 + .4) * 1000), tr = () => new Float32Array(N), F1 = tr(), F2 = tr(), F3 = tr(), av = tr(), asp = tr(), nas = tr(), zf = tr(), fr = Array.from({ length: 6 }, tr), gain = tr(), eased = tr();

  const pull = tr(); if (live) for (const s of segs) if (!s.vow) { const by = s.asp || s.f && !s.av ? .12 : s.nas || s.av > .5 ? -.08 : -.38; for (let i = Math.max(0, Math.round(s.t0 * 1000)); i < s.t1 * 1000; i++) pull[i] = by * live; }   // B D G Z pull the pitch down for a moment, S and T let it jump
  let q = 0; for (let i = 0; i < N; i++) {
    const t = i / 1000; while (q < segs.length - 1 && t >= segs[q + 1].t0) q++; const s = segs[q], on = t >= s.t0 && t < s.t1; let F = s.F;
    if (s.vow && s.vow[1]) { const len = s.t1 - s.t0, g = Math.min(.24, len * .5), u = clamp((t - (s.t1 - g)) / g, 0, 1); F = F.map((x, j) => lerp(x, s.vow[1][j], u * u * (3 - 2 * u))); }   // hold the first half, turn late, as singers do
    F1[i] = F[0]; F2[i] = F[1]; F3[i] = F[2]; zf[i] = s.nas ? s.z : 1000; if (!on) continue;
    av[i] = s.av || 0; asp[i] = s.asp || 0; nas[i] = s.nas ? 1 : 0; if (s.f) { const L = s.t1 - s.t0, u = Math.max(0, Math.min(1, (t - s.t0) / Math.min(.055, L * .5), (s.t1 - t) / Math.min(.04, L * .45))), e = s.hiss ? u * u * (3 - 2 * u) : 1.35 * Math.exp(-(t - s.t0) / (L * .6));   // hiss swells and fades; a burst is all attack
      s.f.forEach((x, j) => { fr[j][i] = x * e; }); }
  }
  const sF = [smooth(F1, 52 * tune.glide), smooth(F2, 62 * tune.glide), smooth(F3, 62 * tune.glide)], sA = smooth(av, 16), sH = smooth(asp, 22), sN = smooth(nas, 45), sZ = smooth(zf, 40), sR = fr.map(x => smooth(x, 5));

  // ---- pitch: a springy glide between notes, vibrato that arrives late, and a little human drift
  const pitch = tr(), vib = tr(); { let j = 0, y = parsed[0].key - (parsed[0].scoop ?? hb.scoop), v = 0; const { w, z } = hb, tug = live && smooth(Float32Array.from({ length: N }, (_, i) => pull[i] || 0), 40); let ph = live ? own() * TAU : 0, d1 = 0, d2 = 0;
    for (let i = 0; i < N; i++) { const t = i / 1000; while (j < parsed.length - 1 && t >= parsed[j + 1].t - (parsed[j + 1].first ? parsed[j + 1].onD + .02 : hb.lead)) { j++; if (parsed[j].first) { y = parsed[j].key - (parsed[j].scoop ?? hb.scoop); v = 0; } }
      const n = parsed[j]; v += (w * w * (n.key + (n.sit || 0) - y) - 2 * z * w * v) / 1000; y += v / 1000; const into = t - n.t, left = n.end - t, dep = n.d > (hb.long ?? .55) ? hb.depth * (n.shake ?? 1) * vibrato * clamp((into - hb.delay) / hb.grow, 0, 1) * clamp(left / .12, .3, 1) : .05; vib[i] = dep;
      ph += TAU * (hb.rate + (n.quick || 0) + .25 * hb.drift * Math.sin(t * 1.7)) / 1000; d1 += (r() - .5) * .02 - d1 * .004; d2 += (r() - .5) * .05 - d2 * .03; pitch[i] = y + dep * Math.sin(ph) + d1 * .5 * hb.drift + d2 * .25 * (hb.flutter ?? hb.drift) + (live ? tug[i] : 0);
      gain[i] = n.first && t < n.on0 || !n.legato && t > n.end + .01 ? 0 : (n.vel ?? .85) * (n.first ? clamp((n.onD ? .55 : .05) + (t - n.on0) / (n.onD ? .16 : .09), 0, 1) : 1) * (n.legato ? 1 : clamp(left / (hb.release ?? .16) + .12, 0, 1)); if (live) { const up = live * (n.lift + (n.d > .35 ? 1.6 * Math.sin(Math.PI * clamp(into / n.d, 0, 1) ** .7) - .8 : 0)); eased[i] = up * (hb.steady || 0); gain[i] *= 10 ** ((up - eased[i]) / 20); } } }
  const sP = smooth(pitch, 8), sG = smooth(gain, 26);

  const n = Math.ceil(N * SR / 1000), at = (x, i) => { const p = i * 1000 / SR, k = Math.min(N - 2, p | 0); return x[k] + (x[k + 1] - x[k]) * (p - k); };   // read a track at sample i
  return { segs, n, at, F: sF, voiced: sA, puff: sH, nasal: sN, zero: sZ, hiss: sR, pitch: sP, gain: sG, eased: live ? smooth(eased, 26) : eased, notes: parsed };
}

return { TUNE_POP, smooth, plan, TUNE };
})();
// ---- hiss.js
const { paintHiss, consonants, air, inhale } = (() => {
// Breath and consonant noise, painted as smooth spectra that fade from one shape into the next.
// Filtering white noise through sharp resonances, the obvious way, whistles and sounds harsh.


/** Math.hypot is several times slower than this, and these loops run for every bin of every step. */
const both = (a, b) => Math.sqrt(a * a + b * b);
const N = 512, HOP = 128, BINS = N / 2 + 1, freq = Array.from({ length: BINS }, (_, k) => Math.max(20, k * SR / N));

/** Centre in Hz and width in octaves of the six bands that consonants in plan.js are mixed from. */
const BANDS = [[900, .75], [1500, .42], [2400, .34], [3500, .36], [5000, .36], [7000, .42]];
const level = a => { let e = 0; for (const x of a) e += x * x; const g = 1 / Math.sqrt(e / BINS); return a.map(x => x * g); };   // so a layer's gain is its RMS

/** Layers are functions (sample index, spectrum to add to) used by paintHiss.
 *  open: 0 to 1, how far the noise spreads beyond its own band. Real hisses reach from 400 Hz to 16 kHz (tools/noise.py), and without that they sound like air from a thin tube. */
function consonants(size, gain = .072, open = 0) {
  const shapes = BANDS.map(([c, w], b) => level(freq.map(f => { const x = Math.log2(f / (c * Math.sqrt(size))), g = Math.exp(-.5 * (x / (x > 0 && b > 3 ? w * (1 + 1.5 * open) : w * (1 + .35 * open))) ** 2); return open ? Math.hypot(g, open * .11 / (1 + (250 / f) ** 2) / (1 + (f / 15000) ** 6)) : g; })));
  return (P, i, A) => { let any = false; P.hiss.forEach((tr, b) => { const a = P.at(tr, i) * gain; if (a < 1e-5) return; any = true; const s = shapes[b]; for (let k = 0; k < BINS; k++) A[k] = both(A[k], s[k] * a); }); return any; };
}
/** A veil of breath over the vowels. Without it every S stands out against a voice that has no treble of its own. */
function air(size, gain) {
  const s = level(freq.map(f => 1 / (1 + (3800 * size / f) ** 4) / (1 + (f / 11500) ** 4)));
  return (P, i, A) => { const a = P.at(P.voiced, i) * gain; if (a < 1e-5) return false; for (let k = 0; k < BINS; k++) A[k] = both(A[k], s[k] * a); return true; };
}
/** The breath a singer takes before a phrase, wherever there is room for one. Level, length and colour measured on nine singers (tools/phrases.py). */
function inhale(size, gain, seed, open = 0, lips = 0) {
  const s = level(freq.map(f => { const x = f / size; return (.35 + .3 * open + [[1350, 260], [2300, 330], [3300, 480]].reduce((a, [c, w]) => a + Math.exp(-(((x - c) / w / (1 + .8 * open)) ** 2)), 0) + .8 * open * Math.exp(-(((x - 480) / 170) ** 2))) / (1 + ((open ? 260 : 650) / x) ** 2) / (1 + (x / 4300) ** 3.4); })), r = rng(seed); let list = null;
  /** A half-open mouth on its way to the vowel. Air rushing in is loudest low in the throat, and faint above 5 kHz. */
  const shaped = V => { const at = [[480, 620], [1450, V[1]], [2500, V[2]]].map(([a, b], j) => (a + (b - a) * lips * (j ? .6 : .4)) * size), w = [230, 420, 560]; return level(freq.map(f => { const g = [.8, 1, .75].reduce((s, a, j) => s + a * Math.exp(-(((f - at[j]) / w[j] / size) ** 2)), .3); return g / (1 + (260 / f) ** 2) / (1 + (f / (4100 * size)) ** 3); })); };
  return (P, i, A) => { list ||= P.notes.flatMap((n, k) => { if (!n.first) return []; const room = k ? n.on0 - P.notes[k - 1].end : Math.min(n.rest ?? .6, n.on0), a = .8 + .4 * r(), end = Math.min(.07, room * .15), d = Math.min(room - end * 2, .24 + .2 * r()); return room < .15 ? [] : [[n.on0 - end - d, d, a, lips ? shaped(n.vow[0]) : s]]; });   // in a hurry it is a short gasp
    const t = i / SR; for (const [t0, d, a, c] of list) if (t > t0 && t < t0 + d) { const u = (t - t0) / d, e = gain * a * Math.sin(Math.PI * u ** .8) ** 1.4; for (let k = 0; k < BINS; k++) A[k] = both(A[k], c[k] * e); return true; } return false; };
}
function paintHiss(P, seed, layers) {
  const at = fast.fits(N * 48) && fast.enter(), F = at && [N, N, BINS + 1, N].map(n => fast.f64(n)), r = rng(seed), out = new Float32Array(P.n), fft = new FFT(N), re = F ? F[0] : new Float64Array(N), im = F ? F[1] : new Float64Array(N), A = F ? F[2] : new Float64Array(BINS), win = Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N)), g = 1 / Math.sqrt(N * 1.5);
  for (let c = 0; c < P.n; c += HOP) {
    A.fill(0); let any = false; for (const l of layers) any = l(P, c, A) || any; if (!any) continue;
    if (F) { const u = F[3]; for (let k = 2; k < N; k++) u[k] = r(); u[0] = u[1] = .5; fast.run.cloud(re.byteOffset, im.byteOffset, A.byteOffset, u.byteOffset, N, fast.cs.byteOffset, fast.sn.byteOffset); } else { re.fill(0); im.fill(0);
    for (let k = 1; k < N / 2; k++) { const m = A[k] * Math.sqrt(-Math.log(r() + 1e-12)), p = 2 * Math.PI * r(); re[k] = re[N - k] = m * Math.cos(p); im[k] = m * Math.sin(p); im[N - k] = -im[k]; }
    fft.inverse(re, im); } const o = c - N / 2; for (let i = Math.max(0, -o); i < N && o + i < P.n; i++) out[o + i] += re[i] * win[i] * g;
  }
  if (F) fast.leave(at); return out;
}

return { paintHiss, consonants, air, inhale };
})();
// ---- pulse-voice.js
const { pulseVoice, CHEST } = (() => {
// Singer 2: the pop voice. It works the way Vocaloid-style singers do, on the spectrum instead of with filters: every cycle of the
// voice is one pulse stamped out with an exact spectral shape, and the breath in the voice is noise with that same shape.
// Vocaloid takes its shapes from recordings of a singer. These are drawn from formulas.




const N = 1024, HALF = N / 2, F = Array.from({ length: HALF + 1 }, (_, k) => Math.max(20, k * SR / N));
// A pulse starts a little before its own zero, so the last PRE samples of the transform belong in front of it. Cutting them off leaves a click on
// every cycle: hiss all the way up that no filter setting removes.
const PRE = 64, EDGE = Float32Array.from({ length: N }, (_, j) => Math.min(1, j / (PRE / 2), (N - j) / 128));
const res = (f, c, b) => { const x = f / c; return 1 / Math.sqrt((1 - x * x) ** 2 + (x * b / c) ** 2); };
/** A resonance over all bins. The mouth moves in small steps, so the same few hundred come back all the time. */
const curves = new Map(), curve = (c, b) => { const id = c * 4096 + b; let o = curves.get(id); if (!o) { if (curves.size > 1500) curves.clear(); curves.set(id, o = Float64Array.from(F, f => res(f, c, b))); } return o; };

/** What scatters the treble of a voice, see body() in dsp.js. Without it the voice pulses above 3 kHz twice as deeply as real singers do (tools/buzz.py), which is what
 *  makes a computed voice buzz. Longer than about 60 ms and it starts to sound like a room. */
const CHEST = [[2500, .06, .35], [6000, .05, .8], [16000, .04, 1.1]];

/** A throat is never still: its walls, the tongue and the folds move a little all the time, and every region of the sound drifts by itself, in strength and in timing.
 *  A voice whose harmonics keep exact step with each other is a vocoder. Amounts from nine singers holding straight notes (tools/locked.py):
 *  [Hz, then dB of level and radians of phase, each for movements at 1.5-5, 5-12 and 12-30 per second]. */
const STIR = [[250, .36, .24, .08, .019, .014, .006], [600, .6, .42, .14, .063, .05, .019], [1400, 1.08, .6, .24, .139, .108, .037], [2900, 1.92, 1.2, .6, .284, .245, .081], [6000, 3.12, 2.28, 1.32, .554, .446, .167], [14000, 3.6, 2.76, 1.68, .756, .648, .248]], PACE = [[1.5, 5], [5, 12], [12, 30]], APART = 420, RATE = 125;
function stirred(seed, secs, amount) {
  const r = rng(seed), nodes = Math.ceil(SR / 2 / APART) + 2, m = Math.ceil(secs * RATE) + 3, make = col => Array.from({ length: nodes }, (_, q) => { const f = Math.max(250, q * APART), o = new Float32Array(m); let i = 1; while (i < STIR.length - 1 && STIR[i][0] < f) i++; const a = STIR[i - 1], b = STIR[i], u = clamp(Math.log(f / a[0]) / Math.log(b[0] / a[0]), 0, 1);
    PACE.forEach(([lo, hi], p) => { const g = lerp(a[col + p], b[col + p], u) * amount * Math.SQRT2 / 2; for (let k = 0; k < 4; k++) { const w = TAU * lerp(lo, hi, (k + r()) / 4) / RATE, z = r() * TAU, y = g * (.7 + .6 * r()); for (let j = 0; j < m; j++) o[j] += y * Math.sin(w * j + z); } }); return o; });
  const lev = make(1), pha = make(4), re = new Float32Array(HALF + 1), im = new Float32Array(HALF + 1);
  /** The drift at time t (seconds) as a complex factor for every bin. */
  return t => { const p = Math.min(m - 2, t * RATE), j = p | 0, u = p - j;
    if (fast.fits(HALF * 8 + nodes * 32 + 256)) { const x = fast.enter(), a = fast.f64(2 * nodes), b = fast.f64(2 * nodes), R = fast.f32(HALF + 2), I = fast.f32(HALF + 2); for (const [o, z] of [[lev, a], [pha, b]]) for (let q = 0; q < nodes; q++) { z[2 * q] = o[q][j] + (o[q][j + 1] - o[q][j]) * u; if (q) z[2 * q - 1] = z[2 * q] - z[2 * q - 2]; } fast.run.stir(R.byteOffset, I.byteOffset, HALF + 1, SR / N / APART, a.byteOffset, b.byteOffset); fast.leave(x); return [R, I]; }   // read before the space is used again
    for (let q = 0, k = 0; q < nodes - 1 && k <= HALF; q++) { const at = (x, q) => x[q][j] + (x[q][j + 1] - x[q][j]) * u, a = at(lev, q), da = at(lev, q + 1) - a, b = at(pha, q), db = at(pha, q + 1) - b; for (; k <= HALF && k * SR / N < (q + 1) * APART; k++) { const v = k * SR / N / APART - q, g = Math.exp((a + da * v) * .11513), z = b + db * v; re[k] = g * Math.cos(z); im[k] = g * Math.sin(z); } } return [re, im]; };
}

/** size: how small the throat is. light: dB lost per octave above the note, 0 = full voice, 6 = very light. crisp: treble. husky: breath. life: waver.
 *  sheen: 0 to 1, how far the voice above 5.5 kHz is lifted to where real singers have it. The breath is not lifted, or the top octave turns grainy.
 *  push: how much brighter it gets when it gets louder, 0 = not at all, .8 = like real singers. gasp: loudness of the breath before a phrase, 0 to 1. lips: how far the mouth takes the shape of the coming vowel while breathing in, as singers do.
 *  stir: how freely the parts of the sound drift against each other, 1 = like real singers.
 *  hollow: dB swallowed near 5 kHz by the two small pockets beside the voice box (piriform sinuses), which a plain tube does not have.
 *  hum: true leaves M and N as soft as they are. The older voices even them out, and the vowel after them starts with a pop of up to 9 dB.
 *  open: 0 to 1, noise from an open throat: its resonances are wide and faint, because the folds stand apart, and hisses fill the whole range. hush: loudness of S, SH and the like.
 *  swing: 0 to 1, folds that open slowly and snap shut, so the low harmonics swell before each snap. Without it every cycle is one spike, and low notes creak (vocal fry).
 *  spread: the same widening for the hisses alone. By ear the vowels are better without `open`, although it measures closer to a real singer. */
function pulseVoice(P, { size = 1.2, breath = .4, bright = 1, seed = 3, tune = TUNE_POP, husky = 1, veiled = .006, ring = 0, life = 0, crisp = 0, full = false, light = 0, sheen = 0, push = 0, gasp = 0, stir = 0, hollow = 0, hum = false, open = 0, hush = 1, spread = open, swing = 0, lips = 0, chest = CHEST } = {}) {
  const { n, at, segs } = P, r = rng(seed), out = new Float32Array(n), phase = new Float32Array(n), fft = new FFT(N), space = fast.fits(N * 16 + 64) && fast.enter(), re = space ? fast.f64(N) : new Float64Array(N), im = space ? fast.f64(N) : new Float64Array(N);
  const upper = [[3300, 190], [3850, 260], [4900, 480], [5900, 640], [7000, 850], [8300, 1050], [9900, 1300]].map(([c, b]) => [c * size, b / tune.upper]); if (full) for (let c = upper.at(-1)[0] + 1150 * size; c < 90000; c += 1150 * size) upper.push([c, c * .13]);
  // How the folds sound before the mouth shapes them, and the part of the mouth that never moves.
  // A throat has endlessly many resonances and each one props up the treble below it. Leave out those above the audible range and
  // everything over 6 kHz collapses, by 100 dB at the top. `full` puts them back. crisp: extra dB per octave above 4 kHz.
  const source = F.map(f => 1 / Math.sqrt(1 + (f / 270) ** 2) / Math.sqrt(1 + (f / (9000 * tune.tilt)) ** 2) * Math.max(1, f / 1000) ** -.3 * (1 + bright * 5.5 * (f / 7200) ** 4 / (1 + (f / 7200) ** 4)) * 10 ** (crisp / 20 * clamp(Math.log2(f / 4000), 0, 1.6))), mouth = F.map(f => upper.reduce((m, [c, b]) => m * res(f, c, b), 1) / Math.sqrt(1 + (f / 15000) ** 10) * (f < 90 ? .1 : 1) * (hollow ? 10 ** (-hollow / 20 * Math.exp(-((Math.log2(f / (4000 * size)) / .28) ** 2))) : 1));
  const husk = F.map(f => clamp((Math.log2(f) - Math.log2(1800)) / 2.6, 0, 1) ** 1.3 * lerp(.35, .95, breath) * husky), tidy = husk.map(a => Math.sqrt(1 - a * a));   // share of the voice that is breath, rising with frequency
  // real singers lose only about 1.4 dB per kHz up there; this throat, measured on a neutral vowel, loses 10
  const plain = F.map((f, k) => Math.log(source[k] * mouth[k] * res(f, 500 * size, 100) * res(f, 1500 * size, 120) * res(f, 2500 * size, 180) + 1e-12)), even = k => { let s = 0, m = 0; for (let j = Math.floor(k / 1.2); j <= Math.min(HALF - 8, k * 1.2); j++) { s += plain[j]; m++; } return s / m; }, K0 = Math.round(5500 * N / SR), base = even(K0);
  const lift = F.map((f, k) => k <= K0 || !sheen ? 1 : Math.exp(sheen * Math.max(0, base - .161 * (f - 5500) / 1000 - even(Math.min(k, HALF - 60)))));
  // the chest adds sound as well as scattering it: take that much off beforehand, so the voice keeps its colour
  const spots = [[1200, 0], ...(chest || []).map(([to, , m], i) => [Math.sqrt((i ? chest[i - 1][0] : 1200) * Math.min(to, SR / 2)), m])], thin = F.map(f => { let i = 1; while (i < spots.length - 1 && spots[i][0] < f) i++; if (!spots[i]) return 1; const [a, x] = spots[i - 1], [b, y] = spots[i]; return 1 / Math.hypot(1, lerp(x, y, clamp(Math.log(f / a) / Math.log(b / a), 0, 1))); });
  const smear = []; { let p = 0; F.forEach((f, k) => { const d = .0004 * clamp((f - 1200) / 5000, 0, 1); p -= TAU * d * SR / N; smear[k] = p; }); }                       // treble a touch later than bass, so the pulse is less of a click. Keep it smooth: ripples here sound like a phaser

  // Resonances and level follow the note, not the vibrato. Harmonics then slide across the resonances and shimmer, as they do in a real voice.
  const calm = smooth(P.pitch, 420); let level = 0;

  /** The mouth at sample i: magnitude, and the matching phase of a real resonating tube (via the cepstrum). Steady vowels hit the cache. */
  const cache = new Map(), lights = new Map(), sung = ring && Float64Array.from(F, f => ring * Math.exp(-(((f - 2800 * size) / (520 * size)) ** 2))); function shape(i) {
    const f0 = 440 * 2 ** ((at(P.pitch, i) - 69) / 12), fn = 440 * 2 ** ((at(calm, i) - 69) / 12), nn = Math.round(at(P.nasal, i) * 16) / 16, q = (x, s) => Math.round(x / s) * s, f1 = q(Math.max(at(P.F[0], i) * size, fn * 1.03), 10), f2 = q(at(P.F[1], i) * size, 15), f3 = q(at(P.F[2], i) * size * .985, 25), zf = q(lerp(270, at(P.zero, i), nn) * size, 20), fl = light ? 2 ** (Math.round(Math.log2(fn) * 24) / 24) : 0, id = f1 + '|' + f2 + '|' + f3 + '|' + nn + '|' + zf + '|' + fl;
    let s = cache.get(id); if (!s) {
      const mag = new Float64Array(HALF + 1), tube = new Float64Array(HALF + 1), oral = hum && nn ? new Float64Array(HALF + 1) : mag; const [r1, r2, r3, rn, rz, o1, o2, o3] = [curve(f1, lerp(85, 150, nn)), curve(f2, lerp(115, 190, nn)), curve(f3, lerp(160, 230, nn)), curve(270 * size, 110), curve(zf, lerp(110, 280, nn)), curve(f1, 85), curve(f2, 115), curve(f3, 160)];
      for (let k = 0; k <= HALF; k++) { tube[k] = r1[k] * r2[k] * r3[k] * mouth[k] * rn[k] / rz[k]; mag[k] = tube[k] * source[k] * lift[k]; if (oral !== mag) oral[k] = o1[k] * o2[k] * o3[k] * mouth[k] * source[k] * lift[k]; }
      if (light) { let g = lights.get(fl); if (!g) lights.set(fl, g = Float64Array.from(F, f => 10 ** (-light * clamp(Math.log2(f / fl), 0, 2.3) / 20))); for (let k = 0; k <= HALF; k++) { mag[k] *= g[k]; if (oral !== mag) oral[k] *= g[k]; } }   // light folds: the 2nd, 3rd and 4th harmonics fall away from the fundamental
      if (ring) { let top = 0; for (const x of mag) top = Math.max(top, x); for (let k = 0; k <= HALF; k++) { const x = top * sung[k]; mag[k] = Math.sqrt(mag[k] * mag[k] + x * x); } }   // the ring near 3 kHz that trained voices keep on every vowel
      re.fill(0); im.fill(0); for (let k = 0; k <= HALF; k++) re[k] = re[(N - k) % N] = Math.log(mag[k] + 1e-9); fft.inverse(re, im); for (let k = 0; k < N; k++) { re[k] *= (k === 0 || k === HALF ? 1 : k < HALF ? 2 : 0) / N; im[k] = 0; } fft.forward(re, im);
      const a = new Float64Array(HALF + 1), b = new Float64Array(HALF + 1); const fg = fn * 1.25, bg = fn * 1.1;   // the opening phase is a resonance that runs backwards in time
      for (let k = 1; k < HALF; k++) { const p = im[k] + smear[k] + (swing ? swing * 2 * Math.atan2(F[k] * bg, fg * fg - F[k] * F[k]) * (F[k] > 0 ? 1 : 0) : 0); a[k] = mag[k] * tidy[k] * thin[k] * Math.cos(p); b[k] = mag[k] * tidy[k] * thin[k] * Math.sin(p); } let e = 0; for (const x of tube) e += x * x;
      const wide = x => { if (!open) return x; const o = new Float64Array(HALF + 1), R = 7; let sum = 0; for (let k = -R; k <= HALF; k++) { if (k + R <= HALF) sum += x[k + R] ** 2; if (k - R - 1 >= 0) sum -= x[k - R - 1] ** 2; if (k >= 0) o[k] = lerp(x[k], Math.sqrt(Math.max(0, sum) / (Math.min(HALF, k + R) - Math.max(0, k - R) + 1)), open); } return o; };
      s = { mag, oral, tube, airy: wide(mag), breathy: wide(tube), a, b, hush: 1 / Math.sqrt(e / HALF), lev: new Map() }; if (cache.size > 600) cache.clear(); cache.set(id, s);
    }
    const fq = Math.round(fn / 6) * 6; let lev = s.lev.get(fq); if (!lev) { let e = 0; for (let h = 1; h * fq < 6000; h++) { const x = h * fq * N / SR, k = x | 0; e += lerp(s.oral[k], s.oral[k + 1], x - k) ** 2 / 2; } lev = .16 * e ** -.5 * (e / .5) ** .15; s.lev.set(fq, lev); }
    level += (lev - level) * (level ? .08 : 1); return { s, lev: level, f0 };
  }

  // Living voices never hold still. Three slow random walks: overall effort, how bright it is, and where the resonances sit.
  const walk = (s, fast) => { const q = rng(seed + s), m = Math.ceil(n / SR * 1000) + 2, o = new Float32Array(m); let a = 0, b = 0; for (let i = 0; i < m; i++) { a += (q() - .5) * .22 - a * .012; b += (q() - .5) * .5 - b * .06; o[i] = a * .9 + b * fast; } return smooth(o, 24); };
  const effort = life && walk(31, .5), glow = life && walk(37, .8), STEPS = 48, TILTS = life ? Array.from({ length: 2 * STEPS + 1 }, (_, j) => Float64Array.from(F, f => 10 ** ((j - STEPS) / STEPS * 12 * clamp(Math.log2(f / 500) / 3, -.15, 1.3) / 20))) : null;

  const drift = stir && stirred(seed + 61, n / SR, stir);
  let t = 1; while (t < n - 1) {                                                         // one turn per vocal pulse
    const i = t | 0, { s, lev, f0 } = shape(i), per = SR / f0 * (1 + (r() - .5) * .002), a = at(P.voiced, i) * at(P.gain, i) * lev * (1 + (r() - .5) * .03) * per / 2 / N * (life ? 10 ** (1.5 * life * at(effort, i) / 20) : 1), T = life && TILTS[clamp(Math.round(STEPS + (at(effort, i) * .35 + at(glow, i) * .75) * life * STEPS / 3.2 + (push ? push * STEPS / 12 * (at(P.eased, i) + 20 * Math.log10(at(P.gain, i) * at(P.voiced, i) / .85 + .1)) : 0)), 0, 2 * STEPS)];
    for (let j = i; j < Math.min(n, t + per); j++) phase[j] = (j - t) / per;
    if (a * N > 1e-6) {
      const fr = t - i, c1 = Math.cos(TAU * fr / N), s1 = -Math.sin(TAU * fr / N); let c = 1, d = 0; re[0] = im[0] = re[HALF] = im[HALF] = 0; const D = drift && drift(t / SR);                 // the pulse starts between samples: turn that fraction into phase
      for (let k = 1; k < HALF; k++) { const x = c * c1 - d * s1; d = c * s1 + d * c1; c = x; const w = T ? T[k] : 1, u0 = (s.a[k] * c - s.b[k] * d) * w, v0 = (s.a[k] * d + s.b[k] * c) * w, u = D ? u0 * D[0][k] - v0 * D[1][k] : u0, v = D ? u0 * D[1][k] + v0 * D[0][k] : v0; re[k] = re[N - k] = u; im[k] = v; im[N - k] = -v; }
      fft.inverse(re, im); for (let j = Math.max(-PRE, -i); j < N - PRE && i + j < n; j++) out[i + j] += re[j & N - 1] * a * EDGE[j + PRE];
    }
    t += per;
  }
  if (chest) resound(body(217, chest, 1200, 1), [out]);                                  // only the voice goes through it: the consonants stay crisp
  const veil = (_, i, A) => {                                                            // breath inside the vowels, and H and the puff after P, T, K: the same mouth, driven by noise
    const v = at(P.voiced, i), h = at(P.puff, i); if (v < 1e-3 && h < 1e-3) return false; const { s, lev, f0 } = shape(Math.min(n - 1, i)), vg = v * lev * Math.sqrt(SR / (4 * f0)), hg = h * .045 * s.hush;
    for (let k = 0; k <= N / 4; k++) { const x = s.airy[2 * k] / lift[2 * k] * husk[2 * k] * vg, y = s.breathy[2 * k] * hg; A[k] = Math.sqrt(A[k] * A[k] + x * x + y * y); }; return true;
  };
  const z = paintHiss(P, seed + 7, [consonants(size, .072 * hush, spread), veil, air(size, veiled)]); for (let i = 0; i < n; i++) out[i] += z[i] * at(P.gain, i) * (1 + (.45 + .2 * open) * at(P.voiced, i) * Math.cos(TAU * phase[i]));   // breath pulses with the folds
  if (gasp) { const g = paintHiss(P, seed + 19, [inhale(size, .03 * gasp, seed + 23, open, lips)]); for (let i = 0; i < n; i++) out[i] += g[i]; }
  if (space) fast.leave(space);
  let pk = 0; for (const x of out) pk = Math.max(pk, Math.abs(x)); if (pk > .95) for (let i = 0; i < n; i++) out[i] *= .95 / pk;
  return { x: out, segs };
}

return { pulseVoice, CHEST };
})();
// ---- singer.js
const { sing } = (() => {
// Singer 1: buzzing vocal folds feeding a chain of moving resonances, the vocal tract.
// Same family as the Klatt synthesizer behind DECtalk.





/** See plan() for notes. voice: an entry of VOICES. Returns mono samples from time 0 and the timeline. */
function sing(notes, voice = {}) { return (voice.engine === 'pulse' ? pulseVoice : tractVoice)(plan(notes, voice), voice); }

function finish(out, segs) { let pk = 0; for (const x of out) pk = Math.max(pk, Math.abs(x)); if (pk > .95) for (let i = 0; i < out.length; i++) out[i] *= .95 / pk; return { x: out, segs }; }

/** size scales the throat (1 = low voice, about 1.17 = high voice), breath 0..1. */
function tractVoice(P, { size = 1, breath = .3, seed = 3, tune = TUNE } = {}) {
  const { segs, n, at } = P, r = rng(seed), out = new Float32Array(n), mod = new Float32Array(n), buzz = new Float32Array(n);
  const upper = [3300, 3850, 4900, 5900, 7000, 8200].map(f => f * size), bw = [150, 190, 380, 500, 650, 800].map(x => x / tune.upper), R = Array.from({ length: 10 }, () => ({ a: 0, b: 0, c: 0, y1: 0, y2: 0 })), Z = { a: 1, b: 0, c: 0, x1: 0, x2: 0 };
  const set = (o, f, b) => { const e = Math.exp(-Math.PI * b / SR); o.c = -e * e; o.b = 2 * e * Math.cos(TAU * f / SR); o.a = 1 - o.b - o.c; };
  upper.forEach((f, i) => set(R[4 + i], f, bw[i])); const mag = (f, c, b) => { const x = f / c; return 1 / Math.sqrt((1 - x * x) ** 2 + (x * b / c) ** 2); };
  let p = 0, jit = 1, shim = 1, tl = 0, lev = 1, levT = 1, w0 = 0; const Oq = lerp(.56, .7, breath), tc = 1 - Math.exp(-TAU * tune.tilt * lerp(5600, 3400, breath) / SR), nz = rng(seed + 50), BL = .009 + .035 * breath;
  let AV = 0, AS = 0, G = 0, f0 = 100;
  for (let i = 0; i < n; i++) {
    if (!(i & 63)) {
      const f = [at(P.F[0], i) * size, at(P.F[1], i) * size, at(P.F[2], i) * size], nn = at(P.nasal, i); f0 = 440 * 2 ** ((at(P.pitch, i) - 69) / 12); f[0] = Math.max(f[0], f0 * 1.02);        // singers open the jaw rather than let the note outrun the first resonance
      set(R[0], f[0], lerp(75, 130, nn) + (at(P.puff, i) > .1 ? 120 : 0)); const loose = Math.min(1, at(P.puff, i) * 1.5); set(R[1], f[1], lerp(95, 170, nn) + 140 * loose); set(R[2], f[2], lerp(125, 200, nn) + 180 * loose); set(R[3], 270 * size, 100);
      const zf_ = lerp(270 * size, at(P.zero, i) * size, nn), e = Math.exp(-Math.PI * lerp(100, 260, nn) / SR), zc = -e * e, zb = 2 * e * Math.cos(TAU * zf_ / SR), za = 1 - zb - zc; Z.a = 1 / za; Z.b = -zb / za; Z.c = -zc / za;
      AV = at(P.voiced, i); AS = at(P.puff, i); G = at(P.gain, i);
      if (!(i & 511)) { let E = 0; for (let h = 1; h * f0 < 5000; h++) { const x = h * f0; E += (mag(x, f[0], 75) * mag(x, f[1], 95) * mag(x, f[2], 125) * mag(x, upper[0], 150) * mag(x, upper[1], 190) / h) ** 2; } levT = E ** (-.36 * tune.even); } lev += (levT - lev) * .02;   // evens out loud and quiet vowels, but not completely
    }
    const dt = f0 * jit / SR; p += dt; if (p >= 1) { p -= 1; jit = 1 + (r() - .5) * .006; shim = 1 + (r() - .5) * .05; }
    const u = p / Oq; let g = p < Oq ? 2 * u - 3 * u * u : 0; const x = p - Oq; if (x >= 0 && x < dt) { const k = x / dt; g += (k + k - k * k - 1) / 2; } else if (x < 0 && x > -dt) { const k = x / dt; g += (k * k + k + k + 1) / 2; }   // band-limits the snap as the folds close
    tl += (g * shim - tl) * tc; const white = nz() * 2 - 1; let s = tl * AV + white * (AS * .16 + BL * AV * (p < Oq ? 1 : .35));
    { const y = Z.a * s + Z.b * Z.x1 + Z.c * Z.x2; Z.x2 = Z.x1; Z.x1 = s; s = y; const o = R[3], v = o.a * s + o.b * o.y1 + o.c * o.y2; o.y2 = o.y1; o.y1 = v; s = v; }
    for (let k = 0; k < 10; k++) { if (k === 3) continue; const o = R[k], y = o.a * s + o.b * o.y1 + o.c * o.y2; o.y2 = o.y1; o.y1 = y; s = y; }
    out[i] = s * lev * G; buzz[i] = tl * AV * G; w0 += (AV - w0) * .01; mod[i] = G * (w0 > .15 ? .55 + .45 * Math.cos(TAU * p) : 1);
  }
  // consonant noise runs beside the throat, not through it: it is made at the teeth and lips
  let e = 0, m = 0; for (const s of segs) if (s.vow) for (let i = s.t0 * SR | 0; i < s.t1 * SR; i += 3) { e += out[i] ** 2; m++; } const norm = .16 / Math.sqrt(e / m);
  // Ten resonances leave no voice above 5 kHz, where a real throat has dozens more to hold it up. Add it back from the folds, 38 dB down as in real singers.
  biquad(biquad(buzz, 'hp', 5000, .54), 'hp', 5000, 1.3); let z2 = 0; for (const s of segs) if (s.vow) for (let i = s.t0 * SR | 0; i < s.t1 * SR; i += 3) z2 += buzz[i] ** 2; const top = .16 * .0126 / Math.sqrt(z2 / m); for (let i = 0; i < n; i++) out[i] = out[i] * norm + buzz[i] * top;
  resound(body(219, CHEST, 1200, 1), [out]);
  const z = paintHiss(P, seed + 90, [consonants(size), air(size, .0012 + .002 * breath)]); for (let i = 0; i < n; i++) out[i] += z[i] * mod[i];
  return finish(out, segs);
}

return { sing };
})();
// ---- index.js
const { BANK, VOICES, render, phrase, layerOf } = (() => {












/** program = General MIDI number, counted from 0. kit: a drum kit, whose program is a number on the drum channel (25 = the analog kit).
 *  takes: how many different strikes of the same note there are, so a repeated note is not a photocopy. The synths have one on purpose.
 *  seat: where a player of the orchestra sits in a tune, -1 left to 1 right */
const BANK = {
  piano: { program: 0, title: 'Grand piano', engine: 'Additive', level: -23 }, grand: { takes: 3, program: 1, title: 'Acoustic piano', engine: 'Hammer, strings and soundboard', level: -23, layers: [25, 38, 50, 62, 74, 86, 100, 118] }, epiano: { program: 4, title: 'Electric piano', engine: 'Tine and pickup model', level: -19 },
  marimba: { takes: 3, program: 12, title: 'Marimba', engine: 'Modal', level: -18.5 }, organ: { program: 16, title: 'Drawbar organ', engine: 'Additive, rotating speaker', level: -22 },
  guitar: { takes: 3, program: 24, title: 'Nylon guitar', engine: 'Waveguide', level: -19 }, strings: { program: 48, title: 'String section', engine: '11 detuned players', level: -20 },
  choir: { program: 52, title: 'Choir', engine: '12 singers, vowel formants', level: -19.5 }, synbass: { program: 38, title: 'Synth bass', engine: 'Decaying harmonics', level: -19 }, square: { program: 80, title: 'Square lead', engine: 'Odd harmonics', level: -21 }, supersaw: { program: 90, title: 'Supersaw', engine: '7 detuned saws', level: -21 },
  violin: { program: 40, seat: -0.4, title: 'Violin', engine: 'Harmonics through a wooden body', level: -20 }, cello: { program: 42, seat: 0.35, title: 'Cello', engine: 'Harmonics through a wooden body', level: -20 }, flute: { program: 73, seat: -0.12, title: 'Flute', engine: 'Harmonics and breath', level: -20 }, oboe: { program: 68, seat: 0.1, title: 'Oboe', engine: 'Harmonics, two formants', level: -21 },
  clarinet: { program: 71, seat: -0.22, title: 'Clarinet', engine: 'Odd harmonics', level: -20 }, trumpet: { program: 56, seat: 0.3, title: 'Trumpet', engine: 'Brightness follows breath', level: -20 }, horn: { program: 60, seat: -0.35, title: 'French horn', engine: 'Brightness follows breath', level: -20 },
  harp: { takes: 3, program: 46, seat: -0.5, title: 'Harp', engine: 'Plucked modes, free strings', level: -20 }, pizz: { takes: 4, program: 45, seat: 0.12, title: 'Pizzicato strings', engine: '5 players, wooden body', level: -19 }, timpani: { takes: 3, program: 47, seat: 0.2, title: 'Timpani', engine: 'Skin over a kettle', level: -18 }, glock: { takes: 2, program: 9, seat: -0.3, title: 'Glockenspiel', engine: 'Steel bar modes', level: -21 },
  viola: { program: 41, seat: 0.2, title: 'Viola', engine: 'Harmonics through a wooden body', level: -20 }, bass: { program: 43, seat: 0.45, title: 'Double bass', engine: 'Harmonics through a wooden body', level: -21.5 }, bassoon: { program: 70, seat: 0.18, title: 'Bassoon', engine: 'Harmonics, two formants', level: -20.5 }, trombone: { program: 57, seat: 0.4, title: 'Trombone', engine: 'Brightness follows breath', level: -20 },
  upright: { takes: 3, program: 32, title: 'Upright bass', engine: 'Plucked modes, wooden body', level: -20 }, vibes: { takes: 2, program: 11, title: 'Vibraphone', engine: 'Bar modes, turning discs', level: -20 },
  acoustic: { program: 0, kit: true, title: 'Acoustic kit', engine: 'Modes, noise and a room', level: 0 },
  hyper: { program: 81, title: 'Hyper saw', engine: '7 saws far apart', level: -20 }, pluck: { program: 84, title: 'Trance pluck', engine: 'Saws, closing filter', level: -19.5 }, acid: { program: 87, title: 'Acid line', engine: 'One saw, singing filter', level: -20 }, wire: { program: 86, title: 'Wire lead', engine: 'Sliding saws', level: -20.5 },
  crunch: { takes: 3, program: 30, title: 'Electric guitar', engine: 'Steel strings, for distortion', level: -20 }, gust: { program: 122, noise: true, title: 'Noise', engine: 'Noise', level: -24 },
  dance: { program: 24, kit: true, title: 'Dance kit', engine: 'Machine and chopped break', level: 0 },
  dulcimer: { tail: 2.2, program: 15, title: 'Hammered dulcimer', engine: 'Struck strings, sampler style', level: -20 }, fantasy: { tail: 1.5, program: 88, title: 'Bell pad', engine: 'Glass over a warm pad', level: -20 }, halo: { tail: 1.6, program: 94, title: 'Halo pad', engine: 'Voices, strings and air', level: -21 },
  crystal: { tail: 1.5, program: 98, title: 'Crystal bell', engine: 'Bent partials', level: -20 },
  brass: { program: 62, title: 'Synth brass', engine: 'One saw, opening filter', level: -19.5 }, hands: { program: 48, kit: true, keys: HAND_KEYS, title: 'Hand percussion', engine: 'Skins, wood, jingles and small bars', level: 0 },
  drums: { program: 25, kit: true, title: 'Drum machine', engine: 'Modes and shaped noise', level: 0 },
};
const I = { piano, grand, epiano, marimba, organ, guitar, strings, choir, synbass, square, supersaw, violin, cello, flute, oboe, clarinet, trumpet, horn, harp, pizz, timpani, glock, viola, bass, bassoon, trombone, upright, vibes, hyper, pluck, acid, wire, crunch, gust, dulcimer, fantasy, halo, crystal, brass };
/** The nearest strength worth rendering. The acoustic piano's tone depends on strength so much that coarse steps are heard. The page uses this too. */
const layerOf = (name, vel) => (BANK[name].layers || [35, 65, 95, 120]).reduce((a, b) => Math.abs(b - vel) < Math.abs(a - vel) ? b : a);
/** Singers for sing(). up = semitones above the written part, shift = semitones the whole song moves for this voice. */
const VOICES = { low: { up: 0, size: 1, breath: .25 }, high: { up: 12, size: 1.17, breath: .5 },
  pop: { up: 12, size: 1.2, breath: .4, engine: 'pulse', husky: .5, veiled: .0012, full: true, bright: .3, sheen: .8, habits: { w: 46, z: .64, lead: .045, scoop: .6, depth: .36, delay: .4, grow: .35, rate: 5.8, drift: .5 } },
  // a studio singer for produced songs: straight notes, vibrato only at the end of long ones, breaths, and phrases that behave like the nine real singers of tools/phrases.py
  clear: { up: 12, size: 1.37, light: 2.6, breath: .4, engine: 'pulse', husky: .95, veiled: .0015, bright: 0, crisp: 3.5, full: true, sheen: 1.05, ring: .03, hollow: 11, hum: true, spread: .4, hush: .75, swing: .7, lips: .8, tune: { ...TUNE_POP, sh: .66 }, life: .6, stir: 1, chest: [[2500, .022, .37], [6000, .019, .85], [16000, .016, 1]], push: 1.6, gasp: .4, seed: 12, vowels: { i: [[320, 2060, 2560]], o: [[500, 850, 2400]] },
    habits: { live: 1.35, long: .8, w: 31, z: .46, lead: .06, scoop: 1.1, depth: .36, delay: .42, grow: .5, rate: 5.8, drift: 3.6, flutter: .8, release: .05, steady: .6 } },
  // the warm singer: `clear` with a larger throat
  natural: { up: 12, size: 1.24, light: 2.4, breath: .4, engine: 'pulse', husky: .8, veiled: .0011, bright: 0, crisp: 3.5, full: true, sheen: 1.05, ring: .03, hollow: 9, hum: true, spread: .4, hush: .75, life: .6, stir: 1, chest: [[2500, .022, .37], [6000, .019, .85], [16000, .016, 1]], push: 1.6, gasp: .4, seed: 3, vowels: { i: [[320, 2060, 2560]], o: [[500, 850, 2400]] },
    habits: { live: 1.35, long: .8, w: 31, z: .46, lead: .06, scoop: 1.1, depth: .42, delay: .4, grow: .5, rate: 5.5, drift: 3.6, flutter: .8, release: .05, steady: .6 } },
  // the same texture from a smaller throat and lighter folds, with steadier and quicker pitch. A smaller throat alone sounds like a big
  // voice pushed high, because it strengthens harmonics 2 to 4. light: 5.5 is about what real singers lose going from full to soft voice
  // (tools/weight.py). shift moves the whole song, band included.
  idol: { up: 12, shift: 2, size: 1.42, light: 5.5, breath: .4, engine: 'pulse', husky: .52, stir: 1, hum: true, chest: [[2500, .022, .37], [6000, .019, .85], [16000, .016, 1]], veiled: .0007, bright: 0, crisp: 9, full: true, sheen: .8, life: .7, seed: 5, vowels: { i: [[320, 2060, 2560]], o: [[500, 850, 2400]] }, habits: { w: 46, z: .64, lead: .045, scoop: .45, depth: .36, delay: .38, grow: .35, rate: 5.7, drift: 1.2, flutter: .4 } } };
/** Experiments that are not on the page. */
const LAB = {};
/** A soloist playing a whole phrase, notes [{ t, d, key, vel }] in seconds. Louder notes keep their proportion; play the result at (loudest vel/127)^2. */
function phrase(name, notes, seed = 1) {
  const n = MONOS.includes(name) ? slide(name, notes) : line(name, notes, seed), g = dB(BANK[name].level) / (loudness(n.l, n.r) || 1); let pk = 0; for (const b of [n.l, n.r]) for (let i = 0; i < b.length; i++) pk = Math.max(pk, Math.abs(b[i] *= g));
  if (pk > .98) for (const b of [n.l, n.r]) for (let i = 0; i < b.length; i++) b[i] *= .98 / pk; return { ...n, oneShot: true };
}
/** Render one note at full level. Multiply by (vel/127)^2 when playing it. held: seconds it will be held, so a note that rings on for longer can be cut short. */
function render(name, key, vel = 100, variant = 0, held = Infinity) {
  if (name === 'drums') return drum(key, vel, variant);
  if (name === 'acoustic') return acoustic(key, vel, variant);
  if (name === 'dance') return dance(key, vel, variant);
  if (name === 'hands') return hands(key, vel, variant);
  const n = I[name](key, vel, variant, held), g = dB(BANK[name].level) / (loudness(n.l, n.r) || 1); let pk = 0;
  for (const b of [n.l, n.r]) for (let i = 0; i < b.length; i++) pk = Math.max(pk, Math.abs(b[i] *= g));
  if (pk > .98) for (const b of [n.l, n.r]) for (let i = 0; i < b.length; i++) b[i] *= .98 / pk;
  if (!n.loop) for (const b of [n.l, n.r]) { const f = Math.min(b.length >> 2, SR * .3 | 0); for (let i = 0; i < f; i++) b[b.length - 1 - i] *= i / f; }
  return n;
}

return { BANK, VOICES, render, phrase, layerOf };
})();
// ---- fx.js
const { Desk } = (() => {
// Effects for songs that are produced rather than performed: groups of instruments that duck under the kick, filters that open over bars, distortion, an echo in
// time with the song, and a gentle compressor over all of it. A song without `fx` never comes here. Times are in beats, levels in dB.
//   duck:  { by: ['dance.36'], depth: 9, back: .45, on: ['supersaw', 'synbass'] }     how far they duck, and how many beats until they are back
//   sweep: { supersaw: { lp: [[0, 400], [16, 9000]], res: .3 } }                       lp or hp, [beat, Hz], straight on a log scale between the points
//   drive: { crunch: { by: 28, cab: 1 }, dance: { by: 5 } }                            distortion of everything that instrument plays at once. cab: through a guitar speaker,
//                                                                                   out: dB after it, since the level before it is what decides how dirty it gets
//   echo:  { beats: .75, feedback: .4, cut: 3600, send: { lead: -9, voice: -17 } }     from ear to ear
//   glue:  { above: -20, ratio: 2 }                                                    the compressor, against the level before the song's own volume
//   wide:  { supersaw: 1.6 }                                                            what differs between left and right, times this
//   tone:  [['peak', 11000, .5, 3]]                                                    filters over everything: lp, hp or peak, Hz, width, dB
//   send:  { supersaw: -4 }                                                            more or less of the room, voice included

const amp = x => 10 ** (x / 20), STEP = 32;
/** The value of a [[beat, value], ...] curve, straight on a log scale. */
const read = (pts, b) => { let i = 1; while (i < pts.length - 1 && pts[i][0] < b) i++; const [a, x] = pts[i - 1], [c, y] = pts[i] || pts[i - 1]; return c === a ? y : x * (y / x) ** clamp((b - a) / (c - a), 0, 1); };
/** A state variable filter that may be moved while it runs. Two in a row, 24 dB per octave. */
class Sweep {
  constructor({ lp, hp, res = .2 }, spb) { this.pts = lp || hp; this.high = !lp; this.k = 2 - 1.8 * res; this.spb = spb; this.s = new Float64Array(8); }
  run(t0, chans) {
    const { s, k, high } = this, n = chans[0].length; for (let a = 0; a < n; a += STEP) {
      const g = Math.tan(Math.PI * clamp(read(this.pts, (t0 + a) / SR / this.spb), 20, 18000) / SR), end = Math.min(n, a + STEP);
      for (let c = 0; c < chans.length; c++) { const x = chans[c]; for (let q = 0; q < 2; q++) { const j = c * 4 + q * 2, kk = q ? 1.6 : k, h = 1 / (1 + g * (g + kk)); let u = s[j], v = s[j + 1]; for (let i = a; i < end; i++) { const hi = (x[i] - (g + kk) * u - v) * h, b = g * hi, bp = b + u, l = g * bp, lo = l + v; u = bp + b; v = lo + l; x[i] = high ? hi : lo; } s[j] = u; s[j + 1] = v; } }
    }
  }
}
/** A filter that keeps its state from block to block. */
class Fixed {
  constructor(type, f, q = .707, gain = 0) { const d = new Float64Array(3); d[0] = 1; const w = TAU * f / SR, cs = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (gain / 40), a0 = type === 'peak' ? 1 + al / A : 1 + al; this.a1 = -2 * cs / a0; this.a2 = (type === 'peak' ? 1 - al / A : 1 - al) / a0;
    [this.b0, this.b1, this.b2] = (type === 'lp' ? [(1 - cs) / 2, 1 - cs, (1 - cs) / 2] : type === 'hp' ? [(1 + cs) / 2, -1 - cs, (1 + cs) / 2] : [1 + al * A, -2 * cs, 1 - al * A]).map(b => b / a0); this.p = this.r = 0; }
  step(v) { const y = this.b0 * v + this.p; this.p = this.b1 * v - this.a1 * y + this.r; this.r = this.b2 * v - this.a2 * y; return y; }
  run(x) { for (let i = 0; i < x.length; i++) x[i] = this.step(x[i]); return x; }
}
const soft = x => { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; };   // the integral of tanh
/** Distortion without the whistling of folded-back harmonics: each sample is the average of the curve between two inputs, not the curve at one. */
class Drive {
  constructor({ by = 6, cab = 0, out = 0, bias = cab ? .15 : 0 }) { this.g = amp(by); this.back = (cab ? .32 : 1 / Math.tanh(this.g * .5) * .5) * amp(out); this.bias = bias; this.x = [bias, bias]; this.pre = [0, 1].map(() => cab ? [new Fixed('hp', 110), new Fixed('peak', 750, .7, 5)] : []);
    this.post = [0, 1].map(c => cab ? [new Fixed('hp', 85), new Fixed('peak', 2300 + 260 * c, 1.1, 5), new Fixed('peak', 420, .9, -3), new Fixed('lp', 4700 - 350 * c, .8), new Fixed('lp', 5600, .7)] : [new Fixed('hp', 18)]); }
  run(chans) { chans.forEach((x, c) => { for (const f of this.pre[c]) f.run(x); let a = this.x[c], A = soft(a); const { g, back, bias } = this; for (let i = 0; i < x.length; i++) { const b = x[i] * g + bias, B = soft(b), d = b - a; x[i] = (Math.abs(d) > 1e-4 ? (B - A) / d : Math.tanh((a + b) / 2)) * back; a = b; A = B; } this.x[c] = a; for (const f of this.post[c]) f.run(x); }); }
}
class Echo {
  constructor({ beats = .75, feedback = .38, cut = 3800 }, spb) { this.n = Math.max(64, Math.round(beats * spb * SR)); this.d = [new Float32Array(this.n), new Float32Array(this.n)]; this.at = 0; this.fb = feedback; this.f = [0, 1].map(() => [new Fixed('hp', 320), new Fixed('lp', cut)]); }
  /** Adds the echoes of `x` to l and r. The first comes from the left, the next from the right. */
  run(x, l, r, sl, sr, room) { const { n, d: [a, b], fb, f } = this; let p = this.at; for (let i = 0; i < x.length; i++) { const u = a[p], v = b[p]; a[p] = f[0][1].step(f[0][0].step(x[i] + v * fb)); b[p] = f[1][1].step(f[1][0].step(u * fb)) ; l[i] += u + v * .25; r[i] += v + u * .25; sl[i] += u * room; sr[i] += v * room; if (++p === n) p = 0; } this.at = p; }
}
class Desk {
  constructor(song, spb) {
    const fx = song.fx, kicks = new Set(fx.duck?.by); this.spb = spb; this.fx = fx; this.groups = new Map(); this.kicks = Float64Array.from(song.notes.filter(n => kicks.has(`${n.ch}.${n.key}`)).map(n => n.t * spb * SR).sort((a, b) => a - b)); this.k = 0;
    const names = new Set([...(fx.duck?.on || []), ...Object.keys(fx.sweep || {}), ...Object.keys(fx.drive || {}), ...Object.keys(fx.wide || {}), ...Object.keys(fx.echo?.send || {}), ...Object.keys(fx.send || {})]);
    for (const ch of names) this.groups.set(ch, { l: null, r: null, room: 1, duck: !!fx.duck?.on.includes(ch), sweep: fx.sweep?.[ch] && new Sweep(fx.sweep[ch], spb), drive: fx.drive?.[ch] && new Drive(fx.drive[ch]), echo: fx.echo?.send[ch] === undefined ? 0 : amp(fx.echo.send[ch]), more: amp(fx.send?.[ch] || 0), wide: fx.wide?.[ch] ?? 1 });
    this.echo = fx.echo && new Echo(fx.echo, spb); this.level = 0; this.tone = [0, 1].map(() => (fx.tone || []).map(f => new Fixed(...f)));
  }
  /** Seconds it takes until nothing of the past is heard any more. */
  get memory() { const e = this.fx.echo; return e ? Math.min(6, (e.beats ?? .75) * this.spb * (1 + Math.ceil(-40 / (20 * Math.log10(e.feedback ?? .38))))) : .4; }
  /** Where an instrument's sound goes in this block, or null for straight to the mix. */
  group(ch, n) { const g = this.groups.get(ch); if (!g) return null; if (!g.l) { g.l = new Float32Array(n); g.r = new Float32Array(n); g.sl = new Float32Array(n); g.sr = new Float32Array(n); g.used = true; } return g; }
  /** How far the ducking has things down at sample t, 0 to 1. */
  down(t) { const K = this.kicks; while (this.k < K.length && K[this.k] <= t) this.k++; while (this.k && K[this.k - 1] > t) this.k--; if (!this.k) return 0; const u = (t - K[this.k - 1]) / SR, back = (this.fx.duck.back ?? .45) * this.spb; return u < .004 ? u / .004 : (1 - clamp((u - .004) / back, 0, 1)) ** 1.6; }
  /** Everything after the instruments: from the groups into l and r, and into the room (sl, sr). */
  run(t0, l, r, sl, sr) {
    const { fx, echo } = this, n = l.length, into = echo && new Float32Array(n); let curve = null;
    if (fx.duck) { const D = fx.duck.depth ?? 8; curve = new Float32Array(n); for (let a = 0, x = amp(-D * this.down(t0)); a < n; a += STEP) { const y = amp(-D * this.down(t0 + a + STEP)); for (let i = 0; i < STEP && a + i < n; i++) curve[a + i] = x + (y - x) * i / STEP; x = y; } }
    for (const [ch, g] of this.groups) { if (!g.l) { if (!g.sweep && !g.drive) continue; this.group(ch, n); } const { l: x, r: y } = g; g.drive?.run([x, y]); g.sweep?.run(t0, [x, y]);
      for (let i = 0; i < n; i++) { const d = g.duck ? curve[i] : 1, side = (x[i] - y[i]) * (g.wide - 1) / 2, u = (x[i] + side) * d, v = (y[i] - side) * d; l[i] += u; r[i] += v; sl[i] += u * g.room * g.more; sr[i] += v * g.room * g.more; if (g.echo) into[i] += (u + v) * .5 * g.echo; } g.l = g.r = null; }
    if (echo) echo.run(into, l, r, sl, sr, .5);
    [l, r].forEach((x, c) => { for (const f of this.tone[c]) f.run(x); });
    if (fx.glue) { const top = 10 ** ((fx.glue.above ?? -20) / 10), p = (1 / (fx.glue.ratio ?? 2) - 1) / 2, up = 1 - Math.exp(-1 / (.012 * SR)), fall = 1 - Math.exp(-1 / (.16 * SR)); let e = this.level; for (let i = 0; i < n; i++) { const x = (l[i] * l[i] + r[i] * r[i]) / 2; e += (x - e) * (x > e ? up : fall); const g = e > top ? (e / top) ** p : 1; l[i] *= g; r[i] *= g; sl[i] *= g; sr[i] *= g; } this.level = e; }
  }
}

return { Desk };
})();
// ---- stream.js
const { Stream } = (() => {
// A whole song as a stream of samples: the page's mixing desk in plain JavaScript, for places without Web Audio, such as a service worker.
// Everything is computed just before it is heard, so length costs no waiting. The latest sounds are kept, up to KEEP bytes, for repeats and for jumping about.
// A song: { bpm, beats, notes, trim, wet, band, mix: { instrument: dB } } and for sung ones { words, harmony, voice, vox }. Times are in beats, as score.js writes them.
// fx: effects, see fx.js. double: [{ from, to, gain: dB, seat, seed, of: 'harmony' }], more takes of the same lines (or of the second singer's) laid beside the first, in beats.





const B = 4096, N = 2 * B, TAIL = 3, REVERB = .28, LOUD = 1.8;

/** The page's reverb, a decaying noise that darkens, cut into blocks and kept as spectra. Left in the real part and right in the imaginary one:
 *  out = X * sum + conj(mirrored X) * diff handles both ears in one go. */
let hall;
function reverb() {
  if (hall) return hall; const n = Math.floor(2.2 * SR), r = rng(4), ear = [0, 1].map(() => { let s = 0; return new Float32Array(n).map((_, i) => { const t = i / SR; s += (r() * 2 - 1 - s) * (.75 * Math.exp(-t * 2.2) + .05); return s * Math.exp(-t * 3.1) * Math.min(1, t / .012); }); });
  let e = 0; for (const x of ear) for (const v of x) e += v * v; const g = 10 ** (-58 / 20) / Math.sqrt(e / n / 2) / N, fft = new FFT(N), parts = [];   // the level browsers give a ConvolverNode
  for (let at = 0; at < n; at += B) { const [a, b] = ear.map(x => { const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < B && at + i < n; i++) re[i] = x[at + i] * g; fft.forward(re, im); return [re, im]; }), P = [0, 1, 2, 3].map(() => new Float64Array(N)); for (let k = 0; k < N; k++) { P[0][k] = (a[0][k] + b[0][k]) / 2; P[1][k] = (a[1][k] + b[1][k]) / 2; P[2][k] = (a[0][k] - b[0][k]) / 2; P[3][k] = (a[1][k] - b[1][k]) / 2; } parts.push(P); }
  return hall = { fft, parts };
}
/** The reverb in fast memory: the hall once, and what the last seconds sounded like for a few songs at a time. A song that comes back after losing its place brings its past along. */
let quick; const places = []; function placed(room) {
  const parts = room.h.parts, size = parts.length * 4 * N; if (quick === undefined) { quick = null; if (fast.fits(size * 4 * 5 + (40 << 20))) { quick = fast.keep32(size); parts.forEach((p, i) => p.forEach((x, j) => quick.set(x, (i * 4 + j) * N))); for (let i = 0; i < 4; i++) places.push({ past: fast.keep32(size), room: null }); } } if (!quick) return null;
  let i = places.findIndex(p => p.room === room); if (i < 0) { i = places.length - 1; const p = places[i]; if (p.room) p.room.left = p.past.slice(); if (room.left) p.past.set(room.left); else p.past.fill(0); room.left = null; p.room = room; } const [p] = places.splice(i, 1); places.unshift(p); return p.past;
}
class Room {
  constructor() { this.h = reverb(); this.past = this.h.parts.map(() => [new Float64Array(N), new Float64Array(N)]); this.at = 0; this.pl = new Float32Array(B); this.pr = new Float32Array(B); this.re = new Float64Array(N); this.im = new Float64Array(N); }
  /** Adds the room's answer to the block (sl, sr) onto (l, r). */
  add(sl, sr, l, r) {
    const past = fast.on && placed(this); if (past) { const at = fast.enter(), re = fast.f64(N), im = fast.f64(N), sum = fast.f32(2 * N), L = fast.f32(B).fill(0), R = fast.f32(B).fill(0), M = this.h.parts.length; re.set(this.pl); im.set(this.pr); re.set(sl, B); im.set(sr, B); this.pl.set(sl); this.pr.set(sr);
      fast.run.room(re.byteOffset, im.byteOffset, N, past.byteOffset, quick.byteOffset, M, this.at, sum.byteOffset, L.byteOffset, R.byteOffset, fast.cs.byteOffset, fast.sn.byteOffset); for (let i = 0; i < B; i++) { l[i] += L[i]; r[i] += R[i]; } this.at = (this.at + 1) % M; fast.leave(at); return; }
    const { fft, parts } = this.h, M = parts.length, { re, im } = this, X = this.past[this.at]; for (let i = 0; i < B; i++) { X[0][i] = this.pl[i]; X[1][i] = this.pr[i]; X[0][B + i] = this.pl[i] = sl[i]; X[1][B + i] = this.pr[i] = sr[i]; } fft.forward(X[0], X[1]); re.fill(0); im.fill(0);
    for (let p = 0; p < M; p++) { const [xr, xi] = this.past[(this.at - p + M) % M], [ar, ai, br, bi] = parts[p]; for (let k = 0; k < N; k++) { const m = k ? N - k : 0, a = xr[k], b = xi[k], c = xr[m], d = -xi[m]; re[k] += a * ar[k] - b * ai[k] + c * br[k] - d * bi[k]; im[k] += a * ai[k] + b * ar[k] + c * bi[k] + d * br[k]; } }
    fft.inverse(re, im); for (let i = 0; i < B; i++) { l[i] += re[B + i]; r[i] += im[B + i]; } this.at = (this.at + 1) % M;
  }
}
const KEEP = 160e6, shelf = new Map(), ids = new WeakMap(); let kept = 0, songs = 0;
/** A sound from the shelf, or a new one from make(). held: seconds it must last. */
function shelved(id, held, make) {
  let o = shelf.get(id); if (o && o.held < held) { shelf.delete(id); kept -= o.size; o = null; } if (o) shelf.delete(id); else { o = make(); o.held = held; o.size = o.l.byteLength * (o.r === o.l ? 1 : 2); kept += o.size; }
  shelf.set(id, o); for (const [k, x] of shelf) { if (kept <= KEEP || x === o) break; shelf.delete(k); kept -= x.size; } return o;
}
/** Only as much of a note as will be heard if nobody holds it longer than `held` seconds. A pad is mostly loop, and songs with many short chords would push each other off the shelf. */
function trimmed(o, held) { const n = Math.ceil((held + (o.release || .1) * 1.4) * SR) + 2; if (o.oneShot || n >= o.l.length) return o; const l = o.l.slice(0, n); return { ...o, l, r: o.r === o.l ? l : o.r.slice(0, n), loop: o.loop && n > o.loop[1] ? o.loop : undefined }; }
/** How a StereoPanner spreads a two-channel or a mono sound, as [left to left, right to left, left to right, right to right]. */
const spread = (x, mono) => { if (mono) return [Math.cos((x + 1) * Math.PI / 4), 0, Math.sin((x + 1) * Math.PI / 4), 0]; const near = Math.sin(Math.abs(x) * Math.PI / 2), far = Math.cos(Math.abs(x) * Math.PI / 2); return x > 0 ? [far, 0, near, 1] : [1, near, 0, far]; };
const isKit = ch => BANK[ch].kit;

class Stream {
  /** from: seconds into the song. The same song and position always give the same samples. */
  constructor(song, { from = 0 } = {}) {
    const spb = 60 / song.bpm, v = song.words && VOICES[song.voice], shift = v?.shift || 0, turn = {}, twins = {}; this.length = Math.round((song.secs ?? song.beats * spb + TAIL) * SR); this.pos = Math.min(this.length, Math.round(from * SR)); this.song = song;
    const band = song.band || 1; this.long = new Map(); if (!ids.has(song)) ids.set(song, song.id ?? ++songs); this.tag = ids.get(song);
    this.events = song.notes.map((n, i) => {
      const key = n.key + (isKit(n.ch) ? 0 : shift), at = Math.round(n.t * spb * SR), hold = n.d * spb, hit = n.ch + n.key, take = n.line ? 0 : turn[hit] = ((turn[hit] ?? -1) + 1) % (isKit(n.ch) ? n.key > 48 ? 2 : 4 : BANK[n.ch].takes || 1), vel = layerOf(n.ch, n.vel), id = n.line ? 'line' + i : `${n.ch}.${key}.${vel}.${take}`;
      let seed; if (n.line) { const same = `${n.ch}.${Math.round(n.t * 8)}`; twins[same] = (twins[same] ?? -1) + 1; seed = n.seed ?? Math.round(n.t * 8) + twins[same] * 5003; }   // two flutes that start together are still two people
      return { at, hold, id, n, key, take, vel, seed, gain: (n.vel / 127) ** 2 * band * 10 ** ((song.mix?.[n.ch] || 0) / 20) };
    });
    const struck = {}; for (const e of [...this.events].reverse()) if (e.n.ch === 'grand') { const next = struck[e.key]; if (next < e.at + e.hold * SR) e.hold = Math.max(.02, (next - e.at) / SR); struck[e.key] = e.at; }   // a piano string struck again stops sounding its old note
    // a singer takes a breath wherever the words leave room, and each breath is computed on its own
    if (v) for (const [w, g, seed = v.seed ?? 3, tag = '', seat] of [[song.words, 1], [song.harmony, .45, 11], ...(song.double || []).map((d, i) => [(d.of === 'harmony' ? song.harmony : song.words).filter(n => n.t >= d.from && n.t < d.to), 10 ** ((d.gain ?? -9) / 20), d.seed ?? 40 + i, '+' + i, d.seat ?? 0])]) if (w) for (let i = 0, j = 1, k = 0; i < w.length; i = j++, k++) { while (j < w.length && ((w[j].t - w[j - 1].t - w[j - 1].d) * spb < .3 || (w[j].t - w[i].t) * spb < 3)) j++;
      const part = w.slice(i, j), rest = i ? (w[i].t - w[i - 1].t - w[i - 1].d) * spb : 9, t0 = Math.max(0, part[0].t * spb - .6), last = part.at(-1); this.events.push({ at: Math.round(t0 * SR), id: `voice${g}${tag}.${k}`, seat, hold: 1e9, gain: g * (song.vox ?? .85), end: (last.t + last.d) * spb + 1, sung: () => sing(part.map((n, q) => ({ ...(!q && { rest }), ph: n.ph, vel: n.vel, t: n.t * spb - t0, d: n.d * spb, key: n.key + v.up + shift })), { ...v, seed: seed + k * 7, ...(tag && { gasp: 0, size: v.size * (seed % 2 ? 1.014 : .988), habits: { ...v.habits, sloppy: .011 } }) }).x }); }
    this.desk = song.fx && new Desk(song, spb);
    // start a little early so that the room, and the echo, are already ringing at `from`
    this.clock = Math.max(0, Math.floor(this.pos / B) * B - Math.ceil((1.1 + (this.desk?.memory || 0)) * SR / B) * B); this.events.sort((a, b) => a.at - b.at); this.next = 0; this.live = []; this.choked = {}; this.room = new Room(); this.kept = [];
    for (const e of this.events) { if (e.n && !e.n.line) this.long.set(e.id, Math.max(this.long.get(e.id) || 0, e.hold)); }
    const V = this.vol = LOUD * (song.trim ?? 1); this.send = REVERB * (song.wet || 1) * V;
  }
  /** The sample after which an event is surely silent. Kit pieces and phrases are given their longest. */
  ends(e) { return e.sung ? e.end * SR : e.at + (e.n.line ? e.hold + 1 : isKit(e.n.ch) ? 4 : e.hold + (BANK[e.n.ch].tail ?? (e.n.ch === 'harp' || e.n.ch === 'glock' ? 2.4 : .8))) * SR; }
  make(e) {
    const spb = 60 / this.song.bpm, { n } = e, own = e.sung || n.line;
    const held = own ? 0 : Math.ceil(this.long.get(e.id) * 4) / 4;
    return shelved(own ? `${this.tag}/${e.id}` : e.id, held, () => {
      if (e.sung) { const l = e.sung(); return { l, r: l, oneShot: true }; } if (n.line) return phrase(n.ch, n.line.map(([t, d, k, vel]) => ({ t: t * spb, d: d * spb, key: k + e.key - n.key, vel })), e.seed); return trimmed(render(n.ch, e.key, e.vel, e.take, Math.ceil(held)), held);
    });
  }
  begin(e) {
    const o = this.make(e), ch = e.n?.ch, kit = ch && isKit(ch), mono = !!e.n?.line || e.seat !== undefined, [ll, rl, lr, rr] = spread(e.seat ?? e.n?.seat ?? (ch && BANK[ch].seat || 0), mono), s = e.sung ? .8 : kit ? ch === 'drums' ? .45 : .3 : 1, off = o.oneShot ? Infinity : e.at + e.hold * SR, rel = o.release || .1;
    const v = { e, o, ll: ll * e.gain, rl: rl * e.gain, lr: lr * e.gain, rr: rr * e.gain, send: s, off: Math.round(off), k: Math.exp(-6.9 / rel / SR), end: off + rel * 1.4 * SR, fade: 1, sw: e.n?.swell };
    if (o.choke) { const c = this.choked[o.choke]; if (c && c.off > e.at) { c.off = e.at; c.k = Math.exp(-6.9 / .05 / SR); c.end = e.at + .07 * SR; } this.choked[o.choke] = v; } this.live.push(v);
  }
  block() {
    const l = new Float32Array(B), r = new Float32Array(B), sl = new Float32Array(B), sr = new Float32Array(B), t0 = this.clock, t1 = t0 + B;
    while (this.next < this.events.length && this.events[this.next].at < t1) { const e = this.events[this.next++]; if (this.ends(e) > t0) this.begin(e); }
    const straight = [l, r, sl, sr];
    this.live = this.live.filter(v => {
      const g0 = this.desk?.group(v.e.sung ? 'voice' : v.e.n.ch, B); if (g0) g0.room = v.send; const [l, r, sl, sr] = g0 ? [g0.l, g0.r, g0.sl, g0.sr] : straight;
      const { o, e } = v, loop = o.loop, L = o.l, R = o.r, len = L.length, a = Math.max(0, e.at - t0), z = Math.min(B, v.end - t0); let p = t0 + a - e.at; if (loop && p >= loop[1]) p = loop[0] + (p - loop[0]) % (loop[1] - loop[0]);
      let f = t0 + a > v.off ? v.fade === 1 ? Math.exp(Math.log(v.k) * (t0 + a - v.off)) : v.fade : 1; const { ll, rl, lr, rr, send, k } = v, sw = v.sw, hold = e.hold * SR; let g = 1;
      for (let i = a; i < z; i++) { if (p >= len) { if (!loop) return false; } if (loop && p >= loop[1]) p = loop[0]; const t = t0 + i; if (t > v.off) f *= k; if (sw && !(i & 31)) { const u = Math.min(1, (t - e.at) / hold), x = 10 ** (sw[0] / 20), y = 10 ** (sw[1] / 20); g = x + (y - x) * u; } const x = L[p] * f * g, y = R[p] * f * g, u = x * ll + y * rl, w = x * lr + y * rr; l[i] += u; r[i] += w; sl[i] += u * send; sr[i] += w * send; p++; }
      v.fade = f; return t1 < v.end && (loop || p < len);
    });
    this.desk?.run(t0, l, r, sl, sr);
    for (let i = 0; i < B; i++) { l[i] *= this.vol; r[i] *= this.vol; sl[i] *= this.send; sr[i] *= this.send; } this.room.add(sl, sr, l, r); this.clock = t1; return [l, r];
  }
  /** The next n samples as [left, right], fewer at the end, or null when the song is over. */
  read(n = B) {
    n = Math.min(n, this.length - this.pos); if (n <= 0) return null; const L = new Float32Array(n), R = new Float32Array(n); let got = 0;
    while (got < n) { if (!this.kept.length || this.kept[0][2] <= this.pos) { this.kept = []; const at = this.clock, [l, r] = this.block(); this.kept = [[l, r, at + B]]; if (at + B <= this.pos) continue; }
      const [l, r, end] = this.kept[0], from = B - (end - this.pos), m = Math.min(n - got, B - from); L.set(l.subarray(from, from + m), got); R.set(r.subarray(from, from + m), got); got += m; this.pos += m; }
    return [L, R];
  }
}

return { Stream };
})();
return { Stream };
})();
