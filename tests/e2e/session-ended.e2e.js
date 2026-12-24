/**
 * session-ended.e2e.js — a session that ends while the page is open: a new password in another browser.
 * The page says so once, the player stops instead of going through the queue, and what waits for a sync stays.
 * Somebody who never signed in is told nothing.
 */

const TestHelper = require('../test-helper');
const env = require('../harness/env');

const BASE = process.env.TEST_URL;
const ADMIN = { username: process.env.TEST_ADMIN_NAME, password: process.env.TEST_ADMIN_PASS };
const USER = { username: 'ended_' + Date.now(), password: 'password0' };

const test = new TestHelper();

(async () => {
    const jar = new env.CookieJar();
    await env.apiCall(BASE, 'auth_login', ADMIN, jar);
    const { id } = (await env.apiCall(BASE, 'users_create', { ...USER, capabilities: 'user' }, jar)).result;
    /** As from another browser */
    const newPassword = async () => {
        USER.password += 'x';
        await env.apiCall(BASE, 'users_update', { user_id: id, password: USER.password }, jar);
    };

    await test.setup();
    await test.login(USER);

    console.log('Ended Session Tests');
    console.log('-'.repeat(50));

    const page = test.page;
    const look = () => page.evaluate(async () => {
        const { audioController: a } = await import('/stores/player-store.js');
        return {
            row: a.store.state.queueIndex, playing: !a.audio.paused,
            badge: !!document.querySelector('.user-badge'), login: !!document.querySelector('.login-link'),
            told: [...document.querySelectorAll('cl-toast .toast-message')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()).filter((t) => /sign/i.test(t))
        };
    });
    const streams = [];
    page.on('response', (r) => { if (/\/stream\//.test(r.url())) streams.push(r.status()); });
    const uuids = (await test.apiCall('songs_list', { limit: 8, sort: 'title', order: 'asc' })).result.items.map((s) => s.uuid);

    /** Something from offline, waiting for the sync */
    const waiting = (write) => page.evaluate(async (write) => {
        await (await import('/offline/offline-db.js')).addPendingWrite(write);
    }, write);
    const play = (durationSeconds = 61) => ({ type: 'history', operation: 'record',
        payload: { songUuid: uuids[0], durationSeconds, skipped: false, source: 'browse', playedAt: Date.now() } });
    const sync = (times) => page.evaluate(async (times) => {
        const [db, { syncPendingWrites }] = [await import('/offline/offline-db.js'), await import('/offline/sync-manager.js')];
        const said = [];
        for (let i = 0; i < times; i++) said.push((await syncPendingWrites()).success);
        return { said: [...new Set(said)].join(), left: (await db.getPendingWrites()).length };
    }, times);

    await test.test('the player stops at the first song that is refused, and the page asks for a sign-in', async () => {
        await test.apiCall('queue_add', { song_uuids: uuids, replace: true });
        await page.goto(BASE + '/#/', { waitUntil: 'networkidle2' });
        await page.reload({ waitUntil: 'networkidle2' });
        await newPassword();
        streams.length = 0;
        await page.evaluate(async () => { (await import('/stores/player-store.js')).player.playAtIndex(3); });
        await test.wait(2500);
        const now = await look();
        await test.assertEqual(JSON.stringify({ ...now, told: now.told.length }), '{"row":3,"playing":false,"badge":false,"login":true,"told":1}', now.told.join('; '));
        await test.assertEqual(streams.join(), '401');
        // Play, once more
        await test.wait(3000);
        await page.evaluate(async () => { (await import('/stores/player-store.js')).player.resume(); });
        await test.wait(1500);
        const again = await look();
        await test.assert(!again.playing && again.row === 3 && again.told.some((t) => t.includes('Sign in to play this song')), JSON.stringify(again));
    });

    await test.test('a play from offline waits for the next sign-in', async () => {
        await waiting(play());
        await test.assertEqual(JSON.stringify(await sync(4)), '{"said":"false","left":1}');
        await test.login(USER);
        await test.wait(1500);
        await test.assertEqual((await sync(1)).left, 0);
        const { items } = (await test.apiCall('history_list', { limit: 5 })).result;
        await test.assert(items.some((h) => (h.song_uuid || h.uuid) === uuids[0]), 'the play is in the history: ' + JSON.stringify(items).slice(0, 300));
    });

    await test.test('a play that the server refuses is given up, as before', async () => {
        await waiting({ type: 'history', operation: 'update', payload: { historyId: 1 } });  // InvalidParameters: no duration
        await test.assertEqual((await sync(2)).left, 1);
        await test.assertEqual((await sync(1)).left, 0);
    });

    await test.test('a play at which the server fails stays, and holds up nothing', async () => {
        await waiting(play([61]));  // InternalError: SQLite can not store a list
        await waiting(play(62));
        await waiting({ type: 'playlists', operation: 'create', payload: { name: 'Behind it', tempId: 'pending-1' } });
        await test.assertEqual((await sync(4)).left, 1);
        const made = (await test.apiCall('playlists_list')).result.items.filter((p) => p.name === 'Behind it');
        await test.assertEqual(made.length, 1, 'the change behind it is made');
        const { items } = (await test.apiCall('history_list', { limit: 5 })).result;
        await test.assert(items.some((h) => Object.values(h).includes(62)), 'so is the other play: ' + JSON.stringify(items).slice(0, 300));
        await page.evaluate(async () => { await (await import('/offline/sync-manager.js')).discardPendingWrites(); });
    });

    await test.test('without a sign-in, and after signing out, nobody is told that a session ended', async () => {
        await page.click('.logout-btn');
        await test.wait(300);
        const told = (await look()).told;
        await page.waitForSelector('.login-link', { timeout: 8000 });
        await page.goto(BASE + '/#/playlists/', { waitUntil: 'networkidle2' });
        await page.reload({ waitUntil: 'networkidle2' });
        await page.evaluate(async () => { (await import('/offline/offline-api.js')).songs.list({ limit: 1 }).catch(() => {}); });
        await test.wait(500);
        await test.assertEqual([...told, ...(await look()).told].join(), '');
    });

    await env.apiCall(BASE, 'users_delete', { user_id: id }, jar);
    await test.teardown();
})();
