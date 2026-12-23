/**
 * Themes. The default look is theme.css alone; every other theme is one stylesheet in
 * themes/<id>.css, scoped to :root[data-theme="<id>"] and loaded only while it is chosen.
 *
 * index.html applies the saved theme before first paint (same key, same <link id>), so there is
 * no flash of the default. The choice is per device: a phone and a desktop can differ.
 */
import { createStore } from 'vdx/framework.js';

const STORAGE_KEY = 'mrepo-theme';
const METERS_KEY = 'mrepo-meters';
const STYLE_KEY = 'mrepo-meter-style';

// meter: what <player-readout> draws ('spectrum' | 'vu'; a click turns the spectrum into a waveform); chrome: the browser's own UI colour
export const THEMES = [
    { id: 'default', name: 'Midnight', blurb: 'Quiet and dark.', chrome: '#0e1114' },
    { id: 'llama', name: 'Llama', blurb: 'Bevelled steel, a green LCD and a spectrum analyser.', chrome: '#30324a', meter: 'spectrum' },
    { id: 'alloy', name: 'Alloy', blurb: 'Satin silver, dark outlines and a royal-blue display.', chrome: '#dfe2e8', meter: 'spectrum' },
    { id: 'gel', name: 'Gel', blurb: 'Glass, gloss and full-colour icons.', chrome: '#cfe3f5', meter: 'spectrum' },
    { id: 'obsidian', name: 'Obsidian', blurb: 'Polished black, a blue orb and a lime spectrum.', chrome: '#3d4459', meter: 'spectrum' },
    { id: 'hifi', name: 'Hi-Fi', blurb: 'Walnut, brushed aluminium and a pair of VU meters.', chrome: '#2a1a10', meter: 'vu' },
    { id: 'pocket', name: 'Pocket', blurb: 'White plastic around a small grey screen.', chrome: '#eef0ee' }
];

const isPhone = () => window.matchMedia('(pointer: coarse)').matches;

function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
}

function write(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* private mode: lasts for the visit */ }
}

const find = (id) => THEMES.find(t => t.id === id) || THEMES[0];

export const themeStore = createStore({
    id: find(document.documentElement.dataset.theme).id,
    // Off by default on phones: see player-readout.js for what the meters need
    meters: read(METERS_KEY) === null ? !isPhone() : read(METERS_KEY) === 'true',
    meterStyle: read(STYLE_KEY) === 'scope' ? 'scope' : 'spectrum'
});

/** The address bar, or the title bar of the installed app. */
function colourBrowser(id) {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = find(id).chrome;
}
colourBrowser(themeStore.state.id);  // index.html restored the theme, not this

export const currentTheme = () => find(themeStore.state.id);

let chosen = null;  // the last theme asked for in this page

function apply(id) {
    const root = document.documentElement;
    if (id === 'default') delete root.dataset.theme;
    else root.dataset.theme = id;
    colourBrowser(id);
    themeStore.state.id = id;
}

export function setTheme(id) {
    id = find(id).id;
    chosen = id;
    write(STORAGE_KEY, id);
    const old = document.getElementById('theme-link');
    if (id === 'default') {
        apply(id);
        old?.remove();
        return Promise.resolve();
    }
    // Switch once the new sheet is ready, then drop the old one: no unstyled moment between
    return new Promise((resolve) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = `themes/${id}.css`;
        link.onload = () => {
            // A later choice may have overtaken this one
            if (chosen === id) {
                document.getElementById('theme-link')?.remove();
                link.id = 'theme-link';
                apply(id);
            } else {
                link.remove();
            }
            resolve();
        };
        link.onerror = () => { link.remove(); resolve(); };
        document.head.appendChild(link);
    });
}

export function setMeters(on) {
    write(METERS_KEY, String(on));
    themeStore.state.meters = on;
}

export function toggleMeterStyle() {
    const style = themeStore.state.meterStyle === 'scope' ? 'spectrum' : 'scope';
    write(STYLE_KEY, style);
    themeStore.state.meterStyle = style;
}
