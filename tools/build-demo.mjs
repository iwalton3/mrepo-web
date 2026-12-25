#!/usr/bin/env node
/**
 * Builds the demo: the app as static files, with a service worker that answers for the server.
 *
 *   node tools/build-demo.mjs --library <folder> [--out demo-dist] [--base /mrepo-web/]
 *
 * --library  dist/library of the procedural-gm project: index.json, engine.js and the songs
 * --base     the path it will be served under; GitHub Pages uses /<repository>/
 *
 * The app itself is not changed. Four of its files are adapted on the way: config.js, index.html (waits for the
 * service worker before it starts), sw.js (demo/worker.js goes first) and cache-manifest.json (paths under --base).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback; };
const LIBRARY = arg('library'), OUT = path.resolve(arg('out', path.join(ROOT, 'demo-dist'))), BASE = arg('base', '/mrepo-web/');
if (!LIBRARY || !fs.existsSync(path.join(LIBRARY, 'index.json'))) throw Error('--library must be a folder with index.json, engine.js and songs');
if (!/^\/([\w.-]+\/)*$/.test(BASE)) throw Error('--base must start and end with a slash');
if (fs.existsSync(OUT) && !fs.existsSync(path.join(OUT, 'demo/worker.js')) && fs.readdirSync(OUT).length) throw Error(`${OUT} exists and is not an earlier demo build`);

const file = (...p) => path.join(OUT, ...p);
/** Replaces one piece of a file, and stops when the app has changed so that it is not there exactly once. */
const adapt = (name, from, to) => {
    const text = fs.readFileSync(file(name), 'utf8'), n = text.split(from).length - 1;
    if (n !== 1) throw Error(`${name}: expected once, found ${n} times: ${from}`);
    fs.writeFileSync(file(name), text.replace(from, () => to));
};

// The app
fs.rmSync(OUT, { recursive: true, force: true });
execFileSync('node', [path.join(ROOT, 'tools/optimize.js'), '-i', path.join(ROOT, 'frontend'), '-o', OUT, '-m', '-x', 'vendor,sw.js'], { stdio: ['ignore', 'ignore', 'inherit'] });
for (const f of fs.readdirSync(OUT, { recursive: true })) if (/\.(d\.ts|md|map|py)$/.test(f)) fs.rmSync(file(f));

// The library: one row per song, with the columns of the songs table
const { albums } = JSON.parse(fs.readFileSync(path.join(LIBRARY, 'index.json'), 'utf8'));
const uuidOf = (id) => createHash('sha1').update('mrepo-demo/' + id).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-5$3-a$4-$5');
const safe = (s) => s.replace(/[/\\?%*:|"<>]/g, '-');
const songs = albums.flatMap((a) => a.tracks.map((t) => ({
    uuid: uuidOf(t.id), demo_path: `${t.id}.json`,
    file: `/demo/${safe(a.title)}/${String(t.track).padStart(2, '0')} - ${safe(t.title)}.wav`,
    title: t.title, artist: t.artist, album: a.title, album_artist: a.artist, genre: t.genre, category: 'demo',
    track_number: t.track, disc_number: 1, year: a.year || 2026, duration_seconds: t.secs, type: 'wav', seekable: 1, credit: t.credit
})));
fs.mkdirSync(file('demo/library'), { recursive: true });
for (const f of ['worker.js', 'backend.js']) fs.copyFileSync(path.join(ROOT, 'demo', f), file('demo', f));
fs.copyFileSync(path.join(LIBRARY, 'engine.js'), file('demo/library/engine.js'));
for (const a of albums) fs.cpSync(path.join(LIBRARY, a.id), file('demo/library', a.id), { recursive: true });
fs.writeFileSync(file('demo/library/songs.json'), JSON.stringify(songs));

// What it is told about its server
fs.writeFileSync(file('config.js'), `window.MREPO_CONFIG = ${JSON.stringify({ basePath: BASE.slice(0, -1), apiBase: BASE + 'api/', streamBase: BASE + 'stream/', transcodeEnabled: false, transcodeFormats: [], setupRequired: false, demo: true })};\n`);
adapt('index.html', "import './music-app.js';", `
        // The service worker is the server here, so nothing can start without it
        const sw = navigator.serviceWorker;
        if (!sw) {
            document.querySelector('.app-loading p').textContent = 'This demo needs a service worker, which this browser does not offer here. A private window is a common reason.';
            await new Promise(() => {});
        }
        await sw.ready;
        if (!sw.controller) await new Promise((go) => sw.addEventListener('controllerchange', go, { once: true }));
        await import('./music-app.js');
        // The worker computes the song that plays before any other, see mayRun() in demo/worker.js
        const { playerStore } = await import('./stores/player-store.js');
        let shown = null;
        playerStore.subscribe((s) => {
            const uuid = s.currentSong?.uuid ?? null;
            if (uuid !== shown) sw.controller?.postMessage({ type: 'DEMO_PLAYING', uuid: shown = uuid });
        });`);
adapt('index.html', '</body>', fs.readFileSync(path.join(ROOT, 'demo/note.html'), 'utf8') + '</body>');

// Who made the music. The licences of the borrowed pieces ask for this page
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const licence = (l) => { const m = /^CC BY(-SA)? ([\d.]+)$/.exec(l); return m ? `<a href="https://creativecommons.org/licenses/by${(m[1] || '').toLowerCase()}/${m[2]}/">${esc(l)}</a>` : esc(l); };
const credit = (c) => !c ? '' : ['composer', 'words', 'by'].filter((k) => c[k]).map((k) => ({ composer: 'Music: ', words: 'Words: ', by: '' })[k] + esc(c[k])).concat(/^https?:/.test(c.source || '') ? `<a href="${esc(c.source)}">source</a>` : esc(c.source || ''), licence(c.licence || '')).filter(Boolean).join('. ') + '.';
fs.writeFileSync(file('credits.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>About the music in the mrepo demo</title>
<style>body { max-width: 46rem; margin: 0 auto; padding: 2rem 1.2rem 4rem; font: 1rem/1.6 system-ui, sans-serif; color-scheme: light dark; } h2 { margin: 2.2rem 0 .2rem; } h2 + p { margin-top: 0; } li { margin: .35rem 0; } small { opacity: .75; display: block; }</style></head><body>
<h1>About the music</h1>
<p>None of this is recorded. Every instrument and every voice is computed from formulas while it plays, with no samples of any kind. Music by “Claude” was written for this demo by Claude, an AI model made by Anthropic. The rest is old music in the public domain; where someone typeset the score that the notes come from, they are named here with the licence they chose. The notes were given new timing, loudness and instruments for this demo, and those versions carry the same licence.</p>
${albums.map((a) => `<h2>${esc(a.title)}</h2>\n<p>${esc(a.artist)}. ${esc(a.about)}</p>\n<ol>\n${a.tracks.map((t) => `<li>${esc(t.title)}${t.artist !== a.artist ? ', ' + esc(t.artist) : ''}<small>${[t.about ? esc(t.about) : '', credit(t.credit)].filter(Boolean).join(' ')}</small></li>`).join('\n')}\n</ol>`).join('\n')}
</body></html>
`);

fs.writeFileSync(file('sw.js'), "importScripts('demo/worker.js');\n" + fs.readFileSync(file('sw.js'), 'utf8'));
adapt('sw.js', "cache.match('/index.html')", `cache.match('${BASE}index.html')`);

execFileSync('node', ['spider-deps.js'], { cwd: OUT, stdio: ['ignore', 'ignore', 'inherit'] });
fs.rmSync(file('spider-deps.js'));
const manifest = JSON.parse(fs.readFileSync(file('cache-manifest.json'), 'utf8'));
manifest.files = [...manifest.files.map((f) => BASE + f.replace(/^\//, '')), ...['worker.js', 'backend.js', 'library/engine.js', 'library/songs.json'].map((f) => `${BASE}demo/${f}`)];
manifest.fileCount = manifest.files.length;
manifest.version = createHash('sha1').update(manifest.version).update(fs.readFileSync(file('demo/library/songs.json'))).update(fs.readFileSync(file('demo/library/engine.js'))).update(fs.readFileSync(file('demo/backend.js'))).digest('hex').slice(0, 8);
fs.writeFileSync(file('cache-manifest.json'), JSON.stringify(manifest, null, 2));
fs.writeFileSync(file('.nojekyll'), '');

const size = fs.readdirSync(OUT, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).reduce((s, d) => s + fs.statSync(path.join(d.parentPath, d.name)).size, 0);
console.log(`${OUT}: ${albums.length} albums, ${songs.length} songs, ${(size / 1e6).toFixed(1)} MB, to be served at ${BASE}`);
