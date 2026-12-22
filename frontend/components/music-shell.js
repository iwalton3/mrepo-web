/**
 * App shell: navigation and the docked player around the routed page.
 *
 * Desktop: sidebar + page, player under the page. Tablet: the sidebar is an icon rail.
 * Phone: page, player, bottom tabs; what does not fit in the tabs is in the "More" sheet.
 * All three are one DOM laid out by CSS. The page itself is the default slot, so it keeps its
 * element (and scroll position) across every resize.
 */
import { defineComponent, html, when, each, Component, boolProp } from 'vdx/framework.js';
import './mini-player.js';

/**
 * @fires change - detail: { value } - the activated nav item key
 */
export class MusicShell extends Component {
    static props = {
        menuItems: [],      // [{ key, label, icon, group, tab? }] - tab: on the phone tab bar
        activeItem: null,
        user: null,
        authenticated: false,
        loginUrl: '',
        canLogout: false,
        // The page brings its own transport (Now Playing, Visualizer): no padding, no docked player
        immersive: false
    }

    constructor(props) {
        super(props);
        this.state = { sheetOpen: false };
    }

    mounted() {
        // --dock-h is what fixed-position elements (selection bars, scroll-to-top, toasts) must
        // clear. Set on the root because dialogs and menus can sit outside this element.
        const measure = () => {
            const main = this.querySelector('.main-content');
            if (!main) return;
            const h = Math.max(0, Math.round(window.innerHeight - main.getBoundingClientRect().bottom));
            document.documentElement.style.setProperty('--dock-h', `${h}px`);
        };
        this._dockObserver = new ResizeObserver(measure);
        this._dockObserver.observe(this.querySelector('.main-content'));
        this._onKey = (e) => { if (e.key === 'Escape') this.closeSheet(); };
        window.addEventListener('keydown', this._onKey);
    }

    unmounted() {
        this._dockObserver?.disconnect();
        window.removeEventListener('keydown', this._onKey);
        document.documentElement.style.removeProperty('--dock-h');
    }

    get groups() {
        const groups = [];
        for (const item of this.props.menuItems) {
            let g = groups.find(x => x.name === (item.group || ''));
            if (!g) groups.push(g = { name: item.group || '', items: [] });
            g.items.push(item);
        }
        return groups;
    }

    get tabs() {
        return this.props.menuItems.filter(i => i.tab);
    }

    get sheetItems() {
        return this.props.menuItems.filter(i => !i.tab);
    }

    select(item) {
        this.closeSheet();
        this.emitChange(null, item.key);
    }

    toggleSheet() {
        this.state.sheetOpen = !this.state.sheetOpen;
    }

    closeSheet() {
        this.state.sheetOpen = false;
    }

    logout() {
        this.closeSheet();
        this.dispatchEvent(new CustomEvent('logout'));
    }

    renderAccount() {
        return html`
            ${when(this.props.authenticated, () => html`
                <span class="user-badge" title="${this.props.user}">
                    <i class="mi mi-user"></i><span class="user-name">${this.props.user}</span>
                </span>
                ${when(this.props.canLogout, () => html`
                    <button class="logout-btn" on-click="logout" title="Log out" aria-label="Log out">
                        <i class="mi mi-logout"></i>
                    </button>
                `)}
            `, () => html`
                <a href="${this.props.loginUrl}" class="login-link" on-click="closeSheet">
                    <i class="mi mi-login"></i><span class="user-name">Login</span>
                </a>
            `)}
        `;
    }

    template() {
        const active = this.props.activeItem;
        const immersive = boolProp(this.props.immersive);
        const sheetOpen = this.state.sheetOpen;

        return html`
            <div class="shell ${immersive ? 'immersive' : ''}">
                <aside class="sidebar">
                    <div class="brand"><i class="mi mi-disc"></i><span class="brand-name">mrepo</span></div>
                    <nav class="sidebar-nav" aria-label="Main">
                        ${each(this.groups, group => html`
                            <div class="nav-group">
                                ${when(group.name, () => html`<div class="nav-heading">${group.name}</div>`)}
                                ${each(group.items, item => html`
                                    <button class="nav-item ${active === item.key ? 'active' : ''}"
                                            aria-current="${active === item.key ? 'page' : 'false'}"
                                            title="${item.label}"
                                            on-click="${() => this.select(item)}">
                                        <i class="mi mi-${item.icon}"></i>
                                        <span class="nav-label">${item.label}</span>
                                    </button>
                                `, item => item.key)}
                            </div>
                        `, group => group.name)}
                    </nav>
                    <div class="account">${this.renderAccount()}</div>
                </aside>

                <main class="main-content">${this.props.children}</main>

                <div class="player-dock"><mini-player></mini-player></div>

                <nav class="tabbar" aria-label="Main">
                    ${each(this.tabs, item => html`
                        <button class="tab-item ${active === item.key && !sheetOpen ? 'active' : ''}"
                                aria-current="${active === item.key ? 'page' : 'false'}"
                                on-click="${() => this.select(item)}">
                            <i class="mi mi-${item.icon}"></i>
                            <span>${item.tab}</span>
                        </button>
                    `, item => item.key)}
                    <button class="tab-item tab-more ${sheetOpen || (active && this.sheetItems.some(i => i.key === active)) ? 'active' : ''}"
                            aria-expanded="${sheetOpen ? 'true' : 'false'}"
                            on-click="toggleSheet">
                        <i class="mi mi-menu"></i>
                        <span>More</span>
                    </button>
                </nav>

                ${when(sheetOpen, () => html`
                    <div class="sheet-overlay" on-click="closeSheet"></div>
                    <div class="sheet" role="dialog" aria-label="More">
                        <div class="sheet-grid">
                            ${each(this.sheetItems, item => html`
                                <button class="sheet-item ${active === item.key ? 'active' : ''}"
                                        on-click="${() => this.select(item)}">
                                    <i class="mi mi-${item.icon}"></i>
                                    <span>${item.label}</span>
                                </button>
                            `, item => item.key)}
                        </div>
                        <div class="account">${this.renderAccount()}</div>
                    </div>
                `)}
            </div>
        `;
    }

    static styles = /*css*/`
        :host {
            display: block;
            height: 100vh;
            overflow: hidden;
        }

        @supports (height: 100dvh) {
            :host {
                height: 100dvh;
            }
        }

        .shell {
            display: grid;
            grid-template: "side main" minmax(0, 1fr) "side dock" auto / 224px minmax(0, 1fr);
            height: 100%;
            background: var(--shell-bg);
            padding-left: env(safe-area-inset-left, 0px);
            padding-right: env(safe-area-inset-right, 0px);
        }

        .main-content {
            grid-area: main;
            min-width: 0;
            min-height: 0;
            overflow: hidden;
        }

        .player-dock {
            grid-area: dock;
            min-width: 0;
        }

        .immersive .player-dock {
            display: none;
        }

        .tabbar,
        .sheet,
        .sheet-overlay {
            display: none;
        }

        /* Sidebar */
        .sidebar {
            grid-area: side;
            display: flex;
            flex-direction: column;
            min-height: 0;
            background: var(--sidebar-bg);
            border-right: 1px solid var(--border-color);
        }

        .brand {
            display: flex;
            align-items: center;
            gap: 0.625rem;
            padding: 1.125rem 1.25rem 0.875rem;
            font-size: 1.125rem;
            font-weight: 700;
            letter-spacing: -0.02em;
        }

        .brand .mi {
            color: var(--primary-400);
        }

        .sidebar-nav {
            flex: 1;
            overflow-y: auto;
            padding: 0 0.625rem;
        }

        .nav-group {
            margin-bottom: 1rem;
        }

        .nav-heading {
            padding: 0.25rem 0.75rem 0.375rem;
            font-size: 0.75rem;
            color: var(--text-muted);
        }

        .nav-item {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            width: 100%;
            height: 38px;
            padding: 0 0.75rem;
            border: none;
            border-radius: 8px;
            background: none;
            color: var(--text-secondary);
            font-size: 0.9375rem;
            font-weight: 500;
            text-align: left;
            cursor: pointer;
            transition: background 0.15s, color 0.15s;
        }

        .nav-item:hover {
            background: var(--surface-100);
            color: var(--text-primary);
        }

        .nav-item.active {
            background: var(--surface-200);
            color: var(--text-primary);
        }

        .nav-item.active .mi {
            color: var(--primary-400);
        }

        /* Account */
        .account {
            display: flex;
            align-items: center;
            gap: 0.5rem;
            min-height: 60px;
            padding: 0.625rem 0.75rem 0.625rem 1.375rem;
            border-top: 1px solid var(--border-color);
        }

        .user-badge,
        .login-link {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            flex: 1;
            min-width: 0;
            color: var(--text-secondary);
            font-size: 0.875rem;
            text-decoration: none;
        }

        .user-name {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .login-link:hover {
            color: var(--text-primary);
        }

        .logout-btn {
            width: 36px;
            height: 36px;
            border: none;
            border-radius: 8px;
            background: none;
            color: var(--text-muted);
            cursor: pointer;
        }

        .logout-btn:hover {
            background: var(--surface-200);
            color: var(--text-primary);
        }

        /* Tablet: icon rail */
        @media (min-width: 768px) and (max-width: 1023px) {
            .shell {
                grid-template-columns: 64px minmax(0, 1fr);
            }

            .brand-name,
            .nav-label,
            .nav-heading,
            .account .user-badge,
            .account .user-name {
                display: none;
            }

            .brand,
            .nav-item,
            .account {
                justify-content: center;
                padding-left: 0;
                padding-right: 0;
            }

            .nav-item {
                height: 44px;
            }

            .login-link {
                flex: none;
            }
        }

        /* Phone */
        @media (max-width: 767px) {
            .shell {
                grid-template: "main" minmax(0, 1fr) "dock" auto "tabs" auto / minmax(0, 1fr);
                padding-top: env(safe-area-inset-top, 0px);
            }

            .sidebar {
                display: none;
            }

            .tabbar {
                grid-area: tabs;
                display: flex;
                position: relative;
                z-index: 902;
                background: var(--bar-bg);
                border-top: 1px solid var(--border-color);
                padding-bottom: env(safe-area-inset-bottom, 0px);
            }

            .tab-item {
                flex: 1;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                gap: 2px;
                height: 54px;
                border: none;
                background: none;
                color: var(--text-muted);
                font-size: 0.6875rem;
                font-weight: 500;
                cursor: pointer;
            }

            .tab-item .mi {
                font-size: 1.1875rem;
            }

            .tab-item.active {
                color: var(--primary-300);
            }

            .sheet-overlay {
                display: block;
                position: fixed;
                inset: 0;
                z-index: 900;
                background: rgba(0, 0, 0, 0.6);
                animation: fade 0.15s ease-out;
            }

            .sheet {
                display: block;
                position: fixed;
                left: 0;
                right: 0;
                bottom: calc(54px + env(safe-area-inset-bottom, 0px));
                z-index: 901;
                padding: 1rem 0.75rem 0;
                background: var(--surface-50);
                border-radius: var(--radius-lg) var(--radius-lg) 0 0;
                box-shadow: var(--shadow-pop);
                animation: rise 0.2s ease-out;
            }

            .sheet-grid {
                display: grid;
                grid-template-columns: repeat(3, 1fr);
                gap: 0.5rem;
                padding-bottom: 1rem;
            }

            .sheet-item {
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                gap: 0.5rem;
                height: 80px;
                border: none;
                border-radius: var(--radius);
                background: var(--surface-100);
                color: var(--text-primary);
                font-size: 0.8125rem;
                cursor: pointer;
            }

            .sheet-item .mi {
                font-size: 1.25rem;
                color: var(--text-secondary);
            }

            .sheet-item.active,
            .sheet-item.active .mi {
                color: var(--primary-300);
            }

            .sheet .account {
                padding: 0.5rem 0.5rem 0.5rem 0.75rem;
            }

            .sheet .logout-btn {
                width: 44px;
                height: 44px;
            }
        }

        @keyframes fade {
            from { opacity: 0; }
        }

        @keyframes rise {
            from { opacity: 0; transform: translateY(24px); }
        }
    `
}

export default defineComponent('music-shell', MusicShell);
