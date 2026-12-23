/**
 * Tracker modules played by the browser itself. The service worker renders them with libxmp as a
 * WAV stream (xmp-stream.js), so to the player they are ordinary files: seekable, with an exact
 * length, through the same elements, EQ and crossfade. Without a service worker (plain http,
 * private windows), and for a module libxmp cannot read, the server's MP3 transcode is used.
 */
import { profile } from '#profile';

// What mod-viz checks libxmp against. Rarer formats stay with the server's transcode.
const FORMATS = new Set(['mod', 'xm', 's3m', 'it']);
const RATE = 44100;
const KEEP = 4;  // streams whose channel states are kept: playing, preloaded, and recent

const page = Math.random().toString(36).slice(2, 8);  // frames are broadcast to every tab
const streams = new Map();  // id -> [{at, len, time, state}], in order
const failed = new Set();   // uuids that did not play; the server's transcode until reload
let count = 0;
let ready = false;

export const isModule = (type) => FORMATS.has(String(type || '').toLowerCase().replace(/^\./, ''));
export const engineReady = () => ready;

async function ping() {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) { ready = false; return; }
    ready = await new Promise((resolve) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => resolve(true);
        worker.postMessage({ xmp: 'ping' }, [ch.port2]);
        setTimeout(resolve, 3000, false);  // a worker from before this feature
    });
}

if (globalThis.isSecureContext && navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('controllerchange', ping);
    ping();
    new BroadcastChannel('xmp-stream').onmessage = (e) => {
        const list = streams.get(e.data.id);
        if (list) merge(list, e.data.frames);
    };
}

// A range request sends some frames again; a seek leaves a gap that a later one may fill
function merge(list, add) {
    if (!list.length || add[0].at > list[list.length - 1].at) { list.push(...add); return; }
    for (const f of add) {
        const i = lowerBound(list, f.at);
        if (list[i]?.at !== f.at) list.splice(i, 0, f);
    }
}

function lowerBound(list, at) {
    let lo = 0, hi = list.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].at < at) lo = mid + 1; else hi = mid;
    }
    return lo;
}

const plays = (uuid, type) => ready && isModule(type) && !failed.has(uuid);
const moduleUrl = (uuid, type) => profile.endpoints.moduleUrl(uuid, type.toLowerCase().replace(/^\./, ''));

/** Where to play a song from: null means the server's own stream. */
export function moduleStreamUrl(uuid, type) {
    if (!plays(uuid, type)) return null;
    const id = `${page}-${++count}`;
    streams.set(id, []);
    for (const old of [...streams.keys()].slice(0, -KEEP)) streams.delete(old);
    return `xmp.wav?${new URLSearchParams({ src: moduleUrl(uuid, type), id })}`;
}

/** The scanner marks modules unseekable, which is true of the transcode only. */
export const withEngine = (song) => song && plays(song.uuid, song.type) ? { ...song, seekable: 1 } : song;

/** `audio` could not play this song. True when it was the engine's stream: worth playing again. */
export function moduleFailed(uuid, audio) {
    if (failed.has(uuid) || !/\/xmp\.wav\?/.test(audio.src)) return false;
    failed.add(uuid);
    return true;
}

/** Channel state at `seconds` into what `audio` is playing: { f, prev, frac }, or null. */
export function frameAt(audio, seconds) {
    const id = new URL(audio.currentSrc || 'x:').searchParams.get('id');
    const list = streams.get(id);
    if (!list?.length) return null;
    const at = seconds * RATE;
    const i = lowerBound(list, at + 1) - 1;
    if (i < 0) return null;
    const f = list[i];
    return { f, prev: list[i - 1] || f, frac: Math.min(1, Math.max(0, (at - f.at) / f.len)) };
}

let wasm = null;

/** Names and sample waves, read in the page by its own copy of libxmp. */
export async function loadModule(uuid, type) {
    await import('./xmp.js');
    const base = import.meta.url;
    wasm ??= fetch(new URL('modviz.wasm', base)).then(r => r.arrayBuffer()).then(b => WebAssembly.compile(b));
    const res = await fetch(moduleUrl(uuid, type));
    if (!res.ok) throw new Error(`Could not load the module (${res.status}).`);
    const xmp = await globalThis.Xmp.create(await wasm);
    const err = xmp.load(new Uint8Array(await res.arrayBuffer()));
    if (err) throw new Error(`libxmp could not read this module (error ${err}).`);
    const info = xmp.info();
    const samples = info.samples.map((s, i) => ({
        name: s.name,
        wave: xmp.wave(i),
        loop: s.flags & 2 && s.lpe > s.lps ? [s.lps, s.lpe] : null
    }));
    xmp.unload();
    return { ...info, samples };
}
