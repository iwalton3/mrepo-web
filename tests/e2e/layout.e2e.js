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
    const tap = async (sel) => { await down(await centerOf(sel)); await up(); await test.wait(350); };

    console.log('Layout Tests');
    console.log('-'.repeat(50));

    for (const [name, viewport, nav, other] of [
        ['phone', PHONE, '.tabbar', '.sidebar'],
        ['small phone', SMALL_PHONE, '.tabbar', '.sidebar'],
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

    await test.teardown();
})();
