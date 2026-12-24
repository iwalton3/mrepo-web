/**
 * The API of the static demo (demo/backend.js) against the real server's.
 *
 * It gives the calls of harness/demo-api-cases.json to demo/backend.js and compares its answers with those that the
 * real server gave. harness/record-demo-api.js records them, and compares with a server that runs: do that after a
 * change of the API. Below that is what a recording can not tell: random choices, what is saved, and old saved data.
 *
 * Needs neither a browser nor a server: node demo-backend.test.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Replay, explain, loadBackend, memoryStore } = require('./harness/demo-api');

const harness = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'harness', name), 'utf8'));
const { library, knownAlbums, cases } = harness('demo-api-cases.json');
const uuids = library.map((s) => s.uuid);

let passed = 0, failed = 0;
async function test(name, fn) {
    try {
        await fn();
        console.log(`  ✅ ${name}`);
        passed++;
    } catch (error) {
        console.error(`  ❌ ${name}\n     ${error.message}`);
        failed++;
    }
}

const plain = (value) => JSON.parse(JSON.stringify(value));
const same = (actual, expected, message) => assert.deepStrictEqual(plain(actual), plain(expected), message);

/** A backend and `call(method, kwargs)`; its waits are short */
function open({ songs = library, store = memoryStore(), now } = {}) {
    const backend = loadBackend({ fast: true }).create({ library: songs, store, ...now && { now } });
    return { backend, store, call: async (method, kwargs = {}) => plain(await backend.call(method, [], kwargs)) };
}
const uuidsOf = (songs) => songs.map((s) => s.uuid);
const without = (list, taken) => list.filter((item) => !taken.includes(item));

/** Songs from [artist, album, folder, titles] */
const songsOf = (albums) => albums.flatMap(([artist, album, folder, titles], a) => titles.map((title, i) => ({
    uuid: `${a}-${i}`, title, artist, album, album_artist: artist, file: `${folder}/${String(i + 1).padStart(2, '0')} - ${title.replaceAll('/', '_')}.opus`, track_number: i + 1
})));

async function recordedAnswers() {
    const replay = new Replay(library), groups = new Map();
    for (const [method, kwargs, expected] of cases) {
        const group = method.split('_')[0], difference = await replay.compare(method, kwargs, expected);
        if (!groups.has(group)) groups.set(group, { calls: 0, differences: [] });
        groups.get(group).calls++;
        if (difference) groups.get(group).differences.push(difference);
    }
    for (const [group, { calls, differences }] of groups) {
        await test(`${group}: ${calls} answers are the server's`, () => {
            if (differences.length) throw new Error(`${differences.length} differ:\n     ${differences.slice(0, 3).map(explain).join('\n     ')}`);
        });
    }
}

async function sharedCases() {
    await test('one press adds one copy of an album, as in album-copies.json', async () => {
        for (const c of harness('album-copies.json').cases) {
            const { call } = open({ songs: songsOf(Object.entries(c.folders).map(([folder, titles]) => [c.artist, c.album, folder, titles])) });
            await call('queue_add_by_filter', { artist: c.artist, album: c.album });
            const files = (await call('queue_list')).items.map((s) => s.file);
            same([...new Set(files.map((f) => path.posix.dirname(f)))].sort(), [...c.keep].sort(), c.name);
            assert.strictEqual(files.length, c.keep.reduce((n, folder) => n + c.folders[folder].length, 0), c.name);
        }
    });

    const known = knownAlbums.map(([artist, album, titles]) => [artist, album, `/lib/known/${(artist || 'loose').replaceAll('/', '_')}/${album}`, titles]);
    const copies = harness('album-copies.json').cases.flatMap((c) => Object.entries(c.folders).map(([folder, titles]) => [c.artist, c.album, folder, titles]));
    const { call } = open({ songs: songsOf([...known, ...copies]) }), wanted = harness('search-cases.json');
    const labels = { artists: (r) => r.name, albums: (r) => `${r.artist} / ${r.name}`, songs: (r) => `${r.artist} / ${r.title}`, folders: (r) => r.path };

    await test('the instant search finds what search-cases.json asks for', async () => {
        for (const { query, first = {}, has = {}, hasNot = {}, empty = [] } of wanted.cases) {
            const result = await call('songs_quick_search', { query });
            const found = (section) => result[section].map(labels[section]);
            for (const [section, name] of Object.entries(first)) assert.strictEqual(found(section)[0], name, `"${query}", first of ${section}: ${found(section)[0]}`);
            for (const [section, names] of Object.entries(has)) same(without(names, found(section)), [], `"${query}" misses ${section}`);
            for (const [section, names] of Object.entries(hasNot)) same(names.filter((n) => found(section).includes(n)), [], `"${query}" has ${section}`);
            for (const section of empty) same(found(section), [], `"${query}" has ${section}`);
        }
        for (const { query, album, song_count, copies: count } of wanted.copies) {
            const [found] = (await call('songs_quick_search', { query })).albums.filter((a) => labels.albums(a) === album);
            same([found.song_count, found.copies], [song_count, count], album);
        }
    });
}

async function ownAnswers() {
    await test('the visitor stays signed in, and has no password', async () => {
        const { call } = open(), user = await call('check_user');
        same(user, { authenticated: true, user: 'guest', capabilities: ['user'] });
        await call('auth_logout');
        same(await call('check_user'), user);
        await assert.rejects(call('auth_change_password', { current_password: 'a', new_password: 'b' }), { name: 'ValueError', message: 'The demo has no password' });
    });

    await test('a link to a song works in every browser, and one from a shared playlist ends after six hours', async () => {
        let time = Date.UTC(2026, 0, 1);
        const [uuid] = uuids, { call } = open({ now: () => time }), { sig } = await call('songs_link', { uuid });
        same((await open().call('songs_get_by_link', { uuid, sig })).uuid, uuid);
        await call('playlists_create', { name: 'Shared' });
        await call('playlists_add_song', { playlist_id: 1, song_uuid: uuid });
        const { share_token } = await call('playlists_share', { playlist_id: 1 }), end = async () => (await call('playlists_song_address', { share_token, uuid })).sig.split('.')[0] * 1000 - time;
        assert.strictEqual(await end(), 6 * 3600e3);
        time += 3600e3;
        assert.strictEqual(await end(), 6 * 3600e3);
    });

    await test('errors have the names that the server has', async () => {
        const { call } = open();
        await assert.rejects(call(undefined), { name: 'NoMethod' });
        await assert.rejects(call('constructor'), { name: 'MethodNotFound' });
        await assert.rejects(call('admin_get_stats'), { name: 'NotAuthorized', message: '' });
        await assert.rejects(call('sync_change', { op_id: 'x', op_type: 'queue.clear', payload: null }), { name: 'InternalError' });
    });
}

async function randomChoices() {
    await test('songs_random and the radio keep to their filter', async () => {
        const { call } = open(), claude = uuidsOf(library.filter((s) => s.artist === 'Claude' && s.genre === 'Orchestral'));
        for (let i = 0; i < 20; i++) {
            const songs = await call('songs_random', { filter_query: 'a:eq:Claude g:orchestral', count: 5 });
            assert.strictEqual(new Set(uuidsOf(songs)).size, 5);
            same(without(uuidsOf(songs), claude), []);
            const { seed, queue } = await call('radio_start', { filter_query: 'a:eq:Claude g:orchestral' });
            same(uuidsOf(queue).sort(), [...claude].sort());
            same(uuidsOf((await call('queue_list')).items), uuidsOf([seed, ...queue]));
        }
    });

    await test('the radio takes each song of its pool once', async () => {
        const { call } = open(), pool = uuids.slice(0, 30);
        await call('queue_add', { song_uuids: pool });
        assert.strictEqual((await call('sca_start_from_queue')).added, 20);
        assert.strictEqual((await call('sca_populate_queue', { count: 7 })).added, 7);
        assert.strictEqual((await call('sca_populate_queue', { count: 7 })).added, 3);
        same(uuidsOf((await call('queue_list')).items).sort(), [...pool].sort());
        same(await call('sca_populate_queue'), { added: 0, songs: [], message: 'Pool exhausted', ai_used: false, ai_attempted: false });
    });

    await test('a used-up pool is made again, half from the original songs and half from the last ones', async () => {
        const { call } = open(), pool = uuids.slice(0, 30);
        await call('queue_add', { song_uuids: pool });
        await call('sca_start_from_queue');
        for (const added of [10, 0]) assert.strictEqual((await call('sca_populate_queue', { count: 20 })).added, added);
        const size = (await call('sca_status')).poolSize;
        assert(size >= 15 && size <= 30, `a pool of ${size}`);
        // What leaves the queue comes back, if not from this pool then from a later one
        await call('queue_remove', { positions: Array.from({ length: 25 }, (_, i) => i) });
        for (let i = 0; i < 60; i++) await call('sca_populate_queue', { count: 20 });
        same(uuidsOf((await call('queue_list')).items).sort(), [...pool].sort());
    });

    await test('the radio goes on from a queue of one song (the server has an internal error here)', async () => {
        const { call } = open();
        await call('queue_add', { song_uuids: uuids.slice(0, 9) });
        await call('sca_start_from_queue');
        const { items } = await call('queue_list');
        await call('queue_remove', { items: items.slice(1).map((s, i) => ({ uuid: s.uuid, position: i + 1 })) });
        assert.strictEqual((await call('sca_populate_queue', { count: 5 })).added, 5);
        assert.strictEqual((await call('queue_list')).items[0].uuid, items[0].uuid);
    });

    await test('a random order loses no song, and the current one stays current', async () => {
        const { call } = open(), queue = [...uuids.slice(0, 40), uuids[3]];
        await call('queue_add', { song_uuids: queue });
        await call('queue_set_index', { index: 7 });
        const { order, newIndex } = await call('queue_sort', { sort_by: 'random' });
        same([...order].sort(), [...queue].sort());
        assert.notDeepStrictEqual(order, queue);
        assert.strictEqual(order[newIndex], uuids[7]);
        const { playlist_id } = await call('queue_save_as_playlist', { name: 'x' });
        same((await call('queue_add_by_playlist', { playlist_id, shuffle: true, replace: true })).order.sort(), [...queue].sort());
    });
}

const READS = [['queue_list'], ['playlists_list'], ['playlists_get_songs', { playlist_id: 1 }], ['history_list'], ['preferences_get'], ['eq_presets_list'], ['tags_list'], ['playback_get_state'], ['sca_status'], ['sca_get_pool'], ['sync_status']];
const readAll = async (call) => Object.fromEntries(await Promise.all(READS.map(async ([method, kwargs]) => [method, await call(method, kwargs).catch((error) => {
    if (error.name !== 'ValueError') throw error;  // no such playlist
    return error.message;
})])));

/** One change of every kind */
async function changeAll(call) {
    await call('playlists_create', { name: 'Favorites' });
    await call('playlists_add_songs', { playlist_id: 1, song_uuids: uuids.slice(0, 5) });
    await call('playlists_share', { playlist_id: 1 });
    const { session_id } = await call('radio_start');
    await call('sca_start_from_playlist', { playlist_id: 1 });
    await call('queue_add', { song_uuids: uuids.slice(10, 16) });
    await call('queue_set_index', { index: 8, device_id: 'phone', seq: 3 });
    await call('history_record', { song_uuid: uuids[1], duration_seconds: 9 });
    await call('preferences_set', { volume: 0.2, dark_mode: true });
    await call('eq_presets_save', { name: 'Warm', bands: [{ gain: 2 }] });
    await call('tags_create', { name: 'calm' });
    await call('tags_add_to_song', { tag_id: 1, song_uuid: uuids[2] });
    await call('sync_change', { op_id: 'n1', op_type: 'history.record', payload: { songUuid: uuids[2] } });
    await call('sync_push', { session_id: 's', seq: 0, op_type: 'queue.clear', payload: {} });
    return session_id;
}

async function saving() {
    await test('a visit goes on where the last one ended', async () => {
        const first = open(), session_id = await changeAll(first.call);
        await first.backend.saved();
        const second = open({ store: first.store });
        same(await readAll(second.call), await readAll(first.call));
        same(await second.call('radio_queue', { session_id }), await first.call('radio_queue', { session_id }));
        same(await second.call('sync_change', { op_id: 'n1', op_type: 'history.record', payload: { songUuid: uuids[2] } }), { success: true, id: 2 });
        same(await second.call('queue_set_index', { index: 0, device_id: 'phone', seq: 3 }), { success: true, skipped: true, reason: 'stale_seq' });
        assert.strictEqual((await second.call('playlists_create', { name: 'New' })).id, 2);
    });

    await test('a burst of changes is saved once, reading saves nothing, and it is loaded once', async () => {
        const store = memoryStore();
        let loads = 0;
        store.load = async () => { loads++; return null; };
        const { backend, call } = open({ store });
        await Promise.all(Array.from({ length: 40 }, (_, i) => call('queue_add', { song_uuids: [uuids[i]] })));
        await backend.saved();
        assert.deepStrictEqual([store.saves, loads, store.value.queue.length], [1, 1, 40]);
        await readAll(call);
        await call('songs_search', { query: 'rain' });
        await backend.saved();
        assert.strictEqual(store.saves, 1);
    });

    await test('a change during a save is saved after it', async () => {
        const store = memoryStore(), save = store.save;
        const { backend, call } = open({ store });
        store.save = async function (state) {
            if (this.saves === 0) await call('queue_add', { song_uuids: [uuids[1]] });
            await save.call(this, state);
        };
        await call('queue_add', { song_uuids: [uuids[0]] });
        await backend.saved();
        same(store.value.queue, uuids.slice(0, 2));
        await call('queue_clear');
        await backend.saved();
        same(store.value.queue, []);
    });

    await test('a save that fails is tried again, and again after the next change', async () => {
        const store = memoryStore(), save = store.save;
        let failures = 2;
        store.save = async function (state) {
            if (failures-- > 0) throw new Error('full');
            await save.call(this, state);
        };
        const { backend, call } = open({ store });
        await call('queue_add', { song_uuids: [uuids[0]] });
        await backend.saved();
        same(store.value.queue, [uuids[0]]);
        failures = 99;
        await call('queue_add', { song_uuids: [uuids[1]] });
        await backend.saved();
        failures = 0;
        await call('queue_add', { song_uuids: [uuids[2]] });
        await backend.saved();
        same(store.value.queue, uuids.slice(0, 3));
    });

    await test('what can not be read is not written over', async () => {
        const store = memoryStore({ queue: [uuids[0]] });
        store.load = async () => { throw new Error('blocked'); };
        const { backend, call } = open({ store });
        assert.strictEqual((await call('queue_add', { song_uuids: uuids.slice(0, 3) })).queueLength, 3);
        await backend.saved();
        assert.strictEqual(store.saves, 0);
    });

    await test('of songs that are gone nothing is left, and the current song stays current', async () => {
        const first = open();
        await changeAll(first.call);
        await first.call('queue_add', { song_uuids: uuids.slice(0, 8), replace: true });
        await first.call('queue_set_index', { index: 5 });
        await first.backend.saved();
        const { call } = open({ songs: library.slice(2), store: first.store });
        const { items, queueIndex } = await call('queue_list');
        same([uuidsOf(items), queueIndex], [uuids.slice(2, 8), 3]);
        same(uuidsOf((await call('playlists_get_songs', { playlist_id: 1 })).items), uuids.slice(2, 5));
        assert.strictEqual((await call('playlists_list')).items[0].song_count, 3);
        same(uuidsOf((await call('history_list')).items), [uuids[2]]);
    });

    await test('saved data of another shape does no harm', async () => {
        const { store, backend, call: change } = open();
        await changeAll(change);
        await backend.saved();
        const strange = [undefined, 'text', 7, [], {}, { a: 1 }, [null, 7, 'x', {}, [[]]], { id: 'x' }, true];
        for (const odd of ['text', 7, [], { queue: 5 }, { version: 99 }]) await readAll(open({ store: memoryStore(odd) }).call);
        for (const field of Object.keys(store.value)) {
            for (const odd of strange) {
                const { call } = open({ store: memoryStore({ ...store.value, [field]: odd }) });
                try {
                    await readAll(call);
                    await call('queue_add', { song_uuids: [uuids[0]], position: 0 });
                    await call('sync_change', { op_id: 'n9', op_type: 'playback.setState', payload: { volume: 1 } });
                    assert((await call('playlists_create', { name: 'New' })).id > 0);
                    await call('songs_search', { query: 't:calm in:new' });
                    await call('radio_start');
                } catch (error) {
                    throw new Error(`${field}: ${JSON.stringify(odd)}: ${error.message}`);
                }
            }
        }
    });

    await test('pushed changes are kept for an hour, and numbers for a week', async () => {
        let time = Date.UTC(2026, 0, 1);
        const { call } = open({ now: () => time });
        const push = (session) => call('sync_push', { session_id: session, seq: 0, op_type: 'queue.clear', payload: {} });
        await push('old');
        await call('sync_change', { op_id: 'n1', op_type: 'history.record', payload: { songUuid: uuids[0] } });
        time += 2 * 3600e3;
        await push('new');
        same((await call('sync_status')).sessions.map((s) => s.sessionId), ['new']);
        assert.strictEqual((await call('sync_change', { op_id: 'n1', op_type: 'history.record', payload: { songUuid: uuids[0] } })).id, 1);
        time += 8 * 86400e3;
        await push('newer');
        assert.strictEqual((await call('sync_change', { op_id: 'n1', op_type: 'history.record', payload: { songUuid: uuids[0] } })).id, 2);
    });
}

(async () => {
    console.log('Demo Backend Tests');
    console.log('-'.repeat(50));
    await recordedAnswers();
    await sharedCases();
    await ownAnswers();
    await randomChoices();
    await saving();
    console.log('-'.repeat(50));
    console.log(`  Passed: ${passed} ✅`);
    console.log(`  Failed: ${failed} ${failed ? '❌' : ''}`);
    process.exit(failed ? 1 : 0);
})();
