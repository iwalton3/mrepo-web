// modviz.wasm (libxmp + src/modviz.c) behind a small class. Used by the page,
// xmp-stream.js and web/test/. One module loaded per instance. A classic script, not a
// module, so the service worker can importScripts it (Firefox has no module service
// workers); modules import it for the side effect and take globalThis.Xmp.

const ENOSYS = 52, EBADF = 8;

// libxmp is only given modules from memory, so none of these should do real work;
// they exist because wasi-libc links its stdio/env startup.
function wasiStubs(getMemory) {
  const stub = () => ENOSYS;
  return {
    wasi_snapshot_preview1: {
      environ_sizes_get(count, size) {
        const v = new DataView(getMemory().buffer);
        v.setUint32(count, 0, true);
        v.setUint32(size, 0, true);
        return 0;
      },
      environ_get: () => 0,
      clock_time_get(id, precision, out) {
        new DataView(getMemory().buffer).setBigUint64(out, BigInt(Date.now()) * 1000000n, true);
        return 0;
      },
      fd_prestat_get: () => EBADF,  // no preopened directories
      fd_close: stub, fd_fdstat_get: stub, fd_fdstat_set_flags: stub, fd_prestat_dir_name: stub,
      fd_read: stub, fd_seek: stub, fd_write: stub, path_filestat_get: stub, path_open: stub,
      proc_exit(code) { throw new Error(`modviz.wasm exited (${code})`); },
    },
  };
}

class Xmp {
  static async create(module) {
    const self = new Xmp();
    let inst;
    inst = await WebAssembly.instantiate(module, wasiStubs(() => inst.exports.memory));
    self._init(inst);
    return self;
  }

  _init(inst) {
    this.x = inst.exports;
    this.x._initialize();
  }

  // Views must be made after each call: memory growth detaches old ones.
  get _heap() { return this.x.memory.buffer; }

  _str(ptr) {
    const b = new Uint8Array(this._heap, ptr);
    const n = b.indexOf(0);
    // Latin-1, as xmplib.text() (bytes are code points).
    return String.fromCharCode(...b.subarray(0, n)).trim();
  }

  // Returns 0 or a negative libxmp error code.
  load(bytes) {
    const p = this.x.mv_alloc(bytes.length);
    new Uint8Array(this._heap, p, bytes.length).set(bytes);
    const err = this.x.mv_load(p, bytes.length);
    this.x.mv_free(p);
    return err;
  }

  info() {
    const x = this.x;
    const samples = [];
    for (let i = 0; i < x.mv_samples(); i++) {
      samples.push({ name: this._str(x.mv_sample_name(i)), len: x.mv_sample_len(i),
                     flags: x.mv_sample_flags(i), lps: x.mv_sample_lps(i), lpe: x.mv_sample_lpe(i) });
    }
    const instruments = [];
    for (let i = 0; i < x.mv_instruments(); i++) instruments.push(this._str(x.mv_instrument_name(i)));
    return { name: this._str(x.mv_name()), type: this._str(x.mv_type()), channels: x.mv_channels(),
             samples, instruments };
  }

  // Sample i as mono floats in [-1, 1).
  wave(i) {
    const n = this.x.mv_sample_len(i);
    if (n <= 0) return new Float32Array(0);
    const p = this.x.mv_alloc(n * 4);
    this.x.mv_sample_wave(i, p);
    const out = new Float32Array(this._heap, p, n).slice();
    this.x.mv_free(p);
    return out;
  }

  // xmplib.sample_hash as hex, or null for an empty sample.
  hash(i) {
    const p = this.x.mv_alloc(16);
    const ok = this.x.mv_sample_hash(i, p) === 0;
    const hex = ok ? [...new Uint8Array(this._heap, p, 16)].map(b => b.toString(16).padStart(2, "0")).join("") : null;
    this.x.mv_free(p);
    return hex;
  }

  unload() { this.x.mv_unload(); }

  start(rate) { return this.x.mv_start(rate); }

  // One player frame: {audio: Int16Array (interleaved stereo, a view to copy before the
  // next call), state: Int32Array (period, position, sample, instrument, volume, note per
  // channel)}, or null at the end of the song.
  playFrame() {
    const n = this.x.mv_play_frame();
    if (!n) return null;
    return { audio: new Int16Array(this._heap, this.x.mv_buffer(), n * 2),
             state: new Int32Array(this._heap, this.x.mv_state(), this.x.mv_channels() * 6).slice() };
  }

  // Samples (stereo frames) left from here, as playFrame would render them, without mixing.
  // Load again before playing: a play-through changes the module (see mv_count).
  count() { return this.x.mv_count(); }
  // Seeds libxmp's RNG (random LFOs, volume/pan swing), otherwise seeded from the clock
  // by load().
  seed(n) { this.x.mv_seed(n); }

  get time() { return this.x.mv_time(); }            // ms, of the current frame
  get totalTime() { return this.x.mv_total_time(); }  // ms, libxmp's estimate
  seek(ms) { return this.x.mv_seek(ms); }
  // factor = 100 / tempo%: it scales frame duration (see modviz.py load()).
  setTempo(factor) { return this.x.mv_set_tempo(factor); }
  // Player volume, 0..100%; must follow start(), which resets it.
  setVolume(pct) { return this.x.mv_set_volume(pct); }
}
globalThis.Xmp = Xmp;
