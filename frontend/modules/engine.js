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
const KEEP = 4;  // streams whose channel states are kept, beside those an element has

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
    const answered = await new Promise((resolve) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => resolve(true);
        worker.postMessage({ xmp: 'ping' }, [ch.port2]);
        setTimeout(resolve, 3000, false);  // a worker from before this feature
    });
    // Another worker may have taken over meanwhile; it has a ping of its own
    if (worker === navigator.serviceWorker.controller) ready = answered;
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

let wasm = null;
const getWasm = () => wasm ??= fetch(new URL('modviz.wasm', import.meta.url)).then((r) => {
    if (!r.ok) throw new Error(`Could not load the module engine (${r.status}).`);
    return r.arrayBuffer();
}).then((b) => WebAssembly.compile(b)).catch((e) => { wasm = null; throw e; });  // the next module tries again

const plays = (uuid, type) => ready && isModule(type) && !failed.has(uuid);
const moduleUrl = (uuid, type) => profile.endpoints.moduleUrl(uuid, type.toLowerCase().replace(/^\./, ''));

const streamId = (url) => new URL(url || 'x:', location.href).searchParams.get('id');

let elements = () => [];
/** `get` returns the audio elements that play our streams: what they have loaded keeps its states. */
export function setElements(get) { elements = get; }

/** Where to play a song from: null means the server's own stream. */
export function moduleStreamUrl(uuid, type) {
    if (!plays(uuid, type)) return null;
    const id = `${page}-${++count}`;
    streams.set(id, []);
    const inUse = new Set(elements().flatMap((el) => [streamId(el.src), streamId(el.currentSrc)]));
    for (const old of [...streams.keys()].slice(0, -KEEP)) if (!inUse.has(old)) streams.delete(old);
    return `xmp.wav?${new URLSearchParams({ src: moduleUrl(uuid, type), id })}`;
}

/** The scanner marks modules unseekable, which is true of the transcode only. */
export const withEngine = (song) => song && plays(song.uuid, song.type) ? { ...song, seekable: 1 } : song;

/** This song did not play from `url`. True when that was the engine's stream: worth playing again. */
export function moduleFailed(uuid, url) {
    if (failed.has(uuid) || !/(^|\/)xmp\.wav\?/.test(url)) return false;
    failed.add(uuid);
    return true;
}

/** Channel state at `seconds` into what `audio` is playing: { f, prev, frac }, or null. */
export function frameAt(audio, seconds) {
    const list = streams.get(streamId(audio.currentSrc));
    if (!list?.length) return null;
    const at = seconds * RATE;
    const i = lowerBound(list, at + 1) - 1;
    if (i < 0) return null;
    const f = list[i];
    return { f, prev: list[i - 1] || f, frac: Math.min(1, Math.max(0, (at - f.at) / f.len)) };
}

/** Names and sample waves, read in the page by its own copy of libxmp. */
export async function loadModule(uuid, type) {
    await import('./xmp.js');
    const res = await fetch(moduleUrl(uuid, type));
    if (!res.ok) throw new Error(`Could not load the module (${res.status}).`);
    const xmp = await globalThis.Xmp.create(await getWasm());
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
