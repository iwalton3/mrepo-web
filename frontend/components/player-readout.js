/**
 * The display part of a player bar: elapsed time and a level meter. Renders nothing unless the
 * theme asks for it (THEMES[].meter), and the theme's stylesheet decides where it goes.
 *
 * The meter shows the real signal. It reads a branch of the Web Audio chain, which exists only
 * once something needs it (EQ, crossfade...); plain playback has none. With meters on, this
 * component builds the chain when playback starts - a gap of a moment, once per visit. That is
 * why meters default to off on phones, where plain playback is the kinder path in the background.
 * With no chain the canvas is hidden rather than faked.
 */
import { defineComponent, html, when, createEffect, Component } from 'vdx/framework.js';
import { player, playerStore } from '../stores/player-store.js';
import { themeStore, currentTheme, toggleMeterStyle } from '../stores/theme-store.js';

const cssVar = (style, name, fallback) => style.getPropertyValue(name).trim() || fallback;

export class PlayerReadout extends Component {
    static stores = { player: playerStore, theme: themeStore }

    constructor(props) {
        super(props);
        this.state = { live: false };
    }

    mounted() {
        this._levels = [];
        this._onVisibility = () => this._sync();
        document.addEventListener('visibilitychange', this._onVisibility);
        // Two bars exist at once and only one is on screen; only that one may draw
        this._observer = new IntersectionObserver((entries) => {
            this._onScreen = entries[entries.length - 1].isIntersecting;
            this._sync();
        });
        // The bar, not this element: a theme may lay the readout out with display: contents
        this._observer.observe(this.closest('.player-bar') || this);
        this._stopWatching = createEffect(() => {
            this._wanted = this.stores.theme.meters && !!currentTheme().meter;
            this._playing = this.stores.player.isPlaying;
            this._themeId = this.stores.theme.id;
            this._look = null;
            this._levels = [];
            this._sync();
        }).dispose;
    }

    unmounted() {
        document.removeEventListener('visibilitychange', this._onVisibility);
        this._observer.disconnect();
        this._stopWatching?.();
        this._release();
    }

    /** As it always worked: click the spectrum for the oscilloscope, and back. */
    nextMeter() {
        if (currentTheme().meter === 'vu') return;
        this._levels = [];
        toggleMeterStyle();
    }

    formatTime(seconds) {
        if (!seconds || isNaN(seconds)) return '00:00';
        return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
    }

    async _sync() {
        const active = this._wanted && this._onScreen && !document.hidden;
        if (!active) return this._release();
        if (this._playing && !this._tap) {
            const tap = await player.openTap();
            // Things may have moved on while the chain was being built
            if (!this._isMounted || !this._wanted || !this._onScreen || document.hidden || this._tap) {
                tap?.close();
                return;
            }
            this._tap = tap;
            this.state.live = !!tap;
        }
        if (this._tap && !this._raf) this._raf = requestAnimationFrame(this._frame);
    }

    _release() {
        cancelAnimationFrame(this._raf);
        this._raf = null;
        this._tap?.close();
        this._tap = null;
    }

    _frame(now) {
        this._raf = null;
        const canvas = this.querySelector('.meter');
        if (!this._tap || !canvas) return;
        if (!this._tap.attach()) {
            // The chain was rebuilt (latency mode, visualizer); tap the new one
            this._release();
            this._sync();
            return;
        }
        const dt = Math.min(0.1, (now - (this._last || now)) / 1000);
        this._last = now;
        const kind = currentTheme().meter === 'vu' ? 'vu' : this.stores.theme.meterStyle;
        const draw = { vu: this._drawVu, scope: this._drawScope, spectrum: this._drawSpectrum }[kind];
        const moving = draw(canvas, dt);
        // Paused: let it fall to rest, then stop drawing until playback resumes
        if (this._playing || moving) this._raf = requestAnimationFrame(this._frame);
    }

    /** Canvas sized to its box, plus the theme's colours. Cached until the theme changes. */
    _prepare(canvas) {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!this._look || this._look.w !== w || this._look.h !== h) {
            const dpr = window.devicePixelRatio || 1;
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            const style = getComputedStyle(canvas);
            this._look = {
                w, h, dpr,
                low: cssVar(style, '--meter-low', '#3fc274'),
                mid: cssVar(style, '--meter-mid', '#eeb04a'),
                high: cssVar(style, '--meter-high', '#ea6a6a'),
                peak: cssVar(style, '--meter-peak', '#a7b1bb'),
                cell: parseFloat(cssVar(style, '--meter-cell', '2')),    // segment height, px; 0 = solid
                bar: parseFloat(cssVar(style, '--meter-bar', '3')),      // bar width, px
                gap: parseFloat(cssVar(style, '--meter-gap', '1')),
                ink: cssVar(style, '--meter-ink', '#2b1a0c'),
                needle: cssVar(style, '--meter-needle', '#1c1108'),
                face: style.fontFamily
            };
        }
        const ctx = canvas.getContext('2d');
        ctx.setTransform(this._look.dpr, 0, 0, this._look.dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        return ctx;
    }

    _drawSpectrum(canvas, dt) {
        const ctx = this._prepare(canvas);
        const { low, mid, high, peak, cell, dpr } = this._look;
        // In device pixels, each size rounded once: rounding positions instead would make neighbours
        // differ, and not rounding smears every edge on a screen scaled to 125%
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const w = canvas.width, h = canvas.height;
        const px = (size) => Math.max(1, Math.round(size * dpr));
        const bar = px(this._look.bar), gap = px(this._look.gap), line = px(cell ? 1 : 1.5);
        const lit = px(cell), pitch = lit + px(1);
        const count = Math.max(1, Math.floor((w + gap) / (bar + gap)));
        const left = (w - count * (bar + gap) + gap) >> 1;
        const bands = this._tap.spectrum(count);
        let moving = false;

        for (let i = 0; i < count; i++) {
            const was = this._levels[i] || { v: 0, peak: 0, hold: 0 };
            const v = Math.max(this._playing ? bands[i] : 0, was.v - dt * 1.9);
            const hold = v >= was.peak ? 0.35 : was.hold - dt;
            const top = v >= was.peak ? v : hold > 0 ? was.peak : Math.max(v, was.peak - dt * 0.7);
            this._levels[i] = { v, peak: top, hold };
            if (top > 0.01) moving = true;

            const x = left + i * (bar + gap);
            if (cell) {
                const cells = Math.floor(h / pitch);
                for (let c = 0; c < Math.round(v * cells); c++) {
                    const at = c / cells;
                    ctx.fillStyle = at > 0.8 ? high : at > 0.5 ? mid : low;
                    ctx.fillRect(x, h - (c + 1) * pitch, bar, lit);
                }
                const p = Math.round(top * cells);
                if (p > 0) {
                    ctx.fillStyle = peak;
                    ctx.fillRect(x, h - p * pitch, bar, line);
                }
            } else {
                const height = Math.round(v * h);
                const fill = ctx.createLinearGradient(0, h, 0, 0);
                fill.addColorStop(0, low);
                fill.addColorStop(1, high);
                ctx.fillStyle = fill;
                ctx.fillRect(x, h - height, bar, height);
                ctx.fillStyle = peak;
                if (top > 0.01) ctx.fillRect(x, Math.max(0, Math.round(h - top * h) - line), bar, line);
            }
        }
        return moving;
    }

    /** Oscilloscope: the wave itself, started at a rising edge so it holds still like a real one. */
    _drawScope(canvas, dt) {
        const ctx = this._prepare(canvas);
        const { w, h, low, high } = this._look;
        const wave = this._tap.wave();
        const span = wave.length >> 1;
        let start = 1;
        while (start < span && !(wave[start - 1] < 0 && wave[start] >= 0)) start++;
        if (start === span) start = 1;

        const loud = this._playing ? 1 : 0;
        this._levels[0] = (this._levels[0] ?? 0) + (loud - (this._levels[0] ?? 0)) * (1 - Math.exp(-dt / 0.12));
        const gain = this._levels[0] * h * 0.62;
        ctx.beginPath();
        for (let x = 0; x <= w; x++) {
            const y = h / 2 - Math.max(-0.46 * h, Math.min(0.46 * h, wave[start + Math.floor(x / w * (span - 1))] * gain));
            if (x) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
        }
        ctx.lineJoin = 'round';
        for (const [colour, width, alpha] of [[low, 5, 0.45], [low, 2.5, 0.9], [high, 1.1, 1]]) {
            ctx.strokeStyle = colour;
            ctx.lineWidth = width;
            ctx.globalAlpha = alpha;
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
        return this._levels[0] > 0.01;
    }

    /** Two moving-coil meters. The needle takes ~300 ms to a steady tone, as the standard asks. */
    _drawVu(canvas, dt) {
        const ctx = this._prepare(canvas);
        const { w, h, ink, high, needle, face } = this._look;
        const levels = this._tap.rms();
        const each = w / 2;
        let moving = false;

        for (let ch = 0; ch < 2; ch++) {
            // -20..+3 VU across the scale; 0 VU sits at -14 dBFS, roughly where loud music averages
            const vu = this._playing && levels[ch] > 0 ? 20 * Math.log10(levels[ch]) + 14 : -40;
            const target = Math.max(0, Math.min(1.04, Math.pow(10, vu / 20) / Math.pow(10, 3 / 20)));
            const was = this._levels[ch] ?? 0;
            const now = was + (target - was) * (1 - Math.exp(-dt / 0.09));
            this._levels[ch] = now;
            if (now > 0.004) moving = true;

            const cx = each * ch + each / 2, cy = h * 1.32, r = h * 1.0;
            const angle = (t) => (-46 + 92 * t) * Math.PI / 180;
            const at = (t, len) => [cx + Math.sin(angle(t)) * len, cy - Math.cos(angle(t)) * len];
            ctx.save();
            ctx.beginPath();
            ctx.rect(each * ch, 0, each, h);
            ctx.clip();

            const zero = Math.pow(10, -3 / 20);
            const arc = (from, to, colour, width) => {
                ctx.beginPath();
                ctx.arc(cx, cy, r, angle(from) - Math.PI / 2, angle(to) - Math.PI / 2);
                ctx.strokeStyle = colour;
                ctx.lineWidth = width;
                ctx.stroke();
            };
            arc(0, zero, ink, 1);
            arc(zero, 1, high, 2.5);
            for (const mark of [-20, -10, -7, -5, -3, -1, 0, 1, 2, 3]) {
                const t = Math.pow(10, (mark - 3) / 20);
                const [x1, y1] = at(t, r), [x2, y2] = at(t, r + (mark % 5 === 0 || mark === 3 ? 5 : 3));
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.strokeStyle = mark > 0 ? high : ink;
                ctx.lineWidth = 1;
                ctx.stroke();
            }
            ctx.fillStyle = ink;
            ctx.font = `600 ${Math.max(7, Math.round(h * 0.17))}px ${face}`;
            ctx.textAlign = 'center';
            ctx.fillText('VU', cx, h * 0.72);

            const [nx, ny] = at(now, r + 2);
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(nx, ny);
            ctx.strokeStyle = needle;
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.restore();
        }
        return moving;
    }

    template() {
        const wanted = !!currentTheme().meter;
        return html`
            <div class="readout ${this.state.live && this.stores.theme.meters ? 'live' : ''}" aria-hidden="true">
                ${when(wanted, () => html`
                    <span class="readout-time">${this.formatTime(this.stores.player.currentTime)}</span>
                    <canvas class="meter" title="${currentTheme().meter === 'vu' ? '' : 'Click: spectrum or waveform'}" on-click-stop="nextMeter"></canvas>
                `)}
            </div>
        `;
    }

    static styles = /*css*/`
        :host {
            display: none;
        }

        .readout {
            display: flex;
            align-items: center;
        }

        /* No signal to show: take no room */
        .readout:not(.live) .meter {
            display: none;
        }
    `
}

export default defineComponent('player-readout', PlayerReadout);
