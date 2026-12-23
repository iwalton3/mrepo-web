// Copied from mod-viz (web/site/xmp-stream.js). Changes: it is imported by sw.js, so sw.js owns
// install/activate and sets XMP_BASE; the wasm comes from the offline cache when it is there;
// it answers a ping, so the page knows the worker in charge has it.
// A tracker module as a WAV file that libxmp renders while it is read, for an <audio>
// element: xmp.wav?src=<module URL>&t=<start ms>&tempo=<%>&volume=<%>&tail=<ms of silence
// after the song>. Nothing here is
// specific to modviz. A classic script (Firefox has no module service workers), in two roles:
// - service worker: answers xmp.wav with a stream. Its exact length comes from a pass that
//   times the song without mixing it, so `ended` fires when the song does (a length that is
//   too long plays on past the end), and ranges work: the browser can pick a dropped stream
//   up where it was. A range is rendered from the stream's start, dropping what comes before.
//   Seeking is a new request with a new t, which is a separate file with its own length.
// - dedicated Worker, where there is no service worker (private windows, plain http):
//   renders the whole song and posts back {blob}.
// With &id=, each player frame's channel state is posted as {id, frames: [{at, len, time,
// total, state}]}, `at` in samples from the stream's start: on BroadcastChannel
// "xmp-stream" from the service worker, to the page from the Worker.
// A page that already has the module can post {module: src, bytes} first, with a port for
// the reply, to save the download; the service worker may have restarted since the reply,
// and then downloads it anyway. With &stamp, the audio carries its own position (stamp.js).
importScripts(XMP_BASE + "xmp.js", XMP_BASE + "stamp.js");

const RATE = 44100, CHUNK = 8192;  // samples per read, about 0.2 s

let wasm = null;
const getWasm = () => wasm ??= caches.match(new URL(XMP_BASE + "modviz.wasm", location).href)
  .then(hit => hit || fetch(XMP_BASE + "modviz.wasm")).then(r => r.arrayBuffer())
  .then(b => WebAssembly.compile(b)).catch(e => { wasm = null; throw e; });

let cached = null;  // {src, bytes}: seeks and tempo changes ask for the same module again

function params(q) {
  const num = (k, d) => q.has(k) ? Number(q.get(k)) : d;
  return { src: new URL(q.get("src"), location).href, t: num("t", 0), tempo: num("tempo", 100),
           volume: num("volume", 100), tail: Math.round(num("tail", 0) * RATE / 1000), id: q.get("id"),
           stamp: q.has("stamp") };
}

async function open({ src, t, tempo, volume }) {
  // Ours from here on: another request may replace `cached` during any await
  let entry = cached;
  if (entry?.src !== src) {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`Could not download the module (${r.status}).`);
    entry = cached = { src, bytes: new Uint8Array(await r.arrayBuffer()) };
  }
  const { bytes } = entry;
  const x = await Xmp.create(await getWasm());
  // Loaded afresh each time: counting plays the song through, which changes the module.
  const toStart = () => {
    const err = x.load(bytes);
    if (err) throw new Error(`libxmp could not play this module (error ${err}).`);
    x.seed(1);  // every request for this stream renders the same bytes (ranges resume it)
    x.start(RATE);
    if (tempo !== 100) x.setTempo(100 / tempo);
    if (volume < 100) x.setVolume(volume);
    if (t > 0) {
      // libxmp seeks to the start of the pattern holding t; render on silently to t, or a
      // seek inside a long pattern goes nowhere. Frames are ~20 ms, so a few thousand at most.
      x.seek(t);
      for (let i = 0; i < 20000 && x.time < t; i++) if (!x.playFrame()) break;
    }
  };
  toStart();
  return { x, toStart };
}

// Whole frames adding up to at least `want` samples: {pcm, frames, n}, or null at the end.
function render(x, at, want, stamp) {
  const parts = [], frames = [];
  let n = 0;
  while (n < want) {
    const f = x.playFrame();
    if (!f) break;
    const len = f.audio.length / 2;
    parts.push(new Uint8Array(f.audio.buffer, f.audio.byteOffset, f.audio.byteLength).slice());
    frames.push({ at: at + n, len, time: x.time, total: x.totalTime, state: f.state });
    n += len;
  }
  if (!n) return null;
  const pcm = new Uint8Array(n * 4);
  let o = 0;
  for (const p of parts) pcm.set(p, o), o += p.length;
  if (stamp) XmpStamp.mark(new Int16Array(pcm.buffer), at);
  return { pcm, frames, n };
}

// 16-bit stereo; `bytes` of data, or 0xFFFFFFFF for unknown (a stream).
function header(bytes) {
  const v = new DataView(new ArrayBuffer(44));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, bytes === 0xFFFFFFFF ? bytes : 36 + bytes, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 4, true); v.setUint16(32, 4, true);
  v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, bytes, true);
  return new Uint8Array(v.buffer);
}

// ---- service worker

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (!url.pathname.endsWith("/xmp.wav")) return;
  e.respondWith(serve(params(url.searchParams), e.request.headers.get("Range"))
    .catch(err => new Response(err.message, { status: 502 })));
});

async function serve(p, range) {
  const { x, toStart } = await open(p);
  const samples = x.count() + p.tail;
  toStart();
  const size = 44 + samples * 4;
  const headers = { "Content-Type": "audio/wav", "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  const m = /^bytes=(\d+)-(\d*)$/.exec(range || "");
  const from = m ? Number(m[1]) : 0, to = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (from > to) {
    x.unload();
    return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
  }
  if (m) headers["Content-Range"] = `bytes ${from}-${to}/${size}`;
  headers["Content-Length"] = String(to - from + 1);

  const chan = p.id && new BroadcastChannel("xmp-stream");
  const done = () => { x.unload(); chan?.close(); };
  let pos = 0;  // bytes of the file produced so far, sent or dropped
  const body = new ReadableStream({
    pull(ctl) {
      // Loops while dropping what comes before the range: pull isn't called again unless
      // this one enqueues something.
      for (;;) {
        // Whole frames, cut to the range, then silence to the length sent: the tail, and
        // a safety net if count and render ever disagreed (check-wasm.py checks they don't).
        let chunk, frames = [];
        if (pos === 0) chunk = header(samples * 4);
        else {
          const r = render(x, (pos - 44) / 4, CHUNK, p.stamp);
          chunk = r ? r.pcm : new Uint8Array(Math.min(CHUNK * 4, size - pos));
          if (r) frames = r.frames.filter(f => 44 + (f.at + f.len) * 4 > from);
        }
        chunk = chunk.subarray(0, size - pos);
        const a = Math.max(from - pos, 0), b = Math.min(to + 1 - pos, chunk.length);
        pos += chunk.length;
        if (frames.length) chan?.postMessage({ id: p.id, frames });
        if (a < b) ctl.enqueue(chunk.subarray(a, b));
        if (pos > to) return ctl.close(), done();
        if (a < b) return;
      }
    },
    cancel: done,
  });
  return new Response(body, { status: m ? 206 : 200, headers });
}

self.addEventListener("message", e => {
  if (e.data?.xmp === "ping") return void e.ports[0]?.postMessage("pong");
  if (!e.data?.module) return;
  cached = { src: new URL(e.data.module, location).href, bytes: e.data.bytes };
  e.ports[0]?.postMessage(true);  // messages and fetches aren't ordered: the page waits for this
});

// ---- dedicated Worker: {render: query string} -> frames..., then {blob} or {error}

self.addEventListener("message", async e => {
  if (typeof e.data?.render !== "string") return;
  const p = params(new URLSearchParams(e.data.render));
  try {
    const { x } = await open(p);
    const parts = [];
    let at = 0, r;
    while ((r = render(x, at, CHUNK * 8, p.stamp))) {
      parts.push(r.pcm);
      at += r.n;
      if (p.id) self.postMessage({ id: p.id, frames: r.frames });
    }
    x.unload();
    parts.push(new Uint8Array(p.tail * 4));
    at += p.tail;
    self.postMessage({ blob: new Blob([header(at * 4), ...parts], { type: "audio/wav" }) });
  } catch (err) {
    self.postMessage({ error: err.message });
  }
});
