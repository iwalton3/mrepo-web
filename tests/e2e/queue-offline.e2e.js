/**
 * queue-offline.e2e.js - queue actions in Work Offline mode, and what the server has after the sync.
 * Real backend; the downloaded songs are really downloaded.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const serverQueue = async () => (await test.apiCall('queue_list')).result.items.map((s) => s.uuid);
const store = () => test.page.evaluate(async () => {
    const { playerStore, audioController } = await import('/stores/player-store.js');
    const s = playerStore.state;
    return { queue: s.queue.map((x) => x.uuid), index: s.queueIndex, song: s.currentSong?.uuid, playing: !audioController.audio.paused };
});
const pending = () => test.page.evaluate(async () => (await (await import('/offline/offline-db.js')).getPendingWrites()).map((w) => w.operation));
const offline = (on) => test.page.evaluate(async (v) => (await import('/offline/offline-store.js')).setWorkOfflineMode(v), on);
const synced = async () => {
    await offline(false);
    await test.page.waitForFunction(async () => {
        const sync = await import('/offline/sync-manager.js');
        return (await (await import('/offline/offline-db.js')).getPendingWriteCount()) === 0 && !sync.isSyncing();
    }, { timeout: 10000, polling: 200 });
    await test.wait(500);
};
const toasts = () => test.page.evaluate(() => [...document.querySelectorAll('.toast-message')].map((e) => e.innerText.trim()).join(' | '));
/** Runs player[method](...args) in the page. */
const player = (method, ...args) => test.page.evaluate(async (m, a) => (await import('/stores/player-store.js')).player[m](...a), method, args);

(async () => {
    await test.setup();
    await test.page.setViewport({ width: 1280, height: 800 });
    await test.login();
    const all = (await test.apiCall('songs_list', { limit: 60 })).result.items;
    const songs = all.filter((s) => s.type !== 'mod' && s.duration_seconds > 20);
    const [A, B, C, D, E] = songs;
    const notHere = songs.slice(10, 13);
    const ids = (list) => list.map((s) => s.uuid).join();

    const playlist = async (name, list) => {
        const { id } = (await test.apiCall('playlists_create', { name })).result;
        await test.apiCall('playlists_add_songs', { playlist_id: id, song_uuids: list.map((s) => s.uuid) });
        return id;
    };
    const here = await playlist('downloaded', [A, B, C]);
    const away = await playlist('not downloaded', notHere);

    /** The server's queue is `list`, the page has loaded it, and the page is offline. */
    const start = async (list, index = 0) => {
        await offline(false);
        await test.apiCall('queue_clear');
        await test.apiCall('queue_add', { song_uuids: list.map((s) => s.uuid) });
        await test.apiCall('queue_set_index', { index });
        await test.goto('/');
        await test.page.reload({ waitUntil: 'networkidle2' });
        await test.wait(600);
        await offline(true);
    };

    await test.goto('/');
    await test.page.evaluate(async (id, unavailable) => {
        await (await import('/offline/offline-audio.js')).downloadPlaylist(id);
        // Its songs are known, their audio is not here
        const db = await import('/offline/offline-db.js');
        await db.saveSetting(`playlist-songs:${unavailable.id}`, unavailable.songs);
        for (const s of unavailable.songs) await db.saveSongMetadata(s);
    }, here, { id: away, songs: notHere });

    await test.test('remove a song, then Play All, then sync: exactly the playlist', async () => {
        await start([D, A, E]);
        await player('removeFromQueue', 0);
        await player('addByPlaylist', here, false, { replace: true });
        await test.assertEqual((await store()).queue.join(), ids([A, B, C]));
        await synced();
        await test.assertEqual((await serverQueue()).join(), ids([A, B, C]));
        await test.assertEqual((await store()).queue.join(), ids([A, B, C]));
    });

    await test.test('Play All works with no stored queue yet', async () => {
        await start([D]);
        await test.page.evaluate(async () => {
            const { openDatabase, STORES } = await import('/offline/offline-db.js');
            const db = await openDatabase();
            await new Promise((done) => { db.transaction(STORES.QUEUE_CACHE, 'readwrite').objectStore(STORES.QUEUE_CACHE).clear().onsuccess = done; });
        });
        await player('addByPlaylist', here, false, { replace: true });
        await test.assertEqual((await store()).queue.join(), ids([A, B, C]));
        await synced();
    });

    await test.test('Play Next, then remove the row below it: that song goes', async () => {
        await start([A, B, C]);
        await player('playNext', D);
        await test.assertEqual((await store()).queue.join(), ids([A, D, B, C]));
        await player('removeFromQueue', 2);
        await test.assertEqual((await store()).queue.join(), ids([A, D, C]));
        await synced();
        await test.assertEqual((await serverQueue()).join(), ids([A, D, C]));
    });

    await test.test('rows on screen are the stored ones, also when only downloaded songs show', async () => {
        const [X, Y] = notHere;
        const shown = async () => {
            await player('reloadQueue');
            return (await store()).queue.join();
        };
        await start([X, A, B, Y, C, A], 1);
        await test.assertEqual(await shown(), ids([A, B, C, A]));
        await player('removeFromQueue', 2);
        await test.assertEqual(await shown(), ids([A, B, A]), 'the third row shown, C, goes');
        await player('playAtIndex', 2);  // the second A
        await test.assertEqual((await store()).queue.length, 3);
        await player('playNext', C);
        await player('removeFromQueue', 0);  // X, as the whole queue shows after a change
        await test.assertEqual((await store()).queue.join(), ids([A, B, Y, A, C]));
        await test.assertEqual((await store()).index, 3);
        await shown();
        await player('reorderQueue', 1, 0);  // B above A
        await synced();
        await test.assertEqual((await serverQueue()).join(), ids([B, A, Y, A, C]));
        const { queueIndex } = (await test.apiCall('queue_list')).result;
        await test.assertEqual(queueIndex, 3, 'the second A is current on the server');
    });

    await test.test('Clear, while playback saves its row, leaves the queue clear', async () => {
        await start([A, B, C]);
        const left = await test.page.evaluate(async (b) => {
            const { queue } = await import('/offline/offline-api.js');
            await Promise.all([queue.setIndex(1), queue.clear(), queue.setIndex(2)]);
            await queue.add([b]);
            return (await queue.list()).items.map((s) => s.uuid).join();
        }, B.uuid);
        await test.assertEqual(left, B.uuid);
        await synced();
        await test.assertEqual((await serverQueue()).join(), B.uuid);
    });

    await test.test('back online and paused: Next and Pause while the queue is read, and that song stays', async () => {
        await start([A, B, C]);
        await test.page.evaluate(() => {
            const real = window.fetch;
            const later = new Promise((r) => { window.letGo = r; });
            window.fetch = async (url, options) => {
                const answer = await real(url, options);
                if (/"queue_list"/.test(options?.body || '')) { window.held = true; await later; }
                return answer;
            };
        });
        await offline(false);
        await test.page.waitForFunction(() => window.held, { timeout: 8000 });
        await test.page.evaluate(async () => {
            const { player } = await import('/stores/player-store.js');
            player.next();
            await new Promise((r) => setTimeout(r, 50));
            player.pause();
            await new Promise((r) => setTimeout(r, 500));
            window.letGo();
        });
        await test.wait(700);
        const now = await store();
        await test.assertEqual(now.song, B.uuid, `it shows ${songs.find((s) => s.uuid === now.song)?.title}`);
        await test.assertEqual((await test.apiCall('queue_list')).result.queueIndex, 1);
        await synced();
    });

    for (const temp of [false, true]) {
        const which = temp ? 'temporary queue' : 'queue';
        for (const [what, act] of [
            ['Play All on songs that are not downloaded', () => player('addByPlaylist', away, false, { replace: true })],
            ['Play Now on a song that is not downloaded', () => player('addToQueue', notHere[0], true)],
        ]) {
            await test.test(`${what} changes nothing (${which})`, async () => {
                await start([A, B]);
                if (temp) {
                    await player('enterTempQueueMode');
                    await player('addToQueue', [A, B]);
                }
                await player('playAtIndex', 0);
                await test.wait(500);
                const before = { ...await store(), pending: (await pending()).filter((o) => o !== 'record' && o !== 'setIndex') };
                await test.assert(before.playing && before.song === A.uuid, 'a downloaded song plays');
                await act();
                await test.wait(700);
                const after = { ...await store(), pending: (await pending()).filter((o) => o !== 'record' && o !== 'setIndex') };
                const said = await toasts();
                if (temp) await player('exitTempQueueMode');
                await synced();
                await test.assertEqual(JSON.stringify(after), JSON.stringify(before));
                await test.assert(said.includes('downloaded'), `it says so: ${said}`);
            });
        }
    }

    await test.test('the connection drops during Play Now: nothing plays on under a song that cannot', async () => {
        await start([A, B]);
        await offline(false);
        await player('playAtIndex', 0);
        await test.wait(500);
        await test.assert((await store()).playing, 'a song plays');
        await test.page.evaluate(() => {
            const real = window.fetch;
            window.restoreFetch = () => { window.fetch = real; };
            window.fetch = (url, options) => /"queue_add"/.test(options?.body || '')
                ? Promise.reject(new TypeError('Failed to fetch')) : real(url, options);
        });
        await player('addToQueue', notHere[0], true);
        await test.wait(500);
        const now = await store();
        await test.page.evaluate(async () => {
            window.restoreFetch();
            (await import('/offline/offline-store.js')).default.state.isOnline = true;
            window.dispatchEvent(new CustomEvent('offline-store-online'));
        });
        await test.assertEqual(JSON.stringify([now.song ?? null, now.playing]), '[null,false]');
        await synced();
    });

    await offline(false);
    for (const id of [here, away]) await test.apiCall('playlists_delete', { playlist_id: id });
    await test.teardown();
})();
