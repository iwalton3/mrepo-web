/**
 * queue-actions.e2e.js - what adding, playing and removing tell the user, and what they do to the
 * queue when the server fails. Real backend; failures are made in the page.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const queue = async () => (await test.apiCall('queue_list')).result.items.map((s) => s.uuid);
const fill = async (songs) => {
    await test.apiCall('queue_clear');
    await test.apiCall('queue_add', { song_uuids: songs.map((s) => s.uuid) });
    await test.apiCall('queue_set_index', { index: 0 });
};
const open = async (route) => {
    await test.goto(route);
    await test.page.reload({ waitUntil: 'networkidle2' });
    await test.wait(500);
};
const toasts = () => test.page.evaluate(() => [...document.querySelectorAll('.toast-message')].map((e) => e.innerText.trim()).join(' | '));
const waitToast = (text) => test.page.waitForFunction(
    (t) => [...document.querySelectorAll('.toast-message')].some((e) => e.innerText.includes(t)), { timeout: 8000 }, text);
const press = (title) => test.page.evaluate((t) => document.querySelector(`.actions cl-button[title="${t}"] button`).click(), title);
const failing = (pattern) => test.page.evaluate((p) => {
    const real = window.fetch;
    window.restoreFetch = () => { window.fetch = real; };
    window.fetch = (url, options) => new RegExp(p).test(options?.body || '')
        ? Promise.resolve(new Response(JSON.stringify({ success: false, error: 'E', message: 'made to fail' }), { headers: { 'Content-Type': 'application/json' } }))
        : real(url, options);
}, pattern);
const menu = async (index, label) => {
    await test.page.evaluate((i) => document.querySelector(`.queue-item[data-index="${i}"] .row-menu`).click(), index);
    await test.page.waitForSelector('.context-menu', { visible: true });
    await test.page.evaluate((l) => [...document.querySelectorAll('.context-menu .menu-item')].find((e) => e.textContent.trim() === l).click(), label);
};

(async () => {
    await test.setup();
    await test.page.setViewport({ width: 1280, height: 800 });
    await test.login();
    const songs = (await test.apiCall('songs_list', { limit: 12 })).result.items;

    await test.test('Play All that cannot load keeps the queue, and says so', async () => {
        await fill(songs.slice(0, 5));
        await open('/browse/');
        const before = await queue();
        await failing('queue_add_by');
        await press('Play All');
        await waitToast('Your queue has not changed');
        await test.assertEqual((await queue()).join(), before.join());
        const local = await test.page.evaluate(async () => (await import('/stores/player-store.js')).playerStore.state.queue.length);
        await test.assertEqual(local, 5);
    });

    await test.test('Play All puts the new songs in place of the old ones', async () => {
        const [a, b] = [songs[0], (await test.apiCall('songs_list', { limit: 60 })).result.items.find((s) => s.artist && s.artist !== songs[0].artist)];
        await fill([a, a, a]);
        await open(`/browse/?artist=${encodeURIComponent(b.artist)}`);
        await press('Play All');
        await test.page.waitForFunction(async () => (await import('/stores/player-store.js')).playerStore.state.isPlaying, { timeout: 8000 });
        const now = (await test.apiCall('queue_list')).result.items;
        await test.assert(now.length > 0 && now.every((s) => s.artist === b.artist), JSON.stringify(now.map((s) => s.artist)));
    });

    await test.test('adding says what was added, or that it failed', async () => {
        await fill(songs.slice(0, 2));
        await open('/browse/');
        await press('Add all to queue');
        await waitToast('to the queue');
        await test.assert(/Added \d[\d,]* songs to the queue/.test(await toasts()), await toasts());
        await failing('queue_add_by');
        await press('Add all to queue');
        await waitToast('Could not add to the queue');
    });

    await test.test('Play Next puts the song after the current one, also when shuffling', async () => {
        await fill(songs.slice(0, 8));
        await open('/');
        await menu(6, 'Play Next');
        await waitToast('will play next');
        await test.assertEqual((await queue())[1], songs[6].uuid);

        const next = await test.page.evaluate(async () => {
            const { player, audioController, playerStore } = await import('/stores/player-store.js');
            await player.setShuffle(true);
            await player.playNext({ ...playerStore.state.queue[5] });
            const { queue } = playerStore.state;
            const picked = queue[audioController._peekAutoNextIndex()].uuid;
            await player.setShuffle(false);
            return picked;
        });
        await test.assertEqual(next, songs[4].uuid);
    });

    await test.test('rows are removed from the menu, not by one tap', async () => {
        await fill(songs.slice(0, 4));
        await open('/');
        const buttons = await test.page.$$eval('.queue-item[data-index="2"] button', (all) => all.map((b) => b.title));
        await test.assertEqual(buttons.join(), 'More');
        await menu(2, 'Remove from Queue');
        await test.wait(600);
        await test.assertEqual((await queue()).join(), [songs[0], songs[1], songs[3]].map((s) => s.uuid).join());
    });

    await test.test('a message does not get in the way of the rows', async () => {
        await fill(songs.slice(0, 12));
        for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844, isMobile: true, hasTouch: true }]) {
            await test.page.setViewport(viewport);
            await open('/');
            const blocked = await test.page.evaluate(async () => {
                (await import('/stores/notify.js')).notify('Added 1,234 songs to the queue', 'success');
                await new Promise((r) => setTimeout(r, 500));
                const seen = document.querySelector('.toast-message').getBoundingClientRect();
                const dock = document.querySelector('.bottom-bar').getBoundingClientRect();
                if (seen.bottom > dock.top) return 'it covers the player';
                return [...document.querySelectorAll('.queue-item .row-menu, .queue-action-btn')].filter((b) => {
                    const r = b.getBoundingClientRect();
                    if (!r.width || r.bottom > dock.top) return false;
                    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                    return !b.contains(hit);
                }).map((b) => b.title).join();
            });
            await test.assertEqual(blocked, '', `${viewport.width}px`);
        }
        await test.page.setViewport({ width: 1280, height: 800 });
    });

    await test.test('the radio filter takes names with spaces', async () => {
        await open('/radio/');
        const sent = await test.page.evaluate(async () => {
            const page = document.querySelector('radio-page');
            page.state.selectedCategory = 'Game Music';
            page.state.selectedGenre = 'Drum & Bass';
            return page.buildFilter();
        });
        await test.assertEqual(sent, 'c:eq:"Game Music" AND g:eq:"Drum & Bass"');
    });

    await test.teardown();
})();
