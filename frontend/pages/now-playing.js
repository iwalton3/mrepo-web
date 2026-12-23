/**
 * Now Playing Page
 *
 * Full player view with:
 * - Large album/song info display
 * - Progress bar (seekable when supported)
 * - Full playback controls
 * - Queue display
 * - Volume control
 */

import { defineComponent, html, when, each, memoEach, contain, createEffect, Component } from 'vdx/framework.js';
import { debounce, rafThrottle } from 'vdx/utils.js';
import { createWindowing } from 'vdx/windowing.js';
import { createRowGestures, gapToRemoveInsertIndex } from 'vdx/gestures.js';
import { player, playerStore } from '../stores/player-store.js';
import { followSelection } from '../stores/follow-selection.js';
import { playlists as playlistsApi } from '../offline/offline-api.js';
import * as offlineApi from '../offline/offline-api.js';
import offlineStore, { shouldUseOffline } from '../offline/offline-store.js';
import eqPresetsStore from '../stores/eq-presets-store.js';
import { setBiquadQ } from '../stores/biquad-q.js';
import { showSongContextMenu, navigateToArtist, navigateToAlbum, navigateToCategory, navigateToGenre, navigateToFolder } from '../components/song-context-menu.js';
import '../components/scroll-to-top.js';
import '../components/player-readout.js';
import 'vdxui/form/slider.js';
import 'vdxui/button/button.js';
import 'vdxui/overlay/dialog.js';
import { appToast } from '../stores/notify.js';

const FAVORITES_PLAYLIST_NAME = 'Favorites';

export class NowPlayingPage extends Component {
    static stores = { player: playerStore, offline: offlineStore, eqPresets: eqPresetsStore }

    constructor(props) {
        super(props);

        // Windowed rendering for the queue list. Created in data() so the
        // controller's window state exists for the first render. The scroll
        // container (the .queue-scroll-wrapper) is wired in via
        // setScrollContainer() from mounted() once the ref resolves; here we
        // only supply the row height, buffers, item count, and the inner list
        // container to measure (it sits below the 48px sticky header).
        this._win = createWindowing(this, {
            itemHeight: 48,
            buffer: 40,
            overscan: 30,
            count: () => this.getVisibleQueue().length,
            measureElement: () => this.refs.queueContainer
        });
        // Row-gesture controller: desktop drag-reorder, long-press context menu,
        // and touch drag (drag-handle in normal mode; selected-row body in
        // selection mode). All state is INDEX-based (queues allow duplicate
        // songs). 'pointer' touch targeting keeps the hovered-row gap semantics
        // the queue was pinned to; the row-body path uses the 16px activation
        // gate + checkbox exclusion + selected-only rule.
        this._g = createRowGestures(this, {
            itemHeight: 48,
            count: () => this.stores.player.queue.length,
            rowClass: 'queue-item',
            rowSelector: (i) => `.queue-item[data-index="${i}"]`,
            touchTarget: 'pointer',
            excludeSelector: '.selection-checkbox',
            activationThreshold: 16,
            canDrag: (i) => this.state.selectedIndices.has(i),
            selection: {
                isSelected: (i) => this.state.selectionMode && this.state.selectedIndices.has(i),
                indices: () => [...this.state.selectedIndices]
            },
            onTap: (index, e) => {
                if (this.state.selectionMode) this.toggleSelection(index, e);
                else this.handleQueueItemClick(index);
            },
            onLongPress: (index, e) => {
                const song = this.stores.player.queue[index];
                const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
                if (song && t) this.openRowMenu(index, t.clientX, t.clientY);
            },
            onContextMenu: (index, e) => {
                e.preventDefault();
                e.stopPropagation();
                const song = this.stores.player.queue[index];
                if (song) this.openRowMenu(index, e.clientX, e.clientY);
            },
            onReorder: (fromIndices, gap) => {
                this._trackQueueInteraction();  // Prevent jump-to-current after reorder
                const queueLen = this.stores.player.queue.length;
                if (fromIndices.length > 1) {
                    // Group drag: reorderQueueBatch requires toIndex < length, so
                    // a gap below the last row clamps to the last row.
                    const target = Math.min(gap, queueLen - 1);
                    const sorted = [...fromIndices].sort((a, b) => a - b);
                    let adjustedTarget = target;
                    for (const idx of sorted) if (idx < target) adjustedTarget--;
                    adjustedTarget = Math.max(0, Math.min(adjustedTarget, queueLen - sorted.length));
                    this._expectMove(sorted, adjustedTarget);
                    player.reorderQueueBatch(fromIndices, target);
                } else {
                    this._moveRow(fromIndices[0], gapToRemoveInsertIndex(fromIndices[0], gap));
                }
            }
        });
        this.state = {
            showSaveDialog: false,
            playlistName: '',
            isSaving: false,
            saveError: null,
            // Favorites & add to playlist
            userPlaylists: [],
            showAddToPlaylist: false,
            addingToPlaylist: false,
            // Queue sorting
            isSorting: false,
            showSortMenu: false,
            // EQ popup
            showEQMenu: false,
            // Volume popup
            showVolumePopup: false,
            // Playback mode popup
            showPlaybackModeMenu: false,
            // Queue scroll tracking
            showJumpToCurrent: false,
            jumpDirection: 'down', // 'up' or 'down' - direction to scroll to reach current
            // Selection mode
            selectionMode: false,
            selectedIndices: new Set(),
            // Confirm dialog
            confirmDialog: { show: false, title: '', message: '', action: null },
            // Extend queue with AI (aiEnabled = AI-search adapter status, NOT
            // aiRadioAvailable - radio needs a live sca_status probe, search
            // is gated by profile.ai like playlists/song-context-menu)
            aiEnabled: false,
            showExtendDialog: false,
            extendCount: 10,
            extendDiversity: 0.3,
            isExtending: false,
            extendError: null
        };
    }

    async mounted() {
        // Track last queue interaction time
        this._lastQueueInteraction = 0;
        // Track last known queue index for song change detection
        this._lastQueueIndex = this.stores.player.queueIndex;
        // Non-reactive tracking for visibility (used in subscription to avoid recursion)
        this._isCurrentInView = true;
        // Track initial queue version to detect when queue loads
        this._initialQueueVersion = this.stores.player.queue.version;
        // Flag to track if we've done the initial scroll
        this._initialScrollDone = false;

        // Register subscriptions/listeners BEFORE the first await so that
        // navigating away mid-mount can't register them post-unmount and leak
        // (unmounted() tears each of these down symmetrically).

        // Watch for queue index/version changes to auto-scroll
        this._unsubscribeQueueIndex = playerStore.subscribe((state) => {
            // Check if queue just loaded (version changed from initial) and we haven't scrolled yet
            if (!this._initialScrollDone && state.queue.version !== this._initialQueueVersion && state.queue.length > 0) {
                this._tryInitialScroll();
            }

            const newIndex = state.queueIndex;
            if (newIndex !== this._lastQueueIndex) {
                const wasInView = this._isCurrentInView;
                const timeSinceInteraction = Date.now() - this._lastQueueInteraction;
                const shuffle = state.shuffle;
                this._lastQueueIndex = newIndex;

                if (wasInView && timeSinceInteraction > 3000) {
                    this._scrollToCurrentSong(!shuffle);
                }
            }
        });

        // Selected rows stay on their songs when the queue changes
        this._stopFollowing = createEffect(() => {
            const { queue } = this.stores.player;
            const selected = this.state.selectedIndices;
            if (queue.version === this._rowsVersion) return;  // the selection changed, not the queue
            this._rowsVersion = queue.version;
            const before = this._rowUuids, move = this._expectedMove;
            const after = this._rowUuids = queue.map(s => s.uuid);
            this._expectedMove = null;
            if (!before || selected.size === 0) return;
            const next = move?.after.join() === after.join() ? move.selected : followSelection(selected, before, after);
            if (next !== selected) this.state.selectedIndices = next;
        });

        // Listen for temp queue exit to scroll to restored queue position
        this._onTempQueueExited = () => {
            // Wait for the restored queue to re-render before scrolling
            this.nextRender().then(() => {
                if (this._isMounted) this._scrollToCurrentSong(false);
            });
        };
        window.addEventListener('temp-queue-exited', this._onTempQueueExited);

        // Create debounced volume setter (50ms) for smoother slider interaction
        this._debouncedSetVolume = debounce((value) => {
            player.setVolume(value / 100);
        }, 50);

        // AI-search availability gates the Extend button. Non-blocking so the
        // queue renders without waiting on the probe.
        offlineApi.ai.status().then((status) => {
            if (this._isMounted) this.state.aiEnabled = status.available;
        }).catch(() => {});

        // Wire the windowing scroll target BEFORE the awaits below: the queue
        // can finish loading first and trigger _tryInitialScroll's programmatic
        // scroll, which must not land while the controller is unwired (the
        // blank-queue-until-scroll race). refresh() also re-measures now, but
        // early wiring closes the race entirely.
        this._setupScrollListener();

        await this.loadPlaylists();
        if (!this._isMounted) return;  // Unmounted during load - stop before DOM work
        // Load EQ presets for quick switching dropdown
        await eqPresetsStore.loadPresets();
        if (!this._isMounted) return;  // Unmounted during load - stop before DOM work

        // Initial scroll to current song - either now if queue is loaded, or when it loads
        this._tryInitialScroll();
    }

    unmounted() {
        // Tear down the windowing controller (owns its own passive scroll +
        // resize listeners for range math)
        if (this._win) {
            this._win.destroy();
        }

        // Tear down the row-gesture controller (aborts any in-flight gesture)
        if (this._g) {
            this._g.destroy();
        }

        // Clean up the jump-to-current visibility scroll listener
        if (this._scrollHandler && this._scrollTarget) {
            if (this._scrollTarget === window) {
                window.removeEventListener('scroll', this._scrollHandler, true);
            } else {
                this._scrollTarget.removeEventListener('scroll', this._scrollHandler);
            }
        }

        this._stopFollowing?.dispose();

        // Clean up queue index subscription
        if (this._unsubscribeQueueIndex) {
            this._unsubscribeQueueIndex();
        }

        // Clean up temp queue exit listener
        if (this._onTempQueueExited) {
            window.removeEventListener('temp-queue-exited', this._onTempQueueExited);
        }
    }

    /**
     * Get visible queue items - filters out unavailable items when offline.
     * Returns items with their original queue indices for playback.
     * Memoized to avoid recalculating on every render.
     */
    getVisibleQueue() {
        const queue = this.stores.player.queue;
        const queueVersion = queue.version;
        const isOffline = this.stores.offline.workOfflineMode || !this.stores.offline.isOnline;

        // Cache key: queue.version changes on queue modification
        // Note: queueIndex is NOT included - it doesn't affect queue content
        const cacheKey = `${queueVersion}-${isOffline}`;

        // Return cached result if inputs haven't changed. This memo guards a
        // genuinely hot path: count() calls this every scroll frame (via the
        // windowing controller), so an O(n) rebuild over a queue of thousands
        // per frame is worth avoiding. The key fields (queueVersion, offline)
        // are the reactive signals that actually change the queue content.
        if (this._visibleQueueKey === cacheKey && this._visibleQueueCache) {
            return this._visibleQueueCache;
        }

        // Fresh { item, index } wrappers each rebuild. memoEach uses
        // { trustKey: true }, so item-reference identity is irrelevant and no
        // stable-wrapper cache is needed.
        let result;
        if (!isOffline) {
            // Online - show all items with their indices
            result = queue.map((item, index) => ({ item, index }));
        } else {
            // Offline - only show items with metadata (have title)
            result = queue
                .map((item, index) => ({ item, index }))
                .filter(({ item }) => item.title);
        }

        // Cache the result (store directly to avoid triggering re-render)
        // Use instance properties (not reactive state) for cache
        this._visibleQueueCache = result;
        this._visibleQueueKey = cacheKey;

        return result;
    }

    getDisplayTitle(song) {
        if (!song) return 'Unknown';
        if (song.title) return song.title;
        // Fallback to filename without extension
        const path = song.virtual_file || song.file || '';
        const filename = path.split('/').pop() || '';
        return filename.replace(/\.[^.]+$/, '') || 'Unknown';
    }

    // Selection mode methods
    toggleSelectionMode() {
        // No version bump: selection mode/state live in the memoEach key,
        // so only rows whose key bits change re-render.
        this.state.selectionMode = !this.state.selectionMode;
        if (!this.state.selectionMode) {
            this.clearSelection();
        }
    }

    isSelected(index) {
        return this.state.selectedIndices.has(index);
    }

    toggleSelection(index, e) {
        if (e) e.stopPropagation();
        const newSet = new Set(this.state.selectedIndices);

        // Shift+click for range selection
        if (e && e.shiftKey && this._lastSelectedIndex !== undefined) {
            const start = Math.min(this._lastSelectedIndex, index);
            const end = Math.max(this._lastSelectedIndex, index);
            for (let i = start; i <= end; i++) {
                newSet.add(i);
            }
        } else {
            if (newSet.has(index)) {
                newSet.delete(index);
            } else {
                newSet.add(index);
            }
            this._lastSelectedIndex = index;
        }

        this.state.selectedIndices = newSet;
        // No version bump: the per-row selected bit in the memoEach key
        // re-renders exactly the toggled row(s).
    }

    selectAll() {
        const queue = this.stores.player.queue;
        const newSet = new Set();
        for (let i = 0; i < queue.length; i++) {
            newSet.add(i);
        }
        this.state.selectedIndices = newSet;
    }

    clearSelection() {
        this.state.selectedIndices = new Set();
        this._lastSelectedIndex = undefined;
    }

    async handleDeleteSelected() {
        const indices = [...this.state.selectedIndices];
        if (indices.length === 0) return;

        if (!await player.removeFromQueueBatch(indices)) return;  // it failed and has said so
        this.clearSelection();
        this.state.selectionMode = false;
    }

    async handleAddSelectedToPlaylist(playlistId) {
        const indices = [...this.state.selectedIndices];
        if (indices.length === 0) return;

        const queue = this.stores.player.queue;
        const songs = indices.map(i => queue[i]).filter(Boolean);
        const songUuids = songs.map(s => s.uuid);

        try {
            this.state.addingToPlaylist = true;
            await playlistsApi.addSongsBatch(playlistId, songUuids);
            this.state.showAddToPlaylist = false;
            this.clearSelection();
            this.state.selectionMode = false;
        } catch (e) {
            console.error('Failed to add songs to playlist:', e);
        } finally {
            this.state.addingToPlaylist = false;
        }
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

    handleSkip() {
        player.skip();
    }

    handleSeek(e) {
        const value = e.detail?.value ?? e.target?.value;
        if (value !== undefined) {
            player.seek(parseFloat(value));
        }
    }

    handleSeekWrapperClick(e) {
        // If the click was on the slider itself, let it handle it
        if (e.target.classList.contains('seek-slider')) return;

        // Calculate seek position from click on wrapper
        const wrapper = e.currentTarget;
        const rect = wrapper.getBoundingClientRect();
        const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const duration = this.stores.player.duration;
        if (duration) {
            player.seek(percent * duration);
        }
    }

    handleVolumeChange(e) {
        const value = e.detail?.value ?? e.target?.value;
        if (value !== undefined) {
            this._debouncedSetVolume(parseFloat(value));
        }
    }

    handleToggleMute() {
        player.toggleMute();
    }

    handleToggleShuffle() {
        player.toggleShuffle();
    }

    handleCycleRepeat() {
        player.cycleRepeatMode();
    }

    handleQueueItemClick(index) {
        // Don't play unavailable songs when offline
        const queue = this.stores.player.queue;
        if (index >= 0 && index < queue.length) {
            const song = queue[index];
            if (this.isUnavailableOffline(song?.uuid)) {
                return;
            }
        }
        player.playAtIndex(index);
    }

    /**
     * Check if a song is unavailable in offline mode.
     * Returns true if in offline mode and song is not cached.
     */
    isUnavailableOffline(uuid) {
        if (!uuid) return false;
        // Not in offline mode = nothing is unavailable
        if (this.stores.offline.isOnline && !this.stores.offline.workOfflineMode) {
            return false;
        }
        // In offline mode - check if song is cached
        return !this.stores.offline.offlineSongUuids.has(uuid);
    }

    openRowMenu(index, x, y) {
        const song = this.stores.player.queue[index];
        showSongContextMenu(song, x, y, {
            remove: {
                label: 'Remove from Queue',
                // The queue may have moved on while the menu was open
                action: () => { if (this.stores.player.queue[index]?.uuid === song.uuid) player.removeFromQueue(index); }
            }
        });
    }

    handleRowMenu(index, e) {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        this.openRowMenu(index, r.right, r.bottom);
    }

    formatTime(seconds) {
        if (!seconds || isNaN(seconds)) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    getRepeatIcon() {
        const mode = this.stores.player.repeatMode;
        switch (mode) {
            case 'one': return '🔂';
            case 'all': return '🔁';
            default: return '➡️';
        }
    }

    getRepeatTitle() {
        const mode = this.stores.player.repeatMode;
        switch (mode) {
            case 'one': return 'Repeat: One';
            case 'all': return 'Repeat: All';
            default: return 'Repeat: Off';
        }
    }

    /**
     * Get the current playback mode.
     * Returns: 'default' | 'shuffle' | 'repeat' | 'repeat-one'
     */
    getPlaybackMode() {
        const shuffle = this.stores.player.shuffle;
        const repeat = this.stores.player.repeatMode;

        if (shuffle) return 'shuffle';
        if (repeat === 'one') return 'repeat-one';
        if (repeat === 'all') return 'repeat';
        return 'default';
    }

    /**
     * Get icon for the current playback mode.
     */
    getPlaybackModeIcon() {
        switch (this.getPlaybackMode()) {
            case 'shuffle': return 'shuffle';
            case 'repeat': return 'repeat';
            case 'repeat-one': return 'repeat-one';
            default: return 'arrow-right';
        }
    }

    /**
     * Get title for the current playback mode.
     */
    getPlaybackModeTitle() {
        switch (this.getPlaybackMode()) {
            case 'shuffle': return 'Shuffle';
            case 'repeat': return 'Repeat All';
            case 'repeat-one': return 'Repeat One';
            default: return 'Default';
        }
    }

    /**
     * Toggle playback mode menu visibility.
     */
    togglePlaybackModeMenu() {
        this.state.showPlaybackModeMenu = !this.state.showPlaybackModeMenu;
        // Close other menus
        this.state.showEQMenu = false;
        this.state.showVolumePopup = false;
    }

    /**
     * Close playback mode menu.
     */
    closePlaybackModeMenu() {
        this.state.showPlaybackModeMenu = false;
    }

    /**
     * Set a specific playback mode.
     */
    setPlaybackMode(mode) {
        switch (mode) {
            case 'default':
                player.setShuffle(false);
                player.setRepeatMode('none');
                break;
            case 'shuffle':
                player.setShuffle(true);
                player.setRepeatMode('none');
                break;
            case 'repeat':
                player.setShuffle(false);
                player.setRepeatMode('all');
                break;
            case 'repeat-one':
                player.setShuffle(false);
                player.setRepeatMode('one');
                break;
        }
        this.state.showPlaybackModeMenu = false;
    }

    handleClearQueue() {
        this.showConfirmDialog(
            'Clear Queue',
            'Clear the entire queue?',
            'clearQueue'
        );
    }

    async doClearQueue() {
        await player.clearQueue();
    }

    showConfirmDialog(title, message, action) {
        this.state.confirmDialog = { show: true, title, message, action };
    }

    handleConfirmDialogConfirm() {
        const { action } = this.state.confirmDialog;
        this.state.confirmDialog = { show: false, title: '', message: '', action: null };

        if (action === 'clearQueue') {
            this.doClearQueue();
        }
    }

    handleConfirmDialogCancel() {
        this.state.confirmDialog = { show: false, title: '', message: '', action: null };
    }

    handleShowSaveDialog() {
        this.state.showSaveDialog = true;
        this.state.playlistName = '';
        this.state.saveError = null;
    }

    handleCloseSaveDialog() {
        this.state.showSaveDialog = false;
    }

    handlePlaylistNameChange(e) {
        this.state.playlistName = e.target.value;
    }

    async handleSaveAsPlaylist() {
        const name = this.state.playlistName.trim();
        if (!name) {
            this.state.saveError = 'Please enter a playlist name';
            return;
        }

        this.state.isSaving = true;
        this.state.saveError = null;

        try {
            const result = await player.saveQueueAsPlaylist(name);
            this.state.showSaveDialog = false;
            const msg = result.queued
                ? `Playlist "${result.name}" will be created when online.`
                : `Playlist "${result.name}" created!`;
            const toast = appToast();
            if (toast) toast.show({ severity: 'success', summary: 'Playlist Saved', detail: msg });
        } catch (e) {
            this.state.saveError = e.message || 'Failed to save playlist';
        } finally {
            this.state.isSaving = false;
        }
    }

    // Extend queue with AI
    showExtendQueueDialog() {
        this.state.showExtendDialog = true;
        this.state.extendError = null;
    }

    closeExtendDialog() {
        this.state.showExtendDialog = false;
    }

    async handleExtendQueue() {
        this.state.isExtending = true;
        this.state.extendError = null;

        try {
            const isTempQueue = this.stores.player.tempQueueMode;
            let addedCount = 0;

            if (isTempQueue) {
                // Temp queue mode: generate locally using seeds from local queue
                const queue = this.stores.player.queue;
                if (queue.length === 0) {
                    this.state.extendError = 'Queue is empty';
                    return;
                }

                // Use last 5 songs as seeds
                const seedCount = Math.min(5, queue.length);
                const seedUuids = queue.slice(-seedCount).map(s => s.uuid);
                const existingUuids = new Set(queue.map(s => s.uuid));

                // Generate similar songs (AI adapter, normalized -> { items })
                const result = await offlineApi.ai.generatePlaylist(seedUuids, {
                    size: this.state.extendCount + existingUuids.size, // Request extra to filter dupes
                    diversity: this.state.extendDiversity
                });

                if (result.error) {
                    this.state.extendError = result.error;
                    return;
                }

                // Filter out songs already in queue
                const newUuids = (result.items || [])
                    .filter(item => !existingUuids.has(item.uuid))
                    .slice(0, this.state.extendCount)
                    .map(item => item.uuid);

                if (newUuids.length === 0) {
                    this.state.extendError = 'No new similar songs found';
                    return;
                }

                // Fetch full song data
                const songsResult = await offlineApi.songs.getBulk(newUuids);
                const songs = songsResult.items || songsResult || [];

                if (songs.length > 0) {
                    await player.addToQueue(songs);
                    addedCount = songs.length;
                }
            } else {
                // Normal mode: use server-side extend
                const result = await offlineApi.ai.extendQueue(
                    this.state.extendCount,
                    this.state.extendDiversity
                );

                if (result.error) {
                    this.state.extendError = result.error;
                    return;
                }

                // Reload queue from server
                await player.reloadQueue();
                addedCount = result.added?.length || 0;
            }

            // Queue grew; the versionedList version bump makes the windowing
            // count() reactive, so no manual _win.refresh() is needed.

            this.state.showExtendDialog = false;
            const toast = appToast();
            if (toast && !this.stores.player.tempQueueMode) {  // addToQueue has said so there
                toast.show({
                    severity: 'success',
                    summary: 'Queue Extended',
                    detail: `Added ${addedCount} similar songs`
                });
            }
        } catch (e) {
            console.error('Failed to extend queue with AI:', e);
            this.state.extendError = e.message || 'Failed to extend queue';
        } finally {
            this.state.isExtending = false;
        }
    }

    async handleStartRadio() {
        await player.startScaFromQueue();
        // Queue may grow; versionedList makes the windowing count() reactive.
    }

    async handleStopRadio() {
        await player.stopSca();
    }

    async handleToggleAiRadio() {
        await player.toggleAiRadio();
    }

    async handleToggleTempQueue() {
        await player.toggleTempQueueMode();
        // Queue size changes; versionedList makes the windowing count() reactive.
    }

    async loadPlaylists() {
        try {
            // Use offline-api which handles caching favorites automatically
            const result = await offlineApi.playlists.list();
            // Handle different response formats
            let playlistArray = [];
            if (Array.isArray(result)) {
                playlistArray = result;
            } else if (result && Array.isArray(result.playlists)) {
                playlistArray = result.playlists;
            } else if (result && Array.isArray(result.items)) {
                playlistArray = result.items;
            }
            this.state.userPlaylists = playlistArray;

            // Find or create Favorites playlist
            let favorites = playlistArray.find(
                p => p.name === FAVORITES_PLAYLIST_NAME
            );

            if (!favorites) {
                // Create favorites playlist (requires online)
                favorites = await playlistsApi.create(FAVORITES_PLAYLIST_NAME, 'My favorite songs');
                this.state.userPlaylists = [favorites, ...this.state.userPlaylists];
            }

            // Favorites are now managed by offline store - no need to track locally
        } catch (e) {
            console.error('Failed to load playlists:', e);
        }
    }

    isFavorite() {
        const song = this.stores.player.currentSong;
        // Use offline store's cached favorites
        return song && offlineApi.isFavorite(song.uuid);
    }

    async toggleFavorite() {
        const song = this.stores.player.currentSong;
        if (!song) return;

        // Get favorites playlist ID, loading playlists if needed
        let favoritesPlaylistId = offlineApi.getFavoritesPlaylistId();
        if (!favoritesPlaylistId) {
            // Try loading playlists first
            await this.loadPlaylists();
            favoritesPlaylistId = offlineApi.getFavoritesPlaylistId();
        }

        if (!favoritesPlaylistId) {
            console.error('Could not determine favorites playlist');
            return;
        }

        try {
            if (this.isFavorite()) {
                // Use offline-api which handles caching and queuing
                await offlineApi.playlists.removeSong(favoritesPlaylistId, song.uuid);
            } else {
                await offlineApi.playlists.addSong(favoritesPlaylistId, song.uuid);
            }
        } catch (e) {
            console.error('Failed to toggle favorite:', e);
        }
    }

    handleShowAddToPlaylist() {
        this.state.showAddToPlaylist = true;
    }

    handleCloseAddToPlaylist() {
        this.state.showAddToPlaylist = false;
    }

    async addToPlaylist(playlistId) {
        this.state.addingToPlaylist = true;
        try {
            // Selection mode: add all selected songs
            if (this.state.selectionMode && this.state.selectedIndices.size > 0) {
                const indices = [...this.state.selectedIndices];
                const queue = this.stores.player.queue;
                const songUuids = indices.map(i => queue[i]?.uuid).filter(Boolean);

                if (songUuids.length > 0) {
                    await offlineApi.playlists.addSongsBatch(playlistId, songUuids);
                }

                this.state.showAddToPlaylist = false;
                this.clearSelection();
                this.state.selectionMode = false;
            } else {
                // Single song mode: add current song
                const song = this.stores.player.currentSong;
                if (!song) return;

                await offlineApi.playlists.addSong(playlistId, song.uuid);
                this.state.showAddToPlaylist = false;
            }
        } catch (e) {
            console.error('Failed to add to playlist:', e);
            const toast = appToast();
            if (toast) toast.show({ severity: 'error', summary: 'Error', detail: 'Failed to add to playlist' });
        } finally {
            this.state.addingToPlaylist = false;
        }
    }

    // Jump-to navigation methods
    handleJumpToFolder() {
        const song = this.stores.player.currentSong;
        if (!song) return;
        // Use virtual_file (VFS path) if available, otherwise fall back to file
        const filePath = song.virtual_file || song.file;
        if (!filePath) return;
        // Extract folder path from file path (remove filename)
        const path = filePath.split('/').slice(0, -1).join('/') || '/';
        window.location.hash = `/browse/path/${encodeURIComponent(path.replace(/^\//, ''))}/`;
    }

    handleJumpToAlbum() {
        const song = this.stores.player.currentSong;
        if (!song?.album) return;
        // Navigate to hierarchy view filtered to artist + album
        // Use encodeURIComponent to ensure spaces are %20 not +
        let query = `album=${encodeURIComponent(song.album)}`;
        if (song.artist) query = `artist=${encodeURIComponent(song.artist)}&${query}`;
        window.location.hash = `/browse/?${query}`;
    }

    handleJumpToArtist() {
        const song = this.stores.player.currentSong;
        if (!song?.artist) return;
        // Navigate to hierarchy view filtered to artist
        // Use encodeURIComponent to ensure spaces are %20 not +
        window.location.hash = `/browse/?artist=${encodeURIComponent(song.artist)}`;
    }

    // Queue reordering

    /** The rows `moved` are about to land at `start`, in one block: the selection goes with its songs. */
    _expectMove(moved, start) {
        const uuids = this.stores.player.queue.map(s => s.uuid);
        const order = uuids.map((_, i) => i).filter(i => !moved.includes(i));
        order.splice(start, 0, ...moved);
        const { selectedIndices } = this.state;
        this._expectedMove = {
            after: order.map(i => uuids[i]),
            selected: new Set(order.flatMap((was, now) => selectedIndices.has(was) ? [now] : []))
        };
    }

    _moveRow(from, to) {
        this._expectMove([from], to);
        player.reorderQueue(from, to);
    }

    handleMoveUp(index, e) {
        e.stopPropagation();
        if (index > 0) {
            this._moveRow(index, index - 1);
        }
    }

    handleMoveDown(index, e) {
        e.stopPropagation();
        const queue = this.stores.player.queue;
        if (index < queue.length - 1) {
            this._moveRow(index, index + 1);
        }
    }

    _setupScrollListener() {
        // The windowing controller (this._win) owns the range math and its
        // own passive scroll/resize listeners. Here we (a) hand it the real
        // scroll container once the ref resolves, and (b) attach a separate
        // lightweight listener that keeps the jump-to-current button in sync
        // as the user scrolls within the buffered window (the controller only
        // fires onRange when the rendered range changes, which is too coarse
        // for the button). Falls back to window capture if the wrapper is
        // somehow absent, matching the prior behavior.
        this._scrollHandler = rafThrottle(() => this._checkCurrentSongVisibility());

        requestAnimationFrame(() => {
            if (!this._isMounted) return;
            const scrollWrapper = this.refs.queueScrollWrapper;
            this._win.setScrollContainer(scrollWrapper || 'window');

            if (scrollWrapper) {
                this._scrollTarget = scrollWrapper;
                scrollWrapper.addEventListener('scroll', this._scrollHandler, { passive: true });
            } else {
                this._scrollTarget = window;
                window.addEventListener('scroll', this._scrollHandler, true);
            }
            this._checkCurrentSongVisibility();
        });
    }

    /**
     * Check if the current song is visible in the viewport.
     * Updates showJumpToCurrent state accordingly.
     */
    _checkCurrentSongVisibility() {
        const queueIndex = this.stores.player.queueIndex;
        const visibleQueue = this.getVisibleQueue();
        const scrollWrapper = this.refs.queueScrollWrapper;

        if (queueIndex < 0 || visibleQueue.length === 0 || !scrollWrapper) {
            this.state.showJumpToCurrent = false;
            this._isCurrentInView = true;
            return;
        }

        // Find the display index of the current song
        const displayIndex = visibleQueue.findIndex(({ index }) => index === queueIndex);
        if (displayIndex === -1) {
            this.state.showJumpToCurrent = false;
            this._isCurrentInView = true;
            return;
        }

        const itemHeight = 48;
        const headerHeight = 48;
        const scrollTop = scrollWrapper.scrollTop;
        const viewportHeight = scrollWrapper.clientHeight;

        // Calculate where the current item is relative to scroll position
        const itemTop = headerHeight + (displayIndex * itemHeight);
        const itemBottom = itemTop + itemHeight;

        // Check if item is in the visible scroll area
        const isInView = itemTop >= scrollTop && itemBottom <= (scrollTop + viewportHeight);

        // Update both instance variable (for subscription) and state (for UI)
        this._isCurrentInView = isInView;
        this.state.showJumpToCurrent = !isInView && visibleQueue.length > 0;

        // Determine scroll direction: is current song above or below visible area?
        if (!isInView) {
            this.state.jumpDirection = itemTop < scrollTop ? 'up' : 'down';
        }
    }

    /**
     * Try to perform initial scroll to current song.
     * If queue is loaded and DOM is ready, scroll immediately.
     * Otherwise this will be called again when queue loads.
     */
    async _tryInitialScroll(retryCount = 0) {
        if (this._initialScrollDone) return;

        const queue = this.stores.player.queue;
        const queueIndex = this.stores.player.queueIndex;

        // Queue not loaded yet - wait for subscription to call us again
        if (queue.length === 0 || queueIndex < 0) return;

        // Wait for DOM to update after queue loads (nextRender resolves after
        // the flush + DOM commit, incl. newly mounted conditional branches).
        await this.nextRender();
        if (!this._isMounted || this._initialScrollDone) return;

        const scrollWrapper = this.refs.queueScrollWrapper;

        // Check if scroll wrapper is ready (visible with height). The
        // wait-for-measurable-height retry loop is kept: a rendered node can
        // still report clientHeight 0 until layout settles.
        if (!scrollWrapper || scrollWrapper.clientHeight === 0) {
            // DOM not ready yet, retry a few times
            if (retryCount < 10) {
                setTimeout(() => this._tryInitialScroll(retryCount + 1), 50);
            }
            return;
        }

        this._initialScrollDone = true;
        // Scroll to the current song, then update visible range for the new position
        this._scrollToCurrentSong(false);
        // Force immediate update of visible range after instant scroll
        this._win.refresh();
        this._checkCurrentSongVisibility();
    }

    /**
     * Scroll the queue to center the current song.
     * @param {boolean} smooth - Use smooth scrolling animation
     */
    _scrollToCurrentSong(smooth = true) {
        const queueIndex = this.stores.player.queueIndex;
        const visibleQueue = this.getVisibleQueue();
        const scrollWrapper = this.refs.queueScrollWrapper;
        if (queueIndex < 0 || visibleQueue.length === 0 || !scrollWrapper) return;

        // Find the display index of the current song
        const displayIndex = visibleQueue.findIndex(({ index }) => index === queueIndex);
        if (displayIndex === -1) return;

        const itemHeight = 48;
        const headerHeight = 48;
        const viewportHeight = scrollWrapper.clientHeight;

        // Calculate scroll position to center the item
        const itemOffset = headerHeight + (displayIndex * itemHeight);
        const centerOffset = (viewportHeight - itemHeight) / 2;
        const scrollTarget = itemOffset - centerOffset;

        scrollWrapper.scrollTo({
            top: Math.max(0, scrollTarget),
            behavior: smooth ? 'smooth' : 'instant'
        });

        // Update visibility tracking after scroll
        this._isCurrentInView = true;
        this.state.showJumpToCurrent = false;
    }

    /**
     * Handle jump to current button click.
     */
    handleJumpToCurrent() {
        // In shuffle mode, use instant jump
        const useSmooth = !this.stores.player.shuffle;
        this._scrollToCurrentSong(useSmooth);
    }

    /**
     * Track user interaction with the queue (prevents auto-scroll).
     */
    _trackQueueInteraction() {
        this._lastQueueInteraction = Date.now();
    }

    /**
     * Toggle EQ menu visibility.
     */
    toggleEQMenu() {
        this.state.showEQMenu = !this.state.showEQMenu;
        this.state.showSortMenu = false; // Close other menus
    }

    /**
     * Close EQ menu.
     */
    closeEQMenu() {
        this.state.showEQMenu = false;
    }

    /**
     * Toggle volume popup visibility.
     */
    toggleVolumePopup() {
        this.state.showVolumePopup = !this.state.showVolumePopup;
        this.state.showEQMenu = false; // Close other menus
    }

    /**
     * Close volume popup.
     */
    closeVolumePopup() {
        this.state.showVolumePopup = false;
    }

    toggleSortMenu() {
        this.state.showSortMenu = !this.state.showSortMenu;
    }

    closeSortMenu() {
        this.state.showSortMenu = false;
    }

    async handleSortQueue(sortBy, order = 'asc') {
        this.state.isSorting = true;
        this.state.showSortMenu = false;

        try {
            // Use player.sortQueue which handles both temp queue and normal modes
            await player.sortQueue(sortBy, order);
        } catch (e) {
            console.error('Failed to sort queue:', e);
        } finally {
            this.state.isSorting = false;
        }
    }

    handleEQChange(e) {
        const value = e.target.value;

        if (value === '__off__') {
            // Turn off EQ
            player.setEQEnabled(false);
        } else if (value === '__custom__' || value === '') {
            // Custom mode - just ensure EQ is enabled
            eqPresetsStore.setActivePreset(null);
            if (!this.stores.player.eqEnabled) {
                player.setEQEnabled(true);
            }
        } else {
            // Select a preset
            eqPresetsStore.setActivePreset(value);

            // Apply the preset to the player
            const isPEQMode = localStorage.getItem('music-eq-advanced') === 'true';
            if (isPEQMode) {
                const bands = eqPresetsStore.getActiveBands();
                player.setParametricEQ(bands, this._calculateAutoPreamp(bands));
            }

            // Ensure EQ is enabled
            if (!this.stores.player.eqEnabled) {
                player.setEQEnabled(true);
            }
        }
    }

    _calculateAutoPreamp(bands) {
        if (!bands || bands.length === 0) return 0;

        // Create temporary AudioContext if needed
        if (!this._tempAudioContext) {
            try {
                this._tempAudioContext = new (window.AudioContext || window.webkitAudioContext)();
            } catch (e) {
                // Fallback to simple calculation if no AudioContext
                const maxGain = bands.reduce((max, band) => {
                    if (['peaking', 'lowshelf', 'highshelf'].includes(band.type) && band.gain > 0) {
                        return Math.max(max, band.gain);
                    }
                    return max;
                }, 0);
                return maxGain > 0 ? -maxGain : 0;
            }
        }

        // Calculate combined frequency response and find peak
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
            const filter = this._tempAudioContext.createBiquadFilter();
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

    template() {
        const song = this.stores.player.currentSong;
        const isPlaying = this.stores.player.isPlaying;
        const isLoading = this.stores.player.isLoading;
        // NOTE: currentTime and duration are accessed ONLY inside contain() blocks
        // to prevent high-frequency updates from triggering template() re-runs
        const volume = this.stores.player.volume * 100;
        const muted = this.stores.player.muted;
        const shuffle = this.stores.player.shuffle;
        const scaEnabled = this.stores.player.scaEnabled;
        const queueIndex = this.stores.player.queueIndex;
        const eqEnabled = this.stores.player.eqEnabled;
        const { showSaveDialog, playlistName, isSaving, saveError, showEQMenu, showVolumePopup, showJumpToCurrent, jumpDirection } = this.state;

        // Get visible queue (filtered when offline). getVisibleQueue() reads
        // queue.version, so the template tracks queue changes (no forced read).
        const visibleQueue = this.getVisibleQueue();
        const visibleQueueLength = visibleQueue.length;
        // Raw (unfiltered) queue count and initial-load flag for the empty-state gating.
        // queueLoaded is false until the initial queue load/restore completes, letting us
        // distinguish "still loading" and "offline-filtered to empty" from a truly empty queue.
        const rawQueueLength = this.stores.player.queue.length;
        const queueLoaded = this.stores.player.queueLoaded;
        const itemHeight = 48;

        return html`
            <div class="now-playing ${isPlaying ? 'playing' : ''}">
                <!-- Empty/loading state when nothing is visible -->
                ${when(visibleQueueLength === 0, () => {
                    // Initial queue load hasn't finished yet - show a lightweight loader
                    // instead of the misleading "empty queue" CTA (see audit A10).
                    if (!queueLoaded) {
                        return html`
                            <div class="empty-state">
                                <div class="empty-icon"><i class="mi mi-spin"></i></div>
                                <h2>Loading Queue…</h2>
                                <p>Fetching your queue…</p>
                            </div>
                        `;
                    }
                    // Queue is loaded and non-empty, but offline filtering removed every
                    // song (none cached for offline playback) - distinct from empty queue.
                    if (rawQueueLength > 0) {
                        return html`
                            <div class="empty-state">
                                <div class="empty-icon"><i class="mi mi-offline"></i></div>
                                <h2>Nothing Available Offline</h2>
                                <p>${rawQueueLength} song${rawQueueLength === 1 ? '' : 's'} in queue — none are downloaded for offline playback</p>
                                <div class="empty-actions">
                                    <cl-button severity="primary" on-click="${() => window.location.hash = '/browse/'}">
                                        Browse Music
                                    </cl-button>
                                </div>
                            </div>
                        `;
                    }
                    // Genuinely empty queue - original CTA
                    return html`
                        <div class="empty-state">
                            <div class="empty-icon"><i class="mi ${this.stores.player.tempQueueMode ? 'mi-layers' : 'mi-disc'}"></i></div>
                            <h2>${this.stores.player.tempQueueMode ? 'Temp Queue Empty' : 'No Songs in Queue'}</h2>
                            <p>${this.stores.player.tempQueueMode
                                ? 'Browse your library to add songs, or exit temp queue to restore your synced queue'
                                : 'Browse your library or start a radio session to play music'}</p>
                            <div class="empty-actions">
                                ${when(this.stores.player.tempQueueMode, () => html`
                                    <cl-button severity="warning" on-click="handleToggleTempQueue">
                                        Exit Temp Queue
                                    </cl-button>
                                `)}
                                <cl-button severity="primary" on-click="${() => window.location.hash = '/browse/'}">
                                    Browse Music
                                </cl-button>
                                ${when(!this.stores.player.tempQueueMode, () => html`
                                    <cl-button severity="secondary" on-click="${() => window.location.hash = '/radio/'}">
                                        Start Radio
                                    </cl-button>
                                `)}
                            </div>
                        </div>
                    `;
                })}

                <!-- Scroll wrapper ALWAYS exists so scroll handler stays attached -->
                <div class="queue-scroll-wrapper ${visibleQueueLength === 0 ? 'hidden' : ''}" ref="queueScrollWrapper">
                ${when(visibleQueueLength > 0, () => html`
                    <!-- Queue Header -->
                        <div class="queue-header">
                            <h3><span class="queue-title">${this.stores.player.tempQueueMode ? 'Temp Queue' : 'Queue'}</span><span class="queue-title-short">${this.stores.player.tempQueueMode ? 'Temp' : 'Queue'}</span> <span class="queue-count">${visibleQueueLength}</span></h3>
                            <div class="queue-actions">
                                <button class="queue-action-btn temp-queue ${this.stores.player.tempQueueMode ? 'active' : ''}"
                                        on-click="handleToggleTempQueue"
                                        title="${this.stores.player.tempQueueMode ? 'Exit temp queue (restore synced queue)' : 'Enter temp queue (local-only queue)'}">
                                    <i class="mi mi-layers"></i><span class="btn-label">${this.stores.player.tempQueueMode ? 'Exit Temp' : 'Temp'}</span>
                                </button>
                                ${when(scaEnabled,
                                    () => html`<button class="queue-action-btn stop-radio" on-click="handleStopRadio" title="Stop Radio"><i class="mi mi-stop"></i><span class="btn-label">Stop Radio</span></button>${when(this.stores.player.aiRadioAvailable, () => html`<button class="queue-action-btn ai-toggle ${this.stores.player.aiRadioEnabled ? 'active' : ''}" on-click="handleToggleAiRadio" title="${this.stores.player.aiRadioEnabled ? 'AI Radio: ON (uses similarity)' : 'AI Radio: OFF (random selection)'}"><i class="mi mi-sparkle"></i><span class="btn-label">${this.stores.player.aiRadioEnabled ? 'AI' : 'AI Off'}</span></button>`)}`,
                                    () => html`<button class="queue-action-btn" on-click="handleStartRadio" title="Start Radio"><i class="mi mi-radio"></i><span class="btn-label">Radio</span></button>`
                                )}
                                <div class="sort-dropdown">
                                    <button class="queue-action-btn" on-click="toggleSortMenu" title="Sort Queue" disabled="${this.state.isSorting}">
                                        <i class="mi ${this.state.isSorting ? 'mi-spin' : 'mi-sort'}"></i><span class="btn-label">Sort</span>
                                    </button>
                                    ${when(this.state.showSortMenu, () => html`
                                        <div class="sort-menu" on-click-outside-stop="closeSortMenu">
                                            <button class="sort-option" on-click="${() => this.handleSortQueue('artist')}">Artist (A-Z)</button>
                                            <button class="sort-option" on-click="${() => this.handleSortQueue('album')}">Album (A-Z)</button>
                                            <button class="sort-option" on-click="${() => this.handleSortQueue('track')}">Track Order</button>
                                            <button class="sort-option" on-click="${() => this.handleSortQueue('title')}">Title (A-Z)</button>
                                            <button class="sort-option" on-click="${() => this.handleSortQueue('year')}">Year (Oldest)</button>
                                            <button class="sort-option" on-click="${() => this.handleSortQueue('year', 'desc')}">Year (Newest)</button>
                                            <button class="sort-option" on-click="${() => this.handleSortQueue('duration')}">Duration (Short)</button>
                                            <button class="sort-option" on-click="${() => this.handleSortQueue('random')}">Shuffle</button>
                                        </div>
                                    `)}
                                </div>
                                <button class="queue-action-btn" on-click="handleShowSaveDialog" title="Save as Playlist"><i class="mi mi-list-plus"></i><span class="btn-label">Save</span></button>
                                ${when(this.state.aiEnabled, () => html`
                                <button class="queue-action-btn extend" on-click="showExtendQueueDialog"
                                        title="${shouldUseOffline() ? 'Requires online' : 'Extend queue with similar songs using AI'}"
                                        disabled="${shouldUseOffline()}"><i class="mi mi-sparkle"></i><span class="btn-label">Extend</span></button>
                                `)}
                                <button class="queue-action-btn clear" on-click="handleClearQueue" title="Clear Queue"><i class="mi mi-trash"></i><span class="btn-label">Clear</span></button>
                                <button class="queue-action-btn select ${this.state.selectionMode ? 'active' : ''}" on-click="toggleSelectionMode" title="${this.state.selectionMode ? 'Exit selection mode' : 'Select multiple items'}">
                                    <i class="mi mi-select"></i><span class="btn-label">${this.state.selectionMode ? 'Done' : 'Select'}</span>
                                </button>
                            </div>
                        </div>

                        <!-- Queue List -->
                        <div class="queue-container" ref="queueContainer"
                             style="height: ${visibleQueueLength * itemHeight}px; position: relative;">
                        <div class="queue-list" style="position: absolute; top: 0; left: 0; right: 0; transform: translateY(${this._win.offsetY}px);">
                            ${memoEach(this.getVisibleQueue().slice(this._win.visibleStart, this._win.visibleEnd), ({ item, index }) => {
                                // Use stable 'index' from wrapper (real queue position)
                                // NOT displayIdx which changes on scroll
                                const isSelected = this.isSelected(index);
                                const selectionMode = this.state.selectionMode;
                                const g = this._g;
                                return html`
                                <div class="queue-item ${index === queueIndex ? 'current' : ''} ${selectionMode ? 'selectable' : ''} ${isSelected ? 'selected' : ''} ${this.isUnavailableOffline(item.uuid) ? 'unavailable' : ''}"
                                     data-index="${index}"
                                     draggable="${!g.isTouchDevice()}"
                                     on-click="${(e) => g.click(index, e)}"
                                     on-contextmenu="${(e) => g.contextMenu(index, e)}"
                                     on-touchstart-passive="${(e) => selectionMode ? g.rowTouchStart(index, e) : g.touchStart(index, e)}"
                                     on-touchmove="${(e) => selectionMode ? g.handleTouchMove(e) : g.touchMove(e)}"
                                     on-touchend="${(e) => selectionMode ? g.handleTouchEnd(e) : g.touchEnd(index, e)}"
                                     on-dragstart="${(e) => { this._trackQueueInteraction(); g.dragStart(index, e); }}"
                                     on-dragend="${(e) => g.dragEnd(e)}"
                                     on-dragover="${(e) => g.dragOver(index, e)}"
                                     on-dragleave="${(e) => g.dragLeave(e)}"
                                     on-drop="${(e) => g.drop(index, e)}">
                                    ${when(selectionMode, () => html`
                                        <input type="checkbox" class="selection-checkbox" checked="${isSelected}" on-click="${(e) => this.toggleSelection(index, e)}">
                                    `, () => html`
                                        <span class="drag-handle" title="Drag to reorder"
                                              on-touchstart="${(e) => g.handleTouchStart(index, e)}"
                                              on-touchmove="${(e) => g.handleTouchMove(e)}"
                                              on-touchend="${(e) => g.handleTouchEnd(e)}"><i class="mi mi-grip"></i></span>
                                    `)}
                                    <span class="queue-index"><span class="queue-num">${index + 1}</span>${index === queueIndex ? html`<span class="playing-bars" aria-hidden="true"><i></i><i></i><i></i></span>` : ''}</span>
                                    <div class="queue-info">
                                        <div class="queue-title">${item.track_number ? html`<span class="track-number">${String(item.track_number).padStart(2, '0')}</span>` : ''}${this.getDisplayTitle(item)}</div>
                                        <div class="queue-meta">
                                            ${when(item.artist,
                                                () => html`<a class="meta-link" on-click="${(e) => { e.stopPropagation(); if (!selectionMode) navigateToArtist(item.artist); }}">${item.artist}</a>`,
                                                () => html`<span>Unknown</span>`
                                            )}
                                        </div>
                                    </div>
                                    <span class="queue-album">${item.album || ''}</span>
                                    <span class="queue-duration">${item.duration_seconds ? this.formatTime(item.duration_seconds) : ''}</span>
                                    <div class="queue-item-actions">
                                        <button class="row-menu" on-click="${(e) => this.handleRowMenu(index, e)}" title="More" aria-label="More actions"><i class="mi mi-more"></i></button>
                                    </div>
                                </div>
                            `}, ({ item, index }) => {
                                // Selection state is IN the key (mode + per-row bit), not a
                                // global version: a toggle re-renders ONLY the toggled row.
                                // Tearing down every rendered row per tap also fed browser
                                // scroll anchoring (the Android jump bug on playlists).
                                const sel = this.state.selectionMode
                                    ? (this.state.selectedIndices.has(index) ? 's' : 'u')
                                    : 'n';
                                return `${item.uuid}-${index}-${sel}-${index === queueIndex}`;
                            }, { trustKey: true })}
                        </div>
                    </div>

                        <!-- Jump to Current floating button (inside scroll wrapper for proper positioning) -->
                        ${when(showJumpToCurrent, () => html`
                            <button class="jump-to-current" on-click="handleJumpToCurrent" title="Jump to current song">
                                <svg viewBox="0 0 24 24" width="24" height="24">
                                    ${jumpDirection === 'up'
                                        ? html`<path fill="currentColor" d="M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z"/>`
                                        : html`<path fill="currentColor" d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/>`
                                    }
                                </svg>
                            </button>
                        `)}
                `)}
                </div><!-- end queue-scroll-wrapper -->

                <!-- Selection Action Bar (outside scroll wrapper so it's always visible) -->
                ${when(this.state.selectionMode && this.state.selectedIndices.size > 0, () => html`
                    <div class="selection-bar">
                        <span class="selection-count">${this.state.selectedIndices.size} selected</span>
                        <div class="selection-actions">
                            <button class="selection-btn" on-click="selectAll">All</button>
                            <button class="selection-btn" on-click="clearSelection">Clear</button>
                            <button class="selection-btn" on-click="${() => { this.state.showAddToPlaylist = true; }}">Add to Playlist</button>
                            <button class="selection-btn danger" on-click="handleDeleteSelected">Delete</button>
                        </div>
                    </div>
                `)}

                <!-- Bottom Control Bar (outside scroll wrapper so it's always visible) -->
                ${when(visibleQueueLength > 0, () => html`
                    <div class="bottom-bar player-bar ${scaEnabled ? 'radio' : (this.stores.player.tempQueueMode ? 'temp' : '')}">
                        <div class="np-song">
                            <player-readout></player-readout>
                            <div class="np-text">
                                <div class="np-title">${song ? this.getDisplayTitle(song) : 'Nothing playing'}</div>
                                <div class="np-artist">${song ? (song.artist || 'Unknown') : 'Pick a song from the queue'}</div>
                            </div>
                            <button class="ctrl-btn sm fav-btn ${this.isFavorite() ? 'active' : ''}"
                                    on-click="toggleFavorite"
                                    aria-label="Favorite"
                                    title="${this.isFavorite() ? 'Remove from Favorites' : 'Add to Favorites'}">
                                <i class="mi ${this.isFavorite() ? 'mi-heart-fill' : 'mi-heart'}"></i>
                            </button>
                        </div>

                        <!-- Row 1: Progress (isolated to prevent queue re-renders on time updates) -->
                        ${contain(() => html`
                            <div class="progress-row">
                                <span class="time">${this.formatTime(this.stores.player.currentTime)}</span>
                                ${when(this.stores.player.currentSong?.seekable !== false && this.stores.player.currentSong?.seekable !== 0,
                                    () => html`<div class="seek-wrapper" on-click="${(e) => this.handleSeekWrapperClick(e)}">
                                        <input type="range" class="seek-slider" aria-label="Seek" style="--fill: ${this.stores.player.duration ? (this.stores.player.currentTime / this.stores.player.duration * 100) : 0}%" min="0" max="${this.stores.player.duration || 100}" step="1" value="${this.stores.player.currentTime}" on-input="handleSeek">
                                    </div>`,
                                    () => html`<div class="progress-bar"><div class="progress-fill" style="width: ${this.stores.player.duration ? (this.stores.player.currentTime / this.stores.player.duration * 100) : 0}%"></div></div>`
                                )}
                                <span class="time">${this.formatTime(this.stores.player.duration)}</span>
                            </div>
                        `)}

                        <!-- Row 2: Controls -->
                        <div class="controls-row">
                            <div class="controls-left">
                                <!-- Playback Mode Dropdown -->
                                <div class="playback-mode-dropdown">
                                    <button class="ctrl-btn sm ${this.getPlaybackMode() !== 'default' ? 'active' : ''}"
                                            on-click="togglePlaybackModeMenu"
                                            title="Playback: ${this.getPlaybackModeTitle()}">
                                        <i class="mi mi-${this.getPlaybackModeIcon()}"></i>
                                    </button>
                                    ${when(this.state.showPlaybackModeMenu, () => html`
                                        <div class="playback-mode-menu" on-click-outside-stop="closePlaybackModeMenu">
                                            <button class="mode-option ${this.getPlaybackMode() === 'default' ? 'active' : ''}"
                                                    on-click="${() => this.setPlaybackMode('default')}">
                                                <i class="mi mi-arrow-right mode-icon"></i>
                                                <span class="mode-label">Default</span>
                                            </button>
                                            <button class="mode-option ${this.getPlaybackMode() === 'shuffle' ? 'active' : ''}"
                                                    on-click="${() => this.setPlaybackMode('shuffle')}">
                                                <i class="mi mi-shuffle mode-icon"></i>
                                                <span class="mode-label">Shuffle</span>
                                            </button>
                                            <button class="mode-option ${this.getPlaybackMode() === 'repeat' ? 'active' : ''}"
                                                    on-click="${() => this.setPlaybackMode('repeat')}">
                                                <i class="mi mi-repeat mode-icon"></i>
                                                <span class="mode-label">Repeat All</span>
                                            </button>
                                            <button class="mode-option ${this.getPlaybackMode() === 'repeat-one' ? 'active' : ''}"
                                                    on-click="${() => this.setPlaybackMode('repeat-one')}">
                                                <i class="mi mi-repeat-one mode-icon"></i>
                                                <span class="mode-label">Repeat One</span>
                                            </button>
                                        </div>
                                    `)}
                                </div>
                            </div>

                            <div class="controls-center">
                                <button class="ctrl-btn" on-click="handlePrevious" title="Previous">
                                    <i class="mi mi-prev"></i>
                                </button>
                                <button class="ctrl-btn play-btn ${isLoading ? 'loading' : ''}" on-click="handlePlayPause" title="${isPlaying ? 'Pause' : 'Play'}">
                                    <i class="mi ${isLoading ? 'mi-spin' : (isPlaying ? 'mi-pause' : 'mi-play')}"></i>
                                </button>
                                <button class="ctrl-btn" on-click="${() => scaEnabled ? player.skip() : player.next()}" title="${scaEnabled ? 'Skip' : 'Next'}">
                                    <i class="mi mi-next"></i>
                                </button>
                            </div>

                            <div class="controls-right">
                                <!-- EQ Dropdown -->
                                <div class="eq-dropdown">
                                    <button class="ctrl-btn sm eq-btn ${eqEnabled ? 'eq-active' : ''}" on-click="toggleEQMenu" title="Equalizer">
                                        <i class="mi mi-eq"></i>
                                    </button>
                                    ${when(showEQMenu, () => html`
                                        <div class="eq-menu" on-click-outside-stop="closeEQMenu">
                                            <button class="eq-option ${!eqEnabled ? 'active' : ''}" on-click="${() => { this.handleEQChange({ target: { value: '__off__' } }); this.closeEQMenu(); }}">
                                                Off
                                            </button>
                                            ${when(eqEnabled && !this.stores.eqPresets.activePresetUuid, () => html`
                                                <button class="eq-option active" on-click="${() => { this.handleEQChange({ target: { value: '' } }); this.closeEQMenu(); }}">
                                                    Unsaved
                                                </button>
                                            `)}
                                            ${each(this.stores.eqPresets.presets, preset => html`
                                                <button class="eq-option ${eqEnabled && this.stores.eqPresets.activePresetUuid === preset.uuid ? 'active' : ''}"
                                                        on-click="${() => { this.handleEQChange({ target: { value: preset.uuid } }); this.closeEQMenu(); }}">
                                                    ${preset.name}
                                                </button>
                                            `)}
                                        </div>
                                    `)}
                                </div>

                                <!-- Volume Dropdown -->
                                <div class="volume-dropdown">
                                    <button class="ctrl-btn sm volume-btn" on-click="toggleVolumePopup" title="Volume">
                                        <i class="mi ${muted || volume === 0 ? 'mi-mute' : (volume > 50 ? 'mi-volume' : 'mi-volume-low')}"></i>
                                    </button>
                                    ${when(showVolumePopup, () => html`
                                        <div class="volume-menu" on-click-outside-stop="closeVolumePopup">
                                            <div class="volume-header">
                                                <span>Volume</span>
                                                <button class="mute-btn" on-click="handleToggleMute" title="${muted ? 'Unmute' : 'Mute'}">
                                                    <i class="mi ${muted ? 'mi-mute' : 'mi-volume'}"></i>
                                                </button>
                                            </div>
                                            <input type="range"
                                                   class="volume-slider"
                                                   style="--vol: ${(muted ? 0 : volume) / 100}"
                                                   min="0"
                                                   max="100"
                                                   value="${muted ? 0 : volume}"
                                                   on-input="handleVolumeChange">
                                            <div class="volume-value">${Math.round(volume)}%</div>
                                        </div>
                                    `)}
                                </div>
                            </div>
                        </div>
                    </div>
                `)}

                <!-- Save as Playlist Dialog -->
                ${when(showSaveDialog, () => html`
                    <div class="dialog-overlay" on-click="handleCloseSaveDialog">
                        <div class="dialog" on-click="${(e) => e.stopPropagation()}">
                            <h3>Save Queue as Playlist</h3>
                            <input type="text" class="dialog-input" placeholder="Playlist name..." x-model="playlistName">
                            ${when(saveError, () => html`<div class="dialog-error">${saveError}</div>`)}
                            <div class="dialog-actions">
                                <cl-button severity="secondary" on-click="handleCloseSaveDialog">Cancel</cl-button>
                                <cl-button severity="primary" on-click="handleSaveAsPlaylist" loading="${isSaving}">Save</cl-button>
                            </div>
                        </div>
                    </div>
                `)}

                <!-- Extend Queue with AI Dialog -->
                ${when(this.state.showExtendDialog, () => html`
                    <div class="dialog-overlay" on-click="closeExtendDialog">
                        <div class="dialog extend-dialog" on-click="${(e) => e.stopPropagation()}">
                            <h3>Extend Queue with AI</h3>
                            <p class="dialog-subtitle">Add similar songs based on the last few songs in your queue.</p>

                            <label class="extend-label">
                                Number of songs: <strong>${this.state.extendCount}</strong>
                            </label>
                            <input type="range" class="extend-slider" min="5" max="50" step="5"
                                   x-model="extendCount">

                            <label class="extend-label">
                                Diversity: <strong>${Math.round(this.state.extendDiversity * 100)}%</strong>
                            </label>
                            <input type="range" class="extend-slider" min="0" max="100" step="10"
                                   value="${this.state.extendDiversity * 100}"
                                   on-input="${(e) => { this.state.extendDiversity = parseInt(e.target.value) / 100; }}">
                            <p class="extend-hint">Lower = more similar, Higher = more variety</p>

                            ${when(this.state.extendError, () => html`
                                <div class="dialog-error">${this.state.extendError}</div>
                            `)}

                            <div class="dialog-actions">
                                <cl-button severity="secondary" on-click="closeExtendDialog">Cancel</cl-button>
                                <cl-button severity="primary" on-click="handleExtendQueue"
                                           loading="${this.state.isExtending}">Extend Queue</cl-button>
                            </div>
                        </div>
                    </div>
                `)}

                <!-- Add to Playlist Dialog -->
                ${when(this.state.showAddToPlaylist, () => html`
                    <div class="dialog-overlay" on-click="handleCloseAddToPlaylist">
                        <div class="dialog" on-click="${(e) => e.stopPropagation()}">
                            <h3>Add to Playlist</h3>
                            <div class="playlist-list">
                                ${each(this.state.userPlaylists, playlist => html`
                                    <button class="playlist-item" on-click="${() => this.addToPlaylist(playlist.id)}" disabled="${this.state.addingToPlaylist}">
                                        <i class="mi ${playlist.name === FAVORITES_PLAYLIST_NAME ? 'mi-heart-fill' : 'mi-playlist'} playlist-icon"></i>
                                        <span class="playlist-name">${playlist.name}</span>
                                    </button>
                                `)}
                            </div>
                            <div class="dialog-actions">
                                <cl-button severity="secondary" on-click="handleCloseAddToPlaylist">Cancel</cl-button>
                            </div>
                        </div>
                    </div>
                `)}

                ${when(this.state.confirmDialog.show, () => html`
                    <cl-dialog visible="true" header="${this.state.confirmDialog.title}" on-close="handleConfirmDialogCancel">
                        <p>${this.state.confirmDialog.message}</p>
                        <div slot="footer" style="display: flex; gap: 0.5rem; justify-content: flex-end;">
                            <cl-button severity="secondary" on-click="handleConfirmDialogCancel">Cancel</cl-button>
                            <cl-button severity="danger" on-click="handleConfirmDialogConfirm">Clear</cl-button>
                        </div>
                    </cl-dialog>
                `)}
            </div>
        `;
    }

    static styles = /*css*/`
        :host {
            display: flex;
            flex-direction: column;
            height: 100%;
            min-height: 0; /* Allow flex child to shrink */
        }

        .now-playing {
            display: flex;
            flex-direction: column;
            flex: 1;
            min-height: 0; /* Allow flex child to shrink */
            overflow: hidden;
            position: relative;
        }

        /* Scroll wrapper contains header + queue list */
        .queue-scroll-wrapper {
            flex: 1;
            min-height: 0; /* Allow flex child to shrink */
            overflow-y: auto;
            overflow-x: hidden;
            position: relative;
        }

        .queue-scroll-wrapper.hidden {
            display: none;
        }

        /* Empty State */
        .empty-state {
            flex: 1;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            text-align: center;
            padding: 2rem;
        }

        .empty-icon {
            font-size: 2.75rem;
            line-height: 1;
            margin-bottom: 1.25rem;
            color: var(--surface-400);
        }

        .empty-state h2 {
            margin: 0 0 0.5rem;
            color: var(--text-primary, #e0e0e0);
            font-weight: 500;
        }

        .empty-state p {
            color: var(--text-secondary, #a0a0a0);
            margin: 0 0 2rem;
        }

        .empty-actions {
            display: flex;
            gap: 1rem;
            justify-content: center;
            flex-wrap: wrap;
        }

        /* Queue Header */
        .queue-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 0.5rem;
            height: 48px;  /* headerHeight in the scroll math */
            box-sizing: border-box;
            padding: 0 0.75rem 0 1rem;
            background: var(--shell-bg);
            border-bottom: 1px solid var(--border-color);
            position: sticky;
            top: 0;
            z-index: 10;
        }

        .queue-header h3 {
            margin: 0;
            font-size: 1rem;
            font-weight: 700;
            white-space: nowrap;
            color: var(--text-primary);
        }

        .queue-header .queue-title-short {
            display: none;
        }

        .queue-actions {
            display: flex;
            gap: 0.125rem;
        }

        .queue-action-btn {
            display: inline-flex;
            align-items: center;
            gap: 0.375rem;
            height: 36px;
            padding: 0 0.625rem;
            background: none;
            border: none;
            border-radius: 8px;
            font-size: 0.8125rem;
            font-weight: 500;
            cursor: pointer;
            color: var(--text-secondary);
            transition: background 0.15s, color 0.15s;
        }

        .queue-action-btn:hover:not(:disabled) {
            background: var(--surface-200);
            color: var(--text-primary);
        }

        .queue-action-btn:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }

        .queue-action-btn.clear:hover {
            background: var(--danger-100);
            color: var(--danger-300);
        }

        .queue-action-btn.stop-radio {
            background: var(--success-100, #1b4332);
            color: var(--success-500, #22c55e);
        }

        .queue-action-btn.stop-radio:hover {
            background: var(--danger-100);
            color: var(--danger-300);
        }

        .queue-action-btn.temp-queue.active {
            background: var(--warning-100, #422006);
            color: var(--warning-500, #f59e0b);
        }

        .queue-action-btn.temp-queue.active:hover {
            background: var(--warning-500, #f59e0b);
            color: black;
        }

        .queue-action-btn.ai-toggle.active {
            background: var(--primary-900, #1e3a5f);
            color: var(--primary-400, #60a5fa);
        }

        .queue-action-btn.ai-toggle:hover {
            background: var(--primary-800);
            color: var(--primary-200);
        }

        /* Button labels - hidden on mobile, shown on desktop */
        .btn-label {
            display: none;
        }

        @media (min-width: 1100px) {
            .btn-label {
                display: inline;
            }
        }

        /* Sort Dropdown */
        .sort-dropdown {
            position: relative;
        }

        .sort-menu {
            position: absolute;
            top: 100%;
            right: 0;
            z-index: 100;
            margin-top: 0.25rem;
            background: var(--surface-100);
            border: 1px solid var(--surface-300, #404040);
            border-radius: var(--radius);
            box-shadow: var(--shadow-pop);
            min-width: 150px;
            overflow: hidden;
        }

        .sort-option {
            display: block;
            width: 100%;
            padding: 0.625rem 1rem;
            border: none;
            background: none;
            color: var(--text-primary, #e0e0e0);
            font-size: 0.8125rem;
            text-align: left;
            cursor: pointer;
            transition: background 0.15s;
        }

        .sort-option:hover {
            background: var(--surface-200, #2d2d2d);
        }

        /* Queue Container - explicit height for virtual scroll */
        .queue-container {
            contain: layout style;
        }

        .queue-list {
            will-change: transform;
            contain: paint;
        }

        .queue-item {
            display: flex;
            align-items: center;
            padding: 0 1rem 0 0.5rem;
            height: 48px;
            box-sizing: border-box;
            gap: 0.75rem;
            cursor: pointer;
            transition: background 0.15s;
            contain: layout style;
        }

        .queue-item:hover {
            background: var(--surface-100, #242424);
        }

        .queue-item.current {
            background: var(--selected-bg);
        }

        .queue-item.unavailable {
            opacity: 0.5;
        }

        .queue-item.unavailable .queue-title {
            color: var(--text-muted, #707070);
        }

        .queue-index {
            font-size: 0.8125rem;
            font-variant-numeric: tabular-nums;
            color: var(--text-muted);
            min-width: 1.75rem;
            text-align: right;
        }

        /* The current row's number becomes moving bars while the song plays */
        .playing-bars {
            display: none;
            align-items: flex-end;
            justify-content: flex-end;
            gap: 2px;
            height: 14px;
        }

        .playing .queue-item.current .queue-num {
            display: none;
        }

        .playing .playing-bars {
            display: flex;
        }

        .playing-bars i {
            width: 3px;
            height: 100%;
            border-radius: 1px;
            background: var(--c-teal);
            transform-origin: bottom;
            animation: playing-bar 0.9s ease-in-out infinite alternate;
        }

        .playing-bars i:nth-child(2) {
            animation-duration: 0.6s;
            background: var(--c-blue);
        }

        .playing-bars i:nth-child(3) {
            animation-duration: 0.75s;
            background: var(--c-violet);
        }

        @keyframes playing-bar {
            from { transform: scaleY(0.25); }
            to { transform: scaleY(1); }
        }

        .queue-info {
            flex: 1.6;
            min-width: 0;
            overflow: hidden;
        }

        .queue-title {
            font-size: 0.875rem;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            color: var(--text-primary, #e0e0e0);
        }

        .queue-item:is(.current, .selected) {
            --text-muted: var(--text-secondary);
        }

        .queue-item.current .queue-title {
            font-weight: 600;
            color: var(--primary-200);
        }

        .track-number {
            color: var(--text-muted, #707070);
            font-size: 0.85em;
            margin-right: 0.5em;
            font-weight: 400;
        }

        .queue-meta {
            margin-top: 1px;
            font-size: 0.8125rem;
            color: var(--text-secondary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .meta-link {
            color: var(--text-secondary, #a0a0a0);
            text-decoration: none;
            cursor: pointer;
            transition: color 0.15s;
        }

        .meta-link:hover {
            color: var(--primary-400, #42a5f5);
            text-decoration: underline;
        }

        .queue-count {
            margin-left: 0.25rem;
            font-weight: 500;
            color: var(--text-muted);
        }

        .queue-album {
            flex: 1;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            font-size: 0.8125rem;
            color: var(--text-muted);
        }

        .queue-duration {
            min-width: 3rem;
            text-align: right;
            font-size: 0.8125rem;
            font-variant-numeric: tabular-nums;
            color: var(--text-muted);
        }

        /* Queue Item Actions */
        .queue-item-actions {
            display: flex;
            align-items: center;
            gap: 0.25rem;
            opacity: 0;
            transition: opacity 0.15s;
        }

        .queue-item:hover .queue-item-actions {
            opacity: 1;
        }

        .row-menu {
            background: none;
            border: none;
            cursor: pointer;
            color: var(--text-muted, #707070);
            padding: 0.25rem 0.375rem;
            font-size: 0.875rem;
            opacity: 0;
            transition: all 0.15s;
            border-radius: 4px;
        }

        .queue-item:hover .row-menu {
            opacity: 1;
        }

        .row-menu:hover {
            color: var(--text-primary);
            background: var(--surface-200, #2d2d2d);
        }

        /* Drag handle */
        .drag-handle {
            cursor: grab;
            color: var(--text-muted);
            font-size: 0.875rem;
            opacity: 0;
            transition: opacity 0.15s;
            user-select: none;
        }

        .queue-item:hover .drag-handle {
            opacity: 1;
        }

        /* Drag states */
        .queue-item.dragging {
            opacity: 0.5;
            background: var(--surface-200, #2d2d2d);
        }

        .queue-item.drag-over {
            border-top: 2px solid var(--primary-500, #0066cc);
            margin-top: -2px;
        }

        .queue-item.drag-over-below {
            border-bottom: 2px solid var(--primary-500, #0066cc);
            margin-bottom: -2px;
        }

        /* Selection mode styles */
        .queue-item.selectable {
            cursor: pointer;
        }

        .queue-item.selected {
            background: var(--primary-900, #1e3a5f);
        }

        .queue-item.selected:hover {
            background: var(--primary-800, #2a4a70);
        }

        .selection-checkbox {
            width: 20px;
            height: 20px;
            margin-right: 8px;
            cursor: pointer;
            accent-color: var(--primary-500, #0066cc);
            flex-shrink: 0;
        }

        .selection-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 0.5rem 1rem;
            background: var(--surface-200, #2d2d2d);
            border-top: 1px solid var(--surface-300, #404040);
            flex-shrink: 0;
        }

        .selection-count {
            font-weight: 600;
            color: var(--text-primary, #fff);
        }

        .selection-actions {
            display: flex;
            gap: 0.5rem;
        }

        .selection-btn {
            height: 36px;
            padding: 0 0.75rem;
            background: var(--surface-300);
            border: none;
            border-radius: 8px;
            color: var(--text-primary);
            cursor: pointer;
            font-size: 0.875rem;
            transition: background 0.15s;
        }

        .selection-btn:hover {
            background: var(--surface-400);
        }

        .selection-btn.danger {
            background: var(--danger-500, #dc3545);
            color: #fff;
        }

        .selection-btn.danger:hover {
            background: var(--danger-600, #c82333);
        }

        .queue-action-btn.select.active {
            background: var(--primary-900);
            color: var(--primary-300);
        }

        /* Group drag visual feedback */
        .queue-item.group-dragging {
            opacity: 0.7;
            background: var(--primary-800, #2a4a70);
        }

        /* Jump to Current floating button - matches scroll-to-top styling */
        .jump-to-current {
            position: sticky;
            bottom: 16px;
            margin-left: auto;
            margin-right: 16px;
            margin-top: -56px; /* Pull up so it doesn't add to scroll height */
            z-index: 50;
            width: 40px;
            height: 40px;
            display: flex;
            align-items: center;
            justify-content: center;
            background: var(--surface-300);
            border: none;
            color: var(--text-primary);
            border-radius: 50%;
            cursor: pointer;
            box-shadow: var(--shadow-pop);
            transition: background 0.15s;
            flex-shrink: 0;
        }

        .jump-to-current:hover {
            background: var(--surface-400);
        }

        /* Bottom Control Bar */
        .bottom-bar {
            flex-shrink: 0;
            display: grid;
            grid-template: "song controls tools" 44px "song progress tools" 24px
                / minmax(0, 1fr) minmax(0, 480px) minmax(0, 1fr);
            column-gap: 1.5rem;
            align-items: center;
            padding: 0.5rem 1rem;
            border-top: 1px solid var(--border-color);
        }

        .np-song {
            grid-area: song;
            display: flex;
            align-items: center;
            gap: 0.75rem;
            min-width: 0;
        }

        .np-text {
            min-width: 0;
        }

        .np-title,
        .np-artist {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .np-title {
            font-size: 0.875rem;
            font-weight: 600;
        }

        .np-artist {
            margin-top: 2px;
            font-size: 0.8125rem;
            color: var(--text-secondary);
        }

        .ctrl-btn.fav-btn.active,
        .ctrl-btn.fav-btn.active:hover {
            background: none;
            color: var(--c-pink);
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

        .seek-wrapper {
            flex: 1;
            display: flex;
            align-items: center;
            height: 24px;
            cursor: pointer;
        }

        .seek-slider {
            flex: 1;
            height: 4px;
            -webkit-appearance: none;
            appearance: none;
            background: linear-gradient(var(--pa1), var(--pa1)) 0 0 / var(--fill, 0%) 100% no-repeat, var(--surface-300);
            border-radius: 2px;
            cursor: pointer;
        }

        .seek-slider::-webkit-slider-thumb {
            -webkit-appearance: none;
            width: 14px;
            height: 14px;
            border-radius: 50%;
            background: var(--text-primary, #e0e0e0);
            cursor: pointer;
            transition: transform 0.1s;
        }

        .seek-slider:hover::-webkit-slider-thumb {
            transform: scale(1.15);
        }

        .progress-bar {
            flex: 1;
            height: 4px;
            background: var(--surface-300, #404040);
            border-radius: 2px;
            overflow: hidden;
        }

        .progress-fill {
            height: 100%;
            background: var(--pa1);
        }

        /* Controls Row */
        .controls-row {
            display: contents;
        }

        .controls-left,
        .controls-right {
            grid-area: tools;
            justify-self: end;
            display: flex;
            align-items: center;
            gap: 0.25rem;
        }

        .controls-center {
            grid-area: controls;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 0.75rem;
        }

        /* Sits left of the two buttons in .controls-right, which share its grid cell */
        .controls-left {
            margin-right: 80px;
        }

        .ctrl-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            flex: none;
            width: 36px;
            height: 36px;
            border: none;
            border-radius: 50%;
            background: none;
            color: var(--text-secondary);
            font-size: 1rem;
            cursor: pointer;
            transition: background 0.15s, color 0.15s;
        }

        .ctrl-btn:hover {
            background: var(--surface-200);
            color: var(--text-primary);
        }

        .ctrl-btn.active {
            background: var(--primary-900);
            color: var(--primary-300);
        }

        .ctrl-btn.active:hover {
            background: var(--primary-800);
        }

        .play-btn {
            width: 40px;
            height: 40px;
            background: var(--pa1);
            color: var(--shell-bg);
        }

        .play-btn:hover {
            background: var(--pa1);
            color: var(--shell-bg);
            filter: brightness(1.1);
        }

        /* Playback Mode Dropdown */
        .playback-mode-dropdown {
            position: relative;
        }

        .playback-mode-menu {
            position: absolute;
            bottom: 100%;
            left: 0;
            margin-bottom: 0.5rem;
            background: var(--surface-100);
            border: 1px solid var(--surface-300, #404040);
            border-radius: var(--radius);
            box-shadow: var(--shadow-pop);
            min-width: 140px;
            z-index: 200;
            overflow: hidden;
        }

        .mode-option {
            display: flex;
            align-items: center;
            gap: 0.5rem;
            width: 100%;
            padding: 0.625rem 1rem;
            border: none;
            background: none;
            color: var(--text-primary, #e0e0e0);
            font-size: 0.8125rem;
            text-align: left;
            cursor: pointer;
            transition: background 0.15s;
        }

        .mode-option:hover {
            background: var(--surface-200, #2d2d2d);
        }

        .mode-option.active {
            color: var(--primary-300);
            font-weight: 600;
        }

        .mode-icon {
            font-size: 1rem;
        }

        .mode-label {
            flex: 1;
        }

        /* EQ Dropdown */
        .eq-dropdown {
            position: relative;
        }

        .eq-btn.eq-active {
            background: var(--primary-900);
            color: var(--primary-300);
        }

        .eq-btn.eq-active:hover {
            background: var(--primary-800);
        }

        .eq-menu {
            position: absolute;
            bottom: 100%;
            right: 0;
            margin-bottom: 0.5rem;
            background: var(--surface-100);
            border: 1px solid var(--surface-300, #404040);
            border-radius: var(--radius);
            box-shadow: var(--shadow-pop);
            min-width: 140px;
            max-height: 300px;
            overflow-y: auto;
            z-index: 200;
        }

        .eq-option {
            display: block;
            width: 100%;
            padding: 0.625rem 1rem;
            border: none;
            background: none;
            color: var(--text-primary, #e0e0e0);
            font-size: 0.8125rem;
            text-align: left;
            cursor: pointer;
            transition: background 0.15s;
        }

        .eq-option:hover {
            background: var(--surface-200, #2d2d2d);
        }

        .eq-option.active {
            color: var(--primary-300);
            font-weight: 600;
        }

        /* Volume Dropdown */
        .volume-dropdown {
            position: relative;
        }

        .volume-menu {
            position: absolute;
            bottom: 100%;
            right: 0;
            margin-bottom: 0.5rem;
            background: var(--surface-100);
            border: 1px solid var(--surface-300, #404040);
            border-radius: var(--radius);
            box-shadow: var(--shadow-pop);
            padding: 1rem;
            min-width: 180px;
            z-index: 200;
        }

        .volume-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 0.75rem;
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
        }

        .mute-btn {
            background: none;
            border: none;
            cursor: pointer;
            color: inherit;
            font-size: 1rem;
            padding: 0.25rem;
            opacity: 0.7;
            transition: opacity 0.15s;
        }

        .mute-btn:hover {
            opacity: 1;
        }

        .volume-slider {
            width: 100%;
            height: 6px;
            -webkit-appearance: none;
            appearance: none;
            background: linear-gradient(var(--primary-500), var(--primary-500)) 0 0 / calc(var(--vol, 1) * 100%) 100% no-repeat, var(--surface-300);
            border-radius: 3px;
            cursor: pointer;
        }

        .volume-slider::-webkit-slider-thumb {
            -webkit-appearance: none;
            width: 16px;
            height: 16px;
            border-radius: 50%;
            background: var(--primary-500, #0066cc);
            cursor: pointer;
            transition: transform 0.1s;
        }

        .volume-slider:hover::-webkit-slider-thumb {
            transform: scale(1.15);
        }

        .volume-value {
            text-align: center;
            font-size: 0.75rem;
            font-family: ui-monospace, monospace;
            color: var(--text-secondary, #a0a0a0);
            margin-top: 0.5rem;
        }

        /* Playlist List in Dialog */
        .playlist-list {
            max-height: 300px;
            overflow-y: auto;
            margin-bottom: 1rem;
        }

        .playlist-item {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            width: 100%;
            padding: 0.75rem 1rem;
            background: var(--surface-100, #242424);
            border: 1px solid var(--surface-300, #404040);
            border-radius: 8px;
            margin-bottom: 0.5rem;
            cursor: pointer;
            transition: all 0.15s ease;
            text-align: left;
            color: var(--text-primary, #e0e0e0);
        }

        .playlist-item:hover:not(:disabled) {
            background: var(--surface-200, #2d2d2d);
            border-color: var(--primary-500, #0066cc);
        }

        .playlist-item:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }

        .playlist-icon {
            font-size: 1.25rem;
        }

        .playlist-name {
            flex: 1;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        /* Dialog */
        .dialog-overlay {
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.65);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 1000;
        }

        .dialog {
            background: var(--surface-50, #1a1a1a);
            border: 1px solid var(--surface-300, #404040);
            border-radius: 12px;
            padding: 1.5rem;
            width: 90%;
            max-width: 400px;
        }

        .dialog h3 {
            margin: 0 0 1rem;
            font-size: 1.125rem;
            color: var(--text-primary, #e0e0e0);
        }

        .dialog-input {
            width: 100%;
            padding: 0.75rem 1rem;
            border: 1px solid var(--surface-300, #404040);
            border-radius: 8px;
            background: var(--surface-100, #242424);
            color: var(--text-primary, #e0e0e0);
            font-size: 1rem;
            margin-bottom: 0.5rem;
            box-sizing: border-box;
        }

        .dialog-input:focus {
            outline: none;
            border-color: var(--primary-500, #2196f3);
        }

        .dialog-error {
            color: var(--danger-500, #dc3545);
            font-size: 0.875rem;
            margin-bottom: 0.5rem;
        }

        .dialog-actions {
            display: flex;
            justify-content: flex-end;
            gap: 0.5rem;
            margin-top: 1rem;
        }

        /* Extend dialog */
        .extend-dialog .dialog-subtitle {
            color: var(--text-secondary, #aaa);
            font-size: 0.875rem;
            margin-bottom: 1rem;
        }

        .extend-label {
            display: block;
            color: var(--text-secondary, #aaa);
            font-size: 0.875rem;
            margin-bottom: 0.25rem;
        }

        .extend-label strong {
            color: var(--text-primary, #e0e0e0);
        }

        .extend-slider {
            width: 100%;
            margin-bottom: 0.75rem;
            accent-color: var(--primary-500, #2196f3);
        }

        .extend-hint {
            color: var(--text-tertiary, #888);
            font-size: 0.75rem;
            margin-top: -0.5rem;
            margin-bottom: 0.75rem;
        }

        /* Mobile */
        @media (max-width: 849px) {
            /* Show short header title on mobile (not song titles) */
            .queue-header .queue-title {
                display: none;
            }
            .queue-header .queue-title-short {
                display: inline;
            }
        }

        @media (max-width: 767px) {
            .queue-item {
                user-select: none;
                -webkit-user-select: none;
            }

            /* Disable artist/album links on mobile to prevent accidental taps */
            .meta-link {
                pointer-events: none;
                cursor: default;
            }

            .drag-handle {
                display: flex;
                touch-action: none;
                padding: 0.75rem 0.25rem;
                opacity: 1;
            }

            .queue-item {
                gap: 0.625rem;
                padding: 0 0.25rem;
            }

            .queue-album,
            .queue-duration {
                display: none;
            }

            .queue-index {
                min-width: 1.5rem;
            }

            .queue-header {
                padding: 0 0.25rem 0 0.75rem;
            }

            .queue-action-btn {
                min-width: 38px;
                height: 40px;
                justify-content: center;
                padding: 0;
                font-size: 0.9375rem;
            }

            .queue-item-actions,
            .queue-item .row-menu {
                opacity: 1;
            }

            .queue-item .row-menu {
                width: 40px;
                height: 44px;
            }

            .bottom-bar {
                display: block;
                padding: 0.625rem 0.75rem 0.5rem;
            }

            .np-text {
                flex: 1;
            }

            .progress-row {
                height: 36px;
            }

            .seek-wrapper {
                height: 36px;
            }

            .controls-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
            }

            .controls-left {
                margin-right: 44px;  /* Balances the two buttons on the right */
            }

            .ctrl-btn {
                width: 44px;
                height: 44px;
                font-size: 1.125rem;
            }

            .play-btn {
                width: 56px;
                height: 56px;
                font-size: 1.375rem;
            }
        }

        /* Six buttons and the balancing margin need 348px */
        @media (max-width: 359px) {
            .controls-left {
                margin-right: 0;
            }

            .ctrl-btn:not(.play-btn) {
                width: 40px;
            }
        }

        @media (max-width: 1023px) {
            .queue-album {
                display: none;
            }
        }

        /* Wide bar: the mode button is on the right, so its menu opens leftwards */
        @media (min-width: 768px) {
            .playback-mode-menu {
                left: auto;
                right: 0;
            }
        }

        @media (min-width: 768px) and (max-width: 1023px) {
            .bottom-bar {
                grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) auto;
                column-gap: 1rem;
            }
        }

        @media (max-width: 767px) {
            .selection-bar {
                flex-direction: column;
                align-items: stretch;
                gap: 0.5rem;
            }

            .selection-btn {
                flex: 1 1 auto;
                padding: 0 0.5rem;
                white-space: nowrap;
            }
        }
    `
}

export default defineComponent('now-playing-page', NowPlayingPage);
