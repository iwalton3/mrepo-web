/**
 * browse-lists.e2e.js - long lists are fetched where the view is, filtered by the server, and found
 * again as they were left. The fixture library is small, so the page is given a made-up list of
 * artists; everything else is the real backend.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const COUNT = 5000;

const stubArtists = () => test.page.evaluateOnNewDocument((count) => {
    const real = window.fetch;
    const all = Array.from({ length: count }, (_, i) => ({ name: `Artist ${String(i).padStart(4, '0')}`, song_count: 1 }));
    window.artistRequests = [];
    window.fetch = async (url, options) => {
        const body = String(options?.body || '');
        if (!body.includes('"browse_artists"')) return real(url, options);
        const { cursor, limit, filter, min_songs } = JSON.parse(body).kwargs;
        window.artistRequests.push({ cursor, filter, min_songs });
        const matches = filter ? all.filter((a) => a.name.toLowerCase().includes(filter.toLowerCase())) : all;
        const offset = Number(cursor || 0);
        const special = !filter && !offset ? [{ name: '[All Artists]', song_count: count }] : [];
        const more = offset + limit < matches.length;
        return new Response(JSON.stringify({ success: true, result: {
            items: [...special, ...matches.slice(offset, offset + limit)],
            nextCursor: more ? String(offset + limit) : null, hasMore: more,
            totalCount: matches.length + (filter ? 0 : 1)
        } }), { headers: { 'Content-Type': 'application/json' } });
    };
}, COUNT);

const requests = () => test.page.evaluate(() => window.artistRequests);
const scrollTo = (y) => test.page.evaluate((y) => { document.querySelector('.router-wrapper').scrollTop = y; }, y);
const scrollTop = () => test.page.evaluate(() => Math.round(document.querySelector('.router-wrapper').scrollTop));
const shown = () => test.page.evaluate(() => {
    const box = document.querySelector('.router-wrapper').getBoundingClientRect();
    return [...document.querySelectorAll('.item')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.top >= box.top && r.bottom <= box.bottom;
    }).map((e) => e.querySelector('.item-name').textContent.trim());
});
const waitForRow = (name) => test.page.waitForFunction(
    (n) => [...document.querySelectorAll('.item-name')].some((e) => e.textContent.trim() === n), { timeout: 8000 }, name);
const typeFilter = async (text) => {
    await test.page.click('.filter-input', { clickCount: 3 });
    if (text) await test.page.type('.filter-input', text);
    else await test.page.keyboard.press('Backspace');
};

(async () => {
    await test.setup();
    await test.page.setViewport({ width: 1280, height: 800 });
    await test.login();
    await stubArtists();
    await test.goto('/browse/?view=artists');
    await test.page.reload({ waitUntil: 'networkidle2' });
    await waitForRow('Artist 0000');

    await test.test('every artist is listed, and only what is looked at is fetched', async () => {
        const first = await requests();
        await test.assertEqual(first.length, 1, JSON.stringify(first));
        await test.assertEqual(first[0].min_songs ?? null, null, 'no minimum number of songs');

        await scrollTo(3000 * 52);
        await test.wait(800);
        const rows = await shown();
        await test.assert(rows.length > 5 && rows.every((r) => /^Artist (29|30)\d\d$/.test(r)), rows.join());
        // [All Artists] takes the first row, so row N is artist N - 1
        const n = rows.map((r) => Number(r.slice(7)));
        await test.assert(n.every((v, i) => i === 0 || v === n[i - 1] + 1), `rows out of order: ${n}`);
        await test.assert((await requests()).length <= 4, `${(await requests()).length} requests for two places in the list`);
    });

    await test.test('the last row is the last artist', async () => {
        await scrollTo(1e7);
        await waitForRow(`Artist ${COUNT - 1}`);
        const rows = await shown();
        await test.assertEqual(rows[rows.length - 1], `Artist ${COUNT - 1}`);
    });

    await test.test('the filter finds rows that were never fetched', async () => {
        await scrollTo(0);
        await typeFilter('artist 432');
        await waitForRow('Artist 4321');
        const rows = await test.page.evaluate(() => [...document.querySelectorAll('.item-name')].map((e) => e.textContent.trim()));
        await test.assertEqual(rows.length, 10, rows.join());
        await typeFilter('');
        await waitForRow('[All Artists]');
    });

    await test.test('Back returns to the same place and filter; Browse starts afresh', async () => {
        await typeFilter('1');
        await test.page.waitForFunction(() => document.querySelector('browse-page').state.filteredByServer, { timeout: 5000 });
        await scrollTo(20000);
        await test.wait(700);
        const [before, top] = [await shown(), await scrollTop()];
        await test.page.evaluate(() => { [...document.querySelectorAll('.item')].find((e) => e.getBoundingClientRect().top > 300).click(); });
        await test.page.waitForFunction(() => location.hash.includes('artist='), { timeout: 5000 });
        await test.wait(600);
        await test.assertEqual(await scrollTop(), 0, 'a page opened anew starts at its top');

        await test.page.goBack();
        await test.wait(1500);
        await test.assertEqual(await scrollTop(), top);
        await test.assertEqual((await shown()).join(), before.join());
        await test.assertEqual(await test.page.$eval('.filter-input', (e) => e.value), '1');

        await test.page.evaluate(() => [...document.querySelectorAll('.nav-item')].find((e) => /Browse/.test(e.textContent)).click());
        await test.wait(900);
        await test.assertEqual(await scrollTop(), 0);
        await test.assertEqual(await test.page.$eval('.filter-input', (e) => e.value), '');
    });

    await test.test('leaving a page while it still holds its place does not undo the next one', async () => {
        const top = await test.page.evaluate(async () => {
            const { rememberScroll } = await import('/scroll-memory.js');
            const wait = (ms) => new Promise((r) => setTimeout(r, ms));
            const box = document.createElement('div');
            box.style.cssText = 'position:fixed;top:0;width:200px;height:200px;overflow:auto';
            box.innerHTML = '<div style="height:5000px"></div>';
            document.body.append(box);
            const arrive = (entry) => {
                history.replaceState({ ...history.state, entry }, '');
                window.dispatchEvent(new HashChangeEvent('hashchange'));
            };
            const stop = rememberScroll(box);
            arrive('one');
            await wait(700);
            box.scrollTop = 900;
            await wait(100);
            arrive('two');
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true }));
            arrive('one');
            await wait(700);
            const top = box.scrollTop;
            stop();
            box.remove();
            return top;
        });
        await test.assertEqual(top, 900);
    });

    await test.teardown();
})();
