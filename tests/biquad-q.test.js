/**
 * Biquad Q Tests
 *
 * Web Audio reads Q in dB for lowpass/highpass and linearly for every other
 * type. setBiquadQ() takes linear Q (Equalizer APO semantics); this checks it
 * against real BiquadFilterNodes. The live-graph sites (crossfeed head shadow,
 * EQ auto-preamp) are in audio-effects.test.js.
 *
 * Lane 1 (backend-free): it only needs an origin serving frontend/.
 */

const TestHelper = require('./test-helper');
const test = new TestHelper();

const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:9900';

/** Runs in the browser. Returns an array of {name, pass, detail}. */
const HARNESS = async (base) => {
    const { setBiquadQ } = await import(`${base}/stores/biquad-q.js`);
    const results = [];
    const check = (name, pass, detail) => results.push({ name, pass, detail });

    const ctx = new OfflineAudioContext(1, 128, 48000);
    const node = (type, f0, q) => {
        const n = ctx.createBiquadFilter();
        n.type = type;
        n.frequency.value = f0;
        setBiquadQ(n, q);
        return n;
    };
    const db = (n, freqs) => {
        const m = new Float32Array(freqs.length);
        n.getFrequencyResponse(new Float32Array(freqs), m, new Float32Array(freqs.length));
        return Array.from(m, v => 20 * Math.log10(v));
    };
    const sweep = Array.from({ length: 400 }, (_, i) => 20 * 1000 ** (i / 399));

    for (const type of ['lowpass', 'highpass']) {
        const n = node(type, 1500, Math.SQRT1_2);
        const atFc = db(n, [1500])[0];
        const peak = Math.max(...db(n, sweep));
        check(`${type} at linear Q 0.707 is Butterworth: -3.01 dB at the corner, no peak`,
            Math.abs(atFc + 3.01) < 0.05 && peak < 0.01,
            `${atFc.toFixed(3)} dB at fc, peak ${peak.toFixed(3)} dB`);
        const q2 = db(node(type, 1500, 2), [1500])[0];
        check(`${type} at linear Q 2 is +6.02 dB at the corner`,
            Math.abs(q2 - 6.02) < 0.05, `${q2.toFixed(3)} dB`);
    }

    const pk = node('peaking', 1000, 2);
    check('peaking Q passes through as linear', pk.Q.value === 2, `Q.value ${pk.Q.value}`);

    return results;
};

(async () => {
    await test.setup();
    // NOTE: intentionally no test.login() - only the origin is needed.

    console.log('Biquad Q Tests');
    console.log('-'.repeat(50));

    await test.goto('/eq/');

    let results = [];
    let harnessError = null;
    try {
        results = await test.page.evaluate(HARNESS, BASE_URL);
    } catch (e) {
        harnessError = e;
    }

    await test.test('biquad Q harness runs', async () => {
        await test.assert(!harnessError, `harness threw: ${harnessError?.message}`);
        await test.assert(results.length > 0, 'harness returned no results');
    });

    for (const r of results) {
        await test.test(r.name, async () => {
            await test.assert(r.pass, r.detail);
        });
        console.log(`     ${r.detail}`);
    }

    await test.teardown();
})();
