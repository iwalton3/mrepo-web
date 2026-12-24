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

    await test.test('"Sync failed" is over when a later sync has sent what was waiting', async () => {
        const failed = () => page.evaluate(async () => (await import('/offline/offline-store.js')).default.state.syncFailed);
        await waiting(play());
        await page.evaluate(() => {
            const real = window.fetch;
            window.fetch = (url, init) => /"sync_change"/.test(init?.body) ? Promise.reject(new TypeError('Failed to fetch')) : real(url, init);
            window.answersAgain = () => { window.fetch = real; };
        });
        await test.assertEqual(JSON.stringify([(await sync(1)).left, await failed()]), '[1,true]');
        await page.evaluate(() => window.answersAgain());
        await test.assertEqual(JSON.stringify([(await sync(1)).left, await failed()]), '[0,false]');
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

    await test.test('a share link opened after the session has ended is still a share link', async () => {
        const own = (await test.apiCall('playlists_create', { name: 'Ended' })).result.id;
        await test.apiCall('playlists_add_songs', { playlist_id: own, song_uuids: uuids.slice(0, 3) });
        const { share_token: token } = (await test.apiCall('playlists_share', { playlist_id: own })).result;
        await newPassword();
        // The page still takes itself for signed in, and hears otherwise in the middle of this
        const rows = await page.evaluate(async (token) => (await (await import('/offline/offline-api.js')).playlists.getSongsByToken(token))
            .items.map((s) => s.share), token);
        await test.assertEqual(rows.join(), [token, token, token].join());
        await test.goto(`/share/${token}/`);
        await page.waitForSelector('playlists-page .song-item .song-info', { timeout: 8000 });
        await page.click('playlists-page cl-button[title="Play All"] button');
        await test.wait(2000);
        const now = await look();
        await test.assert(now.playing && now.login && now.told.length === 1, JSON.stringify(now));
        await page.evaluate(async () => { await (await import('/stores/player-store.js')).player.exitTempQueueMode(); });
        await test.login(USER);
    });

    await test.test('Play All on a link that no longer works leaves the queue and the music as they were', async () => {
        const own = (await test.apiCall('playlists_create', { name: 'Taken back' })).result.id;
        await test.apiCall('playlists_add_songs', { playlist_id: own, song_uuids: uuids.slice(0, 3) });
        const { share_token: token } = (await test.apiCall('playlists_share', { playlist_id: own })).result;
        const [longest] = (await test.apiCall('songs_list', { limit: 200 })).result.items.filter((s) => s.type !== 'mod')
            .sort((a, b) => b.duration_seconds - a.duration_seconds);
        await test.apiCall('queue_add', { song_uuids: [longest.uuid, ...uuids], replace: true });
        await page.goto('about:blank');
        await test.goto(`/share/${token}/`);
        await page.waitForSelector('playlists-page .song-item .song-info', { timeout: 8000 });
        await page.evaluate(async () => { (await import('/stores/player-store.js')).player.playAtIndex(0); });
        await test.wait(1500);
        const state = () => page.evaluate(async () => {
            const { audioController: { audio, store: { state: s } } } = await import('/stores/player-store.js');
            return JSON.stringify({ temp: s.tempQueueMode, rows: s.queue.length, song: s.currentSong?.uuid, playing: !audio.paused });
        });
        const before = JSON.stringify({ temp: false, rows: uuids.length + 1, song: longest.uuid, playing: true });
        await test.assertEqual(await state(), before);

        await newPassword();
        const elsewhere = new env.CookieJar();
        await env.apiCall(BASE, 'auth_login', USER, elsewhere);
        await env.apiCall(BASE, 'playlists_unshare', { playlist_id: own }, elsewhere);
        await page.evaluate(async () => { await (await import('/offline/offline-api.js')).auth.checkUser(); });
        await page.click('playlists-page cl-button[title="Play All"] button');
        await test.wait(1500);
        await test.assertEqual(await state(), before);
        await test.login(USER);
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

    // Opens without a connection, as far as the app can tell
    const startOffline = async (offline) => {
        await page.evaluate((offline) => localStorage.setItem('music-work-offline', offline), offline);
        await page.reload({ waitUntil: 'networkidle2' });
    };

    await test.test('after signing out, the plays from offline still wait, also at a start offline', async () => {
        const playOffline = () => page.evaluate(async (uuid) => {
            const [{ history }, db] = [await import('/offline/offline-api.js'), await import('/offline/offline-db.js')];
            await history.record(uuid, 5);
            return (await db.getPendingWrites()).length;
        }, uuids[0]);
        await startOffline(true);
        // Known by the stored playlists, in a browser that was signed in only before this was written down
        const written = await page.evaluate(() => { const was = localStorage.getItem('music-had-user'); localStorage.removeItem('music-had-user'); return was; });
        await test.assertEqual(await playOffline(), 1, 'by the stored playlists');
        // ... and without them, after Clear All
        await page.evaluate(async (written) => {
            localStorage.setItem('music-had-user', written);
            await (await import('/offline/offline-db.js')).clearAllData();
        }, written);
        await test.assertEqual(await playOffline(), 1, 'by what is written down');
        await startOffline(false);
        await test.wait(1500);
        await test.assertEqual((await sync(1)).left, 1);
    });

    await test.test('what a user does offline waits, though the server never answered after the sign-in', async () => {
        const ctx = await test.browser.createIncognitoBrowserContext(), other = await ctx.newPage();
        await other.setRequestInterception(true);
        other.on('request', (r) => /"check_user"|"playlists_list"/.test(r.postData() || '') ? r.abort() : r.continue());
        await other.goto(BASE + '/#/login/', { waitUntil: 'networkidle2' });
        await other.type('#username', USER.username);
        await other.type('#password', USER.password);
        await Promise.all([other.waitForNavigation({ waitUntil: 'networkidle2' }), other.click('.login-form button[type="submit"]')]);
        await test.wait(500);
        const waits = await other.evaluate(async (uuid) => {
            (await import('/offline/offline-store.js')).setWorkOfflineMode(true);
            await (await import('/offline/offline-api.js')).history.record(uuid, 5);
            return (await (await import('/offline/offline-db.js')).getPendingWrites()).length;
        }, uuids[0]);
        await ctx.close();
        await test.assertEqual(waits, 1);
    });

    await test.test("nothing that a visitor does offline waits for a sign-in, and nothing is said", async () => {
        const admin = async (method, kwargs) => (await env.apiCall(BASE, method, kwargs, jar)).result;
        const list = (await admin('playlists_create', { name: 'For a visitor' })).id;
        await admin('playlists_add_songs', { playlist_id: list, song_uuids: (await admin('songs_list', { limit: 200 })).items
            .filter((s) => s.type === 'mp3' || s.type === 'opus').slice(0, 2).map((s) => s.uuid) });
        const { share_token: token } = await admin('playlists_share', { playlist_id: list });
        const ctx = await test.browser.createIncognitoBrowserContext(), visitor = await ctx.newPage();
        const pending = () => visitor.evaluate(async () => (await (await import('/offline/offline-db.js')).getPendingWrites()).map((w) => `${w.type}.${w.operation}`).join());
        const told = () => visitor.evaluate(() => [...document.querySelectorAll('cl-toast .toast-message')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()).join());
        await visitor.goto(`${BASE}/#/share/${token}/`, { waitUntil: 'networkidle2' });
        await visitor.waitForSelector('playlists-page .song-item');
        await visitor.click('playlists-page cl-button[title="Play All"] button');
        await visitor.click('playlists-page cl-button[title="Download Offline"] button');
        await visitor.waitForFunction(() => /Offline ·/.test(document.querySelector('playlists-page playlist-download-btn').textContent), { timeout: 15000 });
        await visitor.setOfflineMode(true);
        await test.wait(500);
        await visitor.evaluate(async () => { (await import('/stores/player-store.js')).player.playAtIndex(1); });
        await test.wait(1500);
        const now = await visitor.evaluate(async () => {
            const { audioController: { audio, store: { state } } } = await import('/stores/player-store.js');
            return JSON.stringify({ playing: !audio.paused, row: state.queueIndex });
        });
        await test.assertEqual(now, '{"playing":true,"row":1}');
        await test.assertEqual(await pending(), '');
        // Now Playing makes a list of Favorites for a user who has none
        await visitor.evaluate(() => { location.hash = '/'; });
        await test.wait(1500);
        await test.assertEqual(await pending(), '', 'on Now Playing');
        await visitor.evaluate(async (uuid) => {
            const [{ player }, api] = [await import('/stores/player-store.js'), await import('/offline/offline-api.js')];
            await api.playlists.create('Mine');
            await player.setReplayGainMode('album');
            await player.exitTempQueueMode();
            await api.queue.add([uuid]);
            await api.history.record(uuid, 5);
        }, uuids[0]);
        await test.assertEqual(await pending(), '', 'after a list of their own, a setting, Exit Temp, a song added, and a play');
        // What an older version of the app has kept
        await visitor.evaluate((writes) => new Promise((done, failed) => {
            const open = indexedDB.open('music-player-offline');
            open.onsuccess = () => {
                const tx = open.result.transaction('pending-writes', 'readwrite');
                for (const write of writes) tx.objectStore('pending-writes').add({ ...write, opId: write.type, createdAt: Date.now(), retryCount: 0 });
                tx.oncomplete = done;
                tx.onabort = failed;
            };
        }), [play(), { type: 'playlists', operation: 'create', payload: { name: 'Mine', tempId: 'pending-1' } }]);
        await test.assertEqual(await pending(), 'history.record,playlists.create');
        await visitor.setOfflineMode(false);
        await visitor.reload({ waitUntil: 'networkidle2' });
        await test.wait(2500);
        // They may be a user's all the same: they stay, and nothing is said
        await test.assertEqual(await pending() + await told(), 'history.record,playlists.create');
        await ctx.close();
        await admin('playlists_delete', { playlist_id: list });
    });

    await test.test('what a user has waiting is never deleted, also where nothing tells of the user any more', async () => {
        const ctx = await test.browser.createIncognitoBrowserContext(), other = await ctx.newPage();
        const signIn = async () => {
            await other.goto('about:blank');
            await other.goto(BASE + '/#/login/', { waitUntil: 'networkidle2' });
            await other.type('#username', USER.username);
            await other.type('#password', USER.password);
            await other.click('.login-form button[type="submit"]');
            await other.waitForSelector('.user-badge', { timeout: 10000 });
            await test.wait(2000);
        };
        const left = () => other.evaluate(async () => (await (await import('/offline/offline-db.js')).getPendingWrites()).length);
        await signIn();
        await other.evaluate(async (write) => {
            const db = await import('/offline/offline-db.js');
            await db.clearAllData();
            await db.addPendingWrite(write);
            localStorage.removeItem('music-had-user');  // an older version wrote none
        }, play(63));
        await newPassword();
        await other.goto('about:blank');
        await other.goto(BASE + '/#/', { waitUntil: 'networkidle2' });
        await test.wait(2500);
        await test.assertEqual(await other.evaluate(() => !!document.querySelector('.user-badge')), false);
        await test.assertEqual(await left(), 1, 'signed out');
        await signIn();
        await test.assertEqual(await left(), 0, 'sent after the sign-in');
        await ctx.close();
    });

    await env.apiCall(BASE, 'users_delete', { user_id: id }, jar);
    await test.teardown();
})();
