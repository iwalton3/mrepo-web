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

    const letters = (uuids) => uuids.map((u) => 'ABCDE'[[A, B, C, D, E].findIndex((s) => s.uuid === u)] ?? '-').join('');
    const onServer = async () => {
        const { items, queueIndex } = (await test.apiCall('queue_list')).result;
        return `${letters(items.map((s) => s.uuid))} ${letters([items[queueIndex]?.uuid])}`;
    };
    /** The queue on screen, and the song of the marked row. */
    const onScreen = async () => {
        const s = await store();
        return `${letters(s.queue)} ${letters([s.queue[s.index]])}`;
    };
    /** Two changes at once, as names of player methods with their arguments. */
    const atOnce = (...calls) => test.page.evaluate(async (all) => {
        const { player } = await import('/stores/player-store.js');
        await Promise.all(all.map(([m, ...a]) => player[m](...a)));
    }, calls);

    await test.test('two removals at once: the two chosen songs go', async () => {
        await start([A, B, C, D], 3);
        await atOnce(['removeFromQueue', 0], ['removeFromQueue', 1]);
        await test.wait(200);
        await test.assertEqual(await onScreen(), 'CD D');
        await synced();
        await test.assertEqual(await onServer(), 'CD D');
    });

    await test.test('two moves at once: each takes the song it was given', async () => {
        await start([A, B, C, D], 0);
        await atOnce(['reorderQueue', 0, 3], ['reorderQueue', 1, 0]);  // A to the end, B to the top
        await test.wait(200);
        await test.assertEqual(await onScreen(), 'BCDA A');
        await synced();
        await test.assertEqual(await onServer(), 'BCDA A');
    });

    await test.test('a removal during a sort holds', async () => {
        await start([C, B, A], 0);
        await atOnce(['sortQueue', 'title', 'asc'], ['removeFromQueue', 1]);
        await test.wait(200);
        const want = [A, C].sort((x, y) => x.title.toLowerCase() < y.title.toLowerCase() ? -1 : 1);
        await test.assertEqual(await onScreen(), `${letters(want.map((s) => s.uuid))} C`);
        await synced();
        await test.assertEqual(await onServer(), `${letters(want.map((s) => s.uuid))} C`);
    });

    await test.test('a queue that cannot be stored leaves no write for the sync either', async () => {
        await start([A, B]);
        const before = (await pending()).length;
        const said = await test.page.evaluate(async (id) => {
            const { player } = await import('/stores/player-store.js');
            const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function (...args) {
                const request = put.apply(this, args);
                if (this.name === 'queue-cache') this.transaction.abort();
                return request;
            };
            await player.addByPlaylist(id, false, { replace: true });
            IDBObjectStore.prototype.put = put;
            return [...document.querySelectorAll('.toast-message')].map((e) => e.innerText).join();
        }, here);
        await test.assertEqual((await pending()).length, before);
        await test.assert(said.includes('Your queue has not changed'), said);
        await synced();
        await test.assertEqual(await onServer(), 'AB A');
    });

    /** Offline, the queue is sorted by title with its second song playing. */
    const byTitle = [A, B, C].sort((x, y) => x.title.toLowerCase() < y.title.toLowerCase() ? -1 : 1);
    const sorted = letters(byTitle.map((s) => s.uuid)), last = byTitle[2];
    const sortOffline = async () => {
        await start([byTitle[0], last, byTitle[1]], 1);
        await player('playAtIndex', 1);
        await test.wait(400);
        await player('sortQueue', 'title', 'asc');
        await test.wait(200);
    };

    await test.test('a sort made offline is kept, and the playing song stays the current one', async () => {
        await sortOffline();
        await test.assertEqual(await onScreen(), `${sorted} ${sorted[2]}`);
        await synced();
        await test.assertEqual(await onServer(), `${sorted} ${sorted[2]}`);
        await test.assertEqual(await onScreen(), `${sorted} ${sorted[2]}`);
    });

    await test.test('songs added offline can be sorted by year', async () => {
        const dated = (await test.apiCall('songs_list', { limit: 200 })).result.items.filter((s) => s.year).sort((x, y) => y.year - x.year);
        const [newer, older] = [dated[0], dated.at(-1)];
        await test.assert(newer.year > older.year, 'the library has two years');
        await start([A]);
        const got = await test.page.evaluate(async (pair) => {
            const db = await import('/offline/offline-db.js');
            const { queue } = await import('/offline/offline-api.js');
            for (const s of pair) await db.saveSongMetadata(s);
            await queue.clear();
            await queue.add(pair.map((s) => s.uuid));
            await queue.sort('year', 'asc');
            return (await queue.list()).items.map((s) => s.uuid).join();
        }, [newer, older]);
        await synced();
        await test.assertEqual(got, ids([older, newer]));
        await test.assertEqual((await serverQueue()).join(), ids([older, newer]));
    });

    await test.test('a row removed after a sort, both offline: that row goes on the server', async () => {
        await sortOffline();
        await player('removeFromQueue', 0);
        await synced();
        await test.assertEqual(await onServer(), `${sorted.slice(1)} ${sorted[2]}`);
    });

    await test.test('a row played offline stays the current one when another device has removed one above it', async () => {
        await start([A, B, C]);
        await player('playAtIndex', 1);
        await test.wait(300);
        await test.page.evaluate((uuid) => fetch('/api/', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ method: 'queue_remove', args: [], kwargs: { items: [{ position: 0, uuid }] }, version: 2 }) }), A.uuid);
        await synced();
        await test.assertEqual(await onServer(), 'BC B');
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
