/**
 * playback-rules.e2e.js - what the player promises: the music does not end by itself, Pause and Stop mean
 * silence, and the song shown, the row marked and the song heard are one and the same.
 *
 * Every case is a function that runs in the page, in a browser context of its own: cases that shared a page
 * disturbed each other. Several browsers work through the list at once, each as a user of its own, as the
 * queue belongs to the user. A case with a page load in it is a list of functions. S1, P1, L1 and so on are the
 * names the faults have in the review of 2026-12-23.
 */

const puppeteer = require('puppeteer');
process.setMaxListeners(0);
const TestHelper = require('../test-helper');
const test = new TestHelper();

const URL = process.env.TEST_URL;
const BROWSERS = Number(process.env.RULES_BROWSERS || 6);

/** What a case can use. Runs in the page. */
const scope = `
const { audioController: ac, player } = await import('/stores/player-store.js');
const { profile } = await import('/profile.js');
const s = player.state, [A, B, C, D, E, F, G] = songs;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nm = (u) => { const i = songs.findIndex((x) => u && u.includes(x.uuid)); return i < 0 ? '-' : 'ABCDEFG'[i]; };
const on = (el) => !el.paused && !el.ended;
/** How loud an element is: 0 as long as it has nothing to give. */
const loud = (el) => !on(el) || el.readyState < 3 ? 0
    : Math.round(100 * el.volume * (ac._dualPipelineActive ? ac._fadeGains[ac._audioElements.indexOf(el)].gain.value : 1)) / 100;
const fading = () => !!ac._out?.fade;
const now = () => 'shown ' + nm(s.currentSong?.uuid) + ' at ' + s.queueIndex + ' of ' + s.queue.map((x) => nm(x.uuid)).join('') + ', heard ' + nm(ac.audio.src)
    + (on(ac.audio) ? ' at ' + loud(ac.audio) : ' stopped') + ' ' + ac.audio.currentTime.toFixed(1) + ' s'
    + (on(ac.preloadAudio) ? ', and ' + nm(ac.preloadAudio.src) + ' at ' + loud(ac.preloadAudio) : '') + (s.isPlaying ? '' : ', shows paused') + (s.error ? ', error: ' + s.error : '');
const is = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(what + ': ' + JSON.stringify(got) + ', not ' + JSON.stringify(want) + ' (' + now() + ')'); };
const until = async (what, f, ms = 8000) => {
    for (const end = performance.now() + ms; performance.now() < end; await wait(20)) if (f()) return;
    throw new Error(what + ': never (' + now() + ')');
};
/** The song plays, alone and at its own volume, and it is the one that is shown and marked. */
const plays = async (song, ms = 8000) => {
    let good = 0, at = -1, why;
    for (const end = performance.now() + ms; good < 4; await wait(100)) {
        if (performance.now() > end) throw new Error(nm(song.uuid) + ' should play, but ' + why + ' (' + now() + ')');
        const { audio } = ac;
        why = s.currentSong?.uuid !== song.uuid ? 'it is not shown' : !audio.src.includes(song.uuid) ? 'another one is on the element'
            : !on(audio) ? 'nothing plays' : audio.currentTime === at ? 'it stands still' : loud(audio) < 0.99 ? 'it is not at its own volume'
            : on(ac.preloadAudio) ? 'another one plays as well' : !s.isPlaying ? 'it is shown as paused'
            : s.queue.some((x) => x.uuid === song.uuid) && s.queue[s.queueIndex]?.uuid !== song.uuid ? 'another row is marked' : null;
        at = audio.currentTime;
        good = why ? 0 : good + 1;
    }
};
/** Nothing is heard for so long, beginning shortly after now, and the player shows it. */
const silent = async (ms) => {
    await wait(150);
    for (const end = performance.now() + ms; performance.now() < end; await wait(30)) {
        if (on(ac.audio) || on(ac.preloadAudio)) throw new Error('it should be silent (' + now() + ')');
        if (s.isPlaying) throw new Error('it is silent and shows that it plays (' + now() + ')');
    }
};
// How the server gives a song: mode[uuid] = 'slow2500' (ms), 'gone' or 'stall'. The browser shares what it has
// of an address between elements, so every load has one of its own.
const mode = {};
let loads = 0;
const audioUrl = profile.endpoints.audioUrl;
profile.endpoints.audioUrl = (id, ...rest) => { const u = audioUrl(id, ...rest); return u + (u.includes('?') ? '&' : '?') + 'as=' + (mode[id] || 'ok') + '&load=' + loads++; };
/** Hold requests whose body matches, until the returned function is called. */
const hold = (what) => {
    const real = window.fetch;
    let letGo;
    const free = new Promise((r) => { letGo = r; });
    window.fetch = async (url, options) => { if (what.test(options?.body || '')) await free; return real(url, options); };
    return () => { window.fetch = real; letGo(); };
};
/** The page as on a phone (or not), in the hand or put away. */
const on_a = (device, visibility) => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => device === 'phone' ? 'Mozilla/5.0 (Linux; Android 16) Mobile' : 'Mozilla/5.0 (X11; Linux x86_64)' });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    document.dispatchEvent(new Event('visibilitychange'));
};
/** What another device does. */
const elsewhere = (method, kwargs) => window.fetch('/api/', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, args: [], kwargs, version: 2 }) }).then((r) => r.json());
const playlist = async (list) => {
    const { id } = (await elsewhere('playlists_create', { name: 'rules ' + Math.random() })).result;
    await elsewhere('playlists_add_songs', { playlist_id: id, song_uuids: list.map((x) => x.uuid) });
    return id;
};
/** A new queue that plays its first song, with a crossfade of so many seconds. */
const go = async (list, crossfade = 0) => {
    await player.setShuffle(false);
    await player.setRepeatMode('none');
    s.scaEnabled = false;
    await ac.setCrossfadeEnabled(crossfade > 0);
    if (crossfade) ac.setCrossfadeDuration(crossfade);
    await player.clearQueue();
    await ac.addToQueue(list, true);
    await until('the first song', () => ac.audio.currentTime > 0.2 && ac.audio.duration > 0);
};
const preloaded = () => until('the preload', () => ac.preloadedSong && ac.preloadAudio.readyState >= 3);
/** So many seconds before the song's end. */
const end = (x) => { ac.audio.currentTime = ac.audio.duration - x; };
const heard = (song) => until(nm(song.uuid) + ' is heard', () => ac.audio.src.includes(song.uuid) && on(ac.audio) && ac.audio.currentTime > 0.1);
/** The fade to B, after its start. */
const fadeToB = async (seconds) => { end(seconds + 0.2); await heard(B); is(fading(), true, 'it fades'); };
/** The longest time, in ms, with nothing to hear. Call the result to stop and get it. */
const gap = () => {
    let since = 0, most = 0;
    const timer = setInterval(() => {
        if (ac._audioElements.some(loud)) since = 0;
        else { since ||= performance.now(); most = Math.max(most, performance.now() - since); }
    }, 10);
    return () => { clearInterval(timer); return Math.round(most); };
};
const offline = await import('/offline/offline-api.js'), db = await import('/offline/offline-db.js'), sync = await import('/offline/sync-manager.js');
const { default: network, setFavoritesPlaylistId } = await import('/offline/offline-store.js');
const letters = (rows) => rows.map((x) => nm(x.uuid)).join('');
/** The queue as the server has it. */
const server = async () => (await elsewhere('queue_list', { limit: 100 })).result;
/** On the screen, in the stored copy, and on the server. */
const everywhere = async () => [letters(s.queue), letters((await db.getQueueCache()).items), letters((await server()).items)];
/** Without a connection. */
const unplugged = async (f) => { network.state.isOnline = false; try { return await f(); } finally { network.state.isOnline = true; } };
/** The server does the next thing that matches, and its answer is lost, or is an error status. */
const lose = (what, status) => {
    const real = window.fetch;
    window.fetch = async (url, options) => {
        const answer = await real(url, options);
        if (!what.test(options?.body || '')) return answer;
        window.fetch = real;
        if (!status) throw new TypeError('Failed to fetch');
        return new Response('', { status });
    };
};
/** The answer to the next request that matches is held until letGo(). answered: the server has done it. */
const late = (what) => {
    const real = window.fetch;
    let letGo, came, first = true;
    const free = new Promise((r) => { letGo = r; }), answered = new Promise((r) => { came = r; });
    window.fetch = async (url, options) => {
        const mine = first && what.test(options?.body || '');
        if (mine) first = false;
        const answer = await real(url, options);
        if (mine) { came(); await free; }
        return answer;
    };
    return { answered, letGo: () => { window.fetch = real; letGo(); } };
};
/** Nothing more can be stored on this device, in the stores that match: the transaction is aborted. */
const fullDisk = async (f, stores = /./) => {
    const of = IDBObjectStore.prototype, { put, add } = of;
    for (const [name, real] of [['put', put], ['add', add]]) {
        of[name] = function (...args) { const request = real.apply(this, args); if (stores.test(this.name)) this.transaction.abort(); return request; };
    }
    try { return await f(); } finally { Object.assign(of, { put, add }); }
};
/** The song that comes next by itself. */
const next = () => nm(s.queue[ac._peekAutoNextIndex()]?.uuid);
const favorites = async () => {
    const find = async () => (await elsewhere('playlists_list', {})).result.items.find((p) => p.name === 'Favorites')?.id;
    const id = await find() ?? (await elsewhere('playlists_create', { name: 'Favorites' }), await find());
    await elsewhere('playlists_remove_song', { playlist_id: id, song_uuid: B.uuid });  // the user has other cases too
    await setFavoritesPlaylistId(id);
    return id;
};
const songsOf = async (id) => { const { items, songs } = (await elsewhere('playlists_get_songs', { playlist_id: id })).result; return letters(items || songs || []); };
/** The stored offline copies' lookup of one song: held, or failing. */
const lookup = (song, act) => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) { if (key === song.uuid) act(); return get.call(this, key); };
    return () => { IDBObjectStore.prototype.get = get; };
};
`;

const cases = {
    // ---- a fade, and what comes between

    'S1 Next during a fade: the new song is heard': async () => {
        await go([A, B, C, D], 3);
        await fadeToB(3);
        await wait(500);
        player.next();
        await wait(3500);  // past the end of the fade that was
        await plays(C);
    },
    'S2 the audio is rebuilt while the next song loads, and the old one ends': async () => {
        mode[B.uuid] = 'slow5000';
        await go([A, B, C], 2);
        end(2.1);
        await until('the fade', fading);
        await wait(200);
        ac.switchLatencyMode('interactive', true);
        await plays(B, 12000);
    },
    'S3 paused, then a seek into the last seconds: nothing starts': async () => {
        await go([A, B, C], 4);
        player.pause();
        end(2.5);
        await silent(3000);
        is(nm(s.currentSong.uuid), 'A', 'shown');
    },
    'S4 Next just before a fade, a slow server: one song further, not two': async () => {
        await go([A, B, C, D], 3);
        const letGo = hold(/"queue_set_index"/);
        end(3.4);
        player.next();
        await wait(1200);
        letGo();
        await wait(1500);
        await plays(B);
        is(s.queueIndex, 1, 'the marked row');
    },
    'N1 the new song ends during its own fade': async () => {
        await go([A, B, C, D], 4);
        await fadeToB(4);
        await wait(400);
        end(0.4);
        await plays(C);
    },
    'N2 the system pauses the new song during a fade: both are silent': async () => {
        await go([A, B, C, D], 4);
        await fadeToB(4);
        await wait(400);
        ac.audio.pause();
        await silent(3000);
    },
    'N3 Stop during a fade: both are silent': async () => {
        await go([A, B, C, D], 4);
        await fadeToB(4);
        await wait(400);
        player.stop();
        await silent(1500);
        is(s.currentSong, null, 'shown');
    },
    'N4 crossfade is switched off while the next song loads, and the old one has ended': async () => {
        mode[B.uuid] = 'slow6000';
        await go([A, B, C], 2);
        end(2.1);
        await until('the fade', fading);
        await wait(2600);
        ac.setCrossfadeEnabled(false);
        await plays(B, 10000);
    },
    'N5 crossfade on, a seek into the last second: one element always plays': async () => {
        await go([A, B, C], 3);
        await preloaded();
        const elements = [...ac._audioElements];
        let dead = 0;
        for (const el of elements) for (const type of ['pause', 'ended', 'play']) el.addEventListener(type, () => { if (!elements.some(on)) dead++; });
        end(0.9);
        await plays(B);
        is(dead, 0, 'events with both stopped');
    },
    'P7 Previous while a fade loads, and the old song has just ended': async () => {
        mode[B.uuid] = 'slow9000';
        await go([A, B], 2);
        end(1.9);
        await until('the fade', fading);
        await wait(2300);
        player.previous();
        await plays(A, 5000);
    },
    'P8 a crossfade of one second': async () => {
        await go([A, B, C], 1);
        await preloaded();
        end(2);
        await until('the fade', fading, 4000);
        await plays(B);
    },
    'P9 a fade takes the preloaded song and does not load it again': async () => {
        await go([A, B, C], 2);
        await preloaded();
        mode[B.uuid] = 'slow2500';
        const stop = gap();
        end(2.2);
        await plays(B);
        const longest = stop();
        if (longest > 150) throw new Error(`nothing played for ${longest} ms`);
    },
    'P10 leaving the temporary queue during a fade': async () => {
        await go([A, B]);
        await player.enterTempQueueMode();
        await go([C, A, B], 4);
        end(4.2);
        await heard(A);
        await wait(500);
        await player.exitTempQueueMode();
        await silent(1500);
        is(s.error, null, 'error');
        await player.resume();
        await plays(A);
    },

    // ---- Pause, Stop, and who may end them

    'S8 Next, then Pause at once: the next song is shown, and silent': async () => {
        await go([A, B, C]);
        player.next();
        await Promise.resolve();
        player.pause();
        await silent(1500);
        is(nm(s.currentSong.uuid), 'B', 'shown');
        await player.resume();
        await plays(B);
    },
    'S7 a second rebuild waits when Play is pressed': async () => {
        await go([A, B, C]);
        player.pause();
        await wait(200);
        ac.switchLatencyMode('interactive', true);
        await wait(0);
        ac.switchLatencyMode('playback', true);
        player.play(B);
        await plays(B);
        is(s.error, null, 'error');
    },
    'L4 Play during a rebuild, then Stop': async () => {
        await go([A, B, C]);
        player.pause();
        ac._pipelineRebuild = wait(900);
        const resumed = player.resume();
        await wait(250);
        player.stop();
        await resumed;
        ac._pipelineRebuild = null;
        await silent(1200);
    },
    'L5 Pause while a song loads, then the system gives the sound back': async () => {
        mode[B.uuid] = 'slow2000';
        await go([A, B, C]);
        player.next();
        await wait(300);
        player.pause();
        await wait(2500);
        ac.audio.play().catch(() => {});
        await silent(1000);
        is(s.error, null, 'error');
    },
    'after a call the system gives the sound back: the music goes on, and so does the next song': async () => {
        await go([A, B, C]);
        await preloaded();
        ac.audio.pause();
        await silent(500);
        ac.audio.play();
        await plays(A);
        end(1.5);
        await plays(B);
    },
    'after a Pause of the user\'s own the system can not start it': async () => {
        await go([A, B, C]);
        player.pause();
        await wait(300);
        ac.audio.play().catch(() => {});
        await silent(1000);
    },
    'P4 Clear, then Play: the cleared song stays silent': async () => {
        await go([A]);
        await player.clearQueue();
        await wait(200);
        player.resume();
        await silent(1000);
    },
    'P6 the sleep timer runs out as a song ends: Play goes on with the next one': async () => {
        await go([A, B, C, D]);
        await preloaded();
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        s.sleepTimerEndTime = Date.now();
        end(1.5);
        await wait(2500);
        await silent(500);
        delete document.visibilityState;
        s.sleepTimerEndTime = null;
        player.resume();
        await plays(B);
    },

    // ---- a server that is slow, silent or broken

    'S9 the server never answers queue_set_index: a row, Next, Previous': async () => {
        await go([A, B, C, D]);
        hold(/"queue_set_index"/);
        player.playAtIndex(2);
        await plays(C, 3000);
        player.next();
        await plays(D, 3000);
        player.previous();
        await plays(C, 3000);
    },
    'P13 the lookup of a downloaded copy fails at the end of a song': async () => {
        await go([A, B, C]);
        ac.preloadedSong = null;
        ac._preloadingUuid = B.uuid;
        lookup(B, () => { throw new DOMException('no', 'UnknownError'); });
        end(2);
        await plays(B);
    },

    // ---- the guard: a song that comes round

    'the end of the queue does not loop': async () => {
        await go([A, B]);
        player.playAtIndex(1);
        await plays(B);
        end(1.5);
        await wait(2000);
        await silent(1500);
    },
    'no old song loops once the new one is heard': async () => {
        await go([A, B, C]);
        await preloaded();
        end(1);
        await plays(B);
        is([ac.audio.loop, ac.preloadAudio.loop], [false, false], 'loops');
    },
    'L1 the next song is 6 s late, as a plain song: how loud on a phone that is put away': async () => {
        on_a('phone', 'hidden');
        player.setVolume(1);
        mode[B.uuid] = 'slow10000';
        await go([A, B, C], 0);
        is(ac._dualPipelineActive, false, 'Web Audio');
        const heardAt = [], begun = performance.now();
        let paused = false;
        end(1);
        await until('the seek', () => loud(ac.audio));
        while (nm(ac.audio.src) !== 'B' || ac.audio.currentTime < 2.5) {
            if (performance.now() - begun > 16000) throw new Error('B never comes: ' + now());
            const v = Object.fromEntries(ac._audioElements.map((el) => [nm(el.src), loud(el)]));
            heardAt.push([Math.round(performance.now() - begun), v.A ?? 0, v.B ?? 0]);
            await wait(100);
        }
        const mute = heardAt.filter(([, a, b]) => !a && !b);
        is(mute.length, 0, 'moments of silence');
        const quiet = heardAt.filter(([, a, b]) => !b && a === 0.05).length, late = heardAt.filter(([, , b]) => !b).length;
        is(heardAt[0].slice(1), [1, 0], 'at first');
        is(quiet > 20 && heardAt.filter(([, a, b]) => !b && a !== 1 && a !== 0.05).length <= 1, true, 'then the old one at 0.05: ' + quiet + ' of ' + late);
        await plays(B);
    },
    'L1 the next song is 6 s late, through Web Audio: how loud on a phone that is put away': async () => {
        on_a('phone', 'hidden');
        await ac._ensureAudioPipeline();
        player.setVolume(1);
        mode[B.uuid] = 'slow10000';
        await go([A, B, C], 0);
        is(ac._dualPipelineActive, true, 'Web Audio');
        const heardAt = [], begun = performance.now();
        let paused = false;
        end(1);
        await until('the seek', () => loud(ac.audio));
        while (nm(ac.audio.src) !== 'B' || ac.audio.currentTime < 2.5) {
            if (performance.now() - begun > 16000) throw new Error('B never comes: ' + now());
            const v = Object.fromEntries(ac._audioElements.map((el) => [nm(el.src), loud(el)]));
            heardAt.push([Math.round(performance.now() - begun), v.A ?? 0, v.B ?? 0]);
            await wait(100);
        }
        // Its step from the end to the start takes under 20 ms, and a sample can fall on it
        const mute = heardAt.map(([, a, b]) => !a && !b);
        is(mute.filter(Boolean).length <= 1, true, 'moments of silence: ' + mute.filter(Boolean).length);
        const quiet = heardAt.filter(([, a, b]) => !b && a === 0.05).length, late = heardAt.filter(([, , b]) => !b).length;
        is(heardAt[0].slice(1), [1, 0], 'at first');
        is(quiet > 20 && heardAt.filter(([, a, b]) => !b && a !== 1 && a !== 0.05).length <= 1, true, 'then the old one at 0.05: ' + quiet + ' of ' + late);
        await plays(B);
    },
    'L1 the next song is 6 s late, with crossfade: how loud on a phone that is put away': async () => {
        on_a('phone', 'hidden');
        player.setVolume(1);
        mode[B.uuid] = 'slow10000';
        await go([A, B, C], 3);
        is(ac._dualPipelineActive, true, 'Web Audio');
        const heardAt = [], begun = performance.now();
        let paused = false;
        end(4);
        await until('the seek', () => loud(ac.audio));
        while (nm(ac.audio.src) !== 'B' || ac.audio.currentTime < 2.5) {
            if (performance.now() - begun > 16000) throw new Error('B never comes: ' + now());
            const v = Object.fromEntries(ac._audioElements.map((el) => [nm(el.src), loud(el)]));
            heardAt.push([Math.round(performance.now() - begun), v.A ?? 0, v.B ?? 0]);
            await wait(100);
        }
        const mute = heardAt.filter(([, a, b]) => !a && !b);
        is(mute.length, 0, 'moments of silence');
        const quiet = heardAt.filter(([, a, b]) => !b && a === 0.05).length, late = heardAt.filter(([, , b]) => !b).length;
        is(heardAt[0].slice(1), [1, 0], 'at first');
        is(quiet > 20 && heardAt.filter(([, a, b]) => !b && a !== 1 && a !== 0.05).length <= 1, true, 'then the old one at 0.05: ' + quiet + ' of ' + late);
        await plays(B);
    },
    'L1 the next song is 6 s late, with Pause and Play in between: how loud on a phone that is put away': async () => {
        on_a('phone', 'hidden');
        player.setVolume(1);
        mode[B.uuid] = 'slow10000';
        await go([A, B, C], 0);
        is(ac._dualPipelineActive, false, 'Web Audio');
        const heardAt = [], begun = performance.now();
        let paused = false;
        end(1);
        await until('the seek', () => loud(ac.audio));
        while (nm(ac.audio.src) !== 'B' || ac.audio.currentTime < 2.5) {
            if (performance.now() - begun > 16000) throw new Error('B never comes: ' + now());
            if (!paused && performance.now() - begun > 3500) { paused = true; player.pause(); await silent(400); player.resume(); await wait(300); }
            const v = Object.fromEntries(ac._audioElements.map((el) => [nm(el.src), loud(el)]));
            heardAt.push([Math.round(performance.now() - begun), v.A ?? 0, v.B ?? 0]);
            await wait(100);
        }
        const mute = heardAt.filter(([, a, b]) => !a && !b);
        is(mute.length, 0, 'moments of silence');
        const quiet = heardAt.filter(([, a, b]) => !b && a === 0.05).length, late = heardAt.filter(([, , b]) => !b).length;
        is(heardAt[0].slice(1), [1, 0], 'at first');
        is(quiet > 20 && heardAt.filter(([, a, b]) => !b && a !== 1 && a !== 0.05).length <= 1, true, 'then the old one at 0.05: ' + quiet + ' of ' + late);
        await plays(B);
    },

    'the next song is late: nothing is heard until it comes, but on a phone that is put away the old one, at 0.05': async () => {
        player.setVolume(1);
        for (const dual of [false, true]) {
            if (dual) await ac._ensureAudioPipeline();
            mode[B.uuid] = 'slow9000';
            on_a('desktop', 'visible');
            await go([A, B, C], 0);
            is(ac._dualPipelineActive, dual, 'Web Audio');
            const a = ac.audio;
            is(loud(a), 1, 'as it plays');
            end(1);
            await until('it comes round', () => a._over);
            for (const [device, visibility, level] of [['desktop', 'visible', 0], ['desktop', 'hidden', 0], ['phone', 'visible', 0], ['phone', 'hidden', 0.05], ['phone', 'visible', 0], ['phone', 'hidden', 0.05]]) {
                on_a(device, visibility);
                is([on(a), loud(a)], [true, level], device + ', ' + visibility + (dual ? ', Web Audio' : ''));
                await wait(300);  // some timeupdates
                is([on(a), loud(a)], [true, level], device + ', ' + visibility + (dual ? ', Web Audio' : '') + ', later');
            }
            on_a('desktop', 'visible');
            await plays(B, 12000);
        }
    },
    'Next, and the next song is late: the old one is silent at once, but not on a phone that is put away': async () => {
        player.setVolume(1);
        for (const [device, visibility, level] of [['desktop', 'hidden', 0], ['phone', 'visible', 0], ['phone', 'hidden', 0.05]]) {
            mode[B.uuid] = 'slow2500';
            on_a(device, visibility);
            await go([A, B, C], 0);
            const a = ac.audio;
            void player.next();
            await wait(700);
            is([nm(s.currentSong.uuid), loud(a)], ['B', level], device + ', ' + visibility);
            await plays(B);
        }
    },

    'the last song stalls, then Pause and Play: the song before it stays silent': async () => {
        await go([A, B]);
        await preloaded();
        end(1);
        await plays(B);
        await wait(700);
        Object.defineProperty(ac.audio, 'readyState', { configurable: true, get: () => 2 });
        player.pause();
        await wait(200);
        player.resume();
        await wait(300);
        is(on(ac.preloadAudio), false, 'A plays');
        delete ac.audio.readyState;
        await plays(B);
    },

    // ---- history

    'history: one entry and one update for each song that has played': async () => {
        const calls = [], real = window.fetch;
        window.fetch = (url, options) => {
            const [, what] = /"method":"history_(record|update)"/.exec(options?.body || '') || [];
            if (what) { const k = JSON.parse(options.body).kwargs; calls.push(what + (k.song_uuid ? ' ' + nm(k.song_uuid) : '') + (k.skipped ? ' skipped' : '')); }
            return real(url, options);
        };
        const got = {};
        for (const [name, crossfade, late, one] of [['plain', 0, 0], ['crossfade', 2, 0], ['late', 0, 3000], ['late crossfade', 2, 3000], ['repeat one', 0, 0, true]]) {
            delete mode[B.uuid];
            await go([A, B, C], crossfade);
            if (late) { mode[B.uuid] = 'slow' + late; ac.preloadedSong = null; }
            if (one) await player.setRepeatMode('one');
            await wait(700);
            calls.length = 0;
            end(crossfade + 1.5);
            await wait(3500 + late + crossfade * 1000);
            got[name] = calls.join(', ');
        }
        const next = 'update, record B';
        is(got, { plain: next, crossfade: next, late: next, 'late crossfade': next, 'repeat one': 'update, record A' }, 'requests at the end of A');
    },
    'history: an advance that fails is tried again, and the song is recorded once': async () => {
        await go([A, B, C]);
        await wait(600);
        const calls = [], real = window.fetch, name = ac._playNow ? '_playNow' : 'play', playNow = ac[name];
        window.fetch = (url, options) => { const [, what] = /"method":"history_(record|update)"/.exec(options?.body || '') || []; if (what) calls.push(what); return real(url, options); };
        let tries = 0;
        ac[name] = function (...args) { if (tries++ < 3) throw new Error('made to fail'); return playNow.apply(this, args); };
        const swallow = (e) => { if (/made to fail/.test(e.reason?.message)) e.preventDefault(); };
        window.addEventListener('unhandledrejection', swallow);
        end(1.5);
        await until('the fourth try', () => tries > 3);
        await plays(B);
        is(calls.join(), 'update,record', 'requests');
    },

    // ---- the queue moves, by this device or by another

    'S5 a row is removed during a fade: the playing song stays marked': async () => {
        await go([A, B, C, D], 4);
        await wait(300);
        await fadeToB(4);
        await player.removeFromQueue(2);
        await wait(150);
        is(nm(s.queue[s.queueIndex].uuid), 'B', 'the marked row');
        await plays(B);
    },
    'S5 a row before the playing one has gone elsewhere, then a song is added': async () => {
        await go([A, B, C]);
        player.playAtIndex(1);
        await plays(B);
        await elsewhere('queue_remove', { items: [{ position: 0, uuid: A.uuid }] });
        await player.addToQueue(D);
        is(s.queue.map((x) => nm(x.uuid)).join(''), 'BCD', 'the queue');
        is(nm(s.queue[s.queueIndex].uuid), 'B', 'the marked row');
    },
    'S6 paused, another device moves on: that song is shown, and played': async () => {
        await go([A, B, C, D]);
        player.pause();
        await wait(400);
        await elsewhere('queue_set_index', { index: 2, device_id: 'other', seq: 1 });
        await ac._refreshQueueOnFocus();
        is(nm(s.currentSong.uuid), 'C', 'shown');
        await silent(300);
        await player.resume();
        await plays(C);
    },
    'paused: an answer asked for before Next and Pause does not take this song away': async () => {
        await go([A, B, C]);
        await preloaded();
        await elsewhere('queue_set_index', { index: 0, device_id: 'other', seq: 1 });
        const real = window.fetch;
        let letGo;
        window.fetch = async (url, options) => { const answer = await real(url, options); if (/"queue_list"/.test(options?.body || '')) await new Promise((r) => { letGo = r; }); return answer; };
        const read = ac._refreshQueueOnFocus();
        await until('the read', () => letGo);
        player.next();
        await wait(50);
        player.pause();
        await wait(600);
        letGo();
        await read;
        is(nm(s.currentSong.uuid), 'B', 'shown');
        window.fetch = real;
        await player.resume();
        await plays(B);
    },
    'paused: a read waits for the row that is being saved': async () => {
        await go([A, B, C]);
        await preloaded();
        await elsewhere('queue_set_index', { index: 0, device_id: 'other', seq: 1 });
        const letGo = hold(/"queue_set_index"/);
        player.next();
        await wait(50);
        player.pause();
        const read = ac._refreshQueueOnFocus();
        await wait(500);
        letGo();
        await read;
        is(nm(s.currentSong.uuid), 'B', 'shown');
        await player.resume();
        await plays(B);
    },
    'paused, and the song on show is removed: the next one is shown, and played': async () => {
        await go([A, B, C]);
        player.pause();
        await wait(200);
        await player.removeFromQueue(0);
        await wait(300);
        is(nm(s.currentSong?.uuid), 'B', 'shown');
        await player.resume();
        await plays(B);
    },
    'L2 paused, its song is no longer in the queue, another one is added: it stays': async () => {
        await go([A, B, C]);
        await player.removeFromQueue(0);
        await wait(300);
        player.pause();
        await wait(200);
        await player.addToQueue(D);
        await wait(300);
        is(nm(s.currentSong?.uuid), 'A', 'shown');
        await player.resume();
        await until('A goes on', () => on(ac.audio) && ac.audio.src.includes(A.uuid));
    },
    'P2 the playing song is removed, one is left after it: that one is next': async () => {
        await go([A, B, C]);
        player.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        await wait(300);
        end(1.5);
        await plays(C);
    },
    'P2 the playing song is removed, and was the last: nothing follows': async () => {
        await go([A, B]);
        player.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        await wait(300);
        end(1.5);
        await wait(2000);
        await silent(1000);
    },
    'P2 another device replaces the queue while this one plays: its first song is next': async () => {
        await go([A, B]);
        await elsewhere('queue_add', { song_uuids: [E.uuid, F.uuid], replace: true });
        await ac.refreshQueue();
        end(1.5);
        await plays(E);
    },

    // ---- songs that will not load, and requests that take their time

    'P1 the next song will not load: the one after it plays': async () => {
        mode[B.uuid] = 'gone';
        await go([A, B, C]);
        await wait(500);
        end(2);
        await plays(C);
    },
    'P1 the same with crossfade': async () => {
        mode[B.uuid] = 'gone';
        await go([A, B, C], 3);
        await wait(500);
        end(4);
        await plays(C, 12000);
    },
    'P1 a row that will not load': async () => {
        mode[B.uuid] = 'gone';
        await go([A, B, C]);
        player.playAtIndex(1);
        await plays(C);
    },
    'P3 the stream breaks while paused: nothing starts': async () => {
        await go([A, B, C]);
        player.pause();
        await wait(300);
        ac.audio.dispatchEvent(new Event('error'));
        await silent(1500);
        is(nm(s.currentSong.uuid), 'A', 'shown');
    },
    'P5 the radio\'s refill gets no answer: the next song plays': async () => {
        await go([A, B, C]);
        s.scaEnabled = true;
        ac._populateScaQueue = () => new Promise(() => {});
        player.next();
        await plays(B);
        end(1.5);
        await plays(C);
    },
    'P12 after a page load Play, then Next while it loads: the second song starts at its beginning': [async () => {
        await go([A, B]);
        ac.seek(12);
        await wait(300);
        player.pause();
        await wait(300);
    }, async () => {
        mode[A.uuid] = 'slow1200';
        player.resume();
        await wait(300);
        player.next();
        await wait(1500);
        await plays(B);
        is(ac.audio.currentTime < 6, true, `B at ${ac.audio.currentTime.toFixed(1)} s, not at the place A had`);
    }],

    // ---- a press that first asks the server

    'P11 Pause while the server is asked: what was asked for is shown, and silent': async () => {
        const list = await playlist([E, F]);
        const wrong = [];
        for (const [name, request, press] of [
            ['Play Now', 'queue.add', () => player.addToQueue(D, true)],
            ['Play All by filter', 'queue_add_by_filter', () => player.addByFilter({ artist: C.artist, album: C.album }, { replace: true })],
            ['Play All of a folder', 'queue_add_by_path', () => player.addByPath(C.file.split('/').slice(0, -1).join('/'), { replace: true })],
            ['Play All of a playlist', 'queue_add_by_playlist', () => player.addByPlaylist(list, false, { replace: true })],
            ['the radio', 'radio_start', () => player.startRadio(D.uuid)],
            ['the radio from the queue', 'sca_start_from_queue', () => player.startScaFromQueue()],
            ['the radio from a playlist', 'sca_start_from_playlist', () => player.startScaFromPlaylist(list)],
        ]) {
            await go([A, B]);
            const letGo = hold(new RegExp('"' + request + '"'));
            const pressed = press();
            await wait(200);
            player.pause();
            letGo();
            await pressed;
            await silent(700).catch((e) => wrong.push(name + ': ' + e.message));
            if (!s.currentSong || s.currentSong.uuid !== s.queue[s.queueIndex]?.uuid || !/from the queue/.test(name) && nm(s.currentSong.uuid) === 'A') wrong.push(name + ': its song is not shown');
        }
        is(wrong, [], 'not silent');
    },
    'L3 the next song is late, and Play Next is pressed: the old one goes on, on a phone that is put away': async () => {
        on_a('phone', 'hidden');
        mode[B.uuid] = 'slow9000';
        await go([A, B, C]);
        end(2);
        await wait(3500);
        await player.playNext(D);
        const stop = gap();
        await wait(4000);
        const longest = stop();
        if (longest > 150) throw new Error(`nothing played for ${longest} ms`);
    },
    'L6 Play Now, then a row before the answer: the row plays on': async () => {
        await go([A, B, C]);
        const letGo = hold(/"queue.add"/);
        const pressed = player.addToQueue(D, true);
        await wait(200);
        player.playAtIndex(1);
        await plays(B);
        letGo();
        await pressed;
        await wait(700);
        await plays(B);
        is(s.queue.map((x) => nm(x.uuid)).join(''), 'ABCD', 'the queue');
    },
    'L6 Play All, then Next before the answer: Next\'s song plays, and the new queue follows it': async () => {
        await go([A, B, C]);
        const list = await playlist([E, F]);
        const letGo = hold(/"queue_add_by_playlist"/);
        const pressed = player.addByPlaylist(list, false, { replace: true });
        await wait(200);
        player.next();
        await plays(B);
        letGo();
        await pressed;
        await wait(700);
        await plays(B);
        is(s.queue.map((x) => nm(x.uuid)).join(''), 'EF', 'the queue');
        end(1.5);
        await plays(E);
    },
    'L6 the radio, then a row before the answer: the row plays on': async () => {
        await go([A, B, C]);
        const letGo = hold(/"radio_start"/);
        const pressed = player.startRadio(D.uuid);
        await wait(200);
        player.playAtIndex(1);
        await plays(B);
        letGo();
        await pressed;
        await wait(700);
        await plays(B);
        is(s.scaEnabled, true, 'the radio is on');
    },
    'Play Now alone starts its song': async () => {
        await go([A, B, C]);
        await player.addToQueue(D, true);
        await plays(D);
    },
    'the radio from the temporary queue starts': async () => {
        await go([A, B, C]);
        await player.enterTempQueueMode();
        await go([D, E]);
        await player.startRadio(A.uuid);
        await plays(A);
        is(s.tempQueueMode, false, 'the temporary queue');
    },

    // ---- a change of the queue is made once, and to the song it was meant for

    'a move after another device removed a row moves the song that was dragged': async () => {
        await go([A, B, C, D]);
        await elsewhere('queue_remove', { items: [{ position: 0, uuid: A.uuid }] });
        await ac.reorderQueue(1, 0);
        is(letters((await server()).items), 'BCD', 'the queue');
    },
    'an Add whose answer is lost is made once': async () => {
        await go([A, B]);
        lose(/queue[._]add"/);
        await ac.addToQueue(C);
        network.state.isOnline = true;
        await sync.syncPendingWrites();
        is(letters((await server()).items), 'ABC', 'the queue');
    },
    'Play Now that was done but answered 502: it plays, and is there once': async () => {
        await go([A, B]);
        lose(/queue[._]add"/, 502);
        await ac.addToQueue(C, true);
        await plays(C);
        await wait(2500);  // the sync that follows
        is([letters((await server()).items), await db.getPendingWriteCount()], ['ABC', 0], 'the queue, and what waits');
    },
    'a sync whose answer is lost, then another Add: each song is there once': async () => {
        await go([A]);
        await unplugged(() => ac.addToQueue(B));
        lose(/"sync_commit"/);
        await sync.syncPendingWrites();
        await unplugged(() => ac.addToQueue(C));
        await sync.syncPendingWrites();
        is(letters((await server()).items), 'ABC', 'the queue');
    },

    // ---- a queue that was read before a change is old

    'back online: a queue read before an Add is neither shown nor stored': async () => {
        await go([A, B]);
        const list = late(/"queue_list"/);
        const read = sync.syncQueueState();
        await list.answered;
        await ac.addToQueue(C);
        list.letGo();
        await read;
        await wait(300);
        is(await everywhere(), ['ABC', 'ABC', 'ABC'], 'screen, stored, server');
    },
    'on focus: a queue read before an Add is neither shown nor stored': async () => {
        await go([A, B]);
        const list = late(/"queue_list"/);
        const read = ac.refreshQueue();
        await list.answered;
        await ac.addToQueue(C);
        list.letGo();
        await read;
        await wait(300);
        is(await everywhere(), ['ABC', 'ABC', 'ABC'], 'screen, stored, server');
    },

    // ---- a full disk stops nothing online

    'a full disk: Next tells the server which row plays': async () => {
        await go([A, B, C]);
        await preloaded();
        await fullDisk(async () => { await ac.next(); await wait(500); }, /queue-cache/);
        is([s.queueIndex, (await server()).queueIndex], [1, 1], 'screen, server');
    },
    'a full disk: a song for a playlist and a setting reach the server': async () => {
        await go([A]);
        const id = await playlist([B]), errors = [];
        await fullDisk(async () => {
            await offline.playlists.addSong(id, C.uuid).catch((e) => errors.push(e.name));
            await offline.preferences.set({ replayGainPreamp: 3 }).catch((e) => errors.push(e.name));
        });
        is([await songsOf(id), (await elsewhere('preferences_get', {})).result.replay_gain_preamp, errors], ['BC', 3, []], 'the playlist, the setting, errors');
    },
    'a full disk: a favourite reaches the server, and the heart is on': async () => {
        await go([A]);
        const id = await favorites();
        let error = null;
        await fullDisk(() => offline.playlists.addSong(id, B.uuid).catch((e) => { error = e.name; }));
        is([offline.isFavorite(B.uuid), await songsOf(id), error], [true, 'B', null], 'the heart, the server, the error');
    },
    'a full disk: what was done offline is sent, and is not sent again': async () => {
        await go([A, B]);
        await unplugged(() => ac.addToQueue(C));
        const { success } = await fullDisk(() => sync.syncPendingWrites());
        is([letters((await server()).items), success, (await db.getPendingWrites()).length], ['ABC', true, 0], 'the queue, success, what waits');
    },
    'a full disk, offline: the heart stays off, as nothing would remember it': async () => {
        await go([A]);
        const id = await favorites();
        let failed = false;
        await unplugged(() => fullDisk(() => offline.playlists.addSong(id, B.uuid).catch(() => { failed = true; }), /favorites/));
        is([offline.isFavorite(B.uuid), failed], [false, true], 'the heart, and that it failed');
    },

    // ---- offline

    'offline, a random sort with a song that is there twice: here and on the server the same row is marked': async () => {
        await go([A, B]);
        await elsewhere('queue_add', { song_uuids: [A.uuid, A.uuid, B.uuid], replace: true });
        await ac.refreshQueue();
        await ac.playAtIndex(0);
        await ac._indexSaved;
        const random = Math.random;
        Math.random = () => 0;
        const { queueIndex } = await unplugged(() => offline.queue.sort('random')).finally(() => { Math.random = random; });
        await sync.syncPendingWrites();
        is((await server()).queueIndex, queueIndex, 'the row on the server');
    },
    'offline, a row whose song is gone from the stored queue: the current row stays': async () => {
        await go([A, B, C]);
        await ac._indexSaved;
        const { queueIndex } = await unplugged(async () => { await offline.queue.setIndex(2, F.uuid); return offline.queue.list(); });
        is(queueIndex, 0, 'the row');
    },
    'what was done offline is sent when the app opens, not at the next loss of the connection': [async () => {
        await go([A, B]);
        await ac._indexSaved;
        await unplugged(async () => { await ac.clearQueue(); await wait(300); });
    }, async () => {
        const waiting = async () => (await db.getPendingWrites()).length;
        for (let i = 0; i < 40 && await waiting(); i++) await wait(200);
        is([letters((await server()).items), await waiting()], ['', 0], 'the queue, what waits');
        await ac.addToQueue(C);
        window.dispatchEvent(new Event('offline'));
        await wait(300);
        window.dispatchEvent(new Event('online'));
        await wait(3000);
        is(letters((await server()).items), 'C', 'the queue after the connection came back');
    }],

    // ---- the song on its way out

    'the volume at 0 while the next song is late: the old one is silent too': async () => {
        mode[B.uuid] = 'slow9000';
        await go([A, B, C]);
        void ac.next();
        await wait(500);
        player.setVolume(0);
        await wait(300);
        const { volume } = ac.preloadAudio;
        player.setVolume(1);
        is(volume, 0, 'the volume of the old one');
    },
    'crossfade is switched on while the next song is late, then Pause: silent': async () => {
        mode[B.uuid] = 'slow9000';
        await go([A, B, C]);
        await wait(300);
        void ac.next();
        await wait(500);
        const old = ac.preloadAudio;
        is(on(old), true, 'the old one plays');
        void ac.setCrossfadeEnabled(true);  // builds new elements
        await wait(700);
        player.pause();
        await silent(1500);
        is(old.paused, true, 'the element of before is silent');
    },
    'crossfade is switched off just before a fade: the song is not cut': async () => {
        await go([A, B, C], 10);
        await preloaded();
        const a = ac.audio;
        end(10.6);
        await until('the handoff is planned', () => ac._handoffTimer || fading(), 4000);
        await ac.setCrossfadeEnabled(false);
        await wait(1800);
        is(a.paused, false, 'the old one has stopped');
    },
    'the system starts the outgoing song after a Pause: silent': async () => {
        mode[B.uuid] = 'slow9000';
        await go([A, B, C]);
        const old = ac.audio;
        void ac.next();
        await wait(400);
        player.pause();
        await wait(300);
        old.play().catch(() => {});
        await silent(1500);
    },
    'paused, another device moves on, Play: the song before that does not come back': async () => {
        await go([A, B]);
        await preloaded();
        const first = ac.audio;
        end(1.2);
        await plays(B);
        await wait(700);
        player.pause();
        await elsewhere('queue_add', { song_uuids: [C.uuid], replace: true });
        mode[C.uuid] = 'slow3000';
        await ac.refreshQueue();
        let again = false;
        first.addEventListener('play', () => { again = true; }, { once: true });
        void player.resume();
        await wait(900);
        is([nm(s.currentSong.uuid), again], ['C', false], 'shown, and whether A plays');
        await plays(C);
    },
    'a row is chosen while a fade waits for its song: the old one goes quiet on a phone that is put away, else silent': async () => {
        on_a('phone', 'hidden');
        mode[B.uuid] = mode[C.uuid] = 'slow12000';
        await go([A, B, C], 10);
        const a = ac.audio;
        end(10.4);
        await until('the fade', fading, 4000);
        void ac.playAtIndex(2);
        await wait(1200);
        is(loud(a), 0.05, 'the old one');
        on_a('phone', 'visible');
        is(loud(a), 0, 'the old one, in the hand');
    },
    'Pause in the overlap of two songs, then the new one has to load: the old one stays away': async () => {
        await go([A, B, C]);
        await preloaded();
        const a = ac.audio;
        end(1.5);
        for (let i = 0; i < 800 && (ac.audio === a || ac.audio.currentTime < 0.08); i++) await wait(10);
        player.pause();
        const b = ac.audio;
        await wait(400);
        Object.defineProperty(b, 'readyState', { configurable: true, value: 2 });
        void player.resume();
        await wait(300);
        const { paused } = a;
        delete b.readyState;
        is(paused, true, 'the old one is silent');
    },
    'the radio\'s refill never answers, then a row: the queue goes on after it': async () => {
        await go([A, B]);
        s.scaEnabled = true;
        ac._populateScaQueue = () => new Promise(() => {});
        await ac.playAtIndex(1);
        await wait(400);
        void ac.next();
        await wait(300);
        await ac.playAtIndex(0);
        await wait(300);
        end(1.5);
        await plays(B);
    },
    'Play after a page load, to the end of the song: the next one plays': [async () => {
        await go([A, B, C]);
        await wait(500);
        player.pause();
        await wait(500);
    }, async () => {
        await player.resume();
        await wait(500);
        end(3);
        await wait(3500);
        await plays(B);
    }],

    // ---- Play, and the queue brings another song meanwhile

    'Play after a page load, and the queue moves on before the song is looked up': [async () => {
        await go([A, B]);
        player.pause();
        await wait(400);
    }, async () => {
        const items = [...s.queue], resumed = player.resume();
        ac._showQueue({ items, queueIndex: 1 }, offline.getCurrentQueueSeq());
        await resumed;
        await plays(B);
    }],
    'Play after a page load, and another device moves on while the song loads': [async () => {
        await go([A, B]);
        ac.seek(12);
        await wait(300);
        player.pause();
        await wait(1200);
    }, async () => {
        mode[A.uuid] = 'slow3000';
        void player.resume();
        await wait(700);
        ac._showQueue({ items: [...s.queue], queueIndex: 1 }, offline.getCurrentQueueSeq());
        await plays(B);
    }],

    // ---- history belongs to the song that is heard

    'history: Play Now, Pause before the answer, Play: that song has one entry': async () => {
        await go([A, B]);
        await wait(800);
        const calls = [], letGo = hold(/queue[._]add"/), real = window.fetch;
        window.fetch = (url, options) => { if (/"method":"history_record"/.test(options?.body || '')) calls.push(nm(JSON.parse(options.body).kwargs.song_uuid)); return real(url, options); };
        const pressed = ac.addToQueue(C, true);
        await wait(250);
        player.pause();
        await wait(300);
        const mine = window.fetch;
        letGo();
        window.fetch = mine;
        await pressed;
        await player.resume();
        await plays(C);
        await wait(300);
        is(calls, ['C'], 'entries');
    },
    'history: a stream that breaks during a pause is one listen': async () => {
        const calls = [], real = window.fetch;
        window.fetch = (url, options) => {
            const [, what] = /"method":"history_(record|update)"/.exec(options?.body || '') || [];
            if (what) calls.push(what === 'record' ? what + ' ' + nm(JSON.parse(options.body).kwargs.song_uuid) : what);
            return real(url, options);
        };
        await go([A, B]);
        await wait(800);
        player.pause();
        await wait(300);
        Object.defineProperty(ac.audio, 'error', { configurable: true, get() { delete this.error; return { code: 2 }; } });
        await player.resume();
        await wait(500);
        player.next();
        await plays(B);
        is(calls, ['record A', 'update', 'record B'], 'requests');
    },
    'a song whose details come late keeps their volume when it is on its way out': async () => {
        await go([A, B], 5);
        await preloaded();
        Object.assign(s, { replayGainMode: 'track', replayGainPreamp: 0, replayGainFallback: -6 });
        await ac.play({ uuid: A.uuid, type: A.type });
        await wait(400);
        ac._handleQueueRestored({ items: [{ ...A, replay_gain_track: -18 }, B], queueIndex: 0 });
        await wait(500);
        const { gain } = ac._replayGainNodes[ac._primaryIndex], playing = gain.value;
        await ac.next({ userInitiated: false });
        await wait(300);
        is([+playing.toFixed(3), +gain.value.toFixed(3)], [0.126, 0.126], 'its gain, playing and on its way out');
    },

    // ---- which row is marked, and what comes next

    'the last song is removed while it plays, and one is added: that one follows': async () => {
        await go([A, B, C]);
        await player.removeFromQueue(2);
        await ac.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        await player.addToQueue(C);
        end(1.5);
        await plays(C);
    },
    'the last song is removed while it plays, one is added and one sorted in: the added one follows': async () => {
        await go([A, B]);
        await ac.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        is(next(), '-', 'next, before');
        await player.addToQueue(C);
        await player.addToQueue(D);
        await ac.refreshQueue();
        is([letters(s.queue), next()], ['ACD', 'C'], 'the queue, and next');
    },
    'the first song is removed while it plays, then Play Next: that one follows': async () => {
        await go([A, B, C]);
        await player.removeFromQueue(0);
        await player.playNext(D);
        is([letters(s.queue), next()], ['DBC', 'D'], 'the queue, and next');
    },
    'the playing song is removed, then Play Next: that one follows': async () => {
        await go([A, B, C, D]);
        await ac.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        await player.playNext(E);
        is([letters(s.queue), next()], ['AECD', 'E'], 'the queue, and next');
    },
    'the playing song is removed, then two Play Next: the later one follows': async () => {
        await go([A, B, C]);
        await ac.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        await player.playNext(D);
        await player.playNext(E);
        await ac.refreshQueue();
        is([letters(s.queue), next()], ['AEDC', 'E'], 'the queue, and next');
    },
    'the playing song is removed, and rows are dragged above: the one after it still follows': async () => {
        await go([A, B, C, D, E, F]);
        await ac.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        await ac.reorderQueueBatch([2, 3], 0);
        is([letters(s.queue), next()], ['DEACF', 'C'], 'the queue, and next');
    },
    'the playing song is removed before its row is saved: the one after it follows': async () => {
        await go([A, B, C]);
        await ac._indexSaved;
        const letGo = hold(/"queue_set_index"/);
        await ac.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        letGo();
        await ac._indexSaved;
        await wait(300);
        await player.next();
        is(nm(s.currentSong.uuid), 'C', 'shown');
    },
    'the same, and a song is added before Next': async () => {
        await go([A, B, C]);
        await ac._indexSaved;
        const letGo = hold(/"queue_set_index"/);
        await ac.playAtIndex(1);
        await plays(B);
        await player.removeFromQueue(1);
        letGo();
        await ac._indexSaved;
        await player.addToQueue(D);
        await ac.refreshQueue();
        await player.next();
        is([letters(s.queue), nm(s.currentSong.uuid)], ['ACD', 'C'], 'the queue, and shown');
    },
    'the temporary queue, shuffled: the playing song removed, then Play Next': async () => {
        await go([A, B, C]);
        await player.enterTempQueueMode();
        await wait(300);
        await ac.addToQueue([A, B], true);
        await heard(A);
        await wait(300);
        await player.setShuffle(true);
        await player.removeFromQueue(0);
        await player.playNext(C);
        await wait(200);
        await player.next();
        is(nm(s.currentSong.uuid), 'C', 'shown');
    },
    'another device starts a queue without the playing song: its current row follows': async () => {
        await go([A, B, C]);
        await ac.playAtIndex(1);
        await plays(B);
        await elsewhere('queue_add', { song_uuids: [A.uuid, D.uuid], replace: true });
        await ac.refreshQueue();
        is([letters(s.queue), next()], ['AD', 'A'], 'the queue, and next');
    },
    'another device starts a queue that ends on the song before: its first row follows': async () => {
        await go([A, B, C]);
        await ac.playAtIndex(1);
        await plays(B);
        await elsewhere('queue_add', { song_uuids: [D.uuid, E.uuid, A.uuid], replace: true });
        await ac.refreshQueue();
        is([letters(s.queue), next()], ['DEA', 'D'], 'the queue, and next');
    },
    'a song that is there twice, another device on the other copy: ours stays marked': async () => {
        await go([A, B, C]);
        await elsewhere('queue_add', { song_uuids: [A.uuid, B.uuid, A.uuid, C.uuid], replace: true });
        await ac.refreshQueue();
        await ac.playAtIndex(0);
        await ac._indexSaved;
        await elsewhere('queue_set_index', { index: 2, device_id: 'other', seq: 1 });
        await ac.refreshQueue();
        is(s.queueIndex, 0, 'the marked row');
    },
    'a song that is there twice, and the other copy is dragged above it': async () => {
        await go([A]);
        await elsewhere('queue_add', { song_uuids: [A.uuid, B.uuid, A.uuid, C.uuid], replace: true });
        await ac.refreshQueue();
        await ac.playAtIndex(0);
        await ac._indexSaved;
        await player.reorderQueue(2, 0);
        is([letters(s.queue), s.queueIndex, next()], ['AABC', 1, 'B'], 'the queue, the marked row, and next');
    },
    'Play Next after another device removed a row: behind the song that plays': async () => {
        await go([A, B, C]);
        await ac.playAtIndex(1);
        await plays(B);
        await elsewhere('queue_remove', { items: [{ position: 0, uuid: A.uuid }] });
        await player.playNext(D);
        is([letters(s.queue), letters((await server()).items)], ['BDC', 'BDC'], 'screen, server');
    },
    'shuffle, Play Next after another device put a row on top: that song follows': async () => {
        await go([A, B, C, D]);
        await player.setShuffle(true);
        await ac.playAtIndex(1);
        await ac._indexSaved;
        await elsewhere('queue_add', { song_uuids: [E.uuid], position: 0 });
        const random = Math.random;
        Math.random = () => 0.123;
        try { await player.playNext(F); is([letters(s.queue), next()], ['EABFCD', 'F'], 'the queue, and next'); } finally { Math.random = random; }
    },

    // ---- answers that cross

    'Clear, answered when the temporary queue is open: that one stays': async () => {
        await go([A, B]);
        const clear = late(/queue[._]clear"/);
        const cleared = player.clearQueue();
        await clear.answered;
        await player.enterTempQueueMode();
        await player.addToQueue(C);
        clear.letGo();
        await cleared;
        await wait(200);
        const rows = letters(s.queue);
        await player.exitTempQueueMode();
        await wait(1500);
        is([rows, letters(s.queue), letters((await server()).items)], ['C', '', ''], 'the temporary queue, the queue after it, the server\'s');
    },
    'Play All during another change, then Next: the new queue\'s second song': async () => {
        const list = await playlist([E, F]);
        await go([A, B]);
        const add = late(/queue[._]add"/);
        const added = player.addToQueue(A);
        await add.answered;
        await player.addByPlaylist(list, false, { replace: true });
        await plays(E);
        player.next();
        await plays(F);
        add.letGo();
        await added;
    },
    'Play All while the page still loads: that queue is shown': async () => {
        const list = await playlist([E, F]);
        await go([A, B]);
        const letGo = hold(/"preferences_get"/);
        const loaded = ac._loadFromServer();
        await wait(700);
        await player.addByPlaylist(list, false, { replace: true });
        letGo();
        await loaded;
        await wait(300);
        is([letters(s.queue), letters((await server()).items)], ['EF', 'EF'], 'screen, server');
    },
    'an Add while the page still loads: the play mode is the server\'s all the same': async () => {
        await go([A, B]);
        await elsewhere('playback_set_state', { play_mode: 'repeat_one' });
        s.repeatMode = 'none';
        const letGo = hold(/"preferences_get"/);
        const loaded = ac._loadFromServer();
        await wait(700);
        await player.addToQueue(C);
        letGo();
        await loaded;
        is([s.repeatMode, letters(s.queue)], ['one', 'ABC'], 'the mode, and the queue');
    },
    'the radio is stopped during a read: the queue is read again': async () => {
        await go([A, B]);
        s.scaEnabled = true;
        await elsewhere('queue_add', { song_uuids: [C.uuid] });
        const list = late(/"queue_list"/);
        const read = ac.refreshQueue();
        await list.answered;
        await player.stopSca();
        list.letGo();
        await read;
        await wait(2500);
        is(letters(s.queue), 'ABC', 'the queue');
    },
};

async function run(browser, user, songs, steps) {
    const context = await browser.createIncognitoBrowserContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
        await page.goto(URL + '/config.js');
        await page.evaluate((user) => fetch('/api/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'auth_login', args: [], kwargs: user, version: 2 }) }).then((r) => r.json()), user);
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        const seen = new Set();
        page.on('request', async (request) => {
            const url = request.url(), [, as, ms] = /[?&]as=([a-z]+)(\d*)/.exec(url) || [];
            if (as === 'stall') return;
            if (as === 'gone') return request.respond({ status: 404, body: '' }).catch(() => {});
            if (as === 'slow' && !seen.has(url)) { seen.add(url); await new Promise((r) => setTimeout(r, Number(ms))); }
            request.continue().catch(() => {});
        });
        for (const step of [].concat(steps)) {
            await page.goto('about:blank');
            await page.goto(URL + '/#/history/', { waitUntil: 'load' });
            await page.waitForFunction(async () => (await import('/stores/player-store.js')).player.state.queueLoaded, { timeout: 15000 });
            await page.evaluate(`(async (songs) => { ${scope} await (${step})(); })(${JSON.stringify(songs)})`).catch(async (e) => {
                // With too many browsers at once the machine gives some of them no audio output: the songs fail
                // with AUDIO_RENDERER_ERROR, or the clock stands still
                e.noAudio = await page.evaluate(async () => {
                    const { audioController: ac } = await import('/stores/player-store.js');
                    if (ac._audioElements.some((el) => /AUDIO_RENDERER_ERROR/.test(el.error?.message))) return true;
                    const context = ac._audioContext, at = context?.currentTime;
                    await new Promise((r) => setTimeout(r, 400));
                    return context?.state === 'running' && context.currentTime === at;
                }).catch(() => false);
                throw e;
            });
        }
        if (errors.length) throw new Error(`page errors: ${errors.join(' | ')}`);
    } finally {
        await context.close();
    }
}

(async () => {
    await test.setup();
    await test.loginAsAdmin();
    const songs = (await test.apiCall('songs_list', { limit: 120 })).result.items
        .filter((x) => x.duration_seconds > 20 && x.duration_seconds < 700 && !['mod', 'xm', 'it', 's3m'].includes(x.type)).slice(0, 7);
    const only = process.env.TEST_ONLY && new RegExp(process.env.TEST_ONLY);
    const names = Object.keys(cases).filter((name) => !only || only.test(name));
    const left = [...names], done = {}, tell = {};
    for (const name of names) done[name] = new Promise((resolve) => { tell[name] = resolve; });
    const work = Array.from({ length: Math.min(BROWSERS, names.length) }, async (_, i) => {
        const user = { username: `rules${i}`, password: 'playback-rules' };
        await test.apiCall('users_create', user);
        const launch = () => puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required'], executablePath: process.env.RULES_BROWSER || undefined });
        let browser = await launch();
        for (let name; (name = left.shift());) {
            for (let tries = 1; ; tries++) {
                const e = await run(browser, user, songs, cases[name]).then(() => null, (e) => e);
                if (!e?.noAudio || tries === 3) { tell[name](e); break; }
                console.log(`${name}: no audio output, once more in another browser`);
                await browser.close();
                browser = await launch();
            }
        }
        await browser.close();
    });
    for (const name of names) await test.test(name, async () => { const e = await done[name]; if (e) throw e; });
    await Promise.all(work);
    await test.teardown();
})();
