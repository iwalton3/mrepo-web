import {defineComponent,html,when,Component} from 'vdx/framework.js';import offlineStore,{shouldShowOfflineWarnings} from '../offline/offline-store.js';import {isAvailableOffline} from '../offline/offline-audio.js';export class OfflineIndicator extends Component{static props={songUuid:null}
static stores={offline:offlineStore}
constructor(props){super(props);this.state={isOffline:false,isChecking:true};}
async mounted(){await this.checkStatus();}
propsChanged(prop){if (prop==='songUuid'){this.checkStatus();}}
async checkStatus(){const uuid=this.props.songUuid;if (!uuid){this.state.isChecking=false;return;}
const requestId=(this._checkId||0)+1;this._checkId=requestId;this.state.isChecking=true;try{const available=await isAvailableOffline(uuid);if (this._checkId!==requestId) return;this.state.isOffline=available;}catch (e){console.error('Failed to check offline status:',e);}
if (this._checkId===requestId){this.state.isChecking=false;}}
isDownloading(){const progress=this.stores.offline.downloadProgress;if (!progress) return false;return progress.currentSongUuid===this.props.songUuid;}
template(){const{isOffline,isChecking}=this.state;const isDownloading=this.isDownloading();const showIndicator=shouldShowOfflineWarnings()||isOffline||isDownloading;if (!showIndicator&&!isDownloading){return html``;}
if (isChecking){return html`<span class="offline-indicator checking">...</span>`;}
if (isDownloading){return html`
<span class="offline-indicator downloading" title="Downloading...">
<span class="spinner"></span>
</span>
`;}
if (isOffline){return html`
<span class="offline-indicator available" title="Available offline">
<i class="mi mi-check"></i>
</span>
`;}
if (shouldShowOfflineWarnings()){return html`
<span class="offline-indicator unavailable" title="Not available offline">
<i class="mi mi-offline"></i>
</span>
`;}
return html``;}
static styles=`
        :host {
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }

        .offline-indicator {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 18px;
            height: 18px;
            font-size: 0.75rem;
        }

        .offline-indicator.checking {
            color: var(--text-muted, #707070);
        }

        .offline-indicator.available {
            color: var(--success-500, #22c55e);
        }

        .offline-indicator.unavailable {
            color: var(--text-muted, #707070);
            opacity: 0.6;
        }

        .offline-indicator.downloading {
            color: var(--primary-500, #2196f3);
        }

        .icon {
            line-height: 1;
        }

        .spinner {
            width: 12px;
            height: 12px;
            border: 2px solid var(--surface-300, #404040);
            border-top-color: var(--primary-500, #2196f3);
            border-radius: 50%;
            animation: spin 0.8s linear infinite;
        }

        @keyframes spin {
            to { transform: rotate(360deg); }
        }
    `}
export default defineComponent('offline-indicator',OfflineIndicator);