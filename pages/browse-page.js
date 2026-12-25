import {defineComponent,html,when,each,memoEach,untracked,Component} from 'vdx/framework.js';import {getRouter} from 'vdx/router.js';import {createWindowing} from 'vdx/windowing.js';import {browse,playlists,songs as songsApi} from '../offline/offline-api.js';import {quoteFilterValue as q} from '../api/music-api.js';import {player} from '../stores/player-store.js';import {notify,appToast} from '../stores/notify.js';import {profile} from '#profile';import '../components/vfs-folder-manager.js';import offlineStore,{setDownloadProgress,computeOfflineFilterSets,formatBytes} from '../offline/offline-store.js';import {downloadSong,canCacheOffline,downloadFolder,downloadByFilter,deleteOfflineFolderDownload} from '../offline/offline-audio.js';import {showSongContextMenu} from '../components/song-context-menu.js';import '../components/scroll-to-top.js';import 'vdxui/data/virtual-list.js';import 'vdxui/button/button.js';import 'vdxui/overlay/dialog.js';import 'vdxui/misc/spinner.js';const PAGE=200;export class BrowsePage extends Component{static props={params:{},query:{}}
static stores={offline:offlineStore}
constructor(props){super(props);this._win=createWindowing(this,{itemHeight:52,buffer:40,overscan:30,scrollContainer:'window',measureElement:()=>this.refs.itemsContainer,count:()=>this.state.totalCount||this.state.items.length,onRange:()=>this._loadVisible()});this.state={viewMode:'hierarchy',level:'category',currentCategory:null,currentGenre:null,currentArtist:null,currentAlbum:null,items:untracked([]),isLoading:false,loadFailed:false,totalCount:0,breadcrumbs:[],currentPath:'/',filterText:'',filteredByServer:false,filterLoading:false,sortBy:'name',selectionMode:false,selectedSongs:[],showPlaylistPicker:false,userPlaylists:[],addingToPlaylist:false,addingAllToPlaylist:false,isDownloadingSelection:false,isDownloadingAll:false,isDeletingFolder:false,confirmDialog:{show:false,title:'',message:'',action:null,confirmLabel:'Confirm'},pendingDeleteFolder:null,busyAction:null};}
async mounted(){if (this._initialized) return;this._initialized=true;this._reconcileRoute();}
unmounted(){this._load=null;clearTimeout(this._filterTimer);this._win.destroy();}
propsChanged(prop){if (prop==='params'||prop==='query'){this._reconcileRoute();}}
_computeTargetFromProps(){const params=this.props.params||{};const query=this.props.query||{};if (params.encodedPath){return{mode:'filepath',path:'/'+params.encodedPath};}
if (params.path){return{mode:'filepath',path:'/'+params.path};}
if (query.view==='files'){return{mode:'filepath',path:'/'};}
if (query.view==='genres'){return{mode:'genres'};}
if (query.view==='artists'){return{mode:'artists'};}
return{mode:'hierarchy',category:query.category||null,genre:query.genre||null,artist:query.artist||null,album:query.album||null};}
_serializeTarget(t){if (t.mode==='filepath') return'filepath|'+t.path;if (t.mode==='genres') return'genres';if (t.mode==='artists') return'artists';return'hierarchy|'+[t.category,t.genre,t.artist,t.album].join('|');}
_deriveHierarchyLevel(t){if (t.album) return'songs';if (t.artist) return'album';if (t.genre) return'artist';if (t.category) return'genre';return'category';}
_reconcileRoute(){const target=this._computeTargetFromProps();if (this._serializeTarget(target)===this._appliedRoute) return;this._applyTarget(target,history.state?.browse);}
_applyTarget(target,kept){this._appliedRoute=this._serializeTarget(target);if (target.mode==='filepath'){this.state.viewMode='filepath';this.state.currentPath=target.path;}else{this.state.viewMode=target.mode;this.state.currentCategory=target.category??null;this.state.currentGenre=target.genre??null;this.state.currentArtist=target.artist??null;this.state.currentAlbum=target.album??null;this.state.level=target.mode==='genres'?'genre':target.mode==='artists'?'artists':this._deriveHierarchyLevel(target);}
this.state.filterText=kept?.filter||'';if (kept?.sort) this.state.sortBy=kept.sort;this.state.filteredByServer=false;this.state.filterLoading=false;clearTimeout(this._filterTimer);this.state.items=[];this.state.totalCount=0;this._win.refresh();this.loadList();}
_keepView(){const{filterText:filter,sortBy:sort}=this.state;history.replaceState({...history.state,browse:{filter,sort}},'');}
_apiValue(val,allName){if (val===allName) return null;return val;}
_apiFilters(overrides={}){const cat='category'in overrides?overrides.category:this.state.currentCategory;const gen='genre'in overrides?overrides.genre:this.state.currentGenre;const art='artist'in overrides?overrides.artist:this.state.currentArtist;const alb='album'in overrides?overrides.album:this.state.currentAlbum;return{category:cat,genre:gen==='[All Genres]'?null:gen,artist:art==='[All Artists]'?null:art,album:alb==='[All Albums]'?null:alb};}
_filtersOf(item){const{level}=this.state;if (level==='artists') return this._apiFilters({artist:item.display_name||item.name});return this._apiFilters({[level]:item.name});}
async loadList(){const{viewMode,level,sortBy,currentPath,currentCategory:category,currentAlbum}=this.state;const view=viewMode==='hierarchy'?level:viewMode;const sort=sortBy==='count'?'song_count':'name';const genre=this._apiValue(this.state.currentGenre,'[All Genres]');const artist=this._apiValue(this.state.currentArtist,'[All Artists]');const whole={category:()=>browse.categories({sort}),genre:()=>browse.genres({category,sort}),genres:()=>browse.genres({sort})}[view];const paged={artists:(page)=>browse.artists({...page,sort}),artist:(page)=>browse.artists({...page,category,genre,sort}),album:(page)=>browse.albums({...page,artist,category,genre,sort}),songs:(page)=>browse.albumSongs(currentAlbum,{...page,artist,category,genre}),filepath:(page)=>browse.path(currentPath,{...page,sort})}[view];const text=this.state.filterText.trim();const filter=paged&&text&&!this.isOfflineMode()?text:undefined;const load=this._load={filter,long:false,special:0,asked:new Set([0]),running:0};load.fetch=(page,size=PAGE)=>paged?paged({cursor:page?String(page*size):null,limit:size,filter}):whole();this.state.isLoading=true;this.state.loadFailed=false;try{const result=await load.fetch(0);if (this._load!==load) return;const total=result.totalCount??result.items.length;load.long=total>result.items.length;load.special=load.long?result.items.length-PAGE:0;const items=load.long?new Array(total).fill(null):result.items;if (load.long) result.items.forEach((item,i)=>{items[i]=item;});this.state.items=items;this.state.totalCount=total;this.state.filteredByServer=!!filter;this._updateBreadcrumbs();this._win.refresh();requestAnimationFrame(()=>this._loadVisible());}catch (e){if (this._load!==load) return;console.error('Failed to load the list:',e);this.state.loadFailed=true;this.state.items=[];this.state.totalCount=0;}finally{if (this._load===load){this.state.isLoading=false;this._refilter();}}}
_loadVisible(){const load=this._load;if (!load?.long||!this._isMounted) return;const last=Math.min(this._win.visibleEnd,this.state.items.length)-1;for (let row=this._win.visibleStart;row<=last&&load.running<2;row++){const page=Math.max(0,Math.floor((row-load.special)/PAGE));if (!load.asked.has(page)) this._loadPage(load,page);}}
async _loadPage(load,page){load.asked.add(page);load.running++;let ok=false;try{const result=await load.fetch(page);if (this._load!==load) return;const items=this.state.items.slice();result.items.forEach((item,i)=>{const row=page*PAGE+load.special+i;if (row<items.length) items[row]=item;});this.state.items=items;ok=true;}catch (e){console.error('Failed to load part of the list:',e);load.asked.delete(page);}finally{load.running--;}
if (ok) this._loadVisible();}
async _fetchWholeList(){const load=this._load;const all=[];for (let page=0;;page++){const result=await load.fetch(page,1000);all.push(...result.items);if (!result.hasMore) return all;}}
_updateBreadcrumbs(){const{viewMode}=this.state;if (viewMode==='filepath') return this._updateFilePathBreadcrumbs();if (viewMode!=='hierarchy'){this.state.breadcrumbs=[viewMode==='genres'?{label:'All Genres',level:'genre'}:{label:'Artists',level:'artists'}];return;}
const crumbs=[{label:'Categories',level:'category'}];const{level,currentCategory,currentGenre,currentArtist,currentAlbum}=this.state;if (level!=='category'&&currentCategory){crumbs.push({label:currentCategory,level:'genre'});}
if (['artist','album','songs'].includes(level)&&currentGenre){crumbs.push({label:currentGenre,level:'artist'});}
if (['album','songs'].includes(level)&&currentArtist){crumbs.push({label:currentArtist,level:'album'});}
if (level==='songs'&&currentAlbum){crumbs.push({label:currentAlbum,level:'songs'});}
this.state.breadcrumbs=crumbs;}
_updateFilePathBreadcrumbs(){const parts=this.state.currentPath.split('/').filter(p=>p);const crumbs=[{label:'Root',path:'/'}];let path='';for (const part of parts){path+='/'+part;crumbs.push({label:part,path});}
this.state.breadcrumbs=crumbs;}
handleItemClick(item){if (this.state.viewMode==='filepath'){this._handleFilePathClick(item);return;}
const{level}=this.state;const target={mode:'hierarchy',category:this.state.currentCategory,genre:this.state.currentGenre,artist:this.state.currentArtist,album:this.state.currentAlbum};switch (level){case'category':target.category=item.name;break;case'genre':target.genre=item.name;break;case'artist':target.artist=item.name;break;case'artists':target.category=null;target.genre=null;target.artist=item.display_name||item.name;target.album=null;break;case'album':target.album=item.name;break;case'songs':player.addToQueue(item,true);return;}
this._applyTarget(target);this._updateHierarchyUrl();}
_handleFilePathClick(item){if (item.type==='directory'){const newPath=this.state.currentPath.replace(/\/$/,'')+'/'+item.name;this._navigateToFilePath(newPath);}else{if (item.uuid){player.addToQueue(item,true);}else{console.warn('VFS file item missing uuid:',item);}}}
_navigateToFilePath(newPath){const router=getRouter();const encodedPath=encodeURIComponent(newPath.replace(/^\//,''));if (encodedPath){router.navigate(`/browse/path/${encodedPath}/`);}else{this._updateViewUrl('files');}}
_updateHierarchyUrl(){const{currentCategory,currentGenre,currentArtist,currentAlbum}=this.state;const router=getRouter();router.navigate('/browse/',{category:currentCategory||null,genre:currentGenre||null,artist:currentArtist||null,album:currentAlbum||null});}
_updateViewUrl(view){const router=getRouter();router.navigate('/browse/',{view});}
handleBreadcrumbClick(crumb){const{viewMode}=this.state;if (viewMode==='filepath'){this._navigateToFilePath(crumb.path);return;}
if (viewMode==='genres'){this._applyTarget({mode:'genres'});this._updateViewUrl('genres');return;}
if (viewMode==='artists'){this._applyTarget({mode:'artists'});this._updateViewUrl('artists');return;}
const targetLevel=crumb.level;const target={mode:'hierarchy',category:this.state.currentCategory,genre:this.state.currentGenre,artist:this.state.currentArtist,album:this.state.currentAlbum};if (targetLevel==='category'){target.category=target.genre=target.artist=target.album=null;}else if (targetLevel==='genre'){target.genre=target.artist=target.album=null;}else if (targetLevel==='artist'){target.artist=target.album=null;}else if (targetLevel==='album'){target.album=null;}
this._applyTarget(target);this._updateHierarchyUrl();}
handleViewModeChange(mode){if (mode==='hierarchy'){this._applyTarget({mode:'hierarchy',category:null,genre:null,artist:null,album:null});this._updateHierarchyUrl();}else if (mode==='genres'){this._applyTarget({mode:'genres'});this._updateViewUrl('genres');}else if (mode==='artists'){this._applyTarget({mode:'artists'});this._updateViewUrl('artists');}else{this._applyTarget({mode:'filepath',path:'/'});this._updateViewUrl('files');}}
async _queueAction(name,action){if (this.state.busyAction) return;this.state.busyAction=name;try{await action();}catch (e){console.error(`Queue action failed (${name}):`,e);}finally{this.state.busyAction=null;}}
_addCurrentToQueue(options){const{viewMode,currentPath}=this.state;return viewMode==='filepath'?player.addByPath(currentPath,options):player.addByFilter(this._apiFilters(),options);}
handlePlayAll(){return this._queueAction('play',()=>this._addCurrentToQueue({replace:true}));}
handleShuffleAll(){return this._queueAction('shuffle',async ()=>{const{shuffle,repeatMode}=player.state;await player.setShuffle(true);const added=await this._addCurrentToQueue({replace:true});if (added||shuffle||!player.state.shuffle) return;if (repeatMode==='none') await player.setShuffle(false);else await player.setRepeatMode(repeatMode);});}
handleAddAllToQueue(){return this._queueAction('add',()=>this._addCurrentToQueue());}
async handleStartRadio(){const{viewMode,currentPath}=this.state;let filter=null;if (viewMode==='filepath'){filter=`p:mt:${q(currentPath)}`;}else{const{category,genre,artist,album}=this._apiFilters();const parts=[];if (category) parts.push(`c:eq:${q(category)}`);if (genre) parts.push(`g:eq:${q(genre)}`);if (artist) parts.push(`a:eq:${q(artist)}`);if (album) parts.push(`l:eq:${q(album)}`);if (parts.length>0) filter=parts.join(' AND ');}
player.startRadio(null,filter);}
async handleAddAllToPlaylist(){this.state.addingAllToPlaylist=true;await this._showPlaylistPicker();}
handleAddToQueue(item,e){e.stopPropagation();player.addToQueue(item);}
_rowKey(item){return`row:${item?.path??item?.name}`;}
handleAddFolderToQueue(item,e){e.stopPropagation();return this._queueAction(this._rowKey(item),async ()=>{const{viewMode,currentPath}=this.state;if (viewMode==='filepath'){const path=currentPath==='/'?'/'+item.name:currentPath+'/'+item.name;await player.addByPath(path);}else{await player.addByFilter(this._filtersOf(item));}});}
handleFilterChange(e){this._setFilter(e.target.value);}
handleClearFilter(){this._setFilter('');}
_setFilter(text){this.state.filterText=text;this._keepView();this._refilter();}
_refilter(){const text=this.state.filterText;clearTimeout(this._filterTimer);this.state.filterLoading=false;const load=this._load;if (!load||(!load.long&&!load.filter)) return;if ((text.trim()||undefined)===load.filter) return;this.state.filterLoading=true;this._filterTimer=setTimeout(()=>this.loadList(),250);}
toggleSort(){this.state.sortBy=this.state.sortBy==='name'?'count':'name';this._keepView();this.state.items=[];this.state.totalCount=0;this.loadList();}
getFilteredItems(){const filter=this.state.filteredByServer?'':this.state.filterText.toLowerCase().trim();let items=this.state.items.filter(item=>item!=null);if (this.isOfflineMode()){items=this.filterForOffline(items,this.state.level);}
if (!filter) return items;return items.filter(item=>{let name='';if (this.state.viewMode==='filepath'){name=item.name||'';}else{name=item.name||item.title||'';}
return name.toLowerCase().includes(filter);});}
renderItemIcon(item){const isPath=this.state.viewMode==='filepath';const level=this.state.level;const icon=item.uuid?'note':isPath?'folder':({category:'grid',genre:'tag',artist:'user',artists:'user',album:'disc',songs:'note'})[level]||'folder';return html`<span class="tile hued item-icon"><i class="mi mi-${icon}"></i></span>`;}
getItemSubtitle(item){if (!item) return'';if (this.state.viewMode==='filepath'){if (item.type==='directory'&&item.song_count!==undefined){return`${item.song_count} song${item.song_count!==1?'s':''}`;}
return item.type==='directory'?'Folder':'';}
if (item.song_count!==undefined){return`${item.song_count} song${item.song_count!==1?'s':''}`;}
if (this.state.level==='songs'){return item.artist||'';}
return'';}
getDisplayTitle(item){if (!item) return'Unknown';if (item.title) return item.title;if (item.name) return item.name;const path=item.virtual_file||item.file||'';const filename=path.split('/').pop()||'';return filename.replace(/\.[^.]+$/,'')||'Unknown';}
handleItemContextMenu(item,e){e.preventDefault();e.stopPropagation();if (item.uuid){showSongContextMenu(item,e.clientX,e.clientY);return;}
if (item.type==='directory'||item.name) this._showFolderMenu(item,e.clientX,e.clientY);}
_showFolderMenu(item,x,y){const{viewMode,currentPath}=this.state;showSongContextMenu(item,x,y,viewMode==='filepath'?{isFolder:true,path:currentPath.replace(/\/$/,'')+'/'+item.name}:{isFolder:true,filters:this._filtersOf(item)});}
handleTouchStart(item,e){if (!item.uuid&&!item.name) return;if (this._longPressTimer){clearTimeout(this._longPressTimer);}
const touch=e.touches[0];this._touchStartX=touch.clientX;this._touchStartY=touch.clientY;this._longPressTimer=setTimeout(()=>{if (item.uuid){showSongContextMenu(item,this._touchStartX,this._touchStartY);}else{this._showFolderMenu(item,this._touchStartX,this._touchStartY);}
this._longPressTriggered=true;},500);}
handleTouchMove(e){if (!this._longPressTimer) return;const touch=e.touches[0];const dx=Math.abs(touch.clientX-this._touchStartX);const dy=Math.abs(touch.clientY-this._touchStartY);if (dx>10||dy>10){clearTimeout(this._longPressTimer);this._longPressTimer=null;}}
handleTouchEnd(e){if (this._longPressTimer){clearTimeout(this._longPressTimer);this._longPressTimer=null;}
if (this._longPressTriggered){e.preventDefault();this._longPressTriggered=false;}}
toggleSelectionMode(){this.state.selectionMode=!this.state.selectionMode;if (!this.state.selectionMode){this.state.selectedSongs=[];}}
isSelected(item){if (!item) return false;return this.state.selectedSongs.some(s=>s.uuid===item.uuid);}
toggleSelection(item,e){e.stopPropagation();if (this.isSelected(item)){this.state.selectedSongs=this.state.selectedSongs.filter(s=>s.uuid!==item.uuid);}else{this.state.selectedSongs=[...this.state.selectedSongs,item];}}
async selectAll(){const{selectedSongs}=this.state;if (this.state.filterLoading){clearTimeout(this._filterTimer);await this.loadList();if (this.state.isLoading||this.state.loadFailed||this.state.selectedSongs!==selectedSongs) return;}
if (!this._load?.long){this.state.selectedSongs=this.getFilteredItems().filter(item=>item&&item.uuid);return;}
const load=this._load;const movedOn=()=>this._load!==load||this.state.selectedSongs!==selectedSongs;try{const songs=await this._fetchWholeList();if (movedOn()) return;this.state.selectedSongs=songs.filter(item=>item?.uuid);}catch (e){if (movedOn()) return;console.error('selectAll: failed to fetch the full song list:',e);notify('Could not load every song, so nothing was selected','error');}}
clearSelection(){this.state.selectedSongs=[];}
async handleAddSelectedToQueue(){const songs=this.state.selectedSongs;if (songs.length===0) return;await player.addToQueue(songs,false);this.clearSelection();}
async openPlaylistPicker(){this.state.addingAllToPlaylist=false;await this._showPlaylistPicker();}
async _showPlaylistPicker(){if (this.state.userPlaylists.length===0){try{const result=await playlists.list();this.state.userPlaylists=result.items||[];}catch (e){console.error('Failed to load playlists:',e);}}
this.state.showPlaylistPicker=true;}
closePlaylistPicker(){this.state.showPlaylistPicker=false;this.state.addingAllToPlaylist=false;}
async addSelectedToPlaylist(playlistId){const wasAddingAll=this.state.addingAllToPlaylist;this.state.addingToPlaylist=true;try{let songs;if (wasAddingAll){songs=await this._getAllSongsFromView();}else{if (this.state.selectedSongs.length===0) return;songs=this.state.selectedSongs;}
if (songs.length===0){const toast=appToast();if (toast) toast.show({severity:'info',summary:'Info',detail:'No songs to add'});return;}
const uuids=songs.map(s=>s.uuid).filter(u=>u);await playlists.addSongsBatch(playlistId,uuids,songs);this.state.showPlaylistPicker=false;this.state.selectionMode=false;this.state.selectedSongs=[];}catch (e){console.error('Failed to add songs to playlist:',e);const toast=appToast();if (toast) toast.show({severity:'error',summary:'Error',detail:'Failed to add songs to playlist'});}finally{this.state.addingToPlaylist=false;this.state.addingAllToPlaylist=false;}}
async _getAllSongsFromView(){const{viewMode,currentPath}=this.state;const allSongs=[];let cursor=null;if (viewMode==='filepath'){do{const result=await songsApi.byPath(currentPath,{cursor,limit:500});if (result?.error) throw new Error(result.error);const songs=result.items||result.songs||[];allSongs.push(...songs);cursor=result.nextCursor||null;}while (cursor);}else{const filters=this._apiFilters();do{const result=await songsApi.byFilter({...filters,cursor,limit:500});if (result?.error) throw new Error(result.error);const songs=result.items||result.songs||[];allSongs.push(...songs);cursor=result.nextCursor||null;}while (cursor);}
return allSongs.filter(s=>s&&s.uuid);}
isOfflineMode(){const{isOnline,workOfflineMode}=this.stores.offline;return!isOnline||workOfflineMode;}
filterForOffline(items,level){if (!this.isOfflineMode()) return items;const{offlineSongUuids,offlineArtists,offlineAlbums,offlineGenres,offlineCategories,offlinePaths,hasUnknownArtist,hasUnknownAlbum,hasUnknownGenre}=this.stores.offline;const ALL_ITEMS=new Set(['[All Genres]','[All Artists]','[All Albums]']);const UNKNOWN_ITEMS={'[Unknown Artist]':hasUnknownArtist,'[Unknown Genre]':hasUnknownGenre,'[Unknown Album]':hasUnknownAlbum};return items.filter(item=>{if (!item) return false;if (item.uuid){return offlineSongUuids.has(item.uuid);}
const name=item.name||'';if (ALL_ITEMS.has(name)){return offlineSongUuids.size>0;}
if (UNKNOWN_ITEMS[name]!==undefined){return UNKNOWN_ITEMS[name];}
if (this.state.viewMode==='filepath'){const path=item.path||(this.state.currentPath==='/'?'/'+name:this.state.currentPath+'/'+name);return offlinePaths.has(path);}
switch (level){case'category':return offlineCategories.has(name);case'genre':return offlineGenres.has(name);case'artist':case'artists':return offlineArtists.has(name);case'album':return offlineAlbums.has(name);default:return true;}});}
async downloadSelected(){const songs=this.state.selectedSongs.filter(item=>item&&item.uuid);const notOffline=songs.filter(s=>!this.stores.offline.offlineSongUuids.has(s.uuid));if (notOffline.length===0){const toast=appToast();if (toast) toast.show({severity:'info',summary:'Info',detail:'All selected songs are already downloaded'});return;}
const needsMetadata=notOffline.filter(s=>(!s.type||s.type==='file')&&s.uuid);let metadataMap=new Map();if (needsMetadata.length>0){try{const uuids=needsMetadata.map(s=>s.uuid);const fullSongs=await songsApi.getBulk(uuids);metadataMap=new Map(fullSongs.map(s=>[s.uuid,s]));}catch (e){console.error('[Browse] Failed to fetch song metadata:',e);}}
const downloadable=notOffline.map(item=>(item.type&&item.type!=='file')?item:(metadataMap.get(item.uuid)||item)).filter(s=>canCacheOffline(s.type));if (downloadable.length===0){const toast=appToast();if (toast) toast.show({severity:'info',summary:'Info',detail:'No downloadable songs selected (transcode-only formats)'});return;}
const downloadSource=this.state.currentPath?{type:'browse',path:this.state.currentPath}:null;this.state.isDownloadingSelection=true;for (let i=0;i<downloadable.length;i++){const song=downloadable[i];setDownloadProgress({playlistId:'selection',playlistName:'Selected Songs',current:i,total:downloadable.length,currentSongName:song.title});await downloadSong(song,null,null,downloadSource);}
setDownloadProgress(null);await computeOfflineFilterSets();this.state.isDownloadingSelection=false;this.state.selectionMode=false;this.state.selectedSongs=[];}
async handleDownloadAll(){this.state.isDownloadingAll=true;if (this.state.viewMode==='filepath'){const folderName=this.state.currentPath==='/'?'All Music':this.state.currentPath.split('/').filter(p=>p).pop()||this.state.currentPath;await downloadFolder(this.state.currentPath,folderName);await computeOfflineFilterSets();this.state.isDownloadingAll=false;return;}
const{currentCategory,currentGenre,currentArtist,currentAlbum}=this.state;const filters=this._apiFilters();const displayName=currentAlbum||currentArtist||currentGenre||currentCategory||'All Songs';await downloadByFilter(filters,displayName);await computeOfflineFilterSets();this.state.isDownloadingAll=false;}
handleCancelDownload(){if (this.state.viewMode==='filepath'){import('../offline/offline-audio.js').then(mod=>mod.cancelFolderDownload?.());}else{import('../offline/offline-audio.js').then(mod=>mod.cancelFilterDownload?.());}}
async handleRefreshCurrentFolder(){const folder=this.getCurrentDownloadedFolder();if (!folder) return;this.state.isDownloadingAll=true;if (folder.type==='path'){await downloadFolder(folder.path,folder.name);}else if (folder.type==='filter'){await downloadByFilter(folder.filters,folder.name);}
await computeOfflineFilterSets();this.state.isDownloadingAll=false;}
getCurrentDownloadedFolder(){const folders=this.stores.offline.offlineFolders;if (!folders||folders.length===0) return null;if (this.state.viewMode==='filepath'){const folderId='path:'+this.state.currentPath;return folders.find(f=>f.id===folderId)||null;}else{const filterId='filter:'+JSON.stringify(this._apiFilters());return folders.find(f=>f.id===filterId)||null;}}
handleDeleteCurrentFolder(){const folder=this.getCurrentDownloadedFolder();if (!folder) return;this.state.pendingDeleteFolder=folder;this.showConfirmDialog('Remove Offline Folder',`Remove "${folder.name}" from offline storage? This will free up ${formatBytes(folder.totalSize)}. Songs not in other playlists or folders will be deleted.`,'deleteFolder','Remove');}
async doDeleteFolder(){const folder=this.state.pendingDeleteFolder;if (!folder) return;this.state.isDeletingFolder=true;try{await deleteOfflineFolderDownload(folder.id);await computeOfflineFilterSets();}catch (e){console.error('Failed to delete offline folder:',e);}
this.state.isDeletingFolder=false;this.state.pendingDeleteFolder=null;}
showConfirmDialog(title,message,action,confirmLabel='Confirm'){this.state.confirmDialog={show:true,title,message,action,confirmLabel};}
handleConfirmDialogConfirm(){const{action}=this.state.confirmDialog;this.state.confirmDialog={show:false,title:'',message:'',action:null,confirmLabel:'Confirm'};if (action==='deleteFolder'){this.doDeleteFolder();}}
handleConfirmDialogCancel(){this.state.confirmDialog={show:false,title:'',message:'',action:null,confirmLabel:'Confirm'};this.state.pendingDeleteFolder=null;}
exitSelectionMode(){this.state.selectionMode=false;this.state.selectedSongs=[];}
template(){const{viewMode,items,isLoading,breadcrumbs,level,busyAction}=this.state;return html`
<div class="browse-page">
${when(this.stores.offline.workOfflineMode||!this.stores.offline.isOnline,()=>html`
<div class="offline-mode-banner">
<i class="mi mi-offline"></i> Offline Mode - Showing ${this.stores.offline.offlineSongUuids.size} downloaded songs
</div>
`)}
<!-- View Mode Tabs -->
<h1 class="page-title">Browse</h1>
<div class="view-tabs seg">
<button class="tab ${viewMode==='hierarchy'?'active':''}" on-click="${()=>this.handleViewModeChange('hierarchy')}">
Categories
</button>
<button class="tab ${viewMode==='genres'?'active':''}" on-click="${()=>this.handleViewModeChange('genres')}">
Genres
</button>
<button class="tab ${viewMode==='artists'?'active':''}" on-click="${()=>this.handleViewModeChange('artists')}">
Artists
</button>
<button class="tab ${viewMode==='filepath'?'active':''}" on-click="${()=>this.handleViewModeChange('filepath')}">
Files
</button>
${profile.vfs&&viewMode==='filepath'?html`
<button class="tab manage-btn" on-click="${()=>document.querySelector('vfs-folder-manager')?.openMappings()}">
<i class="mi mi-settings"></i>
</button>
`:''}
</div>
<!-- Breadcrumbs -->
<nav class="breadcrumbs" hidden="${breadcrumbs.length<2}">
${each(breadcrumbs,(crumb,index)=>html`
<span class="crumb-item">
${index>0?html`<i class="mi mi-chev-right crumb-sep"></i>`:''}
<button class="crumb-btn" on-click="${()=>this.handleBreadcrumbClick(crumb)}">
${crumb.label}
</button>
</span>
`)}
</nav>
<!-- Actions (available at all levels) -->
${when(items.length>0,html`
<div class="actions">
<cl-button severity="primary" title="Play All" on-click="handlePlayAll" loading="${busyAction==='play'}" disabled="${!!busyAction}">
<i class="mi mi-play"></i><span class="act-label">Play All</span>
</cl-button>
<cl-button severity="secondary" title="Shuffle" on-click="handleShuffleAll" loading="${busyAction==='shuffle'}" disabled="${!!busyAction}">
<i class="mi mi-shuffle"></i><span class="act-label">Shuffle</span>
</cl-button>
<cl-button severity="secondary" title="Add all to queue" on-click="handleAddAllToQueue" loading="${busyAction==='add'}" disabled="${!!busyAction}">
<i class="mi mi-plus"></i><span class="act-label">Add All</span>
</cl-button>
<cl-button severity="secondary" title="Start radio" on-click="handleStartRadio">
<i class="mi mi-radio"></i><span class="act-label">Radio</span>
</cl-button>
<cl-button severity="secondary" title="Add all to playlist" on-click="handleAddAllToPlaylist">
<i class="mi mi-list-plus"></i><span class="act-label">Playlist</span>
</cl-button>
${when(this.getCurrentDownloadedFolder(),()=>{const folder=this.getCurrentDownloadedFolder();return html`
<div class="status-line">
<span class="status-text"><i class="mi mi-check"></i> Offline · ${formatBytes(folder.totalSize)}</span>
<cl-button severity="secondary" on-click="handleRefreshCurrentFolder" disabled="${!this.stores.offline.isOnline}" title="Sync - download new songs"><i class="mi mi-refresh"></i> Sync</cl-button>
<cl-button severity="danger" on-click="handleDeleteCurrentFolder" disabled="${this.state.isDeletingFolder}" title="Remove offline"><i class="mi mi-trash"></i> Remove</cl-button>
</div>
`;},()=>html`
${when(this.stores.offline.downloadProgress,()=>{const progress=this.stores.offline.downloadProgress;const percent=progress.total>0?Math.round((progress.current/progress.total)*100):0;return html`
<div class="download-btn-progress status-line">
<div class="progress-bar-inline">
<div class="progress-fill" style="width: ${percent}%"></div>
</div>
<span class="progress-text">Downloading ${progress.current}/${progress.total}</span>
<button class="cancel-btn" on-click="handleCancelDownload" title="Cancel"><i class="mi mi-x"></i></button>
</div>
`;},()=>when(this.stores.offline.isOnline,()=>html`
<cl-button severity="secondary" title="Download for offline" on-click="handleDownloadAll" loading="${this.state.isDownloadingAll}">
<i class="mi mi-download"></i><span class="act-label">Download</span>
</cl-button>
`))}
`)}
</div>
`)}
<!-- Quick Filter -->
<div class="filter-bar">
<div class="filter-input-wrapper">
<input type="search" autocomplete="off" enterkeyhint="search" class="filter-input" placeholder="Filter this list" value="${this.state.filterText}" on-input="handleFilterChange">
${when(this.state.filterLoading,html`
<cl-spinner size="small" class="filter-spinner"></cl-spinner>
`,html`
${when(this.state.filterText,html`
<button class="filter-clear" on-click="handleClearFilter" title="Clear filter"><i class="mi mi-x"></i></button>
`)}
`)}
</div>
<button class="sort-toggle ${this.state.sortBy==='count'?'active':''}" on-click="toggleSort" title="${this.state.sortBy==='name'?'Sort by song count':'Sort alphabetically'}">
<i class="mi mi-sort"></i><span>${this.state.sortBy==='name'?'A-Z':'Count'}</span>
</button>
<button class="select-toggle ${this.state.selectionMode?'active':''}" on-click="toggleSelectionMode" title="${this.state.selectionMode?'Exit selection mode':'Select songs'}">
<i class="mi mi-select"></i>
</button>
</div>
<!-- Content Area - stable scroll container -->
<div class="browse-content">
${when(isLoading&&items.length===0,html`
<div class="loading-spinner">
<cl-spinner></cl-spinner>
<p>Loading...</p>
</div>
`,html`
${when(this.state.totalCount===0&&items.length===0,html`
<div class="empty">
${when(this.state.loadFailed,()=>html`
<p>Could not load this list.</p>
<cl-button severity="secondary" on-click="loadList">Try again</cl-button>
`,()=>html`<p>${this.state.filterText?`No matches for "${this.state.filterText}"`:'No items found'}</p>`)}
</div>
`,()=>{const filterText=this.state.filteredByServer?'':this.state.filterText;const isOfflineMode=this.isOfflineMode();const itemCount=this.state.totalCount||items.length;const useWindowed=!filterText&&!isOfflineMode&&itemCount>50;if (useWindowed){return html`
<div class="items-container" ref="itemsContainer" style="height: ${this._win.totalHeight}px; position: relative;">
<div class="items-list" style="transform: translateY(${this._win.offsetY}px);">
${memoEach(this.state.items.slice(this._win.visibleStart,this._win.visibleEnd),(item,idx)=>{if (!item){return html`
<div class="item loading-placeholder">
<span class="tile hued item-icon"><i class="mi mi-folder"></i></span>
<div class="item-info">
<div class="item-name">Loading...</div>
</div>
</div>
`;}
return html`
<div class="item ${this.state.selectionMode&&item.uuid?'selectable':''} ${this.isSelected(item)?'selected':''}" on-click="${()=>this.state.selectionMode&&item.uuid?this.toggleSelection(item,event):this.handleItemClick(item)}" on-contextmenu="${(e)=>this.handleItemContextMenu(item,e)}" on-touchstart-passive="${(e)=>this.handleTouchStart(item,e)}" on-touchmove-passive="handleTouchMove" on-touchend="handleTouchEnd">
${when(this.state.selectionMode&&item.uuid,()=>html`
<input type="checkbox" class="select-checkbox" checked="${this.isSelected(item)}" on-click="${(e)=>this.toggleSelection(item,e)}">
`)}
${this.renderItemIcon(item)}
<div class="item-info">
<div class="item-name">${item.uuid&&item.track_number?html`<span class="track-number">${String(item.track_number).padStart(2,'0')}</span>`:''}${this.getDisplayTitle(item)}</div>
<div class="item-subtitle">${this.getItemSubtitle(item)}</div>
</div>
${profile.vfs&&item&&item.type==='directory'?html`
<button class="item-action move-btn" on-click="${(e)=>{e.stopPropagation();document.querySelector('vfs-folder-manager')?.openMove(item,this.state.currentPath);}}" title="Move Folder">
<i class="mi mi-edit"></i>
</button>
`:''}
${when(item&&item.uuid,()=>html`
<button class="item-action" on-click="${(e)=>this.handleAddToQueue(item,e)}" title="Add to Queue">
<i class="mi mi-plus"></i>
</button>
`,()=>html`
<button class="item-action" on-click="${(e)=>this.handleAddFolderToQueue(item,e)}" title="Add All to Queue" disabled="${!!this.state.busyAction}">
<i class="mi ${this.state.busyAction===this._rowKey(item)?'mi-spin':'mi-plus'}"></i>
</button>
`)}
</div>
`;},(item,idx)=>{const sel=this.state.selectionMode?(this.isSelected(item)?'s':'u'):'n';const busy=this.state.busyAction===this._rowKey(item)?'-busy':'';return`${item?.uuid??item?.path??item?.name??`loading-${idx}`}-${sel}${busy}`;},{trustKey:true})}
</div>
</div>
`;}
const filteredItems=this.getFilteredItems();return html`
${when(filteredItems.length===0&&filterText,html`
<div class="empty">
<p>No matches for "${filterText}"</p>
</div>
`,html`
<div class="items-list">
${each(filteredItems,item=>html`
<div class="item ${this.state.selectionMode&&item.uuid?'selectable':''} ${this.isSelected(item)?'selected':''}" on-click="${()=>this.state.selectionMode&&item.uuid?this.toggleSelection(item,event):this.handleItemClick(item)}" on-contextmenu="${(e)=>this.handleItemContextMenu(item,e)}" on-touchstart-passive="${(e)=>this.handleTouchStart(item,e)}" on-touchmove-passive="handleTouchMove" on-touchend="handleTouchEnd">
${when(this.state.selectionMode&&item.uuid,()=>html`
<input type="checkbox" class="select-checkbox" checked="${this.isSelected(item)}" on-click="${(e)=>this.toggleSelection(item,e)}">
`)}
${this.renderItemIcon(item)}
<div class="item-info">
<div class="item-name">${item.uuid&&item.track_number?html`<span class="track-number">${String(item.track_number).padStart(2,'0')}</span>`:''}${this.getDisplayTitle(item)}</div>
<div class="item-subtitle">${this.getItemSubtitle(item)}</div>
</div>
${profile.vfs&&viewMode==='filepath'&&item.type==='directory'?html`
<button class="item-action move-btn" on-click="${(e)=>{e.stopPropagation();document.querySelector('vfs-folder-manager')?.openMove(item,this.state.currentPath);}}" title="Move Folder">
<i class="mi mi-edit"></i>
</button>
`:''}
${when(level==='songs'||item.uuid,()=>html`
<button class="item-action" on-click="${(e)=>this.handleAddToQueue(item,e)}" title="Add to Queue">
<i class="mi mi-plus"></i>
</button>
`,()=>html`
<button class="item-action" on-click="${(e)=>this.handleAddFolderToQueue(item,e)}" title="Add All to Queue" disabled="${!!this.state.busyAction}">
<i class="mi ${this.state.busyAction===this._rowKey(item)?'mi-spin':'mi-plus'}"></i>
</button>
`)}
</div>
`,item=>item.uuid||`${level}-${item.type}-${item.name}`)}
</div>
`)}
`})}
`)}
</div>
<!-- VFS Folder Manager (private feature; absent when profile.vfs is null) -->
${profile.vfs?html`
<vfs-folder-manager on-vfs-changed="${()=>this.loadList()}"></vfs-folder-manager>
`:''}
<!-- Selection Action Bar -->
${when(this.state.selectionMode&&this.state.selectedSongs.length>0,()=>html`
<div class="selection-bar">
<span class="selection-count">${this.state.selectedSongs.length} selected</span>
<div class="selection-actions">
<button class="selection-btn" on-click="selectAll">All</button>
<button class="selection-btn" on-click="clearSelection">None</button>
<button class="selection-btn" on-click="handleAddSelectedToQueue">Queue</button>
<button class="selection-btn" on-click="downloadSelected" disabled="${this.state.isDownloadingSelection}">
${this.state.isDownloadingSelection?'Downloading…':'Download'}
</button>
<button class="selection-btn primary" on-click="openPlaylistPicker">
Playlist
</button>
</div>
</div>
`)}
<!-- Playlist Picker Dialog -->
${when(this.state.showPlaylistPicker,()=>html`
<cl-dialog visible="true" header="Add to Playlist" on-change="${(e,val)=>{if (!val) this.closePlaylistPicker();}}">
<div class="playlist-picker">
${when(this.state.userPlaylists.length===0,html`
<p class="empty-playlists">No playlists found. Create one first!</p>
`,()=>html`
<div class="playlist-list">
${each(this.state.userPlaylists,playlist=>html`
<button class="playlist-option" on-click="${()=>this.addSelectedToPlaylist(playlist.id)}" disabled="${this.state.addingToPlaylist}">
<i class="mi mi-playlist"></i>
<span class="playlist-name">${playlist.name}</span>
<span class="playlist-count">${playlist.song_count} ${playlist.song_count===1?'song':'songs'}</span>
</button>
`)}
</div>
`)}
</div>
<div slot="footer">
<cl-button severity="secondary" on-click="closePlaylistPicker">Cancel</cl-button>
</div>
</cl-dialog>
`)}
<scroll-to-top></scroll-to-top>
${when(this.state.confirmDialog.show,()=>html`
<cl-dialog visible="true" header="${this.state.confirmDialog.title}" on-close="handleConfirmDialogCancel">
<p>${this.state.confirmDialog.message}</p>
<div slot="footer" style="display: flex; gap: 0.5rem; justify-content: flex-end;">
<cl-button severity="secondary" on-click="handleConfirmDialogCancel">Cancel</cl-button>
<cl-button severity="danger" on-click="handleConfirmDialogConfirm">${this.state.confirmDialog.confirmLabel}</cl-button>
</div>
</cl-dialog>
`)}
</div>
`;}
static styles=`
        :host {
            display: block;
        }

        .browse-page {
            max-width: var(--page-max);
            margin: 0 auto;
        }

        .browse-content {
            position: relative;
        }

        .offline-mode-banner {
            background: var(--warning-100, #422006);
            color: var(--warning-500, #fcd34d);
            padding: 0.5rem 1rem;
            margin-bottom: 1rem;
            text-align: center;
            font-size: 0.875rem;
            border-radius: 8px;
        }

        /* View Tabs */
        .view-tabs {
            margin: 1rem 0;
        }

        .tab {
            flex: 1;
            padding: 0.5rem 0.875rem;
            border: none;
            border-radius: 8px;
            background: none;
            color: var(--text-secondary);
            font-size: 0.875rem;
            font-weight: 500;
            white-space: nowrap;
            cursor: pointer;
            transition: background 0.15s, color 0.15s;
        }

        .tab:hover {
            color: var(--text-primary);
        }

        .tab.active {
            background: var(--surface-300);
            color: var(--text-primary);
        }

        /* Breadcrumbs */
        .breadcrumbs {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            margin: 0 0 0.75rem -0.5rem;
            font-size: 0.875rem;
        }

        .breadcrumbs[hidden] {
            display: none;
        }

        .crumb-item:last-child .crumb-btn {
            color: var(--text-primary);
            font-weight: 600;
        }

        .crumb-btn {
            background: none;
            border: none;
            cursor: pointer;
            color: var(--text-secondary);
            padding: 0.375rem 0.5rem;
            border-radius: 6px;
        }

        .crumb-btn:hover {
            background: var(--surface-200, #2d2d2d);
        }

        .crumb-sep {
            color: var(--text-muted);
            font-size: 0.75rem;
        }

        /* Actions */
        .actions {
            display: flex;
            flex-wrap: wrap;
            gap: 0.5rem;
            margin-bottom: 1rem;
        }

        .actions cl-button {
            /* Fixed height to prevent jumping when loading spinner appears */
            height: 38px;
        }

        /* Inline Download Progress (in actions bar) */
        .progress-bar-inline {
            flex: 1;
            height: 4px;
            background: var(--surface-300, #404040);
            border-radius: 2px;
            overflow: hidden;
        }

        .progress-bar-inline .progress-fill {
            height: 100%;
            background: var(--primary-500, #2196f3);
            border-radius: 2px;
            transition: width 0.2s;
        }

        .download-btn-progress .progress-text {
            order: -1;
            font-size: 0.8125rem;
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
        }

        .download-btn-progress .cancel-btn {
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

        .download-btn-progress .cancel-btn:hover {
            background: var(--surface-200);
            color: var(--text-primary);
        }

        /* Offline Badge */
        .offline-badge {
            color: var(--success-500, #22c55e);
            font-size: 0.8rem;
            white-space: nowrap;
        }

        /* Filter Bar */
        .filter-bar {
            display: flex;
            align-items: center;
            gap: 0.5rem;
            margin-bottom: 1rem;
        }

        .filter-input-wrapper {
            flex: 1;
            position: relative;
        }

        .filter-input {
            width: 100%;
            height: 38px;
            padding: 0 2.25rem 0 0.75rem;
            border: 1px solid transparent;
            border-radius: 8px;
            background: var(--surface-100);
            color: var(--text-primary);
            font-size: 0.875rem;
            box-sizing: border-box;
        }

        .filter-input:focus {
            outline: none;
            border-color: var(--primary-400);
        }

        .filter-input::placeholder {
            color: var(--text-muted, #707070);
        }

        .filter-clear {
            position: absolute;
            right: 0.5rem;
            top: 50%;
            transform: translateY(-50%);
            background: none;
            border: none;
            color: var(--text-muted, #707070);
            cursor: pointer;
            font-size: 0.875rem;
            padding: 0.25rem;
        }

        .filter-clear:hover {
            color: var(--text-primary, #e0e0e0);
        }

        .filter-spinner {
            position: absolute;
            right: 0.5rem;
            top: 50%;
            transform: translateY(-50%);
        }

        /* Loading */
        .loading-spinner {
            text-align: center;
            padding: 3rem;
            color: var(--text-secondary, #a0a0a0);
        }

        /* Empty */
        .empty {
            text-align: center;
            padding: 3rem;
            color: var(--text-secondary, #a0a0a0);
        }

        /* Items Container - spacer for windowed rendering */
        .items-container {
            /* CSS containment hints for scroll performance */
            contain: layout style;
        }

        .items-list {
            display: flex;
            flex-direction: column;
            /* Match componentlib virtual-list positioning */
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            /* Hint browser this element transforms during scroll */
            will-change: transform;
        }

        .item {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            padding: 0 0.5rem;
            height: 52px;  /* Must match itemHeight in JS */
            box-sizing: border-box;
            border-radius: 8px;
            cursor: pointer;
            transition: background 0.15s;
            /* Strict containment for individual items */
            contain: layout style;
        }

        .item.loading-placeholder {
            opacity: 0.5;
        }

        .item.loading-placeholder .item-name {
            color: var(--text-muted, #707070);
            font-style: italic;
        }

        .item:hover {
            background: var(--surface-100);
        }

        .item:hover .item-icon {
            background: var(--surface-200);
        }

        .item-info {
            flex: 1;
            overflow: hidden;
        }

        .item-name {
            font-weight: 500;
            color: var(--text-primary, #e0e0e0);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .track-number {
            color: var(--text-muted, #707070);
            font-size: 0.85em;
            margin-right: 0.5em;
            font-weight: 400;
        }

        .item-subtitle {
            margin-top: 1px;
            font-size: 0.8125rem;
            color: var(--text-secondary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .item-action {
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

        .item:hover .item-action {
            opacity: 1;
        }

        .item-action:hover {
            background: var(--surface-300);
            color: var(--text-primary);
        }

        /* VFS Management triggers (dormant unless profile.vfs is wired) */
        .manage-btn {
            flex: 0 !important;
            padding: 0.5rem 1rem !important;
            min-width: 50px;
        }

        .move-btn {
            margin-right: 0.25rem;
        }

        /* Sort & Selection Toggles */
        .sort-toggle,
        .select-toggle {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 0.375rem;
            min-width: 38px;
            height: 38px;
            padding: 0 0.625rem;
            background: var(--surface-100);
            border: none;
            border-radius: 8px;
            cursor: pointer;
            color: var(--text-secondary);
            font-size: 0.875rem;
            font-weight: 500;
            transition: background 0.15s, color 0.15s;
        }

        .sort-toggle:hover,
        .select-toggle:hover {
            background: var(--surface-300, #404040);
            color: var(--text-primary, #e0e0e0);
        }

        .sort-toggle.active,
        .select-toggle.active {
            background: var(--primary-900);
            color: var(--primary-300);
        }

        .select-checkbox {
            width: 18px;
            height: 18px;
            cursor: pointer;
            accent-color: var(--primary-500, #0066cc);
        }

        .item.selectable {
            cursor: pointer;
        }

        .item.selected {
            background: var(--selected-bg, #1e3a5f);
        }

        .selection-bar {
            position: fixed;
            bottom: calc(var(--dock-h) + 1rem);
            left: 50%;
            transform: translateX(-50%);
            display: flex;
            align-items: center;
            gap: 1rem;
            padding: 0.625rem 0.625rem 0.625rem 1.125rem;
            background: var(--surface-200);
            border-radius: var(--radius-lg);
            box-shadow: var(--shadow-pop);
            z-index: 100;
            max-width: calc(100% - 1rem);
        }

        .selection-count {
            font-size: 0.875rem;
            color: var(--text-secondary, #a0a0a0);
            white-space: nowrap;
        }

        .selection-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 0.5rem;
            justify-content: center;
        }

        .selection-btn {
            height: 36px;
            padding: 0 0.875rem;
            background: var(--surface-300);
            border: none;
            border-radius: 8px;
            color: var(--text-primary);
            cursor: pointer;
            font-size: 0.875rem;
            font-weight: 500;
            white-space: nowrap;
            transition: background 0.15s;
        }

        .selection-btn:hover {
            background: var(--surface-400);
        }

        .selection-btn.primary {
            background: var(--primary-500);
        }

        .selection-btn.primary:hover {
            background: var(--primary-600);
        }

        /* Playlist Picker */
        .playlist-picker {
            min-width: 280px;
        }

        .empty-playlists {
            text-align: center;
            color: var(--text-secondary, #a0a0a0);
            padding: 1rem;
        }

        .playlist-list {
            display: flex;
            flex-direction: column;
            gap: 0.25rem;
            max-height: 300px;
            overflow-y: auto;
        }

        .playlist-option {
            display: flex;
            align-items: center;
            gap: 0.75rem;
            padding: 0.75rem;
            background: var(--surface-100, #242424);
            border: 1px solid var(--surface-300, #404040);
            border-radius: 6px;
            cursor: pointer;
            transition: all 0.15s;
            text-align: left;
            color: var(--text-primary, #e0e0e0);
        }

        .playlist-option:hover:not(:disabled) {
            background: var(--surface-200, #2d2d2d);
            border-color: var(--primary-500, #0066cc);
        }

        .playlist-option:disabled {
            opacity: 0.5;
            cursor: wait;
        }

        .playlist-option .playlist-icon {
            font-size: 1.25rem;
        }

        .playlist-option .playlist-name {
            flex: 1;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .playlist-option .playlist-count {
            font-size: 0.75rem;
            color: var(--text-muted, #707070);
        }

        /* Mobile */
        @media (max-width: 767px) {
            .item {
                user-select: none;
                -webkit-user-select: none;
            }

            .item-action {
                opacity: 1;
            }

            .move-btn {
                display: none;
            }

            .selection-bar {
                flex-direction: column;
                align-items: stretch;
                gap: 0.5rem;
                width: calc(100% - 1rem);
                padding: 0.75rem;
            }

            /* Selection mode on mobile - hide checkbox but show selection via border */
            .select-checkbox {
                display: none;
            }

            .item.selectable {
                border-left: 3px solid transparent;
            }

            .item.selected {
                border-left: 3px solid var(--primary-500, #2196f3);
                background: var(--selected-bg, #1e3a5f);
            }
        }

        @media (max-width: 767px) {
            /* The tabs say where you are; keep the height for the list */
            .page-title {
                display: none;
            }

            .view-tabs {
                margin-top: 0;
            }

            .tab {
                padding: 0.625rem 0.25rem;
            }

            .actions {
                gap: 0.375rem;
            }

            .actions > cl-button:first-child {
                flex: 1;
            }

            .actions > cl-button:first-child .cl-button {
                width: 100%;
            }

            .actions > cl-button:not(:first-child) .act-label {
                display: none;
            }

            .actions > cl-button .cl-button {
                padding: 8px 10px;
                min-width: 38px;
            }

            .item {
                padding: 0 0.25rem;
            }

            .item-action {
                width: 44px;
                height: 44px;
            }
        }

        @media (max-width: 767px) {
            .selection-actions {
                flex-wrap: nowrap;
                gap: 0.375rem;
            }

            .selection-btn {
                flex: 1 1 auto;
                padding: 0 0.5rem;
            }
        }
    `}
export default defineComponent('browse-page',BrowsePage);