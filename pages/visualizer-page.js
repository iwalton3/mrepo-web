import {defineComponent,html,when,each,Component} from 'vdx/framework.js';import {player,playerStore} from '../stores/player-store.js';import '../components/channel-view.js';import {profile} from '#profile';const VISUALIZER_MODE_KEY='music-visualizer-mode';const VISUALIZER_PRESET_KEY='music-visualizer-preset';const VISUALIZER_RANDOM_PER_SONG_KEY='music-visualizer-random-per-song';const VISUALIZER_PRESET_PACKS_KEY='music-visualizer-preset-packs';const BASE=profile.endpoints.basePath;const BUTTERCHURN_URL=`${BASE}/vendor/butterchurn/butterchurn.min.js`;const BUTTERCHURN_PRESETS_URL=`${BASE}/vendor/butterchurn/butterchurnPresets.min.js`;const BUTTERCHURN_PRESET_META_URL=`${BASE}/vendor/butterchurn/presetPackMeta.min.js`;const PRESET_PACKS=[{id:'base',label:'Base',description:'High quality curated presets'},{id:'extra',label:'Extra',description:'Additional community presets'},{id:'image',label:'Image',description:'Image-based presets'}];export class VisualizerPage extends Component{constructor(props){super(props);let savedMode='butterchurn';let savedRandomPerSong=false;let savedPresetPacks=['base'];try{savedMode=localStorage.getItem(VISUALIZER_MODE_KEY)||'butterchurn';savedRandomPerSong=localStorage.getItem(VISUALIZER_RANDOM_PER_SONG_KEY)==='true';const packsJson=localStorage.getItem(VISUALIZER_PRESET_PACKS_KEY);if (packsJson){savedPresetPacks=JSON.parse(packsJson);}}catch (e){}
this.state={error:null,loading:true,mode:savedMode,presetNames:[],allPresetNames:[],currentPreset:'',showPresetMenu:false,showModeMenu:false,isFullscreen:false,randomPresetPerSong:savedRandomPerSong,enabledPacks:savedPresetPacks};}
async mounted(){this._resizeHandler=()=>this._handleResize();window.addEventListener('resize',this._resizeHandler);this._fullscreenHandler=()=>{this.state.isFullscreen=!!document.fullscreenElement;};document.addEventListener('fullscreenchange',this._fullscreenHandler);this._visibilityHandler=()=>{if (document.visibilityState==='visible'){this._requestWakeLock();}};document.addEventListener('visibilitychange',this._visibilityHandler);this._toolbarObserver=new ResizeObserver(()=>{const bar=this.querySelector('.toolbar');if (bar) this.style.setProperty('--toolbar-h',`${bar.offsetHeight}px`);});this._toolbarObserver.observe(this.querySelector('.toolbar'));this._requestWakeLock();await new Promise(r=>requestAnimationFrame(r));if (!this._isMounted) return;await this._initVisualizer();if (!this._isMounted) return;this._startRenderLoop();}
unmounted(){this._stopRenderLoop();this._toolbarObserver?.disconnect();if (this._resizeHandler){window.removeEventListener('resize',this._resizeHandler);}
if (this._fullscreenHandler){document.removeEventListener('fullscreenchange',this._fullscreenHandler);}
if (this._unsubscribeAudioSource){this._unsubscribeAudioSource();this._unsubscribeAudioSource=null;}
if (this._visibilityHandler){document.removeEventListener('visibilitychange',this._visibilityHandler);}
this._releaseWakeLock();player.removeAnalyser();this._visualizer=null;this._presets=null;this._analyser=null;let lowLatencyAlways=false;try{const stored=localStorage.getItem('music-low-latency-always');const isMobile=/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)||(navigator.maxTouchPoints>0&&window.innerWidth<768);lowLatencyAlways=stored!==null?stored==='true':!isMobile;}catch (e){}
if (!lowLatencyAlways){player.switchLatencyMode('playback');}}
async _requestWakeLock(){if ('wakeLock'in navigator){try{this._wakeLock=await navigator.wakeLock.request('screen');}catch (e){console.warn('Wake lock request failed:',e.message);}}}
_releaseWakeLock(){if (this._wakeLock){this._wakeLock.release().catch(()=>{});this._wakeLock=null;}}
async _initVisualizer(){try{const testCanvas=document.createElement('canvas');const gl=testCanvas.getContext('webgl')||testCanvas.getContext('experimental-webgl');if (!gl){throw new Error('WebGL is not supported in this browser');}
const[butterchurnModule]=await Promise.all([import(BUTTERCHURN_URL),import(BUTTERCHURN_PRESETS_URL),import(BUTTERCHURN_PRESET_META_URL)]);if (!this._isMounted) return;const butterchurn=butterchurnModule.default||butterchurnModule;if (!butterchurn||!butterchurn.createVisualizer){throw new Error('butterchurn library not loaded correctly');}
const butterchurnPresets=window.allButterchurnPresets.default;if (!butterchurnPresets){throw new Error('butterchurn presets not loaded correctly');}
const presetPackMeta=window.presetPackMetaButterchurnPresets;if (presetPackMeta){this._presetPackMeta={base:presetPackMeta.getBasePresetKeys().presets,extra:presetPackMeta.getExtraPresetKeys().presets,image:presetPackMeta.getImagePresetKeys().presets};}
const canvas=this.refs.canvas;if (!canvas){throw new Error('Canvas element not found');}
const analyser=await player.switchLatencyMode('interactive');if (!this._isMounted) return;this._analyser=analyser;const audioContext=player.getAudioContext();if (!audioContext){throw new Error('Audio context not available. Try playing a song first.');}
const visualizerInputNode=player.getVisualizerInputNode();if (!visualizerInputNode){throw new Error('Audio source not available. Try playing a song first.');}
if (audioContext.state==='suspended'){await audioContext.resume();if (!this._isMounted) return;}
this._2dCanvas=this.refs.canvas2d;if (this._2dCanvas){this._2dCtx=this._2dCanvas.getContext('2d');}
const rect=this.refs.container.getBoundingClientRect();canvas.width=rect.width*(window.devicePixelRatio||1);canvas.height=rect.height*(window.devicePixelRatio||1);const visualizer=butterchurn.createVisualizer(audioContext,canvas,{width:canvas.width,height:canvas.height,pixelRatio:window.devicePixelRatio||1,textureRatio:1});visualizer.connectAudio(visualizerInputNode);const presets=butterchurnPresets;const allPresetNames=Object.keys(presets).sort();this._visualizer=visualizer;this._presets=presets;this.state.allPresetNames=allPresetNames;this._updateFilteredPresets();if (this.state.presetNames.length>0){let savedPreset=null;try{savedPreset=localStorage.getItem(VISUALIZER_PRESET_KEY);}catch (e){}
if (savedPreset&&this.state.presetNames.includes(savedPreset)){this._setPreset(savedPreset);}else{this._randomPreset();}}
this.state.loading=false;this._handleResize();if (this.state.mode==='butterchurn'){player.removeAnalyser();}
this._unsubscribeAudioSource=player.onAudioSourceChange(()=>{const inputNode=player.getVisualizerInputNode();if (this._visualizer&&inputNode){try{this._visualizer.connectAudio(inputNode);}catch (e){console.warn('Failed to reconnect visualizer audio:',e);}}});}catch (e){console.error('Visualizer init error:',e);this.state.error=e.message;this.state.loading=false;}}
_loadScript(url){return new Promise((resolve,reject)=>{if (document.querySelector(`script[src="${url}"]`)){resolve();return;}
const script=document.createElement('script');script.src=url;script.onload=resolve;script.onerror=()=>reject(new Error(`Failed to load ${url}`));document.head.appendChild(script);});}
_setPreset(name){if (!this._visualizer||!this._presets[name]) return;this._visualizer.loadPreset(this._presets[name],2.0);this.state.currentPreset=name;this.state.showPresetMenu=false;try{localStorage.setItem(VISUALIZER_PRESET_KEY,name);}catch (e){}}
_randomPreset(){const names=this.state.presetNames;if (names.length===0) return;const randomIndex=Math.floor(Math.random()*names.length);this._setPreset(names[randomIndex]);}
_checkSongChange(){const currentUuid=playerStore.state.currentSong?.uuid||null;if (currentUuid&&currentUuid!==this._lastSongUuid){this._lastSongUuid=currentUuid;if (this.state.randomPresetPerSong&&this.state.mode==='butterchurn'){this._randomPreset();}}}
toggleRandomPerSong(){this.state.randomPresetPerSong=!this.state.randomPresetPerSong;try{localStorage.setItem(VISUALIZER_RANDOM_PER_SONG_KEY,String(this.state.randomPresetPerSong));}catch (e){}}
togglePresetPack(packId){const packs=[...this.state.enabledPacks];const index=packs.indexOf(packId);if (index===-1){packs.push(packId);}else{if (packs.length>1){packs.splice(index,1);}}
this.state.enabledPacks=packs;try{localStorage.setItem(VISUALIZER_PRESET_PACKS_KEY,JSON.stringify(packs));}catch (e){}
this._updateFilteredPresets();}
_updateFilteredPresets(){if (!this._presetPackMeta||!this.state.allPresetNames){this.state.presetNames=this.state.allPresetNames||[];return;}
const allowedPresets=new Set();for (const packId of this.state.enabledPacks){const packPresets=this._presetPackMeta[packId];if (packPresets){for (const name of packPresets){allowedPresets.add(name);}}}
this.state.presetNames=this.state.allPresetNames.filter(name=>allowedPresets.has(name));}
_handleResize(){const canvas=this.refs.canvas;const canvas2d=this.refs.canvas2d;const container=this.refs.container;if (!container) return;const rect=container.getBoundingClientRect();const dpr=window.devicePixelRatio||1;if (canvas){canvas.width=rect.width*dpr;canvas.height=rect.height*dpr;if (this._visualizer){this._visualizer.setRendererSize(canvas.width,canvas.height);}}
if (canvas2d){canvas2d.width=rect.width*dpr;canvas2d.height=rect.height*dpr;if (this._2dCtx){this._2dCtx.fillStyle='#000';this._2dCtx.fillRect(0,0,canvas2d.width,canvas2d.height);}
this._spectrogramColors=new Array(256);for (let i=0;i<256;i++){const normalized=i/255;const hue=240-normalized*240;const lightness=5+normalized*45;const rgb=this._hslToRgb(hue/360,1,lightness/100);this._spectrogramColors[i]=rgb;}}}
_hslToRgb(h,s,l){let r,g,b;if (s===0){r=g=b=l;}else{const hue2rgb=(p,q,t)=>{if (t<0) t+=1;if (t>1) t-=1;if (t<1/6) return p+(q-p)*6*t;if (t<1/2) return q;if (t<2/3) return p+(q-p)*(2/3-t)*6;return p;};const q=l<0.5?l*(1+s):l+s-l*s;const p=2*l-q;r=hue2rgb(p,q,h+1/3);g=hue2rgb(p,q,h);b=hue2rgb(p,q,h-1/3);}
return[Math.round(r*255),Math.round(g*255),Math.round(b*255)];}
_startRenderLoop(){let lastTime=0;let lastToolbarUpdate=0;this._lastSongUuid=playerStore.state.currentSong?.uuid||null;this._renderLoopActive=true;const render=(time)=>{if (!this._renderLoopActive||!this._isMounted){this._animationFrame=null;return;}
if (time-lastTime>=16){switch (this.state.mode){case'butterchurn':if (this._visualizer){this._visualizer.render();}
break;case'spectrogram':this._renderSpectrogram(false);break;case'waveform':this._renderWaveform();break;case'both':this._renderSplitView();break;}
lastTime=time;}
if (time-lastToolbarUpdate>=250){this._updateToolbar();this._checkSongChange();lastToolbarUpdate=time;}
this._animationFrame=requestAnimationFrame(render);};this._animationFrame=requestAnimationFrame(render);}
_renderSpectrogram(){if (!this._analyser||!this._2dCtx||!this._spectrogramColors) return;const canvas=this._2dCanvas;const ctx=this._2dCtx;const analyser=this._analyser;const colors=this._spectrogramColors;const bufferLength=analyser.frequencyBinCount;if (!this._freqData||this._freqData.length!==bufferLength){this._freqData=new Uint8Array(bufferLength);}
analyser.getByteFrequencyData(this._freqData);const shiftAmount=2;const imageData=ctx.getImageData(shiftAmount,0,canvas.width-shiftAmount,canvas.height);ctx.putImageData(imageData,0,0);const colData=ctx.createImageData(shiftAmount,canvas.height);const pixels=colData.data;for (let y=0;y<canvas.height;y++){const normalizedY=(canvas.height-1-y)/canvas.height;const logIndex=Math.pow(normalizedY,2)*bufferLength;const freqIndex=Math.min(logIndex|0,bufferLength-1);const value=this._freqData[freqIndex];const rgb=colors[value];for (let x=0;x<shiftAmount;x++){const idx=(y*shiftAmount+x)*4;pixels[idx]=rgb[0];pixels[idx+1]=rgb[1];pixels[idx+2]=rgb[2];pixels[idx+3]=255;}}
ctx.putImageData(colData,canvas.width-shiftAmount,0);}
_renderSplitView(){if (!this._analyser||!this._2dCtx||!this._spectrogramColors) return;const canvas=this._2dCanvas;const ctx=this._2dCtx;const analyser=this._analyser;const colors=this._spectrogramColors;const halfHeight=Math.floor(canvas.height/2);const bufferLength=analyser.frequencyBinCount;if (!this._waveData||this._waveData.length!==analyser.fftSize){this._waveData=new Uint8Array(analyser.fftSize);}
if (!this._freqData||this._freqData.length!==bufferLength){this._freqData=new Uint8Array(bufferLength);}
analyser.getByteTimeDomainData(this._waveData);analyser.getByteFrequencyData(this._freqData);ctx.fillStyle='rgb(0, 0, 0)';ctx.fillRect(0,0,canvas.width,halfHeight);ctx.lineWidth=2;ctx.strokeStyle='rgb(0, 255, 128)';ctx.beginPath();const sliceWidth=canvas.width/this._waveData.length;let x=0;for (let i=0;i<this._waveData.length;i++){const v=this._waveData[i]/128.0;const y=(v*halfHeight)/2;if (i===0){ctx.moveTo(x,y);}else{ctx.lineTo(x,y);}
x+=sliceWidth;}
ctx.stroke();ctx.strokeStyle='rgba(255, 255, 255, 0.3)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,halfHeight);ctx.lineTo(canvas.width,halfHeight);ctx.stroke();const shiftAmount=2;const spectrogramHeight=canvas.height-halfHeight;const imageData=ctx.getImageData(shiftAmount,halfHeight,canvas.width-shiftAmount,spectrogramHeight);ctx.putImageData(imageData,0,halfHeight);const colData=ctx.createImageData(shiftAmount,spectrogramHeight);const pixels=colData.data;for (let y=0;y<spectrogramHeight;y++){const normalizedY=(spectrogramHeight-1-y)/spectrogramHeight;const logIndex=Math.pow(normalizedY,2)*bufferLength;const freqIndex=Math.min(logIndex|0,bufferLength-1);const value=this._freqData[freqIndex];const rgb=colors[value];for (let xOff=0;xOff<shiftAmount;xOff++){const idx=(y*shiftAmount+xOff)*4;pixels[idx]=rgb[0];pixels[idx+1]=rgb[1];pixels[idx+2]=rgb[2];pixels[idx+3]=255;}}
ctx.putImageData(colData,canvas.width-shiftAmount,halfHeight);}
_renderWaveform(){if (!this._analyser||!this._2dCtx) return;const canvas=this._2dCanvas;const ctx=this._2dCtx;const analyser=this._analyser;const bufferLength=analyser.fftSize;if (!this._waveData||this._waveData.length!==bufferLength){this._waveData=new Uint8Array(bufferLength);}
analyser.getByteTimeDomainData(this._waveData);ctx.fillStyle='rgb(0, 0, 0)';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.lineWidth=2;ctx.strokeStyle='rgb(0, 255, 128)';ctx.beginPath();const sliceWidth=canvas.width/bufferLength;let x=0;for (let i=0;i<bufferLength;i++){const v=this._waveData[i]/128.0;const y=(v*canvas.height)/2;if (i===0){ctx.moveTo(x,y);}else{ctx.lineTo(x,y);}
x+=sliceWidth;}
ctx.stroke();}
closeModeMenu(){this.state.showModeMenu=false;}
setMode(mode){this.state.showModeMenu=false;if (mode===this.state.mode) return;const wasButterchurn=this.state.mode==='butterchurn';const isButterchurn=mode==='butterchurn';this.state.mode=mode;try{localStorage.setItem(VISUALIZER_MODE_KEY,mode);}catch (e){}
if (wasButterchurn&&!isButterchurn){if (this._analyser){player.insertAnalyser(this._analyser);}}else if (!wasButterchurn&&isButterchurn){player.removeAnalyser();}
if (this._2dCtx&&this._2dCanvas){this._2dCtx.fillStyle='#000';this._2dCtx.fillRect(0,0,this._2dCanvas.width,this._2dCanvas.height);}}
_updateToolbar(){const state=playerStore.state;const playBtn=this.querySelector('.play-btn');if (playBtn){const isPlaying=state.isPlaying;playBtn.title=isPlaying?'Pause':'Play';const iconHtml=isPlaying?'<i class="mi mi-pause"></i>':'<i class="mi mi-play"></i>';if (playBtn.innerHTML!==iconHtml){playBtn.innerHTML=iconHtml;}}
const seek=this.querySelector('.seek-slider');if (seek&&!this._seeking){const seekable=state.currentSong?.seekable;seek.disabled=!state.currentSong||seekable===false||seekable===0;seek.max=state.duration||100;this._showPosition(state.currentTime||0);this.querySelector('.time-total').textContent=this.formatTime(state.duration);}
const titleEl=this.querySelector('.song-title');if (titleEl&&state.currentSong){const title=this.getDisplayTitle(state.currentSong);if (titleEl.textContent!==title){titleEl.textContent=title;}}}
_stopRenderLoop(){this._renderLoopActive=false;if (this._animationFrame){cancelAnimationFrame(this._animationFrame);this._animationFrame=null;}}
togglePresetMenu(){this.state.showPresetMenu=!this.state.showPresetMenu;}
async toggleFullscreen(){try{if (document.fullscreenElement){await document.exitFullscreen();}else{await this.refs.container?.requestFullscreen();}}catch (e){console.warn('Fullscreen error:',e);}}
_showPosition(seconds){const seek=this.querySelector('.seek-slider');seek.value=seconds;seek.style.setProperty('--fill',`${Math.min(100,seconds/seek.max*100)}%`);this.querySelector('.time-now').textContent=this.formatTime(seconds);}
handleSeekDrag(e){this._seeking=true;this._showPosition(Number(e.target.value));}
handleSeek(e){this._seeking=false;player.seek(Number(e.target.value));}
handlePlayPause(){player.togglePlayPause();}
handlePrevious(){player.previous();}
handleNext(){player.next();}
formatTime(seconds){if (!seconds||isNaN(seconds)) return'0:00';const mins=Math.floor(seconds/60);const secs=Math.floor(seconds%60);return`${mins}:${secs.toString().padStart(2,'0')}`;}
getDisplayTitle(song){if (!song) return'No song playing';if (song.title) return song.title;const path=song.virtual_file||song.file||'';const filename=path.split('/').pop()||'';return filename.replace(/\.[^.]+$/,'')||'Unknown';}
template(){const{error,loading,mode,presetNames,currentPreset,showPresetMenu,showModeMenu,isFullscreen}=this.state;const currentSong=playerStore.state.currentSong;const isPlaying=playerStore.state.isPlaying;return html`
<div class="visualizer-container" ref="container">
${when(loading,()=>html`
<div class="loading-overlay">
<div class="loading-spinner"></div>
<p>Loading visualizer...</p>
</div>
`)}
${when(error&&mode!=='channels',()=>html`
<div class="error-overlay">
<div class="error-icon"><i class="mi mi-warn"></i></div>
<h2>Visualizer Unavailable</h2>
<p>${error}</p>
<p class="error-hint">Try using a browser with WebGL support.</p>
</div>
`)}
<!-- WebGL canvas for butterchurn -->
<canvas ref="canvas" class="visualizer-canvas ${mode!=='butterchurn'?'hidden':''}"></canvas>
<!-- 2D canvas for spectrogram/waveform/both -->
<canvas ref="canvas2d" class="visualizer-canvas canvas-2d ${mode==='butterchurn'?'hidden':''}"></canvas>
<!-- Inside the picture area only: the toolbar stays below it -->
${when(mode==='channels',()=>html`<div class="channels"><channel-view></channel-view></div>`)}
<!-- Preset selector overlay -->
${when(showPresetMenu&&!error,()=>html`
<div class="preset-overlay" on-click="${()=>this.state.showPresetMenu=false}">
<div class="preset-menu" on-click="${(e)=>e.stopPropagation()}">
<div class="preset-header">
<h3>Select Preset</h3>
<button class="close-btn" on-click="${()=>this.state.showPresetMenu=false}"><i class="mi mi-x"></i></button>
</div>
<div class="preset-options">
<div class="preset-option-row">
<label class="preset-option">
<input type="checkbox" checked="${this.state.randomPresetPerSong}" on-change="toggleRandomPerSong">
<span>Random preset each song</span>
</label>
<span class="preset-count">${presetNames.length} presets</span>
</div>
<div class="preset-packs">
<span class="pack-label">Packs:</span>
${each(PRESET_PACKS,pack=>html`
<label class="pack-option" title="${pack.description}">
<input type="checkbox" checked="${this.state.enabledPacks.includes(pack.id)}" on-change="${()=>this.togglePresetPack(pack.id)}">
<span>${pack.label}</span>
</label>
`)}
</div>
</div>
<div class="preset-list">
${each(presetNames,name=>html`
<button class="preset-item ${name===currentPreset?'active':''}" on-click="${()=>this._setPreset(name)}">
${name}
</button>
`)}
</div>
</div>
</div>
`)}
<!-- Bottom toolbar -->
<div class="toolbar player-bar">
<div class="seek-row">
<span class="time time-now">0:00</span>
<input type="range" class="seek-slider" aria-label="Seek" min="0" max="100" step="1" value="0" on-input="handleSeekDrag" on-change="handleSeek">
<span class="time time-total">0:00</span>
</div>
<div class="toolbar-row">
<div class="toolbar-left">
<!-- Mode selector dropdown -->
<div class="mode-dropdown">
<button class="toolbar-btn" on-click="${()=>this.state.showModeMenu=!this.state.showModeMenu}" title="Visualizer mode">
<i class="mi mi-${mode==='butterchurn'?'sparkle':mode==='spectrogram'?'grid':mode==='waveform'?'wave':mode==='channels'?'note':'layers'}"></i>
</button>
${when(showModeMenu,()=>html`
<div class="mode-menu" on-click-outside-stop="closeModeMenu">
<button class="mode-item ${mode==='butterchurn'?'active':''}" on-click="${()=>this.setMode('butterchurn')}">
<i class="mi mi-sparkle"></i> Milkdrop
</button>
<button class="mode-item ${mode==='spectrogram'?'active':''}" on-click="${()=>this.setMode('spectrogram')}">
<i class="mi mi-grid"></i> Spectrogram
</button>
<button class="mode-item ${mode==='waveform'?'active':''}" on-click="${()=>this.setMode('waveform')}">
<i class="mi mi-wave"></i> Waveform
</button>
<button class="mode-item ${mode==='both'?'active':''}" on-click="${()=>this.setMode('both')}">
<i class="mi mi-layers"></i> Both
</button>
<button class="mode-item ${mode==='channels'?'active':''}" on-click="${()=>this.setMode('channels')}">
<i class="mi mi-note"></i> Module channels
</button>
</div>
`)}
</div>
<!-- Butterchurn preset controls (only show in butterchurn mode) -->
${when(mode==='butterchurn',()=>html`
<button class="toolbar-btn" on-click="togglePresetMenu" title="Change preset">
<i class="mi mi-palette"></i>
</button>
<button class="toolbar-btn dice-btn" on-click="${()=>this._randomPreset()}" title="Random preset">
<i class="mi mi-dice"></i>
</button>
<span class="preset-name" title="${currentPreset}">${currentPreset||'No preset'}</span>
`)}
</div>
<div class="toolbar-center">
<button class="ctrl-btn" on-click="handlePrevious" title="Previous">
<i class="mi mi-prev"></i>
</button>
<button class="ctrl-btn play-btn" on-click="handlePlayPause" title="${isPlaying?'Pause':'Play'}">
<i class="mi ${isPlaying?'mi-pause':'mi-play'}"></i>
</button>
<button class="ctrl-btn" on-click="handleNext" title="Next">
<i class="mi mi-next"></i>
</button>
</div>
<div class="toolbar-right">
<div class="song-info">
<span class="song-title">${this.getDisplayTitle(currentSong)}</span>
</div>
<button class="toolbar-btn fullscreen-btn" on-click="toggleFullscreen" title="${isFullscreen?'Exit fullscreen':'Fullscreen'}">
<i class="mi mi-fullscreen"></i>
</button>
</div>
</div>
</div>
</div>
`;}
static styles=`
        :host {
            display: block;
            height: 100%;
            width: 100%;
            background: #000;
        }

        .visualizer-container {
            position: relative;
            width: 100%;
            height: 100%;
            display: flex;
            flex-direction: column;
            background: #000;
        }

        .visualizer-canvas {
            flex: 1;
            width: 100%;
            min-height: 0;  /* Allow flex shrinking */
            display: block;
            position: relative;
            z-index: 1;
        }

        .visualizer-canvas.hidden {
            /* Use visibility instead of display:none to preserve WebGL context.
               display:none causes WebGL context loss in most browsers. */
            visibility: hidden;
            position: absolute;
            top: 0;
            left: 0;
            z-index: 0;
            flex: none;
        }

        .channels {
            position: absolute;
            inset: 0 0 var(--toolbar-h, 70px);
            z-index: 2;
        }

        .canvas-2d {
            background: #000;
        }

        .loading-overlay,
        .error-overlay {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            background: rgba(0, 0, 0, 0.9);
            color: #fff;
            z-index: 10;
        }

        .loading-spinner {
            width: 50px;
            height: 50px;
            border: 3px solid rgba(255, 255, 255, 0.3);
            border-top-color: #fff;
            border-radius: 50%;
            animation: spin 1s linear infinite;
        }

        @keyframes spin {
            to { transform: rotate(360deg); }
        }

        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(4px); }
            to { opacity: 1; transform: translateY(0); }
        }

        .error-icon {
            font-size: 4rem;
            margin-bottom: 1rem;
        }

        .error-overlay h2 {
            margin: 0 0 0.5rem;
        }

        .error-overlay p {
            margin: 0.25rem 0;
            color: #aaa;
        }

        .error-hint {
            font-size: 0.875rem;
        }

        /* Preset overlay */
        .preset-overlay {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 60px;
            background: rgba(0, 0, 0, 0.8);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 20;
        }

        .preset-menu {
            background: var(--surface-50);
            border-radius: 8px;
            width: 90%;
            max-width: 500px;
            max-height: 80%;
            display: flex;
            flex-direction: column;
            overflow: hidden;
        }

        .preset-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 1rem;
            border-bottom: 1px solid #333;
        }

        .preset-header h3 {
            margin: 0;
            color: #fff;
        }

        .close-btn {
            background: none;
            border: none;
            color: #888;
            font-size: 1.5rem;
            cursor: pointer;
            padding: 0;
            line-height: 1;
        }

        .close-btn:hover {
            color: #fff;
        }

        .preset-options {
            border-bottom: 1px solid #333;
            padding: 0.75rem 1rem;
        }

        .preset-option-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
        }

        .preset-option {
            display: flex;
            align-items: center;
            gap: 0.5rem;
            color: #ccc;
            cursor: pointer;
            font-size: 0.875rem;
        }

        .preset-option:hover {
            color: #fff;
        }

        .preset-option input[type="checkbox"],
        .pack-option input[type="checkbox"] {
            width: 16px;
            height: 16px;
            accent-color: var(--primary-500);
        }

        .preset-packs {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            margin-top: 0.75rem;
            flex-wrap: wrap;
        }

        .pack-label {
            color: #888;
            font-size: 0.8rem;
        }

        .pack-option {
            display: flex;
            align-items: center;
            gap: 0.35rem;
            color: #ccc;
            cursor: pointer;
            font-size: 0.8rem;
        }

        .pack-option:hover {
            color: #fff;
        }

        .preset-count {
            color: #666;
            font-size: 0.75rem;
        }

        .preset-list {
            flex: 1;
            overflow-y: auto;
            padding: 0.5rem;
        }

        .preset-item {
            display: block;
            width: 100%;
            text-align: left;
            background: none;
            border: none;
            color: #ccc;
            padding: 0.75rem 1rem;
            cursor: pointer;
            border-radius: 4px;
            font-size: 0.875rem;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .preset-item:hover {
            background: var(--surface-200);
        }

        .preset-item.active {
            background: var(--primary-900);
            color: var(--primary-200);
        }

        /* Mode Dropdown */
        .mode-dropdown {
            position: relative;
        }

        .mode-menu {
            position: absolute;
            bottom: 100%;
            left: 0;
            margin-bottom: 8px;
            background: var(--surface-50);
            border: 1px solid #333;
            border-radius: 8px;
            padding: 4px;
            min-width: 140px;
            z-index: 100;
            animation: fadeIn 0.15s ease-out;
        }

        .mode-item {
            display: flex;
            align-items: center;
            gap: 8px;
            width: 100%;
            padding: 8px 12px;
            background: none;
            border: none;
            color: #ccc;
            font-size: 0.875rem;
            cursor: pointer;
            border-radius: 4px;
            text-align: left;
        }

        .mode-item:hover {
            background: var(--surface-200);
            color: #fff;
        }

        .mode-item.active {
            background: var(--primary-900);
            color: var(--primary-200);
        }

        .mode-item span {
            font-size: 1rem;
        }

        /* Toolbar */
        .toolbar {
            background: #000;
            border-top: 1px solid #333;
            padding: 0.375rem 1rem 0.625rem;
        }

        .seek-row {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            height: 24px;
        }

        .seek-row .time {
            min-width: 2.75em;
            font-size: 0.75rem;
            font-variant-numeric: tabular-nums;
            color: var(--text-secondary);
        }

        .seek-row .time-total {
            text-align: right;
        }

        .seek-slider {
            flex: 1;
            min-width: 0;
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
            background: var(--text-primary);
        }

        .seek-slider:disabled {
            opacity: 0.4;
            cursor: default;
        }

        .toolbar-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 1rem;
            min-height: 48px;
        }

        .toolbar-left,
        .toolbar-center,
        .toolbar-right {
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }

        .toolbar-left {
            flex: 1;
            min-width: 0;
        }

        .toolbar-right {
            flex: 1;
            justify-content: flex-end;
            min-width: 0;
        }

        .toolbar-btn {
            background: none;
            border: none;
            color: var(--text-secondary);
            width: 40px;
            height: 40px;
            border-radius: 50%;
            cursor: pointer;
            font-size: 1.0625rem;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
        }

        .toolbar-btn:hover {
            background: var(--surface-200);
            color: var(--text-primary);
        }

        .ctrl-btn {
            background: none;
            border: none;
            color: var(--text-secondary);
            cursor: pointer;
            width: 40px;
            height: 40px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 1.0625rem;
        }

        .ctrl-btn:hover {
            background: var(--surface-200);
            color: var(--text-primary);
        }

        .ctrl-btn.play-btn {
            width: 44px;
            height: 44px;
            background: var(--pa1);
            color: var(--shell-bg);
        }

        .ctrl-btn.play-btn:hover {
            filter: brightness(1.1);
        }

        .preset-name {
            color: var(--text-secondary);
            font-size: 0.75rem;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            max-width: 150px;
        }

        .song-info {
            display: flex;
            flex-direction: column;
            align-items: flex-end;
            min-width: 0;
        }

        .song-title {
            color: var(--text-primary);
            font-size: 0.875rem;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            max-width: min(280px, 26vw);
        }

        /* Mobile adjustments - single row layout */
        @media (max-width: 600px) {
            .toolbar {
                padding: 0.25rem 0.75rem 0.5rem;
            }

            /* Two buttons, the transport, two buttons: the same on both sides, so play is in the
               middle. In modes without presets it is one and one. */
            .toolbar-row {
                display: grid;
                grid-template-columns: 1fr 1fr auto 1fr 1fr;
                justify-items: center;
                gap: 0;
            }

            .toolbar-left,
            .toolbar-right {
                display: contents;
            }

            .toolbar-row > *,
            .toolbar-left > *,
            .toolbar-right > * {
                grid-row: 1;
            }

            .mode-dropdown { grid-column: 1; }
            .toolbar-left > .toolbar-btn { grid-column: 2; }
            .toolbar-center { grid-column: 3; }
            .toolbar-left > .dice-btn { grid-column: 4; }
            .fullscreen-btn { grid-column: 5; }

            .toolbar-btn,
            .ctrl-btn {
                width: 40px;
                height: 40px;
            }

            .ctrl-btn.play-btn {
                width: 44px;
                height: 44px;
            }

            .preset-name {
                display: none;
            }

            .song-info {
                display: none;
            }
        }

        /* Fullscreen styles */
        .visualizer-container:fullscreen {
            background: #000;
        }

        .visualizer-container:fullscreen .toolbar {
            position: absolute;
            bottom: 0;
            left: 0;
            right: 0;
            opacity: 0;
            transition: opacity 0.3s;
        }

        .visualizer-container:fullscreen:hover .toolbar {
            opacity: 1;
        }
    `}
export default defineComponent('visualizer-page',VisualizerPage);