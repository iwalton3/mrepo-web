/**
 * offline-sync.e2e.js - everything but the queue's own changes that can be done offline, and what the server
 * has after the sync. (The queue: queue-offline and playback-rules.) The last cases cut the connection itself,
 * of the page and of its service worker, instead of switching to Work Offline.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const call = async (method, kwargs) => {
    const { result, error, message } = await test.apiCall(method, kwargs);
    if (error) throw new Error(`${method}: ${message || error}`);
    return result;
};
/** Runs f({offline, db, sync, network, player}, ...args) in the page. */
let calls = 0;
const inPage = (f, ...args) => test.page.evaluate(async (n, f, args) => {
    const [offline, db, sync, network, { player }] = await Promise.all(['/offline/offline-api.js', '/offline/offline-db.js',
        '/offline/sync-manager.js', '/offline/offline-store.js', '/stores/player-store.js'].map((x) => import(x)));
    const value = await (0, eval)(`(${f})`)({ offline, db, sync, network, player }, ...args);
    window.outcome = { n, value };
    return value;
}, ++calls, f.toString(), args).catch(async (e) => {
    // Now and then Chrome loses the answer of a call that has finished: it is on the window as well
    if (!/Promise was collected/.test(e.message)) throw e;
    await test.page.waitForFunction((n) => window.outcome?.n === n, { timeout: 5000 }, calls);
    return test.page.evaluate(() => window.outcome.value);
});
const workOffline = (on) => inPage(({ network }, on) => network.setWorkOfflineMode(on), on);
const waiting = () => inPage(async ({ db }) => (await db.getPendingWrites()).map((w) => `${w.type}.${w.operation}`).join());
/** Until the sync is through and nothing waits. */
const synced = async () => {
    await test.page.waitForFunction(async () => (await (await import('/offline/offline-db.js')).getPendingWriteCount()) === 0
        && !(await import('/offline/sync-manager.js')).isSyncing(), { timeout: 15000, polling: 200 })
        .catch(async () => { throw new Error(`still waiting: ${await waiting()}`); });
    await test.wait(300);
};
/** Does f in Work Offline mode, checks what it leaves for the sync, and syncs. */
const offline = async (writes, f, ...args) => {
    await workOffline(true);
    let result;
    try {
        result = await inPage(f, ...args);
        await test.assertEqual(await waiting(), writes, `waiting: ${await waiting()}`);
    } finally {
        await workOffline(false);
    }
    await synced();
    return result;
};

(async () => {
    await test.setup();
    await test.login();
    const songs = (await call('songs_list', { limit: 60 })).items.filter((s) => s.type !== 'mod' && s.duration_seconds > 20).slice(0, 7);
    const [A, B, C, D, E] = songs.map((s) => s.uuid);
    const letters = (list) => list.map((s) => 'ABCDEFG'[songs.findIndex((x) => x.uuid === s.uuid)] ?? '?').join('');
    const inPlaylist = async (id) => letters((await call('playlists_get_songs', { playlist_id: id })).items);
    const inQueue = async () => letters((await call('queue_list')).items);
    const named = async (name) => (await call('playlists_list')).items.filter((p) => p.name === name);
    /** A playlist on the server that the page knows, with its songs. */
    const playlist = async (name, list) => {
        const { id } = await call('playlists_create', { name });
        await call('playlists_add_songs', { playlist_id: id, song_uuids: list });
        await inPage(async ({ offline }, id) => { await offline.playlists.list(true); await offline.playlists.getSongs(id); }, id);
        return id;
    };
    const fillQueue = async (list) => {
        // A case that failed may have left it on. Only then: switching it off starts a sync
        await inPage(({ network }) => { if (network.default.state.workOfflineMode) network.setWorkOfflineMode(false); });
        await call('queue_add', { song_uuids: list, replace: true });
        await inPage(({ player }) => player.reloadQueue());
    };

    // ---- playlists

    await test.test('several songs added to a playlist, one of them twice', async () => {
        const id = await playlist('add', [A]);
        await offline('playlists.addSongsBatch', async ({ offline }, id, list) => { await offline.playlists.addSongsBatch(id, list); }, id, [B, C, B]);
        await test.assertEqual(await inPlaylist(id), 'ABCB');
    });

    await test.test('two chosen rows leave a playlist: of a song that is there twice, the chosen copy', async () => {
        const id = await playlist('remove', [A, B, A, C]);
        await offline('playlists.removeSongs', async ({ offline }, id, list) => { await offline.playlists.removeSongs(id, list, [2, 3]); }, id, [A, C]);
        await test.assertEqual(await inPlaylist(id), 'AB');
    });

    await test.test('a playlist is put in another order', async () => {
        const id = await playlist('reorder', [A, B, C]);
        await offline('playlists.reorder', async ({ offline }, id, list) => { await offline.playlists.reorder(id, list.map((uuid, position) => ({ uuid, position }))); }, id, [C, A, B]);
        await test.assertEqual(await inPlaylist(id), 'CAB');
    });

    await test.test('a playlist is sorted by title, downwards', async () => {
        const id = await playlist('sort', [A, B, C]);
        const want = [A, B, C].map((u) => songs.find((s) => s.uuid === u)).sort((x, y) => x.title.toLowerCase() < y.title.toLowerCase() ? 1 : -1);
        await offline('playlists.sort', async ({ offline }, id) => { await offline.playlists.sort(id, 'title', 'desc'); }, id);
        await test.assertEqual(await inPlaylist(id), letters(want));
    });

    await test.test('a playlist is deleted', async () => {
        const id = await playlist('delete', [A]);
        await offline('playlists.delete', async ({ offline }, id) => { await offline.playlists.delete(id); }, id);
        await test.assertEqual((await named('delete')).length, 0);
    });

    await test.test('a new playlist, filled and put in order before the server knows it', async () => {
        await offline('playlists.create,playlists.addSongsBatch,playlists.addSong,playlists.reorder', async ({ offline }, [a, b, c]) => {
            const { id } = await offline.playlists.create('new');
            await offline.playlists.addSongsBatch(id, [a, b]);
            await offline.playlists.addSong(id, c);
            await offline.playlists.reorder(id, [c, b, a].map((uuid, position) => ({ uuid, position })));
        }, [A, B, C]);
        const made = await named('new');
        await test.assertEqual(made.length, 1);
        await test.assertEqual(await inPlaylist(made[0].id), 'CBA');
        const shown = await inPage(async ({ offline }) => (await offline.playlists.list()).items?.filter((p) => p.name === 'new').map((p) => String(p.id)));
        await test.assertEqual(String(shown), String(made[0].id), `the page shows ${shown}`);
    });

    await test.test('the queue is saved as a playlist, once, although the answer to the sync is lost', async () => {
        await fillQueue([B, A, B]);
        await workOffline(true);
        await inPage(async ({ offline }) => { await offline.queue.saveAsPlaylist('from the queue'); });
        await inPage(async () => {
            const real = window.fetch;
            window.fetch = async (url, options) => {
                const answer = await real(url, options);
                if (!/"sync_commit"/.test(options?.body || '')) return answer;
                window.fetch = real;
                throw new TypeError('Failed to fetch');
            };
        });
        await workOffline(false);
        await test.wait(2500);
        await test.assertEqual(await waiting(), 'playlists.createFromQueue', `waiting: ${await waiting()}`);
        // One change more: another batch, so that the session's own number does not help
        await workOffline(true);
        await inPage(({ offline }) => offline.preferences.set({ replayGainPreamp: 1 }));
        await inPage(({ network }) => { network.default.state.isOnline = true; });
        await workOffline(false);
        await synced();
        const made = await named('from the queue');
        await test.assertEqual(made.length, 1, `${made.length} playlists`);
        await test.assertEqual(await inPlaylist(made[0].id), 'BAB');
    });

    await test.test('favourites: one is added, one is taken away', async () => {
        const id = (await named('Favorites'))[0]?.id ?? (await call('playlists_create', { name: 'Favorites' })).id;
        await call('playlists_add_songs', { playlist_id: id, song_uuids: [A] });
        await inPage(async ({ offline, network }, id) => { await network.setFavoritesPlaylistId(id); await offline.playlists.cacheFavorites(id); }, id);
        await offline('playlists.addSong,playlists.removeSong', async ({ offline }, id, a, b) => { await offline.playlists.addSong(id, b); await offline.playlists.removeSong(id, a); }, id, A, B);
        await test.assertEqual(await inPlaylist(id), 'B');
        await test.assertEqual(JSON.stringify(await inPage(({ offline }, a, b) => [offline.isFavorite(a), offline.isFavorite(b)], A, B)), '[false,true]');
    });

    // ---- settings and history

    await test.test('settings and the play mode', async () => {
        await offline('preferences.set,playback.setState', async ({ offline }) => {
            await offline.preferences.set({ replayGainPreamp: 4, radioAlgorithm: 'clap' });
            await offline.playback.setState({ playMode: 'repeat_all' });
        });
        const p = await call('preferences_get');
        await test.assertEqual([p.replay_gain_preamp, p.radio_algorithm, (await call('queue_list')).playMode].join(), '4,clap,repeat_all');
    });

    await test.test('EQ presets: one made and then changed is there once, as changed; one is deleted', async () => {
        const old = (await call('eq_presets_save', { name: 'old', bands: [1] })).uuid;
        await offline('eqPresets.save,eqPresets.delete', async ({ offline }, old) => {
            const { uuid } = await offline.eqPresets.save({ name: 'mine', bands: [1, 2] });
            await offline.eqPresets.save({ uuid, name: 'mine', bands: [3, 4] });
            await offline.eqPresets.delete(old);
        }, old);
        const { presets } = await call('eq_presets_list');
        await test.assertEqual(JSON.stringify(presets.map((p) => [p.name, p.bands])), '[["mine",[3,4]]]');
    });

    await test.test('a song heard offline is in the history once, with how long it was heard', async () => {
        const plays = async () => (await call('history_list', { limit: 100 })).items.filter((x) => x.uuid === E);
        const before = (await plays()).map((x) => x.played_at);  // a suite before this one may have played it
        await offline('history.record', async ({ offline }, e) => {
            const { id } = await offline.history.record(e, 0, false, 'browse');
            await offline.history.update(id, 42, true);
        }, E);
        const heard = (await plays()).filter((x) => !before.includes(x.played_at));
        await test.assertEqual(JSON.stringify(heard.map((x) => [x.play_duration_seconds, !!x.skipped])), '[[42,true]]');
    });

    await test.test('one change the server refuses does not stop the ones after it for good', async () => {
        const gone = await playlist('gone', [A]), stays = await playlist('stays', [A]);
        await workOffline(true);
        await inPage(async ({ offline }, gone, stays, b) => { await offline.playlists.addSong(gone, b); await offline.playlists.addSong(stays, b); }, gone, stays, B);
        await call('playlists_delete', { playlist_id: gone });
        await workOffline(false);
        await synced();
        await test.assertEqual(await inPlaylist(stays), 'AB');
    });

    // ---- the connection itself

    /** Cuts or restores the connection of the page and of the service worker. */
    const connection = async (on) => {
        for (const target of test.browser.targets().filter((t) => t.type() === 'service_worker')) {
            const cdp = await target.createCDPSession();
            await cdp.send('Network.enable');
            await cdp.send('Network.emulateNetworkConditions', { offline: !on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        }
        await test.page.setOfflineMode(!on);
    };
    const shown = () => inPage(({ player }) => player.state.queue.map((s) => s.uuid)).then((l) => letters(l.map((uuid) => ({ uuid }))));

    await test.test('the connection is cut, the queue changed, and the connection comes back', async () => {
        await fillQueue([A, B, C, D]);
        await test.wait(1500);  // no sync of the cases before it is on its way
        await connection(false);
        try {
            await inPage(async ({ player }, e) => { await player.reorderQueueBatch([2, 3], 0); await player.addToQueue(e); await player.removeFromQueue(2); }, songs[4]);
            await test.assertEqual(await shown(), 'CDBE');
        } finally {
            await connection(true);
        }
        await synced();
        await test.assertEqual(await inQueue(), 'CDBE');
        await test.assertEqual(await shown(), 'CDBE');
    });

    await test.test('the app is opened without a connection: it starts, shows the queue, and sends its changes later', async () => {
        await fillQueue([A, B, C]);
        await test.page.waitForFunction(async () => !!navigator.serviceWorker.controller
            && (await import('/offline/offline-store.js')).default.state.cacheStatus === 'ready', { timeout: 30000, polling: 300 });
        await connection(false);
        try {
            await test.page.reload({ waitUntil: 'load' });
            await test.page.waitForFunction(async () => (await import('/stores/player-store.js')).player.state.queueLoaded, { timeout: 15000 });
            await test.assertEqual(await test.page.evaluate(() => navigator.onLine), false);
            await test.assertEqual(await shown(), 'ABC');
            await inPage(async ({ player }) => { await player.removeFromQueue(0); });
            await test.assertEqual(await shown(), 'BC');
        } finally {
            await connection(true);
        }
        await synced();
        await test.assertEqual(await inQueue(), 'BC');
    });

    await test.teardown();
})();
