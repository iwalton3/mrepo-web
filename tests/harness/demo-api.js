/**
 * What tests/demo-backend.test.js and record-demo-api.js share: demo/backend.js in Node, and the comparison of its
 * answers with the real server's.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { isDeepStrictEqual } = require('util');

const BACKEND = path.resolve(__dirname, '..', '..', 'demo', 'backend.js');
const START = Date.UTC(2026, 2, 1, 15);  // the first call; each one is a minute after the one before

/** DemoBackend, in a scope that has only what it needs. `fast`: its waits take a hundredth of the time, and it is quiet. */
function loadBackend({ fast = false } = {}) {
    const scope = fast ? { setTimeout: (run, ms) => setTimeout(run, ms / 100), console: { warn() {}, error() {} } } : { setTimeout, console };
    scope.self = scope;
    vm.runInNewContext(fs.readFileSync(BACKEND, 'utf8'), scope, { filename: BACKEND });
    return scope.DemoBackend;
}

/** A store in memory, which counts how often it was written */
function memoryStore(value = null) {
    return { value, saves: 0, async load() { return this.value; }, async save(state) { this.value = JSON.parse(JSON.stringify(state)); this.saves++; } };
}

const timeOf = (index) => START + index * 60000;
const RANDOM_METHODS = new Set(['songs_random', 'radio_start', 'radio_next', 'radio_queue', 'sca_start_from_queue', 'sca_start_from_playlist',
    'sca_populate_queue', 'sca_populate_queue_ai']);
const isRandom = (method, kwargs) => RANDOM_METHODS.has(method) || kwargs.sort_by === 'random' || !!kwargs.shuffle;

/** Songs as '#uuid', so that the recorded answers stay small; only where all their fields are as in the library */
function packer(library) {
    const songs = new Map(library.map((song) => [song.uuid, song]));
    return function pack(value) {
        if (Array.isArray(value)) return value.map(pack);
        if (value === null || typeof value !== 'object') return value;
        const song = songs.get(value.uuid);
        if (song && Object.keys(song).every((field) => value[field] === song[field])) {
            const more = Object.entries(value).filter(([key]) => !(key in song));
            return more.length ? { '#': song.uuid, ...pack(Object.fromEntries(more)) } : `#${song.uuid}`;
        }
        return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, pack(v)]));
    };
}

const ID = /^[\w-]{22}$/, LASTING = /^[\w-]{24}$/, ENDING = /^\d{10}\.[\w-]{24}$/;  // the last two: signatures of songs
const TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?$/;
/** An answer without what differs from run to run: times, and which songs a random choice took */
function comparable(answer, random) {
    const walk = (value, key) => {
        if (['created_at', 'updated_at', 'oldest'].includes(key) && TIME.test(value)) return value.length > 19 ? 'time with fraction' : 'time';
        if (key === 'rank') return Number(value.toPrecision(9));
        if (random && ['newIndex', 'queueIndex'].includes(key)) return 'any';
        if (random && (typeof value === 'string' && /^#|^[0-9a-f]{8}$/.test(value))) return 'a song';
        if (Array.isArray(value)) return value.map((v) => walk(v));
        if (value === null || typeof value !== 'object') return value;
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]));
    };
    return walk(answer);
}

/** Runs calls on demo/backend.js and compares each answer with the server's */
class Replay {
    constructor(library, store = memoryStore()) {
        this.pack = packer(library);
        this.calls = 0;
        this.ids = new Map();  // the server's random ids and signatures: ours
        this.backend = loadBackend().create({ library, store, now: () => timeOf(this.calls) });
    }

    translate(value, ids) {
        if (typeof value === 'string') return ids.get(value) ?? value;
        if (value === null || typeof value !== 'object') return value;
        return Array.isArray(value) ? value.map((v) => this.translate(v, ids)) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.translate(v, ids)]));
    }

    learnIds(theirs, ours) {
        for (const [key, form] of Object.entries({ share_token: ID, session_id: ID, uuid: ID, sig: LASTING }).concat([['sig', ENDING]])) {
            if (form.test(theirs?.[key]) && form.test(ours?.[key])) this.ids.set(theirs[key], ours[key]);
        }
        for (const list of ['presets', 'items']) theirs?.[list]?.forEach?.((row, i) => this.learnIds(row, ours?.[list]?.[i]));
    }

    async answer(method, kwargs) {
        try {
            return { result: this.pack(JSON.parse(JSON.stringify(await this.backend.call(method, [], this.translate(kwargs, this.ids))))) };
        } catch (error) {
            return { error: error.name, message: error.message };
        }
    }

    /** null, or how our answer differs. `expected`: { result } packed, or { error, message } */
    async compare(method, kwargs, expected) {
        const ours = await this.answer(method, kwargs), random = isRandom(method, kwargs);
        this.calls++;
        this.learnIds(expected.result, ours.result);
        const back = this.translate(ours, new Map([...this.ids].map(([a, b]) => [b, a])));
        const [a, b] = [comparable(expected, random), comparable(back, random)];
        return isDeepStrictEqual(a, b) ? null : { method, kwargs, server: a, demo: b };
    }
}

/** Where two answers differ, in a few lines */
function explain({ method, kwargs, server, demo }) {
    const lines = [];
    const walk = (a, b, at) => {
        if (lines.length > 5 || isDeepStrictEqual(a, b)) return;
        if (a && b && typeof a === 'object' && typeof b === 'object') for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[key], b[key], `${at}.${key}`);
        else lines.push(`${at}: server ${JSON.stringify(a)?.slice(0, 200)}, demo ${JSON.stringify(b)?.slice(0, 200)}`);
    };
    walk(server, demo, '');
    return `${method}(${JSON.stringify(kwargs).slice(0, 300)})\n       ${lines.join('\n       ')}`;
}

module.exports = { loadBackend, memoryStore, packer, Replay, explain, isRandom, timeOf };
