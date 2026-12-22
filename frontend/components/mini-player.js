/**
 * Mini Player Component
 *
 * The docked player shown under every page that has no transport of its own.
 * Phone: song, play, next, and a progress line. Wider: transport, seek bar and volume.
 */

import { defineComponent, html, when, contain, Component } from 'vdx/framework.js';
import { debounce } from 'vdx/utils.js';
import { player, playerStore } from '../stores/player-store.js';
import { coverStyle } from './cover.js';

export class MiniPlayer extends Component {
    static stores = { player: playerStore }

    constructor(props) {
        super(props);

        this.state = {};
    }

    mounted() {
        // Create debounced volume setter (50ms) for smoother slider interaction
        this._debouncedSetVolume = debounce((value) => {
            player.setVolume(value / 100);
        }, 50);
    }

    handlePlayPause() {
        player.togglePlayPause();
    }

    handlePrevious() {
        player.previous();
    }

    handleNext() {
        player.next();
    }

    formatTime(seconds) {
        if (!seconds || isNaN(seconds)) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    getProgressPercent() {
        const { currentTime, duration } = this.stores.player;
        if (!duration) return 0;
        // Clamp to 100% to handle edge cases during song transitions
        return Math.min(100, (currentTime / duration) * 100);
    }

    handleSeek(e) {
        const song = this.stores.player.currentSong;
        const duration = this.stores.player.duration;
        if (!song || !duration || song.seekable === false || song.seekable === 0) return;

        const rect = e.currentTarget.getBoundingClientRect();
        const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        player.seek(percent * duration);
    }

    isSeekable() {
        const song = this.stores.player.currentSong;
        return song && song.seekable !== false && song.seekable !== 0;
    }

    handleVolumeChange(e) {
        const value = parseFloat(e.target.value);
        this._debouncedSetVolume(value);
    }

    handleToggleMute() {
        player.toggleMute();
    }

    getVolumeIcon() {
        const { volume, muted } = this.stores.player;
        if (muted || volume === 0) return 'mute';
        return volume > 0.5 ? 'volume' : 'volume-low';
    }

    openNowPlaying() {
        window.location.hash = '/';
    }

    template() {
        const song = this.stores.player.currentSong;
        const isPlaying = this.stores.player.isPlaying;
        const isLoading = this.stores.player.isLoading;
        const scaEnabled = this.stores.player.scaEnabled;

        if (!song) {
            return html`
                <div class="mini-player empty">
                    <div class="empty-message">No song playing</div>
                </div>
            `;
        }

        return html`
            <div class="mini-player">
                <button class="song-info" on-click="openNowPlaying" title="Open Now Playing">
                    <span class="cover" style="${coverStyle(song)}"></span>
                    <span class="song-text">
                        <span class="title">${song.title}</span>
                        <span class="artist">
                            ${when(scaEnabled, () => html`<i class="mi mi-radio radio-indicator" title="Radio Mode"></i>`)}
                            ${song.artist || 'Unknown'}
                        </span>
                    </span>
                </button>

                <div class="controls">
                    <button class="ctrl-btn prev-btn" on-click="handlePrevious" title="Previous" aria-label="Previous">
                        <i class="mi mi-prev"></i>
                    </button>
                    <button class="ctrl-btn play-btn"
                            on-click="handlePlayPause"
                            title="${isPlaying ? 'Pause' : 'Play'}"
                            aria-label="${isPlaying ? 'Pause' : 'Play'}">
                        <i class="mi ${isLoading ? 'mi-spin' : (isPlaying ? 'mi-pause' : 'mi-play')}"></i>
                    </button>
                    <button class="ctrl-btn next-btn" on-click="handleNext" title="Next" aria-label="Next">
                        <i class="mi mi-next"></i>
                    </button>
                </div>

                <!-- Isolated: re-runs on every time update -->
                ${contain(() => html`
                    <div class="progress-row">
                        <span class="time">${this.formatTime(this.stores.player.currentTime)}</span>
                        <div class="progress-bar ${this.isSeekable() ? 'seekable' : ''}"
                             on-click="handleSeek">
                            <div class="progress-track">
                                <div class="progress-fill" style="width: ${this.getProgressPercent()}%"></div>
                            </div>
                        </div>
                        <span class="time">${this.formatTime(this.stores.player.duration)}</span>
                    </div>
                `)}

                <div class="volume-section">
                    <button class="ctrl-btn volume-btn" on-click="handleToggleMute"
                            title="${this.stores.player.muted ? 'Unmute' : 'Mute'}"
                            aria-label="${this.stores.player.muted ? 'Unmute' : 'Mute'}">
                        <i class="mi mi-${this.getVolumeIcon()}"></i>
                    </button>
                    <input type="range" class="volume-slider" min="0" max="100" aria-label="Volume"
                           value="${this.stores.player.muted ? 0 : Math.round(this.stores.player.volume * 100)}"
                           on-input="handleVolumeChange">
                </div>
            </div>
        `;
    }

    static styles = /*css*/`
        :host {
            display: block;
        }

        /* Same three columns and height as the Now Playing bar, so the controls stay put when
           one replaces the other. */
        .mini-player {
            display: grid;
            grid-template: "song controls volume" 44px "song progress volume" 24px
                / minmax(0, 1fr) minmax(0, 480px) minmax(0, 1fr);
            column-gap: 1.5rem;
            align-items: center;
            padding: 0.5rem 1rem;
            background: var(--bar-bg);
            border-top: 1px solid var(--border-color);
        }

        .mini-player.empty {
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 56px;
        }

        .empty-message {
            color: var(--text-muted);
            font-size: 0.875rem;
        }

        .song-info {
            grid-area: song;
            display: flex;
            align-items: center;
            gap: 0.75rem;
            min-width: 0;
            padding: 0;
            border: none;
            background: none;
            text-align: left;
            cursor: pointer;
        }

        .cover {
            width: 52px;
        }

        .song-text {
            display: flex;
            flex-direction: column;
            gap: 2px;
            min-width: 0;
        }

        .title,
        .artist {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .title {
            font-size: 0.875rem;
            font-weight: 600;
            color: var(--text-primary);
        }

        .song-info:hover .title {
            text-decoration: underline;
        }

        .artist {
            font-size: 0.8125rem;
            color: var(--text-secondary);
        }

        .radio-indicator {
            margin-right: 0.25rem;
            color: var(--success-500);
        }

        .controls {
            grid-area: controls;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 0.75rem;
        }

        .ctrl-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 36px;
            height: 36px;
            border: none;
            border-radius: 50%;
            background: none;
            color: var(--text-secondary);
            font-size: 1rem;
            cursor: pointer;
            transition: color 0.15s, background 0.15s;
        }

        .ctrl-btn:hover {
            color: var(--text-primary);
            background: var(--surface-200);
        }

        .play-btn,
        .play-btn:hover {
            width: 40px;
            height: 40px;
            background: var(--text-primary);
            color: var(--shell-bg);
        }

        .play-btn:hover {
            background: #fff;
        }

        .progress-row {
            grid-area: progress;
            display: flex;
            align-items: center;
            gap: 0.625rem;
        }

        .time {
            min-width: 2.5rem;
            font-size: 0.75rem;
            font-variant-numeric: tabular-nums;
            color: var(--text-muted);
        }

        .time:first-child {
            text-align: right;
        }

        .progress-bar {
            flex: 1;
            display: flex;
            align-items: center;
            height: 24px;
        }

        .progress-bar.seekable {
            cursor: pointer;
        }

        .progress-track {
            flex: 1;
            height: 4px;
            border-radius: 2px;
            overflow: hidden;
            background: var(--surface-300);
        }

        .progress-fill {
            height: 100%;
            background: var(--text-secondary);
        }

        .seekable:hover .progress-fill {
            background: var(--primary-400);
        }

        .volume-section {
            grid-area: volume;
            display: flex;
            align-items: center;
            justify-content: flex-end;
            gap: 0.25rem;
        }

        .volume-slider {
            width: 110px;
            cursor: pointer;
        }

        @media (max-width: 767px) {
            .mini-player {
                position: relative;
                display: flex;
                gap: 0.5rem;
                padding: 0.5rem 0.5rem 0.5rem 0.75rem;
            }

            .mini-player.empty {
                display: none;
            }

            .song-info {
                flex: 1;
            }

            .cover {
                width: 42px;
            }

            .volume-section,
            .prev-btn,
            .time {
                display: none;
            }

            .controls {
                gap: 0;
            }

            .ctrl-btn,
            .play-btn,
            .play-btn:hover {
                width: 44px;
                height: 44px;
                background: none;
                color: var(--text-primary);
                font-size: 1.125rem;
            }

            /* The progress line sits on the bar's top edge; the bar opens Now Playing to seek */
            .progress-row {
                position: absolute;
                top: -1px;
                left: 0;
                right: 0;
                pointer-events: none;
            }

            .progress-bar {
                height: 2px;
            }

            .progress-track {
                height: 2px;
                border-radius: 0;
                background: transparent;
            }

            .progress-fill {
                background: var(--primary-400);
            }
        }

        @media (min-width: 768px) and (max-width: 1023px) {
            .mini-player {
                grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) auto;
                column-gap: 1rem;
            }

            .volume-slider {
                width: 72px;
            }
        }
    `
}

export default defineComponent('mini-player', MiniPlayer);
