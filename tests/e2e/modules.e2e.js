/**
 * modules.e2e.js - tracker modules played by the browser (frontend/modules).
 *
 * The fixture library has no modules, so the page builds a small one and the engine is pointed at
 * it; the song it belongs to is a real one, which is what the server's stream then answers with.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const SECONDS = 4 * 64 * 6 * 0.02;  // 4 patterns of 64 rows, 6 ticks a row, 125 BPM

/** A small module as a data: URL. */
const moduleFile = () => {
    // M.K.: title, 31 sample headers, order list, one pattern with a note, one looped sample
    const b = new Uint8Array(1084 + 1024 + 64);
    b.set([0, 32, 0, 64, 0, 0, 0, 32], 20 + 22);
    b[950] = 4; b[951] = 127;
    b.set([77, 46, 75, 46], 1080);
    b.set([0x01, 0xAC, 0x10, 0], 1084);
    for (let i = 0; i < 64; i++) b[1084 + 1024 + i] = i < 32 ? 60 : 196;
    return 'data:application/octet-stream;base64,' + Buffer.from(b).toString('base64');
};

/** Plays song number `index` as a module whose file is `file`: 'module', or a URL. */
const play = (index, file, restored = false) => test.page.evaluate(async (index, file, restored) => {
    const { profile } = await import('/profile.js');
    const { player, playerStore } = await import('/stores/player-store.js');
    const { songs } = await import('/api/music-api.js');
    profile.endpoints.moduleUrl = () => file;
    const song = (await songs.list({ limit: 10 })).items[index];
    const module = { ...song, type: 'mod', seekable: 0 };
    if (!restored) return void await player.play(module);
    // As a page load leaves it: a song on show, nothing loaded yet
    playerStore.state.currentSong = module;
    await player.togglePlayPause();
}, index, file === 'module' ? moduleFile() : file, restored);

const state = () => test.page.evaluate(async () => {
    const { audioController, playerStore } = await import('/stores/player-store.js');
    const a = audioController.audio, s = playerStore.state;
    return {
        engine: a.src.includes('/xmp.wav?'), time: a.currentTime, duration: a.duration, paused: a.paused,
        playing: s.isPlaying, error: s.error, seekable: s.currentSong?.seekable,
    };
});

const waitFor = async (what, check) => {
    let s;
    for (let i = 0; i < 80; i++) {
        s = await state();
        if (check(s)) return s;
        await test.wait(100);
    }
    throw new Error(`${what}: ${JSON.stringify(s)}`);
};

(async () => {
    await test.setup();
    await test.login();
    await test.goto('/browse/');
    await test.page.waitForFunction(async () => (await import('/modules/engine.js')).engineReady(), { timeout: 20000 });

    await test.test('a module plays in the browser: exact length, and it seeks', async () => {
        await play(0, 'module');
        const s = await waitFor('should play', (s) => s.engine && s.time > 0.1);
        await test.assert(Math.abs(s.duration - SECONDS) < 0.2, `length ${s.duration}, expected ${SECONDS}`);
        await test.assertEqual(s.seekable, 1);
        await test.page.evaluate(async () => (await import('/stores/player-store.js')).player.seek(20));
        await waitFor('should play on from 20 s', (s) => s.time > 20.1 && !s.paused);
    });

    await test.test('a module clicked in Files plays in the browser, also into the temporary queue', async () => {
        const song = (await test.apiCall('songs_list', { limit: 10 })).result.items[4];
        const sql = (text) => new (require('node:sqlite').DatabaseSync)(process.env.TEST_DB).exec(text);
        sql(`UPDATE songs SET type = 'mod' WHERE uuid = '${song.uuid}'`);
        try {
            await play(0, 'module');  // points the engine at a module file
            await test.goto(`/browse/path/${encodeURIComponent(song.file.replace(/^\/|\/[^/]*$/g, ''))}/`);
            await test.page.waitForFunction((u) => document.querySelector('browse-page')?.getFilteredItems?.().some((r) => r?.uuid === u), { timeout: 8000 }, song.uuid);
            await test.page.evaluate(async (uuid) => {
                const { player } = await import('/stores/player-store.js');
                await player.enterTempQueueMode();
                const page = document.querySelector('browse-page');
                const rows = page.getFilteredItems();
                const row = rows.find((r) => r?.uuid === uuid);
                if (row.type !== 'file') throw new Error(`a Files row has type ${row.type}`);
                await player.addToQueue([row, rows.find((r) => r?.uuid && r.uuid !== uuid), row], true);
            }, song.uuid);
            const s = await waitFor('should play', (s) => s.time > 0.1);
            const queue = await test.page.evaluate(async () => (await import('/stores/player-store.js')).playerStore.state.queue.map((r) => `${r.type} ${r.uuid}`));
            await test.assert(s.engine, 'by the engine, not the transcode');
            await test.assertEqual(queue[0], `mod ${song.uuid}`);
            await test.assertEqual(queue[2], `mod ${song.uuid}`, 'order and duplicates stay');
        } finally {
            await test.page.evaluate(async () => (await import('/stores/player-store.js')).player.exitTempQueueMode());
            sql(`UPDATE songs SET type = '${song.type}' WHERE uuid = '${song.uuid}'`);
        }
    });

    await test.test('a module on show since the page loaded seeks too', async () => {
        await test.page.reload({ waitUntil: 'networkidle2' });
        await test.page.waitForFunction(async () => (await import('/modules/engine.js')).engineReady(), { timeout: 20000 });
        await play(2, 'module', true);
        await waitFor('should play', (s) => s.engine && s.time > 0.1);
        await test.page.evaluate(async () => (await import('/stores/player-store.js')).player.seek(20));
        await waitFor('should play on from 20 s', (s) => s.time > 20.1 && !s.paused);
    });

    await test.test('a module it cannot read falls back to the server, without an error', async () => {
        await play(1, '/config.js');
        const s = await waitFor('should play the transcode', (s) => !s.engine && s.time > 0.1);
        await test.assertEqual(s.error, null);
        await test.assert(s.playing && !s.paused, 'should be playing');
        await test.assert(!s.seekable, 'a transcode is not seekable');
    });

    await test.test('two modules opened at once keep their own bytes', async () => {
        const source = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/modules/xmp-stream.js'), 'utf8');
        const loaded = [];
        const world = require('vm').createContext({
            URL, Uint8Array, location: 'http://x/', console, XMP_BASE: 'http://x/', caches: { match: async () => null },
            self: { addEventListener() {} }, importScripts() {},
            WebAssembly: { compile: async () => ({}) },
            // The first download takes longer; both are in before either engine is made
            fetch: async (url) => {
                await test.wait(String(url).endsWith('/a.mod') ? 20 : 10);
                return { ok: true, arrayBuffer: async () => new TextEncoder().encode(String(url)).buffer };
            },
            Xmp: { create: async () => {
                await test.wait(60);
                const x = { seed() {}, start() {}, load(bytes) { x.bytes = new TextDecoder().decode(bytes); return 0; } };
                loaded.push(x);
                return x;
            } },
        });
        require('vm').runInContext(source, world);
        const open = (name) => world.open({ src: `http://x/${name}.mod`, t: 0, tempo: 100, volume: 100 });
        const [a, b] = await Promise.all([open('a'), open('b')]);
        await test.assertEqual([a.x.bytes, b.x.bytes].join(), 'http://x/a.mod,http://x/b.mod');
    });

    await test.test('an old worker that never answers does not switch the engine off', async () => {
        const ready = await test.page.evaluate(async () => {
            const real = navigator.serviceWorker;
            const fake = new EventTarget();
            fake.controller = { postMessage() {} };
            Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: fake });
            try {
                const engine = await import('/modules/engine.js?old-worker');
                fake.controller = { postMessage: (m, [port]) => port.postMessage(true) };
                fake.dispatchEvent(new Event('controllerchange'));
                await new Promise((r) => setTimeout(r, 300));
                const before = engine.engineReady();
                await new Promise((r) => setTimeout(r, 3000));  // the old one's time is up
                return [before, engine.engineReady()].join();
            } finally {
                Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: real });
            }
        });
        await test.assertEqual(ready, 'true,true');
    });

    await test.test('one failed download of the engine does not cost the next module its channels', async () => {
        const got = await test.page.evaluate(async (file) => {
            const { profile } = await import('/profile.js');
            profile.endpoints.moduleUrl = () => file;
            const engine = await import('/modules/engine.js?failed-download');
            const real = window.fetch;
            let failed = false;
            window.fetch = (url, options) => {
                if (!failed && String(url).includes('modviz.wasm')) { failed = true; return Promise.resolve(new Response('', { status: 503 })); }
                return real(url, options);
            };
            try {
                const first = await engine.loadModule('1', 'mod').then(() => 'loaded', () => 'failed');
                const second = await engine.loadModule('2', 'mod').then((m) => m.samples.length, (e) => e.message);
                return [first, second].join();
            } finally { window.fetch = real; }
        }, await moduleFile());
        await test.assertEqual(got, 'failed,31');
    });

    await test.test('the playing stream keeps its channel states, however many are chosen after it', async () => {
        const frames = await test.page.evaluate(async (file) => {
            const { player, audioController: ac } = await import('/stores/player-store.js');
            const { profile } = await import('/profile.js');
            const { songs } = await import('/api/music-api.js');
            const { frameAt } = await import('/modules/engine.js');
            profile.endpoints.moduleUrl = () => file;
            const list = (await songs.list({ limit: 20 })).items.slice(8, 15).map((s) => ({ ...s, type: 'mod' }));
            await player.enterTempQueueMode();
            await ac.addToQueue(list[0], true);
            await new Promise((r) => setTimeout(r, 500));
            const before = !!frameAt(ac.audio, 0.3);
            for (const s of list.slice(1)) {
                await player.playNext(s);
                await new Promise((r) => setTimeout(r, 60));
            }
            const after = !!frameAt(ac.audio, 0.3);
            await player.exitTempQueueMode();
            return [before, after].join();
        }, await moduleFile());
        await test.assertEqual(frames, 'true,true');
    });

    await test.test('the loop page plays the transcode of a module the engine refuses', async () => {
        const song = (await test.apiCall('songs_list', { limit: 10 })).result.items[5];
        const sql = (text) => new (require('node:sqlite').DatabaseSync)(process.env.TEST_DB).exec(text);
        sql(`UPDATE songs SET type = 'mod' WHERE uuid = '${song.uuid}'`);
        try {
            await test.page.evaluate(async () => { (await import('/profile.js')).profile.endpoints.moduleUrl = () => '/config.js'; });
            await test.goto(`/loopsong/${song.uuid}/`);
            const got = await test.page.evaluate(async () => {
                const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); return f(); };
                await until(() => document.querySelector('loopsong-page')?._audioUrl);
                const page = document.querySelector('loopsong-page');
                const engine = page._audioUrl.includes('xmp.wav');
                await page._decodeSong().then((s) => page._useSong(s), (e) => { page.state.error = e.message; });
                return [engine, !!page._audioBuffer, page.state.error].join();
            });
            await test.assertEqual(got, 'true,true,');
        } finally {
            sql(`UPDATE songs SET type = '${song.type}' WHERE uuid = '${song.uuid}'`);
        }
    });

    await test.test('a module that fails after the page has moved on: the next song is the one that loops', async () => {
        const [a, b] = (await test.apiCall('songs_list', { limit: 12 })).result.items.filter((s) => !['mod', 'xm', 'it', 's3m'].includes(s.type)).slice(5, 7);
        const sql = (text) => new (require('node:sqlite').DatabaseSync)(process.env.TEST_DB).exec(text);
        sql(`UPDATE songs SET type = 'mod' WHERE uuid = '${a.uuid}'`);
        try {
            await test.page.evaluate(async () => { (await import('/profile.js')).profile.endpoints.moduleUrl = () => '/config.js'; });
            await test.goto(`/loopsong/${a.uuid}/`);
            const got = await test.page.evaluate(async (b) => {
                const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); return f(); };
                const page = await until(() => { const p = document.querySelector('loopsong-page'); return p?._audioUrl && p; });
                const real = window.fetch, asked = [];
                let letGo;
                const later = new Promise((r) => { letGo = r; });
                window.fetch = async (url, options) => {
                    if (/xmp\.wav/.test(url)) await later;
                    if (!options?.body) asked.push(String(url));
                    return real(url, options);
                };
                page.togglePlay();
                await new Promise((r) => setTimeout(r, 300));
                window.location.hash = `/loopsong/${b}/`;
                await until(() => page._currentUuid === b && page._audioUrl);
                letGo();
                await new Promise((r) => setTimeout(r, 1500));
                asked.length = 0;
                await page.togglePlay();
                await until(() => page.state.isPlaying || page.state.error);
                window.fetch = real;
                const playing = page.state.isPlaying;
                if (playing) await page.togglePlay();
                return { its: page._audioUrl.includes(b), asked: asked.length > 0 && asked.every((u) => u.includes(b)), playing, error: page.state.error };
            }, b.uuid);
            await test.assertEqual(JSON.stringify(got), '{"its":true,"asked":true,"playing":true,"error":null}');
        } finally {
            sql(`UPDATE songs SET type = '${a.type}' WHERE uuid = '${a.uuid}'`);
        }
    });

    await test.teardown();
})();
