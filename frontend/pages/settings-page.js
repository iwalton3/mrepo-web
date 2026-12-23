/**
 * Settings Page
 *
 * User preferences:
 * - Default volume
 * - Dark mode
 * - Radio EOPP mode
 */

import { defineComponent, html, when, each, Component } from 'vdx/framework.js';
import { preferences, auth, ai } from '../offline/offline-api.js';
import { profile } from '#profile';
import player from '../stores/player-store.js';
import { THEMES, themeStore, currentTheme, setTheme, setMeters } from '../stores/theme-store.js';
import offlineStore, { forceReloadWithUpdate, requestCacheStatus } from '../offline/offline-store.js';
import 'vdxui/button/button.js';
import '../components/offline-settings.js';

// Low latency mode localStorage key
const LOW_LATENCY_MODE_KEY = 'music-low-latency-always';

// Detect if we're on a mobile device
function isMobileDevice() {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
           (navigator.maxTouchPoints > 0 && window.innerWidth < 768);
}

// Detect if we're on Android specifically
function isAndroid() {
    return /Android/i.test(navigator.userAgent);
}

// Get the default low latency setting (true on desktop, false on mobile)
function getDefaultLowLatency() {
    return !isMobileDevice();
}

export class SettingsPage extends Component {
    static stores = { offline: offlineStore, theme: themeStore }

    constructor(props) {
        super(props);

        // Load low latency setting from localStorage or use default
        let lowLatencyAlways;
        try {
            const stored = localStorage.getItem(LOW_LATENCY_MODE_KEY);
            lowLatencyAlways = stored !== null ? stored === 'true' : getDefaultLowLatency();
        } catch (e) {
            lowLatencyAlways = getDefaultLowLatency();
        }

        this.state = {
            isAuthenticated: false,
            user: null,
            prefs: {
                shuffle: false,
                repeatMode: 'none',
                radioEopp: true,
                radioAlgorithm: 'sca',  // 'sca' or 'clap'
                replayGainMode: 'off',
                replayGainPreamp: 0,
                replayGainFallback: -6,
                // AI Settings
                aiSearchMax: 2000,
                aiSearchDiversity: 0.3,
                aiRadioQueueDiversity: 0.3
            },
            // EQ enabled state (for display only)
            eqEnabled: player.state.eqEnabled,
            // Low latency mode (device-specific)
            lowLatencyAlways: lowLatencyAlways,

            // Audio FX settings
            crossfadeEnabled: player.state.crossfadeEnabled,
            crossfadeDuration: player.state.crossfadeDuration,
            tempoEnabled: player.state.tempoEnabled,
            tempoRate: player.state.tempoRate,
            tempoPitchLock: player.state.tempoPitchLock,
            sleepTimerMode: player.state.sleepTimerMode,
            sleepTimerMinutes: player.state.sleepTimerMinutes,
            sleepTimerTargetTime: player.state.sleepTimerTargetTime,
            sleepTimerMinimumMinutes: player.state.sleepTimerMinimumMinutes,
            sleepTimerActive: player.state.sleepTimerEndTime !== null,

            // Platform detection
            isAndroid: isAndroid(),

            // AI status
            aiEnabled: false,

            // Change password form (only rendered when the deployment's auth
            // adapter supports it - profile.auth.supportsChangePassword)
            pwCurrent: '',
            pwNew: '',
            pwConfirm: '',
            pwError: null,
            pwStatus: '',
            pwSaving: false,

            isLoading: false,
            saveStatus: ''
        };
    }

    async mounted() {
        // Check for app updates
        requestCacheStatus();

        // Check auth
        try {
            const result = await auth.checkUser();
            this.state.isAuthenticated = result.authenticated;
            this.state.user = result.user;
        } catch (e) {
            console.error('Auth check failed:', e);
        }

        // Check AI status (normalized adapter -> { available })
        try {
            const aiStatus = await ai.status();
            this.state.aiEnabled = aiStatus.available;
        } catch (e) {
            console.error('AI status check failed:', e);
            this.state.aiEnabled = false;
        }

        // Load preferences
        await this.loadPreferences();
    }

    async loadPreferences() {
        if (!this.state.isAuthenticated) return;

        this.state.isLoading = true;
        try {
            const result = await preferences.get();
            if (!result.error) {
                // Default radio algorithm to 'clap' if AI is available and user hasn't set one
                const defaultAlgo = this.state.aiEnabled ? 'clap' : 'sca';

                this.state.prefs = {
                    // Shuffle/repeat are the LIVE playback mode, owned by the
                    // player store (persisted server-side as play_mode). Read
                    // from the player — not user_preferences.shuffle/repeat_mode,
                    // which is a separate column the player never reads, so the
                    // two used to drift and the setting appeared to "not sync".
                    shuffle: player.state.shuffle,
                    repeatMode: player.state.repeatMode,
                    radioEopp: result.radio_eopp !== false,
                    radioAlgorithm: result.radio_algorithm || defaultAlgo,
                    replayGainMode: result.replay_gain_mode || 'off',
                    replayGainPreamp: result.replay_gain_preamp ?? 0,
                    replayGainFallback: result.replay_gain_fallback ?? -6,
                    // AI Settings
                    aiSearchMax: result.ai_search_max ?? 2000,
                    aiSearchDiversity: result.ai_search_diversity ?? 0.3,
                    aiRadioQueueDiversity: result.ai_radio_queue_diversity ?? 0.3
                };
            }
        } catch (e) {
            console.error('Failed to load preferences:', e);
        } finally {
            this.state.isLoading = false;
        }
    }

    async handleChangePassword() {
        this.state.pwError = null;
        this.state.pwStatus = '';

        if (this.state.pwNew !== this.state.pwConfirm) {
            this.state.pwError = 'New passwords do not match';
            return;
        }
        if (this.state.pwNew.length < 8) {
            this.state.pwError = 'New password must be at least 8 characters';
            return;
        }

        this.state.pwSaving = true;
        try {
            await auth.changePassword(this.state.pwCurrent, this.state.pwNew);
            this.state.pwStatus = 'Password changed';
            this.state.pwCurrent = '';
            this.state.pwNew = '';
            this.state.pwConfirm = '';
        } catch (e) {
            this.state.pwError = e.message || 'Failed to change password';
        } finally {
            this.state.pwSaving = false;
        }
    }

    async savePreferences() {
        if (!this.state.isAuthenticated) return;

        this.state.isLoading = true;
        this.state.saveStatus = '';

        try {
            await preferences.set({
                // shuffle/repeatMode are applied immediately via the player
                // store (handleShuffleChange/handleRepeatChange) and persisted
                // as play_mode, so they are intentionally NOT sent here — that
                // is the single source of truth.
                radioEopp: this.state.prefs.radioEopp,
                radioAlgorithm: this.state.prefs.radioAlgorithm,
                replayGainMode: this.state.prefs.replayGainMode,
                replayGainPreamp: this.state.prefs.replayGainPreamp,
                replayGainFallback: this.state.prefs.replayGainFallback,
                // AI Settings
                aiSearchMax: this.state.prefs.aiSearchMax,
                aiSearchDiversity: this.state.prefs.aiSearchDiversity,
                aiRadioQueueDiversity: this.state.prefs.aiRadioQueueDiversity
            });
            this.state.saveStatus = 'Saved!';
            setTimeout(() => this.state.saveStatus = '', 2000);
        } catch (e) {
            console.error('Failed to save preferences:', e);
            this.state.saveStatus = 'Failed to save';
        } finally {
            this.state.isLoading = false;
        }
    }

    async handleShuffleChange(e) {
        // Apply through the player store (single source of truth → play_mode).
        await player.setShuffle(e.target.checked);
        // Reflect the player's resolved state: shuffle and repeat are mutually
        // exclusive, so enabling one may clear the other.
        this.state.prefs.shuffle = player.state.shuffle;
        this.state.prefs.repeatMode = player.state.repeatMode;
    }

    async handleRepeatChange(e) {
        await player.setRepeatMode(e.target.value);
        this.state.prefs.shuffle = player.state.shuffle;
        this.state.prefs.repeatMode = player.state.repeatMode;
    }

    handleEoppChange(e) {
        this.state.prefs.radioEopp = e.target.checked;
    }

    handleRadioAlgorithmChange(e) {
        this.state.prefs.radioAlgorithm = e.target.value;
    }

    // AI Settings handlers
    handleAiSearchMaxChange(e) {
        this.state.prefs.aiSearchMax = parseInt(e.target.value, 10);
    }

    handleAiSearchDiversityChange(e) {
        this.state.prefs.aiSearchDiversity = parseFloat(e.target.value);
    }

    handleAiRadioQueueDiversityChange(e) {
        this.state.prefs.aiRadioQueueDiversity = parseFloat(e.target.value);
    }

    handleReplayGainModeChange(e) {
        this.state.prefs.replayGainMode = e.target.value;
        // Apply immediately for real-time feedback
        player.setReplayGainMode(e.target.value);
    }

    handleReplayGainPreampChange(e) {
        const value = parseFloat(e.target.value);
        this.state.prefs.replayGainPreamp = value;
        // Apply immediately for real-time feedback
        player.setReplayGainPreamp(value);
    }

    handleReplayGainFallbackChange(e) {
        const value = parseFloat(e.target.value);
        this.state.prefs.replayGainFallback = value;
        // Apply immediately for real-time feedback
        player.setReplayGainFallback(value);
    }

    handleLowLatencyChange(e) {
        const enabled = e.target.checked;
        this.state.lowLatencyAlways = enabled;

        // Save to localStorage
        try {
            localStorage.setItem(LOW_LATENCY_MODE_KEY, enabled);
        } catch (err) {}

        // Apply immediately - switch latency mode
        player.setLowLatencyAlways(enabled);
    }

    handleCrossfadeChange(e) {
        this.state.crossfadeEnabled = e.target.checked;
        player.setCrossfadeEnabled(e.target.checked);
    }

    handleCrossfadeDurationChange(e) {
        const value = parseInt(e.target.value, 10);
        this.state.crossfadeDuration = value;
        player.setCrossfadeDuration(value);
    }

    // Tempo handlers
    handleTempoToggle(e) {
        this.state.tempoEnabled = e.target.checked;
        player.setTempoEnabled(e.target.checked);
    }

    handleTempoRateChange(e) {
        const value = parseFloat(e.target.value);
        this.state.tempoRate = value;
        player.setTempoRate(value);
    }

    handlePitchLockChange(e) {
        this.state.tempoPitchLock = e.target.checked;
        player.setTempoPitchLock(e.target.checked);
    }

    formatTempo(rate) {
        return rate.toFixed(2) + 'x';
    }

    // Sleep timer handlers
    handleSleepTimerModeChange(e) {
        const mode = e.target.value;
        this.state.sleepTimerMode = mode;
        player.setSleepTimerMode(mode);
    }

    handleSleepTimerChange(e) {
        const value = parseInt(e.target.value, 10);
        this.state.sleepTimerMinutes = value;
        player.setSleepTimerMinutes(value);
    }

    handleSleepTimerTimeChange(e) {
        const time = e.target.value;
        this.state.sleepTimerTargetTime = time;
        player.setSleepTimerTargetTime(time);
    }

    handleSleepTimerMinimumChange(e) {
        const value = parseInt(e.target.value, 10);
        this.state.sleepTimerMinimumMinutes = value;
        player.setSleepTimerMinimumMinutes(value);
    }

    startSleepTimer() {
        player.startSleepTimer();
        this.state.sleepTimerActive = true;
    }

    cancelSleepTimer() {
        player.cancelSleepTimer();
        this.state.sleepTimerActive = false;
    }

    formatSleepTime(minutes) {
        if (minutes === 0) return 'Off';
        if (minutes < 60) return `${minutes} min`;
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    }

    navigateToEQ() {
        window.location.hash = '/eq/';
    }

    handleForceReload() {
        forceReloadWithUpdate();
    }

    template() {
        const {
            isAuthenticated, user, prefs, isLoading, saveStatus, eqEnabled,
            crossfadeEnabled, crossfadeDuration,
            tempoEnabled, tempoRate, tempoPitchLock,
            sleepTimerMode, sleepTimerMinutes, sleepTimerTargetTime,
            sleepTimerMinimumMinutes, sleepTimerActive, isAndroid
        } = this.state;

        const { updateAvailable, pendingVersion, cacheVersion } = this.stores.offline;

        return html`
            <div class="settings-page">
                <h1 class="page-title">Settings</h1>

                <div class="settings-section">
                    <h2>Theme</h2>
                    <p class="section-help">Applies right away, on this device only.</p>
                    <div class="theme-grid" role="radiogroup" aria-label="Theme">
                        ${each(THEMES, theme => html`
                            <button class="theme-card ${this.stores.theme.id === theme.id ? 'active' : ''}"
                                    role="radio" aria-checked="${this.stores.theme.id === theme.id ? 'true' : 'false'}"
                                    on-click="${() => setTheme(theme.id)}">
                                <span class="swatch swatch-${theme.id}" aria-hidden="true">
                                    <span class="swatch-screen"><b>03:47</b><i></i><i></i><i></i><i></i><i></i><i></i></span>
                                    <span class="swatch-play"></span>
                                </span>
                                <span class="theme-name">${theme.name}</span>
                                <span class="theme-blurb">${theme.blurb}</span>
                            </button>
                        `, theme => theme.id)}
                    </div>
                    ${when(currentTheme().meter, () => html`
                        <div class="setting-row">
                            <label>Live Meters</label>
                            <div class="setting-control">
                                <label class="toggle">
                                    <input type="checkbox" checked="${this.stores.theme.meters}"
                                           on-change="${(e) => setMeters(e.target.checked)}">
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                            <p class="setting-help">
                                Shows the level of what is playing. Uses the same audio path as the equalizer.
                                Turn it off if you hear crackling, or to save battery.
                            </p>
                        </div>
                    `)}
                </div>

                <!-- Update Available Banner -->
                ${when(updateAvailable, html`
                    <div class="update-available">
                        <div class="update-info">
                            <i class="mi mi-download update-icon"></i>
                            <span class="update-text">
                                Update available: v${cacheVersion || '?'} → v${pendingVersion}
                            </span>
                        </div>
                        <button class="update-btn" on-click="handleForceReload">
                            Reload to Update
                        </button>
                    </div>
                `)}

                ${when(!isAuthenticated, html`
                    <div class="auth-prompt">
                        <p>Please <a href="${profile.auth.loginUrl}">log in</a> to save your preferences</p>
                    </div>
                `, html`
                    <div class="user-info">
                        <span>Logged in as: <strong>${user}</strong></span>
                    </div>

                    <div class="settings-section">
                        <h2>Playback</h2>

                        <div class="setting-row">
                            <label>Default Shuffle</label>
                            <div class="setting-control">
                                <label class="toggle">
                                    <input type="checkbox" checked="${prefs.shuffle}"
                                           on-change="handleShuffleChange">
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                        </div>

                        <div class="setting-row">
                            <label>Default Repeat Mode</label>
                            <div class="setting-control">
                                <select value="${prefs.repeatMode}" on-change="handleRepeatChange">
                                    <option value="none">Off</option>
                                    <option value="all">Repeat All</option>
                                    <option value="one">Repeat One</option>
                                </select>
                            </div>
                        </div>

                        <div class="setting-row">
                            <label>Low Latency Everywhere</label>
                            <div class="setting-control">
                                <label class="toggle">
                                    <input type="checkbox" checked="${this.state.lowLatencyAlways}"
                                           on-change="handleLowLatencyChange">
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                            <p class="setting-help">
                                Use low latency mode for normal playback instead of just for visualizer.
                                Turn this off if you hear crackling or audio glitches during playback.
                            </p>
                        </div>
                    </div>

                    <div class="settings-section">
                        <h2>Tempo Adjustment</h2>
                        <p class="section-help">
                            Change playback speed while optionally preserving pitch.
                        </p>

                        <div class="setting-row">
                            <label>Enable Tempo Control</label>
                            <div class="setting-control">
                                <label class="toggle">
                                    <input type="checkbox" checked="${tempoEnabled}"
                                           on-change="handleTempoToggle">
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                        </div>

                        ${when(tempoEnabled, html`
                            <div class="setting-row">
                                <label>Speed</label>
                                <div class="setting-control">
                                    <input type="range" min="0.5" max="2.0" step="0.05"
                                           value="${tempoRate}"
                                           on-input="handleTempoRateChange">
                                    <span class="db-value">${this.formatTempo(tempoRate)}</span>
                                </div>
                            </div>

                            <div class="setting-row">
                                <label>Preserve Pitch</label>
                                <div class="setting-control">
                                    <label class="toggle">
                                        <input type="checkbox" checked="${tempoPitchLock}"
                                               on-change="handlePitchLockChange">
                                        <span class="toggle-slider"></span>
                                    </label>
                                </div>
                                <p class="setting-help">
                                    When enabled, the browser attempts to maintain pitch. Quality varies by browser.
                                    When disabled, pitch changes proportionally with speed (like vinyl).
                                </p>
                            </div>
                        `)}
                    </div>

                    ${when(isAndroid, html`
                        <div class="settings-section">
                            <h2>Sleep Timer</h2>
                            <p class="section-help">
                                Automatically pause when in background. Set a target bedtime and the
                                timer activates when you lock your phone. Great for falling asleep to music.
                            </p>

                            <div class="setting-row">
                                <label>Timer Mode</label>
                                <div class="setting-control">
                                    <select value="${sleepTimerMode}" on-change="handleSleepTimerModeChange">
                                        <option value="time">At specific time</option>
                                        <option value="duration">After duration</option>
                                    </select>
                                </div>
                            </div>

                            ${when(sleepTimerMode === 'time', html`
                                <div class="setting-row">
                                    <label>Stop At</label>
                                    <div class="setting-control">
                                        <input type="time" value="${sleepTimerTargetTime}"
                                               on-change="handleSleepTimerTimeChange">
                                    </div>
                                </div>

                                <div class="setting-row">
                                    <label>Minimum Playback</label>
                                    <div class="setting-control">
                                        <select value="${sleepTimerMinimumMinutes}" on-change="handleSleepTimerMinimumChange">
                                            <option value="0">None</option>
                                            <option value="15">15 minutes</option>
                                            <option value="30">30 minutes</option>
                                            <option value="45">45 minutes</option>
                                            <option value="60">1 hour</option>
                                            <option value="90">1.5 hours</option>
                                            <option value="120">2 hours</option>
                                            <option value="180">3 hours</option>
                                        </select>
                                    </div>
                                    <p class="setting-help">
                                        Guarantees at least this much playback if you start after the target time.
                                    </p>
                                </div>
                            `)}

                            ${when(sleepTimerMode === 'duration', html`
                                <div class="setting-row">
                                    <label>Duration</label>
                                    <div class="setting-control">
                                        <select value="${sleepTimerMinutes}" on-change="handleSleepTimerChange">
                                            <option value="0">Off</option>
                                            <option value="15">15 minutes</option>
                                            <option value="30">30 minutes</option>
                                            <option value="45">45 minutes</option>
                                            <option value="60">1 hour</option>
                                            <option value="90">1.5 hours</option>
                                            <option value="120">2 hours</option>
                                        </select>
                                    </div>
                                </div>

                                ${when(sleepTimerMinutes > 0, html`
                                    <div class="timer-actions">
                                        ${when(!sleepTimerActive,
                                            html`<cl-button severity="primary" on-click="startSleepTimer">Start Timer</cl-button>`,
                                            html`<cl-button severity="danger" on-click="cancelSleepTimer">Cancel Timer</cl-button>`
                                        )}
                                    </div>
                                `)}
                            `)}
                        </div>
                    `)}

                    <div class="settings-section">
                        <h2>Replay Gain</h2>
                        <p class="section-help">
                            Normalize volume levels across tracks. Works with native playback (MP3, FLAC).
                            Transcoded streams (tracker formats) have gain applied server-side.
                        </p>

                        <div class="setting-row">
                            <label>Mode</label>
                            <div class="setting-control">
                                <select value="${prefs.replayGainMode}" on-change="handleReplayGainModeChange">
                                    <option value="off">Off</option>
                                    <option value="track">Track</option>
                                    <option value="album">Album</option>
                                </select>
                            </div>
                            <p class="setting-help">
                                Track mode normalizes each song individually. Album mode preserves
                                dynamic range within albums (use for classical/live albums).
                            </p>
                        </div>

                        <div class="setting-row">
                            <label>Pre-amp</label>
                            <div class="setting-control">
                                <input type="range" min="-12" max="12" step="1"
                                       value="${prefs.replayGainPreamp}"
                                       on-input="handleReplayGainPreampChange">
                                <span class="db-value">${prefs.replayGainPreamp > 0 ? '+' : ''}${prefs.replayGainPreamp} dB</span>
                            </div>
                            <p class="setting-help">
                                Adjust overall output level after replay gain is applied.
                            </p>
                        </div>

                        <div class="setting-row">
                            <label>Fallback Gain</label>
                            <div class="setting-control">
                                <input type="range" min="-24" max="0" step="1"
                                       value="${prefs.replayGainFallback}"
                                       on-input="handleReplayGainFallbackChange">
                                <span class="db-value">${prefs.replayGainFallback} dB</span>
                            </div>
                            <p class="setting-help">
                                Applied to tracks without replay gain tags. -6 dB is a safe default.
                            </p>
                        </div>
                    </div>

                    <div class="settings-section">
                        <h2>Equalizer</h2>
                        <p class="section-help">
                            Audio equalizer with 10-band graphic mode or full parametric mode.
                        </p>

                        <div class="eq-link-row">
                            <div class="eq-status">
                                <span class="eq-indicator ${eqEnabled ? 'active' : ''}"></span>
                                <span>EQ is ${eqEnabled ? 'enabled' : 'disabled'}</span>
                            </div>
                            <cl-button severity="secondary" on-click="navigateToEQ">
                                Open Equalizer
                            </cl-button>
                        </div>
                    </div>

                    <div class="settings-section">
                        <h2>Radio</h2>

                        <div class="setting-row">
                            <label>Algorithm</label>
                            <div class="setting-control">
                                <select value="${prefs.radioAlgorithm}" on-change="handleRadioAlgorithmChange">
                                    <option value="sca">SCA (Genre/Artist based)</option>
                                    <option value="clap">AI Similarity (CLAP)</option>
                                </select>
                            </div>
                            <p class="setting-help">
                                SCA uses genre and artist matching for song selection.
                                AI Similarity uses machine learning to find sonically similar songs.
                            </p>
                        </div>

                        <div class="setting-row">
                            <label>EOPP Mode</label>
                            <div class="setting-control">
                                <label class="toggle">
                                    <input type="checkbox" checked="${prefs.radioEopp}"
                                           on-change="handleEoppChange">
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                            <p class="setting-help">
                                Equal Opportunity Per Person mode diversifies artist selection
                                in radio mode by occasionally picking a random artist first.
                            </p>
                        </div>
                    </div>

                    ${when(this.state.aiEnabled, () => html`
                    <div class="settings-section">
                        <h2>AI Settings</h2>
                        <p class="section-help">
                            Configure AI-powered search and radio features.
                        </p>

                        <div class="setting-row">
                            <label>Max AI Search Results</label>
                            <div class="setting-control">
                                <input type="number" value="${prefs.aiSearchMax}"
                                       on-change="handleAiSearchMaxChange"
                                       min="100" max="10000" step="100" class="number-input">
                            </div>
                            <p class="setting-help">
                                Maximum number of songs returned by AI search queries (ai:).
                            </p>
                        </div>

                        <div class="setting-row">
                            <label>Search Diversity</label>
                            <div class="setting-control slider-control">
                                <input type="range" value="${prefs.aiSearchDiversity}"
                                       on-input="handleAiSearchDiversityChange"
                                       min="0" max="1" step="0.1" class="slider">
                                <span class="slider-value">${prefs.aiSearchDiversity.toFixed(1)}</span>
                            </div>
                            <p class="setting-help">
                                Diversity for AI search and "Find Similar" (0 = most similar, 1 = most diverse).
                            </p>
                        </div>

                        <div class="setting-row">
                            <label>Queue Diversity</label>
                            <div class="setting-control slider-control">
                                <input type="range" value="${prefs.aiRadioQueueDiversity}"
                                       on-input="handleAiRadioQueueDiversityChange"
                                       min="0" max="1" step="0.1" class="slider">
                                <span class="slider-value">${prefs.aiRadioQueueDiversity.toFixed(1)}</span>
                            </div>
                            <p class="setting-help">
                                Diversity when selecting songs to add to the queue during radio playback.
                            </p>
                        </div>
                    </div>
                    `)}

                    <div class="settings-section">
                        <h2>Track Transitions</h2>
                        <p class="section-help">
                            Tracks play back to back without a gap unless crossfade is on.
                        </p>

                        <div class="setting-row">
                            <label>Crossfade</label>
                            <div class="setting-control">
                                <label class="toggle">
                                    <input type="checkbox" checked="${crossfadeEnabled}"
                                           on-change="handleCrossfadeChange">
                                    <span class="toggle-slider"></span>
                                </label>
                            </div>
                            <p class="setting-help">
                                Smoothly fade between tracks.
                            </p>
                        </div>

                        ${when(crossfadeEnabled, html`
                            <div class="setting-row">
                                <label>Crossfade Duration</label>
                                <div class="setting-control">
                                    <input type="range" min="1" max="12" step="1"
                                           value="${crossfadeDuration}"
                                           on-input="handleCrossfadeDurationChange">
                                    <span class="db-value">${crossfadeDuration}s</span>
                                </div>
                            </div>
                        `)}
                    </div>

                `)}

                ${when(isAuthenticated && profile.auth.supportsChangePassword, () => html`
                    <div class="settings-section">
                        <h2>Account</h2>
                        <p class="section-help">
                            Change the password for ${this.state.user}.
                        </p>
                        <form class="password-form" on-submit-prevent="handleChangePassword">
                            <div class="password-field">
                                <label for="pw-current">Current Password</label>
                                <input type="password" id="pw-current" x-model="pwCurrent"
                                       autocomplete="current-password" required />
                            </div>
                            <div class="password-field">
                                <label for="pw-new">New Password</label>
                                <input type="password" id="pw-new" x-model="pwNew"
                                       autocomplete="new-password" required />
                            </div>
                            <div class="password-field">
                                <label for="pw-confirm">Confirm New Password</label>
                                <input type="password" id="pw-confirm" x-model="pwConfirm"
                                       autocomplete="new-password" required />
                            </div>
                            ${when(this.state.pwError, () => html`
                                <div class="password-error">${this.state.pwError}</div>
                            `)}
                            <div class="password-actions">
                                <cl-button severity="secondary" loading="${this.state.pwSaving}">
                                    Change Password
                                </cl-button>
                                ${when(this.state.pwStatus, () => html`
                                    <span class="save-status">${this.state.pwStatus}</span>
                                `)}
                            </div>
                        </form>
                    </div>
                `)}

                <div class="settings-section">
                    <h2>Offline</h2>
                    <p class="section-help">
                        Save playlists for offline playback and manage cached data.
                    </p>
                    <offline-settings></offline-settings>
                </div>

                <div class="settings-section info-section">
                    <h2>About</h2>
                    <p>Music Player v1.0</p>
                    <p>Built with VDX-Web framework</p>
                    <p>Using Song Continuity Algorithm (SCA) for intelligent radio</p>
                </div>

                ${when(isAuthenticated, html`
                    <div class="save-section">
                        <cl-button severity="primary" on-click="savePreferences" loading="${isLoading}">
                            Save Preferences
                        </cl-button>
                        ${when(saveStatus, html`
                            <span class="save-status">${saveStatus}</span>
                        `)}
                    </div>
                `)}
            </div>
        `;
    }

    static styles = /*css*/`
        :host {
            display: block;
        }

        .settings-page {
            max-width: 720px;
            margin: 0 auto;
        }

        h1 {
            margin: 0 0 1.25rem;
        }

        /* Update Available Banner */
        .update-available {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 1rem;
            padding: 0.75rem 1rem;
            margin-bottom: 1.5rem;
            background: var(--success-100, #1b4332);
            border: 1px solid var(--success-500, #22c55e);
            border-radius: 8px;
            flex-wrap: wrap;
        }

        .update-info {
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }

        .update-icon {
            font-size: 1.25rem;
        }

        .update-text {
            font-size: 0.875rem;
            color: var(--success-500, #22c55e);
            font-weight: 500;
        }

        .update-btn {
            padding: 0.5rem 1rem;
            border: none;
            border-radius: 4px;
            background: var(--success-500, #22c55e);
            color: white;
            cursor: pointer;
            font-size: 0.8125rem;
            font-weight: 500;
            white-space: nowrap;
        }

        .update-btn:hover {
            background: var(--success-600, #16a34a);
        }

        /* Auth Prompt */
        .auth-prompt {
            text-align: center;
            padding: 2rem;
            background: var(--surface-100, #242424);
            border-radius: 8px;
            margin-bottom: 1.5rem;
            color: var(--text-secondary, #a0a0a0);
        }

        .auth-prompt a {
            color: var(--primary-400, #42a5f5);
        }

        /* User Info */
        .user-info {
            margin-bottom: 1rem;
            font-size: 0.875rem;
            color: var(--text-secondary);
        }

        /* Settings Section */
        .settings-section {
            margin-bottom: 1rem;
            padding: 1.125rem 1.25rem;
            background: var(--surface-50);
            border-radius: var(--radius-lg);
        }

        .settings-section h2 {
            margin: 0 0 0.25rem;
            font-size: 1.0625rem;
            font-weight: 700;
            color: var(--text-primary);
        }

        /* Setting Row */
        .setting-row {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            align-items: center;
            column-gap: 1.25rem;
            row-gap: 0.25rem;
            padding: 0.75rem 0;
        }

        .setting-row > label {
            font-weight: 500;
            color: var(--text-primary);
        }

        .setting-row + .setting-row {
            border-top: 1px solid var(--border-color);
        }

        .settings-section > .setting-row:last-child {
            padding-bottom: 0;
        }

        .setting-control {
            display: flex;
            align-items: center;
            gap: 0.75rem;
        }

        .setting-control input[type="range"] {
            width: 180px;
        }

        .setting-control select {
            padding: 0.5rem;
            border: 1px solid var(--surface-300, #404040);
            border-radius: 4px;
            background: var(--surface-100, #242424);
            color: var(--text-primary, #e0e0e0);
        }

        .setting-control input[type="time"] {
            padding: 0.5rem;
            border: 1px solid var(--surface-300, #404040);
            border-radius: 4px;
            background: var(--surface-100, #242424);
            color: var(--text-primary, #e0e0e0);
            font-size: 1rem;
        }

        .setting-help {
            grid-column: 1 / -1;
            max-width: 34rem;
            font-size: 0.8125rem;
            line-height: 1.45;
            color: var(--text-muted);
        }

        .section-help {
            margin: 0 0 0.5rem;
            font-size: 0.875rem;
            color: var(--text-secondary);
        }

        .db-value {
            min-width: 4rem;
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
            font-family: monospace;
        }

        /* Number input */
        .number-input {
            width: 100px;
            padding: 0.5rem;
            border: 1px solid var(--surface-300, #404040);
            border-radius: 4px;
            background: var(--surface-100, #242424);
            color: var(--text-primary, #e0e0e0);
            font-size: 0.875rem;
        }

        /* Slider with value display */
        .slider-control {
            display: flex;
            align-items: center;
            gap: 0.75rem;
        }

        .slider-control .slider {
            width: 180px;
        }

        .slider-value {
            min-width: 2.5rem;
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
            font-family: monospace;
        }

        /* Toggle Switch */
        .toggle {
            position: relative;
            display: inline-block;
            width: 48px;
            height: 24px;
            cursor: pointer;
        }

        .toggle input {
            opacity: 0;
            width: 0;
            height: 0;
        }

        .toggle-slider {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: var(--surface-300, #404040);
            border-radius: 24px;
            transition: background 0.2s;
        }

        .toggle-slider::before {
            content: '';
            position: absolute;
            width: 18px;
            height: 18px;
            left: 3px;
            bottom: 3px;
            background: var(--text-primary, #e0e0e0);
            border-radius: 50%;
            transition: transform 0.2s;
        }

        .toggle input:checked + .toggle-slider {
            background: var(--primary-500, #2196f3);
        }

        .toggle input:checked + .toggle-slider::before {
            transform: translateX(24px);
        }

        /* Save Section */
        .save-section {
            position: sticky;
            bottom: calc(-1 * var(--page-pad-bottom, 0px));  /* flush with the scroller, under its padding */
            z-index: 10;
            display: flex;
            align-items: center;
            gap: 1rem;
            padding: 0.75rem 0;
            background: var(--shell-bg);
            box-shadow: 0 6px 0 2px var(--shell-bg);  /* cards draw their outline outside themselves */
        }

        .save-status {
            font-size: 0.875rem;
            color: var(--success-500, #22c55e);
        }

        /* Account / Change Password */
        .password-form {
            display: flex;
            flex-direction: column;
            gap: 0.75rem;
            max-width: 360px;
        }

        .password-field {
            display: flex;
            flex-direction: column;
            gap: 0.25rem;
        }

        .password-field label {
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
        }

        .password-field input {
            background: var(--surface-100, #1a1a1a);
            border: 1px solid var(--surface-300, #404040);
            border-radius: 4px;
            color: var(--text-primary, #e0e0e0);
            padding: 0.5rem 0.75rem;
            font-size: 0.875rem;
        }

        .password-field input:focus {
            outline: none;
            border-color: var(--primary-400, #42a5f5);
        }

        .password-error {
            font-size: 0.875rem;
            color: var(--danger-500, #ef4444);
        }

        .password-actions {
            display: flex;
            align-items: center;
            gap: 1rem;
        }

        /* Info Section */        .info-section p {
            margin: 0.25rem 0;
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
        }

        /* EQ Link Row */
        .eq-link-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 1rem;
            padding-top: 0.5rem;
        }

        .eq-status {
            display: flex;
            align-items: center;
            gap: 0.5rem;
            color: var(--text-primary, #e0e0e0);
        }

        .eq-indicator {
            width: 10px;
            height: 10px;
            border-radius: 50%;
            background: var(--surface-400, #505050);
        }

        .eq-indicator.active {
            background: var(--success-500, #22c55e);
        }

        /* Timer Actions */
        .timer-actions {
            margin-top: 1rem;
            display: flex;
            flex-direction: column;
            gap: 0.5rem;
        }

        .timer-actions .setting-help {
            margin: 0;
        }

        /* Mobile */
        @media (max-width: 767px) {
        }

        @media (max-width: 767px) {
            .settings-section {
                padding: 1rem;
            }

            .setting-row {
                column-gap: 0.75rem;
            }

            .setting-control input[type="range"],
            .slider-control .slider {
                width: 120px;
            }
        }

        /* Theme picker. Each swatch is a drawing of its theme, not the theme itself. */
        .theme-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
            gap: 0.75rem;
            margin: 0.75rem 0;
        }

        .theme-card {
            display: flex;
            flex-direction: column;
            gap: 0.25rem;
            padding: 0.5rem 0.5rem 0.75rem;
            border: 2px solid transparent;
            border-radius: var(--radius);
            background: var(--surface-100);
            color: var(--text-primary);
            text-align: left;
            cursor: pointer;
        }

        .theme-card:hover {
            background: var(--surface-200);
        }

        .theme-card.active {
            border-color: var(--primary-400);
        }

        .theme-name {
            margin-top: 0.375rem;
            padding: 0 0.25rem;
            font-weight: 600;
        }

        .theme-blurb {
            padding: 0 0.25rem;
            font-size: 0.8125rem;
            line-height: 1.35;
            color: var(--text-secondary);
        }

        .swatch {
            width: 100%;
            display: flex;
            align-items: center;
            gap: 10px;
            height: 72px;
            padding: 0 12px;
            border-radius: 6px;
            overflow: hidden;
        }

        .swatch-screen {
            flex: 1;
            display: flex;
            align-items: flex-end;
            gap: 2px;
            height: 34px;
            padding: 6px 8px;
        }

        .swatch-screen b {
            margin-right: auto;
            align-self: center;
            font-size: 16px;
            font-weight: 400;
        }

        .swatch-screen i {
            width: 3px;
            height: 40%;
            background: currentColor;
        }

        .swatch-screen i:nth-of-type(2n) { height: 85%; }
        .swatch-screen i:nth-of-type(3n) { height: 60%; }

        .swatch-play {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 34px;
            height: 34px;
            border-radius: 50%;
        }

        .swatch-play::before {
            content: '';
            margin-left: 3px;
            border: solid transparent;
            border-width: 6px 0 6px 10px;
            border-left-color: currentColor;
        }

        .swatch-default { background: #14181c; color: #e9edf1; }
        .swatch-default .swatch-screen { align-items: center; }
        .swatch-default .swatch-screen i { display: none; }
        .swatch-default .swatch-play { background: #62a9f7; color: #0e1114; }

        .swatch-llama { background: linear-gradient(#5a5d80, #35374f); }
        .swatch-llama .swatch-screen { background: #000; color: #2bf52b; box-shadow: inset 1px 1px 0 #1b1c2b, inset -1px -1px 0 #8386ad; }
        .swatch-llama b { font-family: 'mrepo Pixel', monospace; }
        .swatch-llama .swatch-play { border-radius: 0; height: 26px; background: linear-gradient(#cdd8df, #b3c1ca); color: #1c2b36; box-shadow: inset 1px 1px 0 #f4f8fa, inset -1px -1px 0 #55636e; }

        .swatch-alloy { background: linear-gradient(#f7f8fa, #dfe2e8 30%, #b9bfca); }
        .swatch-alloy .swatch-screen { background: radial-gradient(circle, rgba(8, 20, 66, 0.5) 0.9px, transparent 1.1px) 0 0 / 4px 4px, linear-gradient(#7d9fdc, #3f6cb8 14%, #21468c); color: #f4f7ff; border-radius: 7px; box-shadow: inset 0 0 0 2px #0f1c42; }
        .swatch-alloy b { font-family: 'mrepo Pixel', monospace; }
        .swatch-alloy .swatch-play { background: radial-gradient(circle at 50% 28%, #fff 30%, #dcdfe6 72%, #b4bac6); color: #2456c4; border: 2px solid #1d2331; box-shadow: 0 0 0 3px #7c8494; }

        .swatch-obsidian { background: linear-gradient(#6a7390, #3d4459 48%, #0c0e14 50%, #14171f); color: #fff; }
        .swatch-obsidian .swatch-screen i { background: #9be80c; }
        .swatch-obsidian .swatch-play { background: radial-gradient(75% 48% at 50% 104%, #46d6ff, transparent 78%), linear-gradient(#a9b7ec, #6f86dd 47%, #0b2fb5 49%, #1750c4); box-shadow: 0 0 0 2px #0a0c12, 0 0 0 3px rgba(150, 162, 190, 0.6); }

        .swatch-gel { background: linear-gradient(#3f6e9c 0 48%, #12324f 50%, #1d4a70); color: #fff; }
        .swatch-gel .swatch-screen i { background: #8fd8ff; }
        .swatch-gel .swatch-play { background: radial-gradient(circle at 50% 120%, #7fe0ff, #1b7fd6 60%, #0c4f9c); box-shadow: inset 0 12px 8px -6px rgba(255, 255, 255, 0.75), 0 0 0 2px rgba(255, 255, 255, 0.35); }

        .swatch-hifi { background: linear-gradient(90deg, #5b3418 0 8px, transparent 8px calc(100% - 8px), #5b3418 calc(100% - 8px)), linear-gradient(#d8d4c9, #a9a498); padding: 0 18px; }
        .swatch-hifi .swatch-screen { background: #150e08; color: #ffb347; border-radius: 3px; box-shadow: inset 0 2px 4px #000; }
        .swatch-hifi b { font-family: 'mrepo Pixel', monospace; }
        .swatch-hifi .swatch-play { background: conic-gradient(#f4f2ec, #99948a, #f4f2ec, #99948a, #f4f2ec); color: #2a2420; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.5); }

        .swatch-pocket { background: linear-gradient(#fdfefd, #dfe3e0); }
        .swatch-pocket .swatch-screen { background: #c3ccc0; color: #20281f; border-radius: 4px; box-shadow: inset 0 0 0 1px #8d968b; }
        .swatch-pocket b { font-family: 'mrepo Pixel', monospace; }
        .swatch-pocket .swatch-screen i { display: none; }
        .swatch-pocket .swatch-play { background: #f3f5f3; color: #8d968b; box-shadow: 0 0 0 1px #c5cbc6, inset 0 0 0 8px #e4e8e4; }

        @media (max-width: 767px) {
            .theme-grid {
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 0.5rem;
            }

            .swatch {
                gap: 6px;
                padding: 0 8px;
            }

            .swatch-screen {
                padding: 6px;
            }

            .swatch-screen i:nth-of-type(n+4) {
                display: none;
            }
        }
    `
}

export default defineComponent('settings-page', SettingsPage);
