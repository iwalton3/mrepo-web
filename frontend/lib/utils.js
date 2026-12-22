/*! VDX utils v1.4.0 | MIT | https://vanilladx.dev | https://github.com/iwalton3/vdx-web */
import{createStore,withoutTracking,boolProp,reactive,STATE_FIELD,createEffect}from'./framework.js';export{boolProp};export function memoize(fn){let cache=null;let deps=[];let hasCache=false;return function(...currentDeps){if (hasCache&&depsEqual(deps,currentDeps)){return cache;}
deps=currentDeps.map(d=>Array.isArray(d)?[...d]:(d&&Object.getPrototypeOf(d)===Object.prototype?{...d}:d));cache=fn.apply(this,currentDeps);hasCache=true;return cache;};}
function depsEqual(a,b){if (a.length!==b.length) return false;for (let i=0;i<a.length;i++){if (!shallowEqual(a[i],b[i])) return false;}
return true;}
function shallowEqual(a,b){if (a===b) return true;if (a==null||b==null) return false;if (typeof a!=='object'||typeof b!=='object') return false;if (Array.isArray(a)&&Array.isArray(b)){if (a.length!==b.length) return false;for (let i=0;i<a.length;i++){if (a[i]!==b[i]) return false;}
return true;}
const keysA=Object.keys(a);const keysB=Object.keys(b);if (keysA.length!==keysB.length) return false;for (const key of keysA){if (a[key]!==b[key]) return false;}
return true;}
export function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
export function debounce(fn,delay=300){let timeout;return function(...args){clearTimeout(timeout);timeout=setTimeout(()=>fn.apply(this,args),delay);};}
export function throttle(fn,limit=300){let inThrottle;return function(...args){if (!inThrottle){fn.apply(this,args);inThrottle=true;setTimeout(()=>inThrottle=false,limit);}};}
export function rafThrottle(fn){let rafPending=false;return function(...args){if (!rafPending){rafPending=true;requestAnimationFrame(()=>{try{fn.apply(this,args);}finally{rafPending=false;}});}};}
let notificationId=0;export const notifications=createStore({list:[]});export function notify(message,severity='info',ttl=5){const id=notificationId++;notifications.update(s=>({list:[...s.list,{id,message,severity,timestamp:Date.now()}]}));if (ttl>0){setTimeout(()=>{notifications.update(s=>({list:s.list.filter(n=>n.id!==id)}));},ttl*1000);}
return id;}
export function dismissNotification(id){notifications.update(s=>({list:s.list.filter(n=>n.id!==id)}));}
export function formData(formElement){return Object.fromEntries(new FormData(formElement));}
export function serializeForm(formElement){const data=formData(formElement);return new URLSearchParams(data).toString();}
export async function fetchJSON(url,options={}){try{const response=await fetch(url,{...options,headers:{'Content-Type':'application/json',...options.headers}});if (!response.ok){throw new Error(`HTTP ${response.status}: ${response.statusText}`);}
return await response.json();}catch (error){console.error('Fetch error:',error);throw error;}}
export function createInterval(fn,delay){const id=setInterval(fn,delay);return{id,clear(){clearInterval(id);}};}
class EventBus{constructor(){this.events={};}
on(event,callback){if (!this.events[event]){this.events[event]=[];}
this.events[event].push(callback);return ()=>this.off(event,callback);}
off(event,callback){if (!this.events[event]) return;this.events[event]=this.events[event].filter(cb=>cb!==callback);}
emit(event,...args){if (!this.events[event]) return;this.events[event].forEach(callback=>{try{callback(...args);}catch (error){console.error(`Error in event handler for "${event}":`,error);}});}
once(event,callback){const onceWrapper=(...args)=>{this.off(event,onceWrapper);callback(...args);};return this.on(event,onceWrapper);}}
export const eventBus=new EventBus();export function isEmpty(value){if (value==null) return true;if (typeof value==='string') return value.trim()==='';if (Array.isArray(value)) return value.length===0;if (typeof value==='object') return Object.keys(value).length===0;return false;}
export function clamp(value,min,max){return Math.min(Math.max(value,min),max);}
export function randomId(prefix='id'){return`${prefix}-${Math.random().toString(36).slice(2,11)}`;}
export function relativeTime(date){const now=new Date();const then=new Date(date);const seconds=Math.floor((now-then)/1000);if (seconds<60) return'just now';const unit=(n,word)=>`${n} ${word}${n===1?'':'s'} ago`;if (seconds<3600) return unit(Math.floor(seconds/60),'minute');if (seconds<86400) return unit(Math.floor(seconds/3600),'hour');if (seconds<604800) return unit(Math.floor(seconds/86400),'day');return then.toLocaleDateString();}
let LOCALSTORAGE_PREFIX=(typeof window!=='undefined'&&typeof window.__VDX_LS_PREFIX==='string'&&window.__VDX_LS_PREFIX)||'vdx';export function setLocalStorePrefix(prefix){if (typeof prefix==='string'&&prefix){LOCALSTORAGE_PREFIX=prefix;}}
export function localStore(name,initial){const key=`${LOCALSTORAGE_PREFIX}_${name}`;try{const data=window.localStorage.getItem(key);if (data!==null){initial=JSON.parse(data);}}catch (e){console.error('Failed to load from localStorage:',e);}
const store=createStore(initial);store.subscribe(value=>{try{window.localStorage.setItem(key,JSON.stringify(value));}catch (e){console.error('Failed to save to localStorage:',e);}});return store;}
export const THEME_MODES=['auto','light','dark'];export function systemPrefersDark(){return typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-color-scheme: dark)').matches;}
export function resolveDarkMode(mode){if (mode==='dark') return true;if (mode==='light') return false;return systemPrefersDark();}
function initDarkTheme(){const key=`${LOCALSTORAGE_PREFIX}_dark`;let initial={mode:'auto'};try{const data=window.localStorage.getItem(key);if (data!==null){const parsed=JSON.parse(data);if (parsed&&THEME_MODES.includes(parsed.mode)){initial={mode:parsed.mode};}else if (typeof parsed==='boolean'||(parsed&&typeof parsed.enabled==='boolean')){const enabled=typeof parsed==='boolean'?parsed:parsed.enabled;initial={mode:enabled?'dark':'auto'};}}}catch (e){console.error('Failed to load dark theme from localStorage:',e);}
const store=createStore(initial);store.subscribe(value=>{try{window.localStorage.setItem(key,JSON.stringify(value));}catch (e){console.error('Failed to save dark theme to localStorage:',e);}});return store;}
export const darkTheme=initDarkTheme();export function setThemeMode(mode){darkTheme.update(()=>({mode:THEME_MODES.includes(mode)?mode:'auto'}));}
export function cycleThemeMode(){const next=THEME_MODES[(THEME_MODES.indexOf(darkTheme.state.mode)+1)%THEME_MODES.length];setThemeMode(next);return next;}
export function startThemeSync(){const apply=()=>{document.body.classList.toggle('dark',resolveDarkMode(darkTheme.state.mode));};const unsubscribeStore=darkTheme.subscribe(apply);let mq=null;const onSystemChange=()=>{if (darkTheme.state.mode==='auto') apply();};if (typeof window!=='undefined'&&typeof window.matchMedia==='function'){mq=window.matchMedia('(prefers-color-scheme: dark)');if (mq.addEventListener) mq.addEventListener('change',onSystemChange);else if (mq.addListener) mq.addListener(onSystemChange);}
return ()=>{unsubscribeStore();if (mq){if (mq.removeEventListener) mq.removeEventListener('change',onSystemChange);else if (mq.removeListener) mq.removeListener(onSystemChange);}};}
export function range(a,b=null,step=1){let start=0;let stop=a;if (b!==null){start=a;stop=b;}
const result=[];for (let i=start;i<stop;i+=step){result.push(i);}
return result;}
const lazyCache=new Map();export function lazy(importFn){if (lazyCache.has(importFn)){return lazyCache.get(importFn);}
const loadPromise=importFn().then(module=>{return true;}).catch(error=>{lazyCache.delete(importFn);throw error;});lazyCache.set(importFn,loadPromise);return loadPromise;}
export function preloadLazy(importFn){return lazy(importFn);}
export function clearLazyCache(){lazyCache.clear();}
function stripProxies(obj,seen=new WeakSet()){if (obj===null||typeof obj!=='object'){return obj;}
if (seen.has(obj)){return'[Circular]';}
seen.add(obj);if (Array.isArray(obj)){return obj.map(item=>stripProxies(item,seen));}
if (obj instanceof Date||obj instanceof RegExp||obj instanceof Error){return obj;}
const plain={};for (const key in obj){if (key==='__isReactive') continue;try{plain[key]=stripProxies(obj[key],seen);}catch (e){plain[key]='[Error accessing property]';}}
return plain;}
export function rlog(fn,options={}){if (typeof fn!=='function'){console.warn('[rlog] First argument must be a function to avoid reactive tracking');console.log(fn);return;}
const stripped=withoutTracking(()=>{const values=fn();const arr=Array.isArray(values)?values:[values];return arr.map(arg=>{if (arg===null||typeof arg!=='object'){return arg;}
return stripProxies(arg);});});if (options.json){const jsonArgs=stripped.map(arg=>{if (typeof arg==='string'){return arg;}
try{return JSON.stringify(arg,null,2);}catch (e){return String(arg);}});console.log(...jsonArgs);}else{console.log(...stripped);}}
export default notify;const sameRaw=(a,b)=>a===b||(a!==a&&b!==b);const isPlain=(v)=>v!==null&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);function sameShallow(a,b){if (sameRaw(a,b)) return true;if (Array.isArray(a)&&Array.isArray(b)){if (a.length!==b.length) return false;for (let i=0;i<a.length;i++) if (!sameRaw(a[i],b[i])) return false;return true;}
if (isPlain(a)&&isPlain(b)){const ka=Object.keys(a),kb=Object.keys(b);return ka.length===kb.length&&ka.every(k=>Object.prototype.hasOwnProperty.call(b,k)&&sameRaw(a[k],b[k]));}
return false;}
const sameTuple=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>sameShallow(v,b[i]));const linkedRecords=new WeakMap();export function linked(value,{deps,keep,live}={}){return{[STATE_FIELD](raw,key,host){const tick=reactive({n:0});let has=false,written,over,shown,n=0;const bump=()=>{tick.n=++n;};const follow=()=>(deps?deps():value(shown));const same=deps?sameTuple:sameShallow;const report=(what,e)=>console.error(`[VDX] linked field "${key}": ${what} threw - keeping the previous value`,e);const stands=(f)=>{try{return same(f,over)||!!(keep&&keep(written,deps?value(shown):f));}catch (e){report('keep()',e);return true;}};let sub=null;const disarm=()=>{if (sub){const s=sub;sub=null;s.dispose();}};const release=()=>{disarm();has=false;written=undefined;};const drop=()=>{if (has){release();bump();}};const arm=()=>{if (!live||sub||!has||!host.mounted()) return;const s=withoutTracking(()=>createEffect(()=>{let f;try{f=follow();}catch (e){report('deps()',e);return;}
if (!has) return;withoutTracking(()=>{if (stands(f)) over=f;else drop();});},{label:`linked-live:${String(key)}`})).effect;if (!has){s.dispose();return;}
s._afterInvalidate=true;sub=s;};function get(){void tick.n;host.track();let f;try{f=follow();}catch (e){if (!deps) throw e;report('deps()',e);return has?written:shown;}
if (has) withoutTracking(()=>{if (stands(f)) over=f;else release();});return (shown=has?written:(deps?value(shown):f));}
function set(v){try{over=withoutTracking(follow);}catch (e){if (!deps) throw e;report('deps()',e);return;}
if (has&&sameRaw(written,v)) return;written=v;has=true;bump();arm();}
linkedRecords.set(get,{reset:drop,written(){void tick.n;get();return has;}});host.onProps(()=>{if (!has) return;try{withoutTracking(get);}catch (e){report('value()',e);}});if (live) host.onConnect((connected)=>(connected?arm():disarm()));get[STATE_FIELD]=drop;Object.defineProperty(raw,key,{get,set,enumerable:true,configurable:true});}};}
const linkedRecord=(state,key)=>{const d=Object.getOwnPropertyDescriptor(state,key);return d&&d.get&&linkedRecords.get(d.get);};export function resetLinked(state,key){if (key===undefined){for (const k of Object.keys(state)){const rec=linkedRecord(state,k);if (rec) rec.reset();}
return;}
const rec=linkedRecord(state,key);if (!rec) throw new Error(`state.${String(key)} is not a linked() field`);rec.reset();}
export function isWritten(state,key){const rec=linkedRecord(state,key);if (!rec) throw new Error(`state.${String(key)} is not a linked() field`);return rec.written();}
export function keepScroll(nodes){const saved=[];for (const n of nodes){if (n.nodeType!==1) continue;for (const el of[n,...n.querySelectorAll('*')]){if (el.scrollTop||el.scrollLeft) saved.push([el,el.scrollTop,el.scrollLeft]);}}
return ()=>{for (const[el,top,left]of saved){if (el.scrollTop!==top) el.scrollTop=top;if (el.scrollLeft!==left) el.scrollLeft=left;}};}
let paintBatch=null;function landAfterPaint(land){if (!paintBatch){const b=paintBatch={lands:new Set(),raf:0,timer:0};const close=()=>{paintBatch=null;for (const l of b.lands) l(b);};b.raf=requestAnimationFrame(()=>{clearTimeout(b.timer);const c=new MessageChannel();c.port1.onmessage=()=>{c.port1.close();close();};c.port2.postMessage(0);});b.timer=setTimeout(()=>{cancelAnimationFrame(b.raf);close();},250);}
paintBatch.lands.add(land);return paintBatch;}
function debouncedCell(read,delay,name){const cell=reactive({v:undefined});let on=false,fx=null,seen,owner=0,at=null;const start=()=>{if (on) return;on=true;const me=++owner;let first=true;const land=(p)=>{if (owner===me&&at===p){at=null;cell.v=seen;}};const f=withoutTracking(()=>createEffect(()=>{const v=read();if (owner!==me) return;if (first){first=false;seen=v;cell.v=v;return;}
if (sameRaw(v,seen)) return;seen=v;if (delay==null) at=landAfterPaint(land);else{clearTimeout(at);const t=setTimeout(()=>land(t),delay);at=t;}},{label:`debounced:${name}`,onError:(e)=>console.error(`[VDX] debounced ${name}: read() threw - keeping the previous value`,e)})).effect;if (owner!==me){f.dispose();return;}
fx=f;};const stop=()=>{on=false;owner++;if (fx){const f=fx;fx=null;f.dispose();}};return{cell,start,stop,running:()=>on};}
export function debounced(read,{delay}={}){let solo=null,disposed=false;return{get value(){if (!solo){if (disposed) return undefined;solo=debouncedCell(read,delay,'(.value)');solo.start();}
return solo.cell.v;},dispose(){disposed=true;if (solo) solo.stop();},[STATE_FIELD](raw,key,host){const follow=()=>{host.track();return read();};const l=debouncedCell(follow,delay,`"${String(key)}"`);let resume=false;host.onConnect((connected)=>{if (!connected){resume=resume||l.running();l.stop();}
else if (resume){resume=false;l.start();}});function get(){if (!l.running()){if (!host.mounted()) return follow();l.start();}
return l.cell.v;}
get[STATE_FIELD]=()=>{};Object.defineProperty(raw,key,{get,set(){throw new TypeError(`state.${String(key)} is a debounced() field: it follows its function and cannot be written`);},enumerable:true,configurable:true,});},};}
//# sourceMappingURL=utils.js.map
