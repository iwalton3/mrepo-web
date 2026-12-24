/**
 * search-typing.e2e.js - what the search page does while someone types, goes away and comes back,
 * with answers whose time and content the test decides.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true };
const NARROW_PHONE = { width: 320, height: 568, isMobile: true, hasTouch: true };
const TABLET = { width: 820, height: 1100 };
const DESKTOP = { width: 1280, height: 800 };
const LONG = 'A very long name that goes on and on, as the titles of live recordings and soundtracks do (Deluxe Edition)';

(async () => {
    await test.setup();
    await test.login();
    await test.page.setViewport(DESKTOP);

    /** Instant answers name their query and arrive `delay(query)` ms later; `window.asked` lists them */
    const open = async (delay = '() => 0', name = '(q) => q') => {
        await test.goto('/history/');
        await test.page.evaluate((delay, name) => {
            window.realFetch ??= window.fetch;
            window.asked = [];
            const wait = eval(delay), nameOf = eval(name);
            window.fetch = async (url, options) => {
                const { method, kwargs } = JSON.parse(options?.body || '{}');
                if (method !== 'songs_quick_search') return window.realFetch(url, options);
                window.asked.push(kwargs.query);
                await new Promise((r) => setTimeout(r, wait(kwargs.query)));
                const n = nameOf(kwargs.query);
                const result = {
                    artists: [{ name: n, song_count: 12 }], albums: [{ name: n, artist: n, song_count: 12, copies: 5 }],
                    songs: [{ uuid: 'none', title: n, artist: n, album: n, copies: 1 }],
                    folders: [{ name: n, path: `/music/${n}`, song_count: 12 }],
                    artistsHasMore: true, albumsHasMore: true, songsHasMore: true, foldersHasMore: true,
                };
                return new Response(JSON.stringify({ success: true, result }), { headers: { 'content-type': 'application/json' } });
            };
        }, delay, name);
        await test.goto('/search/');
        await test.page.waitForSelector('.search-input');
        await test.page.focus('.search-input');
    };
    const type = (text) => test.page.keyboard.type(text, { delay: 30 });
    const seen = () => test.page.evaluate(() => ({
        text: document.querySelector('.search-input')?.value,
        shows: document.querySelector('.advanced-results') ? 'songs'
            : document.querySelector('.results-sections') ? 'instant'
            : document.querySelector('.no-results') ? 'none' : 'nothing',
        artist: document.querySelector('.artist-card .artist-name')?.textContent,
        busy: !!document.querySelector('.search-spinner'),
        route: location.hash,
    }));
    const settled = async (artist) => {
        await test.page.waitForFunction((a) => document.querySelector('.artist-card .artist-name')?.textContent === a,
            { timeout: 4000 }, artist).catch(() => {});
        await test.wait(500);
        return seen();
    };

    console.log('Search Typing Tests');
    console.log('-'.repeat(50));

    await test.test('a pause after a space keeps the space and the instant results', async () => {
        await open();
        await type('mac ');
        await test.wait(900);
        const paused = await seen();
        await test.assertEqual(`${paused.text}|${paused.shows}`, 'mac |instant');
        await type('de');
        const s = await settled('mac de');
        await test.assertEqual(`${s.text}|${s.shows}|${s.artist}`, 'mac de|instant|mac de');
    });

    await test.test('an answer that comes while typing goes on does not take the text back', async () => {
        await open('() => 400');
        await type('mac');
        await test.wait(600);  // "mac" is on its way
        for (const c of ' demarco') { await type(c); await test.wait(80); }
        const s = await settled('mac demarco');
        await test.assertEqual(`${s.text}|${s.shows}|${s.artist}|${s.busy}`, 'mac demarco|instant|mac demarco|false');
    });

    await test.test('typing after a full search shows instant results again', async () => {
        await open();
        await type('tennis');
        await test.page.click('.all-songs');
        await test.page.waitForSelector('.advanced-results');
        await test.page.focus('.search-input');
        await type('b');
        const s = await settled('tennisb');
        await test.assertEqual(`${s.text}|${s.shows}|${s.artist}`, 'tennisb|instant|tennisb');
    });

    await test.test('Back from an artist shows the instant results again, Back to a full search the songs', async () => {
        await open();
        await type('tennis');
        await settled('tennis');
        await test.page.click('.artist-card');
        await test.page.waitForSelector('browse-page');
        await test.page.goBack();
        const s = await settled('tennis');
        await test.assertEqual(`${s.text}|${s.shows}`, 'tennis|instant');

        await test.page.click('.all-songs');
        await test.page.waitForSelector('.advanced-results');
        await test.goto('/history/');
        await test.page.goBack();
        await test.wait(800);
        const full = await seen();
        await test.assertEqual(`${full.text}|${full.shows}`, 'tennis|songs');
    });

    await test.test('leaving the page while a search is waiting or on its way does not come back to it', async () => {
        for (const pause of [50, 500]) {
            await open('() => 500');
            await type('tennis');
            await test.wait(pause);
            await test.goto('/history/');
            await test.wait(1300);
            await test.assertEqual((await seen()).route, '#/history/', `left ${pause} ms after the last letter`);
        }
    });

    await test.test('Find Similar during a long search shows the similar songs only', async () => {
        await open();
        await test.page.evaluate(() => {
            const before = window.fetch;
            const song = (n) => ({ uuid: n, title: n, artist: n, album: n });
            window.fetch = async (url, options) => {
                const { method, kwargs } = JSON.parse(options?.body || '{}');
                const answer = (result) => new Response(JSON.stringify({ success: true, result }),
                    { headers: { 'content-type': 'application/json' } });
                if (method === 'songs_search') {
                    if (!kwargs.cursor) return answer({ items: [song('one')], hasMore: true, nextCursor: 'one', totalCount: 2 });
                    await new Promise((r) => setTimeout(r, 1000));
                    return answer({ items: [song('two')], hasMore: false, nextCursor: null, totalCount: 2 });
                }
                if (method === 'songs_get') return answer(song('source'));
                if (/similar/.test(method)) return answer({ items: ['s1', 's2', 's3'].map(song), songs: ['s1', 's2', 's3'].map(song) });
                return before(url, options);
            };
        });
        await type('x');
        await test.page.click('.all-songs');
        await test.page.waitForSelector('.advanced-results .song-title');
        await test.goto('/search/?similar=source');
        await test.wait(1500);
        const titles = await test.page.evaluate(() =>
            [...document.querySelectorAll('.advanced-results .song-title')].map((e) => e.textContent).join());
        await test.assertEqual(titles, 's1,s2,s3');
    });

    await test.test('the songs of another list are gone while the new ones are on their way', async () => {
        const list = () => test.page.evaluate(() => [...document.querySelectorAll('.advanced-results .song-title')].map((e) => e.textContent).join());
        await open();
        await test.page.evaluate(() => {
            const before = window.fetch;
            const song = (n) => ({ uuid: n, title: n, artist: n, album: n });
            window.wait = 0;
            window.fetch = async (url, options) => {
                const { method, kwargs } = JSON.parse(options?.body || '{}');
                const answer = async (result) => {
                    await new Promise((r) => setTimeout(r, window.wait));
                    return new Response(JSON.stringify({ success: true, result }), { headers: { 'content-type': 'application/json' } });
                };
                if (method === 'songs_search') return answer({ items: [song(`${kwargs.query}-1`)], hasMore: false, nextCursor: null, totalCount: 1 });
                if (method === 'songs_get') return answer(song('source'));
                if (/similar/.test(method)) return answer({ items: ['s1'].map(song), songs: ['s1'].map(song) });
                return before(url, options);
            };
        });
        await type('x');
        await test.page.click('.all-songs');
        await test.page.waitForSelector('.advanced-results .song-title');
        await test.page.evaluate(() => { location.hash = '/search/?similar=source'; });
        await test.wait(600);
        await test.assertEqual(await list(), 's1');
        await test.page.evaluate(() => {
            window.wait = 1000; window.none = 0;
            new MutationObserver(() => { if (document.querySelector('.no-results')) window.none++; }).observe(document.body, { childList: true, subtree: true });
        });
        await test.page.goBack();
        await test.wait(400);
        await test.assertEqual(await list(), '', 'Back from Find Similar');
        await test.wait(1200);
        await test.assertEqual(await list(), 'x-1');
        await test.page.focus('.search-input');
        await type('y');
        await test.wait(500);
        await test.page.click('.all-songs');
        await test.wait(400);
        await test.assertEqual(await list(), '', 'All songs for another text');
        await test.wait(1200);
        await test.assertEqual(await list(), 'xy-1');
        await test.assertEqual(await test.page.evaluate(() => window.none), 0, 'no "No Results" in between');
    });

    await test.test('Enter searches at once and keeps the instant results; on a phone the keyboard goes', async () => {
        for (const [viewport, focused] of [[DESKTOP, true], [PHONE, false]]) {
            await test.page.setViewport(viewport);
            await open();
            await test.page.keyboard.type('tennis');
            await test.page.keyboard.press('Enter');
            const asked = await test.page.evaluate(() => window.asked.join());
            const s = await settled('tennis');
            const focus = await test.page.evaluate(() => document.activeElement.classList.contains('search-input'));
            await test.assertEqual(`${asked}|${s.shows}|${focus}`, `tennis|instant|${focused}`);
        }
        await test.page.setViewport(DESKTOP);
    });

    await test.test('query syntax goes to the song list by itself, a title with a colon does not', async () => {
        for (const [text, shows] of [['a:tennis', 'songs'], ['tennis year:gte:1950', 'songs'], ['tennis -l:nothing', 'songs'],
            ['coins -tribute', 'songs'], ['coins OR eclipses', 'songs'], ['coins AND ferry', 'songs'], ['NOT coins', 'songs'], ['"dark side"', 'songs'], ['ai: happy', 'songs'],
            ['Re:Zero', 'instant'], ['ratio 4:3', 'instant'], ['data: one', 'instant'], ['now or never', 'instant'], ['Love and War', 'instant'],
            ['Ferry - Coins', 'instant'], ['lo-fi', 'instant'], ['12" mix', 'instant'], ['7" and 12"', 'instant'], ['AND ONE', 'instant'], ['coins OR', 'instant'], ['"', 'instant']]) {
            await open();
            await type(text);
            await test.wait(1500);
            const s = await seen();
            await test.assertEqual(`${s.text}|${/view=instant/.test(s.route) ? 'instant' : 'songs'}`, `${text}|${shows}`);
        }
    });

    await test.test('copies are marked, one of a kind is not', async () => {
        await open();
        await type('ab');
        await settled('ab');
        const line = (sel) => test.page.evaluate((s) => document.querySelector(s).textContent.replace(/\s+/g, ' ').trim(), sel);
        await test.assertEqual(await line('.album-card .album-artist'), 'ab • 12 songs • 5 copies');
        await test.assertEqual(await line('.results-sections .song-item .song-meta'), 'ab • ab');
    });

    await test.test('emptying the box clears the results and the address', async () => {
        await open();
        await type('ab');
        await settled('ab');
        await test.page.keyboard.press('Backspace');
        await test.page.keyboard.press('Backspace');
        await test.wait(700);
        const s = await seen();
        await test.assertEqual(`${s.text}|${s.shows}|${s.route}`, '|nothing|#/search/');
    });

    await test.test('long names do not make the page wider than the screen', async () => {
        for (const [name, viewport] of [['narrow phone', NARROW_PHONE], ['phone', PHONE], ['tablet', TABLET], ['desktop', DESKTOP]]) {
            await test.page.setViewport(viewport);
            await open('() => 0', `() => ${JSON.stringify(LONG)}`);
            await type('ab');
            await test.page.waitForSelector('.artist-card');
            const outside = () => test.page.evaluate(() => {
                const page = document.querySelector('quick-search-page');
                const edge = document.querySelector('.router-wrapper').getBoundingClientRect().right;
                return [...page.querySelectorAll('*')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > edge + 1)
                    .map((e) => `${e.className || e.tagName} ends at ${Math.round(e.getBoundingClientRect().right)}`).slice(0, 5).join(', ');
            });
            if (process.env.SHOTS) await test.page.screenshot({ path: `${process.env.SHOTS}/instant-${name.replace(' ', '-')}.png` });
            await test.assertEqual(await outside(), '', `${name}, instant results`);
            await test.page.click('.help-toggle');
            await test.page.waitForSelector('.help-panel');
            if (process.env.SHOTS) await test.page.screenshot({ path: `${process.env.SHOTS}/help-${name.replace(' ', '-')}.png` });
            await test.assertEqual(await outside(), '', `${name}, syntax help`);
        }
        await test.page.setViewport(DESKTOP);
    });

    await test.teardown();
})();
