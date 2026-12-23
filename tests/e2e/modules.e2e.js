/**
 * modules.e2e.js - tracker modules played by the browser (frontend/modules).
 *
 * The fixture library has no modules, so the page builds a small one and the engine is pointed at
 * it; the song it belongs to is a real one, which is what the server's stream then answers with.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const SECONDS = 4 * 64 * 6 * 0.02;  // 4 patterns of 64 rows, 6 ticks a row, 125 BPM

/** Plays song number `index` as a module whose file is `file`: 'module', or a URL. */
const play = (index, file, restored = false) => test.page.evaluate(async (index, file, restored) => {
    const { profile } = await import('/profile.js');
    const { player, playerStore } = await import('/stores/player-store.js');
    const { songs } = await import('/api/music-api.js');
    if (file === 'module') {
        // M.K.: title, 31 sample headers, order list, one pattern with a note, one looped sample
        const b = new Uint8Array(1084 + 1024 + 64);
        b.set([0, 32, 0, 64, 0, 0, 0, 32], 20 + 22);
        b[950] = 4; b[951] = 127;
        b.set([77, 46, 75, 46], 1080);
        b.set([0x01, 0xAC, 0x10, 0], 1084);
        for (let i = 0; i < 64; i++) b[1084 + 1024 + i] = i < 32 ? 60 : 196;
        file = 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...b));
    }
    profile.endpoints.moduleUrl = () => file;
    const song = (await songs.list({ limit: 10 })).items[index];
    const module = { ...song, type: 'mod', seekable: 0 };
    if (!restored) return void await player.play(module);
    // As a page load leaves it: a song on show, nothing loaded yet
    playerStore.state.currentSong = module;
    await player.togglePlayPause();
}, index, file, restored);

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

    await test.teardown();
})();
