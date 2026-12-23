/**
 * browse-groups.e2e.js - every action on a row of Browse takes the songs the row stands for: an
 * artist's, and [Unknown Album]'s, online and offline. And a song menu acts on the list it was
 * opened on. Real backend; the fixture library has songs without an album.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const inPage = (fn, arg = null) => test.page.evaluate(`(async (arg) => {
    const { player, audioController: ac } = await import('/stores/player-store.js');
    const page = document.querySelector('browse-page');
    return (${fn})(page, player, arg, ac);
})(${JSON.stringify(arg)})`);
const queue = () => inPage((page, player) => player.state.queue.map((s) => s.uuid).sort().join());
const open = async (route) => {
    await test.goto('/history/');
    await test.goto(route);
    await test.page.waitForFunction(() => {
        const page = document.querySelector('browse-page');
        return page && !page.state.isLoading && page.state.items.length > 0;
    }, { timeout: 8000 });
};
/** Both are joined, sorted uuids. */
const same = (got, want) => {
    const [g, w] = [got, want].map((s) => s.split(',').filter(Boolean));
    if (got !== want) throw new Error(`${g.length} songs for ${w.length}: ${w.filter((u) => !g.includes(u)).length} missing, `
        + `${g.filter((u) => !w.includes(u)).length} others, ${g.length - new Set(g).size} twice`);
};
const ids = (songs) => songs.map((s) => s.uuid).sort().join();

(async () => {
    await test.setup();
    await test.page.setViewport({ width: 1280, height: 800 });
    await test.login();
    const all = (await test.apiCall('songs_list', { limit: 200 })).result.items;
    const artist = all.map((s) => s.artist).find((a) => a && all.filter((s) => s.artist === a).length > 1);
    const theirs = all.filter((s) => s.artist === artist);
    const untagged = all.filter((s) => !s.album);

    await test.test('an artist in the Artists tab: + and the menu take their songs only', async () => {
        for (const act of [
            (page, player, row) => page.handleAddFolderToQueue(row, { stopPropagation() {} }),
            async (page, player, row) => {
                page.handleItemContextMenu(row, { preventDefault() {}, stopPropagation() {}, clientX: 200, clientY: 200 });
                await new Promise((r) => setTimeout(r, 300));
                await document.querySelector('song-context-menu').handleFolderPlayNow();
            },
            async (page, player, row) => {
                page.handleTouchStart(row, { touches: [{ clientX: 200, clientY: 200 }] });
                await new Promise((r) => setTimeout(r, 900));
                await document.querySelector('song-context-menu').handleFolderPlayNow();
            },
        ]) {
            await test.apiCall('queue_clear');
            await inPage((page, player) => player.clearQueue());
            await open('/browse/?view=artists');
            await inPage(`async (page, player, name) => {
                const row = page.getFilteredItems().find((r) => r.name === name);
                if (!row) throw new Error('no such artist in the list');
                await (${act})(page, player, row);
            }`, artist);
            same(await queue(), ids(theirs));
        }
    });

    {
        const want = ids(untagged);
        const ACTIONS = {
            'Play All': (page) => page.handlePlayAll(),
            Shuffle: async (page, player) => { await page.handleShuffleAll(); await player.setShuffle(false); },
            'Add All': (page) => page.handleAddAllToQueue(),
        };
        for (const offline of [false, true]) {
            const mode = offline ? 'offline' : 'online';
            if (offline) {
                await inPage(async (page, player, songs) => {
                    const db = await import('/offline/offline-db.js');
                    const store = await import('/offline/offline-store.js');
                    for (const s of songs) await db.saveSongMetadata(s);
                    // As if downloaded: what matters here is which songs are found
                    songs.forEach((s) => store.addOfflineSong(s.uuid));
                    await store.computeOfflineFilterSets();
                    store.setWorkOfflineMode(true);
                }, [...untagged, ...theirs]);
            }
            for (const [name, act] of Object.entries(ACTIONS)) {
                await test.test(`[Unknown Album], ${name}, ${mode}`, async () => {
                    await inPage((page, player) => player.clearQueue());
                    await open('/browse/?album=%5BUnknown%20Album%5D');
                    await inPage(act);
                    same(await queue(), want);
                });
            }
            await test.test(`[Unknown Album], the row's +, ${mode}`, async () => {
                await inPage((page, player) => player.clearQueue());
                await open('/browse/?genre=%5BAll%20Genres%5D&artist=%5BAll%20Artists%5D');
                await inPage(async (page) => {
                    const row = page.getFilteredItems().find((r) => r.name === '[Unknown Album]');
                    if (!row) throw new Error('no [Unknown Album] in the list');
                    await page.handleAddFolderToQueue(row, { stopPropagation() {} });
                });
                same(await queue(), want);
            });
            await test.test(`[Unknown Album], Select All, ${mode}`, async () => {
                await open('/browse/?album=%5BUnknown%20Album%5D');
                const got = await inPage(async (page) => { await page.selectAll(); return page.state.selectedSongs.map((s) => s.uuid).sort().join(); });
                same(got, want);
            });
        }
        await inPage(async () => (await import('/offline/offline-store.js')).setWorkOfflineMode(false));
        await test.wait(1500);

        await test.test('[Unknown Album], radio', async () => {
            await open('/browse/?album=%5BUnknown%20Album%5D');
            await inPage((page) => page.handleStartRadio());
            await test.wait(1500);
            const got = (await test.apiCall('queue_list')).result.items.map((s) => s.uuid);
            await inPage((page, player) => player.stopRadio());
            await test.assert(got.length > 0 && got.every((u) => want.includes(u)), `${got.length} songs`);
        });

        await test.test('a download under [All Albums] asks for the artist', async () => {
            await open(`/browse/?artist=${encodeURIComponent(artist)}&album=%5BAll%20Albums%5D`);
            const asked = await inPage(async (page) => {
                const real = window.fetch;
                let asked = null;
                window.fetch = (url, options) => {
                    if (!/songs_by_filter/.test(options?.body || '')) return real(url, options);
                    asked = JSON.parse(options.body).kwargs;
                    return Promise.resolve(new Response(JSON.stringify({ success: true, result: { items: [], nextCursor: null } }), { headers: { 'Content-Type': 'application/json' } }));
                };
                try { await page.handleDownloadAll(); } finally { window.fetch = real; }
                return [asked.artist, asked.album ?? null].join('|');
            });
            await test.assertEqual(asked, `${artist}|`);
        });
    }

    await test.test('a menu does not outlive its page, nor take a song from another playlist', async () => {
        const make = async (name) => {
            const { id } = (await test.apiCall('playlists_create', { name })).result;
            await test.apiCall('playlists_add_songs', { playlist_id: id, song_uuids: [all[0].uuid, all[1].uuid] });
            return id;
        };
        const [one, two] = [await make('Menu one'), await make('Menu two')];
        const show = async (id) => {
            await test.goto(`/playlists/${id}/`);
            await test.page.waitForFunction((n) => {
                const page = document.querySelector('playlists-page');
                return page?.state.currentPlaylist?.id === n && page.state.playlistSongs.length === 2;
            }, { timeout: 8000 }, id);
        };
        await show(two);
        await show(one);
        await test.page.evaluate(() => {
            const page = document.querySelector('playlists-page');
            page.openRowMenu(page.state.playlistSongs[0], 0, 200, 200);
        });
        await test.page.waitForSelector('.context-menu', { visible: true });
        await test.page.evaluate(() => { window.kept = document.querySelector('song-context-menu').state.remove.action; });
        await test.page.goBack();
        await test.page.waitForFunction((n) => {
            const page = document.querySelector('playlists-page');
            return page?.state.currentPlaylist?.id === n && page.state.playlistSongs.length === 2;
        }, { timeout: 8000 }, two);
        const visible = await test.page.evaluate(() => document.querySelector('song-context-menu').state.isVisible);
        await test.page.evaluate(() => window.kept());
        await test.wait(400);
        const left = await Promise.all([one, two].map(async (id) => (await test.apiCall('playlists_get_songs', { playlist_id: id })).result.items.length));
        for (const id of [one, two]) await test.apiCall('playlists_delete', { playlist_id: id });
        await test.assertEqual(JSON.stringify({ visible, left }), '{"visible":false,"left":[2,2]}');
    });

    await test.teardown();
})();
