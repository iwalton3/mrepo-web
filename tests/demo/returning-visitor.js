#!/usr/bin/env node
/**
 * Somebody who has used the demo comes back after an update: how many visits until they have the new build?
 *
 *   node tests/demo/returning-visitor.js <old demo-dist> <new demo-dist>
 *
 * Both built with --base /. The service worker and the browser's cache keep the old files, so this can go wrong without
 * any other test noticing. Expected: the new build by the second visit after the update at the latest.
 */
const fs = require('fs'), http = require('http'), path = require('path'), puppeteer = require('puppeteer');

const [before, after] = process.argv.slice(2).map((d) => path.resolve(d));
if (!after) { console.error('usage: node tests/demo/returning-visitor.js <old demo-dist> <new demo-dist>'); process.exit(2); }
const TYPES = { html: 'text/html', js: 'text/javascript', json: 'application/json', css: 'text/css', wasm: 'application/wasm' };
let dir = before;

(async () => {
    const server = http.createServer((req, res) => {
        const url = decodeURIComponent(req.url.split('?')[0]), file = path.join(dir, url === '/' ? 'index.html' : url);
        if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
        res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] || 'application/octet-stream', 'cache-control': 'max-age=600' });  // as GitHub Pages
        fs.createReadStream(file).pipe(res);
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--mute-audio'] });
    /** What a visit gets: how many songs there are, and a fingerprint of the page's files and of a song's first seconds. */
    const visit = async (page) => {
        await page.goto(url, { waitUntil: 'load' });
        await page.waitForFunction(() => customElements.get('music-app') && navigator.serviceWorker.controller, { timeout: 20000 });
        await new Promise((r) => setTimeout(r, 2500));
        return page.evaluate(async () => {
            const { result } = await (await fetch('/api/', { method: 'POST', body: JSON.stringify({ method: 'songs_list', kwargs: { limit: 1 } }) })).json();
            const parts = [`/stream/${result.items[0].uuid}.wav`, '/stores/player-store.js', '/sw.js'];
            const marks = await Promise.all(parts.map(async (p) => {
                const bytes = new Uint8Array(await (await fetch(p, p.startsWith('/stream') ? { headers: { Range: 'bytes=0-800000' } } : {})).arrayBuffer());
                return bytes.reduce((h, x) => (h * 31 + x) >>> 0, 0).toString(16);
            }));
            return `${result.totalCount ?? '?'} songs, song ${marks[0]}, player ${marks[1]}, worker ${marks[2]}`;
        });
    };
    let failed = true;
    try {
        const returning = await browser.newPage(), old = await visit(returning);
        console.log('old build        ', old);
        dir = after;
        const context = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser), fresh = await visit(await context.newPage());
        console.log('new build        ', fresh);
        if (old === fresh) console.log('the two builds look the same: nothing to tell apart');
        for (const n of [1, 2, 3]) {
            const got = await visit(returning);
            console.log(`back, visit ${n}    `, got === fresh ? 'the new build' : got === old ? 'the old build' : 'a mixture: ' + got);
            if (got === fresh && n <= 2) failed = false;
        }
        console.log(failed ? 'FAILED: still not the new build at the second visit' : 'ok');
    } catch (e) {
        console.log('FAILED', e.message);
    }
    await browser.close();
    server.closeAllConnections();
    server.close();
    process.exit(failed ? 1 : 0);
})();
