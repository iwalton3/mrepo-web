/**
 * song-loads.e2e.js - what an element is given with each song (its speed), and the crossfade: which
 * song it takes, that nothing else uses its element, and that a song that will not load costs neither
 * the next song nor the history.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

/** Runs fn(ac, player, arg) in the page. */
const inPage = (fn, arg = null) => test.page.evaluate(`(async (arg) => {
    const { audioController: ac, player } = await import('/stores/player-store.js');
    return (${fn})(ac, player, arg);
})(${JSON.stringify(arg)})`);
const until = async (what, fn, arg, ms = 12000) => {
    let last;
    for (const end = Date.now() + ms; Date.now() < end; await test.wait(50)) {
        last = await inPage(fn, arg);
        if (last) return last;
    }
    throw new Error(`${what}: never (${JSON.stringify(await inPage((ac, player) => ({
        song: player.state.currentSong?.title, index: player.state.queueIndex, fading: !!ac._out?.fade, error: player.state.error,
    })))})`);
};
const playing = (uuid) => until(`${uuid} plays`, (ac, player, u) =>
    player.state.currentSong?.uuid === u && !ac.audio.paused && ac.audio.currentTime > 0.1, uuid);
/** The queue is `songs`, the first plays, and the next fade begins `seconds` from now. */
const start = async (songs) => {
    await inPage(async (ac, player, list) => {
        await player.clearQueue();
        await ac.addToQueue(list, true);
    }, songs);
    await playing(songs[0].uuid);
    await until('its length', (ac) => ac.audio.duration > 0 && isFinite(ac.audio.duration));
};
const toFade = () => inPage((ac, player) => { ac.audio.currentTime = ac.audio.duration - player.state.crossfadeDuration - 0.3; });
const rate = () => inPage((ac) => [ac.audio.playbackRate, ac.audio.preservesPitch].join());
const plays = async () => (await test.apiCall('history_list', { limit: 200 })).result.items;

(async () => {
    await test.setup();
    await test.login();
    const songs = (await test.apiCall('songs_list', { limit: 80 })).result.items.filter((s) => s.duration_seconds > 20 && s.type !== 'mod');
    const [A, B, C, D] = songs;
    await test.goto('/history/');
    await test.page.waitForFunction(async () => (await import('/modules/engine.js')).engineReady(), { timeout: 20000 });
    await inPage(async (ac, player) => { await player.setShuffle(false); await player.setRepeatMode('none'); });

    // Requests held by uuid; a stream's URL has it
    const rules = new Map();
    const hold = (song) => {
        let letGo;
        rules.set(song.uuid, new Promise((r) => { letGo = r; }));
        return letGo;
    };
    await test.page.setRequestInterception(true);
    test.page.on('request', async (request) => {
        const uuid = [...rules.keys()].find((u) => request.url().includes(u) && /stream|xmp/.test(request.url()));
        if (uuid) await rules.get(uuid);
        request.continue().catch(() => {});
    });

    // ---- speed -----------------------------------------------------------

    await test.test('a loaded song has the chosen speed and pitch', async () => {
        await start([A, B, C]);
        await inPage((ac) => { ac.setTempoEnabled(true); ac.setTempoRate(1.5); ac.setTempoPitchLock(false); });
        const got = { before: await rate() };
        await inPage((ac) => ac.openTap());
        got.rebuilt = await rate();

        await inPage(async (ac) => { await ac.setCrossfadeEnabled(true); ac.setCrossfadeDuration(2); });
        await playing(A.uuid);
        await toFade();
        await playing(B.uuid);
        got.faded = await rate();
        await until('the fade ends', (ac) => !ac._out?.fade);
        got.afterFade = await rate();
        await inPage((ac) => ac.setCrossfadeEnabled(false));

        await inPage(async (ac, player) => { await player.enterTempQueueMode(); await player.exitTempQueueMode(); await player.resume(); });
        await playing(B.uuid);
        got.restored = await rate();
        await inPage((ac) => { ac.setTempoRate(1); ac.setTempoPitchLock(true); ac.setTempoEnabled(false); });
        const want = '1.5,false';
        await test.assertEqual(JSON.stringify(got), JSON.stringify({
            before: want, rebuilt: want, faded: want, afterFade: want, restored: want,
        }));
    });

    // ---- crossfade -------------------------------------------------------

    await inPage(async (ac) => { await ac.setCrossfadeEnabled(true); ac.setCrossfadeDuration(3); });

    await test.test('shuffling, the song chosen by Play Next fades in', async () => {
        await start([A, B, C]);
        await inPage(async (ac, player, d) => {
            await player.setShuffle(true);
            await player.playNext(d);
            window.random = Math.random;
            Math.random = () => 0.999;  // the last row, if the fade chose for itself
        }, D);
        await toFade();
        await until('the next song', (ac, player, a) => player.state.currentSong.uuid !== a, A.uuid);
        const next = await inPage(async (ac, player) => {
            Math.random = window.random;
            await player.setShuffle(false);
            return player.state.currentSong.uuid;
        });
        await test.assertEqual(next, D.uuid);
    });

    await test.test('Play Next during a fade leaves the fading song alone', async () => {
        await inPage((ac) => ac.setCrossfadeDuration(6));
        await start([A, B, C]);
        await toFade();
        await playing(B.uuid);
        const got = await inPage(async (ac, player, d) => {
            const old = ac.preloadAudio, src = old.src;
            await player.playNext(d);
            await new Promise((r) => setTimeout(r, 4000));  // a preload gives the old element 3 s to end
            return { fading: !!ac._out?.fade, kept: old.src === src && !old.paused };
        }, D);
        await test.assertEqual(JSON.stringify(got), '{"fading":true,"kept":true}');
        await until('the song chosen is loaded after the fade', (ac, player, d) => !ac._out?.fade && ac.preloadedSong?.uuid === d, D.uuid);
        await inPage((ac) => ac.setCrossfadeDuration(3));
    });

    await test.test('Play All while the next song loads: the new songs play', async () => {
        const E = songs[5];  // not loaded by an earlier check: the browser would have it
        const letGo = hold(E);
        await start([A, E]);
        await toFade();
        await until('the fade waits for the song', (ac) => !!ac._out?.fade);
        await test.wait(300);
        await test.assertEqual(await inPage((ac, player, a) => ac.preloadAudio.src.includes(a) && !ac.preloadAudio.paused && ac.audio.readyState < 3, A.uuid), true, 'the old song goes on meanwhile');
        await inPage((ac, player, c) => player.addByFilter({ artist: c.artist, album: c.album }, { replace: true }), C);
        letGo();
        await test.wait(1500);
        const now = await inPage((ac, player) => ({
            uuid: player.state.currentSong.uuid, first: player.state.queue[0].uuid, index: player.state.queueIndex,
            right: ac.audio.src.includes(player.state.queue[0].uuid) && !ac.audio.paused, silent: ac.preloadAudio.paused,
        }));
        await test.assertEqual(JSON.stringify(now), JSON.stringify({ uuid: now.first, first: now.first, index: 0, right: true, silent: true }));
    });

    await test.test('a row put above the next song while it loads', async () => {
        const F = songs[6];
        const letGo = hold(F);
        await start([A, F, C]);
        await toFade();
        await until('the fade waits for the song', (ac) => !!ac._out?.fade);
        await test.wait(300);
        await test.assertEqual(await inPage((ac, player, a) => ac.preloadAudio.src.includes(a) && !ac.preloadAudio.paused && ac.audio.readyState < 3, A.uuid), true, 'the old song goes on meanwhile');
        await inPage((ac, player, d) => player.playNext(d), D);
        letGo();
        await playing(F.uuid);
        await test.assertEqual(await inPage((ac, player) => player.state.queue[player.state.queueIndex].uuid), F.uuid);
    });

    await test.test('a module the engine refuses fades in as the transcode', async () => {
        await start([A, B]);
        const before = (await plays()).length;
        await inPage(async (ac, player) => {
            const { profile } = await import('/profile.js');
            window.moduleUrl = profile.endpoints.moduleUrl;
            profile.endpoints.moduleUrl = () => 'data:application/octet-stream;base64,AAAA';
            player.state.queue[1].type = 'mod';
            ac.preloadedSong = null;
        });
        await toFade();
        await playing(B.uuid);
        const s = await inPage(async (ac) => {
            const { profile } = await import('/profile.js');
            profile.endpoints.moduleUrl = window.moduleUrl;
            return { fading: !!ac._out?.fade, engine: ac.audio.src.includes('xmp.wav') };
        });
        await test.assertEqual(JSON.stringify(s), '{"fading":true,"engine":false}');
        await test.wait(300);
        const after = await plays();
        await test.assertEqual(after.length - before, 1, 'one new entry');
        await test.assertEqual(after.filter((p) => p.song_uuid === A.uuid || p.uuid === A.uuid).length > 0, true);
    });

    await test.test('a module that fails while nothing plays stays quiet, and Play plays it', async () => {
        await inPage(async (ac, player) => { await ac.setCrossfadeEnabled(false); await player.clearQueue(); });
        await inPage(async (ac, player, c) => {
            const { profile } = await import('/profile.js');
            window.moduleUrl = profile.endpoints.moduleUrl;
            profile.endpoints.moduleUrl = () => '/no-such-module';
            await ac.addToQueue([{ ...c, type: 'mod' }]);
            player.state.queue[0].type = 'mod';
            await player.enterTempQueueMode();
            await player.exitTempQueueMode();
        }, C);
        await test.wait(1500);
        const s = await inPage((ac, player) => ({ paused: ac.audio.paused, engine: ac.audio.src.includes('xmp.wav'), seekable: player.state.currentSong.seekable }));
        await inPage((ac, player) => player.resume());
        await playing(C.uuid);
        await inPage(async () => { (await import('/profile.js')).profile.endpoints.moduleUrl = window.moduleUrl; });
        await test.assertEqual(JSON.stringify(s), '{"paused":true,"engine":false,"seekable":0}');
    });

    await test.teardown();
})();
