/**
 * play-after-load.e2e.js - the first click after a page load plays, whatever is switched on.
 *
 * Its own browsers, with the autoplay policy a user's browser has: an AudioContext made before any
 * click is suspended, and stays so until one. The test helper's browser allows autoplay, so no other
 * suite can see this. Each case has a browser of its own; four run at a time.
 */

const puppeteer = require('puppeteer');
const TestHelper = require('../test-helper');
const test = new TestHelper();

const URL = process.env.TEST_URL;
const USER = { username: process.env.TEST_USER_NAME, password: process.env.TEST_USER_PASS };

const api = (page, method, kwargs = {}) => page.evaluate(async (method, kwargs) => {
    const r = await fetch('/api/', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args: [], kwargs, version: 2 }),
    });
    return (await r.json()).result;
}, method, kwargs);

/** Puppeteer's own evaluate() counts as a user gesture, which would unblock the audio before the click. */
const quietly = async (page, fn, ...args) => {
    page.cdp ??= await page.target().createCDPSession();
    const { result, exceptionDetails } = await page.cdp.send('Runtime.evaluate', {
        expression: `(${fn})(${args.map((a) => JSON.stringify(a)).join()})`,
        awaitPromise: true, returnByValue: true, userGesture: false,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
};

const press = async (page, selector) => {
    const at = await quietly(page, async (s) => {
        const find = () => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length);
        for (let i = 0; i < 100 && !find(); i++) await new Promise((r) => setTimeout(r, 50));
        const r = find().getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
    }, selector);
    await page.mouse.click(...at);
};

const state = (page) => quietly(page, async () => {
    const { audioController, player } = await import('/stores/player-store.js');
    const s = player.state;
    return {
        context: audioController._audioContext?.state ?? null, loaded: s.queueLoaded, song: s.currentSong?.uuid,
        playing: s.isPlaying, time: audioController.audio.currentTime, error: s.error,
    };
});

const until = async (page, check, ms = 8000) => {
    let s;
    for (const end = Date.now() + ms; Date.now() < end;) {
        s = await state(page);
        if (check(s)) break;
        await new Promise((r) => setTimeout(r, 100));
    }
    return s;
};

const click = {
    'play button': (page) => press(page, '.play-btn'),
    'queue row': (page) => press(page, '.queue-item[data-index="2"]'),
    // A rebuild that starts inside play(), before the browser's own 'play' event
    'rebuild before the play event': async (page) => {
        await page.mouse.click(5, 5);
        await page.evaluate(async () => {
            const { audioController: ac, player } = await import('/stores/player-store.js');
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () {
                HTMLMediaElement.prototype.play = play;
                const started = play.call(this);
                ac.openTap();
                return started;
            };
            ac.play(player.state.queue[2]);
        });
    },
    'visualizer mode during the start': async (page) => {
        await page.mouse.click(5, 5);
        await page.evaluate(async () => {
            const { audioController: ac, player } = await import('/stores/player-store.js');
            ac.play(player.state.queue[2]);
            await ac.switchLatencyMode('interactive');
        });
    },
};

const fx = (options) => ({ 'music-player-audio-fx': JSON.stringify(options) });
const EFFECTS = {
    EQ: { 'music-player-eq': JSON.stringify({ enabled: true, gains: new Array(10).fill(0) }) },
    crossfade: fx({ crossfadeEnabled: true, crossfadeDuration: 4 }),
    crossfeed: fx({ crossfeedEnabled: true }),
    loudness: fx({ loudnessEnabled: true }),
    noise: fx({ noiseEnabled: true }),
    'no effect': {},
};
const CASES = [
    ...Object.entries(EFFECTS).flatMap(([name, stored]) => ['play button', 'queue row'].map((how) => ({ name: `${name}, ${how}`, stored, how }))),
    { name: 'a theme with a meter, queue row', stored: { 'mrepo-theme': 'llama' }, how: 'queue row' },
    { name: 'rebuild before the play event', stored: {}, how: 'rebuild before the play event' },
    { name: 'visualizer mode during the start', stored: {}, how: 'visualizer mode during the start' },
];

/** The name shown, which TEST_ONLY matches too: a case left out by it starts no browser. */
const title = (c) => `plays after a load: ${c.name}`;

async function run({ stored, how }) {
    const browser = await puppeteer.launch({
        headless: 'new', args: ['--no-sandbox', '--mute-audio', '--autoplay-policy=document-user-activation-required'],
    });
    try {
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 800 });
        await page.goto(URL + '/config.js');
        await api(page, 'auth_login', USER);
        await page.evaluate((s) => { for (const k in s) localStorage.setItem(k, s[k]); }, stored);
        // Not the page that has had the gestures above
        await page.goto('about:blank');
        await page.goto(URL + '/#/', { waitUntil: 'load' });
        const builds = Object.keys(stored).length > 0 && !stored['mrepo-theme'];
        const before = await until(page, (s) => s.loaded && (!builds || s.context === 'suspended'));
        // Errors that show for a moment count too
        await quietly(page, async () => {
            const { playerStore } = await import('/stores/player-store.js');
            window.errors = [];
            playerStore.subscribe((s) => { if (s.error) window.errors.push(s.error); });
        });
        await click[how](page);
        const after = await until(page, (s) => s.time > 1 && s.playing);
        return { builds, before, after, errors: await page.evaluate(() => window.errors) };
    } catch (e) {
        return { failed: e.message };
    } finally {
        await browser.close();
    }
}

(async () => {
    await test.setup();
    await test.login();
    const songs = (await test.apiCall('songs_list', { limit: 60 })).result.items.filter((s) => s.duration_seconds > 20).slice(0, 6);
    const inHistory = async () => (await test.apiCall('history_list', { limit: 1 })).result.totalCount;
    const before = await inHistory();  // what the suites before this one have played
    await test.apiCall('queue_clear');
    await test.apiCall('queue_add', { song_uuids: songs.map((s) => s.uuid) });
    await test.apiCall('queue_set_index', { index: 0 });

    const cases = CASES.filter((c) => !process.env.TEST_ONLY || new RegExp(process.env.TEST_ONLY).test(title(c)));
    const results = new Map();
    const waiting = [...cases];
    await Promise.all([1, 2, 3, 4].map(async () => {
        for (let c; (c = waiting.shift());) results.set(c, await run(c));
    }));

    for (const c of cases) {
        await test.test(title(c), async () => {
            const r = results.get(c);
            const said = JSON.stringify(r);
            await test.assert(!r.failed, said);
            if (r.builds) await test.assert(r.before.context === 'suspended', `the audio was not blocked: ${said}`);
            await test.assert(r.after.playing && r.after.time > 1, said);
            await test.assertEqual(r.errors.join(), '');
        });
    }

    await test.test('each song started is in the history once', async () => {
        // The play button goes on with the song on show, which starts no new entry
        await test.assertEqual(await inHistory() - before, cases.filter((c) => c.how !== 'play button').length);
    });

    await test.teardown();
})();
