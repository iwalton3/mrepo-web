/**
 * Scroll To Top Button
 *
 * A floating button that appears when the user scrolls down,
 * allowing them to quickly return to the top of the page.
 */

import { defineComponent, html, when, Component } from 'vdx/framework.js';

export class ScrollToTop extends Component {
    static props = {
        threshold: 200  // How far to scroll before showing the button
    }

    constructor(props) {
        super(props);

        this.state = {
            visible: false
        };
    }

    mounted() {
        this._scrollHandler = () => this._checkScroll();
        window.addEventListener('scroll', this._scrollHandler, true);
        // Initial check
        requestAnimationFrame(() => this._checkScroll());
    }

    unmounted() {
        if (this._scrollHandler) {
            window.removeEventListener('scroll', this._scrollHandler, true);
        }
    }

    _checkScroll() {
        // Get the main content container (shell's scrollable area)
        const mainContent = document.querySelector('div.router-wrapper');
        if (!mainContent) return;

        const scrollTop = mainContent.scrollTop;
        const shouldShow = scrollTop > this.props.threshold;

        if (shouldShow !== this.state.visible) {
            this.state.visible = shouldShow;
        }
    }

    scrollToTop() {
        const mainContent = document.querySelector('div.router-wrapper');
        if (mainContent) {
            mainContent.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }

    template() {
        return html`
            ${when(this.state.visible, html`
                <button class="scroll-to-top-btn" on-click="scrollToTop" title="Scroll to top">
                    <svg viewBox="0 0 24 24" width="24" height="24">
                        <path fill="currentColor" d="M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z"/>
                    </svg>
                </button>
            `)}
        `;
    }

    static styles = /*css*/`
        :host {
            display: block;
        }

        .scroll-to-top-btn {
            position: fixed;
            bottom: calc(var(--dock-h) + 16px);
            right: 20px;
            width: 40px;
            height: 40px;
            border-radius: 50%;
            background: var(--surface-300);
            color: var(--text-primary);
            border: none;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            box-shadow: var(--shadow-pop);
            transition: background 0.15s;
            z-index: 90;
            animation: fadeIn 0.2s ease-out;
        }

        .scroll-to-top-btn:hover {
            background: var(--surface-400);
        }

        @keyframes fadeIn {
            from {
                opacity: 0;
                transform: translateY(10px);
            }
            to {
                opacity: 1;
                transform: translateY(0);
            }
        }

    `
}

export default defineComponent('scroll-to-top', ScrollToTop);
