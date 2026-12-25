#!/usr/bin/env node
/**
 * The static demo, built and used the way a visitor of GitHub Pages would.
 *
 *   node tests/demo/site.js <library folder> [folder for screenshots]
 *
 * <library folder> is dist/library of the procedural-gm project. Not part of run-e2e.js: it needs that library, and no backend.
 */
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..'), BASE = '/mrepo-web/', [library, shots] = process.argv.slice(2);
if (!library) { console.error('usage: node tests/demo/site.js <library folder> [folder for screenshots]'); process.exit(2); }
const TYPES = { html: 'text/html', js: 'text/javascript', json: 'application/json', css: 'text/css', wasm: 'application/wasm', woff: 'font/woff' };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

/** Static files under BASE and nothing else, as on GitHub Pages. */
function serve(dir) {
    const posts = [], missing = [];
    const server = http.createServer((req, res) => {
        const url = decodeURIComponent(req.url.split('?')[0]);
        if (req.method !== 'GET') { posts.push(url); return res.writeHead(405).end(); }
        const file = path.join(dir, url.startsWith(BASE) ? url.slice(BASE.length) || 'index.html' : 'no-such-file');
        if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { if (!/favicon/.test(url)) missing.push(url); return res.writeHead(404).end(); }
        res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] || 'application/octet-stream', 'cache-control': 'max-age=600' });
        fs.createReadStream(file).pipe(res);
    });
    return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, posts, missing, url: `http://127.0.0.1:${server.address().port}${BASE}` })));
}

(async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'mrepo-demo-'));
    let site, test;
    try {
        console.log(execFileSync('node', [path.join(ROOT, 'tools/build-demo.mjs'), '--library', library, '--out', out, '--base', BASE], { encoding: 'utf8' }).trim());
        site = await serve(out);
        process.env.TEST_URL = site.url;  // the helper reads it when it is loaded, and opens it in setup()
        test = new (require('../test-helper'))();
        await test.setup();
        const { page } = test;
        // Every audio element that plays, so that a test can see what is heard
        await page.evaluateOnNewDocument(() => {
            const all = window.__audios = new Set(), play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () { all.add(this); return play.call(this); };
        });
        const heard = () => page.evaluate(() => [...window.__audios].filter((a) => !a.paused && !a.muted && a.volume > 0.06).map((a) => ({ at: a.currentTime, length: a.duration, song: a.currentSrc.split('/').pop() })));
        const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; let v; while (!(v = await fn())) { if (Date.now() > end) throw new Error('waited in vain: ' + what); await nap(100); } return v; };
        const advancing = (what) => until(what, async () => { const [a] = await heard(); if (!a || !(a.at > 0.3)) return null; await nap(400); const [b] = await heard(); return b && b.song === a.song && b.at > a.at ? b : null; });
        const open = async () => { await page.goto(site.url, { waitUntil: 'load' }); await page.waitForFunction(() => customElements.get('music-app') && document.querySelector('.player-bar, music-shell'), { timeout: 20000 }); await nap(800); };
        const go = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await nap(800); };
        const text = () => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
        const click = (label) => page.evaluate((want) => {
            const el = [...document.querySelectorAll('button, a, .item')].filter((e) => e.offsetParent && e.textContent.replace(/\s+/g, ' ').trim().includes(want)).sort((a, b) => a.textContent.length - b.textContent.length)[0];
            if (!el) throw new Error('nothing to press: ' + want);
            el.click();
        }, label).then(() => nap(800));
        const api = (method, kwargs = {}) => page.evaluate(async (body) => (await (await fetch(window.MREPO_CONFIG.apiBase, { method: 'POST', body: JSON.stringify(body) })).json()).result, { method, args: [], kwargs });
        const shot = (name) => shots ? page.screenshot({ path: path.join(shots, `${name}.png`) }) : null;

        await test.test('opens signed in, with a note about the demo that stays away once read', async () => {
            await open();
            await test.assert(await page.evaluate(() => !document.getElementById('demo-note').hidden), 'the note should show');
            await shot('first-visit');
            await page.click('#demo-note button');
            await open();
            await test.assert(await page.evaluate(() => document.getElementById('demo-note').hidden), 'the note should not come back');
            await test.assert(!/log ?in/i.test(await text()), 'no login page');
        });
        const { albums } = JSON.parse(fs.readFileSync(path.join(library, 'index.json'), 'utf8')), total = albums.reduce((n, a) => n + a.tracks.length, 0), first = albums.find((a) => a.id === 'small-hours-machine') || albums[0];
        await test.test('browses from the category to an album and plays it', async () => {
            await go('/browse/');
            await test.assert((await text()).includes(`${total} songs`), 'the category should list every song');
            await click('demo'); await click(first.genre); await click(first.artist); await click(first.title); await shot('album');
            await click('Play All');
            const song = await advancing('the first song');
            await test.assert(Math.abs(song.length - first.tracks[0].secs) < 0.2, `length ${song.length}, expected ${first.tracks[0].secs}`);
            await go('/'); await shot('playing');
        });
        await test.test('jumps within a song', async () => {
            const from = await heard();
            await page.evaluate(() => { const a = [...window.__audios].find((x) => !x.paused && x.volume > 0.06); a.currentTime = a.duration * 0.6; });
            const there = await advancing('the song after a jump');
            await test.assert(there.song === from[0].song && there.at > there.length * 0.6, `at ${there.at} of ${there.length}`);
        });
        await test.test('Next plays the next song, and the end of a song leads on by itself', async () => {
            const [{ song: before }] = await heard();
            await page.evaluate(() => [...document.querySelectorAll('.mi-next, .mi-skip-next')].find((e) => e.offsetParent).closest('button').click());
            await until('another song', async () => { const [a] = await heard(); return a && a.song !== before && a.at > 0.3; });
            const [{ song: second }] = await heard();
            await page.evaluate(() => { const a = [...window.__audios].find((x) => !x.paused && x.volume > 0.06); a.currentTime = a.duration - 4; });
            await until('the song after that', async () => { const [a] = await heard(); return a && a.song !== second && a.at > 0.3; }, 25000);
        });
        await test.test('search finds a song by a word of its title', async () => {
            const title = first.tracks[1].title;
            await go('/search/');
            await page.type('input:not([type=range]):not([type=checkbox])', title.split(' ')[0].toLowerCase());
            await until('the search result', async () => (await text()).includes(title));
        });
        await test.test('radio fills the queue and plays', async () => {
            await go('/radio/'); await shot('radio');
            await click('Random Radio');
            await advancing('the radio');
            await test.assert((await api('queue_list')).items.length > 5, 'the radio should queue several songs');
        });
        await test.test('changes outlive a stopped service worker and a reload', async () => {
            const made = await api('playlists_create', { name: 'Kept' });
            await api('playlists_add_song', { playlist_id: made.id ?? made.playlist_id, song_uuid: (await api('songs_list', { limit: 1 })).items[0].uuid });
            const queue = (await api('queue_list')).items.map((s) => s.uuid).join();
            // stopAllWorkers kills without the wait for a save that a browser grants, and the worker may be busy with the music
            const asked = Date.now();
            await until('the change in the store', () => page.evaluate(() => new Promise((done, fail) => {
                const open = indexedDB.open('mrepo-demo-backend');
                open.onerror = () => fail(open.error);
                open.onsuccess = () => {
                    const get = open.result.transaction('state').objectStore('state').get('all');
                    get.onsuccess = () => { open.result.close(); done(!!get.result?.playlists.some((p) => p.name === 'Kept' && p.songs.length)); };
                };
            })));
            console.log(`     stored after ${Date.now() - asked} ms`);
            const cdp = await page.target().createCDPSession();
            await cdp.send('ServiceWorker.enable'); await cdp.send('ServiceWorker.stopAllWorkers'); await nap(500);
            await open();
            await test.assert((await api('playlists_list')).items.some((p) => p.name === 'Kept' && p.song_count === 1), 'the playlist is gone');
            await test.assert((await api('queue_list')).items.map((s) => s.uuid).join() === queue, 'the queue changed');
            await go('/playlists/'); await test.assert((await text()).includes('Kept'), 'the playlist should show'); await shot('playlists');
        });
        await test.test('the song that plays is computed before the next one, which gets its opening first and the rest later', async () => {
            const r = await page.evaluate(async () => {
                const base = window.MREPO_CONFIG, { result } = await (await fetch(base.apiBase, { method: 'POST', body: JSON.stringify({ method: 'songs_list', kwargs: { limit: 200 } }) })).json();
                const [a, b] = result.items.filter((s) => s.duration_seconds > 150), stream = async (uuid) => { const r = (await fetch(`${base.streamBase}${uuid}.wav`, { headers: { Range: 'bytes=0-' } })).body.getReader(); return { got: 0, async some() { const { value, done } = await r.read(); if (!done) this.got += value.length / 176400; return !done; }, stop: () => r.cancel() }; };
                navigator.serviceWorker.controller.postMessage({ type: 'DEMO_PLAYING', uuid: a.uuid });
                const first = await stream(a.uuid), next = await stream(b.uuid), wait = (ms) => new Promise((r) => setTimeout(r, ms)); let reading = true;
                (async () => { while (reading && await next.some()); })();
                while (first.got < 60) await first.some();
                const during = next.got;
                await wait(2500);  // the first is not asked for any more
                const after = next.got;
                reading = false;
                next.stop(); first.stop();
                return { during, after };
            });
            await test.assert(r.during < 7, `${r.during.toFixed(1)} s of the next song while the first was wanted`);
            await test.assert(r.after > r.during + 5, `only ${r.after.toFixed(1)} s of it after that`);
        });

        await test.test('a whole song downloads, with exactly the promised bytes', async () => {
            const got = await page.evaluate(async (base) => {
                const { items } = await (await fetch(window.MREPO_CONFIG.apiBase, { method: 'POST', body: JSON.stringify({ method: 'songs_list', kwargs: { limit: 200 } }) })).json().then((r) => r.result);
                const song = items.sort((a, b) => a.duration_seconds - b.duration_seconds)[0], res = await fetch(`${window.MREPO_CONFIG.streamBase}${song.uuid}.wav`), t = performance.now(), size = (await res.blob()).size;
                return { size, promised: Number(res.headers.get('content-length')), secs: song.duration_seconds, took: (performance.now() - t) / 1000 };
            }, BASE);
            await test.assert(got.size === got.promised && got.size > got.secs * 170000, JSON.stringify(got));
        });
        await test.test('a link to a song that one visitor copies plays for another', async () => {
            const link = await page.evaluate(async () => {
                const { songs } = await import(new URL('api/music-api.js', document.baseURI).href);
                const { items } = await songs.list({ limit: 200 });  // a short one: the loop page gets the whole song before it plays
                return songs.permalink(items.sort((a, b) => a.duration_seconds - b.duration_seconds)[0].uuid);
            });
            await test.assert(link.startsWith(`${site.url}#/loopsong/`) && link.includes('?s='), link);
            const context = await page.browser().createIncognitoBrowserContext(), other = await context.newPage();
            try {
                await other.goto(link, { waitUntil: 'load' });
                await until('the play button', () => other.evaluate(() => !!document.querySelector('loopsong-page .play-btn')), 20000);
                await other.click('loopsong-page .play-btn');
                await until('the song of the link', () => other.evaluate(() => /0:0[1-9]/.test(document.querySelector('loopsong-page').innerText)), 30000);
            } finally { await context.close(); }
        });
        await test.test('a playlist can be shared, and no longer shared', async () => {
            const { id } = await api('playlists_create', { name: 'For you' });
            await api('playlists_add_song', { playlist_id: id, song_uuid: (await api('songs_list', { limit: 1 })).items[0].uuid });
            const { share_token } = await api('playlists_share', { playlist_id: id }), at = `/share/${share_token}/`;
            await go(at); await until('the shared playlist', async () => (await text()).includes('For you')); await shot('shared');
            await api('playlists_unshare', { playlist_id: id });
            await go('/'); await go(at); await until('that the link has ended', async () => (await text()).includes('invalid or has expired'));
        });
        await test.test('the icons of the installed app come from the site itself', async () => {
            const icons = await page.evaluate(async () => {
                const url = document.querySelector('link[rel=manifest]').href, { icons } = await (await fetch(url)).json();
                return Promise.all([...icons.map((i) => new URL(i.src, url).href), document.querySelector('link[rel=icon]')?.href || 'no page icon'].map(async (u) => {
                    const own = u.startsWith(new URL('./', location.href).href), res = own && await fetch(u);
                    return own && res.ok && /svg/.test(await res.text()) ? 'ok' : u;
                }));
            });
            await test.assertEqual(icons.join(), icons.map(() => 'ok').join());
        });
        await test.test('credits name every song', async () => {
            const html = fs.readFileSync(path.join(out, 'credits.html'), 'utf8');
            for (const a of albums) for (const t of a.tracks) await test.assert(html.includes(t.title.replace(/&/g, '&amp;')), 'not in the credits: ' + t.title);
        });
        await test.test('nothing was asked of a server that is not there', async () => {
            await test.assert(site.posts.length === 0, 'POST reached the server: ' + site.posts.join(' '));
            await test.assert(site.missing.length === 0, 'missing files: ' + [...new Set(site.missing)].join(' '));
            await test.assert(test.pageErrors.length === 0 && test.consoleErrors.length === 0, 'errors: ' + JSON.stringify([...test.pageErrors, ...test.consoleErrors]).slice(0, 600));
        });
    } finally {
        site?.server.close(); site?.server.closeAllConnections();
        fs.rmSync(out, { recursive: true, force: true });
        await test?.teardown();
    }
})();
