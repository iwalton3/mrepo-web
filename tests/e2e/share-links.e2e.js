/**
 * share-links.e2e.js — create a playlist share link and open it in a fresh
 * logged-out browser context.
 *
 * Songs load anonymously via playlists_get_songs_by_token (the unguessable
 * token is the capability). Least-privilege pins below: the token endpoint
 * only answers for its own playlist, the user-scoped playlists_get_songs
 * still requires auth, and the public by-token metadata carries no owner
 * identity.
 */

const TestHelper = require('../test-helper');
const env = require('../harness/env');

const BASE = process.env.TEST_URL;
const USER = { username: process.env.TEST_USER_NAME, password: process.env.TEST_USER_PASS };

const test = new TestHelper();

(async () => {
    await test.setup();
    await test.login(USER);

    console.log('Share Links Tests');
    console.log('-'.repeat(50));

    // Create a playlist with songs and generate a share token (as testuser).
    const sl = await test.apiCall('songs_list', { limit: 3, sort: 'title', order: 'asc' });
    const uuids = sl.result.items.map((i) => i.uuid);
    const plName = 'Shared PL ' + Date.now();
    const created = await test.apiCall('playlists_create', { name: plName });
    const playlistId = created.result.id;
    await test.apiCall('playlists_add_songs', { playlist_id: playlistId, song_uuids: uuids });
    const shared = await test.apiCall('playlists_share', { playlist_id: playlistId });
    const token = shared.result && shared.result.share_token;

    await test.test('share token is created and resolves anonymously (public metadata)', async () => {
        await test.assert(!!token, 'playlists_share should return a token');
        // Anonymous (no cookie) resolution via the public by-token API.
        const anon = await env.apiCall(BASE, 'playlists_by_token', { share_token: token });
        await test.assert(anon.success, 'playlists_by_token should be public: ' + JSON.stringify(anon));
        await test.assertEqual(anon.result.name, plName, 'shared playlist name should resolve');
        await test.assertEqual(anon.result.song_count, uuids.length, 'shared song_count should resolve');
        await test.assert(!('user_id' in anon.result),
            'public by-token metadata must not expose the owner user_id');
    });

    await test.test('token-scoped songs endpoint: least-privilege pins', async () => {
        // The token grants exactly its own playlist's songs, anonymously.
        const songs = await env.apiCall(BASE, 'playlists_get_songs_by_token', { share_token: token });
        await test.assert(songs.success, 'valid token should return songs: ' + JSON.stringify(songs));
        await test.assertEqual(songs.result.items.length, uuids.length, 'all shared songs returned');
        await test.assertEqual(songs.result.totalCount, uuids.length, 'totalCount matches');

        // A bogus token grants nothing (and does not distinguish "exists but
        // unshared" from "does not exist").
        const bogus = await env.apiCall(BASE, 'playlists_get_songs_by_token', { share_token: 'not-a-real-token' });
        await test.assert(!bogus.success, 'bogus token must be rejected');
        await test.assert(/not found/i.test(bogus.message || ''), 'rejection is a generic not-found');

        // An empty token must not match anything.
        const empty = await env.apiCall(BASE, 'playlists_get_songs_by_token', { share_token: '' });
        await test.assert(!empty.success, 'empty token must be rejected');

        // The user-scoped endpoint is UNCHANGED: still requires auth even for
        // the very playlist that has a share token.
        const direct = await env.apiCall(BASE, 'playlists_get_songs', { playlist_id: playlistId });
        await test.assert(!direct.success && direct.error === 'NotAuthenticated',
            'playlists_get_songs must still require a logged-in user: ' + JSON.stringify(direct));
    });

    // Fresh logged-out browser context (a different device with no session).
    const ctx = await test.browser.createIncognitoBrowserContext();
    const anonPage = await ctx.newPage();
    await anonPage.setViewport({ width: 1280, height: 800 });

    try {
        await test.test('opening the share link logged-out shows the playlist name', async () => {
            await anonPage.goto(BASE + '/#/share/' + token + '/', { waitUntil: 'networkidle2' });
            await anonPage.waitForFunction((n) => document.body.textContent.includes(n),
                { timeout: 10000 }, plName);
            // Confirm this context is genuinely NOT authenticated.
            const authed = await anonPage.evaluate(() => !!document.querySelector('.user-badge'));
            await test.assert(!authed, 'share viewer context must be logged out');
        });

        await test.test('an invalid share token shows an error, not a crash', async () => {
            anonPage.__pageErrors = [];
            const onErr = (e) => anonPage.__pageErrors.push(e.message);
            anonPage.on('pageerror', onErr);
            await anonPage.goto(BASE + '/#/share/not-a-real-token/', { waitUntil: 'networkidle2' });
            // The page is already on a /share/ route, so the hash-only change may
            // not re-trigger the loader — force a full reload.
            await anonPage.reload({ waitUntil: 'networkidle2' });
            // Asked again and again: the page navigates once more after the reload, and a waitForFunction
            // that begins just before that never ends
            const seen = () => anonPage.evaluate(() => /invalid|expired|not found/i.test(document.body.textContent)).catch(() => false);
            for (const end = Date.now() + 10000; !await seen() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 100));
            await test.assert(await seen(), 'the page says that the link is invalid');
            anonPage.off('pageerror', onErr);
            await test.assert(anonPage.__pageErrors.length === 0,
                'invalid share link should not crash: ' + JSON.stringify(anonPage.__pageErrors));
        });

        await test.test('shared playlist songs render for anonymous viewers', async () => {
            // Navigate back to the VALID link (the previous test left the page
            // on the invalid-token route).
            await anonPage.goto(BASE + '/#/share/' + token + '/', { waitUntil: 'networkidle2' });
            await anonPage.reload({ waitUntil: 'networkidle2' });
            await anonPage.waitForFunction((n) => document.body.textContent.includes(n),
                { timeout: 10000 }, plName);
            await anonPage.waitForFunction(() =>
                document.querySelectorAll('.playlist-song, .song-row, [data-uuid]').length > 0,
                { timeout: 10000 });
            const rows = await anonPage.evaluate(() =>
                document.querySelectorAll('.playlist-song, .song-row, [data-uuid]').length);
            await test.assertGreaterThan(rows, 0, 'anonymous viewer should see the shared songs');
            const misleading = await anonPage.evaluate(() =>
                /invalid or has expired/i.test(document.body.textContent));
            await test.assert(!misleading, 'valid link must not show the invalid/expired message');
        });

        // What the visitor's browser asks the stream for, and what it gets
        const streams = [];
        anonPage.on('response', (r) => { if (/\/stream\//.test(r.url())) streams.push(r.status()); });
        const inPage = (fn, ...args) => anonPage.evaluate(fn, ...args);
        const played = (page) => page.waitForFunction(async () => {
            const { audioController: ac } = await import('/stores/player-store.js');
            return ac.audio.currentTime > 0.2;
        }, { timeout: 10000, polling: 200 }).then(() => true, () => false);

        const heard = (page) => page.evaluate(async () => {
            const { audioController: ac } = await import('/stores/player-store.js');
            const { tempQueueMode, queue, queueIndex } = ac.store.state;
            return `${tempQueueMode ? 'temp' : 'own'} queue, row ${queueIndex} of ${queue.length}`;
        });
        const openShare = async (page) => {
            await page.goto('about:blank');
            await page.goto(`${BASE}/#/share/${token}/`, { waitUntil: 'networkidle2' });
            await page.waitForSelector('playlists-page .song-item .song-info', { timeout: 10000 });
        };
        const press = (page, title) => page.click(`playlists-page cl-button[title="${title}"] button`);
        const told = (page) => page.evaluate(() => [...document.querySelectorAll('cl-toast .toast-message')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()).join());

        await test.test('a visitor clicks a shared song: it plays in the temporary queue, also after a reload', async () => {
            streams.length = 0;
            await openShare(anonPage);
            await anonPage.click('playlists-page .song-item .song-info');
            await test.assert(await played(anonPage), 'the song plays; stream answers: ' + streams.join() + await told(anonPage));
            await test.assertEqual(await heard(anonPage), 'temp queue, row 0 of 1');
            await anonPage.goto(BASE + '/#/', { waitUntil: 'networkidle2' });
            await anonPage.reload({ waitUntil: 'networkidle2' });
            streams.length = 0;
            const button = await anonPage.waitForFunction(() =>
                [...document.querySelectorAll('.play-btn')].find((b) => b.getClientRects().length > 0), { timeout: 5000 });
            await button.click();
            await test.assert(await played(anonPage), 'it plays after a reload; stream answers: ' + streams.join());
        });

        await test.test('a visitor presses Play All and Shuffle; there is no Radio', async () => {
            for (const title of ['Play All', 'Shuffle']) {
                await openShare(anonPage);
                await press(anonPage, title);
                await test.assert(await played(anonPage), `${title} plays; ${await told(anonPage)}`);
                await test.assertEqual(await heard(anonPage), 'temp queue, row 0 of 3', title);
            }
            await test.assertEqual(await anonPage.$('playlists-page .radio-action'), null);
        });

        await test.test('a visitor can download the shared playlist', async () => {
            await openShare(anonPage);
            await press(anonPage, 'Download Offline');
            await anonPage.waitForFunction(() => /Offline ·/.test(document.querySelector('playlists-page playlist-download-btn').textContent), { timeout: 15000 });
        });

        await test.test('a visitor can download a shared song, and sees no paths', async () => {
            const got = await inPage(async (token) => {
                const { playlists } = await import('/offline/offline-api.js');
                const { downloadSong } = await import('/offline/offline-audio.js');
                const { items } = await playlists.getSongsByToken(token);
                return { files: items.filter((s) => s.file).length, done: (await downloadSong(items[1])).success };
            }, token);
            await test.assertEqual(JSON.stringify(got), '{"files":0,"done":true}');
        });

        /** The visitor's address for this song is `hours` old now, and no good any more */
        const aged = (uuid, hours, share = token) => inPage(async (uuid, share, hours) => {
            const { rememberSigs } = await import('/api/song-links.js');
            const now = (window.realNow ??= Date.now.bind(Date));
            window.later = (window.later || 0) + hours * 3600e3 + 60e3;
            Date.now = () => now() + window.later;
            rememberSigs([{ uuid, share, sig: '1.gone' }], Date.now() - hours * 3600e3);
        }, uuid, share, hours);
        const at = () => inPage(async () => {
            const { audioController: ac } = await import('/stores/player-store.js');
            return { playing: !ac.audio.paused && ac.audio.currentTime > 0, row: ac.store.state.queueIndex, seconds: ac.audio.currentTime };
        });
        // Without the downloads of the cases before
        const fresh = async () => {
            await inPage(async () => {
                const audio = await import('/offline/offline-audio.js');
                for (const uuid of await audio.getOfflineUuids()) await audio.deleteSong(uuid);
            });
            await openShare(anonPage);
            await press(anonPage, 'Play All');
            await test.assert(await played(anonPage), 'it plays; ' + await told(anonPage));
        };

        await test.test("a visitor's old address is renewed before a song starts, and in the middle of one", async () => {
            await fresh();
            await aged(uuids[1], 2);
            streams.length = 0;
            await inPage(async () => { (await import('/stores/player-store.js')).player.playAtIndex(1); });
            await test.wait(1500);
            await test.assert((await at()).playing, 'the next song plays');
            await test.assert(!streams.includes(401), streams.join());

            await aged(uuids[1], 2);
            await inPage(async (uuid) => {
                const { audioController: ac } = await import('/stores/player-store.js');
                ac.audio.src = (await import('/offline/offline-api.js')).getStreamUrl(uuid);  // the browser asks for more of the song
                ac.audio.play().catch(() => {});
                ac.store.state.currentTime = 1.5;
            }, uuids[1]);
            await test.wait(2000);
            const now = await at();
            await test.assert(now.playing && now.row === 1 && now.seconds > 1.5, JSON.stringify(now));
        });

        await test.test("a song of two shared playlists plays on while one of them is shared", async () => {
            const { id } = (await test.apiCall('playlists_create', { name: 'Shared as well' })).result;
            await test.apiCall('playlists_add_songs', { playlist_id: id, song_uuids: uuids.slice(0, 2) });
            const other = (await test.apiCall('playlists_share', { playlist_id: id })).result.share_token;
            await fresh();
            await inPage((other) => { location.hash = `/share/${other}/`; }, other);  // looked at only, in the same tab
            await anonPage.waitForFunction(() => /Shared as well/.test(document.querySelector('playlists-page')?.textContent), { timeout: 8000 });
            await test.wait(500);
            await inPage(async () => { (await import('/stores/player-store.js')).player.playAtIndex(2); });  // row 1 is not loaded ahead
            await test.wait(1000);
            await test.apiCall('playlists_unshare', { playlist_id: id });
            await aged(uuids[1], 2, other);
            await inPage(async () => { (await import('/stores/player-store.js')).player.playAtIndex(1); });
            await test.wait(1500);
            const now = await at();
            await test.assert(now.playing && now.row === 1, JSON.stringify(now) + await told(anonPage));
            await test.apiCall('playlists_delete', { playlist_id: id });
        });

        // ---- somebody with an account ------------------------------------
        const admin = { username: process.env.TEST_ADMIN_NAME, password: process.env.TEST_ADMIN_PASS };
        const friends = await test.browser.createIncognitoBrowserContext();
        const friend = await friends.newPage();
        await friend.goto(BASE + '/#/', { waitUntil: 'networkidle2' });
        const asFriend = async (method, kwargs = {}) => (await friend.evaluate((method, kwargs) => fetch('/api/', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, kwargs }) }).then((r) => r.json()), method, kwargs)).result;
        await asFriend('auth_login', admin);
        await friend.reload({ waitUntil: 'networkidle2' });

        await test.test('a signed-in friend plays, shuffles and starts the radio in their own queue', async () => {
            for (const title of ['Play All', 'Shuffle']) {
                await asFriend('queue_clear');
                await openShare(friend);
                await press(friend, title);
                await test.assert(await played(friend), `${title} plays; ${await told(friend)}`);
                await test.assertEqual(await heard(friend), 'own queue, row 0 of 3', title);
                const queue = (await asFriend('queue_list')).items.map((s) => s.uuid);
                await test.assertEqual(title === 'Play All' ? queue.join() : [...queue].sort().join(), title === 'Play All' ? uuids.join() : [...uuids].sort().join());
            }
            await press(friend, 'Start radio');
            await friend.waitForFunction(async () => (await import('/stores/player-store.js')).playerStore.state.scaEnabled, { timeout: 10000 });
            await asFriend('sca_stop').catch(() => {});
        });

        await test.test("Radio on a shared playlist without songs leaves the friend's queue alone", async () => {
            const { id } = (await test.apiCall('playlists_create', { name: 'Nothing in it' })).result;
            const empty = (await test.apiCall('playlists_share', { playlist_id: id })).result.share_token;
            await asFriend('queue_add', { song_uuids: uuids, replace: true });
            await friend.goto('about:blank');
            await friend.goto(`${BASE}/#/share/${empty}/`, { waitUntil: 'networkidle2' });
            await friend.waitForSelector('playlists-page .radio-action button', { timeout: 8000 });
            await press(friend, 'Start radio');
            await test.wait(1500);
            await test.assertEqual((await asFriend('queue_list')).items.map((s) => s.uuid).join(), uuids.join());
            await test.assert(/Could not start the radio/.test(await told(friend)), await told(friend));
            await test.apiCall('playlists_delete', { playlist_id: id });
        });

        await test.test('a signed-in friend downloads and clones it, and finds the songs in their folders', async () => {
            await openShare(friend);
            await press(friend, 'Download Offline');
            await friend.waitForFunction(() => /Offline ·/.test(document.querySelector('playlists-page playlist-download-btn').textContent), { timeout: 15000 });
            const paths = await friend.evaluate(async (uuids) => {
                const db = await import('/offline/offline-db.js');
                return (await db.getSongsMetadata(uuids)).filter((s) => s.filepath || s.file).length;
            }, uuids);
            await test.assertEqual(paths, 3, 'songs with a path');
            await friend.evaluate(() => [...document.querySelectorAll('playlists-page cl-button')].find((b) => /Clone/.test(b.textContent)).querySelector('button').click());
            await friend.waitForFunction(() => /Cloned/.test(document.querySelector('cl-toast').textContent), { timeout: 8000 });
            const mine = (await asFriend('playlists_list')).items.find((p) => p.name === `${plName} (Copy)`);
            await test.assertEqual(mine.song_count, 3);
            await asFriend('playlists_delete', { playlist_id: mine.id });
        });

        await test.test('... and still does when they refresh it signed out, and when a queue is saved offline', async () => {
            const got = await friend.evaluate(async (uuids, id) => {
                const [db, api, { refreshPlaylistMetadata }] = [await import('/offline/offline-db.js'), await import('/offline/offline-api.js'), await import('/offline/offline-audio.js')];
                const paths = async () => (await db.getSongsMetadata(uuids)).filter((s) => s.filepath).length;
                await api.auth.logout();
                const said = [(await refreshPlaylistMetadata(id)).updated, await paths()];
                (await import('/offline/offline-store.js')).setWorkOfflineMode(true);
                await api.queue.add(uuids, null, true);
                await api.queue.saveAsPlaylist('From the queue');
                return [...said, await paths()].join();
            }, uuids, playlistId);
            await test.assertEqual(got, '3,3,3');
        });
        await friends.close();

        // ---- no longer shared --------------------------------------------
        let shareNow;
        const click = async (selector) => {
            await test.page.waitForSelector(selector, { timeout: 8000 });
            await test.page.evaluate((s) => document.querySelector(s).click(), selector);
        };
        const share = () => test.page.evaluate(() => [...document.querySelectorAll('playlists-page .more-menu .sort-option')].find((b) => /Share/.test(b.textContent)).click());
        const linkShown = async () => {
            await test.page.waitForSelector('.share-link input', { timeout: 8000 });
            return (await test.page.$eval('.share-link input', (i) => i.value)).match(/share\/([^/]+)/)[1];
        };

        await test.test('Stop Sharing ends the link; a visitor who has the page hears so when the address ends', async () => {
            await fresh();
            await test.goto(`/playlists/${playlistId}/`);
            const page = test.page;
            await page.waitForSelector('playlists-page .more-menu', { timeout: 8000 });
            await share();
            await test.assertEqual(await linkShown(), token, 'the link is shown');
            await click('.stop-sharing button');
            await click('.create-link button');
            shareNow = await linkShown();
            await test.assert(shareNow !== token, 'a new link');

            // The songs go on, until their address ends
            await inPage(async () => { (await import('/stores/player-store.js')).player.playAtIndex(2); });
            await test.wait(1200);
            await test.assert((await at()).playing, 'a song from the old link still plays');
            await aged(uuids[1], 7);
            streams.length = 0;
            await inPage(async () => { (await import('/stores/player-store.js')).player.playAtIndex(1); });
            await test.wait(2000);
            await test.assertEqual(JSON.stringify({ ...await at(), seconds: 0 }), '{"playing":false,"row":1,"seconds":0}');
            await test.assertEqual(streams.join(), '401');
            await test.assert(/no longer shared/.test(await told(anonPage)), await told(anonPage));
            await anonPage.goto('about:blank');
            await anonPage.goto(`${BASE}/#/share/${token}/`, { waitUntil: 'networkidle2' });
            await test.assert(await anonPage.evaluate(() => /invalid or has expired/i.test(document.body.textContent)), 'the page says so');
        });

        await test.test('a stream without a session or signature is refused', async () => {
            const status = async (path) => (await fetch(BASE + path)).status;
            await test.assertEqual([await status(`/stream/${uuids[0]}`), await status(`/stream/${uuids[0]}.mp3?s=x`)].join(), '401,401');
        });

        await test.test('without an answer of the server the Share dialog does not say that nobody has a link', async () => {
            const page = test.page;
            const close = () => page.evaluate(() => document.querySelector('playlists-page').closeShareDialog());
            await click('.stop-sharing button');
            await page.waitForSelector('.create-link button', { timeout: 8000 });
            await close();
            await share();  // the stored list of playlists has no link now
            await click('.create-link button');
            shareNow = await linkShown();
            await close();
            await page.evaluate(() => {
                const real = window.fetch;
                window.fetch = (url, init) => /"playlists_list"/.test(init?.body) ? Promise.reject(new TypeError('Failed to fetch')) : real(url, init);
                window.answersAgain = () => { window.fetch = real; };
            });
            await share();
            await test.wait(1000);
            const seen = await page.$eval('playlists-page', (p) => p.textContent);
            await page.evaluate(() => window.answersAgain());
            await test.assert(!/Nobody else can open/.test(seen), 'the dialog says that nobody can open it, and the link works');
            await test.assert(/Could not look/.test(await told(page)), await told(page));
            await share();
            await test.assertEqual(await linkShown(), shareNow);
            await close();
        });

        await test.test('Stop Sharing that fails says so, also when the playlist is no longer on show', async () => {
            const { id } = (await test.apiCall('playlists_create', { name: 'Still shared' })).result;
            const { share_token } = (await test.apiCall('playlists_share', { playlist_id: id })).result;
            await test.page.goto('about:blank');
            await test.goto(`/playlists/${id}/`);
            await test.page.waitForSelector('playlists-page .more-menu', { timeout: 8000 });
            await share();
            await test.page.evaluate(() => {
                const real = window.fetch;
                window.fetch = (url, init) => /"playlists_unshare"/.test(init?.body)
                    ? new Promise((_, no) => setTimeout(no, 800, new TypeError('Failed to fetch'))) : real(url, init);
            });
            await click('.stop-sharing button');
            await test.page.evaluate(() => { location.hash = '/playlists/'; });
            await test.wait(1500);
            const said = await told(test.page);
            await test.assert((await env.apiCall(BASE, 'playlists_get_songs_by_token', { share_token })).success, 'the link works');
            await test.assert(/The link still works/.test(said) && !/does not work any more/.test(said), said);
            await test.apiCall('playlists_delete', { playlist_id: id });
        });

        await test.test("a visitor's Pause while Play All loads the songs is a Pause", async () => {
            const visitors = await test.browser.createIncognitoBrowserContext(), page = await visitors.newPage();
            await page.goto(`${BASE}/#/share/${shareNow}/`, { waitUntil: 'networkidle2' });
            await page.waitForSelector('playlists-page .song-item', { timeout: 10000 });
            const playAll = (pause) => page.evaluate(async (pause) => {
                const { player, audioController: ac } = await import('/stores/player-store.js');
                const wait = (ms) => new Promise((r) => setTimeout(r, ms));
                const real = window.fetch;
                window.fetch = async (url, init) => { if (/"playlists_get_songs_by_token"/.test(init?.body)) await wait(1000); return real(url, init); };
                document.querySelector('playlists-page cl-button[title="Play All"] button').click();
                await wait(500);
                if (pause) player.pause();
                for (const end = Date.now() + 4000; ac.audio.paused && Date.now() < end;) await wait(100);  // it may start on the other element
                window.fetch = real;
                return [player.state.tempQueueMode, player.state.queue.length, !ac.audio.paused].join();
            }, pause);
            await test.assertEqual(await playAll(true), 'true,3,false');
            await test.assertEqual(await playAll(false), 'true,3,true');
            await visitors.close();
        });

        // ---- permalinks ----------------------------------------------------
        const me = test.page;
        // What the browser has really put on the clipboard. Reading it back wants a permission that changes the case
        const watch = (page = me) => page.evaluate(() => {
            const write = navigator.clipboard.writeText.bind(navigator.clipboard);
            navigator.clipboard.writeText = (text) => write(text).then(() => { window.copied = text; });
        });
        /** Holds songs_link back for `ms`, or lets it fail */
        let link = {};
        await me.setRequestInterception(true);
        me.on('request', async (r) => {
            if (!/"songs_link"/.test(r.postData() || '')) return r.continue();
            if (link.ms) await test.wait(link.ms);
            return link.fails ? r.abort() : r.continue();
        });
        // On window, as the browser may collect a promise that only the test waits for ("Promise was collected")
        const info = (page, uuid, song) => page.evaluate((uuid, song) => window.shown = (async () => {
            const { showSongInfoModal } = await import('/components/song-info-modal.js');
            const { songs } = await import('/offline/offline-api.js');
            showSongInfoModal(song || await songs.get(uuid));
        })(), uuid, song);
        const permalinkRow = (page) => page.evaluateHandle(() =>
            [...document.querySelectorAll('song-info-modal .field-row')].find((r) => /Permalink/.test(r.textContent))?.querySelector('.field-value') || null);
        const hide = (page) => page.evaluate(() => document.querySelector('song-info-modal').hide());
        const copied = (page = me) => page.evaluate(() => window.copied);
        const copyOnLoopPage = (page) => page.evaluate(() => [...document.querySelectorAll('loopsong-page button')].find((b) => /cop|link/i.test(b.textContent + b.title)).click());
        const loopPage = async (page) => {
            await page.waitForFunction(() => { const p = document.querySelector('loopsong-page'); return p && !p.state.loading; }, { timeout: 8000 });
            return page.evaluate(async () => {
                const p = document.querySelector('loopsong-page');
                if (p.state.error) return p.state.error;
                await p._decodeSong().then((s) => p._useSong(s));
                return p._audioBuffer.duration > 1;
            });
        };
        const open = async (page, url) => {
            await page.goto('about:blank');
            await page.goto(url, { waitUntil: 'networkidle2' });
            return loopPage(page);
        };
        let permalink;

        await test.test('Song Info: a click on the permalink copies one that plays, also when it is still on its way', async () => {
            await me.bringToFront();
            await watch();
            link = { ms: 3000 };
            await info(me, uuids[0]);
            await test.wait(300);
            await (await permalinkRow(me)).click();
            await me.waitForFunction(() => /Copied/.test(document.querySelector('song-info-modal').textContent), { timeout: 8000 });
            permalink = await copied();
            link = {};
            await hide(me);
            await test.assert(permalink.startsWith(`${BASE}/#/loopsong/${uuids[0]}/?s=`), permalink);
            await test.assertEqual(await open(anonPage, permalink), true);
            await test.assert(/NotAuthenticated/.test(await open(anonPage, permalink.split('?')[0])), 'the unsigned link asks for a sign-in');
        });

        await test.test('... and says so when it did not come', async () => {
            link = { fails: true };
            await info(me, uuids[1]);
            await test.wait(300);
            await (await permalinkRow(me)).click();
            await test.wait(300);
            await test.assert(/Could not copy/.test(await told(me)), await told(me));
            await test.assert(!/Copied/.test(await me.$eval('song-info-modal', (m) => m.textContent)), 'nothing was copied');
            link = {};
            await hide(me);
        });

        await test.test('a visitor sees no permalink of a shared song, whose address ends', async () => {
            await anonPage.goto('about:blank');
            await anonPage.goto(BASE + '/#/', { waitUntil: 'networkidle2' });
            const items = (await env.apiCall(BASE, 'playlists_get_songs_by_token', { share_token: shareNow })).result.items;
            await info(anonPage, null, items[1]);
            await test.wait(500);
            await test.assertEqual(await (await permalinkRow(anonPage)).jsonValue(), null);
            await hide(anonPage);
        });

        await test.test('the signed link, opened where the bare one was refused, plays', async () => {
            await open(anonPage, permalink.split('?')[0]);
            await inPage((hash) => { location.hash = hash; }, permalink.split('#')[1]);
            await test.wait(1000);
            await test.assertEqual(await loopPage(anonPage), true);
        });

        await test.test('a user plays a song from a link with an old signature, and copies a good one', async () => {
            await me.bringToFront();
            await test.assertEqual(await open(me, `${BASE}/?from=mail#/loopsong/${uuids[0]}/?s=old`), true);
            await watch();
            await copyOnLoopPage(me);
            await test.wait(500);
            await test.assertEqual(await copied(), permalink);
        });

        await test.test('a visitor who came by the playlist opens a permalink in the same tab, and copies that', async () => {
            await anonPage.bringToFront();
            await anonPage.goto('about:blank');
            await anonPage.goto(`${BASE}/#/share/${shareNow}/`, { waitUntil: 'networkidle2' });
            await anonPage.waitForSelector('playlists-page .song-item .song-info', { timeout: 10000 });
            await watch(anonPage);
            await inPage((hash) => { location.hash = hash; }, permalink.split('#')[1]);
            await test.wait(1000);
            await test.assertEqual(await loopPage(anonPage), true);
            await copyOnLoopPage(anonPage);
            await test.wait(300);
            await test.assertEqual(await copied(anonPage), permalink);
        });

        await test.test('Copy without a permalink copies nothing, and says so', async () => {
            await inPage(async () => { (await import('/offline/offline-api.js')).songs.permalink = async () => null; });
            await inPage(async () => { const p = document.querySelector('loopsong-page'); await p._loadSong(p._currentUuid); });
            await loopPage(anonPage);
            await inPage(() => { window.copied = 'nothing new'; });
            await copyOnLoopPage(anonPage);
            await test.wait(300);
            await test.assertEqual(await copied(anonPage), 'nothing new', 'the loop page');
            await test.assert(/Could not copy the link/.test(await told(anonPage)), await told(anonPage));
            // Song Info has the row only until it is known that there is none
            await inPage(async () => {
                (await import('/offline/offline-api.js')).songs.permalink = () => new Promise((done) => setTimeout(done, 1000, null));
            });
            await info(anonPage, null, { uuid: uuids[0], title: 'A song', type: 'mp3' });
            await test.wait(300);
            await (await permalinkRow(anonPage)).click();
            await test.wait(1200);
            await test.assertEqual(await copied(anonPage), 'nothing new', 'Song Info');
            await test.assert(/Could not copy that/.test(await told(anonPage)), await told(anonPage));
        });
    } finally {
        await anonPage.close();
        await ctx.close();
    }

    await test.teardown();
})();
