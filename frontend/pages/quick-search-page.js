/**
 * Search Page
 *
 * Fast, sectioned search results showing:
 * - Matching artists
 * - Matching albums
 * - Matching songs
 * - Matching folders
 *
 * Results appear as you type with minimal latency.
 * Includes syntax help for advanced query operators.
 */

import { defineComponent, html, when, each, memoEach, untracked, Component } from 'vdx/framework.js';
import { getRouter } from 'vdx/router.js';
import { createWindowing } from 'vdx/windowing.js';
import { songs, ai } from '../offline/offline-api.js';
import { quoteFilterValue as q } from '../api/music-api.js';
import { player } from '../stores/player-store.js';
import offlineStore from '../offline/offline-store.js';
import { searchOfflineSongs } from '../offline/offline-db.js';
import { oneCopy } from '../offline/album-copies.js';
import { showSongContextMenu, navigateToArtist, navigateToAlbum, navigateToFolder } from '../components/song-context-menu.js';
import 'vdxui/button/button.js';
import 'vdxui/misc/spinner.js';

// The query syntax, as FIELD_MAP in backend/music_search.py has it: only the song list understands it
const SYNTAX = new RegExp('(^|[\\s(+-])(ai\\(|ai:\\s*\\S|(c|category|g|genre|a|artist|l|al|album|n|title|t|tag|in|playlist|p|path|file' +
    '|f|filename|u|uuid|year|bpm|dur|duration|aa|albumartist|album_artist|track|track_number|disc|disc_number):\\S)', 'i');

// Its operators, where they can not be plain words: "now or never", "Artist - Title" and 7" are searches as well
const OPERATORS = /([^\s(]\s+|\))(AND|OR)[\s(]+[^\s(]|(^|[\s()])(NOT[\s(]+[^\s(]|"[^"]*[^"\s][^"]*")|\s-[^\s-]/;

const count = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

export class QuickSearchPage extends Component {
    static props = {
        query: {}  // Query params from router (e.g., ?q=beatles)
    }

    static stores = { offline: offlineStore }

    constructor(props) {
        super(props);

        // Windowing controller owns the visible-range state and scroll/resize
        // plumbing. Created in data() so its state exists for the first render.
        // Advanced results scroll inside the app's .router-wrapper; the window
        // position is measured against the songs spacer. itemHeight is 54
        // (52px item + 2px gap). overscan matches the old velocity buffer.
        this._win = createWindowing(this, {
            itemHeight: 54,
            buffer: 40,
            overscan: 30,
            count: () => this.state.advancedResults.length,
            scrollContainer: 'div.router-wrapper',
            measureElement: () => this.refs.songsSpacer
        });

        this.state = {
            searchQuery: '',  // The actual search text
            results: null,  // {artists, albums, songs, folders} for quick search
            advancedResults: untracked([]),  // Sparse array for virtual scroll - untracked for performance
            advancedTotalCount: 0,
            isLoading: false,
            searchPerformed: false,
            showHelp: false,
            advancedMode: false,  // true when showing full song results
            // Similar mode for CLAP similarity search
            similarMode: false,
            similarSongUuid: null,
            similarSong: null,  // The source song for "similar to" header
            // Section limits for quick search (for load more functionality)
            artistsLimit: 10,
            albumsLimit: 10,
            songsLimit: 10,
            foldersLimit: 10
        };
    }

    unmounted() {
        clearTimeout(this._searchTimeout);
        this._win.destroy();
    }

    mounted() {
        this._follow(this.props.query);
        if (this.props.query?.similar) return;  // no box to focus

        this.nextRender().then(() => {
            const input = this.querySelector('.search-input');
            if (input) input.focus();
        });
    }

    propsChanged(prop, newValue) {
        // The page writes the address itself while someone types, and hears of it here a moment
        // later. By then the box may hold more: only an address that came from elsewhere is followed.
        if (prop !== 'query' || window.location.hash === this._ownHash) return;
        this._ownHash = null;
        this._follow(newValue);
    }

    /** Show what an address asks for: ?similar=<uuid>, ?q=<text>&view=instant, or ?q=<text> for the song list */
    _follow({ q = '', view, similar } = {}) {
        if (similar) {
            this.performSimilarSearch(similar);
            return;
        }
        this.state.similarMode = false;
        this.state.similarSong = null;
        this.state.similarSongUuid = null;
        this.state.searchQuery = q;
        if (q && view !== 'instant') this.performAdvancedSearch();
        else this.performSearch();
    }

    _setAddress(query) {
        // A page that is still loading after a click leaves this one in place for a moment
        if (!/^#\/search\/?(\?|$)/.test(window.location.hash)) return;
        // Through the router, never history.replaceState: currentRoute has to know
        getRouter()?.replace('/search/', query);
        this._ownHash = window.location.hash;
    }

    /** No query: an empty page */
    _reset() {
        this._search.cancel();
        this._setAddress({});
        this.state.results = null;
        this._newList(null);
        this.state.advancedMode = false;
        this.state.searchPerformed = false;
        this.state.isLoading = false;
    }

    getDisplayTitle(song) {
        if (!song) return 'Unknown';
        if (song.title) return song.title;
        // Fallback to filename without extension
        const path = song.virtual_file || song.file || '';
        const filename = path.split('/').pop() || '';
        return filename.replace(/\.[^.]+$/, '') || 'Unknown';
    }

    handleKeyDown(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            this._searchTyped();
            // Enter is the keyboard's "done" on a touch screen
            if (window.matchMedia('(pointer: coarse)').matches) e.target.blur();
        }
    }

    get hasSyntax() {
        return SYNTAX.test(this.state.searchQuery) || OPERATORS.test(this.state.searchQuery);
    }

    /** What the text asks for: the song list for query syntax, otherwise instant results */
    _searchTyped() {
        if (this.hasSyntax || this.state.advancedMode) this.performAdvancedSearch();
        else this.performSearch();
    }

    /** Typing asks for instant results, also when the song list is shown, unless it is query syntax */
    handleInput() {
        clearTimeout(this._searchTimeout);
        if (this.state.advancedMode && !this.hasSyntax) {
            this._search.cancel();
            this.state.advancedMode = false;
            this.state.results = null;
        }
        this.state.artistsLimit = this.state.albumsLimit = this.state.songsLimit = this.state.foldersLimit = 10;
        if (!this.state.searchQuery.trim()) {
            this._reset();
            return;
        }
        this.state.isLoading = true;
        // Half a condition is a different query, and a slow one: wait longer for the rest
        this._searchTimeout = setTimeout(this._searchTyped, this.hasSyntax ? 600 : 300);
    }

    // Every search goes through this one task, so the newest is the only one that can change the page.
    // `load` calls signal.throwIfAborted() after each answer, before it touches the state.
    _search = this.createTask(async (signal, load) => {
        this.state.isLoading = true;
        this.state.searchPerformed = true;
        try {
            await load(signal);
        } finally {
            if (!signal.aborted) this.state.isLoading = false;
        }
    });

    _isOffline() {
        return this.stores.offline.workOfflineMode || !this.stores.offline.isOnline;
    }

    /** Instant results: artists, albums, songs, folders */
    async performSearch() {
        clearTimeout(this._searchTimeout);
        const query = this.state.searchQuery.trim();
        if (!query) {
            this._reset();
            return;
        }
        this._setAddress({ q: query, view: 'instant' });
        this.state.advancedMode = false;

        await this._search.run(async (signal) => {
            let results;
            try {
                results = this._isOffline()
                    ? await this._searchOffline(query)
                    : await songs.quickSearch(query, Math.max(this.state.artistsLimit, this.state.albumsLimit,
                        this.state.songsLimit, this.state.foldersLimit));
            } catch (e) {
                signal.throwIfAborted();
                console.error('Quick search failed:', e);
                results = {
                    artists: [], albums: [], songs: [], folders: [],
                    artistsHasMore: false, albumsHasMore: false,
                    songsHasMore: false, foldersHasMore: false
                };
            }
            signal.throwIfAborted();
            this.state.results = results;
        });
    }

    async _searchOffline(query) {
        const offlineSongs = await searchOfflineSongs(query);
        const words = query.toLowerCase().split(/\s+/);
        const hasWords = (text) => words.every(word => text.toLowerCase().includes(word));
        // The name itself first, then the most songs
        const byName = (a, b) => (b.name.toLowerCase() === query.toLowerCase()) - (a.name.toLowerCase() === query.toLowerCase())
            || b.song_count - a.song_count;

        const artistMap = new Map();
        const albumMap = new Map();
        for (const song of offlineSongs) {
            if (song.artist && hasWords(song.artist)) {
                if (!artistMap.has(song.artist)) {
                    artistMap.set(song.artist, { name: song.artist, song_count: 0 });
                }
                artistMap.get(song.artist).song_count++;
            }
        }
        for (const song of oneCopy(offlineSongs, s => this.stores.offline.offlineSongUuids.has(s.uuid))) {
            if (song.album && hasWords(`${song.artist || ''} ${song.album}`)) {
                const key = `${song.artist || ''}|${song.album}`;
                if (!albumMap.has(key)) {
                    albumMap.set(key, { name: song.album, artist: song.artist || 'Unknown Artist', song_count: 0 });
                }
                albumMap.get(key).song_count++;
            }
        }
        const artists = [...artistMap.values()].sort(byName);
        const albums = [...albumMap.values()].sort(byName);

        return {
            artists: artists.slice(0, this.state.artistsLimit),
            albums: albums.slice(0, this.state.albumsLimit),
            songs: offlineSongs.slice(0, this.state.songsLimit),
            folders: [],  // Not supported offline
            artistsHasMore: artists.length > this.state.artistsLimit,
            albumsHasMore: albums.length > this.state.albumsLimit,
            songsHasMore: offlineSongs.length > this.state.songsLimit,
            foldersHasMore: false
        };
    }

    // Load more handlers for each section
    async loadMoreArtists() {
        this.state.artistsLimit += 10;
        await this.performSearch();
    }

    async loadMoreAlbums() {
        this.state.albumsLimit += 10;
        await this.performSearch();
    }

    async loadMoreSongs() {
        this.state.songsLimit += 10;
        await this.performSearch();
    }

    async loadMoreFolders() {
        this.state.foldersLimit += 10;
        await this.performSearch();
    }

    /** The songs of another list go at once, not when the new ones come: Queue All takes what is on the page */
    _newList(asked) {
        if (asked === this._listOf) return;
        this._listOf = asked;
        this.state.advancedResults = [];
        this.state.advancedTotalCount = 0;
        this.state.similarSong = null;
    }

    _showSongs(list, total = list.length) {
        this.state.advancedResults = list;
        this.state.advancedTotalCount = total;
        // Recompute the window once the new results have rendered
        requestAnimationFrame(() => this._win.refresh());
    }

    /** Every matching song, as one list */
    async performAdvancedSearch() {
        clearTimeout(this._searchTimeout);
        const query = this.state.searchQuery.trim();
        if (!query) {
            this._reset();
            return;
        }
        this._setAddress({ q: query });
        this._newList(`q=${query}`);
        this.state.advancedMode = true;

        await this._search.run(async (signal) => {
            try {
                if (this._isOffline()) {
                    const found = await searchOfflineSongs(query);
                    signal.throwIfAborted();
                    this._showSongs(found);
                    return;
                }
                const result = await songs.search(query, { limit: 200 });
                signal.throwIfAborted();
                const first = result.items || [];
                const totalCount = result.totalCount || first.length;
                const items = new Array(totalCount).fill(null);
                first.forEach((item, i) => { items[i] = item; });
                this._showSongs(items, totalCount);
                this.state.isLoading = false;
                if (result.hasMore) await this._loadRest(signal, query, result.nextCursor, first.length);
            } catch (e) {
                signal.throwIfAborted();
                console.error('Advanced search failed:', e);
                this._showSongs([]);
            }
        });
    }

    async _loadRest(signal, query, cursor, offset) {
        while (cursor) {
            let result;
            try {
                result = await songs.search(query, { cursor, limit: 500 });
            } catch (e) {
                // What is loaded stays
                console.error('Background loading failed:', e);
                return;
            }
            signal.throwIfAborted();
            const items = [...this.state.advancedResults];
            (result.items || []).forEach((item, i) => { items[offset + i] = item; });
            this.state.advancedResults = items;
            offset += result.items?.length || 0;
            cursor = result.nextCursor;
        }
    }

    /** Songs that sound like one song (CLAP) */
    performSimilarSearch(uuid) {
        clearTimeout(this._searchTimeout);
        this._newList(`similar=${uuid}`);
        this.state.similarMode = true;
        this.state.similarSongUuid = uuid;
        this.state.advancedMode = true;

        return this._search.run(async (signal) => {
            try {
                const sourceSong = await songs.get(uuid);
                signal.throwIfAborted();
                this.state.similarSong = sourceSong;

                const result = await ai.findSimilar(uuid, 200);
                signal.throwIfAborted();
                if (result.error) throw new Error(result.error);
                this._showSongs(result.items || []);
            } catch (e) {
                signal.throwIfAborted();
                console.error('Similar search failed:', e);
                this._showSongs([]);
            }
        });
    }

    exitSimilarMode() {
        this._setAddress({});
        this._follow({});
    }

    toggleHelp() {
        this.state.showHelp = !this.state.showHelp;
    }

    insertExample(example) {
        this.state.searchQuery = example;
        this.state.showHelp = false;
        this.performAdvancedSearch();
    }

    handleArtistClick(artist) {
        navigateToArtist(artist.name);
    }

    handleAlbumClick(album) {
        navigateToAlbum(album.artist, album.name);
    }

    handleSongClick(song) {
        player.addToQueue(song, true);
    }

    handleSongContextMenu(song, e) {
        e.preventDefault();
        e.stopPropagation();
        showSongContextMenu(song, e.clientX, e.clientY);
    }

    // Touch long press for context menu (mobile)
    handleTouchStart(song, e) {
        if (this._longPressTimer) {
            clearTimeout(this._longPressTimer);
        }

        const touch = e.touches[0];
        this._touchStartX = touch.clientX;
        this._touchStartY = touch.clientY;

        this._longPressTimer = setTimeout(() => {
            showSongContextMenu(song, this._touchStartX, this._touchStartY);
            this._longPressTriggered = true;
        }, 500);
    }

    handleTouchMove(e) {
        if (!this._longPressTimer) return;

        const touch = e.touches[0];
        const dx = Math.abs(touch.clientX - this._touchStartX);
        const dy = Math.abs(touch.clientY - this._touchStartY);

        if (dx > 10 || dy > 10) {
            clearTimeout(this._longPressTimer);
            this._longPressTimer = null;
        }
    }

    handleTouchEnd(e) {
        if (this._longPressTimer) {
            clearTimeout(this._longPressTimer);
            this._longPressTimer = null;
        }
        if (this._longPressTriggered) {
            e.preventDefault();
            this._longPressTriggered = false;
        }
    }

    handleFolderClick(folder) {
        // Navigate to VFS browse
        const encodedPath = encodeURIComponent(folder.path.replace(/^\//, ''));
        window.location.hash = `/browse/path/${encodedPath}/`;
    }

    handleAddSongToQueue(song, e) {
        e.stopPropagation();
        player.addToQueue(song);
    }

    handlePlayArtist(artist, e) {
        e.stopPropagation();
        navigateToArtist(artist.name);
    }

    handlePlayAlbum(album, e) {
        e.stopPropagation();
        navigateToAlbum(album.artist, album.name);
    }

    hasResults() {
        const r = this.state.results;
        if (!r) return false;
        return r.artists.length > 0 || r.albums.length > 0 ||
               r.songs.length > 0 || r.folders.length > 0;
    }

    // Artist queue/radio actions
    async handleQueueArtist(artist, e) {
        e.stopPropagation();
        try {
            await player.addByFilter({ artist: artist.name });
        } catch (err) {
            console.error('Failed to queue artist:', err);
        }
    }

    async handleRadioArtist(artist, e) {
        e.stopPropagation();
        try {
            await player.startRadio(null, `a:eq:${q(artist.name)}`);
        } catch (err) {
            console.error('Failed to start artist radio:', err);
        }
    }

    // Album queue/radio actions
    async handleQueueAlbum(album, e) {
        e.stopPropagation();
        try {
            await player.addByFilter({ artist: album.artist, album: album.name });
        } catch (err) {
            console.error('Failed to queue album:', err);
        }
    }

    async handleRadioAlbum(album, e) {
        e.stopPropagation();
        try {
            await player.startRadio(null, `a:eq:${q(album.artist)} AND al:eq:${q(album.name)}`);
        } catch (err) {
            console.error('Failed to start album radio:', err);
        }
    }

    // Advanced search result actions
    async handleQueueAllResults() {
        const loadedSongs = this.state.advancedResults.filter(s => s !== null);
        if (loadedSongs.length === 0) return;

        try {
            await player.addToQueue(loadedSongs);
        } catch (err) {
            console.error('Failed to queue all results:', err);
        }
    }

    async handleRadioFromSearch() {
        const query = this.state.searchQuery.trim();
        if (!query) return;

        try {
            await player.startRadio(null, query);
        } catch (err) {
            console.error('Failed to start radio from search:', err);
        }
    }

    async handleRadioFromSong(song, e) {
        e.stopPropagation();
        try {
            await player.startRadio(song.uuid);
        } catch (err) {
            console.error('Failed to start radio from song:', err);
        }
    }

    template() {
        const { searchQuery, results, advancedResults, isLoading, searchPerformed, showHelp, advancedMode,
                similarMode, similarSong } = this.state;

        return html`
            <div class="quick-search-page">
                ${when(this.stores.offline.workOfflineMode || !this.stores.offline.isOnline, () => html`
                    <div class="offline-notice">
                        <i class="mi mi-offline"></i> Searching downloaded songs only (${this.stores.offline.offlineSongUuids.size} available)
                    </div>
                `)}

                <!-- Similar Mode Header -->
                ${when(similarMode && similarSong, () => html`
                    <div class="similar-header">
                        <div class="similar-info">
                            <span class="similar-label">Songs similar to:</span>
                            <span class="similar-song-title">${similarSong.title || 'Unknown'}</span>
                            <span class="similar-song-artist">${similarSong.artist || 'Unknown Artist'}</span>
                        </div>
                        <cl-button severity="secondary" on-click="exitSimilarMode">
                            <i class="mi mi-x"></i> Exit
                        </cl-button>
                    </div>
                `)}

                <!-- Search Input -->
                ${when(!similarMode, () => html`
                <div class="search-header">
                    <div class="search-box">
                        <i class="mi mi-search search-icon"></i>
                        <input type="search" autocomplete="off" enterkeyhint="search"
                               class="search-input"
                               placeholder="Artists, albums, songs, folders"
                               x-model="searchQuery"
                               on-input="handleInput"
                               on-keydown="handleKeyDown">
                        ${when(isLoading, html`
                            <cl-spinner size="small" class="search-spinner"></cl-spinner>
                        `)}
                    </div>
                    <div class="search-links">
                        <button class="help-toggle" on-click="toggleHelp">
                            <i class="mi ${showHelp ? 'mi-x' : 'mi-help'}"></i> ${showHelp ? 'Close' : 'Syntax'}
                        </button>
                        ${when(searchQuery.trim() && !advancedMode, () => html`
                            <button class="help-toggle all-songs" on-click="performAdvancedSearch">
                                All songs <i class="mi mi-arrow-right"></i>
                            </button>
                        `)}
                    </div>
                </div>

                <!-- Help Panel -->
                ${when(showHelp, html`
                    <div class="help-panel">
                        <h4>Quick Search</h4>
                        <p>Just type to search across artists, albums, songs, and folders. "All songs" lists every song that matches.</p>
                        <p class="help-note">All text searches are case-insensitive.</p>

                        <h4>Advanced Query Syntax</h4>
                        <p>Use <code>field:value</code> (contains) or <code>field:op:value</code> syntax:</p>

                        <div class="help-section">
                            <strong>Fields:</strong>
                            <code>c</code> (category), <code>g</code> (genre), <code>a</code> (artist),
                            <code>aa</code> (album artist), <code>l</code> (album), <code>n</code> (title),
                            <code>t</code> (tag), <code>in</code> (playlist), <code>p</code> (path), <code>f</code> (filename),
                            <code>u</code> (uuid), <code>year</code>, <code>bpm</code>, <code>dur</code>,
                            <code>track</code>, <code>disc</code>
                        </div>

                        <div class="help-section">
                            <strong>Operators:</strong>
                            <code>eq</code> (equals), <code>ne</code> (not equals),
                            <code>mt</code> (contains, default), <code>nm</code> (not contains),
                            <code>gt</code>, <code>lt</code>, <code>gte</code>, <code>lte</code> (numeric comparison)
                        </div>

                        <h4>Examples</h4>
                        <div class="examples">
                            <button class="example-btn" on-click="${() => this.insertExample('a:Beatles')}">a:Beatles</button>
                            <button class="example-btn" on-click="${() => this.insertExample('g:eq:Rock')}">g:eq:Rock</button>
                            <button class="example-btn" on-click="${() => this.insertExample('year:gte:1980')}">year:gte:1980</button>
                            <button class="example-btn" on-click="${() => this.insertExample('p:\"/Music/Jazz/\"')}">p:"/Music/Jazz/"</button>
                        </div>

                        <h4>Boolean Operators</h4>
                        <p>Combine conditions with <code>AND</code>, <code>OR</code>, <code>NOT</code>, in capitals:</p>
                        <div class="examples">
                            <button class="example-btn" on-click="${() => this.insertExample('g:eq:Rock AND a:Beatles')}">g:eq:Rock AND a:Beatles</button>
                            <button class="example-btn" on-click="${() => this.insertExample('g:eq:Jazz OR g:eq:Blues')}">g:eq:Jazz OR g:eq:Blues</button>
                        </div>

                        <h4>Grouping</h4>
                        <p>Use parentheses for complex queries:</p>
                        <div class="examples">
                            <button class="example-btn" on-click="${() => this.insertExample('(g:eq:Rock OR g:eq:Metal) a:Iron')}">(g:eq:Rock OR g:eq:Metal) a:Iron</button>
                        </div>

                        <h4>Playlist Search</h4>
                        <p>Use <code>in:name</code> to find songs in a playlist:</p>
                        <div class="examples">
                            <button class="example-btn" on-click="${() => this.insertExample('in:eq:Favorites')}">in:eq:Favorites</button>
                            <button class="example-btn" on-click="${() => this.insertExample('in:Rock')}">in:Rock</button>
                        </div>

                        <h4>AI Search</h4>
                        <p>Use <code>ai:"prompt"</code> for semantic search, or <code>ai(query)</code> for similarity search:</p>
                        <div class="examples">
                            <button class="example-btn" on-click="${() => this.insertExample('ai:\"upbeat electronic music\"')}">ai:"upbeat electronic music"</button>
                            <button class="example-btn" on-click="${() => this.insertExample('c:j-pop AND ai:\"happy anime song\"')}">c:j-pop AND ai:"happy anime song"</button>
                            <button class="example-btn" on-click="${() => this.insertExample('ai(a:Beatles)')}">ai(a:Beatles)</button>
                        </div>

                        <h4>Compound AI Search</h4>
                        <p>Use <code>+</code> to blend prompts and <code>-</code> to exclude concepts at the embedding level:</p>
                        <div class="examples">
                            <button class="example-btn" on-click="${() => this.insertExample('ai:dreamy +ai:piano')}">ai:dreamy +ai:piano</button>
                            <button class="example-btn" on-click="${() => this.insertExample('ai:japanese pop -ai:rock')}">ai:japanese pop -ai:rock</button>
                            <button class="example-btn" on-click="${() => this.insertExample('ai:melancholic +ai:acoustic -ai:electronic')}">ai:melancholic +ai:acoustic -ai:electronic</button>
                        </div>
                        <p class="help-note">Note: <code>-</code> requires a space before it and none after (to allow terms like "j-pop" and "Artist - Title").</p>
                        <p class="help-note">Quotes find text with a hyphen in it: <code>"-word"</code>.</p>
                    </div>
                `)}
                `)}

                <!-- Results -->
                ${when(!searchPerformed && !showHelp && !similarMode, html`
                    <div class="search-prompt">
                        <div class="prompt-icon"><i class="mi mi-search"></i></div>
                        <h3>Search your library</h3>
                        <p>Results appear as you type.</p>
                        <p class="hint">Use the search syntax to filter by genre, year and more.</p>
                    </div>
                `)}

                ${when(searchPerformed && advancedMode && advancedResults.length === 0 && !isLoading, html`
                    <div class="no-results">
                        <div class="no-results-icon"><i class="mi mi-search"></i></div>
                        <h3>No Results</h3>
                        <p>No matches found for "${searchQuery}"</p>
                    </div>
                `)}

                ${when(searchPerformed && !advancedMode && !this.hasResults() && !isLoading, html`
                    <div class="no-results">
                        <div class="no-results-icon"><i class="mi mi-search"></i></div>
                        <h3>No Results</h3>
                        <p>No matches found for "${searchQuery}"</p>
                    </div>
                `)}

                <!-- Advanced Mode Results (full song list with windowed rendering) -->
                ${when(advancedMode && this.state.advancedTotalCount > 0, () => {
                    const win = this._win;
                    const { advancedTotalCount } = this.state;

                    return html`
                        <div class="advanced-results">
                            <div class="results-header">
                                <span class="results-count">${advancedTotalCount} songs found</span>
                                <div class="results-actions">
                                    <button class="results-action-btn" title="Queue All Results"
                                            on-click="handleQueueAllResults">
                                        <i class="mi mi-plus"></i> Queue All
                                    </button>
                                    <button class="results-action-btn" title="Start Radio from Search"
                                            on-click="handleRadioFromSearch">
                                        <i class="mi mi-radio"></i> Radio
                                    </button>
                                    ${when(!similarMode && !this.hasSyntax, () => html`
                                        <button class="back-to-quick" on-click="performSearch">
                                            <i class="mi mi-arrow-left"></i> Back
                                        </button>
                                    `)}
                                </div>
                            </div>
                            <div class="songs-spacer" ref="songsSpacer"
                                 style="height: ${win.totalHeight}px; position: relative;">
                                <div class="songs-list"
                                     style="position: absolute; top: ${win.offsetY}px; left: 0; right: 0;">
                                    ${memoEach(advancedResults.slice(win.visibleStart, win.visibleEnd), (song, idx) => {
                                        if (!song) {
                                            return html`<div class="song-item loading-item">
                                                <div class="song-icon"><i class="mi mi-spin"></i></div>
                                                <div class="song-info">
                                                    <div class="song-title">Loading...</div>
                                                </div>
                                            </div>`;
                                        }
                                        return html`
                                            <div class="song-item"
                                                 on-click="${() => this.handleSongClick(song)}"
                                                 on-contextmenu="${(e) => this.handleSongContextMenu(song, e)}"
                                                 on-touchstart-passive="${(e) => this.handleTouchStart(song, e)}"
                                                 on-touchmove-passive="handleTouchMove"
                                                 on-touchend="handleTouchEnd">
                                                <div class="song-info">
                                                    <div class="song-title">${this.getDisplayTitle(song)}</div>
                                                    <div class="song-meta">
                                                        ${song.artist || 'Unknown Artist'}
                                                        ${when(song.album, () => html` • ${song.album}`)}
                                                    </div>
                                                </div>
                                                <button class="add-btn"
                                                        on-click="${(e) => this.handleAddSongToQueue(song, e)}"
                                                        title="Add to Queue">
                                                    <i class="mi mi-plus"></i>
                                                </button>
                                                <button class="radio-btn"
                                                        on-click="${(e) => this.handleRadioFromSong(song, e)}"
                                                        title="Start Radio">
                                                    <i class="mi mi-radio"></i>
                                                </button>
                                            </div>
                                        `;
                                    }, (song, idx) => song?.uuid ?? `loading-${idx}`, { trustKey: true })}
                                </div>
                            </div>
                        </div>
                    `;
                })}

                <!-- Quick Search Results (sectioned) -->
                ${when(!advancedMode && results && this.hasResults(), () => html`
                    <div class="results-sections">
                        <!-- Artists Section -->
                        ${when(results.artists.length > 0, () => html`
                            <div class="results-section">
                                <h3 class="section-title">Artists</h3>
                                <div class="section-items artists-grid">
                                    ${each(results.artists.slice(0, this.state.artistsLimit), artist => html`
                                        <div class="artist-card" on-click="${() => this.handleArtistClick(artist)}">
                                            <div class="tile hued"><i class="mi mi-user"></i></div>
                                            <div class="artist-info">
                                                <div class="artist-name">${artist.name}</div>
                                                <div class="artist-count">${artist.song_count} ${artist.song_count === 1 ? 'song' : 'songs'}</div>
                                            </div>
                                            <div class="card-actions">
                                                <button class="action-btn" title="Queue All"
                                                        on-click="${(e) => this.handleQueueArtist(artist, e)}"><i class="mi mi-plus"></i></button>
                                                <button class="action-btn" title="Start Radio"
                                                        on-click="${(e) => this.handleRadioArtist(artist, e)}"><i class="mi mi-radio"></i></button>
                                            </div>
                                        </div>
                                    `)}
                                </div>
                                ${when(results.artistsHasMore || results.artists.length > this.state.artistsLimit, () => html`
                                    <button class="load-more-btn" on-click="loadMoreArtists">
                                        Load More Artists
                                    </button>
                                `)}
                            </div>
                        `)}

                        <!-- Albums Section -->
                        ${when(results.albums.length > 0, () => html`
                            <div class="results-section">
                                <h3 class="section-title">Albums</h3>
                                <div class="section-items albums-grid">
                                    ${each(results.albums.slice(0, this.state.albumsLimit), album => html`
                                        <div class="album-card" on-click="${() => this.handleAlbumClick(album)}">
                                            <div class="tile hued"><i class="mi mi-disc"></i></div>
                                            <div class="album-info">
                                                <div class="album-name">${album.name}</div>
                                                <div class="album-artist">
                                                    <span class="album-by">${album.artist || 'Unknown Artist'}</span>
                                                    <span class="album-counts">• ${count(album.song_count, 'song')}${album.copies > 1 ? ` • ${album.copies} copies` : ''}</span>
                                                </div>
                                            </div>
                                            <div class="card-actions">
                                                <button class="action-btn" title="Queue All"
                                                        on-click="${(e) => this.handleQueueAlbum(album, e)}"><i class="mi mi-plus"></i></button>
                                                <button class="action-btn" title="Start Radio"
                                                        on-click="${(e) => this.handleRadioAlbum(album, e)}"><i class="mi mi-radio"></i></button>
                                            </div>
                                        </div>
                                    `)}
                                </div>
                                ${when(results.albumsHasMore || results.albums.length > this.state.albumsLimit, () => html`
                                    <button class="load-more-btn" on-click="loadMoreAlbums">
                                        Load More Albums
                                    </button>
                                `)}
                            </div>
                        `)}

                        <!-- Songs Section -->
                        ${when(results.songs.length > 0, () => html`
                            <div class="results-section">
                                <h3 class="section-title">Songs</h3>
                                <div class="section-items songs-list">
                                    ${each(results.songs.slice(0, this.state.songsLimit), song => html`
                                        <div class="song-item"
                                             on-click="${() => this.handleSongClick(song)}"
                                             on-contextmenu="${(e) => this.handleSongContextMenu(song, e)}"
                                             on-touchstart-passive="${(e) => this.handleTouchStart(song, e)}"
                                             on-touchmove-passive="handleTouchMove"
                                             on-touchend="handleTouchEnd">
                                            <div class="song-info">
                                                <div class="song-title">${this.getDisplayTitle(song)}</div>
                                                <div class="song-meta">
                                                    ${song.artist || 'Unknown Artist'}
                                                    ${when(song.album, () => html` • ${song.album}`)}${song.copies > 1 ? ` • ${song.copies} copies` : ''}
                                                </div>
                                            </div>
                                            <button class="add-btn"
                                                    on-click="${(e) => this.handleAddSongToQueue(song, e)}"
                                                    title="Add to Queue">
                                                <i class="mi mi-plus"></i>
                                            </button>
                                        </div>
                                    `)}
                                </div>
                                ${when(results.songsHasMore || results.songs.length > this.state.songsLimit, () => html`
                                    <button class="load-more-btn" on-click="loadMoreSongs">
                                        Load More Songs
                                    </button>
                                `)}
                            </div>
                        `)}

                        <!-- Folders Section -->
                        ${when(results.folders.length > 0, () => html`
                            <div class="results-section">
                                <h3 class="section-title">Folders</h3>
                                <div class="section-items folders-list">
                                    ${each(results.folders.slice(0, this.state.foldersLimit), folder => html`
                                        <div class="folder-item" on-click="${() => this.handleFolderClick(folder)}">
                                            <div class="tile hued"><i class="mi mi-folder"></i></div>
                                            <div class="folder-info">
                                                <div class="folder-name">${folder.name}</div>
                                                <div class="folder-path">${folder.path}</div>
                                            </div>
                                            <div class="folder-count">${folder.song_count} ${folder.song_count === 1 ? 'song' : 'songs'}</div>
                                        </div>
                                    `)}
                                </div>
                                ${when(results.foldersHasMore || results.folders.length > this.state.foldersLimit, () => html`
                                    <button class="load-more-btn" on-click="loadMoreFolders">
                                        Load More Folders
                                    </button>
                                `)}
                            </div>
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

        .quick-search-page {
            max-width: var(--page-max);
            margin: 0 auto;
        }

        .offline-notice {
            background: var(--info-100, #1e3a5f);
            color: var(--info-400, #60a5fa);
            padding: 0.5rem 1rem;
            margin-bottom: 1rem;
            text-align: center;
            font-size: 0.875rem;
            border-radius: 8px;
        }

        /* Similar Mode Header */
        .similar-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 1rem;
            background: var(--surface-100, #242424);
            border-radius: 12px;
            margin-bottom: 1.5rem;
            gap: 1rem;
        }

        .similar-info {
            display: flex;
            flex-wrap: wrap;
            align-items: baseline;
            gap: 0.5rem;
        }

        .similar-label {
            color: var(--text-secondary, #a0a0a0);
            font-size: 0.875rem;
        }

        .similar-song-title {
            font-weight: 600;
            color: var(--text-primary, #e0e0e0);
        }

        .similar-song-artist {
            color: var(--text-secondary, #a0a0a0);
            font-size: 0.875rem;
        }

        .similar-song-artist::before {
            content: '—';
            margin-right: 0.5rem;
        }

        /* Search Header */
        .search-header {
            margin-bottom: 1rem;
        }

        .search-box {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            height: 52px;
            padding: 0 0.5rem 0 1rem;
            background: var(--surface-100);
            border: 1px solid transparent;
            border-radius: var(--radius-lg);
        }

        .search-box:focus-within {
            border-color: var(--primary-400);
        }

        .search-icon {
            color: var(--text-muted);
        }

        .search-input {
            flex: 1;
            background: none;
            border: none;
            font-size: 1.125rem;
            color: var(--text-primary, #e0e0e0);
            outline: none;
        }

        .search-input::placeholder {
            color: var(--text-muted, #707070);
        }

        .search-spinner {
            flex-shrink: 0;
        }

        .help-toggle {
            display: inline-flex;
            align-items: center;
            gap: 0.375rem;
            margin-top: 0.375rem;
            padding: 0.375rem 0.5rem;
            background: none;
            border: none;
            color: var(--text-secondary);
            cursor: pointer;
            font-size: 0.8125rem;
        }

        .search-links {
            display: flex;
            justify-content: space-between;
        }

        .all-songs {
            color: var(--primary-400);
        }

        .help-toggle:hover {
            color: var(--text-primary);
        }

        /* Help Panel */
        .help-panel {
            background: var(--surface-100, #242424);
            border: 1px solid var(--surface-300, #404040);
            border-radius: 8px;
            padding: 1rem 1.5rem;
            margin-bottom: 1.5rem;
        }

        .help-panel h4 {
            margin: 0 0 0.5rem;
            color: var(--text-primary, #e0e0e0);
            font-size: 0.9375rem;
        }

        .help-panel h4:not(:first-child) {
            margin-top: 1rem;
        }

        .help-panel p {
            margin: 0 0 0.5rem;
            color: var(--text-secondary, #a0a0a0);
            font-size: 0.875rem;
        }

        .help-note {
            font-size: 0.75rem;
            font-style: italic;
            margin: 0 0 1rem;
        }

        .help-panel p code {
            background: var(--surface-200, #2d2d2d);
            padding: 0.125rem 0.375rem;
            border-radius: 4px;
            font-family: monospace;
            font-size: 0.8125rem;
        }

        .help-list {
            margin: 0;
            padding-left: 1.25rem;
            color: var(--text-secondary, #a0a0a0);
            font-size: 0.875rem;
        }

        .help-list li {
            margin-bottom: 0.25rem;
        }

        .help-list strong {
            color: var(--text-primary, #e0e0e0);
        }

        .help-section {
            margin: 0.5rem 0;
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
        }

        .help-section strong {
            color: var(--text-primary, #e0e0e0);
            display: block;
            margin-bottom: 0.25rem;
        }

        .help-section code {
            background: var(--surface-200, #2d2d2d);
            padding: 0.125rem 0.375rem;
            border-radius: 4px;
            font-family: monospace;
            font-size: 0.8125rem;
        }

        .examples {
            display: flex;
            flex-wrap: wrap;
            gap: 0.5rem;
            margin-top: 0.5rem;
        }

        .example-btn {
            background: var(--surface-200, #2d2d2d);
            border: 1px solid var(--surface-300, #404040);
            border-radius: 4px;
            padding: 0.375rem 0.75rem;
            color: var(--primary-400, #42a5f5);
            cursor: pointer;
            font-family: monospace;
            font-size: 0.8125rem;
            transition: background 0.15s;
        }

        .example-btn:hover {
            background: var(--surface-300, #404040);
        }

        /* Advanced Results */        .results-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 1rem;
            padding-bottom: 0.75rem;
            border-bottom: 1px solid var(--surface-300, #404040);
            flex-wrap: wrap;
            gap: 0.5rem;
        }

        .results-actions {
            display: flex;
            gap: 0.5rem;
            align-items: center;
        }

        .results-action-btn {
            height: 36px;
            padding: 0 0.875rem;
            background: var(--surface-200);
            border: none;
            border-radius: 8px;
            color: var(--text-primary);
            cursor: pointer;
            font-size: 0.875rem;
            font-weight: 500;
            white-space: nowrap;
            transition: background 0.15s;
        }

        .results-action-btn:hover {
            background: var(--surface-300);
        }

        .songs-spacer {
            width: 100%;
            /* CSS containment hints for scroll performance */
            contain: layout style;
        }

        .loading-item {
            opacity: 0.5;
        }

        .results-count {
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
        }

        .back-to-quick {
            min-height: 36px;
            padding: 0 0.5rem;
            background: none;
            border: none;
            color: var(--primary-400);
            cursor: pointer;
            font-size: 0.875rem;
        }

        .back-to-quick:hover {
            text-decoration: underline;
        }

        .search-prompt .hint {
            max-width: 26rem;
            margin: 0.5rem auto 0;
            font-size: 0.875rem;
            color: var(--text-muted);
        }

        /* Prompts */
        .search-prompt,
        .no-results {
            text-align: center;
            padding: 4rem 2rem;
        }

        .prompt-icon,
        .no-results-icon {
            font-size: 2.5rem;
            line-height: 1;
            margin-bottom: 1rem;
            color: var(--surface-400);
        }

        .search-prompt h3,
        .no-results h3 {
            margin: 0 0 0.5rem;
            color: var(--text-primary, #e0e0e0);
        }

        .search-prompt p,
        .no-results p {
            margin: 0;
            color: var(--text-secondary, #a0a0a0);
        }

        /* Results Sections */
        .results-sections {
            display: flex;
            flex-direction: column;
            gap: 2rem;
        }

        .section-title {
            font-size: 1.125rem;
            font-weight: 700;
            color: var(--text-primary);
            margin: 0 0 0.5rem;
        }

        /* Artists Grid */
        .artists-grid,
        .albums-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
            gap: 0.75rem;
        }

        .load-more-btn {
            display: block;
            margin-top: 0.5rem;
            height: 38px;
            padding: 0 1rem;
            background: var(--surface-200);
            border: none;
            border-radius: 8px;
            color: var(--text-primary);
            cursor: pointer;
            font-size: 0.875rem;
            font-weight: 500;
        }

        .load-more-btn:hover {
            background: var(--surface-300);
        }

        .artist-card,
        .album-card {
            min-height: 52px;
            display: flex;
            align-items: center;
            gap: 0.75rem;
            padding: 0.5rem;
            border-radius: var(--radius);
            cursor: pointer;
            transition: background 0.15s;
        }

        .artist-card:hover,
        .album-card:hover {
            background: var(--surface-100);
        }

        .artist-info {
            flex: 1;
            overflow: hidden;
        }

        .artist-name {
            font-weight: 500;
            color: var(--text-primary, #e0e0e0);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .artist-count {
            font-size: 0.75rem;
            color: var(--text-muted, #707070);
        }

        /* Card Actions (Artist/Album) */
        .card-actions {
            display: flex;
            gap: 0.25rem;
            margin-left: auto;
            opacity: 0;
            transition: opacity 0.15s;
        }

        .artist-card:hover .card-actions,
        .album-card:hover .card-actions,
        .card-actions:focus-within {
            opacity: 1;
        }

        .action-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 34px;
            height: 34px;
            background: var(--surface-300);
            border: none;
            border-radius: 50%;
            color: var(--text-primary);
            font-size: 0.9375rem;
            cursor: pointer;
            transition: background 0.15s;
        }

        .action-btn:hover {
            background: var(--surface-400);
        }

        /* Albums Grid */
        .album-info {
            flex: 1;
            overflow: hidden;
        }

        .album-name {
            font-weight: 500;
            color: var(--text-primary, #e0e0e0);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .album-artist {
            display: flex;
            gap: 0.25em;
            font-size: 0.75rem;
            color: var(--text-secondary, #a0a0a0);
            white-space: nowrap;
        }

        /* A long artist gives way to the counts */
        .album-by {
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .album-counts {
            flex: none;
        }

        .albums-grid {
            grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
        }

        /* Songs List */
        .songs-list {
            display: flex;
            flex-direction: column;
            gap: 2px;
            /* Hint browser this element transforms during scroll */
            will-change: transform;
            /* Contain paint to this element */
            contain: paint;
        }

        .song-item {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            padding: 0 0.5rem;
            border-radius: 8px;
            cursor: pointer;
            transition: background 0.15s;
            height: 52px;
            box-sizing: border-box;
            /* Strict containment for individual items */
            contain: layout style;
        }

        .song-item:hover {
            background: var(--surface-100);
        }

        .song-icon {
            font-size: 1.25rem;
            opacity: 0.7;
        }

        .song-info {
            flex: 1;
            overflow: hidden;
        }

        .song-title {
            font-weight: 500;
            color: var(--text-primary, #e0e0e0);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .song-meta {
            margin-top: 1px;
            font-size: 0.8125rem;
            color: var(--text-secondary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .add-btn,
        .radio-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            flex: none;
            width: 36px;
            height: 36px;
            border: none;
            border-radius: 8px;
            background: none;
            color: var(--text-secondary);
            font-size: 1rem;
            cursor: pointer;
            opacity: 0;
            transition: opacity 0.15s, background 0.15s, color 0.15s;
        }

        .song-item:hover .add-btn,
        .song-item:hover .radio-btn {
            opacity: 1;
        }

        .add-btn:hover,
        .radio-btn:hover {
            background: var(--surface-300);
            color: var(--text-primary);
        }

        /* Folders List */
        .folders-list {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        .folder-item {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            min-height: 52px;
            padding: 0 0.5rem;
            border-radius: 8px;
            cursor: pointer;
            transition: background 0.15s;
        }

        .folder-item:hover {
            background: var(--surface-100);
        }

        .folder-info {
            flex: 1;
            overflow: hidden;
        }

        .folder-name {
            font-weight: 500;
            color: var(--text-primary, #e0e0e0);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .folder-path {
            font-size: 0.75rem;
            color: var(--text-muted, #707070);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .folder-count {
            font-size: 0.75rem;
            color: var(--text-secondary, #a0a0a0);
            white-space: nowrap;
        }

        /* Mobile */
        @media (max-width: 767px) {
            .song-item {
                user-select: none;
                -webkit-user-select: none;
            }

            .search-input {
                font-size: 1rem;
                min-width: 0;
            }

            .search-input::placeholder {
                font-size: 0.875rem;
            }

            .artists-grid {
                grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
            }

            .add-btn,
            .radio-btn,
            .card-actions {
                opacity: 1;
            }
        }

        @media (max-width: 767px) {
            .song-item,
            .folder-item,
            .artist-card,
            .album-card {
                padding: 0 0.25rem;
            }

            .artists-grid,
            .albums-grid {
                grid-template-columns: minmax(0, 1fr);
                gap: 0.25rem;
            }

            .add-btn,
            .radio-btn {
                width: 40px;
                height: 44px;
            }
        }

        /* Out of the flow until wanted, so a hidden pair of buttons does not truncate the name */
        @media (min-width: 768px) {
            .artist-card:not(:hover) .card-actions:not(:focus-within),
            .album-card:not(:hover) .card-actions:not(:focus-within) {
                position: absolute;
                pointer-events: none;
            }
        }

        @media (max-width: 767px) {
            .example-btn {
                min-height: 36px;
            }
        }
    `
}

export default defineComponent('quick-search-page', QuickSearchPage);
