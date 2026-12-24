#!/usr/bin/env node
/**
 * Runs the same calls against the real server and against demo/backend.js, compares each answer, and records the
 * server's in demo-api-cases.json for tests/demo-backend.test.js.
 *
 *   node tests/harness/record-demo-api.js                  # compare and record
 *   node tests/harness/record-demo-api.js --check --seed 7 --steps 2000
 *                                                          # compare only, with another and longer random run
 *
 * The server gets a config, a database and a folder of its own under the temporary directory. MREPO_PYTHON names the
 * Python to run it with, if it is not venv/bin/python here.
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const env = require('./env');
const { Replay, explain, packer, timeOf } = require('./demo-api');

const PYTHON = process.env.MREPO_PYTHON || env.VENV_PYTHON;
const CASES = path.join(__dirname, 'demo-api-cases.json');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : fallback; };
const CHECK = process.argv.includes('--check'), SEED = arg('seed', 1), STEPS = arg('steps', 300);

function randomNumbers(seed) {
    let a = seed;
    const next = () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const below = (n) => Math.floor(next() * n);
    return { next, below, pick: (list) => list[below(list.length)], chance: (p) => next() < p };
}

// ---- The library: everything that can be odd about a song -----------------------------------------------------------

function makeLibrary() {
    const rng = randomNumbers(20260301), songs = [];
    const uuid = () => Array.from({ length: 8 }, () => rng.below(16).toString(16)).join('');
    const add = (folder, titles, tags) => titles.forEach((title, i) => songs.push({
        uuid: uuid(), type: 'wav', category: 'demo', genre: null, artist: null, album: null, title,
        file: `${folder}/${String(i + 1).padStart(2, '0')} - ${(title ?? 'untitled').replace(/[/\\]/g, '_')}.wav`, album_artist: tags.artist ?? null, track_number: i + 1, disc_number: 1,
        year: 2026, duration_seconds: 60 + rng.below(4000) / 10, seekable: 1, replay_gain_track: null, replay_gain_album: null, key: null, bpm: null, ...tags
    }));

    add('/demo/Small Hours Machine', ['While You Slept', 'Night Bus', 'Neon Rain', 'Rain', 'Last Train Home', 'Half Light', 'AND ONE', '100% Cotton'],
        { artist: 'Claude', album: 'Small Hours Machine', genre: 'Synthwave', bpm: 96 });
    songs.at(-1).track_number = null;
    add('/demo/Unheard Weather/CD1', ['Overture', 'Rain Before Seven', 'The Long Field', 'Interlude'], { artist: 'Claude', album: 'Unheard Weather', genre: 'Orchestral', year: 2025 });
    add('/demo/Unheard Weather/CD2', ['Interlude', 'Storm Glass', 'Clearing'], { artist: 'Claude', album: 'Unheard Weather', genre: 'Orchestral', year: 2025, disc_number: 2 });
    add('/demo/ガラスの街', ['ガラスの街', 'かぜのうた', 'がらくた', '夜明け前', 'ハジマリ (off vocal)'], { artist: 'ひびき feat. Claude', album: 'ガラスの街', album_artist: 'Claude', genre: 'J-Pop', bpm: 172.5 });
    add('/demo/Nocturnes', ['Étude Op. 10', 'Nocturne No. 2', 'Prélude', 'Straße im Regen'], { artist: 'Frédéric Chopin', album: 'Nocturnes', album_artist: null, genre: 'Classical', year: 1832, replay_gain_track: -3.5, key: 'Eb' });
    add('/demo/Public Domain Piano', ['Gymnopédie No. 1', 'Clair de Lune', 'Träumerei'], { artist: 'Various', album: 'Public Domain Piano', album_artist: 'Various', genre: 'Classical', year: null });
    songs.at(-1).artist = 'Robert Schumann'; songs.at(-2).artist = 'Claude Debussy'; songs.at(-3).artist = 'Erik Satie';
    add('/demo/Odds & Ends', ["Don't Stop", 'Say "Hi"', '-apple', 'Red -apple-', 'T.N.T. (Live)', 'under_score', 'Re:Zero', 'Now or Never', 'Smile 😀', 'Smile ！', 'back\\slash', 'Earth & Fire'],
        { artist: 'Claude', album: 'Odds & Ends', genre: 'Rock', track_number: null, disc_number: null, category: 'extra' });
    add('/demo/claude covers', ['rain', 'RAIN', 'Rain', 'rain'], { artist: 'claude', album: 'covers', genre: 'rock', year: null, category: 'extra', track_number: null });
    // One album in three folders, with strays, as in album-copies.json
    for (const folder of ['/demo/pop/Marlo Quay/1997 - Tidewater', '/demo/pop2/Marlo Quay - Tidewater']) {
        add(folder, ['Harbour', 'Lanterns', 'Salt', 'Undertow', 'Ferry'], { artist: 'Marlo Quay', album: 'Tidewater', genre: 'Pop', year: 1997, disc_number: null });
    }
    add('/demo/loose', ['Harbour'], { artist: 'Marlo Quay', album: 'Tidewater', genre: 'Pop', year: 1998, type: 'mod' });
    add('/demo/Pale Ferry', ['Coins', 'Eclipses', 'Us and Others'], { artist: 'Pale Ferry', album: 'The Dark Side of the Hill', genre: 'Rock', year: 1973, bpm: 120 });
    add('/demo/Pale Ferry Tribute', ['Coins'], { artist: 'Pale Ferry Tribute Band', album: 'Ferry Night', genre: '', year: 1999, bpm: 119.75 });
    add('/demo/Kick_Drum', ['One', 'Two', 'Nine'], { artist: 'Kick/Drum', album: 'Numbers', genre: 'Techno', year: 2001, category: 'other' });
    songs.at(-1).track_number = 9;  // so that the album has gaps
    // Songs that lack things
    add('/demo/tape', [null, null, ''], { artist: 'Nobody', album: 'Tape', album_artist: '', track_number: null, year: null });
    add('/demo/untagged', [null, 'Only a Title'], { track_number: null, disc_number: null, year: null, category: null });
    add('/demo/untagged/deeper', ['Zither'], { artist: '', album: '', genre: '', year: null, category: '' });
    add('/Straße/Album', ['Strasse', 'Other'], { artist: 'Lune Rousse', album: 'Marées', genre: 'Folk', year: 1988 });
    songs.push({ ...songs[0], uuid: uuid(), file: '/top.wav', title: 'At the Top', album: null }, { ...songs[0], uuid: uuid(), file: 'relative/path.wav', title: 'Relative' });
    songs[2].seekable = 0;
    // In no order, as a scan finds them
    return songs.map((song) => [rng.next(), song]).sort(([a], [b]) => a - b).map(([, song]) => song);
}

// ---- The server -------------------------------------------------------------------------------------------------------

async function startServer(library) {
    const server = env.prepareScratch(['/nowhere']), port = await env.findFreePort();
    const log = fs.openSync(path.join(server.scratchDir, 'server.log'), 'w');
    server.backend = spawn(PYTHON, ['-B', 'run.py', '-p', String(port), '--host', '127.0.0.1', '--no-debug'],
        { cwd: env.REPO_ROOT, env: { ...process.env, MREPO_CONFIG: server.configPath }, stdio: ['ignore', log, log] });
    server.backend.on('error', (error) => { console.error(`${error.message}: set MREPO_PYTHON`); process.exit(1); });
    server.url = `http://127.0.0.1:${port}`;
    const until = Date.now() + 30000;
    while (!(await env.apiCall(server.url, 'check_user').catch(() => null))?.success) {
        if (server.backend.exitCode !== null || Date.now() > until) throw new Error(`No server: ${fs.readFileSync(path.join(server.scratchDir, 'server.log'), 'utf8')}`);
        await env.sleep(100);
    }

    server.jar = new env.CookieJar();
    await env.apiCall(server.url, 'auth_register', { username: 'guest', password: 'guestguest' }, server.jar);
    server.db = new DatabaseSync(server.dbPath);
    server.db.exec("PRAGMA busy_timeout = 10000; UPDATE users SET capabilities = 'user'; BEGIN");
    const columns = Object.keys(library[0]);
    const insert = server.db.prepare(`INSERT INTO songs (${columns.join()}) VALUES (${columns.map(() => '?').join()})`);
    for (const song of library) insert.run(...columns.map((c) => song[c]));
    server.db.exec('COMMIT');
    return server;
}

/** The scenario's `call`: asks the server, compares demo/backend.js, records, and returns the server's result */
function compareWith(server, library) {
    const replay = new Replay(library), pack = packer(library), cases = [], differences = [];
    const setTime = server.db.prepare('UPDATE play_history SET played_at = ? WHERE id > ?');
    let plays = 0;
    const lastPlay = server.db.prepare('SELECT MAX(id) AS id FROM play_history');

    async function call(method, kwargs = {}) {
        const time = new Date(timeOf(replay.calls)).toISOString().slice(0, 19).replace('T', ' ');
        const envelope = await env.apiCall(server.url, method, kwargs, server.jar);
        setTime.run(time, plays);  // the server's clock is SQLite's; the demo's is set by the test
        plays = lastPlay.get().id ?? 0;
        const expected = envelope.success ? { result: pack(envelope.result) } : { error: envelope.error, message: envelope.message ?? '' };
        cases.push([method, kwargs, expected]);
        const difference = await replay.compare(method, kwargs, expected);
        if (difference) differences.push(difference);
        return envelope.result;
    }
    return { call, cases, differences };
}

// ---- The calls --------------------------------------------------------------------------------------------------------

async function accountAndErrors(call) {
    await call('check_user');
    await call('auth_register', { username: 'another', password: 'long enough' });
    await call('auth_login', { username: 'guest', password: 'guestguest' });
    for (const method of ['users_list', 'users_create', 'users_delete', 'admin_get_stats', 'admin_start_scan', 'admin_ai_status', 'admin_get_config', 'rebuild_search_index']) await call(method);
    await call('no_such_method');
    await call('songs_get');
    await call('queue_reorder');
    await call('sync_push');
    await call('songs_get', { uuid: 'x', nonsense: 1 });
    await call('songs_list', { limit: 'many' });
    await call('songs_list', { limit: null });
    await call('ai_status');
    await call('ai_search_text', { query: 'happy' });
    await call('ai_search_similar', { uuid: 'x', k: 20 });
    await call('ai_search_compound', { positive_texts: ['a'] });
    await call('ai_generate_playlist', { seed_uuids: ['x'], size: 20, diversity: 0.2 });
    await call('ai_extend_queue', { count: 10, diversity: 0.2 });
    await call('ai_extend_playlist', { playlist_id: 1, count: 10, diversity: 0.2 });
    await call('ai_extend_playlist', { count: 10 });
    await call('ai_check_duplicates', { uuids: [] });
}

async function songLists(call, library) {
    for (const sort of ['title', 'artist', 'album', 'category', 'genre', 'year', 'nonsense']) {
        for (const order of ['asc', 'desc']) {
            let cursor = null;
            for (let i = 0; i < 2 || (cursor && sort === 'year'); i++) ({ nextCursor: cursor } = await call('songs_list', { cursor, limit: 25, sort, order }));
        }
    }
    await call('songs_list', { artist: 'Claude', limit: 4, sort: 'year', order: 'DESC' });
    await call('songs_list', { cursor: 'gone', limit: 4 });
    await call('songs_list', { limit: '3' });
    await call('songs_list', { limit: 0 });
    const filters = [{}, { category: 'demo' }, { genre: 'Rock' }, { artist: 'Claude' }, { artist: 'Claude', album: 'Unheard Weather' }, { artist: '[Unknown Artist]' }, { album: '[Unknown Album]' },
        { category: '[All Categories]', genre: '[All Genres]', artist: '[All Artists]', album: '[All Albums]' }, { artist: '[Unknown Artist]', album: '[Unknown Album]' }, { artist: 'claude' }, { genre: 'none' }];
    for (const filter of filters) {
        await call('songs_count', filter);
        await call('songs_by_filter', { ...filter, limit: 30 });
    }
    await call('songs_by_filter', { cursor: '30', limit: 30 });
    await call('songs_by_filter', { cursor: '80', limit: 30 });
    for (const folder of ['/demo', '/demo/', '/demo/Unheard Weather', '/demo/unheard weather', '/demo/Pale Ferry', '/', '', '/nowhere']) await call('songs_by_path', { path: folder, limit: 20 });
    await call('songs_by_path', { path: '/demo', cursor: '20', limit: 20 });
    await call('songs_get', { uuid: library[3].uuid });
    await call('songs_get', { uuid: 'gone' });
    await call('songs_get_bulk', { uuids: [5, 1, 9, 1].map((i) => library[i].uuid).concat('gone') });
    await call('songs_get_bulk', { uuids: [] });
    await call('songs_random');
    await call('songs_random', { count: 7 });
    await call('songs_random', { filter_query: 'l:eq:Numbers', count: 9 });
    await call('songs_random', { filter_query: 'nothing has this' });
}

const QUERIES = [
    '', ' ', 'rain', 'RAIN', 'rain claude', 'rain OR ferry', 'rain -claude', 'NOT rain', 'rain AND NOT g:rock', '(rain OR coins) a:claude', '((rain))', 'rain)', '(rain', 'rain (', '()', '"', '""', '-', '+', 'a:', ':', '%', '_', '\\',
    'a:claude', 'a:eq:claude', 'a:eq:CLAUDE', 'a:ne:Claude', 'a:nm:claude', 'a:mt:claude', 'artist:Claude', 'aa:Claude', 'albumartist:eq:Various', 'album_artist:ne:Claude', 'a:gt:M', 'a:lte:M', 'a:xx:Claude', 'A:EQ:claude',
    'l:weather', 'al:weather', 'album:"Unheard Weather"', 'l:eq:"Unheard Weather" n:interlude', 'n:rain', 'n:eq:Rain', 'title:rain', 'n:"100%"', 'n:under_', 'n:u%r', 'n:_ain', "n:don't", 'n:"Say \\"Hi\\""', 'n:back\\slash', 'n:étude', 'n:Étude', 'n:ÉTUDE', 'n:etude',
    'g:rock', 'g:eq:Rock', 'genre:classical OR genre:"j-pop"', 'c:demo', 'category:eq:extra', 'c:ne:demo', 'NOT c:demo', 'c:eq:""', 'g:eq:""', 'g:nm:rock',
    'year:2026', 'year:eq:2026', 'year:gte:1990 year:lt:2002', 'year:ne:2026', 'year:199', 'year:lt:abc', 'year:eq:""', 'year:eq:2026.0', 'NOT year:gt:0', 'bpm:gt:100', 'bpm:120', 'bpm:120.0', 'bpm:eq:120', 'bpm:172.5', 'bpm:.5', 'dur:lt:120', 'duration:gte:300', 'dur:.0', 'track:eq:1', 'track_number:gt:5', 'disc:2', 'disc_number:eq:2',
    'p:/demo/pop', 'path:tidewater', 'file:.wav', 'p:eq:/top.wav', 'f:rain', 'f:Tidewater', 'f:eq:emo/Coins', 'filename:nm:wav', 'f:gt:mo', 'u:a', 'uuid:eq:gone', 'a:eq:"[Unknown Artist]"', 'l:eq:"[Unknown Album]"', 'a:ne:"[Unknown Artist]"', 'aa:eq:"[Unknown Artist]"',
    'ai:happy', 'ai:happy c:demo', 'c:demo ai:happy', 'c:demo ai:happy AND a:claude', 'c:demo -ai:sad', 'ai(a:Claude)', 'ai(a:Claude) c:extra', 'ai(foo:bar)', 'ai((x)', 'ai("(") c:demo', 'AI(rain) AND n:rain', 'ai:"a b" n:rain', 'ai:a) n:rain',
    'foo:rain', 'foo:bar rain', 'Re:Zero', 're:zero now', 'coins or never', 'かぜ', 'ガラス', 'が', 'か', '夜', 'a:ひびき', 'smile 😀', 'n:😀', 'straße', 'strasse', 'STRASSE:x', 'rain OR', 'OR rain', 'AND rain', 'NOT', 'rain NOT', 'NOT NOT rain', 'rain AND AND claude', 'rain ++ claude', '+rain', 'a - b', 'T.N.T.', 't:mood', 'tag:eq:mood', 'in:mix', 'in:eq:"My Mix"', 'in:eq:my', 'in:nm:mix', 'playlist:mix -a:claude', 'NOT in:mix',
    'a:claude g:synthwave year:gte:2020 bpm:gt:90 dur:gt:60 -n:rain', 'rain\tclaude', 'rain  -   claude', 'a:claude(rain)', '"rain" "claude"', '"-apple"', '-apple', 'red -apple', '"rain claude"', 'a:"Kick/Drum"', 'Earth & Fire', '100% cotton'
];

async function searches(call, library) {
    // `in:` and `tag:` need something to find
    const { id } = await call('playlists_create', { name: 'My Mix' });
    await call('playlists_add_songs', { playlist_id: id, song_uuids: library.slice(0, 9).map((s) => s.uuid) });
    const { id: tag } = await call('tags_create', { name: 'mood' });
    for (const song of library.slice(5, 12)) await call('tags_add_to_song', { tag_id: tag, song_uuid: song.uuid });

    const shared = JSON.parse(fs.readFileSync(path.join(__dirname, 'query-cases.json'), 'utf8')).cases.flatMap((c) => [c.text, ...c.reads ? [c.reads] : []]);
    for (const query of new Set([...QUERIES, ...shared])) await call('songs_search', { query, limit: 20 });
    await call('songs_search', { query: 'c:demo', offset: 20, limit: 5 });
    await call('songs_search', { query: 'c:demo', offset: '0', limit: 500 });
    await call('songs_search', { query: 'c:demo', offset: 5000 });
    const { nextCursor } = await call('songs_search', { query: 'c:demo', limit: 5 });
    await call('songs_search', { query: 'c:demo', cursor: nextCursor, limit: 5 });
    for (const query of ['rain', 'claude ra', 'ガラス', '', '!!', 'e']) await call('songs_fts_ranked', { query, limit: 8 });

    for (const query of ['rain', 'RAIN ', 'claude', 'clau', 'claude rain', 'rain claude', 'small hours', 'hours small', 'machine claude', 'unheard weather', 'tidewater', 'tidewater harbour', 'marlo quay', 'harbour', 'pale ferry', 'ferry pale', 'dark side', 'coins',
        'coins tribute', 'ferry dark side', 'kick/drum', 't.n.t. live', "don't stop", 'frederic', 'Frédéric', 'etude', 'gymnopedie', 'かぜ', 'ガラスの街', 'カラス', 'がら', 'かぜのうた', '夜明', 'ひびき', 'strasse', 'straße', 'nobody', 'tape', 'untitled', 'zither', 'title', 'interlude',
        'wav', 'demo', 'pop', 'pop2', 'cd1', 'weather cd2', 'one', 'and one', 'or', '1', '100', 'smile', '😀', '', '  ', '"*(', 'zzqqxx', 'top', 'relative', 'covers', 'loose', 'the hill', 'e', 'r', 'n', 'various', 'album', 'the', 'no 2', 'op 10', 'under_score', 'a b', 'live']) {
        await call('songs_quick_search', { query });
    }
    await call('songs_quick_search', { query: 'claude', limit: 1 });
    await call('songs_quick_search', { query: 'a', limit: 100 });
    await call('songs_quick_search', { query: null });
    await call('playlists_delete', { playlist_id: id });
    await call('tags_delete', { tag_id: tag });
}

async function browsing(call) {
    const filters = [{}, { category: 'demo' }, { category: 'demo', genre: 'Classical' }, { genre: '[All Genres]' }, { category: 'none' }];
    for (const sort of [undefined, 'song_count', 'name']) {
        await call('browse_categories', { sort });
        for (const filter of filters) {
            await call('browse_genres', { category: filter.category, sort });
            await call('browse_artists', { ...filter, sort });
            await call('browse_albums', { ...filter, sort });
        }
    }
    await call('browse_genres', { min_songs: 4 });
    await call('browse_genres_normalized', { limit: 3 });
    await call('browse_genres_normalized', { cursor: '3', limit: 3, min_songs: 2 });
    await call('browse_artists', { min_songs: 3, limit: 2 });
    await call('browse_artists', { cursor: '2', limit: 2, min_songs: 3 });
    for (const filter of ['cla', 'CLA', ' é', 'ひ', 'unknown', 'all', 'zz']) {
        await call('browse_artists', { filter, limit: 2 });
        await call('browse_albums', { filter, limit: 2, sort: 'song_count' });
        await call('browse_album_songs', { album: null, filter, limit: 5 });
        await call('browse_path', { path: '/demo', filter, limit: 2 });
    }
    await call('browse_artists', { filter: 'a', limit: 2, cursor: '2' });
    for (const artist of ['Claude', 'claude', '[Unknown Artist]', '[All Artists]', 'Robert Schumann', 'none']) await call('browse_albums', { artist });
    await call('browse_albums', { limit: 3 });
    await call('browse_albums', { cursor: '3', limit: 3 });
    for (const album of ['Small Hours Machine', 'Unheard Weather', 'Numbers', 'Tape', 'Tidewater', 'covers', 'Odds & Ends', '[Unknown Album]', '[All Albums]', null, 'none']) await call('browse_album_songs', { album, limit: 12 });
    await call('browse_album_songs', { album: 'Interlude', artist: 'Claude' });
    await call('browse_album_songs', { album: '[All Albums]', artist: 'Claude', category: 'demo', genre: 'Synthwave', limit: 3 });
    await call('browse_album_songs', { album: '[All Albums]', artist: 'Claude', cursor: '3', limit: 3 });
    await call('browse_album_songs', { album: 'Tape', filter: 'untitled' });
    await call('browse_album_artists');
    await call('browse_album_artists', { limit: 2, min_songs: 2, cursor: '2' });
    for (const role of [undefined, 'artist', 'album_artist', 'featuring']) await call('browse_artist_songs', { artist_id: 'Claude', role, limit: 12 });
    await call('browse_artist_songs', { artist_id: '' });
    for (const folder of [undefined, '/', '', '/demo', '/demo/', '/demo/pop', '/demo/pop/Marlo Quay', '/demo/claude covers', '/demo/Odds & Ends', '/demo/untagged', 'relative', '/none', '/demo/tape']) await call('browse_path', { path: folder, limit: 14 });
    await call('browse_path', { path: '/demo', sort: 'song_count', limit: 5 });
    await call('browse_path', { path: '/demo', cursor: '5', limit: 5 });
}

async function playlists(call, library) {
    const u = library.map((s) => s.uuid), show = (id, more) => call('playlists_get_songs', { playlist_id: id, ...more });
    await call('playlists_list');
    const { id: a } = await call('playlists_create', { name: '  Favorites ' });
    const { id: b } = await call('playlists_create', { name: 'Second', description: 'Two', is_public: true });
    await call('playlists_create', { name: ' ' });
    await call('playlists_create', { name: null });
    await call('playlists_create', { name: 'Favorites', description: null });
    for (const uuid of [u[4], u[2], u[4], 'gone', u[7]]) await call('playlists_add_song', { playlist_id: a, song_uuid: uuid });
    await call('playlists_add_song', { playlist_id: a, song_uuid: null });
    await call('playlists_add_song', { playlist_id: 99, song_uuid: u[0] });
    await call('playlists_add_song', { playlist_id: 'pending-1', song_uuid: u[0] });
    await call('playlists_add_songs', { playlist_id: b, song_uuids: u.slice(0, 12) });
    await call('playlists_add_songs', { playlist_id: String(b), song_uuids: [u[3], u[20]] });
    await call('playlists_add_songs', { playlist_id: b, song_uuids: [] });
    await call('playlists_add_songs', { playlist_id: b, song_uuids: 'text' });
    await call('playlists_list');
    await show(a);
    await show(b, { limit: 5 });
    await show(b, { limit: 5, offset: 5 });
    await show(b, { limit: 5, cursor: '10', offset: 2 });
    await show(b, { offset: 0 });
    await show(99);

    await call('playlists_remove_song', { playlist_id: a, song_uuid: u[4], index: 2 });
    await show(a);
    await call('playlists_remove_song', { playlist_id: a, song_uuid: u[4], index: 3 });  // another song is there
    await call('playlists_remove_song', { playlist_id: a, song_uuid: 'other', index: 0 });
    await call('playlists_remove_song', { playlist_id: a, song_uuid: 'other' });
    await call('playlists_remove_song', { playlist_id: a, song_uuid: u[2] });
    await show(a);
    await call('playlists_add_song', { playlist_id: a, song_uuid: u[9] });
    await call('playlists_remove_songs', { playlist_id: b, song_uuids: [u[3], u[3], u[1]], indices: [3, 12, 1, 1, 77] });
    await show(b);
    await call('playlists_remove_songs', { playlist_id: b, song_uuids: [u[4], u[5], 'gone'] });
    await call('playlists_remove_songs', { playlist_id: b, song_uuids: [], indices: [0] });
    await call('playlists_remove_songs', { playlist_id: b, song_uuids: 'text' });
    await call('playlists_remove_songs', { playlist_id: b, song_uuids: [u[0]], indices: [] });
    await show(b);

    const rows = (await show(b, { limit: 500 })).items.map((s) => s.uuid);
    const reorder = (id, uuids) => call('playlists_reorder', { playlist_id: id, positions: uuids.map((uuid, position) => ({ uuid, position })) });
    await reorder(b, [...rows].reverse());
    await show(b);
    await reorder(b, rows.slice(0, 2));  // lands on rows that it does not name
    await show(b);
    await reorder(b, []);
    await reorder(99, rows);
    await call('playlists_add_song', { playlist_id: b, song_uuid: rows[0] });
    await reorder(b, [rows[0], rows[0], ...rows.slice(1)]);
    await show(b);
    await reorder(b, [rows[0], rows[0]]);
    await reorder(b, rows);  // names the double one once
    await show(b);

    for (const sort_by of ['title', 'artist', 'album', 'track', 'year', 'duration', 'nonsense']) {
        for (const order of ['asc', 'desc']) {
            await call('playlists_sort', { playlist_id: b, sort_by, order });
            await show(b);
        }
    }
    await call('playlists_sort', { playlist_id: b, sort_by: 'random' });
    await call('playlists_sort', { playlist_id: b });
    await call('playlists_sort', { playlist_id: a });
    await call('playlists_sort', { playlist_id: 99 });

    await call('playlists_update', { playlist_id: b, name: ' Renamed ', description: '', is_public: false });
    await call('playlists_update', { playlist_id: a, is_public: true });
    await call('playlists_update', { playlist_id: a });
    await call('playlists_update', { playlist_id: 99, name: 'x' });
    await call('playlists_public');
    const { share_token } = await call('playlists_share', { playlist_id: a });
    await call('playlists_share', { playlist_id: a });
    await call('playlists_share', { playlist_id: 99 });
    await call('playlists_by_token', { share_token });
    await call('playlists_by_token', { share_token: 'wrong' });
    await call('playlists_get_songs_by_token', { share_token, limit: 1 });
    await call('playlists_get_songs_by_token', { share_token: 'wrong' });
    await call('playlists_get_songs_by_token', { share_token: '' });
    const { id: copy } = await call('playlists_clone', { playlist_id: b });
    await show(copy);
    await call('playlists_clone', { playlist_id: a, new_name: 'Another' });
    await call('playlists_clone', { playlist_id: 99 });
    await call('playlists_public', { limit: 1 });
    await call('playlists_update', { playlist_id: b, is_public: true });
    const { nextCursor } = await call('playlists_public', { limit: 1 });
    await call('playlists_public', { cursor: nextCursor, limit: 1 });
    await call('playlists_list');
    for (const id of [copy, copy, 99]) await call('playlists_delete', { playlist_id: id });
    for (const { id } of (await call('playlists_list')).items) await call('playlists_delete', { playlist_id: id });
}

async function settings(call, library) {
    await call('preferences_get');
    await call('preferences_set', { volume: 0.4, dark_mode: true });
    await call('preferences_get');
    await call('preferences_set', { shuffle: true, repeat_mode: 'all', radio_eopp: false, replay_gain_mode: 'track', replay_gain_preamp: 2.5, replay_gain_fallback: -3, radio_algorithm: 'clap', ai_search_max: 50, ai_search_diversity: 0.1, ai_radio_queue_diversity: 0.7 });
    await call('preferences_set', { radio_algorithm: 'magic' });
    await call('preferences_set');
    await call('preferences_get');

    const bands = [{ type: 'peaking', freq: 1000, gain: 3.5, q: 1 }];
    const { uuid } = await call('eq_presets_save', { name: ' Warm ', bands });
    await call('eq_presets_save', { name: 'Bright', bands: JSON.stringify(bands) });
    await call('eq_presets_save', { name: 'Broken', bands: 'no json' });
    await call('eq_presets_save', { uuid, name: 'Warmer', bands: { a: [] } });
    await call('eq_presets_list');
    await call('eq_presets_save', { uuid: 'wrong', name: 'x', bands });
    await call('eq_presets_save', { uuid, name: 'x' });
    await call('eq_presets_save', { name: 'x' });
    await call('eq_presets_save', { name: ' ', bands });
    await call('eq_presets_delete', { uuid });
    await call('eq_presets_delete', { uuid });
    await call('eq_presets_list');

    await call('tags_list');
    const { id: calm } = await call('tags_create', { name: ' calm ' });
    const { id: loud } = await call('tags_create', { name: 'Loud', color: '#ff0000' });
    await call('tags_create', { name: 'calm' });
    await call('tags_create', { name: '' });
    for (const song of [...library.slice(0, 7), library[2]]) await call('tags_add_to_song', { tag_id: calm, song_uuid: song.uuid });
    await call('tags_add_to_song', { tag_id: loud, song_uuid: library[2].uuid });
    await call('tags_add_to_song', { tag_id: loud, song_uuid: 'gone' });
    await call('tags_add_to_song', { tag_id: 99, song_uuid: library[2].uuid });
    await call('tags_list');
    await call('songs_search', { query: 't:calm' });
    await call('tags_get_songs', { tag_id: calm });
    await call('tags_get_songs', { tag_id: calm, limit: 3, cursor: '3' });
    await call('tags_get_songs', { tag_id: 99 });
    await call('tags_remove_from_song', { tag_id: calm, song_uuid: library[2].uuid });
    await call('tags_remove_from_song', { tag_id: 99, song_uuid: library[2].uuid });
    await call('tags_delete', { tag_id: calm });
    await call('tags_delete', { tag_id: calm });
    await call('tags_list');
}

async function history(call, library, rng) {
    await call('history_recent');
    await call('history_grouped');
    const ids = [];
    for (let i = 0; i < 24; i++) {
        const { id } = await call('history_record', { song_uuid: library[rng.below(7)].uuid, duration_seconds: rng.below(200), skipped: rng.chance(0.3), source: rng.pick(['queue', 'radio', 'browse']) });
        ids.push(id);
    }
    await call('history_record', { song_uuid: library[0].uuid });
    await call('history_record', { song_uuid: 'gone' });
    await call('history_record', { song_uuid: null });
    await call('history_update', { history_id: ids[3], duration_seconds: 12.5, skipped: true });
    await call('history_update', { history_id: ids[4], duration_seconds: 99 });
    await call('history_update', { history_id: 999, duration_seconds: 1 });
    const { items } = await call('history_list', { limit: 200 });
    const [last, middle, first] = [items[0], items[12], items.at(-1)].map((h) => h.played_at);
    for (const filter of [{}, { start_date: middle }, { end_date: middle }, { start_date: first.slice(0, 10), end_date: first.slice(0, 10) }, { start_date: last.slice(0, 10) }, { exclude_skipped: true }, { end_date: '2000-01-01' }]) {
        await call('history_list', { ...filter, limit: 5 });
        await call('history_grouped', { ...filter, limit: 5 });
        await call('history_get_uuids', { ...filter, limit: 9 });
        await call('history_get_uuids', { ...filter, grouped: true });
    }
    await call('history_list', { offset: 20, limit: 5 });
    await call('history_grouped', { offset: 5, limit: 5 });
    await call('history_recent', { limit: 3 });
    await call('radio_skip', { session_id: 'any', song_uuid: items[2].uuid, position_seconds: 7 });
    await call('radio_skip', { session_id: 'any', song_uuid: 'never played' });
    await call('history_list', { limit: 5 });
}

async function queueCases(call, library) {
    const u = library.map((s) => s.uuid), list = () => call('queue_list', {});
    const reset = async (uuids, index = 0) => { await call('queue_add', { song_uuids: uuids, replace: true }); await call('queue_set_index', { index }); };
    await call('playback_get_state');
    await call('sca_status');
    await list();
    await call('queue_reorder', { from_pos: 0, to_pos: 0 });
    await call('queue_add', { song_uuids: ['gone'] });
    await call('queue_sort', { sort_by: 'title' });
    await call('queue_remove', { items: [{ position: 0, uuid: u[0] }] });
    await call('queue_add', { song_uuids: [u[0], u[1], 'gone', u[2], u[0]] });
    await call('queue_set_index', { index: 2 });
    await call('queue_add', { song_uuids: [u[5]], position: 0 });
    await call('queue_add', { song_uuids: [u[6], u[7]], position: 3 });
    await call('queue_add', { song_uuids: [u[8]], position: 99 });
    await call('queue_add', { song_uuids: [u[8]], position: -4 });
    await call('queue_add', { song_uuids: [], position: 1 });
    await call('queue_add', { song_uuids: ['gone'], replace: true });
    await call('queue_add', { song_uuids: [u[1]], replace: true, position: 1 });
    await list();

    await reset(u.slice(0, 8), 4);
    await call('queue_remove', { items: [{ position: 1, uuid: u[1] }, { position: 6, uuid: u[7] }, { position: 3, uuid: 'gone' }] });
    await call('queue_remove', { items: [{ position: 3, uuid: u[4] }] });
    await call('queue_remove', { positions: [0, 0, 44] });
    await call('queue_remove', { items: [], positions: [0] });
    await call('queue_remove', {});
    await reset([u[1], u[2], u[1], u[3], u[1], u[4]], 2);
    await call('queue_remove', { items: [{ position: 3, uuid: u[1] }] });  // as far from one copy as from another
    await call('queue_remove', { items: [{ uuid: u[1] }, { uuid: u[1] }, { uuid: u[1] }] });
    await call('queue_remove', { items: [{ position: 0 }, { position: 1 }, { position: 2 }] });

    await reset(u.slice(0, 7), 3);
    for (const [from_pos, to_pos] of [[3, 5], [0, 6], [6, 0], [2, 2], [1, 4], [5, 2], [7, 0], [0, 7], [-1, 0], [0, -1]]) await call('queue_reorder', { from_pos, to_pos });
    for (const [from_positions, to_position] of [[[0, 1], 5], [[5, 6], 0], [[1, 3, 5], 3], [[1, 1, 88, -2], 7], [[], 2], [[77], 0], [[0, 1, 2, 3, 4, 5, 6], 3], [['1', 2], '99']]) await call('queue_reorder_batch', { from_positions, to_position });

    await reset(u.slice(0, 5), 77);
    await call('queue_reorder', { from_pos: 0, to_pos: 1 });
    await call('queue_add', { song_uuids: [u[9]] });
    await call('queue_set_index', { index: -3 });
    await call('queue_reorder_batch', { from_positions: [2], to_position: 4 });
    await call('queue_add', { song_uuids: [u[8]], position: 0 });
    await reset(u.slice(0, 5));
    for (const kwargs of [{ index: 2, device_id: 'phone', seq: 5 }, { index: 3, device_id: 'phone', seq: 5 }, { index: 3, device_id: 'desk', seq: 1 }, { index: 4, device_id: 'phone', seq: 6, uuid: u[1] },
        { index: 4, uuid: 'gone' }, { index: 77 }, { index: -3 }, { index: 1, device_id: 'phone' }]) {
        await call('queue_set_index', kwargs);
        await list();
    }

    await reset([u[1], u[2], u[1], ...u.slice(10, 24), u[2]], 2);
    for (const sort_by of ['title', 'artist', 'album', 'track', 'year', 'duration', 'nonsense']) for (const order of ['asc', 'desc']) await call('queue_sort', { sort_by, order });
    await call('queue_sort');
    await call('queue_sort', { sort_by: 'random' });
    await reset(u.slice(10, 24), 77);
    await call('queue_sort', { sort_by: 'title' });

    await call('queue_save_as_playlist', { name: 'Saved' });
    await call('queue_save_as_playlist', { name: 'Saved ', description: 'again' });
    const { playlist_id } = await call('queue_save_as_playlist', { name: 'Saved', is_public: true });
    await call('queue_save_as_playlist', { name: '' });
    await call('playlists_list');
    await call('playlists_get_songs', { playlist_id });

    await call('queue_clear');
    await call('queue_clear');
    await call('queue_add_by_playlist', { playlist_id });
    await call('queue_add_by_playlist', { playlist_id, position: 2 });
    await call('queue_add_by_playlist', { playlist_id, shuffle: true, replace: true });
    await call('queue_add_by_playlist', { playlist_id: 99 });
    await call('queue_add_by_path', { path: '/demo/Unheard Weather', replace: true, limit: 5000 });
    await call('queue_add_by_path', { path: '/demo/', limit: 3 });
    await call('queue_add_by_path', { path: '/nowhere', replace: true });
    for (const filter of [{ album: 'Tidewater', artist: 'Marlo Quay' }, { artist: 'Claude' }, { genre: 'Classical' }, { artist: 'Marlo Quay', limit: 3 }, { album: '[Unknown Album]' }, { category: 'none' }, {}]) {
        await call('queue_add_by_filter', { ...filter, replace: true });
    }
    await call('queue_add_by_filter', { album: 'Numbers', position: 1 });
    await call('playback_set_state', { queue_index: 3, sca_enabled: true, play_mode: 'shuffle', volume: 0.5 });
    await call('playback_get_state');
    await call('playback_set_state', { volume: 0 });
    await call('playback_set_state', { queue_index: 5000, sca_enabled: false });
    await call('playback_get_state');
    for (const { id } of (await call('playlists_list')).items) await call('playlists_delete', { playlist_id: id });
}

async function syncCases(call, library) {
    const u = library.map((s) => s.uuid);
    let number = 0;
    const change = (op_type, payload, op_id = `op-${++number}`) => call('sync_change', { op_id, op_type, payload });
    await call('queue_clear');
    await change('queue.add', { songUuids: u.slice(0, 5) }, 'first');
    await change('queue.add', { songUuids: u.slice(0, 5) }, 'first');
    await change('queue.add', { songUuids: [u[7]], position: 2, after: u[3] });
    await change('queue.add', { songUuids: [u[8]], position: 2, after: 'gone' });
    await change('queue.add', { song_uuids: [u[9]], position: 0 });
    await change('queue.add', { songUuids: ['gone'] });
    await change('queue.add', { songUuids: [u[10]] }, null);
    await change('queue.setIndex', { index: 4, deviceId: 'phone', seq: 50, uuid: u[2] });
    await change('queue.setIndex', { index: 1, deviceId: 'phone', seq: 50 });
    await change('queue.reorder', { fromPos: 0, toPos: 77, uuid: u[1] });
    await change('queue.reorder', { fromPos: 0, toPos: 1, uuid: 'gone' });
    await change('queue.reorder', { from_pos: 1, to_pos: 0 });
    await change('queue.reorder', { fromPos: 55, toPos: 0 });
    await change('queue.reorder', { fromPos: 1 });
    await change('queue.reorderBatch', { fromPositions: [0, 1], toPosition: 5, uuids: [u[4], u[2]] });
    await change('queue.reorderBatch', { fromPositions: [0, 1], toPosition: 5, uuids: ['gone', 'gone too'] });
    await change('queue.reorderBatch', { fromPositions: [2, 3], toPosition: 0 });
    await change('queue.order', { uuids: [u[4], u[2], u[4], 'gone', u[0]] });
    await change('queue.order', { uuids: [] });
    await change('queue.remove', { items: [{ position: 0, uuid: u[2] }, { position: 9, uuid: 'gone' }] });
    await change('queue.remove', { positions: [0] });
    await change('queue.replace', { songUuids: [u[3], u[3], u[4]] });
    await change('queue.clear', {});
    await change('queue.reorder', { fromPos: 0, toPos: 0 });
    await change('history.record', { songUuid: u[0], durationSeconds: 31, skipped: true, source: 'queue' });
    await change('history.record', { song_uuid: u[1], play_duration_seconds: 8 });
    await call('history_recent', { limit: 3 });
    await change('preferences.set', { replayGainMode: 'album', aiSearchMax: 77, shuffle: false });
    await call('preferences_get');
    await change('playback.setState', { queueIndex: 0, playMode: 'repeat', scaEnabled: false });
    await call('playback_get_state');
    await change('nonsense.op', {});
    await change('queue.nonsense', {});
    const { id } = await change('playlists.create', { name: 'By sync' });
    await change('playlists.create', { name: ' ' });
    await change('playlists.addSong', { playlistId: 99, songUuid: u[0] });
    await change('playlists.addSongsBatch', { playlistId: id, songUuids: u.slice(0, 6) });
    await change('playlists.removeSong', { playlistId: id, songUuid: u[1], index: 1 });
    await change('playlists.removeSongs', { playlistId: id, songUuids: [u[0]], indices: [0] });
    await change('playlists.reorder', { playlistId: id, positions: [2, 3, 4, 5].map((i, n) => ({ uuid: u[i], position: 3 - n })) });
    await call('playlists_get_songs', { playlist_id: id });
    await change('playlists.reorder', { playlistId: id, positions: [{ uuid: u[2], position: 0 }] });
    await change('playlists.sort', { playlistId: id, sortBy: 'title', order: 'desc' });
    await call('playlists_get_songs', { playlist_id: id });

    async function batch(session, ops, commits = 1) {
        for (const [i, [op_type, payload]] of ops.entries()) await call('sync_push', { session_id: session, seq: i, op_type, payload });
        for (let i = 0; i < commits; i++) await call('sync_commit', { session_id: session });
        await call('queue_list');
        await call('playlists_list');
    }
    await call('sync_status');
    await batch('one', [['queue.replace', { songUuids: u.slice(0, 4), opId: 'a1' }], ['queue.add', { songUuids: [u[8]], position: 1, opId: 'a2' }], ['queue.add', { songUuids: [u[8]], position: 1, opId: 'a2' }]], 2);
    await batch('two', [['playlists.create', { name: 'Offline', tempId: 'pending-1', opId: 'b1' }], ['playlists.addSongsBatch', { playlistId: 'pending-1', songUuids: u.slice(4, 8), opId: 'b2' }],
        ['playlists.addSong', { playlist_id: 'pending-1', songUuid: u[20] }], ['playlists.addSong', { playlistId: 'pending-9', songUuid: u[20] }], ['playlists.delete', { playlistId: 99 }]]);
    await batch('three', [['queue.clear', {}], ['playlists.create', { name: 'Never there' }], ['nonsense.op', {}], ['queue.add', { songUuids: [u[1]] }]], 2);
    await call('sync_status', { session_id: 'three' });
    await call('sync_push', { session_id: 'three', seq: 1, op_type: 'queue.clear', payload: {} });  // that number is taken
    await call('sync_status');
    await call('sync_discard', { session_id: 'three' });
    await call('sync_discard', { session_id: 'three' });
    await call('sync_status', { session_id: 'three' });
    await batch('empty', []);
    await batch('four', [['playlists.reorder', { playlistId: id, positions: [{ uuid: u[2], position: 0 }, { uuid: u[3], position: 0 }] }]]);
    await batch('five', [['eqPresets.save', { name: 'Synced', bands: [] }], ['eqPresets.delete', { uuid: 'gone' }], ['preferences.set', { radio_algorithm: 'sca', volume: 0.9 }], ['history.record', { songUuid: u[5] }],
        ['playback.setState', { volume: 0.3 }], ['playlists.sort', { playlistId: id }], ['playlists.removeSong', { playlistId: id, songUuid: u[2] }]]);
    await call('eq_presets_list');
    await call('playlists_get_songs', { playlist_id: id });
    await call('sync_commit', { session_id: '' });
    for (const p of (await call('playlists_list')).items) await call('playlists_delete', { playlist_id: p.id });
}

/** Random by nature: compared by shape, and by what follows from them for certain */
async function radio(call, library) {
    const u = library.map((s) => s.uuid);
    await call('queue_clear');
    await call('sca_start_from_queue');
    await call('sca_status');
    await call('queue_add', { song_uuids: [...u.slice(0, 30), ...u.slice(0, 3)] });
    await call('sca_start_from_queue');
    await call('sca_get_pool');
    await call('sca_status');
    await call('sca_populate_queue', { count: 8 });
    await call('sca_populate_queue', { count: 99 });  // two are left
    await call('sca_populate_queue_ai', { count: 5, seed_uuid: u[1], diversity: 0.3 });
    await call('playback_get_state');
    await call('sca_stop');
    await call('sca_status');
    await call('sca_get_pool');
    const { id } = await call('playlists_create', { name: 'Radio' });
    await call('sca_start_from_playlist', { playlist_id: id });
    await call('playlists_add_songs', { playlist_id: id, song_uuids: u.slice(0, 6) });
    await call('sca_start_from_playlist', { playlist_id: id });
    await call('sca_start_from_playlist', { playlist_id: 99 });
    await call('sca_set_ai_preference', { enabled: false });
    await call('sca_status');
    await call('sca_set_ai_preference');

    await call('radio_start', { seed_uuid: 'gone' });
    await call('radio_start', { filter_query: 'nothing has this' });
    await call('radio_start', { seed_uuid: library.find((s) => s.album === 'Numbers').uuid });
    await call('radio_start', { filter_query: 'l:"Unheard Weather"' });
    await call('sca_get_pool');
    const { session_id: short } = await call('radio_start', { filter_query: 'n:zither' });
    for (let i = 0; i < 2; i++) await call('radio_next', { session_id: short });
    const { session_id } = await call('radio_start');
    await call('sca_status');
    for (let i = 0; i < 7; i++) await call('radio_next', { session_id });
    await call('radio_queue', { session_id });
    await call('radio_queue', { session_id, limit: 3 });
    await call('radio_queue', { session_id: 'wrong' });
    await call('radio_next', { session_id: 'wrong' });
    await call('sca_stop');
    await call('playlists_delete', { playlist_id: id });
}

/** Changes of the queue, the playlists and the offline sync, in any order, with the queue compared after each */
/** What somebody without an account gets: a song by its signed link, and a shared playlist */
async function links(call, library) {
    const [one, two] = library.filter((s) => s.title), untitled = library.find((s) => s.title === null);
    const { sig } = await call('songs_link', { uuid: one.uuid });
    await call('songs_link', { uuid: 'gone' });
    await call('songs_link', { uuid: null });
    await call('songs_link');
    for (const [uuid, s] of [[one.uuid, sig], [two.uuid, sig], [one.uuid, ''], [one.uuid, null], [one.uuid, 5], ['gone', sig]]) await call('songs_get_by_link', { uuid, sig: s });
    await call('songs_get_by_link', { uuid: untitled.uuid, sig: (await call('songs_link', { uuid: untitled.uuid })).sig });
    await call('songs_get_by_link', { uuid: one.uuid });

    const { id } = await call('playlists_create', { name: 'To share' });
    await call('playlists_add_songs', { playlist_id: id, song_uuids: [one.uuid, untitled.uuid, one.uuid] });
    const { share_token } = await call('playlists_share', { playlist_id: id });
    const { items } = await call('playlists_get_songs_by_token', { share_token });
    await call('playlists_get_songs_by_token', { share_token, limit: 1, offset: 1 });
    await call('songs_get_by_link', { uuid: one.uuid, sig: items[0].sig });  // it is no permalink
    await call('playlists_song_address', { share_token, uuid: one.uuid });
    await call('playlists_song_address', { share_token, uuid: two.uuid });
    await call('playlists_song_address', { share_token, uuid: null });
    for (const wrong of ['wrong', '', null]) await call('playlists_song_address', { share_token: wrong, uuid: one.uuid });
    await call('playlists_song_address', { share_token });

    await call('playlists_unshare', { playlist_id: id });
    await call('playlists_unshare', { playlist_id: id });
    await call('playlists_unshare', { playlist_id: 99 });
    await call('playlists_unshare');
    await call('playlists_list');
    const ended = async () => {
        await call('playlists_by_token', { share_token });
        await call('playlists_get_songs_by_token', { share_token });
        await call('playlists_song_address', { share_token, uuid: one.uuid });
    };
    await ended();
    const again = await call('playlists_share', { playlist_id: id });
    await ended();
    await call('playlists_by_token', { share_token: again.share_token });
    await call('playlists_delete', { playlist_id: id });
    await call('playlists_song_address', { share_token: again.share_token, uuid: one.uuid });
}

async function randomRun(call, library, rng, steps) {
    const uuids = library.map((s) => s.uuid);
    let queue = [], ids = [], number = 0;
    const some = (n) => Array.from({ length: 1 + rng.below(n) }, () => rng.chance(0.05) ? 'gone' : rng.pick(uuids));
    const row = () => rng.below(queue.length + 1) - (rng.chance(0.05) ? 1 : 0);
    /** Rows as a client saw them, perhaps a while ago */
    const seen = (n) => Array.from({ length: Math.min(queue.length, 1 + rng.below(n)) }, () => {
        const position = rng.below(queue.length);
        return { position: Math.max(0, position + (rng.chance(0.3) ? rng.below(5) - 2 : 0)), uuid: queue[position] };
    });
    const place = () => rng.chance(0.5) ? null : row();
    const setIndex = () => ({ index: row(), device: rng.pick(['phone', 'desk']), seq: 100 + number + rng.below(3) - 1, uuid: queue.length && rng.chance(0.5) ? rng.pick(queue) : null });
    const sort = () => ({ sort_by: rng.pick(['title', 'artist', 'album', 'year', 'duration']), order: rng.pick(['asc', 'desc']) });

    const queueCalls = {
        queue_add: () => ({ song_uuids: some(4), position: place() }),
        queue_remove: () => rng.chance(0.8) ? { items: seen(3) } : { positions: [row(), row()] },
        queue_reorder: () => ({ from_pos: row(), to_pos: row() }),
        queue_reorder_batch: () => ({ from_positions: [row(), row(), row()], to_position: row() }),
        queue_set_index: () => { const { index, device, seq, uuid } = setIndex(); return rng.chance(0.7) ? { index, device_id: device, seq, uuid } : { index, uuid }; },
        queue_sort: sort,
        queue_add_by_filter: () => ({ album: rng.pick(['Tidewater', 'Numbers', 'Unheard Weather']), position: place() }),
        queue_add_by_path: () => ({ path: '/demo/Pale Ferry', position: place() }),
        playback_set_state: () => ({ queue_index: row() }),
        queue_clear: () => ({})
    };
    const ops = {
        'queue.add': () => { const position = place(); return { songUuids: some(3), position, after: position && queue.length ? rng.pick(queue) : null }; },
        'queue.remove': () => ({ items: seen(3) }),
        'queue.reorder': () => { const [item] = seen(1); return { fromPos: item?.position ?? 0, toPos: row(), uuid: item?.uuid ?? null }; },
        'queue.reorderBatch': () => { const items = seen(4); return { fromPositions: items.map((i) => i.position), toPosition: row(), uuids: items.map((i) => i.uuid) }; },
        'queue.order': () => ({ uuids: queue.filter(() => rng.chance(0.9)).sort() }),
        'queue.setIndex': () => { const { index, device, seq, uuid } = setIndex(); return { index, deviceId: device, seq, uuid }; },
        'queue.replace': () => ({ songUuids: some(12) })
    };
    const playlistOps = {
        'playlists.addSong': (playlistId) => ({ playlistId, songUuid: rng.pick(uuids) }),
        'playlists.addSongsBatch': (playlistId) => ({ playlistId, songUuids: some(5) }),
        'playlists.removeSong': (playlistId, songs) => ({ playlistId, songUuid: songs.length ? rng.pick(songs) : 'gone', index: rng.chance(0.8) ? rng.below(songs.length + 1) : null }),
        'playlists.removeSongs': (playlistId, songs) => ({ playlistId, songUuids: ['any'], indices: [rng.below(songs.length + 1), rng.below(songs.length + 1)] }),
        'playlists.reorder': (playlistId, songs) => ({ playlistId, positions: (rng.chance(0.8) ? [...songs].sort() : songs.slice(0, 2)).map((uuid, position) => ({ uuid, position })) }),
        'playlists.sort': (playlistId) => { const { sort_by: sortBy, order } = sort(); return { playlistId, sortBy, order }; }
    };
    const readQueue = async () => { queue = (await call('queue_list')).items.map((s) => s.uuid); };
    const run = {
        async queue() {
            const method = rng.pick([...Object.keys(queueCalls), 'queue_add', 'queue_add', 'queue_remove', 'queue_reorder', 'queue_reorder_batch', 'queue_set_index']);
            // Rows that are equal to a sort stay as they are in the queue; the server has them by age, unless the queue was just written as a whole
            if (method === 'queue_sort' && queue.length) await call('queue_reorder', { from_pos: 0, to_pos: 0 });
            const result = await call(method, queueCalls[method]());
            if (result?.order) queue = result.order; else await readQueue();
        },
        async change() {
            const op_type = rng.pick([...Object.keys(ops), 'queue.add', 'queue.remove', 'queue.reorder']), kwargs = { op_id: `r-${number}`, op_type, payload: ops[op_type]() };
            for (let i = rng.chance(0.2) ? 2 : 1; i > 0; i--) queue = (await call('sync_change', kwargs)).order;
        },
        async playlist() {
            if (ids.length < 3) ids.push((await call('playlists_create', { name: `Random ${number}` })).id);
            const id = rng.pick(ids), songs = (await call('playlists_get_songs', { playlist_id: id, limit: 500 })).items.map((s) => s.uuid);
            const op_type = rng.pick([...Object.keys(playlistOps), 'playlists.addSongsBatch', 'playlists.addSong']);
            await call('sync_change', { op_id: `r-${number}`, op_type, payload: playlistOps[op_type](id, songs) });
            await call('playlists_get_songs', { playlist_id: id, limit: 500 });
            if (rng.chance(0.15)) { await call('queue_add_by_playlist', { playlist_id: id, position: place() }); await readQueue(); }
            if (rng.chance(0.1)) {
                const { share_token } = await call('playlists_share', { playlist_id: id });
                await call('playlists_get_songs_by_token', { share_token, limit: 500 });
                await call('playlists_song_address', { share_token, uuid: songs.length ? rng.pick(songs) : 'gone' });
                if (rng.chance(0.5)) await call('playlists_unshare', { playlist_id: id });
            }
            if (rng.chance(0.1)) { await call('playlists_delete', { playlist_id: id }); ids = ids.filter((i) => i !== id); }
        },
        async batch() {
            const session = `s-${number}`, count = 1 + rng.below(5);
            for (let seq = 0; seq < count; seq++) {
                const op_type = rng.chance(0.04) ? 'nonsense.op' : rng.pick(Object.keys(ops));
                await call('sync_push', { session_id: session, seq, op_type, payload: { ...(ops[op_type]?.() ?? {}), opId: `${session}-${seq}` } });
            }
            for (let i = rng.chance(0.2) ? 2 : 1; i > 0; i--) await call('sync_commit', { session_id: session });
            await readQueue();
        }
    };
    await call('queue_clear');
    for (; number < steps; number++) {
        if (queue.length > 24) queue = (await call('queue_remove', { items: queue.slice(3, 20).map((uuid, i) => ({ position: i + 3, uuid })) })).order;
        await run[rng.pick(['queue', 'queue', 'queue', 'change', 'change', 'playlist', 'batch'])]();
    }
}

/** Songs of synthetic_library.py that search-cases.json asks for, as [artist, album, titles] */
const knownAlbums = () => JSON.parse(execFileSync(PYTHON, ['-B', '-c', 'import json, synthetic_library as s; print(json.dumps(s.KNOWN))'], { cwd: __dirname, encoding: 'utf8' }));

async function main() {
    const library = makeLibrary(), rng = randomNumbers(SEED), server = await startServer(library);
    try {
        const { call, cases, differences } = compareWith(server, library), counts = {};
        const parts = { accountAndErrors, songLists, searches, browsing, playlists, settings, history, queueCases, syncCases, radio, links, randomRun };
        for (const [name, part] of Object.entries(parts)) {
            const before = cases.length;
            await part(call, library, ...name === 'randomRun' ? [rng, STEPS] : [rng]);
            counts[name] = cases.length - before;
        }
        await call('auth_logout');
        console.log(`${library.length} songs, ${cases.length} calls:`, JSON.stringify(counts));
        differences.slice(0, arg('show', 15)).forEach((d) => console.log(`  ✗ ${explain(d)}`));
        console.log(`${differences.length} answers differ`);
        if (differences.length) process.exitCode = 1;
        else if (!CHECK) {
            const line = (rows) => `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]`;
            fs.writeFileSync(CASES, `{\n"about": "What the real server answers to a list of calls, for tests/demo-backend.test.js. Written by record-demo-api.js; '#uuid' is a song of the library.",\n`
                + `"library": ${line(library)},\n"knownAlbums": ${JSON.stringify(knownAlbums())},\n"cases": ${line(cases)}\n}\n`);
            console.log(`${CASES}: ${(fs.statSync(CASES).size / 1024).toFixed(0)} KB`);
        }
    } finally {
        server.db.close();
        await env.teardown(server);
    }
}

main().catch((error) => { console.error(error); process.exit(1); });
