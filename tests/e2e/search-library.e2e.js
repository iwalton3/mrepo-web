/**
 * search-library.e2e.js - Search and Browse on the made-up library (harness/synthetic_library.py): words from
 * different fields, the best match first, and an album that is there more than once added once.
 * Its songs have no files: this is about what is found and queued, not about playing it.
 */

const { spawnSync } = require('child_process');
const path = require('path');
const { VENV_PYTHON } = require('../harness/env');
const TestHelper = require('../test-helper');
const test = new TestHelper();

const library = (...args) => {
    const r = spawnSync(VENV_PYTHON, [path.join(__dirname, '../harness/synthetic_library.py'), process.env.TEST_DB, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`synthetic_library.py: ${r.stderr}`);
};

(async () => {
    await test.setup();
    await test.login();
    library('--into', '--songs', '1000');

    const search = async (text, first) => {
        await test.goto('/history/');
        await test.goto('/search/');
        await test.page.waitForSelector('.search-input');
        await test.page.type('.search-input', text);
        await test.page.waitForFunction((t) => document.querySelector('.results-sections')?.textContent.includes(t),
            { timeout: 5000 }, first);
        if (process.env.SHOTS) await test.page.screenshot({ path: `${process.env.SHOTS}/library-${text.replace(/\W+/g, '-')}.png` });
    };
    const queued = async (count) => {
        await test.page.waitForFunction(async (n) =>
            (await import('/stores/player-store.js')).player.state.queue.length === n, { timeout: 5000 }, count).catch(() => {});
        const files = (await test.apiCall('queue_list', { limit: 500 })).result.items.map((s) => s.file);
        return [files.length, ...new Set(files.map((f) => f.slice(0, f.lastIndexOf('/'))))].join('|');
    };
    const clear = () => test.page.evaluate(async () => (await import('/stores/player-store.js')).player.clearQueue());

    console.log('Search Library Tests');
    console.log('-'.repeat(50));

    try {
        await test.test('words of the artist and the album find the album', async () => {
            await search('pale ferry dark side', 'The Dark Side of the Hill');
            const albums = await test.page.$$eval('.album-card .album-name', (e) => e.map((x) => x.textContent.trim()).join());
            await test.assertEqual(albums, 'The Dark Side of the Hill');
        });

        await test.test('the artist of that very name comes first', async () => {
            await search('aqua', 'Fishbowl');
            const names = await test.page.$$eval('.artist-name', (e) => e.map((x) => x.textContent.trim()).join());
            await test.assertEqual(names, 'Aqua,Aqua Timers,Aquafresco');
        });

        await test.test('+ on an album with two copies adds one', async () => {
            await clear();
            await search('tidewater', 'Tidewater');
            const line = await test.page.$eval('.album-card .album-artist', (e) => e.textContent.replace(/\s+/g, ' ').trim());
            await test.assertEqual(line, 'Marlo Quay • 6 songs • 2 copies');
            await test.page.hover('.album-card');
            await test.page.click('.album-card .action-btn[title="Queue All"]');
            await test.assertEqual(await queued(6), '6|/lib/pop/Marlo Quay/1997 - Tidewater');
        });

        await test.test('Play All in Browse does the same', async () => {
            await clear();
            await test.goto(`/browse/?artist=${encodeURIComponent('Chouka')}&album=Bouquet`);
            const play = await test.page.waitForSelector('button[title="Play All"], cl-button[title="Play All"]', { timeout: 5000 });
            await play.click();
            await test.assertEqual(await queued(5), '5|/lib/anime/Bouquet/CD1|/lib/anime/Bouquet/CD2');
        });

        await test.test('offline too, words from different fields find a downloaded song', async () => {
            const found = await test.page.evaluate(async () => {
                const db = await import('/offline/offline-db.js');
                await db.saveSongMetadata({ uuid: 'words-1', title: 'Coins', artist: 'Pale Ferry', album: 'The Dark Side of the Hill', file: '/x/1.opus' });
                await db.saveSongMetadata({ uuid: 'words-2', title: 'Coins', artist: 'Somebody', album: 'Else', file: '/x/2.opus' });
                return (await db.searchOfflineSongs('ferry coins')).map((s) => s.uuid).join();
            });
            await test.assertEqual(found, 'words-1');
        });
        /** Offline with these songs known, of which `here` are downloaded: what `look` sees, in the page */
        const offlineWith = (all, here, look) => test.page.evaluate(async (all, here, look) => {
            const db = await import('/offline/offline-db.js');
            const { default: store, setWorkOfflineMode } = await import('/offline/offline-store.js');
            for (const s of all) await db.saveSongMetadata(s);
            await setWorkOfflineMode(true);
            store.state.offlineSongUuids = new Set(here);
            const until = async (f) => { for (let i = 0; i < 40 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); return f(); };
            try {
                return await eval(look)(all, until);
            } finally {
                store.state.offlineSongUuids = new Set();
                await setWorkOfflineMode(false);
            }
        }, all, here, `(${look})`);
        const known = (uuid, title, artist, album, folder) => ({ uuid, title, artist, album, file: `${folder}/${uuid}.opus`, filepath: `${folder}/${uuid}.opus` });

        await test.test('offline, the copy that is downloaded: on the card, and into the temporary queue', async () => {
            const all = [...['One', 'Two', 'Three'].map((t, i) => known(`qa-${i}`, t, 'Quince', 'Quinces', '/a/Quinces')),
                ...['One', 'Two'].map((t, i) => known(`qb-${i}`, t, 'Quince', 'Quinces', '/b/Quinces'))];
            await test.assertEqual(await offlineWith(all, ['qb-0', 'qb-1'], async (all, until) => {
                const { player, playerStore } = await import('/stores/player-store.js');
                location.hash = '/search/?q=quinces&view=instant';
                const card = await until(() => document.querySelector('.album-card .album-counts')?.textContent.trim());
                const before = playerStore.state.tempQueueMode, fetched = player._fetchAllSongsByFilter;
                playerStore.state.tempQueueMode = true;
                player._fetchAllSongsByFilter = async () => all;
                playerStore.state.queue.replace([]);
                await player.addByFilter({ album: 'Quinces' });
                const queue = playerStore.state.queue.map((s) => s.uuid).join();
                player._fetchAllSongsByFilter = fetched;
                playerStore.state.tempQueueMode = before;
                return `${card}|${queue}`;
            }), '• 2 songs|qb-0,qb-1');
        });

        await test.test('offline, Load More shows more', async () => {
            const all = Array.from({ length: 12 }, (_, i) => known(`zed-${i}`, 'T', `Zedd ${i}`, 'A', `/z/${i}`));
            await test.assertEqual(await offlineWith(all, [], async (all, until) => {
                const cards = () => document.querySelectorAll('.artist-card').length;
                location.hash = '/search/?q=zedd&view=instant';
                await until(() => cards() === 10);
                const first = cards();
                document.querySelector('.load-more-btn').click();
                await until(() => cards() === 12);
                return `${first}|${cards()}`;
            }), '10|12');
        });
    } finally {
        await clear();
        library('--remove');
    }
    await test.teardown();
})();
