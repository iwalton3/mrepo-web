/**
 * playlist-download-btn.js - Download/delete button for offline playlists
 *
 * Shows download button if not offline, progress during download,
 * or storage info with delete option if downloaded.
 */

import { defineComponent, html, when, raw, Component } from 'vdx/framework.js';
import offlineStore, { formatBytes } from '../offline/offline-store.js';
import {
    downloadPlaylist,
    deleteOfflinePlaylist,
    cancelDownload,
    isPlaylistOffline,
    getPlaylistStorageSize
} from '../offline/offline-audio.js';
import 'vdxui/button/button.js';
import 'vdxui/overlay/dialog.js';

export class PlaylistDownloadBtn extends Component {
    static props = {
        playlistId: null,
        playlistName: '',
        shareLink: null,    // of a playlist that is somebody else's
        variant: 'compact'  // 'compact' (icon) or 'full' (button with text)
    }

    static stores = { offline: offlineStore }

    constructor(props) {
        super(props);

        this.state = {
            isOffline: false,
            storageSize: 0,
            isLoading: true,
            isDeleting: false,
            downloadError: null,
            confirmDialog: { show: false, title: '', message: '', action: null }
        };
    }

    async mounted() {
        await this.checkOfflineStatus();
    }

    propsChanged(prop) {
        if (prop === 'playlistId') {
            this.checkOfflineStatus();
        }
    }

    async checkOfflineStatus() {
        if (!this.props.playlistId) {
            this.state.isLoading = false;
            return;
        }

        this.state.isLoading = true;
        try {
            this.state.isOffline = await isPlaylistOffline(this.props.playlistId);
            if (this.state.isOffline) {
                this.state.storageSize = await getPlaylistStorageSize(this.props.playlistId);
            }
        } catch (e) {
            console.error('Failed to check offline status:', e);
        }
        this.state.isLoading = false;
    }

    async handleDownload() {
        this.state.downloadError = null;

        const result = await downloadPlaylist(this.props.playlistId, null, this.props.shareLink && { share: this.props.shareLink, name: this.props.playlistName });

        if (result.success) {
            this.state.isOffline = true;
            this.state.storageSize = result.totalSize;

            if (result.errors && result.errors.length > 0) {
                console.warn('Some songs failed to download:', result.errors);
            }

            // Refresh status to get accurate storage size
            await this.checkOfflineStatus();
        } else if (result.reason !== 'cancelled') {
            this.state.downloadError = result.error || result.reason;
        }
    }

    handleCancel() {
        cancelDownload();
    }

    handleDelete() {
        this.showConfirmDialog(
            'Remove Offline Playlist',
            `Remove "${this.props.playlistName}" from offline storage?`,
            'deletePlaylist'
        );
    }

    async doDeletePlaylist() {
        this.state.isDeleting = true;
        try {
            await deleteOfflinePlaylist(this.props.playlistId);
            this.state.isOffline = false;
            this.state.storageSize = 0;
        } catch (e) {
            console.error('Failed to delete offline playlist:', e);
        }
        this.state.isDeleting = false;
    }

    showConfirmDialog(title, message, action) {
        this.state.confirmDialog = { show: true, title, message, action };
    }

    handleConfirmDialogConfirm() {
        const { action } = this.state.confirmDialog;
        this.state.confirmDialog = { show: false, title: '', message: '', action: null };

        if (action === 'deletePlaylist') {
            this.doDeletePlaylist();
        }
    }

    handleConfirmDialogCancel() {
        this.state.confirmDialog = { show: false, title: '', message: '', action: null };
    }

    isDownloading() {
        const progress = this.stores.offline.downloadProgress;
        return progress && progress.playlistId === this.props.playlistId;
    }

    getProgress() {
        const progress = this.stores.offline.downloadProgress;
        if (progress && progress.playlistId === this.props.playlistId) {
            return progress;
        }
        return null;
    }

    template() {
        const { isOffline, storageSize, isLoading, isDeleting, downloadError, confirmDialog } = this.state;
        const { variant } = this.props;
        const progress = this.getProgress();
        const isDownloading = !!progress;
        const isFull = variant === 'full';

        let content = html``;

        if (isLoading) {
            // Compact variant shows nothing while loading
            if (isFull) {
                content = html`<cl-button severity="secondary" disabled title="Download Offline"><i class="mi mi-download"></i><span class="act-label">Download</span></cl-button>`;
            }
        } else if (isDownloading) {
            // Downloading state
            const percent = progress.total > 0
                ? Math.round((progress.current / progress.total) * 100)
                : 0;

            content = html`
                <div class="download-btn downloading ${isFull ? 'full status-line' : ''}">
                    <div class="progress-bar">
                        <div class="progress-fill" style="width: ${percent}%"></div>
                    </div>
                    <div class="progress-info">
                        <span class="progress-text">${isFull ? 'Downloading ' : ''}${progress.current}/${progress.total}</span>
                        <span class="progress-song">${progress.currentSongName}</span>
                    </div>
                    <button class="cancel-btn" on-click="handleCancel" title="Cancel download">
                        <i class="mi mi-x"></i>
                    </button>
                </div>
            `;
        } else if (isOffline) {
            // Already offline
            if (isFull) {
                content = html`
                    <div class="download-btn offline status-line">
                        <span class="status-text"><i class="mi mi-check"></i> Offline · ${formatBytes(storageSize)}</span>
                        <cl-button severity="secondary"
                                   on-click="handleDownload"
                                   title="Sync playlist - download new songs">
                            <i class="mi mi-refresh"></i> Sync
                        </cl-button>
                        <cl-button severity="danger"
                                   on-click="handleDelete"
                                   disabled="${isDeleting}">
                            <i class="mi mi-trash"></i> ${isDeleting ? 'Removing...' : 'Remove'}
                        </cl-button>
                    </div>
                `;
            } else {
                // Compact variant - indicator only
                content = html`
                    <div class="download-btn offline">
                        <span class="offline-badge" title="Available offline (${formatBytes(storageSize)})"><i class="mi mi-check"></i></span>
                    </div>
                `;
            }
        } else if (isFull) {
            // Not offline - show download button (full variant only)
            content = html`
                <div class="download-btn full">
                    <cl-button severity="secondary" on-click="handleDownload" title="Download Offline">
                        <i class="mi mi-download"></i><span class="act-label">Download</span>
                    </cl-button>
                    ${when(downloadError, html`
                        <div class="status-line"><span class="status-text error-msg"><i class="mi mi-warn"></i> Download failed: ${downloadError}</span></div>
                    `)}
                </div>
            `;
        }

        return html`
            ${content}
            ${when(confirmDialog.show, () => html`
                <cl-dialog visible="true" header="${confirmDialog.title}" on-close="handleConfirmDialogCancel">
                    <p>${confirmDialog.message}</p>
                    <div slot="footer" style="display: flex; gap: 0.5rem; justify-content: flex-end;">
                        <cl-button severity="secondary" on-click="handleConfirmDialogCancel">Cancel</cl-button>
                        <cl-button severity="danger" on-click="handleConfirmDialogConfirm">Remove</cl-button>
                    </div>
                </cl-dialog>
            `)}
        `;
    }

    static styles = /*css*/`
        :host {
            display: inline-block;
        }

        :host([variant="full"]) {
            display: contents;
        }

        .download-btn {
            display: flex;
            align-items: center;
            gap: 0.5rem;
            font-size: 0.75rem;
        }

        .download-btn.full {
            display: contents;
        }

        /* Downloading state */
        .download-btn.downloading {
            display: grid;
            grid-template-columns: minmax(0, 1fr) 36px;
            align-items: center;
            column-gap: 0.25rem;
            width: 130px;
        }

        .progress-bar {
            grid-row: 2;
            height: 4px;
            background: var(--surface-300);
            border-radius: 2px;
            overflow: hidden;
        }

        .progress-fill {
            height: 100%;
            background: var(--primary-400);
            transition: width 0.2s;
        }

        .progress-info {
            grid-row: 1;
            display: flex;
            gap: 0.75rem;
            min-width: 0;
            line-height: 1.5rem;
        }

        .progress-text {
            flex: none;
            font-size: 0.8125rem;
            font-variant-numeric: tabular-nums;
            color: var(--text-primary);
        }

        .progress-song {
            flex: 1;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            font-size: 0.8125rem;
            color: var(--text-muted);
        }

        .cancel-btn {
            grid-area: 1 / 2 / 3 / 3;
            display: flex;
            align-items: center;
            justify-content: center;
            width: 36px;
            height: 36px;
            border: none;
            border-radius: 8px;
            background: none;
            color: var(--text-secondary);
            cursor: pointer;
        }

        .cancel-btn:hover {
            background: var(--surface-200);
            color: var(--text-primary);
        }

        /* Offline state */
        .download-btn.offline {
            gap: 0.5rem;
        }

        .offline-badge {
            color: var(--success-500, #22c55e);
            font-weight: 500;
        }

        /* Error state */
        .error-msg {
            color: var(--danger-300);
        }

        .download-btn.full.downloading {
            width: auto;
        }

        /* The list row already names the playlist; keep the count and the bar */
        .download-btn.downloading:not(.full) .progress-song {
            display: none;
        }
    `
}

export default defineComponent('playlist-download-btn', PlaylistDownloadBtn);
