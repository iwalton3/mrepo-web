/**
 * Every channel of a tracker module: the sample it is playing, with a moving playhead and its
 * volume. The drawing is mod-viz's (web/site/app.js, itself a port of modviz.py).
 */
import { defineComponent, html, when, createEffect, Component } from 'vdx/framework.js';
import { playerStore, audioController } from '../stores/player-store.js';
import { isModule, engineReady, loadModule, frameAt } from '../modules/engine.js';

const NOTES = 'C- C# D- D# E- F- F# G- G# A- A# B-'.split(' ');
const noteName = (n) => n < 0x80 ? `${NOTES[n % 12]}${Math.floor(n / 12)}` : '===';
const MIN_PANEL_H = 80, MIN_PANEL_W = 160, OVERLAY_BELOW = 72;  // CSS px

function channelColor(c, n) {
    const h = (c / Math.max(n, 1)) * 6, s = 0.55, i = Math.floor(h) % 6, f = h - Math.floor(h);
    const p = 1 - s, q = 1 - s * f, t = 1 - s * (1 - f);
    return [[1, t, p], [q, 1, p], [p, 1, t], [p, q, 1], [t, p, 1], [1, p, q]][i].map(v => Math.round(v * 255));
}
const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

export class ChannelView extends Component {
    static stores = { player: playerStore }

    constructor(props) {
        super(props);
        this.state = { message: '' };
    }

    mounted() {
        this._waves = new Map();
        this._stop = createEffect(() => {
            const song = this.stores.player.currentSong;
            this._load(song?.uuid, song?.type);
        }).dispose;
        this._raf = requestAnimationFrame(this._draw);
    }

    unmounted() {
        cancelAnimationFrame(this._raf);
        this._stop?.();
    }

    async _load(uuid, type) {
        if (uuid === this._uuid) return;
        this._uuid = uuid;
        this._module = null;
        this._last = null;
        this._waves.clear();
        if (!uuid || !isModule(type)) {
            this.state.message = 'Channels are for tracker modules (mod, xm, s3m, it...).';
            return;
        }
        if (!engineReady()) {
            this.state.message = 'The channel view needs a secure (https) connection.';
            return;
        }
        this.state.message = '';
        try {
            const module = await loadModule(uuid, type);
            if (this._uuid === uuid) this._module = module;
        } catch (e) {
            if (this._uuid === uuid) this.state.message = e.message;
        }
    }

    // currentTime moves in steps; between them, run on the clock and slew out small differences
    _heard(audio) {
        const ct = audio.currentTime, now = performance.now();
        if (audio.paused || this._anchorEl !== audio || ct < this._raw) {
            this._anchor = ct; this._anchorNow = now; this._anchorEl = audio;
        } else if (ct !== this._raw) {
            const e = ct - (this._anchor + (now - this._anchorNow) / 1000);
            if (Math.abs(e) > 0.1) { this._anchor = ct; this._anchorNow = now; } else this._anchor += e * 0.1;
        }
        this._raw = ct;
        const ctx = audioController.getAudioContext();
        const lag = ctx ? (ctx.outputLatency || ctx.baseLatency || 0) : 0;
        return (audio.paused ? ct : this._anchor + (now - this._anchorNow) / 1000) - lag;
    }

    /** Min/max envelope with a lighter RMS band inside it. */
    _wave(sid, w, h, color) {
        const key = `${sid}:${w}:${h}:${color}`;
        if (this._waves.has(key)) return this._waves.get(key);
        if (this._waves.size > 512) this._waves.clear();
        const { wave, loop } = this._module.samples[sid];
        const cv = new OffscreenCanvas(w, h), cx = cv.getContext('2d'), n = wave.length;
        this._waves.set(key, cv);
        const mid = (h - 1) / 2, scale = mid - (h > 16 ? 2 : 0);
        if (loop && n) {
            cx.fillStyle = 'rgba(255,255,255,0.07)';
            cx.fillRect(Math.floor(loop[0] * w / n), 0, Math.max(1, Math.floor((loop[1] - loop[0]) * w / n)), h);
        }
        const lo = new Float32Array(w), hi = new Float32Array(w), rms = new Float32Array(w);
        for (let x = 0; n && x < w; x++) {
            const a = Math.min(Math.floor(x * n / w), n - 1), b = Math.min(n, Math.max(Math.floor((x + 1) * n / w), a + 1));
            let mn = Infinity, mx = -Infinity, sq = 0;
            for (let i = a; i < b; i++) { const v = wave[i]; if (v < mn) mn = v; if (v > mx) mx = v; sq += v * v; }
            lo[x] = mn; hi[x] = mx; rms[x] = Math.sqrt(sq / (b - a));
        }
        // A tone whose period is near a column's width would otherwise draw as stripes
        for (let x = 0; x < w - 1; x++) { lo[x] = Math.min(lo[x], lo[x + 1]); hi[x] = Math.max(hi[x], hi[x + 1]); }
        const inner = color.map(v => v + ((255 - v) >> 1));
        for (let x = 0; n && x < w; x++) {
            const y0 = mid - hi[x] * scale;
            cx.fillStyle = rgb(color);
            cx.fillRect(x, y0, 1, Math.max(1, (hi[x] - lo[x]) * scale));
            const r0 = mid - Math.min(rms[x], hi[x]) * scale, r1 = mid - Math.max(-rms[x], lo[x]) * scale;
            if (r0 < r1) { cx.fillStyle = rgb(inner); cx.fillRect(x, r0, 1, r1 - r0); }
        }
        return cv;
    }

    _draw() {
        this._raf = requestAnimationFrame(this._draw);
        const canvas = this.querySelector('canvas');
        const dpr = devicePixelRatio || 1;
        const W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
        const g = canvas.getContext('2d');
        g.fillStyle = '#0e0e14';
        g.fillRect(0, 0, W, H);
        const song = this._module, audio = audioController.audio;
        if (!song) return;
        const cur = frameAt(audio, this._heard(audio));
        if (cur) this._last = cur;
        if (!this._last) return;
        const { f, prev } = this._last, frac = cur ? cur.frac : 0;

        const nch = song.channels, gap = 8 * dpr;
        let cols = Math.max(1, Math.round(Math.sqrt(nch * (W / Math.max(H, 1)) / 4)));
        while (cols < nch && H / Math.ceil(nch / cols) < MIN_PANEL_H * dpr && W / (cols + 1) >= MIN_PANEL_W * dpr) cols++;
        const rows = Math.ceil(nch / cols);
        const pw = Math.floor((W - gap) / cols), ph = Math.floor((H - gap) / rows);
        const fontPx = Math.round(13 * dpr), overlay = ph - gap < OVERLAY_BELOW * dpr;
        g.font = `${fontPx}px ui-monospace, "DejaVu Sans Mono", Menlo, monospace`;
        g.textBaseline = 'top';
        const charW = g.measureText('0').width;

        for (let c = 0; c < nch; c++) {
            const px = gap + (c % cols) * pw, py = gap + Math.floor(c / cols) * ph, pw2 = pw - gap, ph2 = ph - gap;
            const o = c * 6, st = f.state;
            const [period, , sid, ins, vol, note] = st.slice(o, o + 6);
            const active = period > 0 && sid < song.samples.length, col = channelColor(c, nch);
            g.fillStyle = '#1a1a24';
            g.beginPath();
            g.roundRect(px, py, pw2, ph2, 6 * dpr);
            g.fill();

            let label = String(c + 1).padStart(2, '0');
            if (active) label += `  ${noteName(note)}  ${song.samples[sid].name || song.instruments[ins] || ''}`;
            label = label.slice(0, Math.max(Math.floor((pw2 - 12 * dpr) / charW), 1));

            const wx = px + 6 * dpr, wy = overlay ? py + 4 * dpr : py + fontPx + 9 * dpr;
            const ww = Math.floor(pw2 - 22 * dpr), wh = Math.floor(py + ph2 - 6 * dpr - wy);
            if (ww >= 8 && wh >= 8) {
                const volH = active ? Math.floor(wh * Math.min(vol, 64) / 64) : 0;
                g.fillStyle = '#282834';
                g.fillRect(wx + ww + 4 * dpr, wy, 6 * dpr, wh);
                g.fillStyle = rgb(col);
                g.fillRect(wx + ww + 4 * dpr, wy + wh - volH, 6 * dpr, volH);
                const len = active ? song.samples[sid].wave.length : 0;
                if (len) {
                    const level = Math.min(vol, 64) >> 3;  // few steps, so the cache stays small
                    g.drawImage(this._wave(sid, ww, wh, col.map(v => Math.floor(v * (0.35 + 0.65 * level / 8)))), wx, wy);
                    // Positions are as of the frame's end: move from the previous frame's
                    let pos = st[o + 1];
                    const ps = prev.state;
                    if (ps[o + 2] === sid && ps[o] > 0 && Math.abs(pos - ps[o + 1]) < len / 4) pos = ps[o + 1] + frac * (pos - ps[o + 1]);
                    g.fillStyle = '#fff';
                    g.fillRect(wx + Math.floor(ww * Math.min(pos / len, 1)) - dpr, wy, 2 * dpr, wh);
                }
            }
            if (overlay) {
                g.strokeStyle = 'rgba(26,26,36,0.85)';
                g.lineWidth = 3 * dpr;
                g.lineJoin = 'round';
                g.strokeText(label, px + 6 * dpr, py + 4 * dpr);
            }
            g.fillStyle = active ? rgb(col) : '#5a5a64';
            g.fillText(label, px + 6 * dpr, py + 4 * dpr);
        }
    }

    template() {
        return html`
            <canvas></canvas>
            ${when(this.state.message, () => html`<p>${this.state.message}</p>`)}
        `;
    }

    static styles = /*css*/`
        :host {
            position: absolute;
            inset: 0;
            z-index: 2;
            background: #0e0e14;
        }

        canvas {
            display: block;
            width: 100%;
            height: 100%;
        }

        p {
            position: absolute;
            top: 45%;
            left: 1rem;
            right: 1rem;
            text-align: center;
            color: #a7b1bb;
        }
    `
}

export default defineComponent('channel-view', ChannelView);
