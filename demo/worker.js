// The demo's half of the service worker: it answers what a server would, so the app runs from static files alone.
//   POST <scope>api/            the API, by backend.js
//   GET  <scope>stream/<uuid>   a song, computed while it plays by library/engine.js (from the procedural-gm project)
// tools/build-demo.mjs puts it in front of the app's own sw.js, whose listeners never see these two.
/* global GM, DemoBackend */
importScripts('demo/backend.js', 'demo/library/engine.js');

(() => {  // sw.js and modules/xmp-stream.js share this global scope, and have a RATE and a header() too

const SCOPE = new URL('./', self.location.href).pathname, RATE = 44100, CHUNK = 16384;

// ---- the library, and what the visitor changes in it

/** Asks the server whether it has changed: after an update the engine is new at once, and the songs have to fit it. */
const fetchJson = async (path) => {
    const url = SCOPE + 'demo/library/' + path, res = await fetch(url, { cache: 'no-cache' }).catch(() => fetch(url, { cache: 'force-cache' }));
    if (!res.ok) throw new Error(`Could not load ${path} (${res.status}).`);
    return res.json();
};

/** What the visitor changes is one record in a database of its own. */
const store = (() => {
    let db = null;
    const open = () => db ??= new Promise((resolve, reject) => {
        const req = indexedDB.open('mrepo-demo-backend', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('state');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { db = null; reject(req.error); };
    });
    const run = async (mode, act) => {
        const tx = (await open()).transaction('state', mode), req = act(tx.objectStore('state'));
        return new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve(req.result ?? null);
            tx.onabort = tx.onerror = () => reject(tx.error);
        });
    };
    return { load: () => run('readonly', (s) => s.get('all')), save: (all) => run('readwrite', (s) => s.put(all, 'all')) };
})();

let started = null;
/** The worker may be stopped at any time, so everything is loaded again on the first request after that. */
const start = () => started ??= (async () => {
    const library = await fetchJson('songs.json');
    return { backend: DemoBackend.create({ library, store }), paths: new Map(library.map((s) => [s.uuid, s.demo_path])) };
})().catch((e) => { started = null; throw e; });

/** What a call changed is written a moment later, in one go with its neighbours; the browser must not stop the worker before that. */
const saved = () => start().then(({ backend }) => backend.saved()).catch((e) => console.error('[Demo] Not saved:', e));

async function answerApi(request) {
    let body;
    const { method, kwargs, args } = await request.json().catch(() => ({}));
    try {
        const { backend } = await start();
        body = { success: true, result: await backend.call(method, args || [], kwargs || {}) };
    } catch (e) {
        body = { success: false, error: e.name || 'InternalError', message: e.message };
    }
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// ---- which song goes first

let playing = null;  // the song on show in the page, see build-demo.mjs
self.addEventListener('message', ({ data }) => { if (data?.type === 'DEMO_PLAYING') playing = data.uuid; });

const streams = new Set();  // { uuid, sent, begun, busy, last }: seconds of music given so far, and when it was asked for the last time
const CUSHION = 8, OPENING = 6;  // seconds

/**
 * The player asks for the next song as soon as one is heard. A slow phone can compute one song in time, but not two.
 * So the song that is heard goes first. The next one gets its opening when there is a cushion, which makes Next quick,
 * and the rest of it when the browser wants no more of the first.
 */
function mayRun(me) {
    const all = [...streams], first = all.find((s) => s.uuid === playing) ?? all[0];
    if (!first || first === me || first.uuid === me.uuid) return true;
    const now = performance.now();
    if (!first.busy && now - first.last > 400) return true;
    return me.sent < OPENING && first.sent - (now - first.begun) / 1000 > CUSHION;
}

// ---- songs

let last = null;  // { path, song }: seeks and range requests ask for the same song again
async function songData(uuid) {
    const { paths } = await start(), path = paths.get(uuid);
    if (!path) return null;
    if (last?.path !== path) last = { path, song: await fetchJson(path) };
    return last.song;
}

function header(bytes) {
    const v = new DataView(new ArrayBuffer(44)), str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 4, true);
    v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, bytes, true);
    return new Uint8Array(v.buffer);
}

const toPcm = ([l, r]) => {
    const pcm = new Int16Array(l.length * 2), clip = (x) => Math.max(-32767, Math.min(32767, Math.round(x * 32767)));
    for (let i = 0; i < l.length; i++) { pcm[2 * i] = clip(l[i]); pcm[2 * i + 1] = clip(r[i]); }
    return new Uint8Array(pcm.buffer);
};

async function answerStream(uuid, range) {
    const song = await songData(uuid);
    if (!song) return new Response('No such song', { status: 404 });
    const size = 44 + new GM.Stream(song).length * 4;
    const headers = { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    const m = /^bytes=(\d+)-(\d*)$/.exec(range || '');
    const from = m ? Number(m[1]) : 0, to = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (from > to) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    if (m) headers['Content-Range'] = `bytes ${from}-${to}/${size}`;
    headers['Content-Length'] = String(to - from + 1);

    // A sample is 4 bytes: start at the one that holds `from`, and drop the bytes before it
    const first = Math.max(0, from - 44) >> 2;
    let pos = from < 44 ? 0 : 44 + first * 4, stream = null;
    const me = { uuid, sent: 0, begun: performance.now(), busy: true, last: 0 }, over = () => streams.delete(me);
    streams.add(me);
    const body = new ReadableStream({
        async pull(ctl) {
            me.busy = true;
            // One piece per turn. Between pieces the worker gets to answer the API and other requests.
            await new Promise((next) => setTimeout(next));
            let chunk;
            if (pos < 44) chunk = header(size - 44);
            else {
                while (streams.has(me) && !mayRun(me)) await new Promise((next) => setTimeout(next, 60));
                if (!streams.has(me)) return;  // cancelled meanwhile
                if (!stream) me.begun = performance.now();
                try { stream ??= new GM.Stream(song, { from: first / RATE }); } catch (e) { over(); throw e; }
                let got;
                try { got = stream.read(CHUNK); } catch (e) { over(); throw e; }  // or it would keep the others waiting
                chunk = got ? toPcm(got) : new Uint8Array(Math.min(CHUNK * 4, size - pos));
                me.sent += CHUNK / RATE;
            }
            const a = Math.max(from - pos, 0), b = Math.min(to + 1 - pos, chunk.length);
            pos += chunk.length;
            if (a < b) ctl.enqueue(chunk.subarray(a, b));
            if (pos > to) { over(); ctl.close(); }
            me.busy = false;
            me.last = performance.now();
        },
        cancel: over
    }, { highWaterMark: 1 });
    return new Response(body, { status: m ? 206 : 200, headers });
}

self.addEventListener('fetch', (event) => {
    const { request } = event, { origin, pathname } = new URL(request.url);
    if (origin !== self.location.origin || !pathname.startsWith(SCOPE)) return;
    const path = pathname.slice(SCOPE.length), song = /^stream\/([\w-]+)(\.\w+)?$/.exec(path);
    let answer;
    if (request.method === 'POST' && path === 'api/') answer = answerApi(request);
    else if (request.method === 'GET' && song) answer = answerStream(song[1], request.headers.get('Range'));
    else return;
    event.stopImmediatePropagation();
    if (request.method === 'POST') event.waitUntil(answer.then(saved));
    event.respondWith(answer.catch((e) => new Response(e.message, { status: 502 })));
});
})();
