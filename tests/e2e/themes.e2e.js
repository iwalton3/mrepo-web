/**
 * themes.e2e.js - picking a theme, keeping it, and what a theme may do to the audio.
 *
 * The level meters need the Web Audio chain, which plain playback deliberately does without
 * (background playback on Android). So: a theme with meters may build it, a theme without must
 * not, and on a touch device nothing may until the user asks.
 */

const TestHelper = require('../test-helper');
const test = new TestHelper();

const THEMES = ['default', 'llama', 'alloy', 'gel', 'obsidian', 'hifi', 'pocket'];
const PHONE = { width: 360, height: 640, isMobile: true, hasTouch: true };
const DESKTOP = { width: 1280, height: 800 };

const current = () => test.page.evaluate(() => document.documentElement.dataset.theme || 'default');

const reloadWith = async (theme, meters) => {
    await test.page.evaluate((t, m) => {
        localStorage.setItem('mrepo-theme', t);
        if (m === null) localStorage.removeItem('mrepo-meters');
        else localStorage.setItem('mrepo-meters', String(m));
    }, theme, meters);
    await test.page.reload({ waitUntil: 'networkidle2' });
    await test.wait(400);
};

const audio = () => test.page.evaluate(async () => {
    const mod = await import('/stores/player-store.js');
    return {
        chain: !!mod.player.getAudioContext(),
        time: mod.audioController.audio.currentTime,
        paused: mod.audioController.audio.paused,
    };
});

/** Text against the bar behind it, as painted: the bar's middle row of pixels, text hidden. */
const contrast = async (id, bar, text) => {
    const { box, color } = await test.page.evaluate((bar, text) => {
        const t = document.querySelector(text), r = document.querySelector(bar).getBoundingClientRect();
        const c = document.createElement('canvas').getContext('2d');
        c.fillStyle = getComputedStyle(t).color;
        c.fillRect(0, 0, 1, 1);
        const color = [...c.getImageData(0, 0, 1, 1).data];
        t.style.visibility = 'hidden';
        return { color, box: { x: r.x, y: r.y + r.height / 2 - 8, width: 40, height: 16 } };
    }, bar, text);
    const png = await test.page.screenshot({ clip: box, encoding: 'base64' });
    const ratio = await test.page.evaluate(async (png, color) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const c = document.createElement('canvas').getContext('2d');
        c.drawImage(img, 0, 0);
        const px = c.getImageData(0, 0, img.width, img.height).data;
        const back = [0, 1, 2].map((k) => { let s = 0; for (let i = k; i < px.length; i += 4) s += px[i]; return s / (px.length / 4); });
        const lum = (rgb) => rgb.slice(0, 3).map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
            .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
        const [a, b] = [lum(color), lum(back)].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
    }, png, color);
    return ratio < 4 ? [`${id} ${text} ${ratio.toFixed(1)}`] : [];
};

const toggle = () => test.page.evaluate(async () => {
    const mod = await import('/stores/player-store.js');
    await mod.player.togglePlayPause();
});

const waitPlaying = () => test.page.waitForFunction(async () => {
    const mod = await import('/stores/player-store.js');
    const a = mod.audioController.audio;
    return !a.paused && a.currentTime > 0.3;
}, { timeout: 15000 });

/** Painted pixels in the visible meter, sampled `n` times: how many samples differ, and the last count. */
const watchMeter = (n = 8) => test.page.evaluate(async (count) => {
    const shots = [];
    for (let i = 0; i < count; i++) {
        await new Promise((r) => setTimeout(r, 120));
        const c = [...document.querySelectorAll('.meter')].find((m) => m.getClientRects().length);
        if (!c || !c.width) { shots.push(null); continue; }
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let sum = 0, painted = 0;
        for (let j = 3; j < d.length; j += 4) if (d[j]) { painted++; sum = (sum * 31 + j + d[j - 3]) % 1e9; }
        shots.push({ sum, painted });
    }
    return { distinct: new Set(shots.map((s) => s && s.sum)).size, last: shots[shots.length - 1] };
}, n);

(async () => {
    await test.setup();
    await test.login();
    const songs = await test.apiCall('songs_list', { limit: 30 });
    await test.apiCall('queue_clear');
    await test.apiCall('queue_add', { song_uuids: songs.result.items.map((s) => s.uuid) });

    console.log('Theme Tests');
    console.log('-'.repeat(50));

    await test.test('picking a theme in Settings applies it, and the default comes back clean', async () => {
        await test.goto('/settings/');
        const before = await test.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        const pick = async (name) => {
            await test.page.evaluate((n) => [...document.querySelectorAll('.theme-card')]
                .find((c) => c.querySelector('.theme-name').textContent.trim() === n).click(), name);
            await test.wait(600);
        };
        await pick('Gel');
        await test.assertEqual(await current(), 'gel');
        await test.assertNotEqual(await test.page.evaluate(() => getComputedStyle(document.body).backgroundColor), before);
        await pick('Hi-Fi');
        await test.assertEqual(await test.page.evaluate(() => document.querySelectorAll('link[href^="themes/"]').length), 1,
            'the previous theme sheet should be gone');
        await pick('Midnight');
        await test.assertEqual(await current(), 'default');
        await test.assertEqual(await test.page.evaluate(() => getComputedStyle(document.body).backgroundColor), before);
    });

    await test.test('a theme styles the names in the player, not a .title on a page', async () => {
        const looks = {};
        for (const id of THEMES) {
            await reloadWith(id, null);
            looks[id] = await test.page.evaluate(() => {
                const add = (cls) => {
                    const p = document.createElement('p');
                    p.className = cls;
                    p.textContent = 'x';
                    document.querySelector('.router-wrapper').append(p);
                    const c = getComputedStyle(p);
                    const look = [c.font, c.color, c.textShadow, c.width, c.animationName, c.margin].join(';');
                    p.remove();
                    return look;
                };
                const plain = add('');
                return ['title', 'artist', 'np-title', 'np-artist'].filter((cls) => add(cls) !== plain).join();
            });
        }
        await test.assertEqual(Object.entries(looks).filter(([, l]) => l).map((e) => e.join(': ')).join('; '), '');
    });

    await test.test('Hi-Fi: the mute button is not under the volume knob', async () => {
        const hit = [];
        for (const width of [1024, 1280]) {
            await test.page.setViewport({ width, height: 800 });
            await reloadWith('hifi', null);
            await test.goto('/browse/');
            await test.page.waitForSelector('.mini-player .volume-btn');
            hit.push(await test.page.evaluate(() => {
                const b = document.querySelector('.mini-player .volume-btn'), r = b.getBoundingClientRect();
                const s = document.querySelector('.mini-player .volume-slider').getBoundingClientRect();
                const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                return b.contains(e) && r.right <= s.left && s.right <= innerWidth ? 'ok' : `${innerWidth}: button to ${r.right}, slider ${s.left}-${s.right}`;
            }));
        }
        await test.page.setViewport(DESKTOP);
        await reloadWith('default', null);
        await test.assertEqual(hit.join(), 'ok,ok');
    });

    await test.test('the last theme picked wins, also where nothing can be stored', async () => {
        const chosen = await test.page.evaluate(async () => {
            const { setTheme, currentTheme } = await import('/stores/theme-store.js');
            const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
            Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
            try {
                const slow = setTheme('llama');
                await setTheme('default');
                await slow;
                return currentTheme().id;
            } finally {
                Object.defineProperty(window, 'localStorage', real);
            }
        });
        await test.assertEqual(chosen, 'default');
    });

    await test.test('a saved theme is in place before the app starts, and an unknown one is harmless', async () => {
        const probe = await test.page.evaluateOnNewDocument(() => {
            document.addEventListener('DOMContentLoaded', () => {
                window.__early = [document.documentElement.dataset.theme, !!document.getElementById('theme-link')?.sheet];
            });
        });
        await reloadWith('llama', null);
        const early = await test.page.evaluate(() => window.__early);
        await test.assertEqual(JSON.stringify(early), JSON.stringify(['llama', true]));
        await test.assertEqual(await test.page.$eval('meta[name="theme-color"]', (e) => e.content), '#30324a',
            "the browser's own colour is the saved theme's");
        await test.page.removeScriptToEvaluateOnNewDocument(probe.identifier);
        await reloadWith('nosuchtheme', null);
        await test.assert(await test.page.evaluate(() => !!document.querySelector('.nav-item')), 'the app should still start');
        await reloadWith('default', null);
    });

    await test.test('every theme: no sideways scroll, phone and desktop', async () => {
        for (const theme of THEMES) {
            await reloadWith(theme, null);
            for (const viewport of [PHONE, DESKTOP]) {
                await test.page.setViewport(viewport);
                for (const route of ['/', '/browse/', '/playlists/', '/settings/', '/search/']) {
                    await test.goto(route);
                    const over = await test.page.evaluate(() => {
                        const w = document.querySelector('.router-wrapper');
                        return Math.max(w.scrollWidth - w.clientWidth,
                            document.documentElement.scrollWidth - document.documentElement.clientWidth);
                    });
                    await test.assert(over <= 0, `${theme} ${route} at ${viewport.width}px scrolls sideways by ${over}px`);
                }
            }
        }
    });

    await test.test('a theme without a meter leaves plain playback alone', async () => {
        for (const theme of ['default', 'pocket']) {
            await reloadWith(theme, true);
            await test.goto('/');
            await toggle();
            await waitPlaying();
            await test.wait(500);
            await test.assertEqual((await audio()).chain, false, `${theme} built a Web Audio chain`);
            await toggle();
        }
    });

    await test.test('meters move with the music, survive an effect being switched, and rest when paused', async () => {
        for (const theme of ['llama', 'obsidian', 'hifi']) {
            await reloadWith(theme, true);
            await test.goto('/');
            await toggle();
            await waitPlaying();
            await test.page.waitForSelector('.readout.live', { timeout: 8000 });
            await test.wait(600);
            const playing = await watchMeter();
            await test.assert(playing.distinct >= 4, `${theme}: only ${playing.distinct} different frames of 8`);
            const t1 = (await audio()).time;
            await test.wait(600);
            await test.assert((await audio()).time > t1 + 0.3, `${theme}: playback should carry on under the meter`);

            // Crossfeed moves the end of the chain, which is where the meter listens
            await test.page.evaluate(async () => {
                const mod = await import('/stores/player-store.js');
                await mod.audioController.setCrossfeedEnabled(true);
            });
            await test.wait(700);
            const after = await watchMeter();
            await test.assert(after.distinct >= 4, `${theme}: meter stopped after an effect was switched on`);
            await test.page.evaluate(async () => {
                const mod = await import('/stores/player-store.js');
                await mod.audioController.setCrossfeedEnabled(false);
            });

            await toggle();
            await test.wait(2500);
            const paused = await watchMeter(4);
            await test.assertEqual(paused.distinct, 1, `${theme}: still moving after pause`);
            if (theme === 'llama') await test.assertEqual(paused.last.painted, 0, 'the spectrum should fall to nothing');
        }
    });

    await test.test('clicking the spectrum turns it into a waveform, without leaving the page', async () => {
        await test.page.setViewport(DESKTOP);
        await reloadWith('obsidian', true);
        await test.goto('/browse/');
        await toggle();
        await waitPlaying();
        await test.page.waitForSelector('mini-player .readout.live', { timeout: 8000 });
        const style = () => test.page.evaluate(() => localStorage.getItem('mrepo-meter-style'));
        await test.page.click('mini-player .meter');
        await test.assertEqual(await style(), 'scope');
        await test.assertEqual(await test.getRoute(), '/browse/', 'the click must not also open Now Playing');
        await test.assert((await watchMeter()).distinct >= 4, 'the waveform should move');
        await test.page.click('mini-player .meter');
        await test.assertEqual(await style(), 'spectrum');
        await toggle();
    });

    await test.test('phone tabs wear the same icons as the sidebar, in every theme', async () => {
        await test.page.setViewport(PHONE);
        const wrong = [];
        for (const id of THEMES) {
            await reloadWith(id, null);
            await test.goto('/browse/');
            wrong.push(...await test.page.evaluate((id) => {
                const look = (i) => { const s = getComputedStyle(i); return `${s.color} ${s.backgroundImage.slice(0, 200)}`; };
                const icon = (i) => [...i.classList].find((c) => c.startsWith('mi-'));
                const idle = (box, item) => new Map([...document.querySelectorAll(`${box} ${item}:not(.active) .mi`)].map((i) => [icon(i), look(i)]));
                const side = idle('.sidebar', '.nav-item');
                return [...idle('.tabbar', '.tab-item')].filter(([k, v]) => side.has(k) && side.get(k) !== v).map(([k]) => `${id} ${k}`);
            }, id));
        }
        await test.assertEqual(wrong.join(', '), '');
    });

    await test.test('a refused play() does not fail the rebuild that turns meters on', async () => {
        await test.page.setViewport(DESKTOP);
        await reloadWith('default', null);
        await test.goto('/browse/');
        await toggle();
        await waitPlaying();
        const result = await test.page.evaluate(async () => {
            const { audioController } = await import('/stores/player-store.js');
            const real = HTMLMediaElement.prototype.play;
            // What an extension that adopts audio elements causes: it plays, and the promise rejects
            HTMLMediaElement.prototype.play = function () {
                return real.call(this).then(() => { throw new DOMException('aborted', 'AbortError'); });
            };
            try {
                await audioController.switchLatencyMode('interactive', true);
                return { ok: true, paused: audioController.audio.paused };
            } catch (e) {
                return { ok: false, error: e.message };
            } finally {
                HTMLMediaElement.prototype.play = real;
            }
        });
        await test.assert(result.ok, `the rebuild threw: ${result.error}`);
        await test.assert(!result.paused, 'the song should still be playing');
        await toggle();
    });

    await test.test('the player bar is readable in every theme, with nothing in it', async () => {
        await test.page.setViewport(DESKTOP);
        const faint = [];
        for (const id of THEMES) {
            await reloadWith(id, null);
            await test.goto('/browse/');
            await test.page.evaluate(async () => {
                const { playerStore } = await import('/stores/player-store.js');
                playerStore.state.currentSong = null;
            });
            await test.page.waitForSelector('.mini-player.empty');
            faint.push(...await contrast(id, '.mini-player.empty', '.empty-message'));
        }
        await test.assertEqual(faint.join(', '), '');
    });

    await test.test('touch devices: meters start off, so playback stays plain', async () => {
        await test.page.setViewport(PHONE);
        await reloadWith('llama', null);
        await test.goto('/');
        await toggle();
        await waitPlaying();
        await test.wait(500);
        await test.assertEqual((await audio()).chain, false, 'a phone must not get a Web Audio chain from a theme');
        await test.assertEqual(await test.page.evaluate(() => !!document.querySelector('.readout.live')), false);
        await toggle();
    });

    await reloadWith('default', null);
    await test.teardown();
})();
