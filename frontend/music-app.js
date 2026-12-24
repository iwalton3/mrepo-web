/**
 * Music Player Application
 *
 * Main application shell with responsive layout and routing.
 */

import { defineComponent, html, Component } from 'vdx/framework.js';
import { enableRouting, getRouter } from 'vdx/router.js';
import { auth, playlists as playlistsApi } from './offline/offline-api.js';
import { initializeOfflineStore } from './offline/offline-store.js';
import { profile } from '#profile';
import './components/music-shell.js';
import 'vdxui/overlay/toast.js';
import { rememberScroll } from './scroll-memory.js';
import { notify } from './stores/notify.js';

// Import pages (lazy loaded). Deployment-specific pages (login, admin) are NOT
// referenced here - their lazy imports live in profile.auth.extraRoutes so the
// private build never statically or dynamically imports those public-only files.
const loadNowPlaying = () => import('./pages/now-playing.js');
const loadVisualizer = () => import('./pages/visualizer-page.js');
const loadBrowse = () => import('./pages/browse-page.js');
const loadSearch = () => import('./pages/quick-search-page.js');
const loadPlaylists = () => import('./pages/playlists-page.js');
const loadRadio = () => import('./pages/radio-page.js');
const loadHistory = () => import('./pages/history-page.js');
const loadSettings = () => import('./pages/settings-page.js');
const loadEQ = () => import('./pages/eq-page.js');
const loadLoopSong = () => import('./pages/loopsong-page.js');
const loadNotFound = () => import('./pages/not-found-page.js');

export class MusicApp extends Component {
    constructor(props) {
        super(props);

        this.state = {
            user: null,
            authenticated: false,
            isAdmin: false,
            // tab: label on the phone tab bar; items without one go in its "More" sheet
            menuItems: [
                { key: 'now-playing', label: 'Now Playing', icon: 'disc', route: '/', tab: 'Playing' },
                { key: 'search', label: 'Search', icon: 'search', route: '/search/', tab: 'Search' },
                { key: 'browse', label: 'Browse', icon: 'library', route: '/browse/', tab: 'Browse' },
                { key: 'playlists', label: 'Playlists', icon: 'playlist', route: '/playlists/', tab: 'Playlists' },
                { key: 'radio', label: 'Radio', icon: 'radio', route: '/radio/' },
                { key: 'history', label: 'History', icon: 'history', route: '/history/' },
                { key: 'visualizer', label: 'Visualizer', icon: 'wave', route: '/visualizer/', group: 'Sound' },
                { key: 'eq', label: 'Equalizer', icon: 'eq', route: '/eq/', group: 'Sound' },
                { key: 'settings', label: 'Settings', icon: 'settings', route: '/settings/', group: 'System' }
            ],
            route: '/'
        };
    }

    // Null on pages that are not in the menu (login, loopsong, 404)
    get activeItem() {
        const route = this.state.route;
        const item = this.state.menuItems.find(i =>
            i.route === '/' ? route === '/' : route.startsWith(i.route));
        return item ? item.key : null;
    }

    async mounted() {
        // Always use dark mode for music app
        document.body.classList.add('dark');

        // Initialize offline store first (loads cached favorites, etc.)
        // This must complete before other components try to check favorites.
        // It reads local IndexedDB, so it's fast and safe to await.
        try {
            await initializeOfflineStore();
        } catch (e) {
            console.error('Failed to initialize offline store:', e);
        }

        // Setup routing immediately so a page always renders. This must NOT be
        // gated behind auth.checkUser() (a network call with no timeout) - a hung
        // connection would otherwise leave the outlet permanently blank.
        this._setupRouting();
        this._forgetScroll = rememberScroll(this.querySelector('.router-wrapper'));

        // Set initial active item based on hash
        this._updateRoute();
        window.addEventListener('hashchange', this._updateRoute);
        window.addEventListener('session-ended', this._sessionEnded);

        // Check authentication AFTER routing is live. This only populates the
        // user badge/admin menu and warms the playlist/favorites cache - pages
        // don't need it to render.
        try {
            const result = await auth.checkUser();
            if (!this._isMounted) return;
            this.state.authenticated = result.authenticated;
            this.state.user = result.user;

            // Admin surface is a deployment capability (profile.auth.hasAdmin).
            // On builds without it (site auth), skip capability parsing, the
            // setup redirect, and the admin menu entry entirely.
            if (profile.auth.hasAdmin) {
                // capabilities can be 'admin', 'admin,user', or array ['admin', 'user']
                const caps = result.capabilities;
                this.state.isAdmin = Array.isArray(caps)
                    ? caps.includes('admin')
                    : (caps && caps.includes('admin'));

                // If setup is required (no users exist), redirect to login/setup
                if (result.setupRequired) {
                    window.location.hash = '/login/';
                }

                // Add admin menu item if user is admin (insert before Settings)
                if (this.state.isAdmin) {
                    const items = [...this.state.menuItems];
                    const settingsIndex = items.findIndex(i => i.key === 'settings');
                    items.splice(settingsIndex, 0, {
                        key: 'admin',
                        label: 'Admin',
                        icon: 'shield',
                        route: '/admin/',
                        group: 'System'
                    });
                    this.state.menuItems = items;
                }
            }

            // If authenticated, cache favorites by loading playlists
            // This ensures favorites are available for offline use
            if (result.authenticated) {
                playlistsApi.list().catch(e => {
                    // Ignore errors - will use cached data if available
                    console.warn('Failed to refresh playlists cache:', e);
                });
            }
        } catch (e) {
            console.error('Failed to check auth:', e);
        }
    }

    _setupRouting() {
        const outlet = this.querySelector('router-outlet');
        if (!outlet) {
            console.error('music-app: <router-outlet> not found - routing not initialized, app will render blank. Check the template markup.');
            return;
        }

        // enableRouting warns and merges on a second call; if the shell ever
        // remounts, reattach the outlet to the existing router instead
        const existing = getRouter();
        if (existing) {
            existing.setOutlet(outlet);
            return;
        }

        enableRouting(outlet, {
            // Main routes
            '/': {
                component: 'now-playing-page',
                load: loadNowPlaying
            },
            '/visualizer/': {
                component: 'visualizer-page',
                load: loadVisualizer
            },
            '/browse/': {
                component: 'browse-page',
                load: loadBrowse
            },
            // Specific route MUST be registered before the greedy wildcard,
            // otherwise the insertion-order pattern loop in _findRoute matches
            // '/browse/:path*/' first and this route becomes unreachable.
            '/browse/path/:encodedPath/': {
                component: 'browse-page',
                load: loadBrowse
            },
            '/browse/:path*/': {
                component: 'browse-page',
                load: loadBrowse
            },
            '/search/': {
                component: 'quick-search-page',
                load: loadSearch
            },
            '/radio/': {
                component: 'radio-page',
                load: loadRadio
            },
            '/playlists/': {
                component: 'playlists-page',
                load: loadPlaylists
            },
            '/playlists/:id/': {
                component: 'playlists-page',
                load: loadPlaylists
            },
            '/share/:token/': {
                component: 'playlists-page',
                load: loadPlaylists
            },
            '/history/': {
                component: 'history-page',
                load: loadHistory
            },
            '/settings/': {
                component: 'settings-page',
                load: loadSettings
            },
            '/eq/': {
                component: 'eq-page',
                load: loadEQ
            },
            // Deployment-specific routes (e.g. /login/ + /admin/ on the
            // public build). Empty object on builds without them, so the
            // public-only page files are never imported here.
            ...(profile.auth.extraRoutes || {}),
            '/loopsong/:uuid/': {
                component: 'loopsong-page',
                load: loadLoopSong
            },

            // Backward-compatibility redirects from /music/* to /*
            '/music/': { redirect: '/' },
            '/music/visualizer/': { redirect: '/visualizer/' },
            '/music/browse/': { redirect: '/browse/' },
            // Specific redirect before the greedy wildcard (same reason as above).
            '/music/browse/path/:encodedPath/': { redirect: '/browse/path/$1/' },
            '/music/browse/:path*/': { redirect: '/browse/$1/' },
            '/music/search/': { redirect: '/search/' },
            '/music/radio/': { redirect: '/radio/' },
            '/music/playlists/': { redirect: '/playlists/' },
            '/music/playlists/:id/': { redirect: '/playlists/$1/' },
            '/music/share/:token/': { redirect: '/share/$1/' },
            '/music/history/': { redirect: '/history/' },
            '/music/settings/': { redirect: '/settings/' },
            '/music/eq/': { redirect: '/eq/' },
            '/music/loopsong/:uuid/': { redirect: '/loopsong/$1/' },

            // Catch-all: unmatched routes fall back to this via _findRoute
            // instead of silently rendering the root (Now Playing) page.
            '/404': {
                component: 'not-found-page',
                load: loadNotFound
            }
        });
    }

    _updateRoute() {
        // The router takes an address with or without its closing slash
        this.state.route = (window.location.hash.slice(1) || '/').split('?')[0].replace(/\/?$/, '/');
    }

    unmounted() {
        window.removeEventListener('hashchange', this._updateRoute);
        window.removeEventListener('session-ended', this._sessionEnded);
        this._forgetScroll?.();
    }

    /** Not a reload: what is downloaded plays on, and the plays that wait for a sync stay (api/session.js) */
    _sessionEnded() {
        this.state.authenticated = this.state.isAdmin = false;
        this.state.user = null;
        this.state.menuItems = this.state.menuItems.filter(i => i.key !== 'admin');
        notify('You have been signed out. Sign in to go on.', 'warn');
    }

    async handleLogout() {
        try {
            await auth.logout();
        } catch (e) {
            console.error('Logout failed:', e);
        }
        // Reload to reset all cached auth/user state
        window.location.hash = '/';
        window.location.reload();
    }

    handleActiveItemChange(e) {
        const key = e.detail?.value;
        if (!key) return;

        // Find the menu item by key and navigate to its route
        const item = this.state.menuItems.find(m => m.key === key);
        if (item?.route) {
            window.location.hash = item.route;
        }
    }

    template() {
        const active = this.activeItem;

        return html`
            <music-shell
                menuItems="${this.state.menuItems}"
                activeItem="${active}"
                user="${this.state.user}"
                authenticated="${this.state.authenticated}"
                loginUrl="${profile.auth.loginUrl}"
                canLogout="${!!profile.auth.supportsLogout}"
                immersive="${active === 'now-playing' || active === 'visualizer'}"
                on-logout="handleLogout"
                on-change="handleActiveItemChange">
                <div class="router-wrapper ${active === 'now-playing' || active === 'visualizer' ? 'immersive' : ''}">
                    <router-outlet></router-outlet>
                </div>
            </music-shell>

            <cl-toast position="bottom-center"></cl-toast>
        `;
    }

    static styles = /*css*/`
        :host {
            display: block;
            height: 100%;
            width: 100%;
            background: var(--shell-bg);
            color: var(--text-primary);
        }

        .router-wrapper {
            height: 100%;
            overflow: auto;
            --page-pad-bottom: 2rem;
            padding: 1.25rem 1rem var(--page-pad-bottom);
            background: var(--shell-bg);
            /* This is the app's scroll container, and pages windowed with
               createWindowing replace batches of rows inside it. Chrome's
               scroll anchoring (notably on Android) compensates for replaced
               anchor content by walking the scroll position up - a selection
               toggle in a long playlist jumped the view up by
               visible+buffer rows. Windowed content manages its own
               positioning; anchoring must be off. */
            overflow-anchor: none;
        }

        .router-wrapper.immersive {
            padding: 0;
        }

        @media (max-width: 767px) {
            .router-wrapper {
                --page-pad-bottom: 1.5rem;
                padding: 0.75rem 0.5rem var(--page-pad-bottom);
            }
        }
    `
}

export default defineComponent('music-app', MusicApp);
