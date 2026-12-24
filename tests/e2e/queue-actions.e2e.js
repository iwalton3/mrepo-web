/**
 * queue-actions.e2e.js - what adding, playing and removing tell the user, and what they do to the
 * queue when the server fails. Real backend; failures are made in the page.
 */

const TestHelper = require('../test-helper');
const { installQueueDriver, desktopDrag, waitForServerOrder } = require('./_queue-driver');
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
/** Runs fn(player, ac, arg) in the page. */
const inPage = (fn, arg = null) => test.page.evaluate(`(async (arg) => {
    const { player, audioController: ac } = await import('/stores/player-store.js');
    return (${fn})(player, ac, arg);
})(${JSON.stringify(arg)})`);
/** Requests that match get this answer: {error} as the private backend sends it, inside the result. */
const answering = (pattern, result) => test.page.evaluate((p, r) => {
    const real = window.fetch;
    window.restoreFetch = () => { window.fetch = real; };
    window.fetch = (url, options) => new RegExp(p).test(options?.body || '')
        ? Promise.resolve(new Response(JSON.stringify({ success: true, result: r }), { headers: { 'Content-Type': 'application/json' } }))
        : real(url, options);
}, pattern, result);
const menu = async (index, label) => {
    await test.page.evaluate((i) => document.querySelector(`.queue-item[data-index="${i}"] .row-menu`).click(), index);
    await test.page.waitForSelector('.context-menu', { visible: true });
    await test.page.evaluate((l) => [...document.querySelectorAll('.context-menu .menu-item')].find((e) => e.textContent.trim() === l).click(), label);
};

const store = (page = test.page) => page.evaluate(async () => {
    const { playerStore, audioController } = await import('/stores/player-store.js');
    const s = playerStore.state;
    return { queue: s.queue.map((x) => x.uuid), index: s.queueIndex, song: s.currentSong?.uuid, playing: !audioController.audio.paused };
});

/** Two tabs of one browser, each on its own page. */
const secondTab = async (route) => {
    const page = await test.browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(process.env.TEST_URL + '/#' + route, { waitUntil: 'networkidle2' });
    await test.wait(500);
    return page;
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

    await test.test('two pages press Play All at once: the queue is one of the two, whole', async () => {
        const all = (await test.apiCall('songs_list', { limit: 200 })).result.items;
        const artists = [...new Set(all.map((s) => s.artist).filter(Boolean))].slice(0, 2);
        const of = (a) => all.filter((s) => s.artist === a).map((s) => s.uuid).sort().join();
        await fill(songs.slice(0, 5));
        await open(`/browse/?artist=${encodeURIComponent(artists[0])}`);
        const other = await secondTab(`/browse/?artist=${encodeURIComponent(artists[1])}`);
        const pages = [test.page, other];
        for (const page of pages) {
            await page.evaluate(() => {
                const real = window.fetch;
                // Each answer waits too, until the server has had both requests
                const gate = new Promise((r) => { window.letGo = r; });
                window.fetch = async (url, options) => {
                    const answer = await real(url, options);
                    if (/queue_add_by/.test(options?.body || '')) { window.held = true; await gate; }
                    return answer;
                };
                document.querySelector('.actions cl-button[title="Play All"] button').click();
            });
        }
        for (const page of pages) await page.waitForFunction(() => window.held, { timeout: 8000, polling: 100 });  // a background tab has no frames
        await Promise.all(pages.map((page) => page.evaluate(() => window.letGo())));
        for (const page of pages) {
            await page.waitForFunction(async () => (await import('/stores/player-store.js')).playerStore.state.isPlaying,
                { timeout: 8000, polling: 100 }).catch(() => {});  // what is in the queue says more
        }
        const now = (await queue()).sort().join();
        const shown = await Promise.all(pages.map(store));
        await other.close();
        await test.assert(artists.some((a) => of(a) === now), `the queue holds ${now.split(',').length} songs, not one artist's`);
        for (const i of [0, 1]) {
            await test.assertEqual([...shown[i].queue].sort().join(), of(artists[i]), 'each page shows what it asked for');
            await test.assert(shown[i].playing && of(artists[i]).includes(shown[i].song), `page ${i + 1} plays a song of its artist: ${JSON.stringify([shown[i].playing, shown[i].song])}`);
        }
    });

    await test.test('Play All needs no second request', async () => {
        await fill(songs.slice(0, 5));
        const before = await queue();
        await open('/browse/');
        await failing('queue_list|queue.remove');
        await press('Play All');
        await test.wait(2500);
        await test.page.evaluate(() => window.restoreFetch());
        const now = await queue();
        await test.assert(now.length > 0, 'the queue is empty');
        const kept = now.join() === before.join();
        await test.assert(kept || !before.every((u, i) => now[i] === u), 'the old songs and the new ones are both in the queue');
        await test.assertEqual((await store()).queue.join(), now.join(), 'the page shows what the server has');
    });

    await test.test('Play All with no answer does not say what it cannot know', async () => {
        await fill(songs.slice(0, 5));
        await open('/browse/');
        await test.page.evaluate(() => {
            const real = window.fetch;
            // The request arrives; its answer does not. Then the network is gone for a moment
            let gone = false;
            window.fetch = async (url, options) => {
                if (gone) throw new TypeError('Failed to fetch');
                if (/queue_add_by/.test(options?.body || '')) {
                    await real(url, options);
                    gone = true;
                    setTimeout(() => { gone = false; }, 1500);
                    throw new TypeError('Failed to fetch');
                }
                return real(url, options);
            };
        });
        await press('Play All');
        await waitToast('No answer from the server');
        await test.assert(!/has not changed/.test(await toasts()), await toasts());
        await test.wait(1600);  // the network is back
        const now = await queue();
        await test.assert(now.length > 5, 'the server did replace the queue');
        await test.page.waitForFunction(async (n) => (await import('/stores/player-store.js')).playerStore.state.queue.length === n,
            { timeout: 10000 }, now.length);
    });

    // ---- what a change tells, and what it shows

    const letters = (uuids) => uuids.map((u) => 'ABCDEFGHIJKL'[songs.findIndex((s) => s.uuid === u)] ?? '-').join('');
    const shown = async () => letters((await store()).queue);
    const onServer = async () => letters(await queue());
    const stored = async () => letters(await test.page.evaluate(async () => (await (await import('/offline/offline-db.js')).getQueueCache()).items.map((s) => s.uuid)));

    await test.test('a row is removed while the queue cannot be read: it is gone, and nothing says otherwise', async () => {
        await fill(songs.slice(0, 4));
        await open('/');
        await failing('queue_list');
        await inPage((player) => player.removeFromQueue(1));
        await test.wait(1500);
        const [now, said] = [await shown(), await toasts()];
        await test.page.evaluate(() => window.restoreFetch());
        await test.assertEqual(now, 'ACD');
        await test.assertEqual(said, '');
    });

    await test.test('Play All with a full disk plays, and does not say that nothing changed', async () => {
        await fill(songs.slice(0, 4));
        await open('/');
        await inPage(async (player, ac, s) => {
            const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function (...args) {
                const request = put.apply(this, args);
                if (this.name === 'queue-cache') this.transaction.abort();
                return request;
            };
            await player.addByFilter({ artist: s.artist, album: s.album }, { replace: true });
            const { state } = player;
            for (let i = 0; i < 80 && !(state.isPlaying && state.currentSong?.uuid === state.queue[0]?.uuid); i++) await new Promise((r) => setTimeout(r, 100));
            IDBObjectStore.prototype.put = put;
        }, songs[0]);
        const now = await store();
        await test.assert(!/has not changed/.test(await toasts()), await toasts());
        await test.assertEqual(now.queue.join(), (await queue()).join());
        await test.assert(now.playing && now.song === now.queue[0], 'its first song plays');
    });

    await test.test('a row that another device added shows with the next change here', async () => {
        await fill(songs.slice(0, 3));
        await open('/');
        await test.apiCall('queue_add', { song_uuids: [songs[3].uuid] });
        await inPage((player) => player.reorderQueue(0, 1));
        await test.wait(300);
        await test.assertEqual(await shown(), 'BACD');
        await test.assertEqual(await onServer(), 'BACD');
        await test.assert((await inPage((player) => player.state.queue[3].title)), 'with its name');
    });

    for (const [how, make] of [['an error', (p) => failing(p)], ['an error inside the answer', (p) => answering(p, { error: 'locked' })]]) {
        await test.test(`a change that fails with ${how} says so, and the queue is as it was`, async () => {
            await fill(songs.slice(0, 5));
            const wrong = [];
            for (const [method, args, request, text] of [
                ['reorderQueue', [0, 3], 'queue.reorder"', 'Could not move that'],
                ['reorderQueueBatch', [[0, 1], 4], 'queue.reorderBatch', 'Could not move that'],
                ['sortQueue', ['title', 'desc'], 'queue_sort', 'Could not sort the queue'],
                ['clearQueue', [], 'queue.clear', 'Could not clear the queue'],
                ['removeFromQueue', [1], 'queue.remove', 'Could not remove that'],
                ['addToQueue', [songs[6]], 'queue.add"', 'Could not add to the queue'],
            ]) {
                await open('/');
                await make(request);
                await inPage((player, ac, [m, a]) => player[m](...a), [method, args]);
                await test.wait(400);
                const [now, said] = [await shown(), await toasts()];
                await test.page.evaluate(() => window.restoreFetch());
                if (now !== 'ABCDE' || !said.includes(text)) wrong.push(`${method}: ${now} "${said}"`);
            }
            await test.assertEqual(wrong.join('; '), '');
        });
    }

    await test.test('an add reports what was added, and Play Now plays it', async () => {
        await fill(songs.slice(0, 1));
        await open('/');
        const gone = { uuid: 'gone', title: 'Gone', type: 'mp3' };
        await inPage((player, ac, list) => player.addToQueue(list), [gone, songs[1]]);
        await waitToast('Added 1 song to the queue');
        await inPage((player, ac, list) => player.addToQueue(list, true), [gone, songs[2]]);
        await test.wait(700);
        const now = await store();
        await test.assertEqual(letters(now.queue) + letters([now.song]) + now.index + now.playing, 'ABCC2true');
        await test.assert(!/Could not/.test(await toasts()), await toasts());
    });

    await test.test('two changes at once, the first answered last: the screen has what the server has', async () => {
        await fill(songs.slice(0, 1));
        await open('/');
        const between = await inPage(async (player, ac, [b, c]) => {
            const real = window.fetch;
            let letGo;
            const later = new Promise((r) => { letGo = r; });
            window.fetch = async (url, options) => { const answer = await real(url, options); if ((options?.body || '').includes(b.uuid)) await later; return answer; };
            const first = player.addToQueue(b);
            await new Promise((r) => setTimeout(r, 300));
            await player.addToQueue(c);
            const seen = player.state.queue.length;
            letGo();
            await first;
            window.fetch = real;
            return seen;
        }, [songs[1], songs[2]]);
        await test.wait(600);
        await test.assertEqual(between, 1, 'nothing is shown while it is not known');
        await test.assertEqual(await shown(), 'ABC');
        await test.assertEqual(await stored(), 'ABC');
        await test.assertEqual(await onServer(), 'ABC');
    });

    await test.test('Play Now while another change is on its way plays at once', async () => {
        await fill(songs.slice(0, 2));
        await open('/');
        const now = await inPage(async (player, ac, [c, d]) => {
            const real = window.fetch;
            let letGo;
            const later = new Promise((r) => { letGo = r; });
            window.fetch = async (url, options) => { const answer = await real(url, options); if ((options?.body || '').includes(c.uuid) && /queue.add/.test(options.body)) await later; return answer; };
            const first = player.addToQueue(c);
            await new Promise((r) => setTimeout(r, 200));
            await player.addToQueue(d, true);
            await new Promise((r) => setTimeout(r, 400));
            const playing = !ac.audio.paused && player.state.currentSong.uuid === d.uuid;
            letGo();
            await first;
            window.fetch = real;
            await new Promise((r) => setTimeout(r, 900));
            return { playing, marked: player.state.queue[player.state.queueIndex].uuid === d.uuid };
        }, [songs[2], songs[3]]);
        await test.assertEqual(JSON.stringify(now), '{"playing":true,"marked":true}');
        await test.assertEqual(await shown(), 'ABCD');
        await test.assertEqual((await test.apiCall('queue_list')).result.queueIndex, 3, 'the row on the server');
    });

    await test.test('a read from before a change does not bring the old queue back', async () => {
        await fill(songs.slice(0, 3));
        await open('/');
        await inPage(async (player, ac) => {
            const real = window.fetch;
            let letGo;
            const later = new Promise((r) => { letGo = r; });
            window.fetch = async (url, options) => { const answer = await real(url, options); if (/"queue_list"/.test(options?.body || '')) await later; return answer; };
            const read = ac._refreshQueueOnFocus();
            await new Promise((r) => setTimeout(r, 300));
            await player.removeFromQueue(0);
            letGo();
            await read;
            window.fetch = real;
        });
        await test.wait(200);
        await test.assertEqual(await shown(), 'BC');
    });

    await test.test('an answer that comes in the temporary queue leaves that queue alone', async () => {
        for (const [what, request] of [['a change', 'queue.add"'], ['a read', 'queue_list"']]) {
            await fill(songs.slice(0, 2));
            await open('/');
            const rows = await inPage(async (player, ac, [request, c]) => {
                const real = window.fetch;
                let letGo;
                const later = new Promise((r) => { letGo = r; });
                window.fetch = async (url, options) => { const answer = await real(url, options); if ((options?.body || '').includes(request)) await later; return answer; };
                const asked = request.startsWith('queue.add') ? player.addToQueue(c) : ac.refreshQueue();
                await new Promise((r) => setTimeout(r, 200));
                await player.enterTempQueueMode();
                letGo();
                await asked;
                await new Promise((r) => setTimeout(r, 300));
                window.fetch = real;
                const rows = player.state.queue.length;
                await player.exitTempQueueMode();
                return rows;
            }, [request, songs[2]]);
            await test.assertEqual(rows, 0, `${what} put ${rows} rows into the temporary queue`);
        }
    });

    await test.test('no answer, then a server that cannot list the queue for a while: its queue shows in the end', async () => {
        await fill(songs.slice(0, 2));
        await open('/');
        await inPage(async (player, ac, c) => {
            const real = window.fetch;
            let refuse = 2;
            window.fetch = async (url, options) => {
                const body = options?.body || '';
                if (/"queue.reorder"/.test(body)) { await real(url, options); throw new Error('the connection broke'); }
                if (/"queue_list"/.test(body) && refuse-- > 0) return new Response(JSON.stringify({ success: false, error: 'E', message: 'busy' }), { headers: { 'Content-Type': 'application/json' } });
                return real(url, options);
            };
            await player.reorderQueue(0, 1);
        });
        await test.page.waitForFunction(async (u) => (await import('/stores/player-store.js')).player.state.queue[0].uuid === u, { timeout: 8000, polling: 200 }, songs[1].uuid);
        await test.assertEqual(await shown(), 'BA');
    });

    await test.test('a removal and Next at once: the song that plays is the current one on the server', async () => {
        await fill(songs.slice(0, 4));
        await open('/');
        await inPage(async (player) => {
            await player.playAtIndex(1);
            await new Promise((r) => setTimeout(r, 500));
            const real = window.fetch;
            let letGo;
            const later = new Promise((r) => { letGo = r; });
            // The save of Next's row arrives after the removal, which was asked for before it
            window.fetch = async (url, options) => { if (/"queue_set_index"/.test(options?.body || '')) await later; return real(url, options); };
            const removed = player.removeFromQueue(0);
            player.next();
            await removed;
            letGo();
            await new Promise((r) => setTimeout(r, 600));
            window.fetch = real;
        });
        const { items, queueIndex } = (await test.apiCall('queue_list')).result;
        await test.assertEqual(letters([items[queueIndex].uuid, (await store()).song]), 'CC');
    });

    await test.test('Extend Queue is one request', async () => {
        await fill(songs.slice(0, 2));
        await open('/');
        const asked = await inPage(async (player, ac, add) => {
            const real = window.fetch, asked = [];
            // The server here has no AI: a real add in its place, with the answer that ai_extend_queue gives
            window.fetch = async (url, options) => {
                const { method } = JSON.parse(options?.body || '{}');
                if (method) asked.push(method);
                if (method !== 'ai_extend_queue') return real(url, options);
                const { result } = await (await real(url, { ...options, body: JSON.stringify({ method: 'queue_add', args: [], kwargs: { song_uuids: add }, version: 2 }) })).json();
                return new Response(JSON.stringify({ success: true, result: { ...result, added: add } }), { headers: { 'Content-Type': 'application/json' } });
            };
            await document.querySelector('now-playing-page').handleExtendQueue();
            await new Promise((r) => setTimeout(r, 500));
            window.fetch = real;
            return asked.join();
        }, [songs[2].uuid, songs[3].uuid]);
        await test.assertEqual(asked, 'ai_extend_queue');
        await test.assertEqual(await shown(), 'ABCD');
        await waitToast('Queue Extended');
    });

    await test.test('two pages remove a row each: the two chosen songs go', async () => {
        await fill(songs.slice(0, 5));
        await open('/');
        const other = await secondTab('/');
        const remove = (page, index) => page.evaluate(async (i) => (await import('/stores/player-store.js')).player.removeFromQueue(i), index);
        await remove(test.page, 1);
        await remove(other, 2);  // its list still has all five
        await test.assertEqual((await queue()).join(), [songs[0], songs[3], songs[4]].map((s) => s.uuid).join());
        await test.assertEqual((await store(other)).queue.join(), (await queue()).join());

        // Gone already: it says so
        await remove(test.page, 1);
        await other.close();
        await waitToast('no longer in the queue');
        await test.assertEqual((await queue()).length, 3);
    });

    await test.test('a song deleted from the library does not shift the rows', async () => {
        await fill(songs.slice(0, 5));
        await test.apiCall('queue_set_index', { index: 2 });
        const sql = (text) => new (require('node:sqlite').DatabaseSync)(process.env.TEST_DB, { enableForeignKeyConstraints: false }).exec(text);
        sql(`UPDATE songs SET uuid = 'away' WHERE uuid = '${songs[0].uuid}'`);
        try {
            await open('/');
            await test.assertEqual((await store()).index, 1);
            await test.page.evaluate(async (s) => (await import('/stores/player-store.js')).player.playNext(s), songs[6]);
            await test.assertEqual((await queue()).join(), [1, 2, 6, 3, 4].map((i) => songs[i].uuid).join());
            await test.page.evaluate(async () => (await import('/stores/player-store.js')).player.removeFromQueue(0));
            await test.assertEqual((await queue()).join(), [2, 6, 3, 4].map((i) => songs[i].uuid).join());
        } finally {
            sql(`UPDATE songs SET uuid = '${songs[0].uuid}' WHERE uuid = 'away'`);
        }
    });

    await test.test('followSelection: kept, shifted, or cleared', async () => {
        const got = await test.page.evaluate(async () => {
            const { followSelection } = await import('/stores/follow-selection.js');
            const run = (rows, before, after) => [...followSelection(new Set(rows), [...before], [...after])].sort().join('');
            return {
                same: run([1, 2], 'abcd', 'abcd'),
                append: run([1, 2], 'abcd', 'abcdef'),
                above: run([1, 2], 'abcd', 'xyabcd'),
                between: run([1, 3], 'abcd', 'abxcd'),
                below: run([1], 'abcd', 'abcxd'),
                removedAbove: run([2, 3], 'abcd', 'bcd'),
                removedItself: run([1, 3], 'abcd', 'acd'),
                removedRun: run([0, 1, 4], 'abcde', 'ade'),
                duplicates: run([1, 2], 'aab', 'aaab'),
                otherQueue: run([0, 1], 'abcd', 'wxyz'),
                sorted: run([0, 1], 'abcd', 'dcba'),
                twoPlaces: run([2], 'abcde', 'bcd'),
                emptied: run([0], 'ab', ''),
            };
        });
        await test.assertEqual(JSON.stringify(got), JSON.stringify({
            same: '12', append: '12', above: '34', between: '14', below: '1', removedAbove: '12', removedItself: '2',
            removedRun: '02', duplicates: '13', otherQueue: '', sorted: '', twoPlaces: '', emptied: '',
        }));
    });

    await test.test('the selection stays on its songs', async () => {
        const selected = () => test.page.evaluate(() => {
            const page = document.querySelector('now-playing-page');
            return [...page.state.selectedIndices].sort((a, b) => a - b).map((i) => page.stores.player.queue[i]?.uuid).join();
        });
        const select = (rows) => test.page.evaluate((all) => {
            const page = document.querySelector('now-playing-page');
            page.state.selectionMode = true;
            page.state.selectedIndices = new Set(all);
        }, rows);
        const want = [songs[6], songs[7]].map((s) => s.uuid).join();
        await fill(songs.slice(0, 10));
        await open('/');
        await select([6, 7]);
        await menu(3, 'Play Next');
        await waitToast('will play next');
        await test.wait(200);
        await test.assertEqual(await selected(), want);

        // One row dragged, neither of the two; then one of them, as the selected group
        await installQueueDriver(test);
        const moved = (list, rows, to) => { const taken = rows.map((i) => list[i]), rest = list.filter((_, i) => !rows.includes(i)); rest.splice(to, 0, ...taken); return rest; };
        let order = await queue();
        const row = order.indexOf(songs[8].uuid);
        await desktopDrag(test, row, 2, 'upper');
        order = moved(order, [row], 2);
        await waitForServerOrder(test, order);
        await test.page.waitForFunction(async (u) => (await import('/stores/player-store.js')).player.state.queue[2].uuid === u, { timeout: 5000 }, songs[8].uuid);
        await test.assertEqual(await selected(), want);
        const at = order.indexOf(songs[6].uuid);
        await desktopDrag(test, at, 1, 'upper');
        await waitForServerOrder(test, moved(order, [at, at + 1], 1));
        await test.assertEqual(await selected(), want);

        await test.page.evaluate(() => document.querySelector('now-playing-page').handleDeleteSelected());
        await test.wait(400);
        const left = await queue();
        await test.assertEqual(left.length, 9);  // ten, one more by Play Next, two gone
        await test.assert(!left.includes(songs[6].uuid) && !left.includes(songs[7].uuid), 'the two selected songs went');
    });

    await test.test('the selection changes while a row is on its way: what was chosen last stays chosen', async () => {
        await fill(songs.slice(0, 4));
        await open('/');
        const got = await test.page.evaluate(async () => {
            const { player } = await import('/stores/player-store.js');
            const page = document.querySelector('now-playing-page');
            const real = window.fetch;
            let letGo;
            const later = new Promise((r) => { letGo = r; });
            window.fetch = async (url, options) => { const answer = await real(url, options); if (/"queue.reorder"/.test(options?.body || '')) await later; return answer; };
            const names = () => [...page.state.selectedIndices].map((i) => player.state.queue[i].uuid).join();
            const [a, b] = player.state.queue.map((s) => s.uuid);
            page.state.selectionMode = true;
            page.state.selectedIndices = new Set([0]);
            page._moveRow(0, 3);
            await new Promise((r) => setTimeout(r, 200));
            page.state.selectedIndices = new Set([1]);
            letGo();
            await new Promise((r) => setTimeout(r, 500));
            window.fetch = real;
            return { moved: player.state.queue[3].uuid === a, selected: names() === b ? 'B' : names() === a ? 'A' : names() };
        });
        await test.assertEqual(JSON.stringify(got), '{"moved":true,"selected":"B"}');
    });

    await test.test('Repeat One chosen while Shuffle All is asked for, and nothing comes: it stays', async () => {
        await fill(songs.slice(0, 3));
        await open('/browse/');
        await inPage((player) => player.setRepeatMode('all'));
        await test.page.evaluate(() => {
            const real = window.fetch;
            const later = new Promise((r) => { window.letGo = r; });
            window.restoreFetch = () => { window.fetch = real; };
            window.fetch = async (url, options) => {
                if (!/queue_add_by/.test(options?.body || '')) return real(url, options);
                await later;
                return new Response(JSON.stringify({ success: true, result: { added: 0, order: [], rows: [], items: [] } }), { headers: { 'Content-Type': 'application/json' } });
            };
        });
        await press('Shuffle');
        await test.wait(300);
        await inPage((player) => player.setRepeatMode('one'));
        await test.page.evaluate(() => window.letGo());
        await test.wait(600);
        const mode = await inPage((player) => [player.state.shuffle, player.state.repeatMode].join());
        await test.page.evaluate(() => window.restoreFetch());
        await inPage((player) => player.setRepeatMode('none'));
        await test.assertEqual(mode, 'false,one');
    });

    await test.test('an empty result leaves the queue', async () => {
        await fill(songs.slice(0, 5));
        await open('/');
        const n = await test.page.evaluate(async () =>
            (await import('/stores/player-store.js')).player.addByFilter({ artist: 'nobody at all' }, { replace: true }));
        await test.assertEqual(n, 0);
        const want = songs.slice(0, 5).map((s) => s.uuid).join();
        await test.assertEqual((await store()).queue.join(), want);
        await test.assertEqual((await queue()).join(), want);
    });

    await test.test('Shuffle All that fails puts shuffle and repeat back', async () => {
        await fill(songs.slice(0, 5));
        await open('/browse/');
        await test.page.evaluate(async () => (await import('/stores/player-store.js')).player.setRepeatMode('all'));
        await failing('queue_add_by');
        await press('Shuffle');
        await waitToast('Your queue has not changed');
        await test.wait(300);
        const mode = await test.page.evaluate(async () => {
            const { state } = (await import('/stores/player-store.js')).playerStore;
            return [state.shuffle, state.repeatMode].join();
        });
        await test.page.evaluate(() => window.restoreFetch());
        const stored = (await test.apiCall('queue_list')).result.playMode;
        await test.page.evaluate(async () => (await import('/stores/player-store.js')).player.setRepeatMode('none'));
        await test.assertEqual(mode, 'false,all');
        await test.assertEqual(stored, 'repeat_all');
    });

    await test.test('a replaced temporary queue starts at its first row, also after a reload', async () => {
        await fill(songs.slice(0, 2));
        await open('/');
        await test.page.evaluate(async (list) => {
            const { player } = await import('/stores/player-store.js');
            await player.enterTempQueueMode();
            await player.addToQueue(list);
            await player.playAtIndex(3);
            await player.addByFilter({ artist: list[0].artist }, { replace: true });
        }, songs.slice(0, 6));
        await test.page.reload({ waitUntil: 'networkidle2' });
        await test.wait(800);
        const { index } = await store();
        await test.page.evaluate(async () => (await import('/stores/player-store.js')).player.exitTempQueueMode());
        await test.assertEqual(index, 0);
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
