/**
 * layout.e2e.js - the shell at phone, tablet and desktop widths: which navigation shows, that a
 * player is always on screen exactly once, that pages do not scroll sideways, and the two
 * touch surfaces that exist only on phones (the More sheet and the song-menu sheet).
 *
 * Touches go through CDP, so the browser synthesizes the click a real finger would.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true };
const SMALL_PHONE = { width: 360, height: 640, isMobile: true, hasTouch: true };
const NARROW_PHONE = { width: 320, height: 568, isMobile: true, hasTouch: true };
const TABLET = { width: 820, height: 1100 };
const DESKTOP = { width: 1280, height: 800 };
const ROUTES = ['/', '/search/', '/browse/', '/playlists/', '/radio/', '/history/', '/eq/', '/settings/', '/visualizer/'];

const visible = (sel) => test.page.evaluate((s) => {
    const el = document.querySelector(s);
    return !!el && el.getClientRects().length > 0;
}, sel);

const centerOf = (sel) => test.page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, sel);

(async () => {
    await test.setup();
    await test.login();

    const songs = await test.apiCall('songs_list', { limit: 30 });
    await test.apiCall('queue_clear');
    await test.apiCall('queue_add', { song_uuids: songs.result.items.map((s) => s.uuid) });
    const touch = await test.page.createCDPSession();
    const down = (p) => touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
    const up = () => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Finger moves, not Input.synthesizeScrollGesture: that one scrolls nothing in headless
    const swipeUp = async ({ width, height }) => {
        const x = width / 2;
        await down({ x, y: height * 0.85 });
        for (let y = height * 0.85; y > height * 0.4; y -= 15) {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
        }
        await up();
        await test.wait(300);
    };
    const tap = async (sel) => { await down(await centerOf(sel)); await up(); await test.wait(350); };

    console.log('Layout Tests');
    console.log('-'.repeat(50));

    for (const [name, viewport, nav, other] of [
        ['phone', PHONE, '.tabbar', '.sidebar'],
        ['small phone', SMALL_PHONE, '.tabbar', '.sidebar'],
        ['narrow phone', NARROW_PHONE, '.tabbar', '.sidebar'],
        ['tablet', TABLET, '.sidebar', '.tabbar'],
        ['desktop', DESKTOP, '.sidebar', '.tabbar'],
    ]) {
        await test.test(`${name}: one navigation, one player, no sideways scroll on any page`, async () => {
            await test.page.setViewport(viewport);
            for (const route of ROUTES) {
                await test.goto(route);
                await test.assert(await visible(nav), `${nav} missing on ${route}`);
                await test.assert(!(await visible(other)), `${other} should be hidden on ${route}`);
                const transports = await test.page.evaluate(() =>
                    [...document.querySelectorAll('.play-btn')].filter((b) => b.getClientRects().length > 0).length);
                await test.assertEqual(transports, 1, `${route}: ${transports} play buttons on screen, expected 1`);
                const over = await test.page.evaluate(() => {
                    const w = document.querySelector('.router-wrapper');
                    return Math.max(w.scrollWidth - w.clientWidth,
                        document.documentElement.scrollWidth - document.documentElement.clientWidth);
                });
                await test.assert(over <= 0, `${route} scrolls sideways by ${over}px`);
                const outside = await test.page.evaluate(() => [...document.querySelectorAll('.player-bar button, .player-bar a')]
                    .filter((b) => b.getClientRects().length)
                    .map((b) => [b.title || b.className, b.getBoundingClientRect()])
                    .filter(([, r]) => r.left < 0 || r.right > window.innerWidth)
                    .map(([name, r]) => `${name} ends at ${Math.round(r.right)}`).join());
                await test.assertEqual(outside, '', `${route}: every transport button is inside the screen`);
            }
        });
    }

    await test.test('the menu marks the current page, and nothing on a page outside it', async () => {
        await test.page.setViewport(DESKTOP);
        const active = () => test.page.evaluate(() =>
            [...document.querySelectorAll('.nav-item.active .nav-label')].map((e) => e.textContent.trim()).join());
        await test.goto('/history/');
        await test.assertEqual(await active(), 'History');
        await test.goto('/');
        await test.assertEqual(await active(), 'Now Playing');
        await test.goto('/no-such-page/');
        await test.assertEqual(await active(), '');
    });

    await test.test('phone: the More sheet opens, navigates and closes', async () => {
        await test.page.setViewport(PHONE);
        await test.goto('/browse/');
        await tap('.tab-more');
        await test.assert(await visible('.sheet'), 'sheet should open');
        await tap('.sheet-item');
        await test.assertEqual(await test.getRoute(), '/radio/');
        await test.assert(!(await visible('.sheet')), 'sheet should close after navigating');
    });

    await test.test('phone: tapping the docked song opens Now Playing', async () => {
        await test.goto('/browse/');
        await tap('mini-player .song-info');
        await test.assertEqual(await test.getRoute(), '/');
    });

    await test.test('phone: a long press opens the song menu as a sheet that outlives the finger', async () => {
        await test.goto('/');
        await test.page.waitForSelector('.queue-item');
        const row = '.queue-item[data-index="2"] .queue-info';
        const before = await test.page.evaluate(() => document.querySelector('.queue-item.current')?.dataset.index);
        await down(await centerOf(row));
        await test.wait(800);
        await up();
        await test.wait(500);
        await test.assert(await visible('.context-menu .menu-item'), 'menu should still be open after release');
        const gap = await test.page.evaluate(() =>
            Math.round(window.innerHeight - document.querySelector('.context-menu').getBoundingClientRect().bottom));
        await test.assertEqual(gap, 0, `sheet should sit on the bottom edge, is ${gap}px off`);
        const after = await test.page.evaluate(() => document.querySelector('.queue-item.current')?.dataset.index);
        await test.assertEqual(after, before, 'the long press must not also play the row');

        await down({ x: 195, y: 40 });
        await up();
        await test.wait(400);
        await test.assert(!(await visible('.context-menu .menu-item')), 'tapping outside should close it');
    });

    await test.test('phone: the same long press works on a Browse row', async () => {
        await test.goto('/browse/');
        await test.page.waitForSelector('.items-list .item');
        await down(await centerOf('.items-list .item .item-info'));
        await test.wait(800);
        await up();
        await test.wait(500);
        await test.assert(await visible('.context-menu .menu-item'), 'menu should still be open after release');
        await down({ x: 195, y: 40 });
        await up();
        await test.wait(400);
        await test.assert(!(await visible('.context-menu .menu-item')), 'tapping outside should close it');
    });

    await test.test('phone: playlist actions fit one row, and the rest are behind the more button', async () => {
        const made = await test.apiCall('playlists_create', { name: 'Layout test' });
        const id = made.result.id ?? made.result.playlist_id ?? made.result.playlist?.id;
        await test.apiCall('playlists_add_songs', { playlist_id: id, song_uuids: songs.result.items.slice(0, 5).map((s) => s.uuid) });
        try {
            await test.goto(`/playlists/${id}/`);
            await test.page.waitForSelector('.more-dropdown');
            await test.assert(!(await visible('.more-menu')), 'menu starts closed');
            await tap('.more-dropdown button');
            await test.assert(await visible('.more-menu'), 'menu should open');
            await tap('.more-menu .sort-option');
            await test.assert(!(await visible('.more-menu')), 'choosing an action closes it');
            await test.assertExists('.selection-checkbox', 'Select should start selection mode');
            const over = await test.page.evaluate(() => {
                const w = document.querySelector('.router-wrapper');
                return w.scrollWidth - w.clientWidth;
            });
            await test.assert(over <= 0, `toolbar overflows by ${over}px while selecting`);
        } finally {
            await test.apiCall('playlists_delete', { playlist_id: id });
        }
    });

    await test.test('phone: the song menu scrolls through a long playlist list by touch', async () => {
        const ids = [];
        for (let i = 0; i < 24; i++) {
            const r = await test.apiCall('playlists_create', { name: `Scroll ${String(i).padStart(2, '0')}` });
            ids.push(r.result.id ?? r.result.playlist_id ?? r.result.playlist?.id);
        }
        try {
            for (const viewport of [PHONE, SMALL_PHONE]) {
                await test.page.setViewport(viewport);
                await test.goto('/');
                await test.page.reload({ waitUntil: 'networkidle2' });
                await test.page.waitForSelector('.queue-item');
                await down(await centerOf('.queue-item[data-index="1"] .queue-info'));
                await test.wait(800);
                await up();
                await test.wait(300);
                await tap('.context-menu .has-submenu');
                const last = () => test.page.evaluate(() => {
                    const el = [...document.querySelectorAll('.context-menu .submenu-item')].pop();
                    const r = el.getBoundingClientRect();
                    return r.bottom <= window.innerHeight + 1 && document.elementFromPoint(r.left + 40, r.top + r.height / 2)?.closest('.submenu-item') === el;
                });
                await test.assert(!(await last()), 'fixture: the list should be longer than the screen');
                for (let i = 0; i < 8 && !(await last()); i++) {
                    await swipeUp(viewport);
                }
                await test.assert(await last(), `last playlist unreachable by swiping at ${viewport.width}px`);
                await tap('.submenu-back');
                await test.assert(await visible('.context-menu .has-submenu'), 'back returns to the song actions');
            }
        } finally {
            for (const id of ids) await test.apiCall('playlists_delete', { playlist_id: id });
        }
    });

    await test.test('playlist toolbar: every download state and the sort menu stay on screen', async () => {
        const made = await test.apiCall('playlists_create', { name: 'Toolbar test' });
        const id = made.result.id ?? made.result.playlist_id ?? made.result.playlist?.id;
        await test.apiCall('playlists_add_songs', { playlist_id: id, song_uuids: songs.result.items.slice(0, 3).map((s) => s.uuid) });
        // Rightmost edge of anything in the toolbar, relative to the window
        const overhang = () => test.page.evaluate(() => Math.max(...[...document.querySelectorAll('.detail-actions *')]
            .filter((e) => e.getClientRects().length)
            .map((e) => e.getBoundingClientRect().right)) - window.innerWidth);
        try {
            for (const viewport of [SMALL_PHONE, PHONE, TABLET, DESKTOP]) {
                await test.page.setViewport(viewport);
                await test.goto('/playlists/');
                await test.goto(`/playlists/${id}/`);
                await test.page.waitForSelector('.detail-actions playlist-download-btn');
                await test.wait(400);
                const at = `at ${viewport.width}px`;
                await test.page.evaluate(() => document.querySelector('.sort-dropdown:not(.more-dropdown) button').click());
                await test.wait(200);
                await test.assert(await overhang() <= 0, `sort menu off screen ${at}`);
                await test.page.evaluate(() => document.querySelector('.sort-dropdown:not(.more-dropdown) button').click());
                const progress = (value) => test.page.evaluate(async (v) => {
                    const mod = await import('/offline/offline-store.js');
                    mod.default.state.downloadProgress = v;
                }, value);
                await progress({ playlistId: id, playlistName: 'x', current: 127, total: 1260, currentSongName: 'A long song name '.repeat(6) });
                await test.wait(200);
                await test.assert(await visible('.detail-actions .progress-text'), `progress should show ${at}`);
                await test.assert(await overhang() <= 0, `download progress off screen ${at}`);
                await progress(null);
                await test.page.evaluate(() => {
                    Object.assign(document.querySelector('.detail-actions playlist-download-btn').state, { isOffline: true, storageSize: 1234567890 });
                });
                await test.wait(200);
                await test.assert(await overhang() <= 0, `downloaded state off screen ${at}`);
            }
        } finally {
            await test.apiCall('playlists_delete', { playlist_id: id });
        }
    });

    await test.test('browse: only the button that was pressed shows it is working', async () => {
        await test.page.setViewport(DESKTOP);
        await test.goto('/browse/');
        await test.page.waitForSelector('.item .item-action');
        // Answers to the add wait until released
        await test.page.evaluate(() => {
            const real = window.fetch;
            const gate = new Promise((resolve) => { window.releaseAdd = () => { window.fetch = real; resolve(); }; });
            window.fetch = async (url, options) => {
                if (/queue_add_by/.test(options?.body || '')) await gate;
                return real(url, options);
            };
        });
        const spinning = () => test.page.evaluate(() => [...document.querySelectorAll('browse-page button')]
            .filter((b) => b.querySelector('.spinner, .mi-spin')).map((b) => b.title || b.closest('cl-button')?.title));
        const press = (sel) => test.page.evaluate((s) => document.querySelector(s).click(), sel);

        await press('.actions cl-button[title="Add all to queue"] button');
        await test.wait(200);
        const add = await spinning();
        await test.page.evaluate(() => window.releaseAdd());
        await test.page.waitForFunction(() => !document.querySelector('browse-page button .spinner'), { timeout: 8000 });
        await test.assertEqual(add.join(), 'Add all to queue');
    });

    await test.test('visualizer: play is in the middle, and the seek bar seeks', async () => {
        for (const viewport of [SMALL_PHONE, PHONE, { width: 600, height: 900 }, TABLET, DESKTOP]) {
            await test.page.setViewport(viewport);
            for (const mode of ['butterchurn', 'waveform']) {
                await test.page.evaluate((m) => localStorage.setItem('music-visualizer-mode', m), mode);
                await test.goto('/');
                await test.goto('/visualizer/');
                await test.page.waitForSelector('.toolbar .play-btn');
                await test.page.evaluate((m) => { document.querySelector('visualizer-page').state.mode = m; }, mode);
                await test.wait(200);
                const off = await test.page.evaluate(() => {
                    const bar = document.querySelector('.toolbar').getBoundingClientRect();
                    const play = document.querySelector('.toolbar .play-btn').getBoundingClientRect();
                    return (play.left + play.right) / 2 - (bar.left + bar.right) / 2;
                });
                await test.assert(Math.abs(off) <= 1, `${viewport.width}px ${mode}: play is ${off}px off the middle`);
            }
        }

        const sought = await test.page.evaluate(async () => {
            const { player, playerStore } = await import('/stores/player-store.js');
            await player.play({ ...playerStore.state.queue[0] });
            for (let i = 0; i < 50 && !(playerStore.state.duration > 10); i++) await new Promise((r) => setTimeout(r, 100));
            await new Promise((r) => setTimeout(r, 600));
            const bar = document.querySelector('.toolbar .seek-slider');
            const target = Math.floor(playerStore.state.duration / 2);
            bar.value = target;
            bar.dispatchEvent(new Event('input', { bubbles: true }));
            const during = playerStore.state.currentTime;
            await new Promise((r) => setTimeout(r, 600));
            const held = Number(bar.value);
            bar.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise((r) => setTimeout(r, 900));
            const result = { target, during, held, after: playerStore.state.currentTime, shown: Number(bar.value) };
            player.pause();
            return result;
        });
        await test.assert(sought.during < 5, 'dragging alone does not seek');
        await test.assertEqual(sought.held, sought.target, 'the bar stays under the finger');
        await test.assert(sought.after >= sought.target && sought.after < sought.target + 4, JSON.stringify(sought));
        await test.assert(Math.abs(sought.shown - sought.after) < 2, JSON.stringify(sought));
    });

    await test.test('without WebGL only the presets are unavailable, not the module channels', async () => {
        await test.page.setViewport({ width: 1280, height: 800 });
        const probe = await test.page.evaluateOnNewDocument(() => {
            const real = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
                return type.includes('webgl') ? null : real.call(this, type, ...rest);
            };
        });
        await test.goto('/visualizer/');
        await test.page.evaluate(() => localStorage.setItem('music-visualizer-mode', 'channels'));
        await test.page.reload({ waitUntil: 'networkidle2' });
        await test.page.waitForFunction(() => document.querySelector('visualizer-page')?.state.error, { timeout: 8000 });
        const overlay = () => test.page.evaluate(() => !!document.querySelector('.error-overlay')?.getClientRects().length);
        const channels = await overlay();
        await test.page.evaluate(() => { document.querySelector('visualizer-page').state.mode = 'butterchurn'; });
        await test.wait(200);
        const presets = await overlay();
        await test.page.evaluate(() => localStorage.removeItem('music-visualizer-mode'));
        await test.page.removeScriptToEvaluateOnNewDocument(probe.identifier);
        await test.assertEqual([channels, presets].join(), 'false,true');
    });

    await test.test('an address without its closing slash is the same page', async () => {
        await test.page.setViewport({ width: 1280, height: 800 });
        await test.goto('/visualizer');
        await test.page.waitForSelector('.toolbar .play-btn');
        const bars = await test.page.evaluate(() => [...document.querySelectorAll('.play-btn')]
            .filter((b) => b.getClientRects().length > 0).length);
        await test.assertEqual(bars, 1, 'one player on screen');
    });

    await test.test('search cards: the buttons can be reached by keyboard', async () => {
        await test.page.setViewport({ width: 1280, height: 800 });
        await test.goto('/search/');
        await test.page.mouse.move(1, 1);
        const artist = await test.page.evaluate(async () =>
            (await (await import('/api/music-api.js')).songs.list({ limit: 50 })).items.find((s) => s.artist).artist);
        await test.page.type('.search-box input', artist);
        await test.page.waitForSelector('.artist-card .action-btn', { timeout: 5000 });
        const seen = await test.page.evaluate(async () => {
            const button = document.querySelector('.artist-card .action-btn');
            const hidden = getComputedStyle(button.parentElement).opacity;
            button.focus();
            await new Promise((r) => setTimeout(r, 400));
            return [hidden, document.activeElement === button, getComputedStyle(button.parentElement).opacity];
        });
        await test.assertEqual(seen.join(), '0,true,1', 'hidden at rest, focusable, shown with the focus');
    });

    await test.test('phone: rows in selection mode cannot be selected as text', async () => {
        await test.page.setViewport(PHONE);
        await test.goto('/');
        await test.page.waitForSelector('.queue-item');
        const selecting = await test.page.evaluate(async () => {
            const page = document.querySelector('now-playing-page');
            page.state.selectionMode = true;
            await page.nextRender();
            const row = document.querySelector('.queue-item.selectable .queue-title');
            const value = getComputedStyle(row).userSelect;
            page.state.selectionMode = false;
            return [matchMedia('(hover: none)').matches, value].join();
        });
        await test.assertEqual(selecting, 'true,none');
    });

    await test.test('phone: with nothing to play, a message is above the tabs', async () => {
        await test.apiCall('queue_clear');
        await test.goto('/browse/');
        await test.page.reload({ waitUntil: 'networkidle2' });
        await test.wait(400);
        const gap = await test.page.evaluate(async () => {
            (await import('/stores/notify.js')).notify('Hello');
            await new Promise((r) => setTimeout(r, 500));
            const message = document.querySelector('.toast-message').getBoundingClientRect();
            const bars = [...document.querySelectorAll('.tabbar, .player-bar')].filter((e) => e.getClientRects().length);
            return Math.min(...bars.map((e) => e.getBoundingClientRect().top)) - message.bottom;
        });
        await test.assert(gap >= 0, `it covers the bar by ${-gap}px`);
    });

    await test.test('tablet, signed out: the sign-in link says what it is', async () => {
        await test.page.setViewport({ width: 900, height: 800 });
        // The cookie itself: an answer still on its way could renew it after auth_logout
        await test.page.deleteCookie(...await test.page.cookies());
        await test.page.reload({ waitUntil: 'load' });
        const link = await test.page.waitForSelector('.login-link', { timeout: 8000 });
        const got = await link.evaluate((a) => [a.title, a.getAttribute('aria-label'), a.querySelector('.user-name').getClientRects().length].join());
        await test.assertEqual(got, 'Log in,Log in,0', 'an icon alone, with a name');
    });

    await test.teardown();
})();
