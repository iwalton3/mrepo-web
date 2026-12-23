/**
 * queue-size.e2e.js - a queue of 5,000 songs: each change is one request with a small answer, and the
 * screen, the stored copy and the server agree after it.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const ROWS = 5000, MOST_KB = 250;

(async () => {
    await test.setup();
    await test.login();
    const songs = (await test.apiCall('songs_list', { limit: 200 })).result.items.map((s) => s.uuid);
    await test.apiCall('queue_clear');
    await test.apiCall('queue_add', { song_uuids: Array.from({ length: ROWS }, (_, i) => songs[i % songs.length]) });
    await test.goto('/');
    await test.page.reload({ waitUntil: 'networkidle2' });
    await test.page.waitForFunction(async (n) => (await import('/stores/player-store.js')).player.state.queue.length === n, { timeout: 15000 }, ROWS);

    for (const [name, change] of [
        ['add one', (ac, q) => ac.addToQueue([q[3]])],
        ['remove', (ac) => ac.removeFromQueue([2500])],
        ['move', (ac) => ac.reorderQueue(10, 4000)],
        ['move a group', (ac) => ac.reorderQueueBatch([10, 20, 30], 4000)],
        ['sort', (ac) => ac.sortQueue('title', 'asc')],
    ]) {
        await test.test(`${name}: one request, at most ${MOST_KB} KB, and everything agrees`, async () => {
            const got = await test.page.evaluate(`(async () => {
                const { audioController: ac, player } = await import('/stores/player-store.js');
                const real = window.fetch, sizes = [];
                window.fetch = async (...args) => { const r = await real(...args); sizes.push((await r.clone().text()).length / 1024); return r; };
                await (${change})(ac, player.state.queue);
                await new Promise((r) => setTimeout(r, 700));  // what it asks for afterwards
                window.fetch = real;
                const uuids = (list) => list.map((s) => s.uuid).join();
                const stored = await (await import('/offline/offline-db.js')).getQueueCache();
                return { requests: sizes.length, kb: Math.round(sizes.reduce((a, b) => a + b, 0)), shown: uuids(player.state.queue), stored: uuids(stored.items),
                    index: [player.state.queueIndex, stored.queueIndex] };
            })()`);
            const server = (await test.apiCall('queue_list')).result;
            await test.assert(got.requests === 1 && got.kb <= MOST_KB, `${got.requests} requests, ${got.kb} KB`);
            const want = server.items.map((s) => s.uuid).join();
            await test.assert(got.shown === want, 'the screen has another queue than the server');
            await test.assert(got.stored === want, 'the stored copy has another queue than the server');
            await test.assertEqual(got.index.join(), [server.queueIndex, server.queueIndex].join(), 'the current row');
        });
    }
    await test.apiCall('queue_clear');
    await test.teardown();
})();
