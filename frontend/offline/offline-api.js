/**
 * offline-api.js - Offline-aware API wrapper
 *
 * Wraps music-api.js with offline support:
 * - Returns cached data when offline or in work-offline mode
 * - Queues writes for sync when offline
 * - Caches responses for offline use
 */

import * as api from '../api/music-api.js';
import { profile } from '#profile';
import * as offlineDb from './offline-db.js';
import { isSignedIn } from '../api/session.js';
import { oneCopy } from './album-copies.js';
import offlineStore, {
    shouldUseOffline,
    addFavorite,
    removeFavorite,
    setFavorites,
    setFavoritesPlaylistId,
    refreshPendingWriteCount,
    computeOfflineFilterSets
} from './offline-store.js';
import { playerStore } from '../stores/player-store.js';

const FAVORITES_PLAYLIST_NAME = 'Favorites';

// =============================================================================
// Device ID and Sequence Tracking
// =============================================================================

const DEVICE_ID_KEY = 'music-device-id';
const QUEUE_SEQ_KEY = 'music-queue-seq';

/**
 * Generate a UUID v4. Works in both secure (HTTPS) and insecure (HTTP) contexts.
 */
function generateUUID() {
    // Try crypto.randomUUID() first (requires secure context)
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        try {
            return crypto.randomUUID();
        } catch (e) {
            // Fall through to fallback
        }
    }
    // Try crypto.getRandomValues() (also may require secure context)
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        try {
            const bytes = new Uint8Array(16);
            crypto.getRandomValues(bytes);
            bytes[6] = (bytes[6] & 0x0f) | 0x40;
            bytes[8] = (bytes[8] & 0x3f) | 0x80;
            const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
            return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        } catch (e) {
            // Fall through to Math.random fallback
        }
    }
    // Final fallback using Math.random() - works everywhere
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
}

/**
 * Get or generate a unique device ID for this browser/device.
 * Stored in localStorage so it persists across sessions.
 */
function getDeviceId() {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
        id = generateUUID();
        localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
}

/**
 * Get the next sequence number for queue index updates.
 * Monotonically increasing per device - used to order updates.
 */
function getNextQueueSeq() {
    let seq = parseInt(localStorage.getItem(QUEUE_SEQ_KEY) || '0', 10);
    seq++;
    localStorage.setItem(QUEUE_SEQ_KEY, seq.toString());
    return seq;
}

/**
 * Get current sequence number without incrementing.
 */
function getCurrentQueueSeq() {
    return parseInt(localStorage.getItem(QUEUE_SEQ_KEY) || '0', 10);
}

// Export for use in player-store.js
export { getDeviceId, getCurrentQueueSeq };

/**
 * The part of a change that is stored on this device, before it is sent. Online, a failure there (a full disk)
 * stops nothing: the server has the change. Offline the stored copy is all there is.
 */
export async function keepHere(store) {
    const online = !shouldUseOffline();
    try {
        await store();
    } catch (e) {
        if (!online) throw e;
        console.error('Could not store it for offline use:', e);
    }
}

/**
 * Queue a write operation for later sync. false: it is a visitor's, and not kept
 */
async function queueWrite(type, operation, payload) {
    const id = await offlineDb.addPendingWrite({
        type,
        operation,
        payload
    });
    await refreshPendingWriteCount();
    return id !== null;
}

/**
 * Helper to update playlist songs cache (for non-offline playlists)
 * Uses JSON.parse/stringify to strip Proxy wrappers before IndexedDB save
 */
async function updatePlaylistSongsCache(playlistId, updateFn) {
    const stringId = String(playlistId);

    // Update regular playlist songs cache (initialize empty if not exists)
    const cacheKey = `playlist-songs:${stringId}`;
    const cachedSongs = await offlineDb.getSetting(cacheKey) || [];
    const updated = await updateFn([...cachedSongs]);
    // Strip Proxy wrappers before IndexedDB save (structured clone can't handle Proxies)
    await offlineDb.saveSetting(cacheKey, JSON.parse(JSON.stringify(updated)));

    // Also handle pending playlists
    if (stringId.startsWith('pending-')) {
        const pendingKey = `pending-playlist-songs:${stringId}`;
        const pendingSongs = await offlineDb.getSetting(pendingKey);
        if (pendingSongs) {
            // Pending playlists store UUIDs only, get metadata for updateFn
            const metadata = await offlineDb.getSongsMetadata(pendingSongs);
            const updated = await updateFn([...metadata]);
            // Store back as UUIDs (strip Proxies)
            const uuids = JSON.parse(JSON.stringify(updated.map(s => s.uuid)));
            await offlineDb.saveSetting(pendingKey, uuids);
        }
    }
}

/**
 * Helper to update playlist song count in playlists list cache
 */
async function updatePlaylistSongCount(playlistId, delta) {
    const stringId = String(playlistId);
    const cachedPlaylists = await offlineDb.getSetting('playlists') || [];
    const playlist = cachedPlaylists.find(p => String(p.id) === stringId);
    if (playlist) {
        playlist.song_count = Math.max(0, (playlist.song_count || 0) + delta);
        await offlineDb.saveSetting('playlists', cachedPlaylists);
    }
}

/**
 * Try online API call, fallback to offline on network error.
 * Handles cases where navigator.onLine is unreliable (e.g., airplane mode on mobile).
 */
// apiCall() throws `Error: API error: <status>` for non-ok HTTP responses.
// 5xx/429 are transient (server/proxy hiccup, overload) and the write did NOT
// take effect — they should be queued and retried, not dropped. 4xx are
// permanent app errors and must propagate (queuing them would just create a
// poison pending write).
function isTransientServerError(error) {
    const m = /API error: (\d+)/.exec(error?.message || '');
    if (!m) return false;
    const status = parseInt(m[1], 10);
    return status >= 500 || status === 429;
}

// Goes up when a change of the queue begins and when it ends: a queue that was asked for before that is old
let queueChanges = 0;
export const queueChangeCount = () => queueChanges;
const changing = (change) => async (...args) => {
    queueChanges++;
    try { return await change(...args); } finally { queueChanges++; }
};

async function withOfflineFallback(onlineCall, offlineCall) {
    if (shouldUseOffline()) {
        return offlineCall();
    }

    try {
        return await onlineCall();
    } catch (error) {
        // Genuine network error (TypeError: Failed to fetch) or offline: flip to
        // offline mode and route through the offline handler.
        if (error.name === 'TypeError' || !navigator.onLine) {
            console.warn('[Offline API] Network error, using offline fallback');
            offlineStore.state.isOnline = false;
            return offlineCall();
        }
        // Transient server error (5xx/429): the server is reachable, so do NOT
        // flip to offline (the browser `online` event would never fire to
        // recover). Queue the write via the offline handler so it isn't lost,
        // then trigger a sync to retry it. Previously this rethrew and the write
        // vanished — local cache updated, server never told, nothing queued.
        if (isTransientServerError(error)) {
            console.warn('[Offline API] Transient server error, queuing write for retry:', error.message);
            const result = await offlineCall();
            window.dispatchEvent(new CustomEvent('offline-store-online'));
            return result;
        }
        throw error;
    }
}

/** Whether a stored song is among those that Browse's filters stand for, as the server decides it. */
function matchesFilters(song, filters) {
    return ['category', 'genre', 'artist', 'album'].every(field => {
        const wanted = filters[field];
        const name = field[0].toUpperCase() + field.slice(1);
        if (!wanted || wanted === (field === 'category' ? '[All Categories]' : `[All ${name}s]`)) return true;
        // A song without a tag is listed under this name
        return (song[field] || `[Unknown ${name}]`) === wanted;
    });
}

// =============================================================================
// Queue API (offline-aware)
// =============================================================================

/** The error of an action that needs a downloaded song and has none; it changed nothing. */
export const NONE_DOWNLOADED = 'None of these songs are downloaded';

/** Whether playing `songUuids` can work now: always when online, else one of them must be downloaded. */
export function canPlayAny(songUuids) {
    return !shouldUseOffline() || songUuids.some(uuid => offlineStore.state.offlineSongUuids.has(uuid));
}

/**
 * The queue in full, as `items`, for the server's answer to a change: it sends the order and the songs that
 * the change brought in, and the player has the others. If one is unknown here (another device added it) the
 * queue is read. Should that fail, the change is made all the same: the answer then has no `items`.
 */
async function withQueue({ items: _, ...result }) {
    if (result.error) return result;
    // A row made offline from a song without stored metadata is a uuid alone
    const known = new Map([...playerStore.state.queue, ...result.rows ?? []].filter(s => 'title' in s).map(s => [s.uuid, s]));
    if (result.order?.every(uuid => known.has(uuid))) {
        const used = new Set();
        result.items = result.order.map(uuid => {
            const row = known.get(uuid);
            return used.has(uuid) ? { ...row } : (used.add(uuid), row);
        });
        keepQueue(result);
        return result;
    }
    const list = await queue.list({ limit: 10000 }).catch(e => ({ error: e.message }));
    return list.error || list.fromCache ? result : { ...result, ...list };
}

const couldNotStore = (e) => console.error('Could not store the queue for offline use:', e);

/** Store the server's queue for offline use. Failing at that fails nothing else. */
export function keepQueue({ items, queueIndex, activeDeviceId, activeDeviceSeq, scaEnabled, playMode }) {
    return inTurn(() => offlineDb.saveQueueCache({ items, queueIndex, activeDeviceId, activeDeviceSeq, scaEnabled, playMode, lastSyncedAt: Date.now() }))
        .catch(couldNotStore);
}

/** Queue rows for `songUuids`; a song without stored metadata is its uuid alone, restored when online. */
async function rowsFor(songUuids) {
    const stored = await offlineDb.getSongsMetadata(songUuids);
    return songUuids.map((uuid, i) => stored[i]?.unavailable ? { uuid } : stored[i]);
}

// Changing the stored queue is read, change, write: one at a time, or a late write brings back what
// the one before it took out. (Playback saves its row beside whatever the user does.)
let queueTurn = Promise.resolve();
export function inTurn(change) {
    const turn = queueTurn.then(change);
    queueTurn = turn.catch(() => {});
    return turn;
}

/** Set fields of the stored queue, if there is one. */
const patchStoredQueue = (fields) => inTurn(async () => {
    const cached = await offlineDb.getQueueCache();
    if (cached) await offlineDb.saveQueueCache({ ...cached, ...fields });
});

// A position is a row number in the whole queue, from 0, here and on the server. The current row
// follows the server's rules: an insert at or above it, or a removal above it, moves it along.

/** The rows of [{position, uuid}] in the stored queue, by the server's rule: the row if it still holds that song, else the nearest one that does, else -1. */
function findRows(stored, wanted) {
    const taken = new Set();
    return wanted.map(({ position, uuid }) => {
        const fits = (row) => row >= 0 && row < stored.length && !taken.has(row) && (uuid === undefined || stored[row].uuid === uuid);
        let found = fits(position) ? position : -1;
        for (let away = 1; found < 0 && uuid !== undefined && away < stored.length + Math.abs(position); away++) {
            found = [position - away, position + away].find(fits) ?? -1;
        }
        taken.add(found);
        return found;
    });
}

/**
 * Change the queue offline: the stored copy, which may not exist yet, and with it the write for the next sync.
 * `change` gets the stored queue, as the changes before it left it, and returns the write's payload, or null if
 * there is nothing to do. The current row stays the current one unless `change` moves it.
 */
const changeOffline = (operation, change, opId) => inTurn(async () => {
    const cached = await offlineDb.getQueueCache() || { items: [], queueIndex: 0 };
    const was = cached.queueIndex, current = cached.items[was];
    const payload = change(cached);
    // The temp queue is never synced
    const queued = !!payload && !playerStore.state.tempQueueMode;
    if (payload) {
        const index = cached.items.indexOf(current);
        if (index >= 0 && cached.queueIndex === was) cached.queueIndex = index;
        cached.queueIndex = Math.max(0, Math.min(cached.queueIndex, cached.items.length - 1));
        await offlineDb.saveQueueChange(cached, queued ? { type: 'queue', operation, payload, opId } : null);
        if (queued) await refreshPendingWriteCount();
    }
    return { success: true, queued, items: cached.items, queueIndex: cached.queueIndex, queueLength: cached.items.length };
});

/** Change the queue: on the server, or, if it does not answer, offline and under the same number later. */
const changeQueue = changing((operation, payload, offlineCall) => {
    const opId = offlineDb.newOpId();
    return withOfflineFallback(async () => withQueue(await api.sync.change(opId, `queue.${operation}`, payload)), () => offlineCall(opId));
});

async function addOffline(songUuids, position = null, after = null, opId = undefined) {
    if (songUuids.length === 0) return { success: true, added: 0 };
    const rows = await rowsFor(songUuids);
    const result = await changeOffline('add', cached => {
        const [row] = after ? findRows(cached.items, [{ position: position - 1, uuid: after }]) : [-1];
        if (row >= 0) position = row + 1;
        cached.items.splice(position ?? cached.items.length, 0, ...rows);
        return { songUuids, position, after };
    }, opId);
    return { ...result, added: songUuids.length, rows };
}

async function replaceOffline(songUuids) {
    if (songUuids.length === 0) return { success: true, added: 0 };
    if (!canPlayAny(songUuids)) return { added: 0, error: NONE_DOWNLOADED };
    const rows = await rowsFor(songUuids);
    const result = await changeOffline('replace', cached => {
        cached.items = rows;
        cached.queueIndex = 0;
        return { songUuids };
    });
    return { ...result, added: songUuids.length, rows };
}

const addOrReplaceOffline = (songUuids, position, replace) =>
    replace ? replaceOffline(songUuids) : addOffline(songUuids, position);

/** The songs of a playlist as far as they are known here, also those that are not downloaded. */
async function playlistUuidsOffline(playlistId) {
    const stringId = String(playlistId);
    // Not on the server yet; the ID is no number
    if (stringId.startsWith('pending-')) {
        return await offlineDb.getSetting(`pending-playlist-songs:${stringId}`) || [];
    }
    const numericId = parseInt(stringId, 10);
    if (numericId === offlineStore.state.favoritesPlaylistId) {
        return [...await offlineDb.getFavorites()];
    }
    const downloaded = await offlineDb.getOfflinePlaylist(numericId);
    if (downloaded?.songUuids?.length > 0) return [...downloaded.songUuids];
    return ((await playlists.getSongs(playlistId)).items || []).map(s => s.uuid);
}

/** Songs in a new order, here and not on the server: the temporary queue, and the stored one offline. */
export function sortSongs(songs, sortBy, order) {
    const sorted = [...songs];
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
                    // Sort by disc then track number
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
    return sorted;
}

export const queue = {
    /**
     * Get queue - returns cached if offline
     */
    async list(options = {}) {
        if (shouldUseOffline()) {
            const cached = await inTurn(() => offlineDb.getQueueCache());
            if (cached) {
                return {
                    items: cached.items,
                    queueIndex: cached.queueIndex,
                    activeDeviceId: cached.activeDeviceId || null,
                    activeDeviceSeq: cached.activeDeviceSeq || 0,
                    scaEnabled: cached.scaEnabled,
                    playMode: cached.playMode
                };
            }
            // No cache available
            return { items: [], queueIndex: 0, activeDeviceId: null, activeDeviceSeq: 0, scaEnabled: false, playMode: 'sequential' };
        }

        // Online - fetch from server and cache
        try {
            const before = queueChanges, result = await api.queue.list(options);

            // D3: the backend returns errors in-band as {error: ...} (some with
            // items: []). Never overwrite a good offline cache with an error or a
            // malformed payload - only cache a well-formed items array.
            if (result && !result.error && Array.isArray(result.items) && queueChanges === before) {
                // C9: queue_list caps at `limit` and sets hasMore=true when it
                // truncated the queue. Caching a short prefix over a complete
                // cache strands the offline queue truncated if connectivity flips
                // before the caller's follow-up full list() lands. When the
                // response is truncated AND our existing cache is at least as
                // long, keep the existing items and only refresh the lightweight
                // playback state.
                await inTurn(async () => {
                    const existing = await offlineDb.getQueueCache();
                    const truncated = !!result.hasMore;
                    const keepExistingItems = truncated && existing?.items &&
                        existing.items.length >= result.items.length;

                    await offlineDb.saveQueueCache({
                        items: keepExistingItems ? existing.items : result.items,
                        queueIndex: result.queueIndex || 0,
                        // Store server's device info for conflict resolution
                        activeDeviceId: result.activeDeviceId || null,
                        activeDeviceSeq: result.activeDeviceSeq || 0,
                        scaEnabled: result.scaEnabled || false,
                        playMode: result.playMode || 'sequential',
                        lastSyncedAt: Date.now()
                    });
                }).catch(couldNotStore);
            }
            return result;
        } catch (error) {
            // No answer, or an error: the stored copy, marked, as it can be older than what is on screen
            const cached = await offlineDb.getQueueCache();
            if (cached) return { ...cached, fromCache: true };
            throw error;
        }
    },

    /**
     * Add songs to queue
     */
    async add(songUuids, position = null, after = null) {
        return changeQueue('add', { songUuids, position, after }, opId => addOffline(songUuids, position, after, opId));
    },

    /**
     * Remove rows: [{position, uuid}]
     */
    async remove(items) {
        return changeQueue('remove', { items },
            async (opId) => {
                let removed = 0;
                const result = await changeOffline('remove', cached => {
                    const positions = findRows(cached.items, items).filter(p => p >= 0);
                    removed = positions.length;
                    if (removed === 0) return null;
                    const payload = { positions, items: positions.map(position => ({ position, uuid: cached.items[position].uuid })) };
                    // For when the current row itself goes: the row that takes its place is current
                    cached.queueIndex -= positions.filter(p => p < cached.queueIndex).length;
                    cached.items = cached.items.filter((_, i) => !positions.includes(i));
                    return payload;
                }, opId);
                return { ...result, removed, skippedItems: items.length - removed };
            }
        );
    },

    /**
     * Clear queue
     */
    async clear() {
        return changeQueue('clear', {}, opId => changeOffline('clear', cached => { cached.items = []; return {}; }, opId));
    },

    /**
     * Set queue index
     * Records timestamp at call time so latent syncs don't overwrite newer positions.
     * `uuid` is the song in that row: a change of the queue may be on its way, and move it.
     */
    async setIndex(index, uuid) {
        // Get device ID and next sequence number for this update
        const deviceId = getDeviceId();
        const seq = getNextQueueSeq();

        // With the device's number, so that the sync can pass it to the server
        const offlineHandler = () => changeOffline('setIndex', cached => {
            const [row] = findRows(cached.items, [{ position: index, uuid }]);
            Object.assign(cached, { queueIndex: row >= 0 ? row : uuid ? cached.queueIndex : index, activeDeviceId: deviceId, activeDeviceSeq: seq });
            return { index: cached.queueIndex, uuid, deviceId, seq };
        });

        return withOfflineFallback(
            async () => {
                // Save to local cache FIRST - if app is suspended mid-request,
                // we still have the seq for comparison on resume
                await keepHere(() => patchStoredQueue({ queueIndex: index, activeDeviceId: deviceId, activeDeviceSeq: seq }));
                // Then send to server
                return await api.queue.setIndex(index, deviceId, seq, uuid);
            },
            offlineHandler
        );
    },

    /**
     * Reorder queue. `uuid`: the song in that row, which may have moved by the time it is this change's turn
     */
    async reorder(fromPos, toPos, uuid) {
        const offlineHandler = (opId) => changeOffline('reorder', cached => {
            const [from] = findRows(cached.items, [{ position: fromPos, uuid }]);
            if (from < 0) return null;
            const [row] = cached.items.splice(from, 1);
            cached.items.splice(toPos, 0, row);
            return { fromPos: from, toPos, uuid: row.uuid };
        }, opId);

        return changeQueue('reorder', { fromPos, toPos, uuid }, offlineHandler);
    },

    /**
     * Batch reorder queue - move multiple items to a target position. `uuids`: as in reorder()
     */
    async reorderBatch(fromPositions, toPosition, uuids) {
        const offlineHandler = (opId) => changeOffline('reorderBatch', cached => {
            const wanted = fromPositions.map((position, i) => ({ position, uuid: uuids[i] }));
            const found = findRows(cached.items, wanted).filter(p => p >= 0).sort((a, b) => a - b);
            if (found.length === 0) return null;
            const rows = found.map(p => cached.items[p]);
            const target = toPosition - found.filter(p => p < toPosition).length;
            cached.items = cached.items.filter((_, i) => !found.includes(i));
            cached.items.splice(target, 0, ...rows);
            return { fromPositions: found, toPosition, uuids: rows.map(s => s.uuid) };
        }, opId);

        return changeQueue('reorderBatch', { fromPositions, toPosition, uuids }, offlineHandler);
    },

    // The add...By calls: `replace` puts the songs in place of the whole queue, or changes nothing.
    // They all answer {added} and, unless nothing was added, the queue as list() does.

    /** Add songs by their uuids. */
    addSongs: changing(async (songUuids, replace = false) =>
        shouldUseOffline() ? addOrReplaceOffline(songUuids, null, replace) : withQueue(await api.queue.add(songUuids, null, replace))),

    /** Add a playlist's songs. */
    addByPlaylist: changing(async (playlistId, position = null, shuffle = false, replace = false) => {
        if (!shouldUseOffline()) return withQueue(await api.queue.addByPlaylist(playlistId, position, shuffle, replace));
        const uuids = await playlistUuidsOffline(playlistId);
        if (shuffle) {
            for (let i = uuids.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [uuids[i], uuids[j]] = [uuids[j], uuids[i]];
            }
        }
        return addOrReplaceOffline(uuids, position, replace);
    }),

    /**
     * Sort queue - handles offline mode with local sorting
     */
    sort: changing(async (sortBy = 'artist', order = 'asc') => {
        if (shouldUseOffline()) {
            // The new order itself is what is synced: the server sorts ties and missing values differently
            return changeOffline('order', cached => {
                // Of a song that is there twice the servers take the first row first, also in a random order
                const rows = new Map();
                for (const s of cached.items) rows.set(s.uuid, [...rows.get(s.uuid) ?? [], s]);
                cached.items = sortSongs(cached.items, sortBy, order).map(s => rows.get(s.uuid).shift());
                return cached.items.length > 0 ? { uuids: cached.items.map(s => s.uuid) } : null;
            });
        }

        return withQueue(await api.queue.sort(sortBy, order));
    }),

    /** Add the songs of a folder. */
    addByPath: changing(async (path, position = null, replace = false) => {
        if (!shouldUseOffline()) return withQueue(await api.queue.addByPath(path, position, replace));
        const folder = path.endsWith('/') ? path : path + '/';
        const matching = (await offlineDb.getAllSongMetadata())
            .filter(song => (song.filepath || '').startsWith(folder));
        return addOrReplaceOffline(matching.map(s => s.uuid), position, replace);
    }),

    /** Add the songs that match Browse's filters. */
    addByFilter: changing(async (filters, position = null, replace = false) => {
        if (!shouldUseOffline()) return withQueue(await api.queue.addByFilter(filters, position, replace));
        const matching = oneCopy((await offlineDb.getAllSongMetadata()).filter(song => matchesFilters(song, filters)),
            song => offlineStore.state.offlineSongUuids.has(song.uuid));
        return addOrReplaceOffline(matching.map(s => s.uuid), position, replace);
    }),

    // Save queue as playlist - offline aware
    async saveAsPlaylist(name, description = '', isPublic = false) {
        if (shouldUseOffline()) {
            const tempId = `pending-${Date.now()}`;

            // Get current queue songs - check temp queue first if in temp queue mode
            let songItems = [];
            if (playerStore.state.tempQueueMode) {
                // Get temp queue
                const { tempQueue } = await offlineDb.getTempQueueState();
                songItems = tempQueue?.items || [];
            } else {
                // Get regular queue from cache
                const cached = await offlineDb.getQueueCache();
                songItems = cached?.items || [];
            }

            // Extract UUIDs
            const songUuids = songItems.map(s => s.uuid).filter(Boolean);

            // CRITICAL: Ensure all song metadata is cached in songMetadata store
            // This enforces the invariant: if a song is in a playlist, its metadata must be cached
            for (const song of songItems) {
                if (song.uuid && song.title) {
                    await offlineDb.saveSongMetadata(song);
                }
            }

            // Queue the creation for later sync (include song UUIDs for batch add)
            const queued = await queueWrite('playlists', 'createFromQueue', {
                name, description, isPublic, tempId, songUuids
            });

            // Add to local playlists cache for optimistic UI
            const pendingPlaylist = {
                id: tempId,
                name,
                description,
                is_public: isPublic,
                song_count: songUuids.length,
                pending: true,
                created_at: new Date().toISOString()
            };

            const cachedPlaylists = await offlineDb.getSetting('playlists') || [];
            cachedPlaylists.unshift(pendingPlaylist);
            await offlineDb.saveSetting('playlists', cachedPlaylists);

            // Store song UUIDs for this pending playlist
            await offlineDb.saveSetting(`pending-playlist-songs:${tempId}`, songUuids);

            // Notify listeners that playlists changed
            notifyPlaylistsChanged();

            return { success: true, queued, id: tempId, name, ...pendingPlaylist };
        }
        // Online, temp-queue mode: the server queue still holds the synced
        // main queue (the temp queue is local-only), so queue_save_as_playlist
        // would snapshot the WRONG queue. Compose the playlist client-side
        // from the live temp queue instead.
        if (playerStore.state.tempQueueMode) {
            const uuids = (playerStore.state.queue || []).map(s => s?.uuid).filter(Boolean);
            const created = await playlists.create(name, description, isPublic);
            if (created.error) return created;
            if (uuids.length) {
                await playlists.addSongsBatch(created.id, uuids);
            }
            notifyPlaylistsChanged();
            return { ...created, name: created.name || name, song_count: uuids.length };
        }

        // Online - create and notify
        const result = await api.queue.saveAsPlaylist(name, description, isPublic);
        notifyPlaylistsChanged();
        return result;
    }
};

// =============================================================================
// Preferences API (offline-aware)
// =============================================================================

export const preferences = {
    /**
     * Get preferences - returns cached if offline
     */
    async get() {
        if (shouldUseOffline()) {
            const cached = await offlineDb.getSetting('preferences');
            return cached || {};
        }

        try {
            const result = await api.preferences.get();
            await offlineDb.saveSetting('preferences', result);
            return result;
        } catch (error) {
            const cached = await offlineDb.getSetting('preferences');
            if (cached) {
                return cached;
            }
            throw error;
        }
    },

    /**
     * Set preferences
     */
    async set(prefs) {
        // Always update local cache
        await keepHere(async () => {
            const current = await offlineDb.getSetting('preferences') || {};
            await offlineDb.saveSetting('preferences', { ...current, ...prefs });
        });

        if (shouldUseOffline()) {
            await queueWrite('preferences', 'set', prefs);
            return { success: true, queued: true };
        }

        return api.preferences.set(prefs);
    }
};

// =============================================================================
// EQ Presets API (offline-aware)
// =============================================================================

export const eqPresets = {
    /**
     * List EQ presets - returns cached if offline
     * Always returns {presets: [...]} format to match backend
     */
    async list() {
        if (shouldUseOffline()) {
            let cached = await offlineDb.getSetting('eqPresets');
            // Handle backward compatibility: old cache might be {presets: [...]} instead of [...]
            if (cached && cached.presets && Array.isArray(cached.presets)) {
                cached = cached.presets;
            }
            // Cache stores array directly, wrap in expected format
            return { presets: cached || [] };
        }

        try {
            const result = await api.eqPresets.list();
            // Store just the array for simpler cache management
            await offlineDb.saveSetting('eqPresets', result.presets || []);
            return result;
        } catch (error) {
            let cached = await offlineDb.getSetting('eqPresets');
            // Handle backward compatibility
            if (cached && cached.presets && Array.isArray(cached.presets)) {
                cached = cached.presets;
            }
            if (cached) {
                return { presets: cached };
            }
            throw error;
        }
    },

    /**
     * Save EQ preset
     */
    async save(preset) {
        // Deep clone to strip any reactive proxies (IndexedDB can't clone them)
        preset = JSON.parse(JSON.stringify(preset));

        // Keep track of original UUID for sync (null for new presets)
        const originalUuid = preset.uuid;

        // Update local cache (stored as array)
        // Handle backward compatibility: old cache might be {presets: [...]} instead of [...]
        let cached = await offlineDb.getSetting('eqPresets') || [];
        if (cached.presets && Array.isArray(cached.presets)) {
            cached = cached.presets;
        }
        const index = preset.uuid ? cached.findIndex(p => p.uuid === preset.uuid) : -1;
        if (index >= 0) {
            cached[index] = { ...cached[index], ...preset };
        } else {
            // For new presets, generate a temporary UUID for local cache
            // The real UUID comes from the server response
            if (!preset.uuid) {
                preset = { ...preset, uuid: 'temp-' + Date.now() };
            }
            cached.push(preset);
        }
        await keepHere(() => offlineDb.saveSetting('eqPresets', cached));

        if (shouldUseOffline()) {
            // C13: a preset created offline gets a `temp-` UUID that only exists in
            // the local cache - the server never sees it. If the user edits that
            // still-unsynced preset again, queueing a SECOND save keyed on the temp
            // UUID would tell the server to update a preset that doesn't exist yet
            // (-> "Preset not found" / lost edit / duplicate). Instead, find the
            // original pending create (tagged with this temp UUID) and merge the new
            // name/bands into it, keeping uuid null so sync still creates one preset.
            if (typeof originalUuid === 'string' && originalUuid.startsWith('temp-')) {
                const pendingWrites = await offlineDb.getPendingWrites();
                const existingWrite = pendingWrites.find(w =>
                    w.type === 'eqPresets' && w.operation === 'save' &&
                    w.payload && w.payload.tempUuid === originalUuid
                );
                if (existingWrite) {
                    await offlineDb.updatePendingWritePayload(existingWrite.id, {
                        name: preset.name,
                        bands: preset.bands,
                        uuid: null
                    });
                    return { success: true, queued: true, uuid: preset.uuid };
                }
                // No pending create found (already synced, or queued before this
                // fix) - fall through and queue a normal save.
            }

            // Queue with original UUID (null for new presets) so server creates new.
            // Tag brand-new presets with their temp UUID so a later offline edit can
            // find and merge into this write instead of queueing a second one.
            const payload = { ...preset, uuid: originalUuid };
            if (!originalUuid && typeof preset.uuid === 'string' && preset.uuid.startsWith('temp-')) {
                payload.tempUuid = preset.uuid;
            }
            await queueWrite('eqPresets', 'save', payload);
            return { success: true, queued: true, uuid: preset.uuid };
        }

        const result = await api.eqPresets.save({ ...preset, uuid: originalUuid });

        // Update cache with real UUID from server
        if (result.uuid && preset.uuid !== result.uuid) {
            const updatedCache = await offlineDb.getSetting('eqPresets') || [];
            const tempIndex = updatedCache.findIndex(p => p.uuid === preset.uuid);
            if (tempIndex >= 0) {
                updatedCache[tempIndex].uuid = result.uuid;
                await keepHere(() => offlineDb.saveSetting('eqPresets', updatedCache));
            }
        }

        return result;
    },

    /**
     * Delete EQ preset
     */
    async delete(uuid) {
        // Update local cache (stored as array)
        // Handle backward compatibility: old cache might be {presets: [...]} instead of [...]
        let cached = await offlineDb.getSetting('eqPresets') || [];
        if (cached.presets && Array.isArray(cached.presets)) {
            cached = cached.presets;
        }
        const filtered = cached.filter(p => p.uuid !== uuid);
        await keepHere(() => offlineDb.saveSetting('eqPresets', filtered));

        if (shouldUseOffline()) {
            await queueWrite('eqPresets', 'delete', { uuid });
            return { success: true, queued: true };
        }

        return api.eqPresets.delete(uuid);
    }
};

// =============================================================================
// Playlists API (offline-aware for favorites)
// =============================================================================

// Memory cache for playlists list to avoid duplicate fetches
let playlistsListCache = null;
let playlistsListCacheTime = 0;
const PLAYLISTS_CACHE_TTL = 30000; // 30 seconds

/**
 * Invalidate the playlists list memory cache.
 * Call this after operations that modify playlists (e.g., deletion).
 */
export function invalidatePlaylistsCache() {
    playlistsListCache = null;
    playlistsListCacheTime = 0;
}

/**
 * Notify that playlists have changed (created, deleted, modified).
 * Dispatches a custom event that the playlists page can listen for.
 */
export function notifyPlaylistsChanged() {
    invalidatePlaylistsCache();
    window.dispatchEvent(new CustomEvent('playlists-changed'));
}

// Favorites cache state to prevent duplicate fetches
let favoritesCacheInProgress = false;
let favoritesCacheTime = 0;
const FAVORITES_CACHE_TTL = 60000; // 1 minute

export const playlists = {
    /**
     * List playlists
     */
    async list(forceRefresh = false) {
        // In work-offline mode, only return cached data (no network)
        if (shouldUseOffline()) {
            const cached = await offlineDb.getSetting('playlists');
            return { items: cached || [] };
        }

        // Return memory cache if fresh (avoids duplicate fetches)
        const now = Date.now();
        if (!forceRefresh && playlistsListCache && (now - playlistsListCacheTime) < PLAYLISTS_CACHE_TTL) {
            return { items: playlistsListCache };
        }

        // Online - fetch and cache
        try {
            const result = await api.playlists.list();

            // D3: the backend returns errors in-band as {error: ...} (sometimes
            // with items: []). Don't overwrite a good offline cache with an empty
            // list derived from an error response - fall back to cache instead.
            if (result && result.error) {
                console.warn('[Offline API] Playlists list returned error, using cache:', result.error);
                const cached = await offlineDb.getSetting('playlists');
                return { items: cached || [] };
            }

            // Handle different response formats (array or object with playlists/items)
            const playlistArray = Array.isArray(result) ? result :
                (result.playlists || result.items || []);

            // Update memory cache
            playlistsListCache = playlistArray;
            playlistsListCacheTime = now;

            // Cache playlist list for offline use (store the array)
            await offlineDb.saveSetting('playlists', playlistArray);

            // Find and cache favorites playlist
            const favorites = playlistArray.find(p => p.name === FAVORITES_PLAYLIST_NAME);
            if (favorites) {
                await setFavoritesPlaylistId(favorites.id);
                // Cache favorites songs in background (don't block list loading)
                this.cacheFavorites(favorites.id);
            }

            return { items: playlistArray };
        } catch (error) {
            // Network error - fall back to cache
            console.warn('[Offline API] Failed to fetch playlists, using cache:', error);
            const cached = await offlineDb.getSetting('playlists');
            return { items: cached || [] };
        }
    },

    /**
     * Cache favorites songs to IndexedDB
     */
    async cacheFavorites(playlistId) {
        // Skip if already in progress or recently cached
        const now = Date.now();
        if (favoritesCacheInProgress || (now - favoritesCacheTime) < FAVORITES_CACHE_TTL) {
            return;
        }

        favoritesCacheInProgress = true;
        try {
            // Fetch all favorites using batched requests
            const uuids = [];
            let cursor = null;
            const batchSize = 500;

            do {
                const result = await api.playlists.getSongs(playlistId, { cursor, limit: batchSize });
                const items = Array.isArray(result) ? result : (result.items || result.songs || []);
                uuids.push(...items.map(s => s.uuid));
                cursor = result.nextCursor;
            } while (cursor);

            await offlineDb.setFavorites(uuids);
            setFavorites(uuids);
            favoritesCacheTime = now;
        } catch (error) {
            console.error('[Offline API] Failed to cache favorites:', error);
        } finally {
            favoritesCacheInProgress = false;
        }
    },

    /**
     * Get songs in a playlist
     */
    async getSongs(playlistId, options = {}) {
        const stringId = String(playlistId);

        if (shouldUseOffline()) {
            // Check if this is a pending playlist (created offline)
            if (stringId.startsWith('pending-')) {
                const key = `pending-playlist-songs:${stringId}`;
                const songUuids = await offlineDb.getSetting(key) || [];
                const metadata = await offlineDb.getSongsMetadata(songUuids);
                return {
                    items: metadata,
                    totalCount: metadata.length,
                    hasMore: false
                };
            }

            // Convert ID to number for IndexedDB lookup (URL params are strings)
            const numericId = typeof playlistId === 'string' ? parseInt(playlistId, 10) : playlistId;

            // Check if this is the Favorites playlist
            const favoritesId = offlineStore.state.favoritesPlaylistId;
            if (numericId === favoritesId) {
                // Get favorites UUIDs and their metadata
                const favoriteUuids = await offlineDb.getFavorites();
                const uuidArray = Array.from(favoriteUuids);
                const metadata = await offlineDb.getSongsMetadata(uuidArray);
                return {
                    items: metadata,
                    totalCount: metadata.length,
                    hasMore: false
                };
            }

            // Check if this is an offline (downloaded) playlist
            const offlinePlaylist = await offlineDb.getOfflinePlaylist(numericId);
            if (offlinePlaylist) {
                // Return metadata for offline songs in expected format
                const metadata = await offlineDb.getSongsMetadata(offlinePlaylist.songUuids);
                return {
                    items: metadata,
                    totalCount: metadata.length,
                    hasMore: false
                };
            }

            // Check for cached playlist songs (any playlist viewed while online)
            const cacheKey = `playlist-songs:${stringId}`;
            const cachedSongs = await offlineDb.getSetting(cacheKey);
            if (cachedSongs) {
                return {
                    items: cachedSongs,
                    totalCount: cachedSongs.length,
                    hasMore: false
                };
            }

            return { items: [], totalCount: 0, hasMore: false };
        }

        // Online - fetch and cache for offline viewing
        const result = await api.playlists.getSongs(playlistId, options);

        // Cache playlist songs for offline viewing (if no cursor - complete list)
        // Only cache if we got a full batch (no pagination)
        if (!options.cursor && result.items && result.items.length > 0) {
            const cacheKey = `playlist-songs:${stringId}`;
            await offlineDb.saveSetting(cacheKey, result.items);
        }

        return result;
    },

    /**
     * Add song to playlist (with favorites and offline playlist support)
     */
    async addSong(playlistId, songUuid) {
        const stringId = String(playlistId);
        const favoritesId = offlineStore.state.favoritesPlaylistId;

        // Helper to get song metadata, checking queue cache as fallback
        const getSongMetadataWithQueueFallback = async (uuid) => {
            const [metadata] = await offlineDb.getSongsMetadata([uuid]);
            if (metadata && !metadata.unavailable) {
                return metadata;
            }
            // Check queue cache for full metadata
            const queueCache = await offlineDb.getQueueCache();
            const queueSong = queueCache?.items?.find(s => s.uuid === uuid);
            if (queueSong && queueSong.title) {
                // Save to songMetadata store for future lookups
                await offlineDb.saveSongMetadata(queueSong);
                return queueSong;
            }
            return metadata;  // Return original (may be unavailable placeholder)
        };

        // Handle pending playlists separately (they have non-numeric IDs like 'pending-123')
        if (stringId.startsWith('pending-')) {
            const key = `pending-playlist-songs:${stringId}`;
            const existing = await offlineDb.getSetting(key) || [];
            // Duplicates are allowed: always append this copy.
            existing.push(songUuid);
            await offlineDb.saveSetting(key, existing);

            // Update playlist-songs cache (optimistic UI)
            await updatePlaylistSongsCache(playlistId, async songs => {
                const metadata = await getSongMetadataWithQueueFallback(songUuid);
                if (metadata) {
                    songs.push(metadata);
                }
                return songs;
            });
            await updatePlaylistSongCount(playlistId, 1);

            if (shouldUseOffline()) {
                await queueWrite('playlists', 'addSong', { playlistId, songUuid });
                await computeOfflineFilterSets();
                notifyPlaylistsChanged();
                return { success: true, queued: true };
            }
            await queueWrite('playlists', 'addSong', { playlistId, songUuid });
            notifyPlaylistsChanged();
            return { success: true, queued: true };
        }

        const numericId = typeof playlistId === 'string' ? parseInt(playlistId, 10) : playlistId;

        await keepHere(async () => {
            // Update local cache based on playlist type
            if (numericId === favoritesId) {
                await offlineDb.addFavorite(songUuid);
            } else {
                // Update offline playlist cache if exists
                const offlinePlaylist = await offlineDb.getOfflinePlaylist(numericId);
                if (offlinePlaylist) {
                    if (!offlinePlaylist.songUuids.includes(songUuid)) {
                        offlinePlaylist.songUuids.push(songUuid);
                        await offlineDb.saveOfflinePlaylist(offlinePlaylist);
                    }
                }

                // Update playlist-songs cache (optimistic UI)
                await updatePlaylistSongsCache(playlistId, async songs => {
                    // Duplicates are allowed: always append this copy.
                    const metadata = await getSongMetadataWithQueueFallback(songUuid);
                    if (metadata) {
                        songs.push(metadata);
                    }
                    return songs;
                });
                await updatePlaylistSongCount(playlistId, 1);
            }
        });
        if (numericId === favoritesId) addFavorite(songUuid);

        if (shouldUseOffline()) {
            await queueWrite('playlists', 'addSong', { playlistId, songUuid });
            await computeOfflineFilterSets();
            notifyPlaylistsChanged();
            return { success: true, queued: true };
        }

        const result = await api.playlists.addSong(playlistId, songUuid);
        notifyPlaylistsChanged();
        return result;
    },

    /**
     * Remove song from playlist (with favorites and offline playlist support)
     */
    async removeSong(playlistId, songUuid, index = undefined) {
        const stringId = String(playlistId);
        const favoritesId = offlineStore.state.favoritesPlaylistId;

        // Duplicate-safe: when an index (0-based rank in position order) is
        // given, remove exactly that one copy; otherwise remove every copy of
        // the uuid (legacy). `index` is carried into the queued write so an
        // offline replay removes the same single copy on the server.
        const removeOneByIndex = (arr) => index != null && index >= 0 && index < arr.length;
        const filterSongs = (songs) => removeOneByIndex(songs)
            ? songs.filter((_, i) => i !== index)
            : songs.filter(s => s.uuid !== songUuid);
        const filterUuids = (uuids) => removeOneByIndex(uuids)
            ? uuids.filter((_, i) => i !== index)
            : uuids.filter(u => u !== songUuid);

        // Handle pending playlists separately (they have non-numeric IDs like 'pending-123')
        if (stringId.startsWith('pending-')) {
            const key = `pending-playlist-songs:${stringId}`;
            const existing = await offlineDb.getSetting(key) || [];
            await offlineDb.saveSetting(key, filterUuids(existing));

            // Update playlist-songs cache (optimistic UI)
            await updatePlaylistSongsCache(playlistId, songs => filterSongs(songs));
            await updatePlaylistSongCount(playlistId, -1);

            if (shouldUseOffline()) {
                await queueWrite('playlists', 'removeSong', { playlistId, songUuid, index });
                await computeOfflineFilterSets();
                notifyPlaylistsChanged();
                return { success: true, queued: true };
            }
            await queueWrite('playlists', 'removeSong', { playlistId, songUuid, index });
            notifyPlaylistsChanged();
            return { success: true, queued: true };
        }

        const numericId = typeof playlistId === 'string' ? parseInt(playlistId, 10) : playlistId;

        await keepHere(async () => {
            // Update local cache based on playlist type
            if (numericId === favoritesId) {
                await offlineDb.removeFavorite(songUuid);
            } else {
                // Update offline playlist cache if exists
                const offlinePlaylist = await offlineDb.getOfflinePlaylist(numericId);
                if (offlinePlaylist) {
                    offlinePlaylist.songUuids = filterUuids(offlinePlaylist.songUuids);
                    await offlineDb.saveOfflinePlaylist(offlinePlaylist);
                }

                // Update playlist-songs cache (optimistic UI)
                await updatePlaylistSongsCache(playlistId, songs => filterSongs(songs));
                await updatePlaylistSongCount(playlistId, -1);
            }
        });
        if (numericId === favoritesId) removeFavorite(songUuid);

        if (shouldUseOffline()) {
            await queueWrite('playlists', 'removeSong', { playlistId, songUuid, index });
            await computeOfflineFilterSets();
            notifyPlaylistsChanged();
            return { success: true, queued: true };
        }

        const result = await api.playlists.removeSong(playlistId, songUuid, index);
        notifyPlaylistsChanged();
        return result;
    },

    /**
     * Remove multiple songs from playlist (batch, with offline playlist support)
     */
    async removeSongs(playlistId, songUuids, indices = undefined) {
        const stringId = String(playlistId);
        const favoritesId = offlineStore.state.favoritesPlaylistId;

        // Duplicate-safe: when `indices` (0-based ranks in position order) are
        // given, remove exactly those rows; otherwise remove every copy of each
        // uuid (legacy). `indices` is carried into the queued write so an
        // offline replay removes the same copies on the server.
        const indexSet = Array.isArray(indices) ? new Set(indices) : null;
        const uuidSet = new Set(songUuids);
        const filterSongs = (songs) => indexSet
            ? songs.filter((_, i) => !indexSet.has(i))
            : songs.filter(s => !uuidSet.has(s.uuid));
        const filterUuids = (uuids) => indexSet
            ? uuids.filter((_, i) => !indexSet.has(i))
            : uuids.filter(u => !uuidSet.has(u));

        // Handle pending playlists separately (they have non-numeric IDs like 'pending-123')
        if (stringId.startsWith('pending-')) {
            // Update pending playlist songs cache
            const key = `pending-playlist-songs:${stringId}`;
            const existing = await offlineDb.getSetting(key) || [];
            await offlineDb.saveSetting(key, filterUuids(existing));

            // Update playlist-songs cache (optimistic UI)
            await updatePlaylistSongsCache(playlistId, songs => filterSongs(songs));
            await updatePlaylistSongCount(playlistId, -songUuids.length);

            if (shouldUseOffline()) {
                await queueWrite('playlists', 'removeSongs', { playlistId, songUuids, indices });
                await computeOfflineFilterSets();
                notifyPlaylistsChanged();
                return { success: true, queued: true, removed: songUuids.length };
            }
            // If online but pending playlist, still queue (playlist will sync first)
            await queueWrite('playlists', 'removeSongs', { playlistId, songUuids, indices });
            notifyPlaylistsChanged();
            return { success: true, queued: true, removed: songUuids.length };
        }

        const numericId = parseInt(playlistId, 10);
        if (isNaN(numericId)) {
            console.error('[Offline API] Invalid playlist ID:', playlistId);
            return { success: false, error: 'Invalid playlist ID' };
        }

        await keepHere(async () => {
            // Update local cache based on playlist type
            if (numericId === favoritesId) {
                for (const uuid of songUuids) {
                    await offlineDb.removeFavorite(uuid);
                }
            } else {
                // Update offline playlist cache if exists
                const offlinePlaylist = await offlineDb.getOfflinePlaylist(numericId);
                if (offlinePlaylist) {
                    offlinePlaylist.songUuids = filterUuids(offlinePlaylist.songUuids);
                    await offlineDb.saveOfflinePlaylist(offlinePlaylist);
                }

                // Update playlist-songs cache (optimistic UI)
                await updatePlaylistSongsCache(playlistId, songs => filterSongs(songs));
                await updatePlaylistSongCount(playlistId, -songUuids.length);
            }
        });
        if (numericId === favoritesId) songUuids.forEach(uuid => removeFavorite(uuid));

        if (shouldUseOffline()) {
            // Queue as batch operation for sync
            await queueWrite('playlists', 'removeSongs', { playlistId, songUuids, indices });
            await computeOfflineFilterSets();
            notifyPlaylistsChanged();
            return { success: true, queued: true, removed: songUuids.length };
        }

        // Online - remove songs and notify
        const result = await api.playlists.removeSongs(playlistId, songUuids, indices);
        notifyPlaylistsChanged();
        return result;
    },

    /**
     * Get public playlists - returns cached if offline
     */
    async public(options = {}) {
        if (shouldUseOffline()) {
            const cached = await offlineDb.getSetting('publicPlaylists');
            return { items: cached || [], hasMore: false };
        }

        try {
            const result = await api.playlists.public(options);
            // Cache first page of public playlists for offline
            if (!options.cursor) {
                await offlineDb.saveSetting('publicPlaylists', result.items || []);
            }
            return result;
        } catch (error) {
            console.warn('[Offline API] Failed to fetch public playlists, using cache:', error);
            const cached = await offlineDb.getSetting('publicPlaylists');
            return { items: cached || [], hasMore: false };
        }
    },

    /**
     * Sort playlist songs - handles offline mode with local sorting
     */
    async sort(playlistId, sortBy, order = 'asc') {
        const stringId = String(playlistId);

        // Helper to perform local sort
        const performLocalSort = (items) => {
            const sorted = [...items];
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
            return sorted;
        };

        // Handle pending playlists separately (they have non-numeric IDs like 'pending-123')
        if (stringId.startsWith('pending-')) {
            const result = await this.getSongs(playlistId);
            if (!result.items || result.items.length === 0) {
                return { success: false, reason: 'No songs to sort' };
            }

            const sorted = performLocalSort(result.items);
            const sortedUuids = sorted.map(s => s.uuid);

            // Update pending playlist songs cache
            const key = `pending-playlist-songs:${stringId}`;
            await offlineDb.saveSetting(key, sortedUuids);

            // Update playlist-songs cache (optimistic UI)
            await updatePlaylistSongsCache(playlistId, () => sorted);

            // Queue for sync when back online
            await queueWrite('playlists', 'sort', { playlistId, sortBy, order });
            return { success: true, queued: true };
        }

        if (shouldUseOffline()) {
            const numericId = typeof playlistId === 'string' ? parseInt(playlistId, 10) : playlistId;
            const favoritesId = offlineStore.state.favoritesPlaylistId;

            // Get the playlist songs to sort
            const result = await this.getSongs(playlistId);
            if (!result.items || result.items.length === 0) {
                return { success: false, reason: 'No songs to sort' };
            }

            const sorted = performLocalSort(result.items);

            // Save sorted order back to cache
            if (numericId === favoritesId) {
                // For favorites, update the favorites list order
                const sortedUuids = sorted.map(s => s.uuid);
                await offlineDb.setFavorites(sortedUuids);
                setFavorites(sortedUuids);
            } else {
                // For offline playlists, update the cached song order
                const offlinePlaylist = await offlineDb.getOfflinePlaylist(numericId);
                if (offlinePlaylist) {
                    offlinePlaylist.songUuids = sorted.map(s => s.uuid);
                    await offlineDb.saveOfflinePlaylist(offlinePlaylist);
                }

                // Update playlist-songs cache (optimistic UI)
                await updatePlaylistSongsCache(playlistId, () => sorted);
            }

            // Queue for sync when back online
            await queueWrite('playlists', 'sort', { playlistId, sortBy, order });
            return { success: true, queued: true };
        }

        return api.playlists.sort(playlistId, sortBy, order);
    },

    /**
     * Reorder playlist songs - handles offline mode
     */
    async reorder(playlistId, positions) {
        const stringId = String(playlistId);

        // positions is an array of {uuid, position} - extract uuids in order
        const orderedUuids = [...positions]
            .sort((a, b) => a.position - b.position)
            .map(p => p.uuid);

        // Handle pending playlists separately (they have non-numeric IDs like 'pending-123')
        if (stringId.startsWith('pending-')) {
            // Update pending playlist songs cache with new order
            const key = `pending-playlist-songs:${stringId}`;
            await offlineDb.saveSetting(key, orderedUuids);

            // Update playlist-songs cache (optimistic UI)
            const uuidOrder = new Map(orderedUuids.map((uuid, idx) => [uuid, idx]));
            await updatePlaylistSongsCache(playlistId, songs =>
                [...songs].sort((a, b) =>
                    (uuidOrder.get(a.uuid) ?? 999999) - (uuidOrder.get(b.uuid) ?? 999999)
                )
            );

            if (shouldUseOffline()) {
                await queueWrite('playlists', 'reorder', { playlistId, positions });
                return { success: true, queued: true };
            }
            // If online but pending playlist, still queue (playlist will sync first)
            await queueWrite('playlists', 'reorder', { playlistId, positions });
            return { success: true, queued: true };
        }

        if (shouldUseOffline()) {
            const numericId = typeof playlistId === 'string' ? parseInt(playlistId, 10) : playlistId;
            const favoritesId = offlineStore.state.favoritesPlaylistId;

            // Update cache based on playlist type
            if (numericId === favoritesId) {
                await offlineDb.setFavorites(orderedUuids);
                setFavorites(orderedUuids);
            } else {
                const offlinePlaylist = await offlineDb.getOfflinePlaylist(numericId);
                if (offlinePlaylist) {
                    offlinePlaylist.songUuids = orderedUuids;
                    await offlineDb.saveOfflinePlaylist(offlinePlaylist);
                }

                // Update playlist-songs cache (optimistic UI)
                const uuidOrder = new Map(orderedUuids.map((uuid, idx) => [uuid, idx]));
                await updatePlaylistSongsCache(playlistId, songs =>
                    [...songs].sort((a, b) =>
                        (uuidOrder.get(a.uuid) ?? 999999) - (uuidOrder.get(b.uuid) ?? 999999)
                    )
                );
            }

            // Queue for sync when back online
            await queueWrite('playlists', 'reorder', { playlistId, positions });
            return { success: true, queued: true };
        }

        return api.playlists.reorder(playlistId, positions);
    },

    /**
     * Delete playlist - handles offline mode
     */
    async delete(playlistId) {
        const stringId = String(playlistId);
        const isPending = stringId.startsWith('pending-');
        const numericId = isPending ? null : (typeof playlistId === 'string' ? parseInt(playlistId, 10) : playlistId);

        await keepHere(async () => {
            // Update local playlists list cache (handle both numeric and string IDs)
            const cached = await offlineDb.getSetting('playlists');
            if (cached) {
                const filtered = cached.filter(p =>
                    String(p.id) !== stringId && (!numericId || p.id !== numericId)
                );
                await offlineDb.saveSetting('playlists', filtered);
            }

            // Remove offline playlist data if exists (only for non-pending playlists)
            if (numericId && !isNaN(numericId)) {
                await offlineDb.deleteOfflinePlaylist(numericId);
            }

            // Clear playlist-songs cache
            await offlineDb.saveSetting(`playlist-songs:${stringId}`, null);

            // Clear pending playlist songs if this was a pending playlist
            if (isPending) {
                await offlineDb.saveSetting(`pending-playlist-songs:${stringId}`, null);
            }
        });

        if (shouldUseOffline()) {
            // Don't queue delete for pending playlists (they don't exist on server yet)
            if (!isPending) {
                await queueWrite('playlists', 'delete', { playlistId });
            }
            // Notify listeners that playlists changed
            notifyPlaylistsChanged();
            return { success: true, queued: !isPending };
        }

        // Online - delete and notify
        const result = await api.playlists.delete(playlistId);
        notifyPlaylistsChanged();
        return result;
    },

    /**
     * Add multiple songs to playlist (batch, with offline support)
     * @param {number|string} playlistId
     * @param {string[]} songUuids
     * @param {number|object|null} batchSizeOrSongObjects - Batch size for online, or song objects for metadata caching
     * @param {Function|null} onProgress - Progress callback (online only)
     */
    async addSongsBatch(playlistId, songUuids, batchSizeOrSongObjects = null, onProgress = null) {
        // Handle legacy songObjects parameter (when 3rd param is an array of objects)
        const songObjects = Array.isArray(batchSizeOrSongObjects) ? batchSizeOrSongObjects : null;
        const batchSize = typeof batchSizeOrSongObjects === 'number' ? batchSizeOrSongObjects : 500;
        // Cache metadata for provided songs upfront (before any other logic)
        // This ensures metadata is available even when adding to existing playlists while offline
        if (songObjects && songObjects.length > 0) {
            for (const song of songObjects) {
                if (song && song.uuid && song.title) {
                    await offlineDb.saveSongMetadata(song);
                }
            }
        }

        const stringId = String(playlistId);
        const numericId = typeof playlistId === 'string' ? parseInt(playlistId, 10) : playlistId;
        const favoritesId = offlineStore.state.favoritesPlaylistId;

        // Helper to get song metadata with queue cache fallback
        const getMetadataWithQueueFallback = async (uuids) => {
            const metadata = await offlineDb.getSongsMetadata(uuids);
            const queueCache = await offlineDb.getQueueCache();
            const queueMap = new Map((queueCache?.items || []).map(s => [s.uuid, s]));

            const results = [];
            for (const m of metadata) {
                if (m.unavailable) {
                    // Check queue cache for full metadata
                    const queueSong = queueMap.get(m.uuid);
                    if (queueSong && queueSong.title) {
                        // Save to songMetadata store for future lookups
                        await offlineDb.saveSongMetadata(queueSong);
                        results.push(queueSong);
                        continue;
                    }
                }
                results.push(m);
            }
            return results;
        };

        await keepHere(async () => {
            // Update local cache based on playlist type
            if (numericId === favoritesId) {
                for (const uuid of songUuids) {
                    await offlineDb.addFavorite(uuid);
                }
            } else if (stringId.startsWith('pending-')) {
                // Pending playlist created offline - store songs in settings cache
                const key = `pending-playlist-songs:${stringId}`;
                const existing = await offlineDb.getSetting(key) || [];
                // Duplicates are allowed: append every uuid in the batch, in order.
                await offlineDb.saveSetting(key, [...existing, ...songUuids]);

                // Ensure metadata is cached for the added songs (check queue cache)
                const queueCache = await offlineDb.getQueueCache();
                const queueMap = new Map((queueCache?.items || []).map(s => [s.uuid, s]));
                for (const uuid of songUuids) {
                    const queueSong = queueMap.get(uuid);
                    if (queueSong && queueSong.title) {
                        await offlineDb.saveSongMetadata(queueSong);
                    }
                }

                // Update song count in cached playlists list
                const cached = await offlineDb.getSetting('playlists') || [];
                const playlistIndex = cached.findIndex(p => p.id === stringId);
                if (playlistIndex >= 0) {
                    cached[playlistIndex].song_count = (cached[playlistIndex].song_count || 0) + songUuids.length;
                    await offlineDb.saveSetting('playlists', cached);
                }
            } else {
                // Update offline playlist cache if exists
                const offlinePlaylist = await offlineDb.getOfflinePlaylist(numericId);
                if (offlinePlaylist) {
                    for (const uuid of songUuids) {
                        if (!offlinePlaylist.songUuids.includes(uuid)) {
                            offlinePlaylist.songUuids.push(uuid);
                        }
                    }
                    await offlineDb.saveOfflinePlaylist(offlinePlaylist);
                }

                // Update playlist-songs cache (optimistic UI). Duplicates are
                // allowed: append one row per uuid in the batch, in order.
                // getMetadataWithQueueFallback dedups by uuid, so map the resolved
                // metadata back over the (possibly repeating) input order.
                await updatePlaylistSongsCache(playlistId, async songs => {
                    const metadata = await getMetadataWithQueueFallback(songUuids);
                    const byUuid = new Map(metadata.map(m => [m.uuid, m]));
                    for (const uuid of songUuids) {
                        const m = byUuid.get(uuid);
                        if (m) songs.push(m);
                    }
                    return songs;
                });
                if (songUuids.length > 0) {
                    await updatePlaylistSongCount(playlistId, songUuids.length);
                }
            }
        });
        if (numericId === favoritesId) songUuids.forEach(uuid => addFavorite(uuid));

        if (shouldUseOffline()) {
            // Queue as batch operation for sync
            await queueWrite('playlists', 'addSongsBatch', { playlistId, songUuids });
            // Refresh filter sets so songs appear in browse
            await computeOfflineFilterSets();
            // Notify so playlist counts update
            notifyPlaylistsChanged();
            return { success: true, queued: true, added: songUuids.length };
        }

        // Online - add songs with batching and progress
        const result = await api.playlists.addSongsBatch(playlistId, songUuids, batchSize, onProgress);
        notifyPlaylistsChanged();
        return result;
    },

    // Create playlist - offline aware with optimistic UI
    async create(name, description = '', isPublic = false) {
        if (shouldUseOffline()) {
            const tempId = `pending-${Date.now()}`;
            // Queue the creation for later sync
            await queueWrite('playlists', 'create', { name, description, isPublic, tempId });

            // Add to local playlists cache for optimistic UI
            const pendingPlaylist = {
                id: tempId,
                name,
                description,
                is_public: isPublic,
                song_count: 0,
                pending: true,  // Mark as pending sync
                created_at: new Date().toISOString()
            };

            // Update cached playlists list
            const cached = await offlineDb.getSetting('playlists') || [];
            cached.unshift(pendingPlaylist);  // Add to start of list
            await offlineDb.saveSetting('playlists', cached);

            // Initialize empty songs cache for the new playlist
            await offlineDb.saveSetting(`pending-playlist-songs:${tempId}`, []);

            // Notify listeners that playlists changed
            notifyPlaylistsChanged();

            return { success: true, queued: true, id: tempId, name, ...pendingPlaylist };
        }
        // Online - create and notify
        const result = await api.playlists.create(name, description, isPublic);
        notifyPlaylistsChanged();
        return result;
    },

    // Pass through other playlist methods
    update: api.playlists.update,
    share: api.playlists.share,
    shareToken: (id) => api.playlists.shareToken(id),
    byToken: api.playlists.byToken,
    // Share views are online-only, like byToken; no offline cache layer.
    getSongsByToken: api.playlists.getSongsByToken,
    renewSig: api.playlists.renewSig,
    clone: api.playlists.clone
};

// =============================================================================
// Playback API (offline-aware)
// =============================================================================

export const playback = {
    /**
     * Get playback state
     */
    async getState() {
        if (shouldUseOffline()) {
            const cached = await offlineDb.getQueueCache();
            if (cached) {
                return {
                    queueIndex: cached.queueIndex,
                    scaEnabled: cached.scaEnabled,
                    playMode: cached.playMode
                };
            }
            return { queueIndex: 0, scaEnabled: false, playMode: 'sequential' };
        }

        return api.playback.getState();
    },

    /**
     * Set playback state
     */
    async setState(state) {
        // Update local cache
        const { queueIndex, scaEnabled, playMode } = state;
        await keepHere(() => patchStoredQueue(Object.fromEntries(
            Object.entries({ queueIndex, scaEnabled, playMode }).filter(([, value]) => value !== undefined))));

        if (shouldUseOffline()) {
            await queueWrite('playback', 'setState', state);
            return { success: true, queued: true };
        }

        return api.playback.setState(state);
    }
};

// =============================================================================
// History API (queue writes for sync)
// =============================================================================

export const history = {
    /**
     * Record play history. Returns { success, id } where id can be used for updates.
     * When offline, id is a local pending write ID (prefixed with 'local:'), or null for a visitor's play.
     * @param {string} songUuid
     * @param {number} durationSeconds
     * @param {boolean} skipped
     * @param {string} source - 'browse' or 'radio'
     */
    async record(songUuid, durationSeconds, skipped = false, source = 'browse') {
        if (shouldUseOffline()) {
            const pendingId = await offlineDb.addPendingWrite({
                type: 'history',
                operation: 'record',
                payload: {
                    songUuid,
                    durationSeconds,
                    skipped,
                    source,
                    playedAt: Date.now()
                }
            });
            await refreshPendingWriteCount();
            return { success: true, id: pendingId && `local:${pendingId}` };
        }

        return api.history.record(songUuid, durationSeconds, skipped, source);
    },

    /**
     * Update a play history entry with final duration and skip status.
     * @param {string|number} historyId - Server ID or local ID (prefixed with 'local:')
     * @param {number} durationSeconds
     * @param {boolean} skipped
     */
    async update(historyId, durationSeconds, skipped = false) {
        // Handle local pending write updates
        if (typeof historyId === 'string' && historyId.startsWith('local:')) {
            const pendingId = parseInt(historyId.slice(6), 10);

            try {
                const updated = await offlineDb.updatePendingWritePayload(pendingId, {
                    durationSeconds,
                    skipped
                });

                if (updated) {
                    return { success: true };
                }
            } catch (e) {
                // Fall through to check ID mapping
            }

            // Pending write was already synced - check for ID mapping
            const serverId = await offlineDb.getHistoryIdMapping(historyId);
            if (serverId) {
                // Clean up the mapping
                await offlineDb.deleteHistoryIdMapping(historyId);
                // Call server with the mapped ID (or queue if offline)
                if (shouldUseOffline()) {
                    await queueWrite('history', 'update', { historyId: serverId, durationSeconds, skipped });
                    return { success: true, queued: true };
                }
                return api.history.update(serverId, durationSeconds, skipped);
            }

            // No mapping found - record may have synced with current values already
            return { success: false };
        }

        // If offline with a server ID, queue the update for sync
        if (shouldUseOffline()) {
            await queueWrite('history', 'update', { historyId, durationSeconds, skipped });
            return { success: true, queued: true };
        }

        // Online - call server API
        return api.history.update(historyId, durationSeconds, skipped);
    },

    // Recent history not available offline
    recent: api.history.recent,

    // History viewing methods - online only
    list: api.history.list,
    grouped: api.history.grouped,
    getUuids: api.history.getUuids
};

// =============================================================================
// Auth API (offline-aware)
// =============================================================================

export const auth = {
    /**
     * Check user authentication - returns cached if offline
     */
    async checkUser() {
        if (shouldUseOffline()) {
            const cached = await offlineDb.getSetting('authState');
            if (cached) {
                return cached;
            }
            // Return unauthenticated state if no cache
            return { authenticated: false, user: null };
        }

        try {
            const result = await api.auth.checkUser();
            // Cache auth state for offline use
            await offlineDb.saveSetting('authState', result);
            return result;
        } catch (error) {
            // Network error - try cache
            const cached = await offlineDb.getSetting('authState');
            if (cached) {
                return cached;
            }
            throw error;
        }
    },

    signedIn: async () => isSignedIn() ?? (await auth.checkUser()).authenticated,

    // These require network - not available offline
    login: api.auth.login,
    logout: api.auth.logout,
    // register/changePassword are deployment-specific (public password auth);
    // routed through profile.auth - null on the site-auth (private) build.
    register: profile.auth.register,
    changePassword: profile.auth.changePassword
};

// =============================================================================
// Browse API (offline-aware)
// =============================================================================

export const browse = {
    /**
     * List categories - from cached metadata when offline
     */
    async categories(options = {}) {
        if (shouldUseOffline()) {
            const metadata = await offlineDb.getAllSongMetadata();
            const categoryMap = new Map();

            for (const song of metadata) {
                const cat = song.category || '[Unknown Category]';
                if (!categoryMap.has(cat)) {
                    categoryMap.set(cat, { name: cat, song_count: 0 });
                }
                categoryMap.get(cat).song_count++;
            }

            let items = [...categoryMap.values()];

            // Sort by name or count
            if (options.sort === 'song_count') {
                items.sort((a, b) => b.song_count - a.song_count);
            } else {
                items.sort((a, b) => a.name.localeCompare(b.name));
            }

            return { items, hasMore: false };
        }
        return api.browse.categories(options);
    },

    /**
     * List genres - from cached metadata when offline
     */
    async genres(options = {}) {
        if (shouldUseOffline()) {
            const metadata = await offlineDb.getAllSongMetadata();
            const genreMap = new Map();

            for (const song of metadata) {
                if (!matchesFilters(song, { category: options.category })) continue;

                const genre = song.genre || '[Unknown Genre]';
                if (!genreMap.has(genre)) {
                    genreMap.set(genre, { name: genre, song_count: 0 });
                }
                genreMap.get(genre).song_count++;
            }

            let items = [...genreMap.values()];

            // Add [All Genres] option
            if (items.length > 0) {
                const total = items.reduce((sum, g) => sum + g.song_count, 0);
                items.unshift({ name: '[All Genres]', song_count: total });
            }

            // Sort
            if (options.sort === 'song_count') {
                items.sort((a, b) => b.song_count - a.song_count);
            } else {
                items.sort((a, b) => {
                    if (a.name.startsWith('[')) return -1;
                    if (b.name.startsWith('[')) return 1;
                    return a.name.localeCompare(b.name);
                });
            }

            return { items, hasMore: false };
        }
        return api.browse.genres(options);
    },

    /**
     * List artists - from cached metadata when offline
     */
    async artists(options = {}) {
        if (shouldUseOffline()) {
            const metadata = await offlineDb.getAllSongMetadata();
            const artistMap = new Map();

            for (const song of metadata) {
                if (!matchesFilters(song, { category: options.category, genre: options.genre })) continue;

                const artist = song.artist || '[Unknown Artist]';
                if (!artistMap.has(artist)) {
                    artistMap.set(artist, { name: artist, song_count: 0 });
                }
                artistMap.get(artist).song_count++;
            }

            let items = [...artistMap.values()];

            // Add [All Artists] option
            if (items.length > 0) {
                const total = items.reduce((sum, a) => sum + a.song_count, 0);
                items.unshift({ name: '[All Artists]', song_count: total });
            }

            // Sort
            if (options.sort === 'song_count') {
                items.sort((a, b) => b.song_count - a.song_count);
            } else {
                items.sort((a, b) => {
                    if (a.name.startsWith('[')) return -1;
                    if (b.name.startsWith('[')) return 1;
                    return a.name.localeCompare(b.name);
                });
            }

            return { items, hasMore: false };
        }
        return api.browse.artists(options);
    },

    /**
     * List albums - from cached metadata when offline
     */
    async albums(options = {}) {
        if (shouldUseOffline()) {
            const metadata = await offlineDb.getAllSongMetadata();
            const albumMap = new Map();

            for (const song of metadata) {
                if (!matchesFilters(song, { ...options, album: null })) continue;

                const album = song.album || '[Unknown Album]';
                const key = `${song.artist || ''}|${album}`;
                if (!albumMap.has(key)) {
                    albumMap.set(key, { name: album, artist: song.artist, song_count: 0 });
                }
                albumMap.get(key).song_count++;
            }

            let items = [...albumMap.values()];

            // Add [All Albums] option
            if (items.length > 0) {
                const total = items.reduce((sum, a) => sum + a.song_count, 0);
                items.unshift({ name: '[All Albums]', song_count: total });
            }

            // Sort
            if (options.sort === 'song_count') {
                items.sort((a, b) => b.song_count - a.song_count);
            } else {
                items.sort((a, b) => {
                    if (a.name.startsWith('[')) return -1;
                    if (b.name.startsWith('[')) return 1;
                    return a.name.localeCompare(b.name);
                });
            }

            return { items, hasMore: false };
        }
        return api.browse.albums(options);
    },

    /**
     * List songs in album - from cached metadata when offline
     */
    async albumSongs(album, options = {}) {
        if (shouldUseOffline()) {
            const metadata = await offlineDb.getAllSongMetadata();
            const items = metadata.filter(song => matchesFilters(song, { ...options, album }));

            // Sort by disc/track number if available, otherwise by title
            items.sort((a, b) => {
                const discA = a.disc_number || 1;
                const discB = b.disc_number || 1;
                if (discA !== discB) return discA - discB;

                const trackA = a.track_number || 0;
                const trackB = b.track_number || 0;
                if (trackA && trackB) return trackA - trackB;

                return (a.title || '').localeCompare(b.title || '');
            });

            return { items, hasMore: false, totalCount: items.length };
        }
        return api.browse.albumSongs(album, options);
    },

    /**
     * Browse by file path - from cached metadata when offline
     */
    async path(path = '/', options = {}) {
        if (shouldUseOffline()) {
            const metadata = await offlineDb.getAllSongMetadata();
            const dirMap = new Map();
            const songItems = [];

            const normalizedPath = path.endsWith('/') ? path.slice(0, -1) : path;
            const pathDepth = normalizedPath === '' ? 0 : normalizedPath.split('/').filter(p => p).length;

            for (const song of metadata) {
                const filepath = song.filepath || '';
                if (!filepath) continue;

                // Check if this song is under the current path
                if (!filepath.startsWith(normalizedPath === '' ? '/' : normalizedPath + '/') &&
                    filepath !== normalizedPath) {
                    continue;
                }

                const parts = filepath.split('/').filter(p => p);

                if (parts.length === pathDepth + 1) {
                    // This is a file directly in the current directory
                    songItems.push({
                        ...song,
                        name: parts[parts.length - 1],
                        type: 'file'
                    });
                } else if (parts.length > pathDepth + 1) {
                    // This is in a subdirectory
                    const dirName = parts[pathDepth];
                    const dirPath = '/' + parts.slice(0, pathDepth + 1).join('/');

                    if (!dirMap.has(dirPath)) {
                        dirMap.set(dirPath, {
                            name: dirName,
                            path: dirPath,
                            type: 'directory',
                            song_count: 0
                        });
                    }
                    dirMap.get(dirPath).song_count++;
                }
            }

            // Combine directories and files
            let items = [...dirMap.values(), ...songItems];

            // Sort
            items.sort((a, b) => {
                // Directories first
                if (a.type === 'directory' && b.type !== 'directory') return -1;
                if (a.type !== 'directory' && b.type === 'directory') return 1;
                return (a.name || '').localeCompare(b.name || '');
            });

            return { items, hasMore: false, totalCount: items.length };
        }
        return api.browse.path(path, options);
    },

    // Pass through other browse methods (not commonly used offline)
    albumArtists: api.browse.albumArtists
};

// =============================================================================
// Re-export unchanged APIs
// =============================================================================

// Songs API (offline-aware for byPath, byFilter, and get with include_vfs)
export const songs = {
    // Pass through most methods
    list: api.songs.list,
    search: api.songs.search,
    random: api.songs.random,
    quickSearch: api.songs.quickSearch,
    count: api.songs.count,
    ftsRanked: api.songs.ftsRanked,
    getBulk: api.songs.getBulk,
    permalink: api.songs.permalink,
    getByLink: api.songs.getByLink,

    // Get with optional include_vfs parameter
    async get(uuid, options = {}) {
        return api.songs.get(uuid, options);
    },

    // Offline-aware byPath - returns cached songs when offline
    async byPath(path, options = {}) {
        if (shouldUseOffline()) {
            const metadata = await offlineDb.getAllSongMetadata();
            const normalPath = path.endsWith('/') ? path : path + '/';

            // Filter to songs whose filepath starts with the given path
            let matching = metadata.filter(song => {
                const filepath = song.filepath || '';
                return filepath === path || filepath.startsWith(normalPath);
            });

            // Sort by filepath for consistent ordering
            matching.sort((a, b) => (a.filepath || '').localeCompare(b.filepath || ''));

            // Apply pagination
            const cursor = options.cursor ? parseInt(options.cursor) : 0;
            const limit = options.limit || 100;
            const items = matching.slice(cursor, cursor + limit);
            const nextCursor = cursor + limit < matching.length ? String(cursor + limit) : null;

            return { items, nextCursor };
        }
        return api.songs.byPath(path, options);
    },

    // Offline-aware byFilter - returns cached songs when offline
    async byFilter(options = {}) {
        if (shouldUseOffline()) {
            const metadata = await offlineDb.getAllSongMetadata();

            // Filter to songs matching the hierarchy filters
            let matching = metadata.filter(song => matchesFilters(song, options));

            // Sort by artist, album, track number for consistent ordering
            matching.sort((a, b) => {
                const artistCmp = (a.artist || '').localeCompare(b.artist || '');
                if (artistCmp !== 0) return artistCmp;
                const albumCmp = (a.album || '').localeCompare(b.album || '');
                if (albumCmp !== 0) return albumCmp;
                return (a.track_number || 0) - (b.track_number || 0);
            });

            // Apply pagination
            const cursor = options.cursor ? parseInt(options.cursor) : 0;
            const limit = options.limit || 100;
            const items = matching.slice(cursor, cursor + limit);
            const nextCursor = cursor + limit < matching.length ? String(cursor + limit) : null;

            return { items, nextCursor };
        }
        return api.songs.byFilter(options);
    }
};
// These write the queue as well
const changingAll = (group, names) => ({ ...group, ...Object.fromEntries(names.filter(n => group?.[n]).map(n => [n, changing((...args) => group[n](...args))])) });
export const radio = changingAll(api.radio, ['start']);
export const sca = changingAll(api.sca, ['startFromQueue', 'startFromPlaylist', 'populateQueue', 'populateQueueAi', 'stop']);
export const tags = api.tags;
// AI-search + VFS surfaces live behind the profile seam (ai_* vs clap_*; VFS
// present only where the backend supports it). Re-exported here so pages keep
// importing them from offline-api. `ai` is the normalized adapter; `vfs` is
// null on deployments without VFS support.
export const ai = { ...profile.ai, extendQueue: changing(async (...args) => withQueue(await profile.ai.extendQueue(...args))) };
export const vfs = profile.vfs;
export const getStreamUrl = api.getStreamUrl;

// =============================================================================
// Helper to check if favorites is cached
// =============================================================================

export function isFavorite(uuid) {
    return offlineStore.state.favoriteSongs.has(uuid);
}

export function getFavoritesPlaylistId() {
    return offlineStore.state.favoritesPlaylistId;
}

// Re-export from offline-store for convenience
export { shouldUseOffline };
