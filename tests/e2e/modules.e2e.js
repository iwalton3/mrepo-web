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
