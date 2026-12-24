/**
 * Album copies: the page's half of "one copy of an album", with the cases the backend's test uses too.
 * Lane 1 (backend-free): it only needs an origin serving frontend/.
 */

const fs = require('fs');
const path = require('path');
const TestHelper = require('./test-helper');
const test = new TestHelper();
const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, 'harness', 'album-copies.json'), 'utf8'));

const songsOf = ({ artist, album, folders }) => Object.entries(folders).flatMap(([folder, titles]) =>
    titles.map((title, i) => ({ artist, album, title, file: `${folder}/${i} - ${title}.opus` })));
const folderOf = (file) => file.slice(0, file.lastIndexOf('/'));

(async () => {
    await test.setup();
    await test.page.goto(process.env.TEST_URL || 'http://127.0.0.1:9900', { waitUntil: 'domcontentloaded' });
    /** The files that stay; `offline` names the folders whose songs are downloaded */
    const kept = (songs, offline = null) => test.page.evaluate(async (songs, offline) => {
        const { oneCopy } = await import('/offline/album-copies.js');
        const file = (s) => s.file || s.filepath;
        return oneCopy(songs, offline ? (s) => offline.some(f => file(s).startsWith(f + '/')) : () => true).map(file);
    }, songs, offline);

    console.log('Album Copies Tests');
    console.log('-'.repeat(50));

    for (const c of cases) {
        await test.test(c.name, async () => {
            const files = await kept(songsOf(c));
            await test.assertEqual([...new Set(files.map(folderOf))].sort().join('\n'), [...c.keep].sort().join('\n'));
            await test.assertEqual(files.length, c.keep.reduce((n, f) => n + c.folders[f].length, 0));
        });
    }

    await test.test('albums are judged one by one, and the order stays', async () => {
        const all = [...cases.flatMap(songsOf), { title: 'Intro', file: '/a/x' }, { title: 'Intro', file: '/b/x' }];
        const mixed = all.filter((_, i) => i % 2).concat(all.filter((_, i) => !(i % 2)));
        const files = await kept(mixed);
        const expected = mixed.map(s => s.file).filter(f => /^\/[ab]\//.test(f) || cases.some(c => c.keep.includes(folderOf(f))
            && songsOf(c).some(s => s.file === f)));
        await test.assertEqual(files.join('\n'), expected.join('\n'));
    });

    await test.test('offline, the copy that is downloaded counts as the fullest', async () => {
        const c = cases[0];
        const second = Object.keys(c.folders)[1];
        const stored = songsOf(c).map(({ file, ...s }) => ({ ...s, filepath: file }));  // as IndexedDB has them
        await test.assertEqual([...new Set((await kept(stored, [second])).map(folderOf))].join(), second);
    });

    await test.test('a caller has to say what can play', async () => {
        const error = await test.page.evaluate(async (songs) => {
            const { oneCopy } = await import('/offline/album-copies.js');
            try { oneCopy(songs); return 'none'; } catch (e) { return e.name; }
        }, songsOf(cases[0]));
        await test.assertEqual(error, 'TypeError');
    });

    await test.teardown();
})();
