/**
 * fade-random.e2e.js - random presses around a crossfade, then one question: is the player doing what
 * the last press asked for?
 *
 * Twelve browsers, each a user of its own, for FADE_TIME seconds. Every round starts a queue near a fade, presses
 * one to four things at random moments and waits for the player to settle. What it presses comes from the
 * seed alone: FADE_SEED=<n> runs the round that failed, and nothing else.
 */

const puppeteer = require('puppeteer');
process.setMaxListeners(0);
const TestHelper = require('../test-helper');
const test = new TestHelper();

const URL = process.env.TEST_URL;
const TIME = Number(process.env.FADE_TIME || 45);
const ONE = process.env.FADE_SEED ? Number(process.env.FADE_SEED) : null;
const FIRST = ONE ?? Math.floor(Math.random() * 1e6) * 1000;
const PAGES = ONE === null ? Number(process.env.FADE_PAGES || 12) : 1;

/** One round, in the page. Resolves to {log, problem}. */
const round = async (page, seed, songs) => page.evaluate(async (seed, songs) => {
    const { audioController: ac, player } = await import('/stores/player-store.js');
    const from = (n) => () => { n = n + 0x6D2B79F5 | 0; let t = Math.imul(n ^ n >>> 15, 1 | n); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const rnd = from(seed), rnd2 = from(~seed);  // rnd2 is used when requests happen to be made
    const pick = (list) => list[Math.floor(rnd() * list.length)];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // The server takes up to 300 ms for each change of the queue
    window.fetch_ ??= window.fetch;
    window.fetch = async (url, options) => {
        if (/"queue_/.test(options?.body || '')) await sleep(rnd2() * 300);
        return window.fetch_(url, options);
    };
    const { profile } = await import('/profile.js');
    // An address of its own for every load: the browser shares what it has of one between elements
    window.audioUrl_ ??= profile.endpoints.audioUrl;
    window.loads_ ??= 0;
    profile.endpoints.audioUrl = (...a) => { const u = window.audioUrl_(...a); return `${u}${u.includes('?') ? '&' : '?'}load=${window.loads_++}`; };
    const s = player.state, begun = performance.now(), log = [];
    const name = (uuid) => 'ABCDEFGH'[songs.findIndex((x) => uuid && uuid.includes(x.uuid))] ?? '-';
    const fading = () => '_crossfadeInProgress' in ac ? ac._crossfadeInProgress : !!ac._fade;
    const on = (el) => !el.paused && !el.ended;
    const now = () => `${name(s.currentSong?.uuid)}@${s.queueIndex} hears ${name(ac.audio.src)}${on(ac.audio) ? '' : ' stopped'} ${ac.audio.currentTime.toFixed(1)}/${(ac.audio.duration || 0).toFixed(1)}`
        + ` gain ${ac._fadeGains[ac._primaryIndex]?.gain.value.toFixed(2)}${on(ac.preloadAudio) ? ` and ${name(ac.preloadAudio.src)}` : ''}${fading() ? ' fading' : ''} ${ac._audioContext?.state} ${ac._audioContext?.currentTime.toFixed(1)} ${s.isPlaying ? '' : 'shows paused'}${s.error ? ` (${s.error})` : ''}`;
    const note = (what) => log.push(`${String(Math.round(performance.now() - begun)).padStart(5)} ${what.padEnd(12)} ${now()}`);

    // ---- a queue that plays, close to a fade
    let want = 'on', byTheSystem = false, rebuilt = -1000;
    // The song the last press asked for, where that is certain: null after a press that makes it uncertain
    let asked = null, edited = false;
    const plays = (x) => { asked = x && x.uuid !== songs[5].uuid ? x.uuid : null; };
    const loud = (el) => el.volume * (ac._dualPipelineActive ? ac._fadeGains[ac._audioElements.indexOf(el)].gain.value : 1);
    const mode = pick(['all', 'all', 'all', 'shuffle', 'one']);
    const seconds = pick([0, 1, 2, 2, 3]);  // 0: no crossfade
    const queue = Array.from({ length: 5 }, () => pick(songs.slice(0, mode === 'one' ? 5 : 6)));  // the sixth will not load
    queue[0] = songs[0];
    document.hidden_ = false;
    s.sleepTimerEndTime = null;
    if (s.tempQueueMode) await player.exitTempQueueMode();
    player.stop();
    if (rnd() < 0.3) await player.enterTempQueueMode(); else await player.clearQueue();
    await player.setShuffle(mode === 'shuffle');
    await player.setRepeatMode(mode === 'shuffle' ? 'none' : mode);
    await player.setCrossfadeEnabled(seconds > 0);
    if (seconds) player.setCrossfadeDuration(seconds);
    await ac.addToQueue(queue, true);
    for (let i = 0; i < 200 && !(ac.audio.currentTime > 0.1 && ac.audio.duration > 0); i++) await sleep(20);
    const known = (then) => () => { if (ac.audio.duration > 0) then(); };
    const toFade = known(() => { ac.audio.currentTime = ac.audio.duration - seconds - 0.15; });
    toFade();
    note(`${mode} ${seconds}s ${s.tempQueueMode ? 'temp ' : ''}${queue.map((x) => name(x.uuid)).join('')}`);
    await sleep(rnd() * (seconds * 1000 + 900));

    // ---- the presses
    const last = () => mode === 'one' && s.queueIndex >= s.queue.length - 1;
    const press = {
        next: () => {
            if (!last()) want = 'on';
            const { queue, queueIndex: i } = s;
            plays(mode === 'shuffle' || edited || last() || queue[i]?.uuid !== s.currentSong?.uuid ? null : queue[(i + 1) % queue.length]);
            player.next();
        },
        previous: () => { if (want !== 'on') want = 'any'; asked = null; player.previous(); },
        row: () => { want = 'on'; const i = Math.floor(rnd() * s.queue.length); plays(s.queue[i]); player.playAtIndex(i); },
        playNow: () => { want = 'on'; plays(songs[3]); player.addToQueue(songs[3], true); },
        pause: () => { want = 'off'; player.pause(); },
        resume: () => { want = 'on'; player.resume(); },
        stop: () => { want = 'off'; asked = null; player.stop(); },
        system: () => { const was = want; if (want === 'on') { want = on(ac.audio) || on(ac.preloadAudio) ? 'off' : 'any'; } byTheSystem = was === 'on' && want === 'off' && !!s.currentSong; for (const el of ac._audioElements) el.pause(); },
        // The system gives the sound back by itself, as after a phone call
        systemEnd: () => { if (byTheSystem && want === 'off') { want = 'on'; ac.audio.play().catch(() => {}); } },
        sleep: () => { want = 'off'; document.hidden_ = true; s.sleepTimerEndTime = Date.now() - 1; ac._setupSleepTimerCheck(); },
        toEnd: known(() => { asked = null; return player.seek(ac.audio.duration - 0.25); }),
        toFade,
        toMiddle: known(() => player.seek(ac.audio.duration / 2)),
        rebuild: () => { player.switchLatencyMode(rnd() < 0.5 ? 'interactive' : 'playback'); },
        crossfadeOff: () => { player.setCrossfadeEnabled(false); },
        removeNext: () => { player.removeFromQueue(Math.min(s.queueIndex + 1, s.queue.length - 1)); },
        removeThis: () => { player.removeFromQueue(s.queueIndex); },
        playNext: () => { player.playNext(songs[4]); },
        sort: () => { player.sortQueue('title', 'asc'); },
        move: () => { player.reorderQueue(0, s.queue.length - 1); },
    };
    const often = ['next', 'next', 'previous', 'row', 'pause', 'pause', 'resume', 'stop', 'toEnd', 'toEnd', 'rebuild'];
    for (let left = 1 + Math.floor(rnd() * 4); left > 0; left--) {
        const what = byTheSystem && rnd() < 0.5 ? 'systemEnd' : pick([...Object.keys(press), ...often]);
        // Known: a system pause just after a rebuild is lost (CLAUDE.md)
        if (what === 'system' && performance.now() - rebuilt < 1000) await sleep(1000);
        if (what === 'rebuild' || what === 'crossfadeOff') rebuilt = performance.now();
        if (what === 'toFade') asked = null;
        if (/^(remove|playN|sort|move)/.test(what)) { edited = true; if (what.startsWith('remove')) asked = null; }
        press[what]();
        if (what === 'system') await sleep(30);
        else byTheSystem = false;
        note(what);
        await sleep(50 + pick([0, 100, 200, 600]) * rnd());  // a person's: less is known to go wrong (CLAUDE.md)
        if (what === 'sleep') { await sleep(60); document.hidden_ = false; }
    }

    // ---- what must hold now
    let before = -1;
    const problem = () => {
        const { audio, preloadAudio } = ac, moved = audio.currentTime !== before;
        before = audio.currentTime;
        const shown = s.currentSong?.uuid;
        if (shown && audio.getAttribute('src') && !audio.src.includes(shown)) return 'the song shown is not the song heard';
        if (asked && shown !== asked) return 'another song than the one asked for';
        if (want === 'any') return null;
        if (want === 'off') return on(audio) || on(preloadAudio) ? 'it plays after a pause or stop' : s.isPlaying ? 'it is silent and shows that it plays' : null;
        if (!shown) return 'no song';
        if (!on(audio)) return 'silence: nothing plays';
        if (!moved) return 'silence: the song stands still';
        if (fading()) return 'the fade does not end';
        if (audio._over) return 'the song only repeats';
        if (loud(audio) < 0.99) return 'the song is not at its own volume';
        if (on(preloadAudio) && preloadAudio.duration - preloadAudio.currentTime > 0.6) return 'two songs at once';
        if (!s.isPlaying) return 'it plays and shows that it does not';
        if (s.queue.some((x) => x.uuid === shown) && s.queue[s.queueIndex]?.uuid !== shown) return 'another row is marked';
        return null;
    };
    let wrong = null;
    const clock = ac._audioContext?.currentTime;
    if (want === 'off') {
        // At once, and also when what was loading has arrived
        await sleep(250);
        for (const end = performance.now() + 1800; performance.now() < end; await sleep(60)) {
            // Twice in a row: a song is shown a moment before it is on its element
            const was = wrong;
            wrong = problem();
            if (was && wrong) break;
        }
    } else {
        let good = 0;
        for (const end = performance.now() + 8000; performance.now() < end && good < 4; await sleep(110)) {
            wrong = problem();
            good = wrong ? 0 : good + 1;
        }
        if (good < 4) wrong ||= 'it does not settle';
    }
    // The browser's audio output has stopped, for every page: too many at once on this machine
    if (wrong && ac._audioContext?.state === 'running' && ac._audioContext.currentTime === clock) return { log, noAudio: true };
    note('settled');
    document.hidden_ = false;
    return { log, problem: wrong };
}, seed, songs).catch((e) => ({ log: [], problem: `threw: ${e.message}` }));

async function open(user) {
    const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log('PAGE ERROR', (e.stack || e.message).split('\n').slice(0, 5).join(' | ')));
    await page.goto(URL + '/config.js');
    await page.evaluate(async (user) => {
        await fetch('/api/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'auth_login', args: [], kwargs: user, version: 2 }) });
    }, user);
    await page.evaluateOnNewDocument(() => {
        const real = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState').get;
        Object.defineProperty(document, 'visibilityState', { get() { return document.hidden_ ? 'hidden' : real.call(document); } });
    });
    await page.goto(URL + '/#/history/', { waitUntil: 'load' });
    await page.waitForFunction(async () => (await import('/stores/player-store.js')).player.state.queueLoaded, { timeout: 15000 });
    return { browser, page };
}

(async () => {
    await test.setup();
    await test.loginAsAdmin();
    const all = (await test.apiCall('songs_list', { limit: 120 })).result.items.filter((s) => s.duration_seconds > 20 && s.duration_seconds < 700 && !['mod', 'xm', 'it', 's3m'].includes(s.type));
    const songs = all.slice(0, 8);
    const slow = [0, 300, 700, 1200, 1800, null];  // by song: ms before its stream answers; null: it is not found

    const failures = [];
    let rounds = 0, noAudio = 0;
    await Promise.all(Array.from({ length: PAGES }, async (_, i) => {
        const user = { username: `fade${i}`, password: 'fade-random' };
        await test.apiCall('users_create', { ...user });
        const { browser, page } = await open(user);
        await page.setRequestInterception(true);
        const asked = new Set();
        page.on('request', async (q) => {
            const at = /stream/.test(q.url()) ? songs.findIndex((s) => q.url().includes(s.uuid)) : -1;
            if (slow[at] === null) return q.respond({ status: 404, body: '' }).catch(() => {});
            const first = !asked.has(q.url());
            asked.add(q.url());
            if (first && slow[at]) await new Promise((r) => setTimeout(r, slow[at]));
            q.continue().catch(() => {});
        });
        const end = Date.now() + TIME * 1000;
        for (let k = 0; ONE === null ? Date.now() < end : k < 1; k++) {
            const seed = FIRST + i * 1e8 + k;
            const got = await round(page, seed, songs);
            if (got.noAudio) { noAudio++; continue; }
            rounds++;
            if (process.env.FADE_LOG || ONE !== null) console.log(`seed ${seed}\n${got.log.join('\n')}\n=> ${got.problem ?? 'ok'}`);
            if (got.problem) failures.push({ seed, ...got });
        }
        await browser.close();
    }));
    console.log(`${rounds} rounds from seed ${FIRST}, ${failures.length} failed, ${noAudio} without audio output`);
    await test.test('after any presses around a fade, the player does what the last one asked', async () => {
        const kinds = {};
        for (const f of failures) (kinds[f.problem] ??= []).push(f);
        await test.assert(failures.length === 0, Object.entries(kinds).map(([k, v]) => `${v.length}x ${k}: FADE_SEED=${v[0].seed}\n${v[0].log.join('\n')}`).join('\n\n'));
    });
    // It must not pass because it saw nothing: a browser without audio output, or a machine too slow for it
    if (ONE === null) await test.test('it saw enough', async () => {
        await test.assert(noAudio * 20 <= rounds + noAudio, `${noAudio} of ${rounds + noAudio} rounds had no audio output, more than one in twenty`);
        await test.assert(rounds >= TIME * 1.5, `${rounds} rounds in ${TIME} s, fewer than 1.5 a second`);
    });
    await test.teardown();
})();
