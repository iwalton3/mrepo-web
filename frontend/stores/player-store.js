/**
 * Player Store - Audio playback state management
 *
 * Manages:
 * - Current song and playback state
 * - Server-side queue management
 * - SCA (radio) mode integration
 * - Audio element control
 * - Media Session API for Android background playback
 */

import { createStore, versionedList } from 'vdx/framework.js';
import { notify } from './notify.js';
import { withEngine, moduleFailed } from '../modules/engine.js';
import { getStreamUrl, history, queue as queueApi, playback, sca, radio, preferences, songs as songsApi, playlists as playlistsApi, getDeviceId, getCurrentQueueSeq, canPlayAny, NONE_DOWNLOADED, shouldUseOffline } from '../offline/offline-api.js';
import { getAudioUrl } from '../offline/offline-audio.js';
import { profile } from '#profile';
import offlineStore from '../offline/offline-store.js';
import * as offlineDb from '../offline/offline-db.js';
import { isSyncing } from '../offline/sync-manager.js';
import {
    NOISE_LOOP_SECONDS, NOISE_DETECTOR_MS,
    createNoiseSquarerCurve, createNoiseGateCurve, onePoleCoefficients,
    noiseThresholdScale, noiseLevelToLinear, noiseLoopMixGain
} from './noise-dsp.js';
import { LOUDNESS_FILTERS, loudnessGainsForSettings, loudnessResponseDb } from './loudness-dsp.js';
import { setBiquadQ } from './biquad-q.js';
import { appToast } from '../stores/notify.js';

/**
 * Convert decibels to linear gain multiplier.
 */
function dbToLinear(db) {
    return Math.pow(10, db / 20);
}

/**
 * Calculate effective volume with replay gain applied.
 */
function calculateReplayGainVolume(baseVolume, song, mode, preamp, fallback) {
    if (mode === 'off' || !song) return baseVolume;

    // Get gain value (prefer album if mode is album)
    let gainDb = mode === 'album' && song.replay_gain_album != null
        ? song.replay_gain_album
        : song.replay_gain_track;

    // Use fallback if no gain tag
    if (gainDb == null) gainDb = fallback;

    // Apply preamp
    gainDb += preamp;

    // Clamp to prevent extreme values (-24 to +12 dB)
    gainDb = Math.max(-24, Math.min(12, gainDb));

    // Convert to linear and apply to volume
    const linearGain = dbToLinear(gainDb);
    return Math.min(1.0, baseVolume * linearGain);
}

const LOCAL_STORAGE_KEY = 'music-player-local';
const LOCAL_STORAGE_EQ_KEY = 'music-player-eq';
const LOCAL_STORAGE_AUDIO_FX_KEY = 'music-player-audio-fx';
const LOCAL_STORAGE_SHUFFLE_HISTORY_KEY = 'music-player-shuffle-history';
const LOW_LATENCY_MODE_KEY = 'music-low-latency-always';
let currentLatencyMode = '';

// Track changes hand off between the two elements (see play()). The next song
// is preloaded this long before the end, and an automatic advance starts it
// this close to the end, while the old element is still playing. The lead is
// timed from currentTime, which can run ~150 ms off the wall clock (measured in
// headless Chrome): a lead under that lets the old element end first.
const PRELOAD_LEAD_S = 30;
const HANDOFF_LEAD_S = 0.3;
// Within this of its end the old element is left to finish rather than silenced
const HANDOFF_FINISH_S = 0.5;

/**
 * Load audio effects settings from localStorage.
 * Includes: crossfeed, crossfade, tempo
 */
function loadAudioFXSettings() {
    try {
        const saved = localStorage.getItem(LOCAL_STORAGE_AUDIO_FX_KEY);
        if (saved) {
            return JSON.parse(saved);
        }
    } catch (e) {
        console.error('Failed to load audio FX settings:', e);
    }
    return null;
}

/**
 * Save audio effects settings to localStorage.
 */
function saveAudioFXSettings(settings) {
    try {
        localStorage.setItem(LOCAL_STORAGE_AUDIO_FX_KEY, JSON.stringify(settings));
    } catch (e) {
        console.error('Failed to save audio FX settings:', e);
    }
}

/**
 * Load shuffle history from localStorage.
 * History stores {uuid, index} objects to handle duplicate songs correctly.
 * Falls back gracefully from old UUID-only format.
 */
function loadShuffleHistory() {
    try {
        const saved = localStorage.getItem(LOCAL_STORAGE_SHUFFLE_HISTORY_KEY);
        if (saved) {
            const history = JSON.parse(saved);
            if (Array.isArray(history)) {
                // Migrate old UUID-only format to new {uuid, index} format
                return history.map(entry => {
                    if (typeof entry === 'string') {
                        // Old format: just UUID, use -1 as unknown index
                        return { uuid: entry, index: -1 };
                    }
                    return entry;
                });
            }
        }
    } catch (e) {
        console.error('Failed to load shuffle history:', e);
    }
    return [];
}

/**
 * Save shuffle history to localStorage.
 */
function saveShuffleHistory(history) {
    try {
        localStorage.setItem(LOCAL_STORAGE_SHUFFLE_HISTORY_KEY, JSON.stringify(history));
    } catch (e) {
        console.error('Failed to save shuffle history:', e);
    }
}

/**
 * Clear shuffle history from localStorage.
 */
function clearShuffleHistory() {
    try {
        localStorage.removeItem(LOCAL_STORAGE_SHUFFLE_HISTORY_KEY);
    } catch (e) {
        console.error('Failed to clear shuffle history:', e);
    }
}

/**
 * Detect if we're on a mobile device.
 */
export function isMobileDevice() {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
           (navigator.maxTouchPoints > 0 && window.innerWidth < 768);
}

/**
 * Get the default low latency setting (true on desktop, false on mobile).
 */
function getDefaultLowLatency() {
    return !isMobileDevice();
}

/**
 * Load low latency setting from localStorage.
 */
function loadLowLatencySetting() {
    try {
        const stored = localStorage.getItem(LOW_LATENCY_MODE_KEY);
        return stored !== null ? stored === 'true' : getDefaultLowLatency();
    } catch (e) {
        return getDefaultLowLatency();
    }
}

// Standard 10-band EQ frequencies
export const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];



/**
 * Load local-only state from localStorage (things that don't go to server).
 */
function loadLocalState() {
    try {
        const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (saved) {
            return JSON.parse(saved);
        }
    } catch (e) {
        console.error('Failed to load local player state:', e);
    }
    return null;
}

/**
 * Save local-only state to localStorage.
 * Note: queueIndex is stored server-side for cross-device sync.
 * currentSongUuid is saved locally only to validate currentTime on refresh.
 * volume is device-specific (different devices have different output levels).
 */
function saveLocalState(state) {
    try {
        const toSave = {
            currentSongUuid: state.currentSong?.uuid,
            currentTime: state.currentTime,
            muted: state.muted,
            volume: state.volume
        };
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(toSave));
    } catch (e) {
        console.error('Failed to save local player state:', e);
    }
}

/**
 * Load EQ settings from localStorage.
 */
function loadEQSettings() {
    try {
        const saved = localStorage.getItem(LOCAL_STORAGE_EQ_KEY);
        if (saved) {
            return JSON.parse(saved);
        }
    } catch (e) {
        console.error('Failed to load EQ settings:', e);
    }
    return null;
}

/**
 * Save EQ settings to localStorage.
 */
function saveEQSettings(enabled, gains) {
    try {
        localStorage.setItem(LOCAL_STORAGE_EQ_KEY, JSON.stringify({
            enabled,
            gains
        }));
    } catch (e) {
        console.error('Failed to save EQ settings:', e);
    }
}

/**
 * Load parametric EQ state from localStorage.
 */
function loadParametricEQState() {
    try {
        const mode = localStorage.getItem('music-eq-advanced');
        if (mode !== 'true') return null;

        const saved = localStorage.getItem('music-player-eq-active');
        if (saved) {
            const state = JSON.parse(saved);
            // Bands are always cached locally (both presets and custom)
            const bands = state.bands || state.customBands;
            if (bands && bands.length > 0) {
                return bands;
            }
        }
    } catch (e) {
        console.error('Failed to load parametric EQ state:', e);
    }
    return null;
}

// Load any local state
const local = loadLocalState();
const eqSettings = loadEQSettings();
const parametricBands = loadParametricEQState();
const audioFXSettings = loadAudioFXSettings();

/**
 * Create the player store with initial state.
 */
export const playerStore = createStore({
    // Current track (set from server's queueIndex)
    currentSong: null,

    // Playback state
    isPlaying: false,
    isPaused: false,
    isLoading: false,
    currentTime: 0,  // Validated against server song after load
    duration: 0,
    buffered: 0,

    // Audio settings (device-specific, loaded from localStorage)
    volume: local?.volume ?? 1.0,
    muted: local?.muted || false,

    // Replay gain settings (loaded from server preferences)
    replayGainMode: 'off',      // 'off', 'track', 'album'
    replayGainPreamp: 0,        // dB adjustment (-12 to +12)
    replayGainFallback: -6,     // Default gain for untagged tracks (dB)

    // Queue (server-side) - versionedList: raw items (perf with large playlists),
    // but structural edits (.replace()/splice/index) auto-bump a reactive version.
    queue: versionedList([]),
    queueIndex: 0,

    // Mode
    shuffle: false,
    repeatMode: 'none',  // 'none', 'all', 'one' - maps to server's play_mode
    scaEnabled: false,   // Server-side SCA radio mode
    aiRadioEnabled: true, // Use AI for radio queue population when available
    aiRadioAvailable: false, // Whether AI radio is available on server
    tempQueueMode: false,  // Temp queue mode - local-only queue that doesn't sync

    // Error state
    error: null,

    // Server sync state
    serverLoaded: false,
    // True once the initial queue load/restore attempt has finished (success,
    // failure, or temp-queue restore) - UI uses this to distinguish "still
    // loading" from a genuinely empty queue
    queueLoaded: false,

    // EQ settings (device-specific, loaded from localStorage)
    eqEnabled: eqSettings?.enabled || false,
    eqGains: eqSettings?.gains || [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],

    // Audio FX settings (device-specific, loaded from localStorage)
    // Crossfeed - mixes left/right channels to simulate speakers on headphones
    // Negative values widen stereo by subtracting opposite channel
    crossfeedEnabled: audioFXSettings?.crossfeedEnabled || false,
    crossfeedLevel: audioFXSettings?.crossfeedLevel ?? 0,  // -100 to +100, default 0 (off)
    crossfeedDelayMs: audioFXSettings?.crossfeedDelayMs ?? 0,  // 0-5ms delay on cross-channels
    crossfeedShadowHz: audioFXSettings?.crossfeedShadowHz ?? 0,  // 0=off, 500-3000Hz head shadow filter

    // Crossfade between tracks
    crossfadeEnabled: audioFXSettings?.crossfadeEnabled || false,
    crossfadeDuration: audioFXSettings?.crossfadeDuration ?? 3,  // Seconds, default 3

    // Tempo adjustment
    tempoEnabled: audioFXSettings?.tempoEnabled || false,
    tempoRate: audioFXSettings?.tempoRate ?? 1.0,  // 0.5 to 2.0, default 1.0
    tempoPitchLock: audioFXSettings?.tempoPitchLock ?? true,  // Pitch compensation (requires SoundTouch)

    // Loudness compensation (psychoacoustic volume)
    // Boosts bass/treble at lower volumes to counteract Fletcher-Munson effect
    loudnessEnabled: audioFXSettings?.loudnessEnabled || false,
    loudnessReferenceSPL: audioFXSettings?.loudnessReferenceSPL ?? 80,  // 60-90 dB, what SPL does 100% volume produce?
    loudnessStrength: audioFXSettings?.loudnessStrength ?? 100,  // 0-150%, intensity multiplier
    loudnessMixPhon: audioFXSettings?.loudnessMixPhon ?? 80,  // 75-90 phon, level the music was mixed at
    loudnessUseMixReference: audioFXSettings?.loudnessUseMixReference ?? false,  // false: flat at 100% volume; true: flat at the mix level

    // Sleep timer (Android background playback)
    sleepTimerMode: audioFXSettings?.sleepTimerMode ?? 'time',  // 'duration' or 'time'
    sleepTimerMinutes: audioFXSettings?.sleepTimerMinutes ?? 0,  // 0 = disabled (for duration mode)
    sleepTimerTargetTime: audioFXSettings?.sleepTimerTargetTime ?? '23:00',  // HH:MM (for time mode)
    sleepTimerMinimumMinutes: audioFXSettings?.sleepTimerMinimumMinutes ?? 0,  // Minimum playback after target time (0 = indefinite if past target)
    sleepTimerEndTime: null,  // Runtime: Date.now() + minutes when timer started

    // Comfort noise (fills silence with background noise)
    noiseEnabled: audioFXSettings?.noiseEnabled || false,
    noiseMode: audioFXSettings?.noiseMode ?? 'white',    // 'white' or 'grey'
    noiseTilt: audioFXSettings?.noiseTilt ?? 0,          // -100 (dark/bass) to +100 (bright/treble)
    noisePower: audioFXSettings?.noisePower ?? -24,      // -60 to 0 dB
    // 0 = always on. Pinned to always-on on mobile: the gating sidechain is
    // extra work in the render graph, and background playback on a locked
    // phone is exactly where that margin matters. Clamped rather than
    // defaulted so a value stored by a previous build can't re-enable gating
    // on a device whose Threshold slider is hidden.
    noiseThreshold: isMobileDevice() ? 0 : (audioFXSettings?.noiseThreshold ?? -36),  // -60 to 0 dB
    noiseAttack: audioFXSettings?.noiseAttack ?? 25      // 25 (instant) to 2000 ms, log scale
});

/**
 * Audio Controller Class
 *
 * Wraps HTML5 Audio element with Media Session API support.
 */
class AudioController {
    constructor(store) {
        this.store = store;

        // Two elements: every track change hands off from one to the other
        // (play()), and crossfade mixes them. With a Web Audio pipeline, both
        // feed the mixer (the dual pipeline).
        this._audioElements = [new Audio(), new Audio()];  // Both always exist
        this._audioSources = [null, null];          // MediaElementSourceNodes (only used in dual mode)
        this._replayGainNodes = [null, null];       // GainNodes for per-source ReplayGain (dual mode only)
        this._fadeGains = [null, null];             // GainNodes for crossfade volume
        this._mixerGain = null;                     // Combines both sources (null when crossfade disabled)
        this._primaryIndex = 0;                     // Which element is "primary" (0 or 1)
        this._dualPipelineActive = false;           // true once the Web Audio pipeline is built

        // Legacy aliases for compatibility
        this.audio = this._audioElements[0];
        this.preloadAudio = this._audioElements[1]; // The next song loads here

        this.preloadedSong = null;     // Song whose src is set on preloadAudio
        this._preloadingUuid = null;   // _preloadNext() in flight for this song
        this._preloadSeq = 0;
        this._shufflePick = null;      // {index, uuid}: next shuffle song, chosen early to preload it
        this._handoffTimer = null;
        this._advancedFrom = null;     // Element an automatic advance already left; see _handleTrackEnd
        this.playStartTime = null;
        this._currentHistoryId = null;  // ID of current history entry (for updating on end/skip)
        this._saveInterval = null;
        this._pipelineRebuild = null;  // In-flight switchLatencyMode(); see that method
        this._rebuilds = 0;            // How many were asked for
        this._audioSourceVersion = 0;  // Incremented when primary audio source changes
        this._audioSourceCallbacks = [];  // Callbacks notified when source changes
        this._serverSyncPending = false;
        this._eqFilters = null;  // Web Audio API BiquadFilterNodes for EQ
        this._isExitingTempQueue = false;  // Guard against race conditions when exiting temp queue
        this._tempQueueExitTime = 0;  // Timestamp of last temp queue exit (cooldown for refresh)

        // Shuffle history for back button - stores song UUIDs, persisted to localStorage
        this._shuffleHistory = loadShuffleHistory();
        this._shuffleHistoryMaxSize = 50;

        // Crossfade state
        this._crossfadeInProgress = false;
        this._crossfadeSkipRamp = false;
        this._crossfadeSeekLockout = false;  // Prevents repeated seeks from triggering multiple crossfades

        // Loudness compensation state
        this._loudnessInitialized = false;
        this._loudnessInternalConnected = false;  // Track internal node connections
        this._userVolumeGain = null;      // GainNode for user volume (replaces HTML5 volume when loudness enabled)
        this._loudnessFilters = null;     // BiquadFilterNodes, one per LOUDNESS_FILTERS entry
        this._loudnessActive = false;     // Last update applied compensation (vs passthrough/muted)

        // Comfort noise state. Entirely native nodes - nothing here runs JS on
        // the audio render thread, which is what made the old AudioWorklet
        // implementation drop buffers on locked Android devices over Bluetooth.
        this._noiseInitialized = false;
        this._noiseInitPromise = null;    // Dedupes concurrent pipeline rebuilds
        this._noiseSources = null;        // AudioBufferSourceNode[] - looping noise
        this._noiseSourceMix = null;      // GainNode summing the loops
        this._noiseLowFilter = null;      // BiquadFilterNode lowshelf for bass control
        this._noiseHighFilter = null;     // BiquadFilterNode highshelf for treble control
        this._noisePowerGain = null;      // GainNode carrying the Level setting
        this._noiseGateGain = null;       // GainNode, 0..1, driven by the sidechain
        this._noiseOutputGain = null;     // GainNode for enabled && isPlaying
        this._noiseMerger = null;         // GainNode to merge noise with music
        this._noiseMusicTap = null;       // Chain node feeding the sidechain
        // Sidechain (built only when gating is active, i.e. threshold < 0 dB)
        this._noiseSquarer = null;        // WaveShaperNode, x^2 rectifier
        this._noiseEnvFilter = null;      // IIRFilterNode, fixed-rate level detector
        this._noiseEnvScale = null;       // GainNode normalising by the threshold
        this._noiseGateShaper = null;     // WaveShaperNode, envelope -> gate amount
        this._noiseAttackFilter = null;   // IIRFilterNode, user attack time

        // Track-advance overlap guard (see next()/previous()/play()):
        // _advanceSeq is a monotonic token - stale async continuations bail
        // out when a newer advance has started. _advanceActive counts
        // in-flight advances so the 'ended' handler doesn't double-advance
        // while a user-initiated next() is mid-network-call.
        this._advanceSeq = 0;
        this._advanceActive = 0;

        // Set up event listeners on BOTH audio elements once (not per-swap)
        // Guards in handlers ensure only active element updates state
        this._setupEventListeners(this._audioElements[0]);
        this._setupEventListeners(this._audioElements[1]);
        this._setupMediaSession();
        this._setupPersistence();

        // Load state from server
        this._loadFromServer();
    }

    async _loadFromServer() {
        // Check for temp queue state from previous session
        try {
            const { tempQueue, savedQueue } = await offlineDb.getTempQueueState();
            if (tempQueue && savedQueue) {
                // Restore temp queue mode
                this.store.state.tempQueueMode = true;
                this.store.state.queue.replace(tempQueue.items || []);
                this.store.state.queueIndex = tempQueue.queueIndex || 0;
                this.store.state.shuffle = tempQueue.shuffle || false;
                this.store.state.repeatMode = tempQueue.repeatMode || 'none';

                if (this.store.state.queue.length > 0) {
                    const song = this.store.state.queue[this.store.state.queueIndex];
                    if (song) {
                        this.store.state.currentSong = withEngine({ ...song });
                        if (local?.currentSongUuid === song.uuid && local?.currentTime > 0) {
                            this.store.state.currentTime = local.currentTime;
                        }
                    }
                }

                // Still load preferences (replay gain, etc.)
                try {
                    const prefsResult = await preferences.get();
                    if (prefsResult && !prefsResult.error) {
                        this.store.state.replayGainMode = prefsResult.replay_gain_mode || 'off';
                        this.store.state.replayGainPreamp = prefsResult.replay_gain_preamp ?? 0;
                        this.store.state.replayGainFallback = prefsResult.replay_gain_fallback ?? -6;
                    }
                } catch (e) {
                    console.warn('Failed to load preferences:', e);
                }

                console.log('[TempQueue] Restored temp queue from previous session');
                this._applyReplayGain();
                this.store.state.serverLoaded = true;
                this.store.state.queueLoaded = true;
                this._initAudioPipelineOnStartup();
                return;
            }
        } catch (e) {
            console.warn('Failed to check temp queue state:', e);
        }

        try {
            // Load queue and preferences in parallel
            // Both have .catch() so Promise.all won't reject if one fails
            const [queueResult, prefsResult] = await Promise.all([
                queueApi.list({ limit: 10000 }).catch(e => {
                    console.error('Failed to load queue:', e);
                    return { error: e.message || 'Failed to load queue' };
                }),
                preferences.get().catch(e => {
                    console.warn('Failed to load preferences:', e);
                    return {};
                })
            ]);

            if (!queueResult.error) {
                // The user may have started playback while this fetch was in
                // flight (slow connection + quick click). In that case the
                // audio element is live - adopting the server's song/index/
                // time would leave the UI showing one song while another
                // plays. Preserve live playback and only re-anchor the index.
                const wasPlaying = this.store.state.isPlaying || this.store.state.isLoading;
                const playingUuid = wasPlaying ? this.store.state.currentSong?.uuid : null;

                const items = queueResult.items || [];
                this.store.state.queue.replace(items);
                // Clamp - a stale/foreign server index must not point past the queue
                const serverIndex = items.length > 0
                    ? Math.max(0, Math.min(queueResult.queueIndex || 0, items.length - 1))
                    : 0;
                this.store.state.scaEnabled = queueResult.scaEnabled || false;

                // Map server play_mode to local shuffle and repeatMode
                const playMode = queueResult.playMode || 'sequential';
                if (playMode === 'repeat_one') {
                    this.store.state.shuffle = false;
                    this.store.state.repeatMode = 'one';
                } else if (playMode === 'repeat_all') {
                    this.store.state.shuffle = false;
                    this.store.state.repeatMode = 'all';
                } else if (playMode === 'shuffle') {
                    this.store.state.shuffle = true;
                    this.store.state.repeatMode = 'none';
                } else {
                    this.store.state.shuffle = false;
                    this.store.state.repeatMode = 'none';
                }

                if (playingUuid) {
                    // Re-anchor the index to the playing song if it's in the
                    // fetched queue; never touch currentSong/currentTime while
                    // audio is live
                    const anchored = this._findNearestOccurrence(items, playingUuid, this.store.state.queueIndex);
                    this.store.state.queueIndex = anchored >= 0 ? anchored : serverIndex;
                } else if (items.length > 0) {
                    this.store.state.queueIndex = serverIndex;
                    const serverSong = items[serverIndex];
                    if (serverSong) {
                        this.store.state.currentSong = withEngine({ ...serverSong });
                        if (local?.currentSongUuid === serverSong.uuid && local?.currentTime > 0) {
                            this.store.state.currentTime = local.currentTime;
                        }
                    }
                } else {
                    this.store.state.queueIndex = 0;
                    this.store.state.currentSong = null;
                }
            } else {
                console.error('Failed to load queue from server:', queueResult.error);
            }

            // Load replay gain preferences
            if (prefsResult && !prefsResult.error) {
                this.store.state.replayGainMode = prefsResult.replay_gain_mode || 'off';
                this.store.state.replayGainPreamp = prefsResult.replay_gain_preamp ?? 0;
                this.store.state.replayGainFallback = prefsResult.replay_gain_fallback ?? -6;
            }

            this._applyReplayGain();
            this.store.state.serverLoaded = true;

            // Check AI radio availability (non-blocking)
            this._checkAiRadioStatus();
        } catch (e) {
            console.error('Failed to load queue from server:', e);
        }

        // Mark the initial load attempt finished regardless of outcome so the
        // UI stops showing a loading state
        this.store.state.queueLoaded = true;

        // Initialize audio pipeline regardless of server load success (effects are local-only)
        this._initAudioPipelineOnStartup();
    }

    /**
     * Find the occurrence of a song uuid nearest to a reference index.
     * Handles duplicate songs correctly (nearest, not first, occurrence).
     * @returns {number} index, or -1 if the uuid is not in the queue
     */
    _findNearestOccurrence(queue, uuid, referenceIndex) {
        let nearest = -1;
        let best = Infinity;
        for (let i = 0; i < queue.length; i++) {
            if (queue[i].uuid === uuid) {
                const d = Math.abs(i - referenceIndex);
                if (d < best) { best = d; nearest = i; }
            }
        }
        return nearest;
    }

    /**
     * Initialize audio pipeline on startup if any effects are enabled.
     * Called after server load attempt, but runs regardless of server success.
     * Checks: EQ, crossfade, crossfeed, loudness, noise
     */
    async _initAudioPipelineOnStartup() {
        // Check if ANY effect is enabled that requires the audio pipeline
        const needsPipeline =
            this.store.state.eqEnabled ||
            this.store.state.crossfadeEnabled ||
            this.store.state.crossfeedEnabled ||
            this.store.state.loudnessEnabled ||
            this.store.state.noiseEnabled;

        if (!needsPipeline) return;

        // If EQ is not enabled but other effects are, just build the pipeline
        if (!this.store.state.eqEnabled) {
            console.log('[Startup] Initializing pipeline for non-EQ effects');
            await this._ensureAudioPipeline();
            return;
        }

        // EQ is enabled - proceed with EQ-specific initialization

        // Check if PEQ mode is active
        const isPEQMode = localStorage.getItem('music-eq-advanced') === 'true';

        if (isPEQMode) {
            let bands = parametricBands;

            // If no cached bands but have preset UUID, try to fetch from API
            if ((!bands || bands.length === 0)) {
                try {
                    const saved = localStorage.getItem('music-player-eq-active');
                    if (saved) {
                        const state = JSON.parse(saved);
                        if (state.presetUuid && (!state.bands || state.bands.length === 0)) {
                            console.log('[EQ Startup] Fetching preset bands from API...');
                            const { eqPresets } = await import('../offline/offline-api.js');
                            const result = await eqPresets.list();
                            if (!result.error && result.presets) {
                                const preset = result.presets.find(p => p.uuid === state.presetUuid);
                                if (preset && preset.bands) {
                                    bands = preset.bands;
                                    // Cache for future startups
                                    localStorage.setItem('music-player-eq-active', JSON.stringify({
                                        presetUuid: state.presetUuid,
                                        bands: preset.bands
                                    }));
                                    console.log('[EQ Startup] Cached preset bands');
                                }
                            }
                        }
                    }
                } catch (e) {
                    console.error('[EQ Startup] Failed to fetch preset:', e);
                }
            }

            if (bands && bands.length > 0) {
                console.log('[EQ Startup] Applying PEQ with', bands.length, 'bands');
                await this.setParametricEQ(bands, this._calculatePEQPreamp(bands));
                return;
            }
        }

        // Fall back to GEQ - use unified pipeline builder
        console.log('[EQ Startup] Applying GEQ');
        await this._ensureAudioPipeline();
    }

    _setupPersistence() {
        // Save local state periodically during playback
        this._saveInterval = setInterval(() => {
            if (this.store.state.isPlaying) {
                saveLocalState(this.store.state);
            }
        }, 10000);  // Every 10 seconds

        // Check sleep timer every minute
        // This catches cases where setTimeout doesn't fire reliably on mobile
        this._sleepTimerCheckInterval = setInterval(() => {
            this._checkSleepTimerAndMaybeSleep();
        }, 60000);  // Every 60 seconds

        // Save on page unload
        window.addEventListener('beforeunload', () => {
            saveLocalState(this.store.state);
        });

        // Track when we lose focus to throttle refresh on regain
        this._lastActiveTime = Date.now();
        this._lastRefreshTime = 0;

        // Save on visibility change (e.g., switching tabs on mobile)
        // Also refresh queue when becoming visible again (cross-device sync)
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                saveLocalState(this.store.state);
                // Auto-activate sleep timer in "time" mode when going to background
                this._maybeAutoStartSleepTimer();
            } else if (document.visibilityState === 'visible') {
                this._maybeRefreshQueue();
                // Cancel auto-started timer when returning to foreground (will recalculate on next hide)
                if (this.store.state.sleepTimerMode === 'time' && this.store.state.sleepTimerEndTime) {
                    this.cancelSleepTimer();
                }
            }
        });

        // Also refresh on window focus (desktop: switching between applications)
        window.addEventListener('focus', () => {
            this._maybeRefreshQueue();
        });

        // Track when we lose focus
        window.addEventListener('blur', () => {
            this._lastActiveTime = Date.now();
        });
    }

    /**
     * Refresh queue if enough time has passed since last activity/refresh.
     */
    _maybeRefreshQueue() {
        const now = Date.now();
        const minAwayTime = 5000;  // Must be away for 5+ seconds
        const minRefreshInterval = 5000;  // Don't refresh more than once per 5 seconds

        const awayLongEnough = (now - this._lastActiveTime) >= minAwayTime;
        const notRecentlyRefreshed = (now - this._lastRefreshTime) >= minRefreshInterval;

        if (awayLongEnough && notRecentlyRefreshed) {
            this._lastRefreshTime = now;
            this._refreshQueueOnFocus();
        }
        this._lastActiveTime = now;
    }

    /**
     * Refresh queue when regaining focus (cross-device sync).
     * Updates queue list and queueIndex from server.
     * Only updates currentSong if not currently playing.
     * Skipped when in temp queue mode.
     */
    async _refreshQueueOnFocus() {
        // Skip sync in temp queue mode or while exiting temp queue
        if (this.store.state.tempQueueMode || this._isExitingTempQueue) return;

        // Skip sync while offline sync is in progress
        if (isSyncing()) return;

        // Skip sync within 5 seconds of exiting temp queue to prevent race condition
        // where server state overwrites the just-restored local queue
        const timeSinceExit = Date.now() - this._tempQueueExitTime;
        if (timeSinceExit < 5000) {
            return;
        }

        // Skip sync within 5 seconds of queue sync completing to prevent race condition
        // where focus refresh overwrites the just-synced queue state
        const timeSinceSync = Date.now() - offlineStore.state.lastQueueSyncTime;
        if (timeSinceSync < 5000) {
            return;
        }

        try {
            // Get our device ID and local sequence BEFORE calling list()
            const myDeviceId = getDeviceId();
            const myLocalSeq = getCurrentQueueSeq();

            const result = await queueApi.list({ limit: 10000 });
            if (result.error) return;

            const wasPlaying = this.store.state.isPlaying;
            const currentUuid = this.store.state.currentSong?.uuid;

            // Update queue items
            this.store.state.queue.replace(result.items || []);
            this.store.state.scaEnabled = result.scaEnabled || false;

            const oldQueueIndex = this.store.state.queueIndex;
            const queue = this.store.state.queue;

            // Device-based conflict resolution:
            // - If we're the active device and our local seq is higher: preserve local (pending changes)
            // - If we're the active device and seq matches: use server (synced)
            // - If different device is active: accept server (another device was used)
            const serverDeviceId = result.activeDeviceId;
            const serverSeq = result.activeDeviceSeq || 0;
            const isMyDevice = serverDeviceId === myDeviceId;
            const havePendingChanges = isMyDevice && myLocalSeq > serverSeq;

            // Preserve local position if: we have a current song AND
            // (we're playing OR we have pending changes on this device)
            const shouldPreserveLocal = currentUuid && (wasPlaying || havePendingChanges);

            if (shouldPreserveLocal) {
                // First check if song at current position still matches - handles duplicates correctly
                if (queue[oldQueueIndex]?.uuid === currentUuid) {
                    // Position still valid, keep it
                    this.store.state.queueIndex = oldQueueIndex;
                } else {
                    // Song at current position changed - find nearest occurrence
                    let nearestIndex = -1;
                    let nearestDistance = Infinity;

                    for (let i = 0; i < queue.length; i++) {
                        if (queue[i].uuid === currentUuid) {
                            const distance = Math.abs(i - oldQueueIndex);
                            if (distance < nearestDistance) {
                                nearestDistance = distance;
                                nearestIndex = i;
                            }
                        }
                    }

                    if (nearestIndex >= 0) {
                        this.store.state.queueIndex = nearestIndex;
                    } else {
                        // Current song no longer in queue - use server's index
                        // (clamped). We're in the shouldPreserveLocal branch,
                        // which usually means audio is LIVE - replacing
                        // currentSong would show one song while another plays,
                        // so only adopt the server's song when not playing.
                        this.store.state.queueIndex = queue.length > 0
                            ? Math.max(0, Math.min(result.queueIndex || 0, queue.length - 1))
                            : 0;
                        if (!wasPlaying) {
                            this.store.state.currentSong = queue[this.store.state.queueIndex] || null;
                        }
                    }
                }

                // If we have pending changes and position differs, sync to server
                if (havePendingChanges && oldQueueIndex !== result.queueIndex) {
                    this._setServerIndex(this.store.state.queueIndex).catch(e =>
                        console.error('Failed to sync queue index after focus:', e)
                    );
                }
            } else {
                // Server is authoritative - use server's index
                this.store.state.queueIndex = result.queueIndex || 0;
            }

            // Update play mode
            const playMode = result.playMode || 'sequential';
            if (playMode === 'repeat_one') {
                this.store.state.shuffle = false;
                this.store.state.repeatMode = 'one';
            } else if (playMode === 'repeat_all') {
                this.store.state.shuffle = false;
                this.store.state.repeatMode = 'all';
            } else if (playMode === 'shuffle') {
                this.store.state.shuffle = true;
                this.store.state.repeatMode = 'none';
            } else {
                this.store.state.shuffle = false;
                this.store.state.repeatMode = 'none';
            }

            // Only update currentSong if not currently playing
            // (don't interrupt active playback)
            if (!wasPlaying && this.store.state.queue.length > 0) {
                const serverSong = this.store.state.queue[this.store.state.queueIndex];
                if (serverSong && serverSong.uuid !== currentUuid) {
                    this.store.state.currentSong = withEngine({ ...serverSong });
                    // Clear saved time since we're on a different song
                    this.store.state.currentTime = 0;
                    this._applyReplayGain();
                    this._updateMediaSessionMetadata(serverSong);
                }
            }
        } catch (e) {
            console.error('Failed to refresh queue on focus:', e);
        }
    }

    _setupEventListeners(audioElement = this.audio) {
        audioElement.addEventListener('timeupdate', () => {
            // Only update state if this is still the active audio element
            if (audioElement !== this.audio) return;
            this.store.state.currentTime = this.audio.currentTime;
            // If we're receiving timeupdate, audio is playing - ensure state reflects this
            // This guards against any state corruption from race conditions
            if (!this.audio.paused && !this.store.state.isPlaying) {
                this.store.state.isPlaying = true;
                this.store.state.isPaused = false;
            }
            this._updateMediaSessionPosition();
            this._checkCrossfade();
            this._checkHandoff();
        });

        audioElement.addEventListener('loadedmetadata', () => {
            if (audioElement !== this.audio) return;
            this.store.state.duration = this.audio.duration;
            this.store.state.isLoading = false;
            this._updateMediaSessionPosition();
        });

        audioElement.addEventListener('durationchange', () => {
            if (audioElement !== this.audio) return;
            this.store.state.duration = this.audio.duration;
        });

        audioElement.addEventListener('progress', () => {
            if (audioElement !== this.audio) return;
            this._updateBuffered();
        });

        audioElement.addEventListener('play', () => {
            // Played again (resume after the end of the queue): it can end again
            if (this._advancedFrom === audioElement) this._advancedFrom = null;
            // Only update state if this is still the active audio element
            if (audioElement !== this.audio) return;
            this.store.state.isPlaying = true;
            this.store.state.isPaused = false;
            this.playStartTime = Date.now();
            if ('mediaSession' in navigator) {
                navigator.mediaSession.playbackState = 'playing';
            }
            this._updateMediaSessionPosition();
            // Fade comfort noise in with playback
            this._updateNoiseOutput();
        });

        audioElement.addEventListener('pause', () => {
            // Only update state if this is still the active audio element
            if (audioElement !== this.audio) return;
            // Don't update state during crossfade - old element's pause event would corrupt state
            // Manual pause during crossfade is handled by pause() which cancels crossfade first
            if (this._crossfadeInProgress) return;
            this.store.state.isPlaying = false;
            this.store.state.isPaused = true;
            if ('mediaSession' in navigator) {
                navigator.mediaSession.playbackState = 'paused';
            }
            this._updateMediaSessionPosition();
            // Fade comfort noise out with playback
            this._updateNoiseOutput();
        });

        audioElement.addEventListener('ended', () => {
            // Only handle if this is still the active audio element
            if (audioElement !== this.audio) return;
            this._handleTrackEnd(audioElement);
        });

        audioElement.addEventListener('error', (e) => {
            // Only handle errors from the active audio element
            if (audioElement !== this.audio) return;
            this._handleError(e);
        });

        // Debounce loading state to prevent flashing on brief buffers
        audioElement.addEventListener('waiting', () => {
            if (audioElement !== this.audio) return;
            if (this._loadingTimeout) clearTimeout(this._loadingTimeout);
            this._loadingTimeout = setTimeout(() => {
                if (audioElement !== this.audio) return;
                this.store.state.isLoading = true;
            }, 300);  // Only show loading after 300ms of buffering
        });

        audioElement.addEventListener('canplay', () => {
            if (audioElement !== this.audio) return;
            if (this._loadingTimeout) {
                clearTimeout(this._loadingTimeout);
                this._loadingTimeout = null;
            }
            this.store.state.isLoading = false;
        });

        // Listen for queue restoration after coming back online (only once)
        if (audioElement === this.audio && !this._queueRestoredListenerSet) {
            this._queueRestoredListenerSet = true;
            window.addEventListener('queue-items-restored', (e) => {
                this._handleQueueRestored(e.detail);
            });
        }
    }

    /**
     * Handle queue items restored after coming back online.
     * Updates in-memory queue with full metadata while preserving playback state.
     */
    _handleQueueRestored(detail) {
        const { items, queueIndex } = detail;
        if (!items) return;

        // Don't overwrite temp queue when exiting offline mode
        if (this.store.state.tempQueueMode) {
            console.log('[Player] Ignoring queue restore - in temp queue mode');
            return;
        }

        const wasPlaying = this.store.state.isPlaying;
        const currentUuid = this.store.state.currentSong?.uuid;
        const oldIndex = this.store.state.queueIndex;

        // Update queue with restored items (full metadata)
        this.store.state.queue.replace(items);

        // Adopt the server index, but clamped into range, and never yank the
        // position out from under live playback - if this device is playing,
        // re-anchor to the playing song like _refreshQueueOnFocus does
        // (another device's seq may have won on the server while offline)
        const clamped = items.length > 0
            ? Math.max(0, Math.min(queueIndex !== undefined ? queueIndex : oldIndex, items.length - 1))
            : 0;
        if (wasPlaying && currentUuid) {
            const anchored = this._findNearestOccurrence(items, currentUuid, oldIndex);
            this.store.state.queueIndex = anchored >= 0 ? anchored : clamped;
        } else {
            this.store.state.queueIndex = clamped;
        }

        // Update currentSong metadata if it was incomplete
        const currentSong = this.store.state.currentSong;
        if (currentSong && currentSong.uuid) {
            const restoredSong = items.find(s => s.uuid === currentSong.uuid);
            if (restoredSong && restoredSong.title && !currentSong.title) {
                // Preserve playback state while updating metadata
                this.store.state.currentSong = {
                    ...restoredSong,
                    uuid: currentSong.uuid
                };
                // Re-apply replay gain with new metadata
                this._applyReplayGain();
                // Update media session with new metadata
                this._updateMediaSessionMetadata(this.store.state.currentSong);
            }
        }
    }

    _setupMediaSession() {
        if (!('mediaSession' in navigator)) return;

        const actions = [
            ['play', () => this.resume()],
            ['pause', () => this.pause()],
            ['previoustrack', () => this.previous()],
            ['nexttrack', () => this.next()],
            ['seekbackward', (details) => {
                const offset = details.seekOffset || 10;
                this.seek(Math.max(0, this.audio.currentTime - offset));
            }],
            ['seekforward', (details) => {
                const offset = details.seekOffset || 10;
                this.seek(Math.min(this.audio.duration, this.audio.currentTime + offset));
            }],
            ['seekto', (details) => {
                if (this.store.state.currentSong?.seekable !== false) {
                    this.seek(details.seekTime);
                }
            }],
            ['stop', () => this.stop()]
        ];

        // Register each handler in try/catch - unsupported actions throw
        for (const [action, handler] of actions) {
            try {
                navigator.mediaSession.setActionHandler(action, handler);
            } catch (e) {
                console.warn(`Media Session action '${action}' not supported:`, e.message);
            }
        }
    }

    _updateMediaSessionMetadata(song) {
        if (!('mediaSession' in navigator)) return;

        navigator.mediaSession.metadata = new MediaMetadata({
            title: song.title || 'Unknown Title',
            artist: song.artist || 'Unknown Artist',
            album: song.album || '',
            artwork: []  // No album art currently
        });
    }

    _updateMediaSessionPosition() {
        if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;

        const duration = this.audio.duration;
        const position = this.audio.currentTime;

        // Don't update if duration is invalid (NaN, Infinity, 0, or not yet loaded)
        if (!duration || !isFinite(duration) || duration <= 0) return;
        // Don't update if position is invalid or exceeds duration
        if (!isFinite(position) || position < 0 || position > duration) return;

        try {
            navigator.mediaSession.setPositionState({
                duration,
                playbackRate: this.audio.playbackRate || 1,
                position
            });
        } catch (e) {
            // Ignore position state errors
        }
    }

    _updateBuffered() {
        if (this.audio.buffered.length > 0) {
            this.store.state.buffered = this.audio.buffered.end(
                this.audio.buffered.length - 1
            );
        }
    }

    /**
     * Advance after the current song. Runs from _checkHandoff() just before
     * the end, and from the element's 'ended' if that did not happen.
     * @param {HTMLAudioElement} [fromEl] - Element whose song is ending
     */
    async _handleTrackEnd(fromEl = this.audio) {
        // If crossfade is in progress (loading next song), signal it to skip the ramp
        // This handles the case where user seeks close to end and song finishes before crossfade loads
        if (this._crossfadeInProgress) {
            this._crossfadeSkipRamp = true;
            return;
        }

        // If a user-initiated advance is already mid-flight (next() awaiting
        // its network sync), the old track firing 'ended' must not trigger a
        // SECOND advance - the in-flight one already handles the transition.
        // Without this the queue jumps two songs (index N+1 then N+2) and the
        // interleaved play() calls can leave audio and UI on different songs.
        if (this._advanceActive > 0) {
            return;
        }

        // The early handoff and the element's own 'ended' both land here
        if (this._advancedFrom === fromEl) return;
        this._advancedFrom = fromEl;

        // Record play in history (fire-and-forget, don't block playback)
        const currentSong = this.store.state.currentSong;
        if (currentSong) {
            const duration = this.playStartTime
                ? Math.floor((Date.now() - this.playStartTime) / 1000)
                : 0;
            // Update history entry with final duration (not skipped - song completed)
            if (this._currentHistoryId) {
                history.update(this._currentHistoryId, duration, false)
                    .catch(e => console.error('Failed to update history:', e));
                this._currentHistoryId = null;
            } else {
                // Fallback: record directly if no ID (record failed or race condition)
                history.record(currentSong.uuid, duration, false, this.store.state.scaEnabled ? 'radio' : 'browse')
                    .catch(e => console.error('Failed to record history:', e));
            }
        }

        // Handle repeat mode
        // Replayed on the other element like any other song: restarting an
        // ended element is the same gap a new song would have
        if (this.store.state.repeatMode === 'one') {
            const { queue, queueIndex } = this.store.state;
            const song = queue[queueIndex] || currentSong;
            if (song) await this.play(song);
            return;
        }

        // Play next (not user-initiated, don't cancel crossfade)
        await this.next({ userInitiated: false });
    }

    _handleError(e) {
        console.error('Audio error:', e);
        const failing = this.store.state.currentSong;
        if (failing && moduleFailed(failing.uuid, this.audio)) {
            this.play({ ...failing, seekable: 0 });  // the transcode is not
            return;
        }
        this.store.state.isLoading = false;

        // Track consecutive errors to prevent infinite skip loops
        this._consecutiveErrors = (this._consecutiveErrors || 0) + 1;

        // If we've hit too many consecutive errors, stop trying
        const maxErrors = Math.min(5, this.store.state.queue.length);
        if (this._consecutiveErrors >= maxErrors) {
            console.error('Too many consecutive playback errors, stopping');
            this.store.state.error = 'Failed to play audio - too many errors';
            this.store.state.isPlaying = false;
            this._consecutiveErrors = 0;
            return;
        }

        // If an advance is already in flight, its play() will resolve the
        // error state - don't pile a second advance on top
        if (this._advanceActive > 0) {
            return;
        }

        // Try to skip to the next song
        console.log(`Playback error, skipping to next (error ${this._consecutiveErrors}/${maxErrors})`);
        this.next({ userInitiated: false }).catch(err => {
            console.error('Failed to skip after error:', err);
            this.store.state.error = 'Failed to play audio';
            this.store.state.isPlaying = false;
        });
    }

    /**
     * Row numbers in the stored queue for rows on screen, -1 for a row that is not in it. Offline the
     * screen can show only the downloaded songs (reloadQueue), so the numbers differ; the nth row of a
     * song on screen is its nth row in the queue.
     */
    async _storedRows(rows) {
        if (!shouldUseOffline() || this.store.state.tempQueueMode) return rows;
        const shown = this.store.state.queue.map(s => s.uuid);
        const stored = (await queueApi.list()).items.map(s => s.uuid);
        if (stored.length === shown.length) return rows;
        return rows.map(row => {
            let index = -1;
            for (let i = 0; i <= row; i++) {
                if (shown[i] === shown[row]) index = stored.indexOf(shown[row], index + 1);
            }
            return index;
        });
    }

    async _setServerIndex(index) {
        const [row] = await this._storedRows([index]);
        return queueApi.setIndex(row >= 0 ? row : index);
    }

    /** Show the queue that came with an answer. Offline it is the whole queue, with its own index. */
    _showQueue(result) {
        this.store.state.queue.replace(result.items);
        if (shouldUseOffline()) this.store.state.queueIndex = result.queueIndex;
    }

    /**
     * Persist the queue index to the server (or the temp-queue store when in
     * temp mode). Fire-and-forget - playback must not block on the network.
     */
    _persistQueueIndex(index) {
        if (this.store.state.tempQueueMode) {
            this._saveTempQueueState().catch(e => console.error('Failed to save temp queue state:', e));
        } else {
            this._setServerIndex(index).catch(e => console.error('Failed to sync queue index:', e));
        }
    }

    /**
     * Play a song. If unavailable offline, automatically skips to next available song.
     * @param {Object} song - Song to play
     * @param {number} [skipCount=0] - Internal counter to prevent infinite skip loops
     * @param {number|null} [opToken=null] - Advance token from a next()/previous()
     *   caller; direct calls claim their own so they supersede in-flight advances
     */
    async play(song, skipCount = 0, opToken = null) {
        // Check sleep timer between songs - if expired, don't start next song
        if (this._checkSleepTimerAndMaybeSleep()) {
            return;
        }
        this._wake();

        const op = opToken ?? ++this._advanceSeq;

        // Crossfade mixes through Web Audio. Build it before choosing elements:
        // the build replaces both of them.
        if (this.store.state.crossfadeEnabled && !this._audioContext) {
            await this._ensureAudioPipeline();
            if (op !== this._advanceSeq) return; // superseded
        }

        this.store.state.isLoading = true;
        this.store.state.error = null;
        // Copy - assigning the queue's own (untracked) object would let any
        // currentSong mutation silently edit the queue item
        this.store.state.currentSong = withEngine({ ...song });
        this.store.state.currentTime = 0;
        this.store.state.duration = song.duration_seconds || 0;

        const reuse = this._isPreloaded(song);
        let audioUrl = null;
        if (reuse) {
            // Already loading on the other element
        } else if (offlineStore.state.workOfflineMode || !offlineStore.state.isOnline) {
            // Check for offline audio first (in work-offline mode or when available)
            // In offline mode, only use cached audio
            audioUrl = await getAudioUrl(song.uuid);
            if (op !== this._advanceSeq) return; // superseded by a newer play/advance
            if (!audioUrl) {
                console.warn('Song not available offline, skipping:', song.uuid);

                // Try to skip to next available song (limit skips to prevent infinite loop)
                const queueLength = this.store.state.queue.length;
                if (skipCount < queueLength) {
                    this.store.state.isLoading = false;
                    // Advance to next and try again (wrapping in repeat-all)
                    let nextIndex = this.store.state.queueIndex + 1;
                    if (nextIndex >= queueLength && this.store.state.repeatMode === 'all') {
                        nextIndex = 0;
                    }
                    if (nextIndex < queueLength) {
                        this.store.state.queueIndex = nextIndex;
                        // Keep the server/temp store in step so a later focus
                        // refresh doesn't snap back to the skipped song
                        this._persistQueueIndex(nextIndex);
                        const nextSong = this.store.state.queue[nextIndex];
                        if (nextSong) {
                            return this.play(nextSong, skipCount + 1, op);
                        }
                    }
                }

                // Nothing can play, so the old song must not go on under this queue. Only here: a song
                // that will start needs the old one to run until then (see the hand-over below)
                this._cancelCrossfade();
                this.stop();
                this.store.state.error = 'No songs available offline';
                this.store.state.isLoading = false;
                return;
            }
        } else {
            // Online - try offline audio first, fall back to streaming
            audioUrl = await getAudioUrl(song.uuid);
            if (op !== this._advanceSeq) return; // superseded by a newer play/advance
            if (!audioUrl) {
                audioUrl = getStreamUrl(song.uuid, song.type);
            }
        }

        // Hand the song to the other element and keep the old one playing until
        // the new one does. Android freezes a background page once its playing
        // element ends or is reloaded before another one plays, and drops the
        // Media Session with it. See vdx-web docs/music-player-patterns.md.
        const oldIndex = this._primaryIndex;
        const newIndex = 1 - oldIndex;
        const oldAudio = this._audioElements[oldIndex];
        const newAudio = this._audioElements[newIndex];
        // An automatic advance starts just before the end: let the old song
        // finish so nothing is cut. A skip silences it now.
        const finishing = this._isFinishing(oldAudio);

        if (!reuse) newAudio.src = audioUrl;
        if (this._dualPipelineActive) this._ensureSourceConnected(newIndex);

        // Swap first, so the old element's pause/ended events are ignored
        clearTimeout(this._handoffTimer);
        this._handoffTimer = null;
        this._primaryIndex = newIndex;
        this.audio = newAudio;
        this.preloadAudio = oldAudio;
        this.preloadedSong = null;
        this._advancedFrom = null;
        // A preloaded element's metadata events fired while it was inactive
        if (isFinite(newAudio.duration) && newAudio.duration > 0) {
            this.store.state.duration = newAudio.duration;
            this.store.state.isLoading = newAudio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA;
        }

        if (this._dualPipelineActive) {
            // A crossfade's curve locks its gains; only fresh nodes escape it
            const setGain = this._crossfadeInProgress
                ? (i, v) => this._forceRecreateGainAtIndex(i, v)
                : (i, v) => this._safeResetGain(this._fadeGains[i], v);
            setGain(newIndex, 1.0);
            setGain(oldIndex, finishing ? 1.0 : 0);
            this._crossfadeInProgress = false;
            this._crossfadeSeekLockout = false;
            if (this._audioSources[newIndex]) {
                newAudio._visualizerContext = this._audioContext;
                newAudio._visualizerSource = this._audioSources[newIndex];
            }
        } else if (!finishing) {
            oldAudio.volume = 0;
        }

        // Apply replay gain for the new song
        this._applyReplayGain();

        // Apply tempo settings
        this._applyTempo();

        this._updateMediaSessionMetadata(song);

        try {
            await this._start(newAudio, op);
            if (op !== this._advanceSeq) return; // superseded mid-start; the newer play() owns oldAudio now
            if (!finishing) oldAudio.pause();
            // Explicitly set state - don't rely solely on 'play' event
            this.store.state.isPlaying = true;
            this.store.state.isPaused = false;
            this.store.state.isLoading = false;
            this.playStartTime = Date.now();
            // Reset consecutive error counter on successful playback
            this._consecutiveErrors = 0;

            // Record history entry on play start (fire-and-forget, don't block playback)
            // Will be updated with duration/skipped status when song ends
            this._currentHistoryId = null;
            history.record(
                song.uuid,
                0,  // Initial duration, updated when song ends
                false,  // Not skipped initially
                this.store.state.scaEnabled ? 'radio' : 'browse'
            ).then(result => {
                if (result?.id) {
                    this._currentHistoryId = result.id;
                }
            }).catch(e => console.error('Failed to record history:', e));
        } catch (error) {
            // The error event may have started the transcode already; that play() owns the state now
            if (op !== this._advanceSeq) return;
            // A preloaded module had its error event before it was the active element
            if (newAudio.error && moduleFailed(song.uuid, newAudio)) return this.play(song, skipCount, op);
            console.error('Playback failed:', error);
            if (!finishing) oldAudio.pause();
            this.store.state.error = 'Playback failed';
            this.store.state.isPlaying = false;
            this.store.state.isPaused = true;
            this.store.state.isLoading = false;
        }

        // Save local state after song change
        saveLocalState(this.store.state);

        // Preload next song
        this._preloadNext();
    }

    /**
     * Resume a blocked AudioContext. The browser allows it during a click only, so this comes first,
     * before any await; a pipeline rebuild may be waiting for it as well.
     */
    _wake() {
        if (this._audioContext?.state === 'suspended') this._audioContext.resume().catch(() => {});
    }

    /**
     * el.play(), also when a pipeline rebuild takes `el` away meanwhile: the song then plays on the
     * element that replaced it. Throws like play().
     */
    async _start(el, op) {
        const rebuilds = this._rebuilds;
        try {
            await el.play();
        } catch (e) {
            if (rebuilds === this._rebuilds) throw e;
            await this._pipelineRebuild;
            if (op !== this._advanceSeq) return;
            if (this.audio.paused) await this.audio.play();
        }
    }

    /**
     * Pause playback.
     */
    pause() {
        this._cancelCrossfade();
        this.audio.pause();
    }

    /**
     * Resume playback.
     */
    async resume() {
        this._wake();
        // Let an in-flight pipeline rebuild finish first. It swaps in fresh
        // elements and restores playback itself, so resuming into that window
        // only races it - and the browser fires the mediaSession 'play' action
        // there, because the rebuild's own pause() marks the session paused.
        if (this._pipelineRebuild) await this._pipelineRebuild;

        // If we have a currentSong but no audio source loaded (e.g., after page refresh),
        // we need to reload the source first
        let song = this.store.state.currentSong;
        const savedTime = this.store.state.currentTime;

        // If no current song but queue has songs, start playing the first one
        if (!song && this.store.state.queue.length > 0) {
            const index = this.store.state.queueIndex || 0;
            song = this.store.state.queue[index];
            if (song) {
                return this.play(song);
            }
        }

        if (song && !this.audio.src) {
            // Check for offline audio first
            let audioUrl = await getAudioUrl(song.uuid);
            if (!audioUrl) {
                // Check if we're offline
                if (offlineStore.state.workOfflineMode || !offlineStore.state.isOnline) {
                    console.warn('Song not available offline, trying next:', song.uuid);
                    // Try to play next available song (automatic, not user-initiated)
                    return this.next({ userInitiated: false });
                }
                audioUrl = getStreamUrl(song.uuid, song.type);
                // A song restored at page load may have come before the engine was ready
                this.store.state.currentSong = withEngine(song);
            }
            this.audio.src = audioUrl;
            this._updateMediaSessionMetadata(song);
            this._applyTempo();

            // Seek to saved position after metadata loads (requires range request support)
            if (savedTime > 0) {
                await new Promise(resolve => {
                    // Also resolve on 'error' and after a timeout - a dead
                    // source (offline, expired stream URL) never fires
                    // loadedmetadata and would leave this await pending
                    // forever, stacking a listener per resume attempt
                    let settled = false;
                    const settle = (seek) => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        this.audio.removeEventListener('loadedmetadata', onLoaded);
                        this.audio.removeEventListener('error', onError);
                        if (seek) this.audio.currentTime = savedTime;
                        resolve();
                    };
                    const onLoaded = () => settle(true);
                    const onError = () => settle(false);
                    const timer = setTimeout(() => settle(false), 15000);
                    this.audio.addEventListener('loadedmetadata', onLoaded);
                    this.audio.addEventListener('error', onError);
                });
            }
        }

        try {
            await this._start(this.audio, this._advanceSeq);
            // Explicitly set state - play() on already-playing audio doesn't fire 'play' event
            this.store.state.isPlaying = true;
            this.store.state.isPaused = false;
            this.playStartTime = Date.now();
        } catch (error) {
            // Autoplay blocked or other error - just stay paused
            console.warn('Resume failed (autoplay blocked?):', error.message);
            this.store.state.isPlaying = false;
            this.store.state.isPaused = true;
            this.store.state.isLoading = false;
        }
    }

    /**
     * Toggle play/pause.
     */
    async togglePlayPause() {
        if (this.store.state.isPlaying) {
            this.pause();
        } else {
            await this.resume();
        }
    }

    /**
     * Stop playback.
     */
    stop() {
        this.audio.pause();
        this.audio.currentTime = 0;
        this.store.state.isPlaying = false;
        this.store.state.isPaused = false;
        this.store.state.currentSong = null;
    }

    /**
     * Seek to position (in seconds).
     */
    seek(position) {
        const song = this.store.state.currentSong;
        if (!song) return;

        // Don't seek non-seekable tracks
        if (song.seekable === false || song.seekable === 0) {
            console.warn('Track is not seekable');
            return;
        }

        this.audio.currentTime = Math.max(0, Math.min(position, this.audio.duration));
    }

    /**
     * Calculate the ReplayGain linear multiplier for a song (without user volume).
     * @param {Object|null} song - Song object with replay_gain_track/album properties
     * @returns {number} Linear gain multiplier (typically 0.1 to 2.0)
     */
    _calculateReplayGainLinear(song) {
        const state = this.store.state;
        // Use baseVolume of 1.0 to get just the RG multiplier
        return calculateReplayGainVolume(
            1.0,
            song,
            state.replayGainMode,
            state.replayGainPreamp,
            state.replayGainFallback
        );
    }

    /**
     * Update a specific ReplayGain node's value (dual mode only).
     * Only sets the per-track normalization, not user volume.
     * @param {number} index - Audio element index (0 or 1)
     * @param {Object|null} song - Song object
     */
    _updateReplayGainNode(index, song) {
        if (!this._dualPipelineActive || !this._replayGainNodes[index]) return;

        const linearGain = this._calculateReplayGainLinear(song);
        try {
            this._replayGainNodes[index].gain.setValueAtTime(linearGain, this._audioContext.currentTime);
        } catch (e) {
            // Fallback to direct assignment
            this._replayGainNodes[index].gain.value = linearGain;
        }
    }

    /**
     * Apply replay gain to audio volume.
     * In simple mode: sets HTML5 audio volume directly (combines RG + user volume).
     * In dual mode: updates ReplayGain node for per-track normalization,
     *               HTML5 volume handles user volume separately.
     * When loudness enabled: HTML5 volume stays at 1.0, user volume controlled via Web Audio.
     * Called when song changes, volume changes, or replay gain settings change.
     */
    _applyReplayGain() {
        const state = this.store.state;

        // When loudness is enabled, user volume is controlled via _userVolumeGain in Web Audio
        // HTML5 volume stays at 1.0 to provide headroom for loudness boost
        if (state.loudnessEnabled && this._loudnessInitialized) {
            if (this._dualPipelineActive) {
                // Dual mode: ReplayGain nodes handle per-track normalization
                this._updateReplayGainNode(this._primaryIndex, state.currentSong);
            }
            // HTML5 volume at full (headroom for loudness boost)
            this._audioElements[0].volume = 1.0;
            this._audioElements[1].volume = 1.0;
            // User volume controlled via loudness gain node
            this._updateLoudnessGains();
            return;
        }

        // Loudness disabled - use standard volume control
        if (this._dualPipelineActive) {
            // Dual mode: ReplayGain nodes handle per-track normalization
            this._updateReplayGainNode(this._primaryIndex, state.currentSong);
            // HTML5 volume handles user volume (both elements)
            const vol = state.muted ? 0 : state.volume;
            this._audioElements[0].volume = vol;
            this._audioElements[1].volume = vol;
        } else {
            // Simple mode: HTML5 volume combines RG + user volume
            if (state.muted) {
                this.audio.volume = 0;
            } else {
                this.audio.volume = calculateReplayGainVolume(
                    state.volume,
                    state.currentSong,
                    state.replayGainMode,
                    state.replayGainPreamp,
                    state.replayGainFallback
                );
            }
        }

        // When loudness disabled, ensure loudness nodes are in passthrough mode
        if (this._loudnessInitialized) {
            this._updateLoudnessGains();
        }
    }

    /**
     * Set volume (0-1). Device-specific, saved to localStorage only.
     */
    setVolume(volume) {
        volume = Math.max(0, Math.min(1, volume));
        this.store.state.volume = volume;
        this.store.state.muted = volume === 0;

        // Apply volume with replay gain
        this._applyReplayGain();
        saveLocalState(this.store.state);
    }

    /**
     * Toggle mute.
     */
    toggleMute() {
        if (this.store.state.muted) {
            this.store.state.muted = false;
        } else {
            this.store.state.muted = true;
        }
        this._applyReplayGain();
        saveLocalState(this.store.state);
    }

    /**
     * Set replay gain mode and sync to server.
     */
    async setReplayGainMode(mode) {
        if (!['off', 'track', 'album'].includes(mode)) {
            console.warn('Invalid replay gain mode:', mode);
            return;
        }

        this.store.state.replayGainMode = mode;
        this._applyReplayGain();

        try {
            await preferences.set({ replayGainMode: mode });
        } catch (e) {
            console.error('Failed to sync replay gain mode:', e);
        }
    }

    /**
     * Set replay gain preamp and sync to server.
     */
    async setReplayGainPreamp(preamp) {
        // Clamp to -12 to +12 dB
        preamp = Math.max(-12, Math.min(12, preamp));
        this.store.state.replayGainPreamp = preamp;
        this._applyReplayGain();

        try {
            await preferences.set({ replayGainPreamp: preamp });
        } catch (e) {
            console.error('Failed to sync replay gain preamp:', e);
        }
    }

    /**
     * Set replay gain fallback and sync to server.
     */
    async setReplayGainFallback(fallback) {
        // Clamp to -24 to 0 dB
        fallback = Math.max(-24, Math.min(0, fallback));
        this.store.state.replayGainFallback = fallback;
        this._applyReplayGain();

        try {
            await preferences.set({ replayGainFallback: fallback });
        } catch (e) {
            console.error('Failed to sync replay gain fallback:', e);
        }
    }

    /**
     * Initialize EQ filters in the Web Audio graph.
     * Called by visualizer-page when it creates the audio context.
     * @param {AudioContext} audioContext - The Web Audio context
     * @param {AudioNode} sourceNode - The source node to connect from
     * @param {AudioNode} [outputNode] - Optional output node (for dynamic EQ reconfiguration)
     * @returns {AudioNode} The last node in the EQ chain (or sourceNode if EQ disabled)
     */
    initEQ(audioContext, sourceNode, outputNode = null) {
        // Store references for dynamic parametric EQ
        this._audioContext = audioContext;
        this._eqSourceNode = sourceNode;
        if (outputNode) {
            this._eqOutputNode = outputNode;
        }

        if (this._eqFilters) {
            // Already initialized - return last filter
            return this._eqFilters[this._eqFilters.length - 1];
        }

        // Create BiquadFilter nodes for each band
        this._eqFilters = EQ_BANDS.map((freq, i) => {
            const filter = audioContext.createBiquadFilter();
            // First band is lowshelf, last is highshelf, rest are peaking
            const isShelf = i === 0 || i === 9;
            filter.type = i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking';
            filter.frequency.value = freq;
            // Only set Q for peaking filters (shelf filters use default slope)
            if (!isShelf) {
                filter.Q.value = 1.4;  // Standard Q for 10-band EQ
            }
            // Apply gain (or 0 if EQ disabled)
            filter.gain.value = this.store.state.eqEnabled ? this.store.state.eqGains[i] : 0;
            return filter;
        });

        // Chain filters: source → filter1 → filter2 → ... → filter10
        let lastNode = sourceNode;
        for (const filter of this._eqFilters) {
            lastNode.connect(filter);
            lastNode = filter;
        }

        return lastNode;
    }

    /**
     * Set EQ band gain (-12 to +12 dB).
     */
    setEQBand(index, gain) {
        if (index < 0 || index >= EQ_BANDS.length) return;

        // Clamp gain to -12 to +12 dB
        gain = Math.max(-12, Math.min(12, gain));
        this.store.state.eqGains[index] = gain;

        // Apply to filter if initialized and EQ enabled
        if (this._eqFilters && this._eqFilters[index] && this.store.state.eqEnabled) {
            this._eqFilters[index].gain.value = gain;
        }

        saveEQSettings(this.store.state.eqEnabled, this.store.state.eqGains);
    }

    /**
     * Set graphic EQ preamp (for headroom).
     * @param {number} preamp - Preamp in dB (typically negative)
     */
    setGraphicPreamp(preamp) {
        this._graphicPreamp = preamp;

        if (this._eqPreampGain && !this._isParametricMode) {
            const effectivePreamp = this.store.state.eqEnabled ? preamp : 0;
            const linearGain = Math.pow(10, effectivePreamp / 20);
            this._eqPreampGain.gain.value = linearGain;
        }
    }

    /**
     * Enable or disable EQ.
     */
    setEQEnabled(enabled) {
        this.store.state.eqEnabled = enabled;

        // Handle parametric mode
        if (this._isParametricMode && this._parametricBands) {
            // Apply to parametric filters
            if (this._eqFilters) {
                this._eqFilters.forEach((filter, i) => {
                    const band = this._parametricBands[i];
                    if (band) {
                        filter.gain.value = enabled ? band.gain : 0;
                    }
                });
            }
            // Apply to preamp
            if (this._eqPreampGain) {
                const effectivePreamp = enabled ? (this._parametricPreamp || 0) : 0;
                const linearGain = Math.pow(10, effectivePreamp / 20);
                this._eqPreampGain.gain.value = linearGain;
            }
        } else {
            // Apply to graphic EQ filters
            if (this._eqFilters) {
                this._eqFilters.forEach((filter, i) => {
                    filter.gain.value = enabled ? this.store.state.eqGains[i] : 0;
                });
            }
            // Also handle preamp for graphic EQ if it exists
            if (this._eqPreampGain) {
                const effectivePreamp = enabled ? (this._graphicPreamp || 0) : 0;
                const linearGain = Math.pow(10, effectivePreamp / 20);
                this._eqPreampGain.gain.value = linearGain;
            }
        }

        saveEQSettings(enabled, this.store.state.eqGains);
    }

    /**
     * Reset all EQ bands to 0 dB.
     */
    resetEQ() {
        this.store.state.eqGains = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

        if (this._eqFilters && this.store.state.eqEnabled) {
            this._eqFilters.forEach(filter => {
                filter.gain.value = 0;
            });
        }

        saveEQSettings(this.store.state.eqEnabled, this.store.state.eqGains);
    }

    /**
     * Restore 10-band graphic EQ from parametric mode.
     * Reconfigures the filter chain back to standard graphic EQ.
     * @param {number} [preamp=0] - Preamp in dB to prevent clipping
     */
    restoreGraphicEQ(preamp = 0) {
        // Clear parametric mode
        this._isParametricMode = false;
        this._graphicPreamp = preamp;

        if (!this._audioContext) {
            return; // Not initialized
        }

        // Get the chain input node (mixer in dual mode, source in simple mode)
        const chainInputNode = this._getChainInputNode();
        if (!chainInputNode) {
            return; // Not initialized
        }

        // Disconnect existing chain from the input node
        try {
            chainInputNode.disconnect();
        } catch (e) {}

        // Disconnect existing filters
        if (this._eqFilters) {
            this._eqFilters.forEach(filter => {
                try { filter.disconnect(); } catch (e) {}
            });
        }

        // Disconnect preamp if exists
        if (this._eqPreampGain) {
            try { this._eqPreampGain.disconnect(); } catch (e) {}
        }

        // Create preamp gain node if needed
        if (!this._eqPreampGain) {
            this._eqPreampGain = this._audioContext.createGain();
        }

        // Set preamp gain (convert dB to linear) - only apply if EQ is enabled
        const effectivePreamp = this.store.state.eqEnabled ? preamp : 0;
        const linearGain = Math.pow(10, effectivePreamp / 20);
        this._eqPreampGain.gain.value = linearGain;

        // Create standard 10-band graphic EQ filters
        this._eqFilters = EQ_BANDS.map((freq, i) => {
            const filter = this._audioContext.createBiquadFilter();
            filter.type = i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking';
            filter.frequency.value = freq;
            if (i > 0 && i < 9) {
                filter.Q.value = 1.4;
            }
            filter.gain.value = this.store.state.eqEnabled ? this.store.state.eqGains[i] : 0;
            return filter;
        });

        // Chain: chainInput -> loudness -> filters -> preamp -> crossfeed -> noise -> output
        let lastNode = this._connectLoudness(chainInputNode);
        for (const filter of this._eqFilters) {
            lastNode.connect(filter);
            lastNode = filter;
        }
        lastNode.connect(this._eqPreampGain);
        // Insert crossfeed into chain
        lastNode = this._connectCrossfeed(this._eqPreampGain) || this._eqPreampGain;
        // Insert noise into chain
        lastNode = this._connectNoise(lastNode);
        lastNode.connect(this._eqOutputNode);
    }

    /**
     * Set parametric EQ configuration.
     * Dynamically reconfigures the filter chain with the given bands.
     * Auto-initializes audio context if needed.
     * @param {Object[]} bands - Array of band configurations
     * @param {number} [autoPreamp=0] - Auto-preamp in dB to prevent clipping
     */
    async setParametricEQ(bands, autoPreamp = 0) {
        // Store for later restore when EQ is re-enabled
        this._parametricBands = bands;
        this._parametricPreamp = autoPreamp;
        this._isParametricMode = true;

        // Auto-initialize if not already done - use unified pipeline builder
        if (!this._audioContext || !this._eqSourceNode) {
            await this._ensureAudioPipeline();
        }

        if (!this._audioContext) {
            console.warn('Could not initialize EQ audio context');
            return;
        }

        // Get the chain input node (mixer in dual mode, source in simple mode)
        const chainInputNode = this._getChainInputNode();
        if (!chainInputNode) {
            console.warn('Could not get chain input node');
            return;
        }

        // Disconnect existing chain from the input node
        try {
            chainInputNode.disconnect();
        } catch (e) {
            // May already be disconnected
        }

        // Disconnect existing filters
        if (this._eqFilters) {
            this._eqFilters.forEach(filter => {
                try { filter.disconnect(); } catch (e) {}
            });
        }

        // Disconnect existing preamp gain node
        if (this._eqPreampGain) {
            try { this._eqPreampGain.disconnect(); } catch (e) {}
        }

        // Create preamp gain node if needed
        if (!this._eqPreampGain) {
            this._eqPreampGain = this._audioContext.createGain();
        }

        // Set preamp gain (convert dB to linear) - only apply if EQ is enabled
        const effectivePreamp = this.store.state.eqEnabled ? autoPreamp : 0;
        const linearGain = Math.pow(10, effectivePreamp / 20);
        this._eqPreampGain.gain.value = linearGain;

        // Create new filters
        if (!bands || bands.length === 0) {
            // No filters - connect chainInput -> loudness -> preamp -> crossfeed -> noise -> output
            this._eqFilters = [];
            const loudnessOut = this._connectLoudness(chainInputNode);
            loudnessOut.connect(this._eqPreampGain);
            const crossfeedOut = this._connectCrossfeed(this._eqPreampGain) || this._eqPreampGain;
            // Insert noise into chain
            const noiseOut = this._connectNoise(crossfeedOut);
            noiseOut.connect(this._eqOutputNode);
            return;
        }

        this._eqFilters = bands.map(band => {
            const filter = this._audioContext.createBiquadFilter();
            filter.type = band.type;
            filter.frequency.value = band.frequency;
            filter.gain.value = this.store.state.eqEnabled ? band.gain : 0;
            // Q is only relevant for certain filter types
            if (['peaking', 'notch', 'bandpass', 'allpass', 'lowpass', 'highpass'].includes(band.type)) {
                setBiquadQ(filter, band.q || 1.0);
            }
            return filter;
        });

        // Chain: chainInput -> loudness -> filter1 -> filter2 -> ... -> preamp -> crossfeed -> noise -> output
        let lastNode = this._connectLoudness(chainInputNode);
        for (const filter of this._eqFilters) {
            lastNode.connect(filter);
            lastNode = filter;
        }
        lastNode.connect(this._eqPreampGain);
        // Insert crossfeed into chain
        const crossfeedOut = this._connectCrossfeed(this._eqPreampGain) || this._eqPreampGain;
        // Insert noise into chain
        const noiseOut = this._connectNoise(crossfeedOut);
        noiseOut.connect(this._eqOutputNode);
    }

    /**
     * Get the current EQ filters for frequency response calculation.
     * @returns {BiquadFilterNode[]|null} Array of BiquadFilterNodes or null
     */
    getEQFilters() {
        return this._eqFilters;
    }

    /**
     * Get the audio context for frequency response calculation.
     * @returns {AudioContext|null} AudioContext or null
     */
    getAudioContext() {
        return this._audioContext || null;
    }

    /**
     * Connect an external audio element to the audio pipeline (EQ, etc.)
     * Used by loopsong page and other standalone players.
     * @param {HTMLAudioElement} audioElement - Audio element to connect
     * @returns {Promise<{source: MediaElementAudioSourceNode, disconnect: Function}>}
     */
    async connectExternalAudio(audioElement) {
        // Ensure audio pipeline exists
        await this._ensureAudioPipeline();

        if (!this._audioContext) {
            throw new Error('Failed to create audio context');
        }

        // Create source node for the external audio
        const source = this._audioContext.createMediaElementSource(audioElement);

        // Connect to EQ chain if available, otherwise to destination
        if (this._eqFilters && this._eqFilters.length > 0) {
            source.connect(this._eqFilters[0]);
        } else {
            source.connect(this._eqOutputNode || this._audioContext.destination);
        }

        // Return source and cleanup function
        return {
            source,
            disconnect: () => {
                try { source.disconnect(); } catch (e) {}
            }
        };
    }

    /**
     * Insert an analyser node into the existing audio chain.
     * Called by visualizer when it needs to add analyser to EQ-initialized chain.
     * Reconnects: chain end → analyser → destination
     * @param {AnalyserNode} analyser - The analyser node to insert
     */
    insertAnalyser(analyser) {
        if (!this._audioContext) return;

        // Find the actual last node in the chain (crossfeed merger if active, otherwise preamp/filter/source)
        const lastNode = this._getChainEndNode();

        // Disconnect last node from current destination
        try {
            lastNode.disconnect(this._eqOutputNode);
        } catch (e) {
            // May not be connected
        }

        // Reconnect: last node → analyser → destination
        lastNode.connect(analyser);
        analyser.connect(this._audioContext.destination);

        // Update output node for future EQ changes
        this._eqOutputNode = analyser;
        this.audio._visualizerAnalyser = analyser;
    }

    /**
     * Remove the analyser node from the audio chain.
     * Called when visualizer closes to stop FFT computation and save resources.
     * Reconnects: chain end → destination (bypassing analyser)
     */
    removeAnalyser() {
        if (!this._audioContext || !this.audio._visualizerAnalyser) return;

        const analyser = this.audio._visualizerAnalyser;

        // Find the actual last node in the chain
        const lastNode = this._getChainEndNode();

        // Disconnect current chain
        try {
            lastNode.disconnect(analyser);
            analyser.disconnect(this._audioContext.destination);
        } catch (e) {
            // May not be connected
        }

        // Reconnect directly to destination
        lastNode.connect(this._audioContext.destination);

        // Update output node and clear analyser reference
        this._eqOutputNode = this._audioContext.destination;
        this.audio._visualizerAnalyser = null;
    }

    /**
     * Read-only view of what is playing, for the theme meters. It branches off the end of the
     * chain, so nothing in the signal path is rewired. Builds the chain if there is none.
     * @returns {Promise<Object|null>} { attach, spectrum, rms, wave, close }
     */
    async openTap() {
        await this._ensureAudioPipeline();
        const ctx = this._audioContext;
        if (!ctx) return null;

        // A splitter leaves the second output silent for mono; this upmixes first
        const input = ctx.createGain();
        input.channelCount = 2;
        input.channelCountMode = 'explicit';
        const splitter = ctx.createChannelSplitter(2);
        input.connect(splitter);
        const analysers = [0, 1].map((channel) => {
            const a = ctx.createAnalyser();
            a.fftSize = 2048;
            a.smoothingTimeConstant = 0.6;
            splitter.connect(a, channel);
            return a;
        });
        const wave = new Float32Array(analysers[0].fftSize);
        const bins = new Uint8Array(analysers[0].frequencyBinCount);
        let end = null;

        // Element volume is already in the signal; a meter should show the music, not the knob
        const makeup = () => 1 / Math.max(0.05, this.audio.volume * (this._userVolumeGain?.gain.value ?? 1));

        return {
            /** Call every frame: rebuilding part of the chain drops the branch. False = chain gone. */
            attach: () => {
                if (this._audioContext !== ctx) return false;
                const now = this._getChainEndNode();
                if (!now) return false;
                if (end && end !== now) {
                    try { end.disconnect(input); } catch (e) { /* already dropped */ }
                }
                end = now;
                end.connect(input);  // connecting twice is a no-op
                return true;
            },
            /** Levels 0..1 for `count` bands, spaced like hearing: 50 Hz to 16 kHz, log scale. */
            spectrum: (count) => {
                const out = new Array(count).fill(0);
                const gain = 20 * Math.log10(makeup()) / 70;  // the byte range spans 70 dB
                for (const a of analysers) {
                    a.getByteFrequencyData(bins);
                    const hz = ctx.sampleRate / a.fftSize;
                    for (let i = 0; i < count; i++) {
                        const from = Math.max(1, Math.floor(50 * Math.pow(320, i / count) / hz));
                        const to = Math.max(from + 1, Math.ceil(50 * Math.pow(320, (i + 1) / count) / hz));
                        let v = 0;
                        for (let b = from; b < to && b < bins.length; b++) v = Math.max(v, bins[b]);
                        // Music falls off towards the treble; tilt it so every bar has work to do
                        if (v) out[i] = Math.max(out[i], Math.min(1, v / 255 + gain) * (0.78 + 0.3 * i / count));
                    }
                }
                return out.map(v => Math.min(1, v * v * 1.15));
            },
            /** Average level of the last ~45 ms, left and right, 0..1. */
            rms: () => analysers.map((a) => {
                a.getFloatTimeDomainData(wave);
                let sum = 0;
                for (const s of wave) sum += s * s;
                return Math.sqrt(sum / wave.length) * makeup();
            }),
            /** The last ~45 ms of the left channel, -1..1. */
            wave: () => {
                analysers[0].getFloatTimeDomainData(wave);
                const gain = makeup();
                for (let i = 0; i < wave.length; i++) wave[i] *= gain;
                return wave;
            },
            close: () => {
                try { end?.disconnect(input); } catch (e) { /* context may be closed */ }
                input.disconnect();
                splitter.disconnect();
            }
        };
    }

    /**
     * Get the actual end node of the audio processing chain.
     * This accounts for crossfeed/stereo image processing if active.
     */
    _getChainEndNode() {
        // Noise merger is at the end of the chain (after crossfeed)
        if (this._noiseInitialized && this._noiseMerger) {
            return this._noiseMerger;
        }
        // If crossfeed is initialized and connected, the merger is the end
        if (this._crossfeedInitialized && this._crossfeedMerger) {
            return this._crossfeedMerger;
        }
        // Otherwise fall back to preamp, last filter, or source
        return this._eqPreampGain ||
               (this._eqFilters && this._eqFilters[this._eqFilters.length - 1]) ||
               this._eqSourceNode;
    }

    /**
     * Switch the AudioContext latency mode by recreating the audio pipeline.
     * This causes a brief audio interruption but allows changing latencyHint.
     *
     * Rebuilds are serialized and published on _pipelineRebuild: the window
     * between "fresh, srcless audio elements" and "playback restored" must not
     * be shared with anything else that drives the element. Two loads on one
     * element cancel each other, and both play() promises then reject with
     * MediaError-less AbortErrors.
     * @param {'interactive'|'playback'} latencyHint - Desired latency mode
     * @returns {Promise<AudioNode|null>} The analyser node if interactive mode, null otherwise
     */
    async switchLatencyMode(latencyHint, forceRebuild = false) {
        this._rebuilds++;
        const pending = this._pipelineRebuild;
        const rebuild = (async () => {
            if (pending) await pending;
            return this._rebuildPipeline(latencyHint, forceRebuild);
        })();
        // Waiters only care that the window closed, not how it went
        this._pipelineRebuild = rebuild.catch(() => {});
        return rebuild;
    }

    /**
     * A rebuild keeps the song, position, volume, rate, pitch lock and play state. It always ends,
     * within seconds; a Play during it is not lost; a song started meanwhile is left alone.
     * No await between reading the old elements and putting the new ones in their place.
     */
    async _rebuildPipeline(latencyHint, forceRebuild) {
        if (latencyHint === currentLatencyMode && this._audioContext && !forceRebuild) {
            // Already in desired mode
            if (latencyHint === 'interactive') {
                // Return existing analyser, or create one if needed
                if (this.audio._visualizerAnalyser) {
                    return this.audio._visualizerAnalyser;
                }
                // Create analyser for interactive mode (e.g., EQ init ran before visualizer)
                const analyser = this._audioContext.createAnalyser();
                analyser.fftSize = 4096;
                analyser.smoothingTimeConstant = 0.85;
                this.insertAnalyser(analyser);
                return analyser;
            }
            return null;
        }

        currentLatencyMode = latencyHint;

        // Save current playback state
        const op = this._advanceSeq;
        const wasPlaying = this.store.state.isPlaying;
        const currentTime = this.audio.currentTime;
        const currentSrc = this.audio.src;
        const currentVolume = this.audio.volume;
        const currentMuted = this.audio.muted;

        // Save EQ state before cleanup
        const wasParametricMode = this._isParametricMode;
        const savedParametricBands = this._parametricBands;
        const savedParametricPreamp = this._parametricPreamp;

        // Save dual pipeline state
        const savedPrimaryIndex = this._primaryIndex;
        const wasDualPipelineActive = this._dualPipelineActive;

        // Pause current playback
        this.audio.pause();

        // Clean up old audio context and nodes
        if (this._eqFilters) {
            this._eqFilters.forEach(filter => {
                try { filter.disconnect(); } catch (e) {}
            });
            this._eqFilters = null;
        }
        if (this._eqPreampGain) {
            try { this._eqPreampGain.disconnect(); } catch (e) {}
            this._eqPreampGain = null;
        }

        // Clean up dual pipeline nodes
        if (this._audioSources[0]) {
            try { this._audioSources[0].disconnect(); } catch (e) {}
        }
        if (this._audioSources[1]) {
            try { this._audioSources[1].disconnect(); } catch (e) {}
        }
        this._audioSources = [null, null];

        if (this._replayGainNodes[0]) {
            try { this._replayGainNodes[0].disconnect(); } catch (e) {}
        }
        if (this._replayGainNodes[1]) {
            try { this._replayGainNodes[1].disconnect(); } catch (e) {}
        }
        this._replayGainNodes = [null, null];

        if (this._fadeGains[0]) {
            try { this._fadeGains[0].disconnect(); } catch (e) {}
        }
        if (this._fadeGains[1]) {
            try { this._fadeGains[1].disconnect(); } catch (e) {}
        }
        this._fadeGains = [null, null];

        if (this._mixerGain) {
            try { this._mixerGain.disconnect(); } catch (e) {}
            this._mixerGain = null;
        }

        if (this._eqSourceNode) {
            try { this._eqSourceNode.disconnect(); } catch (e) {}
            this._eqSourceNode = null;
        }

        if (this._audioContext) {
            this._audioContext.close().catch(() => {});
            this._audioContext = null;
        }

        // Reset crossfeed, loudness, and noise state (nodes are invalid after context close)
        this._crossfeedInitialized = false;
        this._crossfeedInternalConnected = false;
        this._loudnessInitialized = false;
        this._loudnessInternalConnected = false;
        this._noiseInitialized = false;
        this._noiseSources = null;
        this._noiseSourceMix = null;
        this._noiseLowFilter = null;
        this._noiseHighFilter = null;
        this._noisePowerGain = null;
        this._noiseGateGain = null;
        this._noiseOutputGain = null;
        this._noiseMerger = null;
        this._noiseMusicTap = null;
        this._noiseSquarer = null;
        this._noiseEnvFilter = null;
        this._noiseEnvScale = null;
        this._noiseGateShaper = null;
        this._noiseAttackFilter = null;
        this._dualPipelineActive = false;

        // Create fresh audio elements for both slots
        this._audioElements[0] = new Audio();
        this._audioElements[0].volume = currentVolume;
        this._audioElements[0].muted = currentMuted;
        this._audioElements[1] = new Audio();
        this._audioElements[1].volume = currentVolume;
        this._audioElements[1].muted = currentMuted;

        this.audio = this._audioElements[savedPrimaryIndex];
        this.preloadAudio = this._audioElements[1 - savedPrimaryIndex];
        this.preloadedSong = null;
        this._preloadSeq++;
        this._preloadingUuid = null;

        // Set up event listeners on both new elements
        this._setupEventListeners(this._audioElements[0]);
        this._setupEventListeners(this._audioElements[1]);

        // Create new AudioContext with desired latency
        this._audioContext = new (window.AudioContext || window.webkitAudioContext)({ latencyHint });
        this._eqOutputNode = this._audioContext.destination;

        // Always dual: every track change moves to the other element, and an
        // element outside the graph would play past EQ and loudness
        this._initDualAudioPipeline();
        this._ensureSourceConnected(0);
        this._ensureSourceConnected(1);
        const chainInputNode = this._mixerGain;

        // Store primary source for backward compatibility
        this._eqSourceNode = this._audioSources[savedPrimaryIndex];

        // Initialize noise if enabled (must happen before EQ chain build)
        if (this.store.state.noiseEnabled) {
            this._initNoise();
        }

        // Restore EQ state - either parametric or graphic
        if (wasParametricMode && savedParametricBands && savedParametricBands.length > 0) {
            // Restore parametric EQ
            this.setParametricEQ(savedParametricBands, savedParametricPreamp || 0);
        } else {
            // Restore graphic EQ
            this._eqFilters = EQ_BANDS.map((freq, i) => {
                const filter = this._audioContext.createBiquadFilter();
                const isShelf = i === 0 || i === 9;
                filter.type = i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking';
                filter.frequency.value = freq;
                if (!isShelf) {
                    filter.Q.value = 1.4;
                }
                filter.gain.value = this.store.state.eqEnabled ? this.store.state.eqGains[i] : 0;
                return filter;
            });

            // Chain: chainInput -> loudness -> filters -> crossfeed -> noise -> destination
            let lastNode = this._connectLoudness(chainInputNode);
            for (const filter of this._eqFilters) {
                lastNode.connect(filter);
                lastNode = filter;
            }
            // Insert crossfeed into chain
            lastNode = this._connectCrossfeed(lastNode) || lastNode;
            // Insert noise into chain
            lastNode = this._connectNoise(lastNode);
            lastNode.connect(this._eqOutputNode);
        }

        // Resume context if suspended. Bounded: before the first click it never resumes (see _wake)
        if (this._audioContext.state === 'suspended') {
            await Promise.race([
                this._audioContext.resume().catch(() => {}),
                new Promise(r => setTimeout(r, 1000))
            ]);
        }

        // Restore playback, unless a newer play() has the elements by now
        if (currentSrc && op === this._advanceSeq) {
            this.audio.src = currentSrc;
            this.audio.currentTime = currentTime;
            if (wasPlaying) {
                const el = this.audio;
                const played = el.play().catch(e => {
                    // play() rejects routinely here without playback actually
                    // failing: autoplay policy, or anything that runs the
                    // element's internal pause steps while the promise is
                    // pending - extensions that adopt `new Audio()` into the DOM
                    // and remove it again do exactly that, on every rebuild.
                    // So only the element's own paused state is worth believing.
                    if (!el.paused) return;  // Rejected, but playing anyway
                    console.warn('Playback did not resume after pipeline rebuild:',
                                 e.message, el.error);
                    this.store.state.isPlaying = false;
                    this.store.state.isPaused = true;
                });
                // Bounded, because everything else is serialized behind this
                // window: a stalled load leaves play() pending indefinitely,
                // and the play button would wait with it.
                await Promise.race([played, new Promise(r => setTimeout(r, 5000))]);
            }
        }

        // Notify visualizers that the pipeline has been rebuilt
        this._notifyAudioSourceChange();
        if (currentSrc) this._preloadNext();

        // If interactive mode, create and return analyser for visualizer
        if (latencyHint === 'interactive') {
            const analyser = this._audioContext.createAnalyser();
            analyser.fftSize = 4096;
            analyser.smoothingTimeConstant = 0.85;
            this.insertAnalyser(analyser);
            return analyser;
        }

        return null;
    }

    /**
     * Set the low latency always setting and apply it.
     * @param {boolean} enabled - Whether to always use low latency mode
     */
    async setLowLatencyAlways(enabled) {
        // Save to localStorage
        try {
            localStorage.setItem(LOW_LATENCY_MODE_KEY, enabled);
        } catch (e) {}

        // If audio context exists and setting changed, recreate it with new latency
        if (this._audioContext) {
            const currentLatencyHint = this._audioContext.baseLatency < 0.02 ? 'interactive' : 'playback';
            const newLatencyHint = enabled ? 'interactive' : 'playback';

            // Only recreate if different (and not currently in visualizer mode)
            if (currentLatencyHint !== newLatencyHint && !this.audio._visualizerAnalyser) {
                await this.switchLatencyMode(newLatencyHint);
            }
        }
    }

    /**
     * Ensure the audio pipeline is initialized.
     * Uses switchLatencyMode as the single code path for pipeline creation.
     * This handles all features: crossfade, loudness, crossfeed, noise, EQ.
     */
    async _ensureAudioPipeline() {
        if (this._audioContext) return;

        // Use switchLatencyMode as the single unified pipeline builder
        const lowLatencyEnabled = loadLowLatencySetting();
        const latencyHint = lowLatencyEnabled ? 'interactive' : 'playback';
        await this.switchLatencyMode(latencyHint, true);
    }

    /**
     * @deprecated Use _ensureAudioPipeline() instead.
     * Kept for compatibility - just calls the async version fire-and-forget.
     */
    _autoInitEQ() {
        if (this._audioContext) return;
        this._ensureAudioPipeline().catch(e => console.error('Failed to initialize audio pipeline:', e));
    }

    /**
     * Calculate preamp for parametric EQ bands based on combined frequency response peak.
     * Creates a temporary AudioContext if needed.
     */
    _calculatePEQPreamp(bands) {
        if (!bands || bands.length === 0) return 0;

        // Create temporary AudioContext for calculation
        let tempContext = this._audioContext;
        let createdTemp = false;
        if (!tempContext) {
            try {
                tempContext = new (window.AudioContext || window.webkitAudioContext)();
                createdTemp = true;
            } catch (e) {
                // Fallback to simple max gain if no AudioContext
                const maxGain = bands.reduce((max, band) => {
                    if (['peaking', 'lowshelf', 'highshelf'].includes(band.type) && band.gain > 0) {
                        return Math.max(max, band.gain);
                    }
                    return max;
                }, 0);
                return maxGain > 0 ? -maxGain : 0;
            }
        }

        // Calculate combined frequency response
        const numPoints = 256;
        const minFreq = 20;
        const maxFreq = 20000;
        const logMin = Math.log10(minFreq);
        const logMax = Math.log10(maxFreq);

        // Generate log-spaced frequencies
        const frequencies = new Float32Array(numPoints);
        for (let i = 0; i < numPoints; i++) {
            const logFreq = logMin + (i / (numPoints - 1)) * (logMax - logMin);
            frequencies[i] = Math.pow(10, logFreq);
        }

        // Combined magnitude in dB
        const combinedMag = new Float32Array(numPoints).fill(0);

        for (const band of bands) {
            const filter = tempContext.createBiquadFilter();
            filter.type = band.type;
            filter.frequency.value = band.frequency;
            filter.gain.value = band.gain;
            if (['peaking', 'notch', 'bandpass', 'allpass', 'lowpass', 'highpass'].includes(band.type)) {
                setBiquadQ(filter, band.q || 1.0);
            }

            const magResponse = new Float32Array(numPoints);
            const phaseResponse = new Float32Array(numPoints);
            filter.getFrequencyResponse(frequencies, magResponse, phaseResponse);

            for (let i = 0; i < numPoints; i++) {
                combinedMag[i] += 20 * Math.log10(magResponse[i]);
            }
        }

        // Clean up temporary context
        if (createdTemp) {
            tempContext.close().catch(() => {});
        }

        // Find peak of combined response
        let peakDb = 0;
        for (let i = 0; i < numPoints; i++) {
            if (combinedMag[i] > peakDb) {
                peakDb = combinedMag[i];
            }
        }

        // Round to 0.1 dB precision
        return peakDb > 0 ? -Math.ceil(peakDb * 10) / 10 : 0;
    }

    // ==================== AUDIO FX METHODS ====================

    /**
     * Save current audio FX settings to localStorage.
     */
    _saveAudioFXSettings() {
        saveAudioFXSettings({
            crossfeedEnabled: this.store.state.crossfeedEnabled,
            crossfeedLevel: this.store.state.crossfeedLevel,
            crossfeedDelayMs: this.store.state.crossfeedDelayMs,
            crossfeedShadowHz: this.store.state.crossfeedShadowHz,
            crossfadeEnabled: this.store.state.crossfadeEnabled,
            crossfadeDuration: this.store.state.crossfadeDuration,
            tempoEnabled: this.store.state.tempoEnabled,
            tempoRate: this.store.state.tempoRate,
            tempoPitchLock: this.store.state.tempoPitchLock,
            loudnessEnabled: this.store.state.loudnessEnabled,
            loudnessReferenceSPL: this.store.state.loudnessReferenceSPL,
            loudnessStrength: this.store.state.loudnessStrength,
            loudnessMixPhon: this.store.state.loudnessMixPhon,
            loudnessUseMixReference: this.store.state.loudnessUseMixReference,
            sleepTimerMode: this.store.state.sleepTimerMode,
            sleepTimerMinutes: this.store.state.sleepTimerMinutes,
            sleepTimerTargetTime: this.store.state.sleepTimerTargetTime,
            sleepTimerMinimumMinutes: this.store.state.sleepTimerMinimumMinutes,
            noiseEnabled: this.store.state.noiseEnabled,
            noiseMode: this.store.state.noiseMode,
            noiseTilt: this.store.state.noiseTilt,
            noisePower: this.store.state.noisePower,
            noiseThreshold: this.store.state.noiseThreshold,
            noiseAttack: this.store.state.noiseAttack
        });
    }

    // ==================== DUAL-AUDIO PIPELINE METHODS ====================

    /**
     * Initialize the dual-audio pipeline (both elements into one mixer).
     * Creates: fade gain nodes, mixer gain node.
     */
    _initDualAudioPipeline() {
        if (this._dualPipelineActive) return;
        if (!this._audioContext) return;

        // HTML5 volume handles user volume (same on both elements)
        const vol = this.store.state.muted ? 0 : this.store.state.volume;
        this._audioElements[0].volume = vol;
        this._audioElements[1].volume = vol;

        // Update preloadAudio alias to point to non-primary element
        this.preloadAudio = this._audioElements[1 - this._primaryIndex];

        // Create mixer gain node that combines both sources
        this._mixerGain = this._audioContext.createGain();
        this._mixerGain.gain.value = 1.0;

        // Create ReplayGain nodes for per-source volume normalization
        // Chain: source → replayGainNode → fadeGain → mixer
        this._replayGainNodes[0] = this._audioContext.createGain();
        this._replayGainNodes[1] = this._audioContext.createGain();

        // Set initial ReplayGain values (per-track normalization only, not user volume)
        const primaryRgLinear = this._calculateReplayGainLinear(this.store.state.currentSong);
        this._replayGainNodes[this._primaryIndex].gain.value = primaryRgLinear;
        this._replayGainNodes[1 - this._primaryIndex].gain.value = 1.0;  // Secondary starts silent anyway

        // Create fade gain nodes for both audio sources
        this._fadeGains[0] = this._audioContext.createGain();
        this._fadeGains[1] = this._audioContext.createGain();

        // Initial state: primary at full volume, secondary silent
        this._fadeGains[this._primaryIndex].gain.value = 1.0;
        this._fadeGains[1 - this._primaryIndex].gain.value = 0.0;

        // Connect: replayGainNodes → fadeGains → mixer
        this._replayGainNodes[0].connect(this._fadeGains[0]);
        this._replayGainNodes[1].connect(this._fadeGains[1]);
        this._fadeGains[0].connect(this._mixerGain);
        this._fadeGains[1].connect(this._mixerGain);

        this._dualPipelineActive = true;
    }

    /**
     * Safely reset a gain node's value, handling active curves.
     * The Web Audio API's setValueCurveAtTime creates a "hold" on the parameter
     * that prevents other events from being added. This method works around that
     * by disconnecting and reconnecting the gain node if needed.
     * @param {GainNode} gainNode - The gain node to reset
     * @param {number} targetValue - Target gain value (0 or 1)
     */
    _safeResetGain(gainNode, targetValue) {
        if (!gainNode || !this._audioContext) return;

        try {
            // Cancel all scheduled events
            gainNode.gain.cancelScheduledValues(0);
            // Try setValueAtTime first (fastest)
            gainNode.gain.setValueAtTime(targetValue, this._audioContext.currentTime);
        } catch (e1) {
            // If that fails, try setTargetAtTime (can sometimes work during curves)
            try {
                gainNode.gain.setTargetAtTime(targetValue, this._audioContext.currentTime, 0.001);
            } catch (e2) {
                // Last resort: directly set the value property
                // This works but may cause a click/pop
                try {
                    gainNode.gain.value = targetValue;
                } catch (e3) {
                    // If even that fails, recreate the gain node connection
                    console.warn('_safeResetGain: all methods failed, recreating gain node');
                    this._recreateGainNode(gainNode, targetValue);
                }
            }
        }
    }

    /**
     * Recreate a gain node's connections to reset it completely.
     * Used as a last resort when gain automation is stuck.
     */
    _recreateGainNode(oldGainNode, targetValue) {
        if (!this._audioContext || !this._dualPipelineActive) return;

        // Find which index this gain node is
        const index = this._fadeGains.indexOf(oldGainNode);
        if (index === -1) return;

        this._forceRecreateGainAtIndex(index, targetValue);
    }

    /**
     * Force-recreate a gain node at the specified index.
     * This bypasses all AudioParam manipulation and creates a fresh node.
     * Use when an active setValueCurveAtTime has locked the AudioParam.
     * Chain: source → replayGainNode → fadeGain → mixer
     */
    _forceRecreateGainAtIndex(index, targetValue) {
        if (!this._audioContext || !this._dualPipelineActive) return;
        if (index < 0 || index >= this._fadeGains.length) return;

        const oldGainNode = this._fadeGains[index];

        try {
            // Create new gain node with the desired value
            const newGain = this._audioContext.createGain();
            newGain.gain.value = targetValue;

            // Disconnect old gain node from mixer (don't let errors stop us)
            try {
                oldGainNode.disconnect();
            } catch (e) {
                // Ignore disconnect errors
            }

            // Reconnect replay gain node to new fade gain
            // Chain: source → replayGainNode → fadeGain → mixer
            // The source→replayGainNode connection is already in place,
            // we just need to reconnect replayGainNode→fadeGain
            if (this._replayGainNodes[index]) {
                try {
                    this._replayGainNodes[index].disconnect();
                } catch (e) {
                    // Ignore disconnect errors
                }
                this._replayGainNodes[index].connect(newGain);
            } else if (this._audioSources[index]) {
                // Fallback: if no replay gain node, connect source directly
                try {
                    this._audioSources[index].disconnect();
                } catch (e) {
                    // Ignore disconnect errors
                }
                this._audioSources[index].connect(newGain);
            }

            // Connect new gain to mixer
            if (this._mixerGain) {
                newGain.connect(this._mixerGain);
            }

            // Replace in array
            this._fadeGains[index] = newGain;
        } catch (e) {
            console.error('_forceRecreateGainAtIndex failed:', e);
        }
    }

    /**
     * Reset both gain nodes to default state (primary=1, secondary=0).
     * Uses force recreation if a crossfade is in progress (gains may be locked).
     */
    _resetAllGains() {
        if (!this._dualPipelineActive) return;

        if (this._crossfadeInProgress) {
            // During active crossfade, gains are locked by setValueCurveAtTime.
            // Must force-recreate to escape the lock.
            this._forceRecreateGainAtIndex(this._primaryIndex, 1.0);
            this._forceRecreateGainAtIndex(1 - this._primaryIndex, 0);
        } else {
            // No active crossfade - safe methods should work
            this._safeResetGain(this._fadeGains[this._primaryIndex], 1.0);
            this._safeResetGain(this._fadeGains[1 - this._primaryIndex], 0);
        }
    }

    /**
     * Ensure a MediaElementSourceNode is connected for the specified audio element.
     * Creates the source node lazily if needed.
     * @param {number} index - Audio element index (0 or 1)
     * @returns {boolean} True if source is connected, false on failure
     */
    _ensureSourceConnected(index) {
        if (!this._audioContext || !this._dualPipelineActive) return false;
        if (!this._audioElements[index]) return false;

        // Already connected?
        if (this._audioSources[index]) return true;

        try {
            const audioEl = this._audioElements[index];
            this._audioSources[index] = this._audioContext.createMediaElementSource(audioEl);
            // Connect: source → replayGainNode (replayGainNode → fadeGain already connected)
            this._audioSources[index].connect(this._replayGainNodes[index]);

            // Store reference for visualizer compatibility if this is the primary
            if (index === this._primaryIndex) {
                audioEl._visualizerContext = this._audioContext;
                audioEl._visualizerSource = this._audioSources[index];
            }
            return true;
        } catch (e) {
            console.error(`Failed to create source for audio element ${index}:`, e);
            return false;
        }
    }

    /**
     * Perform crossfade using equal-power curve for constant perceived loudness.
     * Uses setValueCurveAtTime with pre-computed cos/sin values.
     * This ensures primary² + secondary² ≈ 1 throughout the crossfade.
     * @param {number} duration - Crossfade duration in seconds
     * @returns {Promise<void>} Resolves when crossfade is complete
     */
    async _performCrossfadeWithRamp(duration, fadeOutIndex, fadeInIndex) {
        if (!this._dualPipelineActive || !this._audioContext) {
            throw new Error('Dual pipeline not active');
        }

        // Generate equal-power crossfade curves
        // Fade out: cos(0 to π/2) = 1.0 to 0.0
        // Fade in: sin(0 to π/2) = 0.0 to 1.0
        const steps = Math.max(100, Math.floor(duration * 50)); // ~50 steps per second
        const fadeOutCurve = new Float32Array(steps);
        const fadeInCurve = new Float32Array(steps);

        for (let i = 0; i < steps; i++) {
            const t = i / (steps - 1); // 0 to 1
            const angle = t * Math.PI / 2; // 0 to π/2
            fadeOutCurve[i] = Math.cos(angle);
            fadeInCurve[i] = Math.sin(angle);
        }

        // Try to set up the crossfade. If gain nodes are locked from a previous
        // interrupted crossfade, recreate them and try again.
        let attempts = 0;
        while (attempts < 2) {
            attempts++;
            const fadeOutGain = this._fadeGains[fadeOutIndex];
            const fadeInGain = this._fadeGains[fadeInIndex];
            const currentTime = this._audioContext.currentTime;

            try {
                // Cancel any scheduled changes
                fadeOutGain.gain.cancelScheduledValues(0);
                fadeInGain.gain.cancelScheduledValues(0);

                // Set initial values and apply curves (use small offset to avoid timing conflicts)
                const startTime = currentTime + 0.005;
                fadeOutGain.gain.setValueAtTime(1.0, currentTime);
                fadeInGain.gain.setValueAtTime(0.0, currentTime);
                fadeOutGain.gain.setValueCurveAtTime(fadeOutCurve, startTime, duration);
                fadeInGain.gain.setValueCurveAtTime(fadeInCurve, startTime, duration);
                break; // Success
            } catch (e) {
                if (attempts < 2) {
                    // Gain nodes are locked - recreate them and retry
                    console.log('Crossfade setup failed, recreating gain nodes:', e.message);
                    this._forceRecreateGainAtIndex(fadeOutIndex, 1.0);
                    this._forceRecreateGainAtIndex(fadeInIndex, 0);
                } else {
                    throw e; // Rethrow on second failure
                }
            }
        }

        // Wait for crossfade to complete
        return new Promise(resolve => {
            setTimeout(() => {
                // Clamp final values using safe method to handle any edge cases.
                // Use indices to get fresh references in case gains were recreated.
                this._safeResetGain(this._fadeGains[fadeOutIndex], 0);
                this._safeResetGain(this._fadeGains[fadeInIndex], 1.0);
                resolve();
            }, duration * 1000 + 50);  // Small buffer for timing accuracy
        });
    }

    /**
     * Swap which audio element is considered primary.
     * Called after crossfade completes.
     */
    _swapPrimaryAudio() {
        const oldPrimaryIndex = this._primaryIndex;
        const newPrimaryIndex = 1 - this._primaryIndex;

        // Update primary index and aliases BEFORE stopping old element
        // This ensures event listeners from old element are ignored
        this._primaryIndex = newPrimaryIndex;
        this.audio = this._audioElements[newPrimaryIndex];
        this.preloadAudio = this._audioElements[oldPrimaryIndex];

        // Now stop and clear old primary (its events will be ignored)
        this._audioElements[oldPrimaryIndex].pause();
        this._audioElements[oldPrimaryIndex].src = '';

        // Update visualizer references to point to new primary
        if (this._audioSources[newPrimaryIndex]) {
            this.audio._visualizerContext = this._audioContext;
            this.audio._visualizerSource = this._audioSources[newPrimaryIndex];
        }

        // Event listeners already set up on both elements in constructor
        // Guards ensure only active element's events update state

        // Notify audio source listeners (e.g., visualizers that need to reconnect)
        this._notifyAudioSourceChange();
    }

    /**
     * Increment source version and notify all registered callbacks.
     * Called when primary audio source changes (e.g., after crossfade).
     */
    _notifyAudioSourceChange() {
        this._audioSourceVersion++;
        const source = this.audio._visualizerSource;
        const context = this.audio._visualizerContext;
        for (const callback of this._audioSourceCallbacks) {
            try {
                callback(source, context);
            } catch (e) {
                console.error('Audio source callback error:', e);
            }
        }
    }

    /**
     * Subscribe to audio source changes.
     * Callback receives (source, context) when primary audio source changes.
     * @param {Function} callback - Called when source changes
     * @returns {Function} Unsubscribe function
     */
    onAudioSourceChange(callback) {
        this._audioSourceCallbacks.push(callback);
        return () => {
            const index = this._audioSourceCallbacks.indexOf(callback);
            if (index !== -1) {
                this._audioSourceCallbacks.splice(index, 1);
            }
        };
    }

    /**
     * Get current audio source version (to detect changes).
     * @returns {number} Current source version
     */
    getAudioSourceVersion() {
        return this._audioSourceVersion;
    }

    /**
     * Get the audio node that visualizers should connect to.
     * Returns the combined pipeline input (mixer when crossfade enabled, source otherwise).
     * This is the node BEFORE EQ/crossfeed processing - visualizers see raw mixed audio.
     * @returns {AudioNode|null} The audio node for visualizer connection
     */
    getVisualizerInputNode() {
        if (!this._audioContext) return null;

        // When dual pipeline is active, use the mixer output (combined from both elements)
        if (this._dualPipelineActive && this._mixerGain) {
            return this._mixerGain;
        }

        // Simple mode - use the source node
        return this._eqSourceNode || null;
    }

    /**
     * Tear down the dual pipeline and return to simple mode.
     * Called when crossfade is disabled.
     */
    _teardownDualPipeline() {
        if (!this._dualPipelineActive) return;

        // Disconnect and clear secondary source
        const secondaryIndex = 1 - this._primaryIndex;
        if (this._audioSources[secondaryIndex]) {
            try { this._audioSources[secondaryIndex].disconnect(); } catch (e) {}
            this._audioSources[secondaryIndex] = null;
        }

        // Stop and clear secondary audio element
        if (this._audioElements[secondaryIndex]) {
            this._audioElements[secondaryIndex].pause();
            this._audioElements[secondaryIndex].src = '';
        }

        // Disconnect ReplayGain nodes, fade gains and mixer
        if (this._replayGainNodes[0]) {
            try { this._replayGainNodes[0].disconnect(); } catch (e) {}
        }
        if (this._replayGainNodes[1]) {
            try { this._replayGainNodes[1].disconnect(); } catch (e) {}
        }
        if (this._fadeGains[0]) {
            try { this._fadeGains[0].disconnect(); } catch (e) {}
        }
        if (this._fadeGains[1]) {
            try { this._fadeGains[1].disconnect(); } catch (e) {}
        }
        if (this._mixerGain) {
            try { this._mixerGain.disconnect(); } catch (e) {}
        }

        // Clear references
        this._replayGainNodes = [null, null];
        this._fadeGains = [null, null];
        this._mixerGain = null;
        this._dualPipelineActive = false;

        // Restore HTML5 volume control (simple mode uses audio.volume)
        this._applyReplayGain();

        // Ensure primary source is disconnected from old fade gain
        if (this._audioSources[this._primaryIndex]) {
            try { this._audioSources[this._primaryIndex].disconnect(); } catch (e) {}
        }
    }

    /**
     * Get the input node for the EQ chain.
     * Returns mixer if dual pipeline active, otherwise the primary source.
     * @returns {AudioNode|null} The node to connect to EQ filters
     */
    _getChainInputNode() {
        if (this._dualPipelineActive && this._mixerGain) {
            return this._mixerGain;
        }
        return this._eqSourceNode;
    }

    /**
     * Initialize stereo image audio nodes using mid-side processing.
     * Based on: https://iwalton.com/stereo-img-test/
     * Level -100 = mono, 0 = normal, +100 = wide stereo
     */
    _initCrossfeed() {
        if (!this._audioContext || this._crossfeedInitialized) return;

        // Create splitter and merger for stereo processing
        this._crossfeedSplitter = this._audioContext.createChannelSplitter(2);
        this._crossfeedMerger = this._audioContext.createChannelMerger(2);

        // Create 4 gain nodes for the matrix mixing:
        // L_out = L*gainLL + R*gainRL
        // R_out = L*gainLR + R*gainRR
        this._crossfeedLL = this._audioContext.createGain();  // L to L
        this._crossfeedRL = this._audioContext.createGain();  // R to L
        this._crossfeedLR = this._audioContext.createGain();  // L to R
        this._crossfeedRR = this._audioContext.createGain();  // R to R

        // Delay nodes for cross-channel paths (ITD simulation)
        this._crossfeedDelayLR = this._audioContext.createDelay(0.01);  // max 10ms
        this._crossfeedDelayRL = this._audioContext.createDelay(0.01);

        // Head shadow filters - low-pass to simulate high-frequency attenuation around head
        this._crossfeedShadowLR = this._audioContext.createBiquadFilter();
        this._crossfeedShadowLR.type = 'lowpass';
        setBiquadQ(this._crossfeedShadowLR, Math.SQRT1_2);  // Butterworth
        this._crossfeedShadowRL = this._audioContext.createBiquadFilter();
        this._crossfeedShadowRL.type = 'lowpass';
        setBiquadQ(this._crossfeedShadowRL, Math.SQRT1_2);

        this._crossfeedInitialized = true;
        this._updateCrossfeedDelay();
        this._updateCrossfeedShadow();
        this._updateCrossfeedGains();
    }

    /**
     * Update stereo image gains based on current level using mid-side processing.
     * Formula from reference: mix_apb = (0.5 - stimg*0.5) * 0.6, mix_amb = (0.5 + stimg*0.5) * 0.6
     * Level -100 = mono (all mid), 0 = normal, +100 = wide (all side)
     */
    _updateCrossfeedGains() {
        if (!this._crossfeedInitialized) return;

        const enabled = this.store.state.crossfeedEnabled;
        // Convert -100 to +100 → -1 to +1
        const stimg = this.store.state.crossfeedLevel / 100;

        if (!enabled) {
            // Bypass: unity gain, no mixing
            this._crossfeedLL.gain.value = 1.0;
            this._crossfeedRR.gain.value = 1.0;
            this._crossfeedRL.gain.value = 0;
            this._crossfeedLR.gain.value = 0;
            return;
        }

        // Mid-side mixing formula from reference
        // mix_apb = mid gain, mix_amb = side gain
        const mix_apb = (0.5 - stimg * 0.5) * 0.6;
        const mix_amb = (0.5 + stimg * 0.5) * 0.6;

        // Matrix coefficients derived from mid-side expansion:
        // L_out = (L+R)*mix_apb + (L-R)*mix_amb = L*(mix_apb+mix_amb) + R*(mix_apb-mix_amb)
        // R_out = (L+R)*mix_apb - (L-R)*mix_amb = L*(mix_apb-mix_amb) + R*(mix_apb+mix_amb)
        const directGain = mix_apb + mix_amb;  // Same channel (L->L, R->R)
        const crossGain = mix_apb - mix_amb;   // Cross channel (R->L, L->R)

        this._crossfeedLL.gain.value = directGain;
        this._crossfeedRR.gain.value = directGain;
        this._crossfeedRL.gain.value = crossGain;
        this._crossfeedLR.gain.value = crossGain;
    }

    /**
     * Connect crossfeed nodes into the audio chain.
     * Call after EQ is initialized.
     * @param {AudioNode} inputNode - Node to connect from (e.g., EQ output)
     * @returns {AudioNode} Output node to connect to destination
     */
    _connectCrossfeed(inputNode) {
        if (!this._crossfeedInitialized) {
            this._initCrossfeed();
        }

        if (!this._crossfeedInitialized) {
            return inputNode;  // Fallback if init failed
        }

        // Static connections only need to be done once
        if (!this._crossfeedInternalConnected) {
            // L channel (index 0) -> LL and LR gains
            this._crossfeedSplitter.connect(this._crossfeedLL, 0);  // L -> L path
            this._crossfeedSplitter.connect(this._crossfeedLR, 0);  // L -> R path

            // R channel (index 1) -> RL and RR gains
            this._crossfeedSplitter.connect(this._crossfeedRL, 1);  // R -> L path
            this._crossfeedSplitter.connect(this._crossfeedRR, 1);  // R -> R path

            // Direct paths (no processing) - these never change
            this._crossfeedLL.connect(this._crossfeedMerger, 0, 0);  // LL -> L output
            this._crossfeedRR.connect(this._crossfeedMerger, 0, 1);  // RR -> R output

            this._crossfeedInternalConnected = true;
        }

        // Connect cross-channel paths (dynamic based on delay/shadow settings)
        this._reconnectCrossfeedCrossChannels();

        // Connect input to splitter (this can change when EQ chain is rebuilt)
        inputNode.connect(this._crossfeedSplitter);

        return this._crossfeedMerger;
    }

    /**
     * Reconnect cross-channel paths based on current delay/shadow settings.
     * Bypasses delay nodes when delay=0, bypasses shadow filters when shadow=0.
     * Chain: gain -> [delay] -> [shadow] -> merger
     */
    _reconnectCrossfeedCrossChannels() {
        if (!this._crossfeedInitialized) return;

        const useDelay = this.store.state.crossfeedDelayMs > 0;
        const useShadow = this.store.state.crossfeedShadowHz > 0;

        // Disconnect all cross-channel paths first
        try {
            this._crossfeedRL.disconnect();
            this._crossfeedLR.disconnect();
            this._crossfeedDelayRL.disconnect();
            this._crossfeedDelayLR.disconnect();
            this._crossfeedShadowRL.disconnect();
            this._crossfeedShadowLR.disconnect();
        } catch (e) {
            // Nodes may not be connected yet
        }

        // Reconnect based on current settings
        // RL path (R -> L output)
        if (useDelay && useShadow) {
            // gain -> delay -> shadow -> merger
            this._crossfeedRL.connect(this._crossfeedDelayRL);
            this._crossfeedDelayRL.connect(this._crossfeedShadowRL);
            this._crossfeedShadowRL.connect(this._crossfeedMerger, 0, 0);
        } else if (useDelay) {
            // gain -> delay -> merger
            this._crossfeedRL.connect(this._crossfeedDelayRL);
            this._crossfeedDelayRL.connect(this._crossfeedMerger, 0, 0);
        } else if (useShadow) {
            // gain -> shadow -> merger
            this._crossfeedRL.connect(this._crossfeedShadowRL);
            this._crossfeedShadowRL.connect(this._crossfeedMerger, 0, 0);
        } else {
            // gain -> merger (bypass all)
            this._crossfeedRL.connect(this._crossfeedMerger, 0, 0);
        }

        // LR path (L -> R output)
        if (useDelay && useShadow) {
            this._crossfeedLR.connect(this._crossfeedDelayLR);
            this._crossfeedDelayLR.connect(this._crossfeedShadowLR);
            this._crossfeedShadowLR.connect(this._crossfeedMerger, 0, 1);
        } else if (useDelay) {
            this._crossfeedLR.connect(this._crossfeedDelayLR);
            this._crossfeedDelayLR.connect(this._crossfeedMerger, 0, 1);
        } else if (useShadow) {
            this._crossfeedLR.connect(this._crossfeedShadowLR);
            this._crossfeedShadowLR.connect(this._crossfeedMerger, 0, 1);
        } else {
            this._crossfeedLR.connect(this._crossfeedMerger, 0, 1);
        }
    }

    /**
     * Set crossfeed enabled state.
     */
    async setCrossfeedEnabled(enabled) {
        this.store.state.crossfeedEnabled = enabled;

        // Initialize pipeline if needed (crossfeed needs the audio graph)
        if (enabled && !this._audioContext) {
            // Use unified pipeline builder and wait for completion
            await this._ensureAudioPipeline();
        }

        this._updateCrossfeedGains();
        this._saveAudioFXSettings();
    }

    /**
     * Set crossfeed level (-100 to +100).
     * Positive: crossfeed (narrows stereo)
     * Negative: stereo widening (enhances separation)
     */
    setCrossfeedLevel(level) {
        this.store.state.crossfeedLevel = Math.max(-100, Math.min(100, level));
        this._updateCrossfeedGains();
        this._saveAudioFXSettings();
    }

    /**
     * Update crossfeed delay nodes with current delay setting.
     */
    _updateCrossfeedDelay() {
        if (!this._crossfeedDelayLR || !this._crossfeedDelayRL) return;
        const delaySec = this.store.state.crossfeedDelayMs / 1000;
        this._crossfeedDelayLR.delayTime.value = delaySec;
        this._crossfeedDelayRL.delayTime.value = delaySec;
    }

    /**
     * Update crossfeed shadow filter frequency.
     */
    _updateCrossfeedShadow() {
        if (!this._crossfeedShadowLR || !this._crossfeedShadowRL) return;
        const hz = this.store.state.crossfeedShadowHz;
        // When enabled, set the cutoff frequency
        // When disabled (0), we bypass entirely via reconnection
        if (hz > 0) {
            this._crossfeedShadowLR.frequency.value = hz;
            this._crossfeedShadowRL.frequency.value = hz;
        }
    }

    /**
     * Set crossfeed delay in milliseconds (0-5ms).
     * Simulates inter-aural time difference (ITD) for speaker simulation.
     */
    setCrossfeedDelay(ms) {
        const wasZero = this.store.state.crossfeedDelayMs === 0;
        const newValue = Math.max(0, Math.min(5, ms));
        const isZero = newValue === 0;
        this.store.state.crossfeedDelayMs = newValue;
        this._updateCrossfeedDelay();
        // Reconnect if crossing zero boundary (for performance bypass)
        if (wasZero !== isZero) {
            this._reconnectCrossfeedCrossChannels();
        }
        this._saveAudioFXSettings();
    }

    /**
     * Set crossfeed head shadow filter frequency (0=off, 500-3000Hz).
     * Simulates high-frequency attenuation as sound travels around the head.
     */
    setCrossfeedShadow(hz) {
        const wasZero = this.store.state.crossfeedShadowHz === 0;
        const newValue = hz <= 0 ? 0 : Math.max(500, Math.min(3000, hz));
        const isZero = newValue === 0;
        this.store.state.crossfeedShadowHz = newValue;
        this._updateCrossfeedShadow();
        // Reconnect if crossing zero boundary (for performance bypass)
        if (wasZero !== isZero) {
            this._reconnectCrossfeedCrossChannels();
        }
        this._saveAudioFXSettings();
    }

    /**
     * Apply a crossfeed preset with typical speaker simulation values.
     * Crossfeed mixes opposite channels (L→R, R→L) to simulate speaker listening.
     * Negative level = more crossfeed (more mid/blended), matching traditional crossfeed.
     * Presets based on speaker ANGLE, not room size - wider angle = more delay/shadow.
     * @param {string} preset - 'narrow', 'medium', 'wide', or 'off'
     */
    setCrossfeedPreset(preset) {
        const presets = {
            off: { level: 0, delay: 0, shadow: 0 },
            narrow: { level: -25, delay: 0.25, shadow: 2500 },     // ~30° angle
            medium: { level: -35, delay: 0.4, shadow: 1500 },      // ~60° angle
            wide: { level: -45, delay: 0.65, shadow: 1000 }        // ~90° angle
        };
        const p = presets[preset];
        if (!p) return;

        // Apply all settings
        this.store.state.crossfeedLevel = p.level;
        this.store.state.crossfeedDelayMs = p.delay;
        this.store.state.crossfeedShadowHz = p.shadow;

        // Update audio nodes
        this._updateCrossfeedGains();
        this._updateCrossfeedDelay();
        this._updateCrossfeedShadow();
        this._reconnectCrossfeedCrossChannels();
        this._saveAudioFXSettings();
    }

    // ==================== LOUDNESS COMPENSATION METHODS ====================

    /**
     * Initialize loudness compensation audio nodes.
     * Creates: user volume gain node and the LOUDNESS_FILTERS biquads.
     */
    _initLoudness() {
        if (!this._audioContext || this._loudnessInitialized) return;

        // User volume gain - replaces HTML5 audio.volume when loudness enabled
        this._userVolumeGain = this._audioContext.createGain();
        this._userVolumeGain.gain.value = 1.0;

        this._loudnessFilters = LOUDNESS_FILTERS.map(spec => {
            const filter = this._audioContext.createBiquadFilter();
            filter.type = spec.type;
            filter.frequency.value = spec.frequency;
            if (spec.Q !== undefined) filter.Q.value = spec.Q;
            filter.gain.value = 0;
            return filter;
        });

        this._loudnessInitialized = true;
        this._loudnessActive = false;
        this._updateLoudnessGains();
    }

    /**
     * Update loudness compensation filter gains based on current volume.
     * Gains follow ISO 226 equal-loudness contours; see loudness-dsp.js.
     */
    _updateLoudnessGains() {
        if (!this._loudnessInitialized) return;

        const state = this.store.state;
        const filters = this._loudnessFilters;
        const wasActive = this._loudnessActive;

        // If loudness disabled or muted, set filters to passthrough
        if (!state.loudnessEnabled || state.muted || state.volume === 0) {
            this._loudnessActive = false;
            filters.forEach(f => this._setLoudnessParam(f.gain, 0, false));
            // When disabled, user volume gain should be 1.0 (HTML5 volume controls)
            if (!state.loudnessEnabled) {
                this._setLoudnessParam(this._userVolumeGain.gain, 1.0, false);
            } else {
                // Muted with loudness enabled
                this._setLoudnessParam(this._userVolumeGain.gain, 0, false);
            }
            return;
        }
        this._loudnessActive = true;

        // Ensure HTML5 volume is at full scale (headroom for loudness boost)
        this._audioElements[0].volume = 1.0;
        this._audioElements[1].volume = 1.0;

        const gains = loudnessGainsForSettings(state);

        // Clipping guard: the user volume gain sits before the filters, so the
        // volume cut is headroom for the boost. When the boost peak exceeds
        // that headroom (high volume with mild compensation, or a reference
        // SPL below the mix level), take the excess off the volume gain too.
        const volumeDb = 20 * Math.log10(state.volume);
        const sampleRate = this._audioContext.sampleRate;
        let peakBoostDb = 0;
        for (let i = 0; i <= 48; i++) {
            const freq = 20 * Math.pow(1000, i / 48);
            peakBoostDb = Math.max(peakBoostDb, loudnessResponseDb(gains, freq, sampleRate));
        }
        const excessDb = Math.max(0, peakBoostDb + volumeDb);

        // Ramp only while compensation stays on (the volume slider moving), to
        // avoid zipper noise. Switching on from passthrough or mute steps
        // instead: the HTML5 volume above has just jumped to 1.0, and a gain
        // ramping down from 1.0 behind it would be a loud blip.
        filters.forEach((f, k) => this._setLoudnessParam(f.gain, gains[k], wasActive));
        this._setLoudnessParam(this._userVolumeGain.gain, state.volume * dbToLinear(-excessDb), wasActive);
    }

    _setLoudnessParam(param, value, ramp) {
        const now = this._audioContext.currentTime;
        param.cancelScheduledValues(now);
        if (ramp) {
            param.setTargetAtTime(value, now, 0.03);
        } else {
            param.value = value;
        }
    }

    /**
     * Connect loudness compensation nodes into the audio chain.
     * Chain: input → userVolumeGain → loudness filters → output
     * @param {AudioNode} inputNode - Node to connect from (e.g., mixer or source)
     * @returns {AudioNode} Output node to connect to next stage (e.g., EQ)
     */
    _connectLoudness(inputNode) {
        if (!this._loudnessInitialized) {
            this._initLoudness();
        }

        if (!this._loudnessInitialized) {
            return inputNode;  // Fallback if init failed
        }

        // Internal connections only need to be done once
        if (!this._loudnessInternalConnected) {
            let node = this._userVolumeGain;
            for (const filter of this._loudnessFilters) {
                node.connect(filter);
                node = filter;
            }
            this._loudnessInternalConnected = true;
        }

        // Connect input to volume gain (this can change when chain is rebuilt)
        inputNode.connect(this._userVolumeGain);

        return this._loudnessFilters[this._loudnessFilters.length - 1];
    }

    /**
     * Set loudness compensation enabled state.
     * Triggers audio chain rebuild to add/remove loudness nodes.
     */
    async setLoudnessEnabled(enabled) {
        const wasEnabled = this.store.state.loudnessEnabled;
        this.store.state.loudnessEnabled = enabled;

        // Initialize or rebuild pipeline
        if (wasEnabled !== enabled) {
            if (this._audioContext) {
                // Rebuild pipeline - this creates/connects the loudness nodes
                await this.switchLatencyMode(currentLatencyMode, true);
            } else if (enabled) {
                // No context yet - use unified pipeline builder
                await this._ensureAudioPipeline();
            }
        }

        // Now that loudness nodes exist, update gains and HTML5 volume
        this._updateLoudnessGains();
        this._applyReplayGain();

        this._saveAudioFXSettings();
    }

    /**
     * Set loudness reference SPL (60-90 dB).
     * What SPL does 100% volume produce on user's device?
     * Lower = headphones/quiet, Higher = speakers/loud
     */
    setLoudnessReferenceSPL(spl) {
        this.store.state.loudnessReferenceSPL = Math.max(60, Math.min(90, spl));
        this._updateLoudnessGains();
        this._saveAudioFXSettings();
    }

    /**
     * Set loudness strength (0-150%).
     * Intensity multiplier for the compensation effect.
     */
    setLoudnessStrength(strength) {
        this.store.state.loudnessStrength = Math.max(0, Math.min(150, strength));
        this._updateLoudnessGains();
        this._saveAudioFXSettings();
    }

    /**
     * Set the mix reference level (75-90 phon): the playback level the music
     * is assumed to have been mixed at. 80 suits most music; film and studio
     * references are 83-85. Only used with loudnessUseMixReference.
     */
    setLoudnessMixPhon(phon) {
        this.store.state.loudnessMixPhon = Math.max(75, Math.min(90, phon));
        this._updateLoudnessGains();
        this._saveAudioFXSettings();
    }

    /**
     * Compensate to the mix reference instead of to full volume (opt-in).
     * See loudness-dsp.js loudnessAnchorPhon.
     */
    setLoudnessUseMixReference(enabled) {
        this.store.state.loudnessUseMixReference = !!enabled;
        this._updateLoudnessGains();
        this._saveAudioFXSettings();
    }

    // ==================== COMFORT NOISE METHODS ====================

    /**
     * Build the looping noise buffers, the tilt/level chain, and the mix bus.
     *
     * Everything here is a native node. Comfort noise used to run an
     * AudioWorklet that generated noise and measured the music's RMS per
     * 128-frame render quantum; that was the only JS on the audio render
     * thread anywhere in the app, and on a locked Android phone (little cores,
     * minimum clock, Bluetooth encoder competing for CPU) it intermittently
     * missed its deadline, which glitches the whole mix rather than just the
     * noise branch. Native nodes degrade gracefully where JS does not.
     *
     * Synchronous by design: the old implementation awaited addModule(), and
     * during that await `noiseEnabled && !_noiseInitialized` held, so every
     * slider input event kicked off another full pipeline teardown.
     */
    _initNoise() {
        if (!this._audioContext || this._noiseInitialized) return;
        const ctx = this._audioContext;

        this._noiseSources = NOISE_LOOP_SECONDS.map(seconds => {
            const source = ctx.createBufferSource();
            source.buffer = this._createNoiseBuffer(seconds);
            source.loop = true;
            return source;
        });

        // Summing two uncorrelated noise sources raises amplitude by sqrt(2),
        // so scale back to keep the Level setting meaning what it says.
        this._noiseSourceMix = ctx.createGain();
        this._noiseSourceMix.gain.value = noiseLoopMixGain();

        // Low frequency filter - controls bass/brown noise character
        this._noiseLowFilter = ctx.createBiquadFilter();
        this._noiseLowFilter.type = 'lowshelf';
        this._noiseLowFilter.frequency.value = 100;
        this._noiseLowFilter.gain.value = 0;

        // High frequency filter - controls treble/blue noise character
        this._noiseHighFilter = ctx.createBiquadFilter();
        this._noiseHighFilter.type = 'highshelf';
        this._noiseHighFilter.frequency.value = 3000;
        this._noiseHighFilter.gain.value = 0;

        // Level setting (dB -> linear)
        this._noisePowerGain = ctx.createGain();
        this._noisePowerGain.gain.value = 0;

        // Gate amount, 0..1. Held at 1 when always-on; driven by the sidechain
        // control signal when gating is active.
        this._noiseGateGain = ctx.createGain();
        this._noiseGateGain.gain.value = 1;

        // enabled && isPlaying. A paused media element still feeds silence into
        // the sidechain, which would otherwise open the gate and play noise
        // over a stopped track.
        this._noiseOutputGain = ctx.createGain();
        this._noiseOutputGain.gain.value = 0;

        // Merger node to combine music + filtered noise
        this._noiseMerger = ctx.createGain();
        this._noiseMerger.gain.value = 1.0;

        for (const source of this._noiseSources) {
            source.connect(this._noiseSourceMix);
        }
        this._noiseSourceMix
            .connect(this._noiseLowFilter)
            .connect(this._noiseHighFilter)
            .connect(this._noisePowerGain)
            .connect(this._noiseGateGain)
            .connect(this._noiseOutputGain)
            .connect(this._noiseMerger);

        for (const source of this._noiseSources) {
            source.start();
        }

        this._noiseInitialized = true;
        this._updateNoiseFilters();
        this._updateNoisePower(false);
        this._updateNoiseGating();
        this._updateNoiseOutput(false);
    }

    /**
     * Generate a mono buffer of white noise.
     * Mono matches the old worklet, which wrote identical samples to L and R.
     * @param {number} seconds - Buffer length
     * @returns {AudioBuffer}
     */
    _createNoiseBuffer(seconds) {
        const ctx = this._audioContext;
        const length = Math.floor(seconds * ctx.sampleRate);
        const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
            data[i] = Math.random() * 2 - 1;
        }
        return buffer;
    }

    /**
     * One-pole lowpass node. Coefficients are fixed at construction, so
     * changing the time constant means building a new node.
     * @param {number} ms - Time constant in milliseconds
     * @returns {IIRFilterNode}
     */
    _createNoiseOnePole(ms) {
        const { feedforward, feedback } = onePoleCoefficients(ms, this._audioContext.sampleRate);
        return this._audioContext.createIIRFilter(feedforward, feedback);
    }

    /**
     * Build or tear down the gating sidechain to match the current threshold.
     *
     * Threshold 0 dB means always-on, which needs no sidechain at all - the
     * graph collapses to two looping buffers and three filters. This is the
     * only mode used on mobile.
     */
    _updateNoiseGating() {
        if (!this._noiseInitialized) return;
        const ctx = this._audioContext;
        const now = ctx.currentTime;
        const threshold = this.store.state.noiseThreshold;
        const wantGating = threshold < 0;

        // Always tear down first - an attack change needs a fresh IIRFilterNode.
        if (this._noiseSquarer) {
            if (this._noiseMusicTap) {
                try { this._noiseMusicTap.disconnect(this._noiseSquarer); } catch (e) {}
            }
            for (const node of [this._noiseSquarer, this._noiseEnvFilter,
                                this._noiseEnvScale, this._noiseGateShaper,
                                this._noiseAttackFilter]) {
                try { node.disconnect(); } catch (e) {}
            }
            this._noiseSquarer = null;
            this._noiseEnvFilter = null;
            this._noiseEnvScale = null;
            this._noiseGateShaper = null;
            this._noiseAttackFilter = null;
        }

        if (!wantGating) {
            this._noiseGateGain.gain.cancelScheduledValues(now);
            this._noiseGateGain.gain.value = 1;
            return;
        }

        this._noiseSquarer = ctx.createWaveShaper();
        this._noiseSquarer.curve = createNoiseSquarerCurve();
        this._noiseSquarer.oversample = 'none';

        this._noiseEnvFilter = this._createNoiseOnePole(NOISE_DETECTOR_MS);

        this._noiseEnvScale = ctx.createGain();
        this._noiseEnvScale.gain.value = noiseThresholdScale(threshold);

        this._noiseGateShaper = ctx.createWaveShaper();
        this._noiseGateShaper.curve = createNoiseGateCurve();
        this._noiseGateShaper.oversample = 'none';

        // Attack applies to the gate amount, matching the old worklet, which
        // smoothed its target gain rather than its level measurement.
        this._noiseAttackFilter = this._createNoiseOnePole(this.store.state.noiseAttack);

        this._noiseSquarer
            .connect(this._noiseEnvFilter)
            .connect(this._noiseEnvScale)
            .connect(this._noiseGateShaper)
            .connect(this._noiseAttackFilter)
            .connect(this._noiseGateGain.gain);

        // A signal connected to an AudioParam sums with the param's intrinsic
        // value, so that has to be 0 or the gate can never close.
        this._noiseGateGain.gain.cancelScheduledValues(now);
        this._noiseGateGain.gain.value = 0;

        if (this._noiseMusicTap) {
            this._noiseMusicTap.connect(this._noiseSquarer);
        }
    }

    /**
     * Apply the Level setting. Ramped so dragging the slider doesn't zipper.
     * @param {boolean} [ramp=true]
     */
    _updateNoisePower(ramp = true) {
        if (!this._noisePowerGain) return;
        const linear = noiseLevelToLinear(this.store.state.noisePower);
        this._setNoiseParam(this._noisePowerGain.gain, linear, ramp, 0.02);
    }

    /**
     * Noise is audible only while enabled and actually playing.
     * @param {boolean} [ramp=true]
     */
    _updateNoiseOutput(ramp = true) {
        if (!this._noiseOutputGain) return;
        const audible = this.store.state.noiseEnabled && this.store.state.isPlaying;
        this._setNoiseParam(this._noiseOutputGain.gain, audible ? 1 : 0, ramp, 0.05);
    }

    /**
     * @param {AudioParam} param
     * @param {number} value
     * @param {boolean} ramp
     * @param {number} timeConstant
     */
    _setNoiseParam(param, value, ramp, timeConstant) {
        const now = this._audioContext.currentTime;
        param.cancelScheduledValues(now);
        if (ramp) {
            param.setTargetAtTime(value, now, timeConstant);
        } else {
            param.value = value;
        }
    }

    /**
     * Connect noise to the audio output chain.
     * Merges noise with music, and taps the music into the gating sidechain
     * when one is active.
     * @param {AudioNode} musicEndNode - The final node of the music chain
     * @returns {AudioNode} The merger node (new chain end), or musicEndNode if noise disabled
     */
    _connectNoise(musicEndNode) {
        if (!this._noiseInitialized || !this._noiseMerger) {
            return musicEndNode;
        }

        // Remembered so the sidechain can be rewired on a threshold or attack
        // change without rebuilding the whole pipeline.
        this._noiseMusicTap = musicEndNode;

        musicEndNode.connect(this._noiseMerger);
        if (this._noiseSquarer) {
            musicEndNode.connect(this._noiseSquarer);
        }

        return this._noiseMerger;
    }

    /**
     * Update noise filters based on noiseMode and noiseTilt.
     *
     * White mode: Flat spectrum at tilt=0, brown-ish at -100, blue-ish at +100
     * Grey mode: Perceptually flat (inverse A-weighted) at tilt=0, then tilts from there
     *
     * Tilt maps to low/high shelf gains:
     * - Negative tilt: boost bass, cut treble (darker/warmer)
     * - Positive tilt: cut bass, boost treble (brighter/airier)
     */
    _updateNoiseFilters() {
        if (!this._noiseLowFilter || !this._noiseHighFilter) return;

        const tilt = this.store.state.noiseTilt;  // -100 to +100
        const mode = this.store.state.noiseMode;  // 'white' or 'grey'

        // Calculate base gains from tilt
        // Brown noise (-6dB/octave) needs significant low boost and high cut
        // At tilt -100: low=+24, high=-18 (deep brown)
        // At tilt 0: low=0, high=0 (flat white)
        // At tilt +100: low=-18, high=+18 (bright blue/violet)
        let lowGain = -tilt * 0.24;   // -100 -> +24, 0 -> 0, +100 -> -24
        let highGain = tilt * 0.18;   // -100 -> -18, 0 -> 0, +100 -> +18

        // Grey mode applies INVERSE A-weighting to compensate for human hearing
        // Based on equal-loudness contours, grey noise needs:
        // - Strong bass boost (~+15-20dB at 100Hz relative to 1kHz)
        // - Reduction in the 2-4kHz range where ears are most sensitive
        // - Slight rolloff at very high frequencies
        if (mode === 'grey') {
            lowGain += 18;   // Strong bass boost for perceptual flatness
            highGain -= 10;  // Cut highs/mids where ears are sensitive
        }

        // Clamp to filter range (extended to ±24 for deeper coloring)
        lowGain = Math.max(-24, Math.min(24, lowGain));
        highGain = Math.max(-24, Math.min(24, highGain));

        this._noiseLowFilter.gain.value = lowGain;
        this._noiseHighFilter.gain.value = highGain;
    }

    /**
     * Set noise mode ('white' or 'grey').
     * White: Flat spectrum at tilt=0
     * Grey: Perceptually flat (A-weighted) at tilt=0
     * Changing mode resets tilt to center.
     */
    async setNoiseMode(mode) {
        if (mode !== 'white' && mode !== 'grey') return;
        this.store.state.noiseMode = mode;
        this.store.state.noiseTilt = 0;  // Reset tilt when changing mode
        await this._ensureNoiseInitialized();
        this._updateNoiseFilters();
        this._saveAudioFXSettings();
    }

    /**
     * Set noise enabled state.
     */
    async setNoiseEnabled(enabled) {
        this.store.state.noiseEnabled = enabled;
        if (enabled) {
            await this._ensureNoiseInitialized();
        }
        this._updateNoiseOutput();
        this._saveAudioFXSettings();
    }

    /**
     * Ensure noise is initialized if it's supposed to be enabled.
     * This handles cases where the audio context was recreated but noise state is still true.
     *
     * Deduplicated via _noiseInitPromise: the rebuild is async and the EQ page
     * sliders fire on every input event, so without this a drag during an
     * in-flight rebuild would start a second one on top of it - each closing
     * the AudioContext the other was building on.
     */
    _ensureNoiseInitialized() {
        if (!this.store.state.noiseEnabled || this._noiseInitialized) {
            return Promise.resolve();
        }
        if (this._noiseInitPromise) return this._noiseInitPromise;

        // The chain was built without noise nodes, so the merger has to be
        // spliced in. _initNoise itself is synchronous; only this path is async.
        const rebuild = this._audioContext
            ? this.switchLatencyMode(currentLatencyMode, true)
            : this._ensureAudioPipeline();

        this._noiseInitPromise = Promise.resolve(rebuild).finally(() => {
            this._noiseInitPromise = null;
        });
        return this._noiseInitPromise;
    }

    /**
     * Set noise tilt (-100 to +100).
     * Negative = darker/warmer (more bass), Positive = brighter/airier (more treble)
     */
    async setNoiseTilt(tilt) {
        this.store.state.noiseTilt = Math.max(-100, Math.min(100, tilt));
        await this._ensureNoiseInitialized();
        this._updateNoiseFilters();
        this._saveAudioFXSettings();
    }

    /**
     * Set noise power level (-60 to 0 dB).
     */
    async setNoisePower(power) {
        const clampedPower = Math.max(-60, Math.min(0, power));
        this.store.state.noisePower = clampedPower;
        await this._ensureNoiseInitialized();
        this._updateNoisePower();
        this._saveAudioFXSettings();
    }

    /**
     * Set noise threshold (-60 to 0 dB).
     * When music level drops below this, noise fades in.
     * 0 = always on, which bypasses the gating sidechain entirely.
     */
    async setNoiseThreshold(threshold) {
        const clampedThreshold = Math.max(-60, Math.min(0, threshold));
        const wasGating = this._noiseSquarer !== null;
        this.store.state.noiseThreshold = clampedThreshold;
        await this._ensureNoiseInitialized();

        if (this._noiseInitialized) {
            if ((clampedThreshold < 0) !== wasGating) {
                // Crossed the always-on boundary - build or drop the sidechain.
                this._updateNoiseGating();
            } else if (this._noiseEnvScale) {
                // Still gating, just a different threshold. Retune the
                // normalising gain instead of rewiring nodes, so dragging the
                // slider doesn't tear the control signal down 60 times a second.
                this._setNoiseParam(
                    this._noiseEnvScale.gain,
                    noiseThresholdScale(clampedThreshold),
                    true,
                    0.02
                );
            }
        }
        this._saveAudioFXSettings();
    }

    /**
     * Set noise attack time (25 to 2000 ms, log scale).
     * Controls how quickly noise fades in/out.
     * 25ms = instant (original behavior), 2000ms = 2 second fade.
     *
     * Rebuilds the sidechain (IIRFilterNode coefficients are fixed at
     * construction), so the EQ page binds this on-change rather than on-input.
     */
    async setNoiseAttack(attack) {
        const clampedAttack = Math.max(25, Math.min(2000, attack));
        this.store.state.noiseAttack = clampedAttack;
        await this._ensureNoiseInitialized();
        this._updateNoiseGating();
        this._saveAudioFXSettings();
    }

    // ==================== TEMPO METHODS ====================

    /**
     * Set tempo enabled state.
     */
    setTempoEnabled(enabled) {
        this.store.state.tempoEnabled = enabled;
        this._applyTempo();
        this._saveAudioFXSettings();
    }

    /**
     * Set tempo rate (0.5 to 2.0).
     */
    setTempoRate(rate) {
        this.store.state.tempoRate = Math.max(0.5, Math.min(2.0, rate));
        this._applyTempo();
        this._saveAudioFXSettings();
    }

    /**
     * Set pitch lock mode (when enabled, uses playbackRate; note: true pitch lock requires SoundTouch).
     */
    setTempoPitchLock(enabled) {
        this.store.state.tempoPitchLock = enabled;
        this._applyTempo();
        this._saveAudioFXSettings();
    }

    /**
     * Apply current tempo settings to audio element.
     * Note: playbackRate changes both tempo and pitch together.
     * True pitch-preserving tempo change requires SoundTouch library.
     */
    _applyTempo() {
        if (!this.audio) return;

        if (this.store.state.tempoEnabled) {
            this.audio.playbackRate = this.store.state.tempoRate;
            // preservesPitch is the web standard (only affects playbackRate)
            // When true: browser attempts to preserve pitch (limited quality)
            // When false: pitch changes with tempo (like vinyl)
            this.audio.preservesPitch = this.store.state.tempoPitchLock;
        } else {
            this.audio.playbackRate = 1.0;
            this.audio.preservesPitch = true;
        }

        // Update media session position state with new playback rate
        this._updateMediaSessionPosition();
    }

    // ==================== GAPLESS/CROSSFADE METHODS ====================

    /**
     * Set crossfade enabled. Crossfade needs the Web Audio pipeline (whose
     * mixer always takes both elements), so enabling builds it if missing.
     */
    async setCrossfadeEnabled(enabled) {
        this.store.state.crossfadeEnabled = enabled;
        if (enabled) {
            await this._ensureAudioPipeline();
        } else {
            this._cancelCrossfade();
        }
        this._saveAudioFXSettings();
    }

    /**
     * Set crossfade duration in seconds.
     */
    setCrossfadeDuration(duration) {
        this.store.state.crossfadeDuration = Math.max(1, Math.min(12, duration));
        this._saveAudioFXSettings();
    }

    /**
     * Check if crossfade should start based on current playback position.
     */
    _checkCrossfade() {
        // Don't trigger crossfade if disabled, already in progress, or seek lockout is active
        // Seek lockout prevents repeated triggers when user drags seek slider through crossfade zone
        if (!this.store.state.crossfadeEnabled || this._crossfadeInProgress || this._crossfadeSeekLockout) return;

        const duration = this.audio.duration;
        const currentTime = this.audio.currentTime;
        const crossfadeDuration = this.store.state.crossfadeDuration;

        // Don't crossfade if duration unknown or track too short
        if (!duration || isNaN(duration) || duration < crossfadeDuration * 2) return;

        // Check if we're within crossfade range of the end
        const timeRemaining = duration - currentTime;
        // Need at least 1 second to load next track, otherwise let normal track-end handling take over
        const minTimeForCrossfade = 1.0;
        if (timeRemaining <= crossfadeDuration && timeRemaining >= minTimeForCrossfade) {
            // Set lockout to prevent repeated triggers from seek slider dragging
            this._crossfadeSeekLockout = true;
            this._startCrossfade();
        }
    }

    /**
     * Start crossfade transition to next track.
     * Uses the dual-audio pipeline for smooth crossfade through the Web Audio API.
     */
    async _startCrossfade() {
        if (this._crossfadeInProgress) return;

        // Set flag immediately to prevent concurrent calls from rapid timeupdate events
        // (e.g., when user drags seek slider through crossfade zone)
        this._crossfadeInProgress = true;

        // Helper to reset state on early return
        const resetAndReturn = () => {
            this._crossfadeInProgress = false;
            this._crossfadeSeekLockout = false;
        };

        // Check sleep timer - if expired, don't crossfade to next song
        // Let current song finish and _handleTrackEnd will check again
        if (this._checkSleepTimerAndMaybeSleep()) {
            resetAndReturn();
            return;
        }

        // Ensure dual pipeline is active - initialize if needed
        if (!this._dualPipelineActive) {
            if (!this._audioContext) {
                // No context yet - build the full pipeline
                console.log('Crossfade: initializing audio pipeline');
                await this._ensureAudioPipeline();
            } else if (this.store.state.crossfadeEnabled && !this._dualPipelineActive) {
                // Context exists but dual pipeline not set up - need to rebuild
                console.log('Crossfade: rebuilding pipeline for dual mode');
                await this.switchLatencyMode(currentLatencyMode, true);
            }

            // Check again after initialization
            if (!this._dualPipelineActive) {
                console.warn('Crossfade requested but dual pipeline not active after init attempt');
                resetAndReturn();
                return;
            }
        }

        // Get next track
        const { queue, queueIndex, repeatMode, shuffle } = this.store.state;
        let nextIndex;

        // Handle repeat-one mode - crossfade to same track
        if (repeatMode === 'one') {
            nextIndex = queueIndex;
        } else if (shuffle && queue.length > 1) {
            // Handle shuffle mode (must pick next before saving history)
            // Pick a random index different from current
            const availableIndices = [];
            for (let i = 0; i < queue.length; i++) {
                if (i !== queueIndex) {
                    availableIndices.push(i);
                }
            }
            nextIndex = availableIndices[Math.floor(Math.random() * availableIndices.length)];
        } else {
            // Normal sequential mode
            nextIndex = queueIndex + 1;

            if (nextIndex >= queue.length) {
                if (repeatMode === 'all') {
                    nextIndex = 0;
                } else {
                    resetAndReturn();
                    return; // No next track to crossfade to
                }
            }
        }

        // Update history entry with final duration (not skipped - song completed)
        const currentSong = queue[queueIndex];
        if (currentSong?.uuid) {
            const duration = this.playStartTime
                ? Math.floor((Date.now() - this.playStartTime) / 1000)
                : 0;
            if (this._currentHistoryId) {
                history.update(this._currentHistoryId, duration, false)
                    .catch(e => console.error('Failed to update history:', e));
                this._currentHistoryId = null;
            } else {
                // Fallback: record directly if no ID (record failed or race condition)
                history.record(currentSong.uuid, duration, false, this.store.state.scaEnabled ? 'radio' : 'browse')
                    .catch(e => console.error('Failed to record history:', e));
            }
        }

        // In shuffle mode, save current song to history for back button
        // Store both UUID and index to handle duplicate songs correctly
        if (shuffle && currentSong?.uuid) {
            this._shuffleHistory.push({ uuid: currentSong.uuid, index: queueIndex });
            if (this._shuffleHistory.length > this._shuffleHistoryMaxSize) {
                this._shuffleHistory.shift();
            }
            saveShuffleHistory(this._shuffleHistory);
        }

        const nextSong = queue[nextIndex];
        if (!nextSong) {
            resetAndReturn();
            return;
        }

        this._crossfadeSkipRamp = false;  // Reset flag - may be set by _handleTrackEnd if song ends during load
        const secondaryIndex = 1 - this._primaryIndex;
        const secondaryAudio = this._audioElements[secondaryIndex];

        try {
            // Get URL for next track
            let audioUrl = await getAudioUrl(nextSong.uuid);
            if (!audioUrl && offlineStore.state.isOnline && !offlineStore.state.workOfflineMode) {
                audioUrl = getStreamUrl(nextSong.uuid, nextSong.type);
            }
            if (!audioUrl) {
                const trackEndedDuringCrossfade = this._crossfadeSkipRamp;
                this._crossfadeInProgress = false;
                this._crossfadeSkipRamp = false;
                this._crossfadeSeekLockout = false;
                // If track ended during crossfade, try to continue with next song
                if (trackEndedDuringCrossfade) {
                    this.next({ userInitiated: false });
                }
                return;
            }

            // Set up secondary audio for crossfade
            secondaryAudio.src = audioUrl;
            // Set HTML5 volume appropriately based on loudness mode
            // When loudness is enabled, user volume is controlled via _userVolumeGain
            // and HTML5 volume should stay at 1.0 to provide headroom for loudness boost
            if (this.store.state.loudnessEnabled && this._loudnessInitialized) {
                secondaryAudio.volume = 1.0;
            } else {
                secondaryAudio.volume = this.store.state.muted ? 0 : this.store.state.volume;
            }

            // Apply tempo settings to secondary audio
            if (this.store.state.tempoEnabled) {
                secondaryAudio.playbackRate = this.store.state.tempoRate;
                secondaryAudio.preservesPitch = this.store.state.tempoPitchLock;
            }

            // Wait for secondary audio to be ready
            await new Promise((resolve, reject) => {
                const onCanPlay = () => {
                    secondaryAudio.removeEventListener('canplay', onCanPlay);
                    secondaryAudio.removeEventListener('error', onError);
                    resolve();
                };
                const onError = (e) => {
                    secondaryAudio.removeEventListener('canplay', onCanPlay);
                    secondaryAudio.removeEventListener('error', onError);
                    reject(e);
                };
                secondaryAudio.addEventListener('canplay', onCanPlay);
                secondaryAudio.addEventListener('error', onError);
                secondaryAudio.load();
            });

            // Ensure secondary source is connected to the pipeline
            if (!this._ensureSourceConnected(secondaryIndex)) {
                console.error('Failed to connect secondary audio source');
                const trackEndedDuringCrossfade = this._crossfadeSkipRamp;
                this._crossfadeInProgress = false;
                this._crossfadeSkipRamp = false;
                this._crossfadeSeekLockout = false;
                // If track ended during crossfade, try to continue with next song
                if (trackEndedDuringCrossfade) {
                    this.next({ userInitiated: false });
                }
                return;
            }

            // Apply ReplayGain to the secondary audio's gain node BEFORE playing
            // This ensures the next song fades in with correct volume normalization
            this._updateReplayGainNode(secondaryIndex, nextSong);

            // Start playing the next track (audio goes through fade gain which is at 0)
            await secondaryAudio.play();

            // IMMEDIATELY switch audio reference so event guards work correctly
            // This prevents old element's pause/ended events from corrupting state
            const oldPrimaryIndex = this._primaryIndex;
            this._primaryIndex = secondaryIndex;
            this.audio = this._audioElements[secondaryIndex];
            this.preloadAudio = this._audioElements[oldPrimaryIndex];
            this.preloadedSong = null;

            // Update state to reflect new song (UI updates during crossfade).
            // Copy - aliasing the untracked queue item lets currentSong
            // mutations silently edit the queue.
            this.store.state.currentSong = withEngine({ ...nextSong });
            this.store.state.queueIndex = nextIndex;
            this.store.state.currentTime = 0;
            this.store.state.duration = nextSong.duration_seconds || secondaryAudio.duration || 0;
            this.store.state.isPlaying = true;
            this.store.state.isPaused = false;
            this.playStartTime = Date.now();

            // Record history entry for new song (fire-and-forget)
            this._currentHistoryId = null;
            history.record(
                nextSong.uuid,
                0,
                false,
                this.store.state.scaEnabled ? 'radio' : 'browse'
            ).then(result => {
                if (result?.id) {
                    this._currentHistoryId = result.id;
                }
            }).catch(e => console.error('Failed to record history:', e));

            // Update media session immediately so lock screen shows correct song
            this._updateMediaSessionMetadata(nextSong);

            // Update visualizer references
            if (this._audioSources[secondaryIndex]) {
                this.audio._visualizerContext = this._audioContext;
                this.audio._visualizerSource = this._audioSources[secondaryIndex];
            }

            // Check if old song ended during loading - skip ramp if so
            if (this._crossfadeSkipRamp) {
                // Old song already ended - immediately set new song to full volume.
                // Force-recreate gains in case there's a lingering curve from a previous crossfade.
                this._forceRecreateGainAtIndex(secondaryIndex, 1.0);
                this._forceRecreateGainAtIndex(oldPrimaryIndex, 0);
                this._completeCrossfade(nextSong, nextIndex);
                return;
            }

            // Perform equal-power crossfade using Web Audio gain nodes
            // Pass indices explicitly: old element fades out, new element fades in
            const crossfadeDuration = this.store.state.crossfadeDuration;
            await this._performCrossfadeWithRamp(crossfadeDuration, oldPrimaryIndex, secondaryIndex);

            // Check if crossfade was cancelled during the ramp
            if (!this._crossfadeInProgress) {
                // Don't cleanup secondaryAudio here - after early swap it's this.audio
                // and may already be playing a different song (from next()/previous()).
                // _cancelCrossfade() already handled proper cleanup.
                return;
            }

            // Crossfade complete - swap audio elements
            this._completeCrossfade(nextSong, nextIndex);

        } catch (e) {
            console.error('Crossfade failed:', e);
            const trackEndedDuringCrossfade = this._crossfadeSkipRamp;
            this._crossfadeInProgress = false;
            this._crossfadeSkipRamp = false;
            this._crossfadeSeekLockout = false;

            // Force-recreate gain nodes on error - they may be locked by a partially
            // executed curve that we can't cancel via normal AudioParam methods
            this._forceRecreateGainAtIndex(this._primaryIndex, 1.0);
            this._forceRecreateGainAtIndex(secondaryIndex, 0);

            // If track ended during crossfade load, _handleTrackEnd returned early
            // trusting crossfade to handle transition. Since it failed, play next song.
            if (trackEndedDuringCrossfade) {
                console.log('Crossfade failed after track ended, playing next');
                this.next({ userInitiated: false });
            }
        }
    }

    /**
     * Complete the crossfade transition.
     * Reference swap already happened at crossfade start - just clean up old element.
     */
    _completeCrossfade(nextSong, nextIndex) {
        // Stop and clear the old element (now preloadAudio after early swap)
        this.preloadAudio.pause();
        this.preloadAudio.src = '';

        // Notify visualizer of source change
        this._notifyAudioSourceChange();

        // Apply replay gain for new track
        this._applyReplayGain();

        // Sync index to server (fire-and-forget, skip in temp queue mode)
        if (this.store.state.tempQueueMode) {
            this._saveTempQueueState().catch(e => console.error('Failed to save temp queue state:', e));
        } else {
            this._setServerIndex(nextIndex).catch(e => console.error('Failed to sync queue index:', e));
        }

        // Preload the next track
        this._preloadNext();

        this._crossfadeInProgress = false;
        this._crossfadeSeekLockout = false;
    }

    /**
     * Reconnect the audio pipeline to the current audio element.
     * Used after crossfade swaps audio elements.
     */
    _reconnectAudioSource() {
        if (!this._audioContext) return;

        try {
            // Disconnect old source
            if (this._eqSourceNode) {
                try { this._eqSourceNode.disconnect(); } catch (e) {}
            }

            // Create new source from current audio element
            this._eqSourceNode = this._audioContext.createMediaElementSource(this.audio);

            // Store on audio element for visualizer reuse
            this.audio._visualizerContext = this._audioContext;
            this.audio._visualizerSource = this._eqSourceNode;

            // Reset crossfeed internal connections (will be rebuilt on next connect)
            this._crossfeedInternalConnected = false;

            // Rebuild the chain based on current EQ mode
            if (this._isParametricMode && this._parametricBands) {
                // Parametric EQ mode - rebuild with stored bands
                this.setParametricEQ(this._parametricBands, this._parametricPreamp || 0);
            } else if (this._eqFilters && this._eqFilters.length > 0) {
                // Graphic EQ mode - reconnect with loudness before filters
                let lastNode = this._connectLoudness(this._eqSourceNode);
                for (const filter of this._eqFilters) {
                    lastNode.connect(filter);
                    lastNode = filter;
                }
                // Insert crossfeed and connect to output
                if (this._eqPreampGain) {
                    lastNode.connect(this._eqPreampGain);
                    lastNode = this._connectCrossfeed(this._eqPreampGain) || this._eqPreampGain;
                } else {
                    lastNode = this._connectCrossfeed(lastNode) || lastNode;
                }
                // Insert noise into chain
                lastNode = this._connectNoise(lastNode);
                lastNode.connect(this._eqOutputNode);
            } else {
                // No EQ - connect source through loudness, crossfeed, and noise
                const loudnessOut = this._connectLoudness(this._eqSourceNode);
                const crossfeedOut = this._connectCrossfeed(loudnessOut) || loudnessOut;
                const noiseOut = this._connectNoise(crossfeedOut);
                noiseOut.connect(this._eqOutputNode);
            }
        } catch (e) {
            console.error('Failed to reconnect audio source:', e);
        }
    }

    /**
     * Cancel any in-progress crossfade.
     * Stops the inactive audio element and resets gains based on which element
     * this.audio currently points to (handles both pre and post early-swap states).
     */
    _cancelCrossfade() {
        if (this._crossfadeInProgress) {
            this._crossfadeInProgress = false;
            this._crossfadeSeekLockout = false;

            // Find which index corresponds to this.audio (may have changed due to early swap)
            const activeIndex = this._audioElements.indexOf(this.audio);
            if (activeIndex === -1) {
                console.error('_cancelCrossfade: this.audio not found in _audioElements');
                return;
            }
            const inactiveIndex = 1 - activeIndex;

            // Stop and clear the inactive audio element
            const inactiveAudio = this._audioElements[inactiveIndex];
            if (inactiveAudio) {
                inactiveAudio.pause();
                inactiveAudio.src = '';
            }
            this.preloadedSong = null;

            // Sync _primaryIndex to match the active audio element
            this._primaryIndex = activeIndex;

            // Force-recreate gain nodes to escape setValueCurveAtTime lock.
            // During an active crossfade, the gains are locked by curves and
            // cannot be reset via any AudioParam method - only recreation works.
            this._forceRecreateGainAtIndex(activeIndex, 1.0);
            this._forceRecreateGainAtIndex(inactiveIndex, 0);

            // The crossfade advances currentSong/queueIndex at ramp START but
            // only syncs the server in _completeCrossfade at ramp END. A
            // cancel (e.g. pause mid-fade) landed between the two, so the
            // server still had the old index and no device seq was bumped -
            // the next focus refresh would "win" with stale data and snap the
            // player back a song. Persist whatever the local state says now.
            this._persistQueueIndex(this.store.state.queueIndex);
        }
    }

    // ==================== SLEEP TIMER METHODS ====================

    /**
     * Set sleep timer mode ('duration' or 'time').
     */
    setSleepTimerMode(mode) {
        this.store.state.sleepTimerMode = mode;
        this._saveAudioFXSettings();
    }

    /**
     * Set sleep timer duration in minutes (0 = disabled).
     */
    setSleepTimerMinutes(minutes) {
        this.store.state.sleepTimerMinutes = Math.max(0, Math.min(180, minutes));
        this._saveAudioFXSettings();
    }

    /**
     * Set sleep timer target time (HH:MM format).
     */
    setSleepTimerTargetTime(time) {
        this.store.state.sleepTimerTargetTime = time;
        this._saveAudioFXSettings();
    }

    /**
     * Set sleep timer minimum minutes (guaranteed playback after target time).
     */
    setSleepTimerMinimumMinutes(minutes) {
        this.store.state.sleepTimerMinimumMinutes = Math.max(0, Math.min(180, minutes));
        this._saveAudioFXSettings();
    }

    /**
     * Calculate the end time for the sleep timer in "time" mode.
     *
     * Logic: stopTime = max(target, now + minimum)
     * - Ensures at least minimum playback time
     * - But stops at target if you've already played longer than minimum
     *
     * The "6-hour rule": If target time passed less than 6 hours ago, we're still
     * in the "sleep window" for tonight. If more than 6 hours passed, assume
     * the user is setting up for tomorrow night.
     *
     * Examples with 0:00 target, 45min minimum:
     * - 8pm start → stop at 0:00 (already exceeds 45min by midnight)
     * - 11:30pm start → stop at 0:15am (11:30 + 45min)
     * - 0:00 start → stop at 0:45am (0:00 + 45min)
     * - 0:05am start → stop at 0:50am (still in sleep window, 0:05 + 45min)
     * - 10am start → stop at tomorrow 0:00 (outside sleep window)
     *
     * @returns {Date|null} The end time, or null for indefinite playback
     */
    _calculateTargetEndTime() {
        const targetTimeStr = this.store.state.sleepTimerTargetTime;
        const minimumMinutes = this.store.state.sleepTimerMinimumMinutes;

        if (!targetTimeStr) return null;

        const now = new Date();
        const [hours, mins] = targetTimeStr.split(':').map(Number);

        // Create target time for today
        let target = new Date();
        target.setHours(hours, mins, 0, 0);

        // If target already passed today, check if we're still in the "sleep window"
        // (within 6 hours of target) or if this is for tomorrow
        if (target <= now) {
            const hoursSinceTarget = (now - target) / (1000 * 60 * 60);
            if (hoursSinceTarget >= 6) {
                // More than 6 hours since target - use tomorrow's target
                // (User is setting up for tomorrow night)
                target.setDate(target.getDate() + 1);
            }
            // If < 6 hours, keep target as-is (in the past)
            // This allows the max() logic below to work correctly
        }

        // If no minimum set
        if (minimumMinutes <= 0) {
            // If target is in the past (within sleep window), allow indefinite playback
            if (target <= now) {
                return null;
            }
            return target;
        }

        // Calculate now + minimum
        const minimumEnd = new Date(now.getTime() + minimumMinutes * 60 * 1000);

        // Return max(target, now + minimum)
        // This ensures at least minimum playback, but stops at target if we've exceeded minimum
        return minimumEnd > target ? minimumEnd : target;
    }

    /**
     * Calculate minutes until target time (simple version for backward compatibility).
     * Returns the number of minutes until the target time, accounting for next day if needed.
     */
    _calculateMinutesToTargetTime() {
        const endTime = this._calculateTargetEndTime();
        if (!endTime) return 0;  // Indefinite

        const now = new Date();
        return Math.max(0, Math.floor((endTime - now) / (60 * 1000)));
    }

    /**
     * Start the sleep timer. Only active when app is in background.
     * @returns {boolean} True if timer was started, false if indefinite playback (no timer)
     */
    startSleepTimer() {
        if (this.store.state.sleepTimerMode === 'time') {
            const endTime = this._calculateTargetEndTime();
            if (!endTime) {
                // Indefinite playback - no timer needed
                this.store.state.sleepTimerEndTime = null;
                return false;
            }
            this.store.state.sleepTimerEndTime = endTime.getTime();
        } else {
            const minutes = this.store.state.sleepTimerMinutes;
            if (minutes <= 0) return false;
            this.store.state.sleepTimerEndTime = Date.now() + (minutes * 60 * 1000);
        }

        this._setupSleepTimerCheck();
        return true;
    }

    /**
     * Cancel the active sleep timer.
     */
    cancelSleepTimer() {
        this.store.state.sleepTimerEndTime = null;
        if (this._sleepTimerTimeout) {
            clearTimeout(this._sleepTimerTimeout);
            this._sleepTimerTimeout = null;
        }
    }

    /**
     * Auto-start sleep timer in "time" mode if configured and playing.
     * Called when app goes to background.
     */
    _maybeAutoStartSleepTimer() {
        // Only auto-start in "time" mode
        if (this.store.state.sleepTimerMode !== 'time') return;
        // Only if a target time is configured
        if (!this.store.state.sleepTimerTargetTime) return;
        // Only if currently playing
        if (!this.store.state.isPlaying) return;
        // Don't restart if already active
        if (this.store.state.sleepTimerEndTime) return;

        this.startSleepTimer();
    }

    /**
     * Setup sleep timer with setTimeout for exact timing.
     * Uses setTimeout instead of setInterval because mobile browsers
     * suspend intervals when the screen is off, but setTimeout fires
     * when the browser wakes up if the time has passed.
     */
    _setupSleepTimerCheck() {
        if (this._sleepTimerTimeout) {
            clearTimeout(this._sleepTimerTimeout);
            this._sleepTimerTimeout = null;
        }

        const endTime = this.store.state.sleepTimerEndTime;
        if (!endTime) return;

        const delay = Math.max(0, endTime - Date.now());

        this._sleepTimerTimeout = setTimeout(() => {
            this._sleepTimerTimeout = null;

            // Verify timer is still active (wasn't cancelled)
            if (!this.store.state.sleepTimerEndTime) return;

            // Only trigger if in background
            if (document.visibilityState === 'hidden') {
                this.pause();
                this.store.state.sleepTimerEndTime = null;
            } else {
                // If in foreground when timer fires, check again in 1 second
                // (user might go back to background soon)
                this._sleepTimerTimeout = setTimeout(() => {
                    if (this.store.state.sleepTimerEndTime && document.visibilityState === 'hidden') {
                        this.pause();
                        this.store.state.sleepTimerEndTime = null;
                    }
                }, 1000);
            }
        }, delay);
    }

    /**
     * Get remaining sleep timer time in seconds, or null if not active.
     */
    getSleepTimerRemaining() {
        const endTime = this.store.state.sleepTimerEndTime;
        if (!endTime) return null;
        const remaining = Math.max(0, endTime - Date.now());
        return Math.floor(remaining / 1000);
    }

    /**
     * Check if sleep timer has expired and pause if so.
     * Called periodically (every minute) and between songs.
     * @returns {boolean} True if playback was stopped due to timer
     */
    _checkSleepTimerAndMaybeSleep() {
        const endTime = this.store.state.sleepTimerEndTime;
        if (!endTime) return false;

        // Check if timer has expired
        if (Date.now() >= endTime) {
            // Only trigger if in background
            if (document.visibilityState === 'hidden') {
                console.log('[Sleep Timer] Timer expired while in background, pausing playback');
                this.pause();
                this.store.state.sleepTimerEndTime = null;
                return true;
            }
        }
        return false;
    }

    // ==================== END AUDIO FX METHODS ====================

    /**
     * Play next song in queue.
     * @param {Object} [options] - Options
     * @param {boolean} [options.userInitiated=true] - Whether this is a user-initiated skip
     * @param {boolean} [options.skipRecorded=false] - Whether skip was already recorded (to avoid double-recording)
     */
    async next({ userInitiated = true, skipRecorded = false } = {}) {
        // Claim an advance token: any older in-flight next()/previous()/play()
        // continuation becomes stale, and _advanceActive tells the 'ended'
        // handler an advance is already handling the transition
        const op = ++this._advanceSeq;
        this._advanceActive++;
        try {
            await this._nextInternal(op, { userInitiated, skipRecorded });
        } finally {
            this._advanceActive--;
        }
    }

    async _nextInternal(op, { userInitiated, skipRecorded }) {
        // Only cancel crossfade for user-initiated skips, not automatic track transitions
        if (userInitiated) {
            this._cancelCrossfade();
        }

        const { queue, queueIndex, repeatMode, scaEnabled, shuffle } = this.store.state;
        const offline = offlineStore.state.workOfflineMode || !offlineStore.state.isOnline;
        const isPlayable = (s) => !offline || offlineStore.state.offlineSongUuids.has(s.uuid);

        // Update history entry as skipped for user-initiated skips (unless already recorded by skip())
        const currentSong = queue[queueIndex];
        if (userInitiated && !skipRecorded && currentSong) {
            const duration = Math.floor(this.audio.currentTime);
            if (this._currentHistoryId) {
                history.update(this._currentHistoryId, duration, true)
                    .catch(e => console.error('Failed to update history:', e));
                this._currentHistoryId = null;
            } else {
                // Fallback: record directly if no ID (record failed or race condition)
                history.record(currentSong.uuid, duration, true, scaEnabled ? 'radio' : 'browse')
                    .catch(e => console.error('Failed to record history:', e));
            }
        }

        // In shuffle mode, save current song to history for back button
        // Store both UUID and index to handle duplicate songs correctly
        if (shuffle && currentSong?.uuid) {
            this._shuffleHistory.push({ uuid: currentSong.uuid, index: queueIndex });
            // Trim history if it exceeds max size
            if (this._shuffleHistory.length > this._shuffleHistoryMaxSize) {
                this._shuffleHistory.shift();
            }
            saveShuffleHistory(this._shuffleHistory);
        }

        let nextIndex;

        // Handle shuffle mode
        const pick = this._shufflePick;
        this._shufflePick = null;
        if (shuffle && queue.length > 1 && pick && pick.index !== queueIndex
                && queue[pick.index]?.uuid === pick.uuid && isPlayable(queue[pick.index])) {
            // Chosen early by _peekAutoNextIndex(), and preloaded
            nextIndex = pick.index;
        } else if (shuffle && queue.length > 1) {
            // Pick a random index different from current; offline, only
            // consider cached songs (a bounded selection, not a recursive
            // random walk that never terminates when nothing is cached)
            const availableIndices = [];
            for (let i = 0; i < queue.length; i++) {
                if (i !== queueIndex && isPlayable(queue[i])) {
                    availableIndices.push(i);
                }
            }
            if (availableIndices.length === 0) {
                this.store.state.isPlaying = false;
                if (offline) this.store.state.error = 'No songs available offline';
                return;
            }
            nextIndex = availableIndices[Math.floor(Math.random() * availableIndices.length)];
        } else {
            // Normal sequential mode
            nextIndex = queueIndex + 1;
        }

        if (nextIndex >= queue.length) {
            // If SCA is enabled, populate more songs
            if (scaEnabled) {
                try {
                    const result = await this._populateScaQueue(10);
                    if (op !== this._advanceSeq) return; // superseded during populate
                    if (result.songs && result.songs.length > 0) {
                        // Append to the CURRENT queue - it may have changed
                        // during the network call (focus refresh, addToQueue)
                        const cur = this.store.state.queue;
                        nextIndex = cur.length;  // First of newly added songs
                        this.store.state.queue.replace([...cur, ...result.songs]);
                    } else {
                        // Pool exhausted
                        this.store.state.isPlaying = false;
                        return;
                    }
                } catch (e) {
                    console.error('Failed to populate SCA queue:', e);
                    this.store.state.isPlaying = false;
                    return;
                }
            } else if (repeatMode === 'all') {
                nextIndex = 0;
            } else {
                // End of queue
                this.store.state.isPlaying = false;
                return;
            }
        }

        // In work offline mode, scan forward for the next cached song.
        // Bounded iteration (at most one full pass, wrapping only in
        // repeat-all) - the old recursive version looped forever with zero
        // cached songs and recorded bogus history/shuffle entries per hop.
        if (offline && !shuffle) {
            const curQueue = this.store.state.queue;
            let steps = 0;
            let candidate = nextIndex;
            let found = -1;
            while (steps < curQueue.length) {
                if (candidate >= curQueue.length) {
                    if (repeatMode === 'all') {
                        candidate = 0;
                    } else {
                        break;
                    }
                }
                if (curQueue[candidate] && isPlayable(curQueue[candidate])) {
                    found = candidate;
                    break;
                }
                candidate++;
                steps++;
            }
            if (found === -1) {
                this.store.state.isPlaying = false;
                this.store.state.error = 'No songs available offline';
                return;
            }
            if (found !== nextIndex) {
                console.log('[Player] Skipped uncached songs in offline mode');
                nextIndex = found;
            }
        }

        this.store.state.queueIndex = nextIndex;

        // Sync index to server (skip in temp queue mode). An automatic advance
        // does not wait for it: it is timed to the old song's last moments
        // (_checkHandoff), which a round trip would overrun.
        const synced = (this.store.state.tempQueueMode
            ? this._saveTempQueueState()
            : this._setServerIndex(nextIndex)
        ).catch(e => console.error('Failed to sync queue index:', e));
        if (userInitiated) {
            await synced;
            if (op !== this._advanceSeq) return; // superseded during index sync
        }

        await this.play(this.store.state.queue[nextIndex], 0, op);

        // If SCA enabled and queue running low, preemptively populate more
        if (scaEnabled) {
            const remaining = this.store.state.queue.length - nextIndex - 1;
            if (remaining < 5) {
                try {
                    const result = await this._populateScaQueue(10);
                    if (result.songs && result.songs.length > 0) {
                        this.store.state.queue.replace([...this.store.state.queue, ...result.songs]);
                    }
                } catch (e) {
                    console.error('Failed to pre-populate SCA queue:', e);
                }
            }
        }
    }

    /**
     * Play previous song in queue.
     */
    async previous() {
        const op = ++this._advanceSeq;
        this._advanceActive++;
        try {
            await this._previousInternal(op);
        } finally {
            this._advanceActive--;
        }
    }

    async _previousInternal(op) {
        // Cancel any in-progress crossfade
        this._cancelCrossfade();

        const { queue, queueIndex, repeatMode, shuffle, scaEnabled } = this.store.state;
        const offline = offlineStore.state.workOfflineMode || !offlineStore.state.isOnline;
        const isPlayable = (s) => !offline || offlineStore.state.offlineSongUuids.has(s.uuid);

        // If in the last 90% of the song, restart instead of going to previous
        const duration = this.audio.duration || 0;
        if (duration > 0 && this.audio.currentTime / duration > 0.9) {
            this.audio.currentTime = 0;
            return;
        }

        // Update history entry as skipped (fire-and-forget, don't block playback)
        const currentSong = queue[queueIndex];
        if (currentSong) {
            const playedDuration = Math.floor(this.audio.currentTime);
            if (this._currentHistoryId) {
                history.update(this._currentHistoryId, playedDuration, true)
                    .catch(e => console.error('Failed to update history:', e));
                this._currentHistoryId = null;
            } else {
                // Fallback: record directly if no ID (record failed or race condition)
                history.record(currentSong.uuid, playedDuration, true, scaEnabled ? 'radio' : 'browse')
                    .catch(e => console.error('Failed to record history:', e));
            }
        }

        let prevIndex = -1;

        // In shuffle mode, use history if available (stores {uuid, index} objects)
        if (shuffle && this._shuffleHistory.length > 0) {
            // Pop entries until we find one still in the queue, or exhaust history
            while (this._shuffleHistory.length > 0 && prevIndex === -1) {
                const entry = this._shuffleHistory.pop();
                const { uuid, index } = entry;

                // First, check if the stored index still has the same song (handles duplicates)
                if (index >= 0 && index < queue.length && queue[index]?.uuid === uuid) {
                    prevIndex = index;
                } else {
                    // Queue changed - find the occurrence nearest the stored index,
                    // not the first match (a duplicate earlier in the queue would
                    // otherwise send "previous" to the wrong copy).
                    let nearest = -1, best = Infinity;
                    for (let i = 0; i < queue.length; i++) {
                        if (queue[i].uuid === uuid) {
                            const d = Math.abs(i - index);
                            if (d < best) { best = d; nearest = i; }
                        }
                    }
                    prevIndex = nearest;
                }
            }
            // Save updated history (we may have popped multiple items)
            saveShuffleHistory(this._shuffleHistory);
        }

        // If no valid history entry found, fall back to sequential
        if (prevIndex === -1) {
            prevIndex = queueIndex - 1;

            if (prevIndex < 0) {
                if (repeatMode === 'all') {
                    prevIndex = queue.length - 1;
                } else {
                    // Start of queue, just restart
                    this.audio.currentTime = 0;
                    return;
                }
            }
        }

        // In work offline mode, scan backward for the previous cached song.
        // Bounded iteration (at most one full pass, wrapping only in
        // repeat-all) - the old recursive version looped forever with zero
        // cached songs and recorded a bogus "played and skipped" history
        // entry for every song it hopped over.
        if (offline && prevIndex >= 0) {
            let steps = 0;
            let candidate = prevIndex;
            let found = -1;
            while (steps < queue.length) {
                if (candidate < 0) {
                    if (repeatMode === 'all') {
                        candidate = queue.length - 1;
                    } else {
                        break;
                    }
                }
                if (queue[candidate] && isPlayable(queue[candidate])) {
                    found = candidate;
                    break;
                }
                candidate--;
                steps++;
            }
            if (found === -1) {
                this.store.state.isPlaying = false;
                this.store.state.error = 'No songs available offline';
                return;
            }
            if (found !== prevIndex) {
                console.log('[Player] Skipped uncached songs in offline mode');
                prevIndex = found;
            }
        }

        this.store.state.queueIndex = prevIndex;

        // Sync index to server (skip in temp queue mode)
        if (this.store.state.tempQueueMode) {
            await this._saveTempQueueState();
        } else {
            try {
                await this._setServerIndex(prevIndex);
            } catch (e) {
                console.error('Failed to sync queue index:', e);
            }
        }
        if (op !== this._advanceSeq) return; // superseded during index sync

        await this.play(queue[prevIndex], 0, op);
    }

    /**
     * Skip current song (updates history entry as skipped).
     */
    async skip() {
        const { currentSong, scaEnabled } = this.store.state;

        // Update history entry as skipped (fire-and-forget, don't block playback)
        if (currentSong) {
            const duration = Math.floor(this.audio.currentTime);
            if (this._currentHistoryId) {
                history.update(this._currentHistoryId, duration, true)
                    .catch(e => console.error('Failed to update history:', e));
                this._currentHistoryId = null;
            } else {
                // Fallback: record directly if no ID (record failed or race condition)
                history.record(currentSong.uuid, duration, true, scaEnabled ? 'radio' : 'browse')
                    .catch(e => console.error('Failed to record history:', e));
            }
        }

        await this.next({ userInitiated: true, skipRecorded: true });
    }

    /**
     * Add songs to the queue: at the end, or right after the current song (`next`).
     * `playNow` starts the first of them. Returns how many; throws if they were not added.
     * Offline, `playNow` needs one of them downloaded, else nothing changes.
     */
    async addToQueue(songs, playNow = false, { next = false } = {}) {
        const songsArray = Array.isArray(songs) ? songs : [songs];
        const songUuids = songsArray.map(s => s.uuid);
        if (songUuids.some(u => !u)) throw new Error('addToQueue: some songs have no uuid');
        if (songsArray.length === 0) return 0;
        if (playNow && !canPlayAny(songUuids)) throw new Error(NONE_DOWNLOADED);

        const state = this.store.state;
        const rows = state.tempQueueMode ? await this._fullSongs(songsArray) : songsArray;
        const [current] = await this._storedRows([state.queueIndex]);
        const at = next && state.queue.length > 0 ? current + 1 : null;

        if (state.tempQueueMode) {
            // Local only, no server sync
            const items = [...state.queue];
            const newIndex = at ?? items.length;
            items.splice(newIndex, 0, ...rows);
            state.queue.replace(items);

            if (playNow) {
                state.queueIndex = newIndex;
                await this.play(rows[0]);
            }
            await this._saveTempQueueState();
        } else {
            const result = await queueApi.add(songUuids, at);
            if (result.error) throw new Error(result.error);
            if (!result.added) throw new Error('the songs are not in the library');
            this._showQueue(result);

            if (playNow) {
                // findLastIndex to handle duplicates - newly added songs are at the end
                const newIndex = state.queue.findLastIndex(s => s.uuid === songUuids[0]);
                if (newIndex < 0) throw new Error('the added song is not in the queue');
                state.queueIndex = newIndex;
                this._persistQueueIndex(newIndex);
                await this.play(state.queue[newIndex]);
            }
        }

        if (at !== null) {
            // Shuffle keeps its next song chosen ahead; make it this one
            if (state.shuffle) this._shufflePick = { index: at, uuid: songUuids[0] };
            this._preloadNext();
        }
        return songUuids.length;
    }

    /** A Files row says 'file' where the format belongs, and lacks the gain: put the full songs in their place. */
    async _fullSongs(songs) {
        const partial = songs.filter(s => !s.type || s.type === 'file').map(s => s.uuid);
        if (partial.length === 0) return songs;
        try {
            const full = shouldUseOffline()
                ? (await offlineDb.getSongsMetadata(partial)).filter(s => !s.unavailable)
                : await songsApi.getBulk(partial);
            const byUuid = new Map(full.map(s => [s.uuid, s]));
            return songs.map(s => (!s.type || s.type === 'file') && byUuid.get(s.uuid) || s);
        } catch (e) {
            console.warn('Songs without their details:', e);
            return songs;
        }
    }

    /**
     * Songs from one place into the queue: appended, or in place of what is there (`replace`).
     * Starts playing if the queue was empty or was replaced. Returns how many; throws if it failed.
     *
     * Replacing is one step, on the server and offline: a failure leaves the queue as it was. So does
     * replacing it offline with songs of which none is downloaded.
     *
     * @param {Function} fetchSongs - () => the songs, for the temp queue
     * @param {Function} addOnServer - () => the server's answer to adding them
     */
    async _addFrom(fetchSongs, addOnServer, replace) {
        const state = this.store.state;
        const wasEmpty = state.queue.length === 0;
        let added;

        if (state.tempQueueMode) {
            const songs = await fetchSongs();
            added = songs.length;
            if (added === 0) return 0;
            if (replace && !canPlayAny(songs.map(s => s.uuid))) throw new Error(NONE_DOWNLOADED);
            state.queue.replace(replace ? songs : [...state.queue, ...songs]);
            if (replace) state.queueIndex = 0;
            await this._saveTempQueueState();
        } else {
            const result = await addOnServer();
            if (result.error) throw new Error(result.error);
            added = result.added;
            if (!added) return 0;
            this._showQueue(result);
        }

        if (replace) {
            this._shuffleHistory = [];
            clearShuffleHistory();
        }
        if (wasEmpty || replace) await this._autoplayQueue();
        return added;
    }

    /** Add every song under a folder. See _addFrom. */
    addByPath(path, { replace = false } = {}) {
        return this._addFrom(() => this._fetchAllSongsByPath(path), () => queueApi.addByPath(path, null, replace), replace);
    }

    /**
     * Fetch all songs under a path (for temp queue mode).
     */
    async _fetchAllSongsByPath(path) {
        const allSongs = [];
        let cursor = null;

        do {
            const result = await songsApi.byPath(path, { cursor, limit: 500 });
            if (result.error) throw new Error(result.error);
            const songs = result.songs || result.items || [];
            if (songs.length > 0) allSongs.push(...songs);
            cursor = result.nextCursor || null;
        } while (cursor);

        return allSongs;
    }

    /** Add every song that matches the filters. See _addFrom. */
    addByFilter(filters, { replace = false } = {}) {
        return this._addFrom(() => this._fetchAllSongsByFilter(filters), () => queueApi.addByFilter(filters, null, replace), replace);
    }

    /**
     * Fetch all songs matching filters (for temp queue mode).
     */
    async _fetchAllSongsByFilter(filters) {
        const allSongs = [];
        let cursor = null;

        do {
            const result = await songsApi.byFilter({ ...filters, cursor, limit: 500 });
            if (result.error) throw new Error(result.error);
            const songs = result.songs || result.items || [];
            if (songs.length > 0) allSongs.push(...songs);
            cursor = result.nextCursor || null;
        } while (cursor);

        return allSongs;
    }

    /** Add a playlist's songs, shuffled if asked. See _addFrom. */
    addByPlaylist(playlistId, shuffle = false, { replace = false } = {}) {
        return this._addFrom(async () => {
            const songs = await this._fetchAllPlaylistSongs(playlistId);
            return shuffle ? this._shuffleArray([...songs]) : songs;
        }, () => queueApi.addByPlaylist(playlistId, null, shuffle, replace), replace);
    }

    /**
     * Fetch all songs from a playlist (for temp queue mode).
     */
    async _fetchAllPlaylistSongs(playlistId) {
        const allSongs = [];
        let cursor = null;

        do {
            const result = await playlistsApi.getSongs(playlistId, { cursor, limit: 500 });
            if (result.error) throw new Error(result.error);
            // Handle both 'items' (offline-api) and 'songs' (direct api) response formats
            const songs = result.items || result.songs || [];
            if (songs.length > 0) allSongs.push(...songs);
            cursor = result.nextCursor || null;
        } while (cursor);

        return allSongs;
    }

    /**
     * Fisher-Yates shuffle for local shuffling.
     */
    _shuffleArray(array) {
        for (let i = array.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [array[i], array[j]] = [array[j], array[i]];
        }
        return array;
    }

    /**
     * Attempt to autoplay from current queue position.
     * On failure, set up paused state so user can manually play.
     * Skips unavailable offline songs automatically.
     */
    async _autoplayQueue() {
        // Autoplay starts from the top of the freshly-built queue: read the
        // song at index 0, matching the index we set below (reading a stale
        // nonzero index would play one song while the index says another)
        const song = this.store.state.queue[0];
        if (!song) return;

        try {
            this.store.state.queueIndex = 0;

            // Only sync to server if not in temp queue mode
            // (temp queue state is already saved by the caller before _autoplayQueue)
            if (!this.store.state.tempQueueMode) this._persistQueueIndex(0);

            // Use play() which handles offline skipping
            await this.play(song);
            return;
        } catch (e) {
            console.error('Autoplay failed:', e);
            this.store.state.isLoading = false;
        }
    }

    /**
     * Clear the queue.
     */
    async clearQueue() {
        // Clear shuffle history when queue is cleared
        this._shuffleHistory = [];
        clearShuffleHistory();

        // Temp queue mode: clear locally only
        if (this.store.state.tempQueueMode) {
            this.store.state.queue.replace([]);
            this.store.state.queueIndex = 0;
            this.stop();
            await this._saveTempQueueState();
            return;
        }

        await queueApi.clear();
        this.store.state.queue.replace([]);
        this.store.state.queueIndex = 0;
        this.stop();
    }

    /**
     * Refresh queue from server (after server-side sort, etc.)
     */
    async refreshQueue() {
        try {
            // Get our device ID and local sequence BEFORE calling list()
            const myDeviceId = getDeviceId();
            const myLocalSeq = getCurrentQueueSeq();

            const result = await queueApi.list({ limit: 10000 });
            if (!result.error) {
                const currentUuid = this.store.state.currentSong?.uuid;
                const oldQueueIndex = this.store.state.queueIndex;
                const serverIndex = result.queueIndex || 0;

                this.store.state.queue.replace(result.items || []);

                // Device-based conflict resolution
                const serverDeviceId = result.activeDeviceId;
                const serverSeq = result.activeDeviceSeq || 0;
                const isMyDevice = serverDeviceId === myDeviceId;
                const havePendingChanges = isMyDevice && myLocalSeq > serverSeq;

                // Preserve local position if we have a current song and have pending changes
                const shouldPreserveLocal = currentUuid && havePendingChanges;

                if (shouldPreserveLocal || currentUuid) {
                    const queue = this.store.state.queue;
                    const checkIndex = shouldPreserveLocal ? oldQueueIndex : serverIndex;

                    if (queue[checkIndex]?.uuid === currentUuid) {
                        // Position is valid - use it
                        this.store.state.queueIndex = checkIndex;
                    } else {
                        // Find nearest occurrence of current song
                        let nearestIndex = -1;
                        let nearestDistance = Infinity;

                        for (let i = 0; i < queue.length; i++) {
                            if (queue[i].uuid === currentUuid) {
                                const distance = Math.abs(i - checkIndex);
                                if (distance < nearestDistance) {
                                    nearestDistance = distance;
                                    nearestIndex = i;
                                }
                            }
                        }

                        if (nearestIndex >= 0) {
                            this.store.state.queueIndex = nearestIndex;
                        } else {
                            // Song not in queue - use server's index (clamped)
                            this.store.state.queueIndex = queue.length > 0
                                ? Math.max(0, Math.min(serverIndex, queue.length - 1))
                                : 0;
                            // Never replace currentSong while audio is live -
                            // the UI/metadata would show a different song than
                            // the one actually playing
                            if (!this.store.state.isPlaying) {
                                this.store.state.currentSong = queue[this.store.state.queueIndex] || null;
                            }
                        }
                    }

                    // If we have pending changes and position differs, sync to server
                    if (havePendingChanges && this.store.state.queueIndex !== serverIndex) {
                        this._setServerIndex(this.store.state.queueIndex).catch(e =>
                            console.error('Failed to sync queue index after refresh:', e)
                        );
                    }
                } else {
                    this.store.state.queueIndex = serverIndex;
                }
            }
        } catch (e) {
            console.error('Failed to refresh queue:', e);
        }
    }

    /** After a request without an answer: take the server's queue once it can be reached. */
    async refreshWhenReachable() {
        if (this._awaitingServer) return;
        this._awaitingServer = true;
        try {
            for (let wait = 1000; ; wait = Math.min(wait * 2, 30000)) {
                await new Promise(resolve => setTimeout(resolve, wait));
                // Offline mode has its own way back (sync-manager)
                if (this.store.state.tempQueueMode || shouldUseOffline()) return;
                try {
                    await playback.getState();
                } catch (e) {
                    if (e.name === 'TypeError') continue;
                    return;
                }
                return await this.refreshQueue();
            }
        } finally {
            this._awaitingServer = false;
        }
    }

    /**
     * Play a specific index in the queue.
     */
    async playAtIndex(index) {
        const { queue } = this.store.state;

        if (index < 0 || index >= queue.length) return;

        // Claim an advance token (see next()) so an in-flight next()/track-end
        // advance can't interleave with this explicit selection
        const op = ++this._advanceSeq;
        this._advanceActive++;
        try {
            this.store.state.queueIndex = index;

            // Temp queue mode: update locally only
            if (this.store.state.tempQueueMode) {
                await this._saveTempQueueState();
            } else {
                // Sync index to server
                try {
                    await this._setServerIndex(index);
                } catch (e) {
                    console.error('Failed to sync queue index:', e);
                }
            }
            if (op !== this._advanceSeq) return; // superseded during index sync

            await this.play(queue[index], 0, op);
        } finally {
            this._advanceActive--;
        }
    }

    /**
     * Remove rows from the queue. Resolves to how many of them were gone already; throws if it failed.
     * @param {number[]} indices
     */
    async removeFromQueue(indices) {
        const state = this.store.state;
        const { queue, queueIndex } = state;
        const rows = [...new Set(indices)].filter(i => i >= 0 && i < queue.length);
        if (rows.length === 0) return 0;

        // Temp queue mode: remove locally only
        if (state.tempQueueMode) {
            const left = queue.filter((_, i) => !rows.includes(i));
            state.queue.replace(left);
            // If the current row went, the row that takes its place is current
            const index = queueIndex - rows.filter(i => i < queueIndex).length;
            state.queueIndex = Math.max(0, Math.min(index, left.length - 1));
            await this._saveTempQueueState();
            return 0;
        }

        // With their uuids: another device may have changed the queue since it was shown
        const uuids = rows.map(i => queue[i].uuid);
        const items = (await this._storedRows(rows))
            .map((position, i) => ({ position, uuid: uuids[i] }))
            .filter(i => i.position >= 0);
        const removed = await queueApi.remove(items);
        if (removed.error) throw new Error(removed.error);

        const result = await queueApi.list({ limit: 10000 });
        if (result.error) throw new Error(result.error);
        state.queue.replace(result.items || []);
        state.queueIndex = result.queueIndex || 0;
        return (removed.skippedItems || 0) + rows.length - items.length;
    }

    /**
     * Reorder queue - move item from one index to another.
     */
    async reorderQueue(fromIndex, toIndex) {
        const { queue, queueIndex } = this.store.state;

        if (fromIndex < 0 || fromIndex >= queue.length) return;
        if (toIndex < 0 || toIndex >= queue.length) return;
        if (fromIndex === toIndex) return;

        // Temp queue mode: reorder locally only
        if (this.store.state.tempQueueMode) {
            const newQueue = [...queue];
            const [moved] = newQueue.splice(fromIndex, 1);
            newQueue.splice(toIndex, 0, moved);
            this.store.state.queue.replace(newQueue);

            // Adjust queueIndex if the currently playing song moved
            if (fromIndex === queueIndex) {
                this.store.state.queueIndex = toIndex;
            } else if (fromIndex < queueIndex && toIndex >= queueIndex) {
                this.store.state.queueIndex = queueIndex - 1;
            } else if (fromIndex > queueIndex && toIndex <= queueIndex) {
                this.store.state.queueIndex = queueIndex + 1;
            }

            await this._saveTempQueueState();
            return;
        }

        // toIndex is the final row, as in the temp-queue splice above, and as the
        // backend's pop(from)/insert(to) takes it. Do NOT subtract one for downward
        // moves: handleDrop already did (gap > from ? gap - 1 : gap).
        const [fromPos, toPos] = await this._storedRows([fromIndex, toIndex]);
        if (fromPos < 0 || toPos < 0) return this.reloadQueue();

        try {
            await queueApi.reorder(fromPos, toPos);

            // Reload queue from server to get updated positions
            const result = await queueApi.list({ limit: 10000 });
            this.store.state.queue.replace(result.items || []);
            this.store.state.queueIndex = result.queueIndex ?? queueIndex;
        } catch (e) {
            console.error('Failed to reorder queue:', e);
        }
    }

    /**
     * Reorder queue - move multiple items to a target position (batch reorder).
     * Maintains relative order of moved items.
     * @param {number[]} fromIndices - Array of indices to move
     * @param {number} toIndex - Target index to move items to
     */
    async reorderQueueBatch(fromIndices, toIndex) {
        if (!fromIndices || fromIndices.length === 0) return;

        const { queue, queueIndex } = this.store.state;

        // Validate indices
        const validIndices = fromIndices.filter(i => i >= 0 && i < queue.length);
        if (validIndices.length === 0) return;
        if (toIndex < 0 || toIndex >= queue.length) return;

        // Sort ascending to maintain relative order
        const sortedIndices = [...validIndices].sort((a, b) => a - b);

        // Before the rows on screen move
        const [toPos, ...fromPos] = await this._storedRows([toIndex, ...sortedIndices]);

        // Extract items to move (in order)
        const itemsToMove = sortedIndices.map(i => queue[i]);

        // Create new queue without the moved items
        const newQueue = queue.filter((_, i) => !validIndices.includes(i));

        // Calculate adjusted target position
        // Count how many items we're removing before the target
        let adjustedTarget = toIndex;
        for (const idx of sortedIndices) {
            if (idx < toIndex) adjustedTarget--;
        }
        adjustedTarget = Math.max(0, Math.min(adjustedTarget, newQueue.length));

        // Insert items at target position
        newQueue.splice(adjustedTarget, 0, ...itemsToMove);

        // Update state
        this.store.state.queue.replace(newQueue);

        // Adjust queueIndex
        const wasPlaying = validIndices.includes(queueIndex);
        if (wasPlaying) {
            // Find where the currently playing song ended up
            const playingOffset = sortedIndices.indexOf(queueIndex);
            this.store.state.queueIndex = adjustedTarget + playingOffset;
        } else {
            // Current song wasn't moved. Its index in the moved-items-removed
            // list is queueIndex minus the moved items that were before it; if
            // the re-inserted block lands at/before that slot, it shifts right
            // by the whole block. (Exact positional math — the previous
            // movedBeforeNew formula mis-shifted at the insertion boundary.)
            const movedBeforeOld = sortedIndices.filter(i => i < queueIndex).length;
            const remIdx = queueIndex - movedBeforeOld;
            this.store.state.queueIndex = remIdx < adjustedTarget ? remIdx : remIdx + itemsToMove.length;
        }


        // Temp queue mode: save locally
        if (this.store.state.tempQueueMode) {
            await this._saveTempQueueState();
            return;
        }

        // Server mode: use batch reorder API
        try {
            await queueApi.reorderBatch(fromPos, toPos);
        } catch (e) {
            console.error('Failed to batch reorder queue:', e);
            // Reload from server on error to resync state
            await this.reloadQueue();
        }
    }

    /**
     * Sort the queue by a field.
     * Handles both temp queue mode (local sort) and normal mode (server sort).
     */
    async sortQueue(sortBy = 'artist', order = 'asc') {
        const queue = this.store.state.queue;
        if (!queue || queue.length === 0) return;

        // Create sorted copy
        const sorted = [...queue];
        const direction = order === 'desc' ? -1 : 1;

        if (sortBy === 'random') {
            // Fisher-Yates shuffle
            for (let i = sorted.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
            }
        } else {
            sorted.sort((a, b) => {
                let aVal, bVal;
                switch (sortBy) {
                    case 'artist':
                        aVal = (a.artist || '').toLowerCase();
                        bVal = (b.artist || '').toLowerCase();
                        break;
                    case 'album':
                        aVal = (a.album || '').toLowerCase();
                        bVal = (b.album || '').toLowerCase();
                        break;
                    case 'track':
                        aVal = (a.disc_number || 1) * 1000 + (a.track_number || 0);
                        bVal = (b.disc_number || 1) * 1000 + (b.track_number || 0);
                        break;
                    case 'title':
                        aVal = (a.title || '').toLowerCase();
                        bVal = (b.title || '').toLowerCase();
                        break;
                    case 'year':
                        aVal = a.year || 0;
                        bVal = b.year || 0;
                        break;
                    case 'duration':
                        aVal = a.duration_seconds || 0;
                        bVal = b.duration_seconds || 0;
                        break;
                    default:
                        aVal = (a.title || '').toLowerCase();
                        bVal = (b.title || '').toLowerCase();
                }
                if (aVal < bVal) return -direction;
                if (aVal > bVal) return direction;
                return 0;
            });
        }

        // Re-anchor on the currently-playing song instead of jumping to 0 —
        // otherwise the audio keeps playing one song while the queue highlights
        // a different one and next() advances from the wrong spot. (Server mode
        // reloads from the server below, whose queue_sort preserves the index;
        // this matters most for temp-queue mode, which returns early.)
        const sortCurrentUuid = this.store.state.currentSong?.uuid;
        const sortNewIndex = sortCurrentUuid ? sorted.findIndex(s => s.uuid === sortCurrentUuid) : -1;
        this.store.state.queue.replace(sorted);
        this.store.state.queueIndex = sortNewIndex >= 0 ? sortNewIndex : 0;

        // Temp queue mode: save locally
        if (this.store.state.tempQueueMode) {
            await this._saveTempQueueState();
            return;
        }

        // Server mode: sort via API and reload
        try {
            await queueApi.sort(sortBy, order);
            // Reload to sync with server state
            await this.reloadQueue();
        } catch (e) {
            console.error('Failed to sort queue on server:', e);
        }
    }

    /**
     * Save current queue as playlist.
     */
    async saveQueueAsPlaylist(name, description = '', isPublic = false) {
        try {
            const result = await queueApi.saveAsPlaylist(name, description, isPublic);
            if (result.error) {
                throw new Error(result.error);
            }
            return result;
        } catch (e) {
            console.error('Failed to save queue as playlist:', e);
            throw e;
        }
    }

    /**
     * Populate the SCA queue, using AI when enabled and available.
     * @private
     */
    async _populateScaQueue(count = 10) {
        const { aiRadioEnabled, aiRadioAvailable, currentSong } = this.store.state;

        // Use AI only when this deployment wires the radio adapter (profile.radio)
        // and AI radio is both enabled by the user and available on the server.
        if (profile.radio && aiRadioEnabled && aiRadioAvailable) {
            const seedUuid = currentSong?.uuid || null;
            return await sca.populateQueueAi(count, seedUuid);
        }

        // Fall back to standard random selection
        return await sca.populateQueue(count);
    }

    /**
     * Check and update AI radio availability.
     * @private
     */
    async _checkAiRadioStatus() {
        // No radio adapter wired on this deployment - AI radio stays unavailable.
        if (!profile.radio) {
            this.store.state.aiRadioAvailable = false;
            return;
        }
        try {
            const status = await sca.status();
            this.store.state.aiRadioAvailable = status.aiAvailable || false;
            this.store.state.aiRadioEnabled = status.aiRadioPreferred !== false;
        } catch (e) {
            // Silently fail - AI status is not critical
            this.store.state.aiRadioAvailable = false;
        }
    }

    /**
     * Toggle AI radio mode.
     */
    async toggleAiRadio() {
        const newValue = !this.store.state.aiRadioEnabled;
        this.store.state.aiRadioEnabled = newValue;

        // Save preference to server (only when a radio adapter is wired)
        try {
            if (profile.radio) {
                await sca.setAiPreference(newValue);
            }
        } catch (e) {
            console.error('Failed to save AI radio preference:', e);
        }
    }

    /**
     * Start SCA mode from current queue.
     */
    async startScaFromQueue() {
        // Block in work-offline mode (requires network)
        if (offlineStore.state.workOfflineMode) {
            this.store.state.error = 'Radio requires network connection';
            return;
        }

        // Radio is a synced, server-backed mode — it can't coexist with the
        // local-only temp queue. Tear temp mode down cleanly first so the
        // tempQueueMode flag doesn't end up contradicting a server-synced queue.
        if (this.store.state.tempQueueMode) {
            await this.exitTempQueueMode();
        }

        try {
            this.store.state.isLoading = true;

            // Check AI availability
            await this._checkAiRadioStatus();

            const result = await sca.startFromQueue();

            if (result.error) {
                throw new Error(result.error);
            }

            // Show warning if AI can't use the seed songs
            if (result.aiWarning) {
                const toast = appToast();
                if (toast) {
                    toast.show({ severity: 'warning', summary: 'AI Radio', detail: result.aiWarning, life: 8000 });
                }
            }

            this.store.state.scaEnabled = true;
            this.store.state.queue.replace(result.queue || []);
            this.store.state.queueIndex = 0;

            if (result.queue && result.queue.length > 0) {
                await this._setServerIndex(0);
                await this.play(result.queue[0]);
            }
        } catch (e) {
            console.error('Failed to start SCA from queue:', e);
            this.store.state.error = 'Failed to start radio';
        } finally {
            this.store.state.isLoading = false;
        }
    }

    /**
     * Start SCA mode from playlist.
     */
    async startScaFromPlaylist(playlistId) {
        // Block in work-offline mode (requires network)
        if (offlineStore.state.workOfflineMode) {
            this.store.state.error = 'Radio requires network connection';
            return;
        }

        // Radio can't coexist with the local-only temp queue (see startScaFromQueue).
        if (this.store.state.tempQueueMode) {
            await this.exitTempQueueMode();
        }

        try {
            this.store.state.isLoading = true;

            // Check AI availability
            await this._checkAiRadioStatus();

            const result = await sca.startFromPlaylist(playlistId);

            if (result.error) {
                throw new Error(result.error);
            }

            // Show warning if AI can't use the seed songs
            if (result.aiWarning) {
                const toast = appToast();
                if (toast) {
                    toast.show({ severity: 'warning', summary: 'AI Radio', detail: result.aiWarning, life: 8000 });
                }
            }

            this.store.state.scaEnabled = true;
            this.store.state.queue.replace(result.queue || []);
            this.store.state.queueIndex = 0;

            if (result.queue && result.queue.length > 0) {
                await this._setServerIndex(0);
                await this.play(result.queue[0]);
            }
        } catch (e) {
            console.error('Failed to start SCA from playlist:', e);
            this.store.state.error = 'Failed to start radio';
        } finally {
            this.store.state.isLoading = false;
        }
    }

    /**
     * Stop SCA mode.
     */
    async stopSca() {
        try {
            await sca.stop();
            this.store.state.scaEnabled = false;
        } catch (e) {
            console.error('Failed to stop SCA:', e);
        }
    }

    /**
     * Start radio with optional seed song and filter query.
     */
    async startRadio(seedUuid = null, filterQuery = null) {
        // Block in work-offline mode (requires network)
        if (offlineStore.state.workOfflineMode) {
            throw new Error('Radio needs a network connection');
        }

        // Radio is server-synced and can't coexist with the local-only temp
        // queue (same guard as startScaFromQueue/startScaFromPlaylist -
        // without it tempQueueMode and scaEnabled are both true, and the
        // server-backed radio queue gets persisted into the temp-queue store
        // then discarded on exit while the server still thinks radio is live)
        if (this.store.state.tempQueueMode) {
            await this.exitTempQueueMode();
        }

        try {
            this.store.state.isLoading = true;
            const result = await radio.start(seedUuid, filterQuery);

            if (result.error) {
                throw new Error(result.error);
            }

            // Store session ID for subsequent radio operations
            this._radioSessionId = result.session_id;
            this.store.state.scaEnabled = true;

            // Build full queue: seed song first, then radio queue
            // Backend now syncs this to user_queue table, so we match that here
            const fullQueue = result.seed ? [result.seed, ...result.queue] : result.queue;

            if (fullQueue && fullQueue.length > 0) {
                this.store.state.queue.replace(fullQueue);
                this.store.state.queueIndex = 0;
                // No need to call setIndex - backend already set it
                await this.play(fullQueue[0]);
            }
        } catch (e) {
            console.error('Failed to start radio:', e);
            this.store.state.error = 'Failed to start radio';
            throw e;
        } finally {
            this.store.state.isLoading = false;
        }
    }

    /**
     * Toggle shuffle mode.
     * Shuffle and repeat are mutually exclusive.
     */
    async toggleShuffle() {
        this.store.state.shuffle = !this.store.state.shuffle;

        let playMode;
        if (this.store.state.shuffle) {
            // Enabling shuffle - disable repeat mode
            this.store.state.repeatMode = 'none';
            playMode = 'shuffle';
        } else {
            // Disabling shuffle - go to sequential, clear history
            this._shuffleHistory = [];
            clearShuffleHistory();
            playMode = 'sequential';
        }

        try {
            await this._persistPlayMode(playMode);
        } catch (e) {
            console.error('Failed to sync shuffle to server:', e);
        }
    }

    /**
     * Cycle repeat mode: none -> all -> one -> none
     * Shuffle and repeat are mutually exclusive.
     */
    async cycleRepeatMode() {
        const modes = ['none', 'all', 'one'];
        const currentIndex = modes.indexOf(this.store.state.repeatMode);
        const newMode = modes[(currentIndex + 1) % modes.length];
        await this.setRepeatMode(newMode);
    }

    /**
     * Set shuffle mode directly.
     */
    async setShuffle(enabled) {
        if (this.store.state.shuffle === enabled) return;

        this.store.state.shuffle = enabled;

        // Clear shuffle history when disabling shuffle
        if (!enabled) {
            this._shuffleHistory = [];
            clearShuffleHistory();
        }

        let playMode;
        if (enabled) {
            // Enabling shuffle - disable repeat mode
            this.store.state.repeatMode = 'none';
            playMode = 'shuffle';
        } else {
            // Disabling shuffle - go to sequential (unless repeat is active)
            if (this.store.state.repeatMode === 'all') {
                playMode = 'repeat_all';
            } else if (this.store.state.repeatMode === 'one') {
                playMode = 'repeat_one';
            } else {
                playMode = 'sequential';
            }
        }

        try {
            await this._persistPlayMode(playMode);
        } catch (e) {
            console.error('Failed to sync shuffle to server:', e);
        }
    }

    /**
     * Set repeat mode directly.
     */
    async setRepeatMode(mode) {
        if (this.store.state.repeatMode === mode) return;

        this.store.state.repeatMode = mode;

        // Map to server play_mode
        let playMode = 'sequential';
        if (mode === 'all') {
            // Enabling repeat - disable shuffle
            this.store.state.shuffle = false;
            playMode = 'repeat_all';
        } else if (mode === 'one') {
            // Enabling repeat - disable shuffle
            this.store.state.shuffle = false;
            playMode = 'repeat_one';
        } else if (this.store.state.shuffle) {
            // If mode is 'none' but shuffle is on, use shuffle
            playMode = 'shuffle';
        }

        try {
            await this._persistPlayMode(playMode);
        } catch (e) {
            console.error('Failed to sync repeat mode to server:', e);
        }
    }

    // =========================================================================
    // Temp Queue Mode
    // =========================================================================

    /**
     * Enter temp queue mode.
     * Saves current queue to IndexedDB and starts with an empty local-only queue.
     */
    async enterTempQueueMode() {
        if (this.store.state.tempQueueMode) return;

        try {
            // Deep copy all state to avoid Proxy objects in IndexedDB
            const savedQueue = JSON.parse(JSON.stringify({
                items: this.store.state.queue,
                queueIndex: this.store.state.queueIndex,
                scaEnabled: this.store.state.scaEnabled,
                playMode: this._getCurrentPlayMode()
            }));

            const tempQueue = JSON.parse(JSON.stringify({
                items: [],
                queueIndex: 0,
                shuffle: this.store.state.shuffle,
                repeatMode: this.store.state.repeatMode
            }));

            // Persist FIRST. If the IndexedDB write fails (quota, private
            // mode), the live queue hasn't been touched - the old order
            // (wipe, then save, catch only resets the flag) stranded the user
            // with an empty queue and stopped playback on failure.
            await offlineDb.saveTempQueueState(tempQueue, savedQueue);

            // Clear queue and enter temp mode
            this.store.state.tempQueueMode = true;
            this.store.state.queue.replace([]);
            this.store.state.queueIndex = 0;
            this.store.state.scaEnabled = false;
            this.stop();

            console.log('[TempQueue] Entered temp queue mode');
        } catch (e) {
            console.error('Failed to enter temp queue mode:', e);
            // Nothing was mutated - the snapshot write failed before any
            // state change, so we're still cleanly in normal mode
            this.store.state.tempQueueMode = false;
            this.store.state.error = 'Failed to enter temp queue mode';
        }
    }

    /**
     * Exit temp queue mode.
     * Restores the original synced queue from IndexedDB.
     */
    async exitTempQueueMode() {
        if (!this.store.state.tempQueueMode) return;

        // Set guard flag to prevent race conditions with queue refresh
        this._isExitingTempQueue = true;

        try {
            // Stop any current playback first
            this.audio.pause();
            this.audio.src = '';

            // Get saved queue from IndexedDB
            const { savedQueue } = await offlineDb.getTempQueueState();

            if (savedQueue) {
                // Restore original queue. Clamp the saved index into range — the
                // saved queue could have been edited elsewhere, and an out-of-range
                // index would make queue[queueIndex] undefined, leaving currentSong
                // unset (stale temp song) while the queue shows the restored one.
                const restoredItems = savedQueue.items || [];
                this.store.state.queue.replace(restoredItems);
                this.store.state.queueIndex = restoredItems.length > 0
                    ? Math.max(0, Math.min(savedQueue.queueIndex || 0, restoredItems.length - 1))
                    : 0;
                this.store.state.scaEnabled = savedQueue.scaEnabled || false;

                // Restore play mode
                const playMode = savedQueue.playMode || 'sequential';
                if (playMode === 'shuffle') {
                    this.store.state.shuffle = true;
                    this.store.state.repeatMode = 'none';
                } else if (playMode === 'repeat_all') {
                    this.store.state.shuffle = false;
                    this.store.state.repeatMode = 'all';
                } else if (playMode === 'repeat_one') {
                    this.store.state.shuffle = false;
                    this.store.state.repeatMode = 'one';
                } else {
                    this.store.state.shuffle = false;
                    this.store.state.repeatMode = 'none';
                }

                // Restore current song from queue position and set audio URL
                if (this.store.state.queue.length > 0) {
                    const song = this.store.state.queue[this.store.state.queueIndex];
                    if (song) {
                        this.store.state.currentSong = withEngine({ ...song });
                        this.store.state.duration = song.duration_seconds || 0;
                        this._applyReplayGain();
                        this._updateMediaSessionMetadata(song);

                        // Set up audio source so it's ready to play
                        let audioUrl = await getAudioUrl(song.uuid);
                        if (!audioUrl && offlineStore.state.isOnline && !offlineStore.state.workOfflineMode) {
                            audioUrl = getStreamUrl(song.uuid, song.type);
                            this.store.state.currentSong = withEngine(this.store.state.currentSong);
                        }
                        if (audioUrl) {
                            this.audio.src = audioUrl;
                        }
                    }
                } else {
                    this.store.state.currentSong = null;
                    this.store.state.duration = 0;
                }
            } else {
                // Snapshot missing (cleared or never written). Do NOT leave
                // the temp-only items in place while flipping to synced mode -
                // their positions would drive server mutations against a
                // completely different queue. Clear and reload from server.
                console.warn('[TempQueue] No saved queue snapshot - reloading from server');
                this.store.state.queue.replace([]);
                this.store.state.queueIndex = 0;
                this.store.state.currentSong = null;
                this.store.state.duration = 0;
            }

            // Reset playback state
            this.store.state.tempQueueMode = false;
            this.store.state.isPlaying = false;
            this.store.state.isPaused = false;
            this.store.state.isLoading = false;
            this.store.state.currentTime = 0;

            // Sync restored position to server BEFORE clearing guard flag
            // This prevents race with _refreshQueueOnFocus overwriting the restored position
            if (savedQueue && savedQueue.queueIndex !== undefined) {
                try {
                    // Use the clamped index actually in effect, not the raw saved one.
                    await this._setServerIndex(this.store.state.queueIndex);
                } catch (e) {
                    console.warn('[TempQueue] Failed to sync restored position to server:', e);
                }
            }

            // Clear temp queue from IndexedDB
            await offlineDb.clearTempQueueState();

            // Missing snapshot: adopt the server queue now that temp mode is off
            if (!savedQueue) {
                await this.reloadQueue().catch(e =>
                    console.error('[TempQueue] Failed to reload server queue:', e));
            }

            // Dispatch event so UI can scroll to current song
            window.dispatchEvent(new CustomEvent('temp-queue-exited'));

            console.log('[TempQueue] Exited temp queue mode, restored queue');
        } catch (e) {
            console.error('Failed to exit temp queue mode:', e);
            // STAY in temp mode on failure: flipping to synced mode while the
            // queue still holds temp-only items would let their positions
            // corrupt server mutations. The user can retry the toggle.
            this.store.state.error = 'Failed to exit temp queue mode';
        } finally {
            // Clear guard flag and record exit time for cooldown
            this._isExitingTempQueue = false;
            this._tempQueueExitTime = Date.now();
        }
    }

    /**
     * Toggle temp queue mode.
     */
    async toggleTempQueueMode() {
        if (this.store.state.tempQueueMode) {
            await this.exitTempQueueMode();
        } else {
            await this.enterTempQueueMode();
        }
    }

    /**
     * Helper to get current play mode string for server.
     */
    _getCurrentPlayMode() {
        if (this.store.state.shuffle) return 'shuffle';
        if (this.store.state.repeatMode === 'all') return 'repeat_all';
        if (this.store.state.repeatMode === 'one') return 'repeat_one';
        return 'sequential';
    }

    /**
     * Save current temp queue state to IndexedDB for persistence.
     */
    /**
     * Persist the current playback mode (shuffle/repeat). In temp-queue mode the
     * mode is local-only and must be written to the temp-queue snapshot, NOT to
     * the real queue's server play_mode — otherwise toggling shuffle/repeat while
     * in temp mode silently rewrites the suspended real queue's mode (and leaks
     * to other devices), then diverges when temp mode is exited and the saved
     * mode is restored.
     */
    async _persistPlayMode(playMode) {
        if (this.store.state.tempQueueMode) {
            await this._saveTempQueueState();
        } else {
            await playback.setState({ playMode });
        }
    }

    async _saveTempQueueState() {
        if (!this.store.state.tempQueueMode) return;

        try {
            // Deep copy entire object to avoid Proxy objects in IndexedDB
            const tempQueue = JSON.parse(JSON.stringify({
                items: this.store.state.queue,
                queueIndex: this.store.state.queueIndex,
                shuffle: this.store.state.shuffle,
                repeatMode: this.store.state.repeatMode
            }));
            await offlineDb.saveTempQueueState(tempQueue);
        } catch (e) {
            console.error('Failed to save temp queue state:', e);
        }
    }

    /**
     * The queue index an automatic advance will play next, or -1 (end of the
     * queue, or nothing playable). Mirrors next(); a shuffle choice is made
     * here once and kept for next() to use, so the preload is the song played.
     */
    _peekAutoNextIndex() {
        const { queue, queueIndex, repeatMode, shuffle } = this.store.state;
        if (repeatMode === 'one') return queue[queueIndex] ? queueIndex : -1;
        const offline = offlineStore.state.workOfflineMode || !offlineStore.state.isOnline;
        const isPlayable = (s) => !offline || offlineStore.state.offlineSongUuids.has(s.uuid);

        if (shuffle && queue.length > 1) {
            const pick = this._shufflePick;
            if (pick && pick.index !== queueIndex && queue[pick.index]?.uuid === pick.uuid
                    && isPlayable(queue[pick.index])) {
                return pick.index;
            }
            const available = [];
            for (let i = 0; i < queue.length; i++) {
                if (i !== queueIndex && isPlayable(queue[i])) available.push(i);
            }
            if (available.length === 0) return -1;
            const index = available[Math.floor(Math.random() * available.length)];
            this._shufflePick = { index, uuid: queue[index].uuid };
            return index;
        }

        let i = queueIndex + 1;
        for (let steps = 0; steps < queue.length; steps++, i++) {
            if (i >= queue.length) {
                if (repeatMode !== 'all') return -1;
                i = 0;
            }
            if (queue[i] && isPlayable(queue[i])) return i;
        }
        return -1;
    }

    /**
     * Whether `song` is set on the other element, ready for play() to use.
     */
    _isPreloaded(song) {
        const el = this.preloadAudio;
        // getAttribute: src='' reads back as the page's own URL
        if (!song || this.preloadedSong?.uuid !== song.uuid || !el.getAttribute('src') || el.error) return false;
        // An offline copy always plays; a stream needs the network
        return el.src.startsWith('blob:')
            || (offlineStore.state.isOnline && !offlineStore.state.workOfflineMode);
    }

    _isFinishing(el) {
        if (el.paused || el.ended || !isFinite(el.duration)) return false;
        return (el.duration - el.currentTime) / (el.playbackRate || 1) <= HANDOFF_FINISH_S;
    }

    /**
     * On timeupdate: preload the next song near the end, and start it just
     * before the end so it plays while the old element still does (see play()).
     * Without a preload the element's 'ended' advances instead.
     */
    _checkHandoff() {
        if (this.store.state.crossfadeEnabled) return;
        const el = this.audio;
        if (el.paused || el.ended || !isFinite(el.duration)) return;
        const remaining = (el.duration - el.currentTime) / (el.playbackRate || 1);
        if (remaining > PRELOAD_LEAD_S) return;

        const index = this._peekAutoNextIndex();
        const song = index === -1 ? null : this.store.state.queue[index];
        if (!song) return;
        if (!this._isPreloaded(song)) {
            this._preloadNext();
            return;
        }
        if (remaining > 1 || this._handoffTimer) return;

        this._handoffTimer = setTimeout(() => {
            this._handoffTimer = null;
            if (this.audio !== el || el.paused || el.ended) return;
            const left = (el.duration - el.currentTime) / (el.playbackRate || 1);
            if (left > HANDOFF_LEAD_S + 0.05) {
                this._checkHandoff();  // Seeked, or the timer ran early
                return;
            }
            this._handleTrackEnd(el);
        }, Math.max(0, remaining - HANDOFF_LEAD_S) * 1000);
    }

    /**
     * Load the song an automatic advance will play onto the other element.
     */
    async _preloadNext() {
        const index = this._peekAutoNextIndex();
        const nextSong = index === -1 ? null : this.store.state.queue[index];
        if (!nextSong) return;
        if (this.preloadedSong?.uuid === nextSong.uuid || this._preloadingUuid === nextSong.uuid) return;

        const el = this.preloadAudio;
        const token = ++this._preloadSeq;
        this._preloadingUuid = nextSong.uuid;
        try {
            // Still finishing the previous song after a handoff; load over it
            // once it ends
            if (!el.paused && !el.ended) {
                await new Promise(resolve => {
                    const done = () => {
                        clearTimeout(timer);
                        el.removeEventListener('ended', done);
                        el.removeEventListener('pause', done);
                        resolve();
                    };
                    const timer = setTimeout(done, (HANDOFF_FINISH_S + 1) * 1000);
                    el.addEventListener('ended', done);
                    el.addEventListener('pause', done);
                });
            }

            // Try offline audio first
            let audioUrl = await getAudioUrl(nextSong.uuid);
            if (!audioUrl && offlineStore.state.isOnline && !offlineStore.state.workOfflineMode) {
                audioUrl = getStreamUrl(nextSong.uuid, nextSong.type);
            }
            if (!audioUrl || token !== this._preloadSeq || this.preloadAudio !== el) return;

            // A finished handoff leaves its gain up; crossfade fades in from 0
            if (this._dualPipelineActive) {
                this._safeResetGain(this._fadeGains[this._audioElements.indexOf(el)], 0);
            }
            el.src = audioUrl;
            el.load();
            this.preloadedSong = nextSong;
        } finally {
            if (token === this._preloadSeq) this._preloadingUuid = null;
        }
    }

    /**
     * Reload queue from server.
     * In temp queue mode, this is a no-op to avoid overwriting local queue.
     */
    async reloadQueue() {
        // Don't reload from server in temp queue mode
        if (this.store.state.tempQueueMode) {
            return;
        }

        try {
            const result = await queueApi.list({ limit: 10000 });
            if (result.error) return;
            const allItems = result.items || [];
            const serverIndex = allItems.length > 0
                ? Math.max(0, Math.min(result.queueIndex || 0, allItems.length - 1))
                : 0;

            let items = allItems;
            let newIndex = serverIndex;

            // Filter queue to only cached songs when in work offline mode.
            // The server index refers to the UNFILTERED queue - remap it to
            // the filtered array (position of the last cached song at/before
            // the server index) instead of using it raw, which highlighted
            // and played a different song than was current.
            if (offlineStore.state.workOfflineMode || !offlineStore.state.isOnline) {
                const offlineUuids = offlineStore.state.offlineSongUuids;
                items = [];
                newIndex = 0;
                for (let i = 0; i < allItems.length; i++) {
                    if (offlineUuids.has(allItems[i].uuid)) {
                        if (i <= serverIndex) {
                            newIndex = items.length;
                        }
                        items.push(allItems[i]);
                    }
                }
            }

            this.store.state.queue.replace(items);
            this.store.state.queueIndex = items.length > 0
                ? Math.min(newIndex, items.length - 1)
                : 0;
            this.store.state.scaEnabled = result.scaEnabled || false;
        } catch (e) {
            console.error('Failed to reload queue:', e);
        }
    }
}

// Create and export the audio controller instance
export const audioController = new AudioController(playerStore);

// Convenience methods bound to store
const MOST_AT_ONCE = 5000;  // the servers' limit for one add
const plural = (n) => `${n.toLocaleString()} ${n === 1 ? 'song' : 'songs'}`;

/** Runs a queue action and tells the user how it went. Resolves to its result, or null if it failed. */
async function told(action, failure, success) {
    try {
        const result = await action();
        const text = success?.(result);
        if (text) notify(text, 'success');
        return result;
    } catch (e) {
        console.error(failure, e);
        if (e.message === NONE_DOWNLOADED) notify(NONE_DOWNLOADED, 'warn');
        else if (e.name === 'TypeError') {  // fetch's: the server may have done it or not
            notify('No answer from the server', 'error');
            audioController.refreshWhenReachable();
        } else notify(failure, 'error');
        return null;
    }
}

const addedText = (n) => n === 0 ? 'There were no songs to add'
    : n === MOST_AT_ONCE ? `Added ${plural(n)}, the most at one time` : `Added ${plural(n)} to the queue`;
const replacedText = (n) => n === 0 ? 'There were no songs to play'
    : n === MOST_AT_ONCE ? `Playing the first ${plural(n)}, the most at one time` : null;
const addFrom = (action, { replace = false } = {}) => told(action,
    replace ? 'Could not load the songs. Your queue has not changed.' : 'Could not add to the queue',
    replace ? replacedText : addedText);
const titleOf = (songs) => {
    const list = [].concat(songs);
    return list.length === 1 && list[0].title ? `“${list[0].title}”` : plural(list.length);
};

export const player = {
    get state() {
        return playerStore.state;
    },

    subscribe(callback) {
        return playerStore.subscribe(callback);
    },

    play: (song) => audioController.play(song),
    pause: () => audioController.pause(),
    resume: () => audioController.resume(),
    togglePlayPause: () => audioController.togglePlayPause(),
    stop: () => audioController.stop(),
    seek: (pos) => audioController.seek(pos),
    next: () => audioController.next(),
    previous: () => audioController.previous(),
    skip: () => audioController.skip(),
    setVolume: (v) => audioController.setVolume(v),
    toggleMute: () => audioController.toggleMute(),
    addToQueue: (songs, playNow) => told(() => audioController.addToQueue(songs, playNow),
        playNow ? 'Could not play that' : 'Could not add to the queue',
        () => playNow ? null : `Added ${titleOf(songs)} to the queue`),
    playNext: (songs) => told(() => audioController.addToQueue(songs, false, { next: true }),
        'Could not add to the queue', () => `${titleOf(songs)} will play next`),
    addByPath: (path, options) => addFrom(() => audioController.addByPath(path, options), options),
    addByFilter: (filters, options) => addFrom(() => audioController.addByFilter(filters, options), options),
    addByPlaylist: (id, shuffle, options) => addFrom(() => audioController.addByPlaylist(id, shuffle, options), options),
    clearQueue: () => told(() => audioController.clearQueue(), 'Could not clear the queue'),
    playAtIndex: (i) => audioController.playAtIndex(i),
    removeFromQueue: (i) => player.removeFromQueueBatch([i]),
    removeFromQueueBatch: (indices) => told(async () => {
        if (await audioController.removeFromQueue(indices) > 0) notify('That was no longer in the queue');
        return true;
    }, 'Could not remove that from the queue'),
    reorderQueue: (from, to) => audioController.reorderQueue(from, to),
    reorderQueueBatch: (indices, to) => audioController.reorderQueueBatch(indices, to),
    toggleShuffle: () => audioController.toggleShuffle(),
    cycleRepeatMode: () => audioController.cycleRepeatMode(),
    setShuffle: (enabled) => audioController.setShuffle(enabled),
    setRepeatMode: (mode) => audioController.setRepeatMode(mode),
    reloadQueue: () => audioController.reloadQueue(),

    // SCA methods
    startScaFromQueue: () => audioController.startScaFromQueue(),
    startScaFromPlaylist: (id) => audioController.startScaFromPlaylist(id),
    startRadio: (seed, filter) => told(() => audioController.startRadio(seed, filter), 'Could not start the radio'),
    stopSca: () => audioController.stopSca(),
    stopRadio: () => audioController.stopSca(),  // Alias for stopSca

    // Queue management
    saveQueueAsPlaylist: (name, desc, pub) => audioController.saveQueueAsPlaylist(name, desc, pub),
    sortQueue: (sortBy, order) => audioController.sortQueue(sortBy, order),

    // Temp queue mode
    toggleTempQueueMode: () => audioController.toggleTempQueueMode(),
    enterTempQueueMode: () => audioController.enterTempQueueMode(),
    exitTempQueueMode: () => audioController.exitTempQueueMode(),

    // Replay gain
    setReplayGainMode: (mode) => audioController.setReplayGainMode(mode),
    setReplayGainPreamp: (preamp) => audioController.setReplayGainPreamp(preamp),
    setReplayGainFallback: (fallback) => audioController.setReplayGainFallback(fallback),

    // EQ
    initEQ: (ctx, src, out) => audioController.initEQ(ctx, src, out),
    setEQBand: (index, gain) => audioController.setEQBand(index, gain),
    setEQEnabled: (enabled) => audioController.setEQEnabled(enabled),
    setGraphicPreamp: (preamp) => audioController.setGraphicPreamp(preamp),
    resetEQ: () => audioController.resetEQ(),
    restoreGraphicEQ: (preamp) => audioController.restoreGraphicEQ(preamp),
    setParametricEQ: (bands, autoPreamp) => audioController.setParametricEQ(bands, autoPreamp),
    getEQFilters: () => audioController.getEQFilters(),
    getAudioContext: () => audioController.getAudioContext(),
    connectExternalAudio: (el) => audioController.connectExternalAudio(el),
    insertAnalyser: (analyser) => audioController.insertAnalyser(analyser),
    removeAnalyser: () => audioController.removeAnalyser(),
    openTap: () => audioController.openTap(),
    switchLatencyMode: (hint) => audioController.switchLatencyMode(hint),
    setLowLatencyAlways: (enabled) => audioController.setLowLatencyAlways(enabled),

    // Audio FX - Crossfeed
    setCrossfeedEnabled: (enabled) => audioController.setCrossfeedEnabled(enabled),
    setCrossfeedLevel: (level) => audioController.setCrossfeedLevel(level),
    setCrossfeedDelay: (ms) => audioController.setCrossfeedDelay(ms),
    setCrossfeedShadow: (hz) => audioController.setCrossfeedShadow(hz),
    setCrossfeedPreset: (preset) => audioController.setCrossfeedPreset(preset),

    // Audio FX - Tempo
    setTempoEnabled: (enabled) => audioController.setTempoEnabled(enabled),
    setTempoRate: (rate) => audioController.setTempoRate(rate),
    setTempoPitchLock: (enabled) => audioController.setTempoPitchLock(enabled),

    // Audio FX - Gapless/Crossfade
    setCrossfadeEnabled: (enabled) => audioController.setCrossfadeEnabled(enabled),
    setCrossfadeDuration: (duration) => audioController.setCrossfadeDuration(duration),

    // Audio FX - Loudness Compensation
    setLoudnessEnabled: (enabled) => audioController.setLoudnessEnabled(enabled),
    setLoudnessReferenceSPL: (spl) => audioController.setLoudnessReferenceSPL(spl),
    setLoudnessStrength: (strength) => audioController.setLoudnessStrength(strength),
    setLoudnessMixPhon: (phon) => audioController.setLoudnessMixPhon(phon),
    setLoudnessUseMixReference: (enabled) => audioController.setLoudnessUseMixReference(enabled),

    // Audio FX - Comfort Noise
    setNoiseEnabled: (enabled) => audioController.setNoiseEnabled(enabled),
    setNoiseMode: (mode) => audioController.setNoiseMode(mode),
    setNoiseTilt: (tilt) => audioController.setNoiseTilt(tilt),
    setNoisePower: (power) => audioController.setNoisePower(power),
    setNoiseThreshold: (threshold) => audioController.setNoiseThreshold(threshold),
    setNoiseAttack: (attack) => audioController.setNoiseAttack(attack),

    // Audio FX - Sleep Timer
    setSleepTimerMode: (mode) => audioController.setSleepTimerMode(mode),
    setSleepTimerMinutes: (minutes) => audioController.setSleepTimerMinutes(minutes),
    setSleepTimerTargetTime: (time) => audioController.setSleepTimerTargetTime(time),
    setSleepTimerMinimumMinutes: (minutes) => audioController.setSleepTimerMinimumMinutes(minutes),
    startSleepTimer: () => audioController.startSleepTimer(),
    cancelSleepTimer: () => audioController.cancelSleepTimer(),
    getSleepTimerRemaining: () => audioController.getSleepTimerRemaining(),

    // Audio source change notification (for visualizers)
    onAudioSourceChange: (callback) => audioController.onAudioSourceChange(callback),
    getAudioSourceVersion: () => audioController.getAudioSourceVersion(),
    getVisualizerInputNode: () => audioController.getVisualizerInputNode()
};

export default player;
