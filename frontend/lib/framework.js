/*! VDX framework v1.4.0 | MIT | https://vanilladx.dev | https://github.com/iwalton3/vdx-web */
const HTML_MARKER=Symbol('html');const RAW_MARKER=Symbol('raw');const CONTAIN_MARKER=Symbol('contain');const MEMO_EACH_MARKER=Symbol('memoEach');const WHEN_MARKER=Symbol('when');const isHtml=(obj)=>!!(obj&&obj[HTML_MARKER]===true);const isRaw=(obj)=>!!(obj&&obj[RAW_MARKER]===true);const isContain=(obj)=>!!(obj&&obj[CONTAIN_MARKER]===true);const isMemoEach=(obj)=>!!(obj&&obj[MEMO_EACH_MARKER]===true);const isWhen=(obj)=>!!(obj&&obj[WHEN_MARKER]===true);const DEFER_AT=1000,DEFER_MS=1000,STOP_AT=50000,ESCALATE_AT=10,ESCALATE_PASSES=10000;const CLOCK=20;const LOOP_STOP=1,LOOP_DEFER=2;const DEPTH_CAP=1500;let loopOpen=false,loopWindow=0,loopPort=null,inputTurns=false;let stopEpoch=0;const getStopEpoch=()=>stopEpoch;let runDepth=0,runEpoch=0;const getRunDepth=()=>runEpoch===stopEpoch?runDepth:0;function atRunDepth(d,fn){const outer=runDepth,outerEpoch=runEpoch;runDepth=d;runEpoch=stopEpoch;try{return fn();}finally{runDepth=outer;runEpoch=outerEpoch;}}
let unsettled=0,deferStreak=0,escalated=false;let yieldWarned=false;const loopIdle=()=>{if (!loopOpen&&!resumeQueued&&!quietHeld) yieldWarned=false;};const loopIdleLater=()=>{const t=setTimeout(loopIdle);if (t&&t.unref) t.unref();};function quietReset(taskEnd){unsettled=0;deferStreak=0;escalated=false;if (quietHeld) releaseQuiet();else if (taskEnd) yieldWarned=false;}
let deferWin=-1,resumeQueued=false,resumePort=null;const resumeFns=[];const isDeferred=()=>loopOpen&&deferWin===loopWindow;const isResumePending=()=>resumeQueued;function runResume(){resumeQueued=false;if (resumePort&&resumePort.port1.unref) resumePort.port1.unref();loopOpen=false;deferWin=-1;for (const fn of resumeFns) fn();if (!loopOpen&&!resumeQueued){quietReset(false);if (yieldWarned) loopIdleLater();}}
function queueResume(){if (resumeQueued) return;resumeQueued=true;if (!resumePort&&typeof MessageChannel==='function'){resumePort=new MessageChannel();resumePort.port1.onmessage=runResume;}
if (resumePort&&resumePort.port1.ref) resumePort.port1.ref();if (resumePort) resumePort.port2.postMessage(0);else setTimeout(runResume);}
function defer(what){if (deferWin!==loopWindow){deferWin=loopWindow;if (++deferStreak===1){if (!yieldWarned){yieldWarned=true;console.warn('[VDX] '+what+' without the browser getting a turn: the rest continues in the next task. Long work belongs in a worker or yielded tasks.');}}
else if (!escalated&&deferStreak>=ESCALATE_AT&&unsettled>=ESCALATE_PASSES){escalated=true;console.error('[VDX] the framework has not settled after '+deferStreak+' yields ('+unsettled+' passes): this is probably a loop. It is stopped at '+STOP_AT+' passes.');}}
queueResume();return LOOP_DEFER;}
const overTime=(key,runs)=>{const start=deferStreak?1:CLOCK;if (runs===start){key._deferSince=performance.now();return false;}
return runs>start&&performance.now()-key._deferSince>=DEFER_MS;};function openLoopWindow(){if (!inputTurns) listenInputTurns();loopOpen=true;loopWindow++;if (typeof scheduler==='object'&&scheduler&&typeof scheduler.postTask==='function'){scheduler.postTask(drainLoops,{priority:'user-blocking'});return;}
if (!loopPort&&typeof MessageChannel==='function'){loopPort=new MessageChannel();loopPort.port1.onmessage=drainLoops;if (loopPort.port1.unref) loopPort.port1.unref();}
if (loopPort) loopPort.port2.postMessage(0);else setTimeout(drainLoops);}
function drainLoops(){loopOpen=false;if (!resumeQueued) quietReset(true);}
let quietHeld=false;const quietFns=[];function holdForQuiet(){if (!loopOpen||deferStreak===0) return false;quietHeld=true;if (loopPort&&loopPort.port1.ref) loopPort.port1.ref();return true;}
function releaseQuiet(){if (!quietHeld) return;quietHeld=false;loopIdleLater();if (loopPort&&loopPort.port1.unref) loopPort.port1.unref();for (const fn of quietFns) fn();}
function listenInputTurns(){inputTurns=true;if (typeof addEventListener!=='function') return;const turn=(e)=>{if (e.isTrusted){loopOpen=false;if (!resumeQueued) quietReset(false);}};for (const type of['keydown','keyup','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','compositionend','beforeinput','wheel'])
addEventListener(type,turn,{capture:true,passive:true});}
const tripListeners=[];function tripLoops(what){const error=new Error('[VDX] loop stopped: '+what+'. Pending renders, prop writes and mounted() hooks were dropped.');unsettled=0;deferStreak=0;escalated=false;deferWin=-1;yieldWarned=false;stopEpoch++;loopWindow++;let reported=false;for (const fn of tripListeners) if (fn(error)===true) reported=true;if (!reported) loopBreaker.unreported(error);return LOOP_STOP;}
const loopBreaker={trigger(key,depth=0,counts=true){if (!loopOpen) openLoopWindow();if (deferWin===loopWindow) return LOOP_DEFER;if (key._loopWin!==loopWindow){key._loopWin=loopWindow;key._loopRuns=0;key._loopPasses=0;}
const runs=++key._loopRuns;const passes=counts?++key._loopPasses:key._loopPasses;if (depth>=DEPTH_CAP) return tripLoops('a chain of mounted() hooks '+depth+' deep (the depth cap)');const what=key._jobs?' jobs':' passes';if (passes>DEFER_AT) return defer(key._loopName+' ran '+DEFER_AT+' passes');if (overTime(key,runs)) return defer(key._loopName+' ran '+runs+what+' over '+DEFER_MS+'ms');if (counts&&++unsettled>=STOP_AT) return tripLoops('the framework ran '+unsettled+' passes without settling ('+key._loopName+' last)');return 0;},onResume(fn){resumeFns.push(fn);},onQuiet(fn){quietFns.push(fn);},onTrip(fn){tripListeners.push(fn);},unreported:(error)=>{setTimeout(()=>{throw error;});},};let debugReactivityHook=null;let onBeforeEffectFlush=null;let onAfterEffectFlush=null;function registerEffectFlushHooks(before,after){onBeforeEffectFlush=before;onAfterEffectFlush=after;}
let globalEffectErrorHandler=null;function setEffectErrorHandler(handler){const previous=globalEffectErrorHandler;globalEffectErrorHandler=handler;return previous;}
function handleEffectError(error,context,localHandler){const handler=localHandler||globalEffectErrorHandler;if (handler){try{handler(error,context);}catch (handlerError){console.error('[Effect Error Handler Failed]',handlerError);console.error('[Original Error]',error);}}else{const contextMsg=context==='cleanup'?'cleanup function':'reactive effect';console.error(`[Effect Error] Error in ${contextMsg}:`,error);}}
let activeEffect=null;function getActiveEffect(){return activeEffect;}
const effectStack=[];function withoutTracking(fn){const savedActiveEffect=activeEffect;const savedStack=effectStack.slice();activeEffect=null;effectStack.length=0;try{return fn();}finally{effectStack.length=0;for (const effect of savedStack){effectStack.push(effect);}
activeEffect=savedActiveEffect;}}
function createEffect(fn,options={}){const{onError,label}=options;let disposed=false;let cleanup=null;const children=new Set();const owner=activeEffect;const effect=()=>{if (disposed||effect._disposed) return;if (cleanup){try{cleanup();}catch (e){handleEffectError(e,'cleanup',onError);}
cleanup=null;}
for (const dep of effect.deps){dep.delete(effect);}
effect.deps.clear();activeEffect=effect;effectStack.push(effect);try{const result=fn();if (typeof result==='function'){cleanup=result;}}catch (e){handleEffectError(e,'effect',onError);}finally{effectStack.pop();activeEffect=effectStack[effectStack.length-1];}};effect.deps=new Set();effect.children=children;effect.owner=owner;effect._depth=owner?(owner._depth||0)+1:0;effect._label=label;if (owner&&owner.children){owner.children.add(effect);}
const dispose=()=>{if (disposed) return;disposed=true;effect._disposed=true;for (const child of children){if (child.dispose){child.dispose();}}
children.clear();if (owner&&owner.children){owner.children.delete(effect);}
if (cleanup){try{cleanup();}catch (e){handleEffectError(e,'cleanup',onError);}
cleanup=null;}
effect.deps.forEach(dep=>{dep.delete(effect);});effect.deps.clear();pendingEffects.delete(effect);const index=effectStack.indexOf(effect);if (index!==-1){effectStack.splice(index,1);}
if (activeEffect===effect){activeEffect=null;}};effect.dispose=dispose;effect();return{effect,dispose};}
function createRoot(fn){const children=new Set();const fakeOwner={children,dispose:null};runAsEffect(fakeOwner,fn);const dispose=()=>{for (const child of children){if (child.dispose){child.dispose();}}
children.clear();};fakeOwner.dispose=dispose;return dispose;}
function runAsEffect(effect,fn){const savedEffect=activeEffect;activeEffect=effect;effectStack.push(effect);try{return fn();}finally{effectStack.pop();activeEffect=savedEffect;}}
function track(target,key){if (activeEffect&&activeEffect.deps){let depsMap=targetMap.get(target);if (!depsMap){targetMap.set(target,(depsMap=new Map()));}
let deps=depsMap.get(key);if (!deps){depsMap.set(key,(deps=new Set()));}
deps.add(activeEffect);activeEffect.deps.add(deps);}}
const targetMap=new WeakMap();const runningEffects=new Set();const pendingEffects=new Set();let flushScheduled=false;let isFlushing=false;const effectBatches={_loopName:'the effect flush'};loopBreaker.onTrip(()=>{pendingEffects.clear();});loopBreaker.onResume(()=>{if (pendingEffects.size>0) flushEffects();if (nextRenderResolvers.length>0) queueMicrotask(drainNextRender);});loopBreaker.onQuiet(()=>{drainNextRender();});let nextRenderResolvers=[];let nextRenderFlushHook=null;function registerNextRenderFlush(fn){nextRenderFlushHook=fn;}
let frameFlushHook=null;let updateErrors=null;const throwLater=(e)=>{setTimeout(()=>{throw e;});};function reportUpdateError(e){if (updateErrors) updateErrors.push(e);else throwLater(e);}
function collectUpdateErrors(fn,ask){const outer=updateErrors,mine=updateErrors=[];try{fn();}finally{updateErrors=outer;}
const first=ask&&mine.length?{error:mine.shift()}:null;mine.forEach(throwLater);return first;}
function registerFrameFlush(fn){frameFlushHook=fn;}
function getFrameFlush(){return frameFlushHook;}
let pendingLifecycleHolds=0;function holdNextRender(){pendingLifecycleHolds++;}
function releaseNextRender(){if (pendingLifecycleHolds>0) pendingLifecycleHolds--;if (pendingLifecycleHolds===0&&nextRenderResolvers.length>0){queueMicrotask(drainNextRender);}}
function drainNextRender(){if (nextRenderResolvers.length===0) return;if (isDeferred()||isResumePending()) return;if (isFlushing||flushScheduled||pendingEffects.size>0){if (pendingEffects.size>0) scheduleFlush();return;}
if (pendingLifecycleHolds>0) return;if (holdForQuiet()) return;const r=nextRenderFlushHook?nextRenderFlushHook():'idle';if (r==='deferred') return;if (r!=='stopped'){if (flushScheduled||pendingEffects.size>0){scheduleFlush();return;}
if (pendingLifecycleHolds>0) return;}
const resolvers=nextRenderResolvers;nextRenderResolvers=[];for (const resolve of resolvers) resolve();}
function nextRender(){return new Promise(resolve=>{nextRenderResolvers.push(resolve);scheduleFlush();});}
function scheduleFlush(){if (flushScheduled||isFlushing) return;if (isDeferred()) return;flushScheduled=true;queueMicrotask(flushEffects);}
function hasPendingEffects(){return pendingEffects.size>0;}
function isFlushingEffects(){return isFlushing;}
function flushEffects(){if (isFlushing) return;isFlushing=true;let deferredOut=false;try{do{if (onBeforeEffectFlush) onBeforeEffectFlush();while (pendingEffects.size>0){const verdict=loopBreaker.trigger(effectBatches);if (verdict){deferredOut=verdict===LOOP_DEFER;break;}
const effects=[...pendingEffects],epoch=getStopEpoch();pendingEffects.clear();effects.sort((a,b)=>(a._depth||0)-(b._depth||0));const pendingInBatch=new Set(effects);for (const effect of effects){if (epoch!==getStopEpoch()) break;if (effect._disposed) continue;let ancestor=effect.owner;let shouldDefer=false;let shouldSkip=false;while (ancestor){if (ancestor._disposed){shouldSkip=true;break;}
if (pendingInBatch.has(ancestor)||pendingEffects.has(ancestor)){pendingEffects.add(effect);shouldDefer=true;break;}
ancestor=ancestor.owner;}
if (shouldSkip||shouldDefer){pendingInBatch.delete(effect);continue;}
if (!runningEffects.has(effect)){runningEffects.add(effect);try{effect();}finally{runningEffects.delete(effect);pendingInBatch.delete(effect);}}}}
if (onAfterEffectFlush) onAfterEffectFlush();}while (pendingEffects.size>0&&!deferredOut);}finally{isFlushing=false;flushScheduled=false;if (nextRenderResolvers.length>0&&!deferredOut){queueMicrotask(drainNextRender);}}}
let triggerDepth=0,afterInvalidate=null,draining=null;function drainAfterInvalidate(){if (triggerDepth===0&&afterInvalidate){const run=afterInvalidate,outer=draining;afterInvalidate=null;draining=run;try{for (const effect of run){run.delete(effect);if (outer) outer.delete(effect);runInvalidation(effect);}}finally{draining=outer;}}}
function oneMutation(notify){triggerDepth++;try{notify();}finally{triggerDepth--;}
drainAfterInvalidate();}
function runInvalidation(effect){if (effect._disposed||runningEffects.has(effect)) return;runningEffects.add(effect);try{effect();}finally{runningEffects.delete(effect);}}
function trigger(target,key){const depsMap=targetMap.get(target);if (!depsMap) return;const deps=depsMap.get(key);if (deps){if (debugReactivityHook){debugReactivityHook(target,key,target[key],`trigger(${deps.size} effects)`);}
triggerDepth++;try{for (const effect of[...deps]){if (effect._afterInvalidate){(afterInvalidate||(afterInvalidate=new Set())).add(effect);}else if (effect._syncInvalidate){runInvalidation(effect);}else{pendingEffects.add(effect);}}}finally{triggerDepth--;}
drainAfterInvalidate();scheduleFlush();}}
const UNTRACKED=Symbol('untracked');const SELF_MANAGED=Symbol('selfManaged');const STATE_FIELD=Symbol('stateField');const STATE_FIELD_KEYS=Symbol('stateFieldKeys');const MUTATION_VERSION=Symbol('mutationVersion');const ITERATE_KEY=Symbol('iterate');const ARRAY_MUTATORS=new Set(['push','pop','shift','unshift','splice','sort','reverse']);const reactiveCollectionCache=new WeakMap();const reactiveProxyCache=new WeakMap();function wrapNested(value){if (typeof value==='object'&&value!==null&&!(value instanceof WeakSet)&&!(value instanceof WeakMap)&&!(value instanceof Promise)&&!(value instanceof Error)&&!(typeof Node!=='undefined'&&value instanceof Node)&&value[HTML_MARKER]!==true&&!value[UNTRACKED]){return reactive(value);}
return value;}
function reactive(obj){if (obj===null||typeof obj!=='object'){return obj;}
if (obj.__isReactive||isReactiveCollection(obj)){return obj;}
if (obj instanceof Set&&!obj[UNTRACKED]){if (reactiveCollectionCache.has(obj)){return reactiveCollectionCache.get(obj);}
const wrapped=reactiveSet(obj);reactiveCollectionCache.set(obj,wrapped);return wrapped;}
if (obj instanceof Map&&!obj[UNTRACKED]){if (reactiveCollectionCache.has(obj)){return reactiveCollectionCache.get(obj);}
const wrapped=reactiveMap(obj);reactiveCollectionCache.set(obj,wrapped);return wrapped;}
if (obj instanceof WeakSet||obj instanceof WeakMap||obj instanceof Promise||obj instanceof Error){return obj;}
if (obj[HTML_MARKER]===true){return obj;}
if (reactiveProxyCache.has(obj)){return reactiveProxyCache.get(obj);}
const isDate=obj instanceof Date;const untrackedKeys=new Set();for (const key in obj){const d=Object.getOwnPropertyDescriptor(obj,key);const v=d?d.value:obj[key];if (v!==null&&typeof v==='object'&&v[UNTRACKED]&&!v[SELF_MANAGED]){untrackedKeys.add(key);}}
const proxy=new Proxy(obj,{get(target,key,receiver){if (key==='__isReactive'){return true;}
if (key===MUTATION_VERSION){track(target,MUTATION_VERSION);return target[MUTATION_VERSION]||0;}
if (Array.isArray(target)&&typeof key==='string'&&/^\d+$/.test(key)){track(target,'length');}else{track(target,key);}
const value=Reflect.get(target,key,receiver);if (isDate&&typeof value==='function'){return value.bind(target);}
if (Array.isArray(target)&&typeof value==='function'){if (ARRAY_MUTATORS.has(key)){return function(...args){if (key==='sort'||key==='reverse'){const copy=[...target];copy[key](...args);target.length=copy.length;for (let i=0;i<copy.length;i++) target[i]=copy[i];oneMutation(()=>{trigger(target,'length');target[MUTATION_VERSION]=(target[MUTATION_VERSION]||0)+1;trigger(target,MUTATION_VERSION);});return proxy;}
const result=value.apply(target,args);oneMutation(()=>{trigger(target,'length');target[MUTATION_VERSION]=(target[MUTATION_VERSION]||0)+1;trigger(target,MUTATION_VERSION);});return result;};}}
return wrapNested(value);},has(target,key){if (activeEffect) track(target,Array.isArray(target)&&typeof key==='string'&&/^\d+$/.test(key)?'length':key);return Reflect.has(target,key);},ownKeys(target){track(target,Array.isArray(target)?'length':ITERATE_KEY);return Reflect.ownKeys(target);},set(target,key,value,receiver){triggerDepth++;try{const oldValue=(activeEffect||effectStack.length>0)&&target[STATE_FIELD_KEYS]?.has(key)?withoutTracking(()=>target[key]):target[key];const hadKey=Object.prototype.hasOwnProperty.call(target,key);if (untrackedKeys.has(key)&&value!==null&&typeof value==='object'&&!value[UNTRACKED]){untracked(value);}
const result=Reflect.set(target,key,value,receiver);const isNewKey=!hadKey&&Object.prototype.hasOwnProperty.call(target,key);const isObjectAssignment=value!==null&&typeof value==='object';if (oldValue!==value||isObjectAssignment||isNewKey){if (debugReactivityHook){debugReactivityHook(target,key,value,'set');}
if (Array.isArray(target)&&typeof key==='string'&&/^\d+$/.test(key)){trigger(target,'length');}else{trigger(target,key);if (isNewKey){trigger(target,ITERATE_KEY);}}
target[MUTATION_VERSION]=(target[MUTATION_VERSION]||0)+1;trigger(target,MUTATION_VERSION);}
return result;}finally{triggerDepth--;drainAfterInvalidate();}},deleteProperty(target,key){const field=Object.getOwnPropertyDescriptor(target,key);if (field&&field.get&&field.get[STATE_FIELD]){field.get[STATE_FIELD]();return true;}
const hadKey=Object.prototype.hasOwnProperty.call(target,key);const result=Reflect.deleteProperty(target,key);oneMutation(()=>{trigger(target,key);if (Array.isArray(target)&&typeof key==='string'&&/^\d+$/.test(key)){trigger(target,'length');}else if (hadKey){trigger(target,ITERATE_KEY);}
target[MUTATION_VERSION]=(target[MUTATION_VERSION]||0)+1;trigger(target,MUTATION_VERSION);});return result;}});reactiveProxyCache.set(obj,proxy);return proxy;}
function computed(getter){let value;let dirty=true;let firstRun=true;let failed=false;const depTarget={};const{effect,dispose}=createEffect(()=>{if (firstRun||failed){const wasHealing=failed;firstRun=false;failed=false;try{value=getter();dirty=false;if (wasHealing) trigger(depTarget,'value');}catch (e){failed=true;dirty=true;throw e;}}else if (!dirty){dirty=true;trigger(depTarget,'value');}});effect._syncInvalidate=true;const get=()=>{track(depTarget,'value');if (dirty){try{runAsEffect(effect,()=>{value=getter();});dirty=false;const wasHealing=failed;failed=false;if (wasHealing) trigger(depTarget,'value');}catch (e){failed=true;throw e;}}
return value;};const _depCount=()=>effect.deps.size;return{get,dispose,_depCount};}
function watch(fn,callback){let oldValue;let firstRun=true;const{dispose}=createEffect(()=>{const newValue=fn();if (!firstRun&&callback&&newValue!==oldValue){const prev=oldValue;oldValue=newValue;withoutTracking(()=>callback(newValue,prev));}else{oldValue=newValue;}
firstRun=false;});return dispose;}
function isReactive(value){return!!(value&&value.__isReactive);}
function untracked(obj){if (obj!==null&&typeof obj==='object'){Object.defineProperty(obj,UNTRACKED,{value:true,enumerable:false,writable:false,configurable:false});}
return obj;}
function isUntracked(obj){return obj!==null&&typeof obj==='object'&&obj[UNTRACKED]===true;}
function memo(fn,deps){let cachedValue;let lastDeps=null;let dirty=true;return (...args)=>{if (deps){const currentDeps=typeof deps==='function'?deps():deps;const depsChanged=!lastDeps||currentDeps.length!==lastDeps.length||currentDeps.some((dep,i)=>dep!==lastDeps[i]);if (depsChanged){dirty=true;lastDeps=[...currentDeps];}}
if (dirty){cachedValue=fn(...args);dirty=false;}
return cachedValue;};}
function trackAllDependencies(obj,visited){if (obj==null||typeof obj!=='object') return;if (!visited) visited=new Set();if (visited.has(obj)) return;visited.add(obj);if (obj[UNTRACKED]) return;if (Array.isArray(obj)){const len=obj.length;if (len>100){return;}
for (let i=0;i<len;i++){const item=obj[i];if (item!==null&&typeof item==='object'){if (item.__isReactive){trackAllDependencies(item,visited);}}}
return;}
for (const key in obj){if (key==='__isReactive'||key===UNTRACKED) continue;try{const value=obj[key];if (value!==null&&typeof value==='object'&&value.__isReactive){trackAllDependencies(value,visited);}}catch (e){}}}
function trackMutations(obj){if (obj==null||typeof obj!=='object') return;if (obj.__isReactive){const _=obj[MUTATION_VERSION];}
if (isReactiveCollection(obj)){const _=obj.size;}}
function reactiveSet(initial){const internal=new Set(initial);const target={};const wrapper={add(value){if (!internal.has(value)){internal.add(value);trigger(target,'size');}
return wrapper;},delete(value){const had=internal.has(value);if (had){internal.delete(value);trigger(target,'size');}
return had;},addAll(values){let changed=false;for (const value of values){if (!internal.has(value)){internal.add(value);changed=true;}}
if (changed){trigger(target,'size');}
return wrapper;},deleteAll(values){let deleted=0;for (const value of values){if (internal.delete(value)){deleted++;}}
if (deleted>0){trigger(target,'size');}
return deleted;},has(value){track(target,'size');return internal.has(value);},clear(){if (internal.size>0){internal.clear();trigger(target,'size');}},get size(){track(target,'size');return internal.size;},forEach(callback,thisArg){track(target,'size');internal.forEach(callback,thisArg);},*[Symbol.iterator](){track(target,'size');yield*internal;},*keys(){track(target,'size');yield*internal.keys();},*values(){track(target,'size');yield*internal.values();},*entries(){track(target,'size');yield*internal.entries();},get[Symbol.toStringTag](){return'ReactiveSet';}};return wrapper;}
function reactiveMap(initial){const internal=new Map(initial);const target={};const wrapper={set(key,value){const hadKey=internal.has(key);const oldValue=internal.get(key);internal.set(key,value);if (!hadKey||oldValue!==value){trigger(target,'size');}
return wrapper;},get(key){track(target,'size');return internal.get(key);},delete(key){const had=internal.has(key);if (had){internal.delete(key);trigger(target,'size');}
return had;},setAll(entries){let changed=false;for (const[key,value]of entries){const hadKey=internal.has(key);const oldValue=internal.get(key);internal.set(key,value);if (!hadKey||oldValue!==value){changed=true;}}
if (changed){trigger(target,'size');}
return wrapper;},deleteAll(keys){let deleted=0;for (const key of keys){if (internal.delete(key)){deleted++;}}
if (deleted>0){trigger(target,'size');}
return deleted;},has(key){track(target,'size');return internal.has(key);},clear(){if (internal.size>0){internal.clear();trigger(target,'size');}},get size(){track(target,'size');return internal.size;},forEach(callback,thisArg){track(target,'size');internal.forEach(callback,thisArg);},*[Symbol.iterator](){track(target,'size');yield*internal;},*keys(){track(target,'size');yield*internal.keys();},*values(){track(target,'size');yield*internal.values();},*entries(){track(target,'size');yield*internal.entries();},get[Symbol.toStringTag](){return'ReactiveMap';}};return wrapper;}
function isReactiveCollection(value){return value&&typeof value==='object'&&value[Symbol.toStringTag]&&(value[Symbol.toStringTag]==='ReactiveSet'||value[Symbol.toStringTag]==='ReactiveMap');}
let constructionTarget=null;class Component{constructor(){if (!constructionTarget){throw new Error('Component classes cannot be instantiated directly. Register the class with '+"defineComponent('tag-name', MyComponent) and create elements via the DOM.");}
const target=constructionTarget;constructionTarget=null;return target;}
mounted(){}
unmounted(){}
afterRender(){}
propsChanged(){}}
function constructInstance(element,UserClass){const previous=constructionTarget;constructionTarget=element;try{new UserClass(element.props);}finally{constructionTarget=previous;}}
const LIFECYCLE_HOOKS=new Set(['template','mounted','unmounted','afterRender','propsChanged','renderError']);function classToOptions(UserClass){if (typeof UserClass!=='function'||!(UserClass.prototype instanceof Component)){throw new Error('[defineComponent] Class components must extend Component (imported from the framework)');}
const chain=[];for (let C=UserClass;C&&C!==Component;C=Object.getPrototypeOf(C)){chain.unshift(C);}
const options={_class:UserClass};const methods={};const computed={};for (const C of chain){if (Object.prototype.hasOwnProperty.call(C,'props')){options.props=Object.assign({},options.props,C.props);}
if (Object.prototype.hasOwnProperty.call(C,'stores')){options.stores=Object.assign({},options.stores,C.stores);}
if (Object.prototype.hasOwnProperty.call(C,'styles')&&C.styles){options.styles=options.styles?options.styles+'\n'+C.styles:C.styles;}
for (const key of Object.getOwnPropertyNames(C.prototype)){if (key==='constructor') continue;const desc=Object.getOwnPropertyDescriptor(C.prototype,key);if (desc.get){if (desc.set){console.warn(`[${UserClass.name}] Setter for "${key}" is ignored - computed properties are read-only`);}
computed[key]=desc.get;delete methods[key];continue;}
if (typeof desc.value!=='function') continue;if (key==='data'){console.warn(`[${UserClass.name}] data() is not a lifecycle hook on class components - `+'it is kept as a plain method; initialize this.state in the constructor or as a class field');}
if (LIFECYCLE_HOOKS.has(key)){options[key]=desc.value;continue;}
methods[key]=desc.value;delete computed[key];}}
if (Object.keys(methods).length>0) options.methods=methods;if (Object.keys(computed).length>0) options.computed=computed;return options;}
function createTask(fn){const status=reactive({pending:false,error:null});let controller=null;let runId=0;let disposed=false;async function run(...args){if (disposed) return undefined;if (controller) controller.abort();controller=new AbortController();const signal=controller.signal;const id=++runId;status.pending=true;status.error=null;try{const result=await fn(signal,...args);if (id!==runId||disposed) return undefined;status.pending=false;return result;}catch (err){if (id!==runId||disposed) return undefined;status.error=err;status.pending=false;return undefined;}}
function cancel(){if (controller){controller.abort();controller=null;}
runId++;status.pending=false;}
return{run,cancel,get pending(){return status.pending;},get error(){return status.error;},dispose(){if (disposed) return;disposed=true;cancel();}};}
const DANGEROUS_KEYS=new Set(['__proto__','prototype','constructor','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__']);const SVG_NS='http://www.w3.org/2000/svg';const nullish=(value)=>value==null||value===false;const SVG_TAG_CASE=new Map(['altGlyph','altGlyphDef','altGlyphItem','animateColor','animateMotion','animateTransform','clipPath','feBlend','feColorMatrix','feComponentTransfer','feComposite','feConvolveMatrix','feDiffuseLighting','feDisplacementMap','feDistantLight','feDropShadow','feFlood','feFuncA','feFuncB','feFuncG','feFuncR','feGaussianBlur','feImage','feMerge','feMergeNode','feMorphology','feOffset','fePointLight','feSpecularLighting','feSpotLight','feTile','feTurbulence','foreignObject','glyphRef','linearGradient','radialGradient','textPath'].map(name=>[name.toLowerCase(),name]));const SVG_ATTR_CASE=new Map(['attributeName','attributeType','baseFrequency','baseProfile','calcMode','clipPathUnits','diffuseConstant','edgeMode','filterUnits','glyphRef','gradientTransform','gradientUnits','kernelMatrix','kernelUnitLength','keyPoints','keySplines','keyTimes','lengthAdjust','limitingConeAngle','markerHeight','markerUnits','markerWidth','maskContentUnits','maskUnits','numOctaves','pathLength','patternContentUnits','patternTransform','patternUnits','pointsAtX','pointsAtY','pointsAtZ','preserveAlpha','preserveAspectRatio','primitiveUnits','refX','refY','repeatCount','repeatDur','requiredExtensions','requiredFeatures','specularConstant','specularExponent','spreadMethod','startOffset','stdDeviation','stitchTiles','surfaceScale','systemLanguage','tableValues','targetX','targetY','textLength','viewBox','viewTarget','xChannelSelector','yChannelSelector','zoomAndPan'].map(name=>[name.toLowerCase(),name]));const BOOLEAN_ATTRS=new Set(['disabled','checked','selected','readonly','required','multiple','autofocus','autoplay','controls','loop','muted','open','reversed','hidden','async','defer','ismap','declare','noresize','nowrap','noshade','compact','default','scoped','seamless','sortable','novalidate','formnovalidate','itemscope','inert','allowfullscreen','nomodule','playsinline']);const GLOBAL_BOOLEAN_ATTRS=new Set(['hidden','itemscope','autofocus','inert']);const ENUMERATED_ATTRS={spellcheck:{on:'true',off:'false'},draggable:{on:'true',off:'false'},contenteditable:{on:'true',off:'false'},translate:{on:'yes',off:'no'}};const REFUSED_ATTR_NAMES=new Set(['innerhtml','outerhtml','srcdoc','insertadjacenthtml']);function isRefusedAttr(name,isCustomTag){if (typeof name!=='string') return false;const lname=name.toLowerCase();return REFUSED_ATTR_NAMES.has(lname)||(!isCustomTag&&/^on[a-z]/.test(lname));}
const HANDLERS_WITHOUT_PROPERTY=new Set(['onfocusin','onfocusout','ontouchstart','ontouchend','ontouchmove','ontouchcancel']);function isHandlerAttr(name){const lname=name.toLowerCase();return lname.startsWith('on')&&(lname in HTMLElement.prototype||HANDLERS_WITHOUT_PROPERTY.has(lname));}
function refusedAttrMessage(name){return`[VDX Security] Refused "${name}" from a template - use raw() for trusted HTML, on-* for events`;}
function isBooleanAttr(name,notHtmlElement){if (GLOBAL_BOOLEAN_ATTRS.has(name)) return BOOLEAN_ATTRS.has(name);return!notHtmlElement&&BOOLEAN_ATTRS.has(name);}
function literalAttrValue(name,value,notHtmlElement){return isBooleanAttr(name,notHtmlElement)?true:value;}
function kebabToCamel(name){return name.replace(/-([a-z])/g,m=>m[1].toUpperCase());}
function toKebabCase(name){return name.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());}
function boolProp(value){if (typeof value==='string') return value!=='false';return!!value;}
const STORE_BRAND=Symbol.for('vdx.store');function filterDangerousKeys(obj){if (!obj||typeof obj!=='object') return obj;const filtered={};for (const key of Object.keys(obj)){if (!DANGEROUS_KEYS.has(key)){filtered[key]=obj[key];}else{console.warn(`[VDX Security] Blocked attempt to set dangerous store key: ${key}`);}}
return filtered;}
function subscribeTo(fn,arg){const effect=createEffect(()=>{try{fn(arg);}catch (error){console.error('Error in store subscriber:',error);}});return ()=>effect.dispose();}
const mergeState=(state,next)=>Object.assign(state,filterDangerousKeys(next));function createStore(initial){const hasDangerous=initial&&typeof initial==='object'&&Object.keys(initial).some(k=>DANGEROUS_KEYS.has(k));const state=reactive(hasDangerous?filterDangerousKeys(initial):initial);return{get state(){return state;},subscribe(fn){return subscribeTo(fn,state);},set(newState){mergeState(state,newState);},update(updater){const newState=updater(state);if (newState) mergeState(state,newState);}};}
const STORE_RESERVED_MEMBERS=new Set(['state','subscribe','set','update','dispose']);class Store{constructor(){Object.defineProperty(this,STORE_BRAND,{value:true,enumerable:false,writable:false,configurable:false});const getterDescriptors={};const methodNames=new Set();const chain=[];for (let C=Object.getPrototypeOf(this).constructor;C&&C!==Store&&C.prototype;C=Object.getPrototypeOf(C)){chain.unshift(C);}
for (const C of chain){for (const key of Object.getOwnPropertyNames(C.prototype)){if (key==='constructor') continue;const desc=Object.getOwnPropertyDescriptor(C.prototype,key);if (desc.get){if (desc.set){console.warn(`[${this.constructor.name}] Setter for "${key}" is ignored - `+'computed store getters are read-only');}
getterDescriptors[key]=desc.get;methodNames.delete(key);}else if (typeof desc.value==='function'){methodNames.add(key);delete getterDescriptors[key];}}}
for (const name of methodNames){this[name]=this[name].bind(this);}
Object.defineProperty(this,'_state',{value:null,writable:true,enumerable:false,configurable:true});Object.defineProperty(this,'_getterDescriptors',{value:getterDescriptors,enumerable:false,writable:false,configurable:false});Object.defineProperty(this,'_getterNames',{value:new Set(Object.keys(getterDescriptors)),enumerable:false,writable:false,configurable:false});Object.defineProperty(this,'_methodNames',{value:methodNames,enumerable:false,writable:false,configurable:false});Object.defineProperty(this,'_computeds',{value:{},enumerable:false,writable:false,configurable:false});Object.defineProperty(this,'_disposed',{value:false,enumerable:false,writable:true,configurable:false});}
get state(){return this._state;}
set state(value){if (this._state){Object.assign(this._state,filterDangerousKeys(value));return;}
const filtered=filterDangerousKeys(value||{});this._state=reactive(filtered);for (const key of Object.keys(filtered)){if (STORE_RESERVED_MEMBERS.has(key)||this._methodNames.has(key)||this._getterNames.has(key)||Object.prototype.hasOwnProperty.call(this,key)){throw new Error(`[${this.constructor.name}] state key "${key}" collides with a store member - rename one`);}
Object.defineProperty(this,key,{get(){return this._state[key];},set(v){this._state[key]=v;},enumerable:true,configurable:true});}
for (const[name,getter]of Object.entries(this._getterDescriptors)){let materializing=false;const stub={materialize:()=>{if (materializing||this._disposed) return undefined;materializing=true;let c;try{c=withoutTracking(()=>computed(()=>getter.call(this)));}finally{materializing=false;}
if (c._depCount()===0){c.dispose();c={get:()=>getter.call(this),dispose(){}};}
this._computeds[name]=c;return c;},get:()=>{const c=stub.materialize();return c?c.get():undefined;},dispose(){}};this._computeds[name]=stub;Object.defineProperty(this,name,{get(){return this._disposed?undefined:this._computeds[name].get();},enumerable:false,configurable:true});}}
_checkFieldShadow(){if (this._state===null&&Object.prototype.hasOwnProperty.call(this,'state')){throw new Error(`[${this.constructor.name}] "state" as a class field is not reactive - `+'assign this.state = {...} in the constructor');}}
subscribe(fn){this._checkFieldShadow();if (!this._state){throw new Error(`[${this.constructor.name}] subscribe() called before state `+'initialization - the subscriber could never fire. Assign '+'this.state = {...} in the constructor (after super()) first.');}
return subscribeTo(fn,this);}
set(newState){this._checkFieldShadow();if (!this._state){this.state=newState;return;}
mergeState(this._state,newState);}
update(updater){this._checkFieldShadow();const next=updater(this._state);if (next) mergeState(this._state,next);}
dispose(){this._disposed=true;for (const c of Object.values(this._computeds)){if (c&&c.dispose) c.dispose();}}}
const isHtmlSpace=(ch)=>ch===' '||ch==='\t'||ch==='\n'||ch==='\f'||ch==='\r';const State={TEXT:0,TAG_OPEN:1,TAG_NAME:2,TAG_SPACE:3,ATTR_NAME:4,ATTR_EQ:5,ATTR_VALUE_START:6,ATTR_VALUE:7,END_TAG:8,COMMENT:9,TAG_SELF_CLOSE:10,RAWTEXT:11};const VOID_ELEMENTS=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);const RAW_TEXT_ELEMENTS=new Set(['script','style','textarea','title']);const RCDATA_ELEMENTS=new Set(['textarea','title']);const KNOWN_MODIFIERS=new Set(['prevent','stop','passive','delegate']);const HTML_ENTITIES=new Map();'lt<gt>amp&quot"apos\u0027nbsp\u00a0copy©reg®trade™mdash—ndash–lsquo‘rsquo’ldquo“rdquo”bull•hellip…euro€pound£yen¥cent¢deg°plusmn±times×divide÷frac12½frac14¼frac34¾para¶sect§dagger†Dagger‡laquo«raquo»iexcl¡iquest¿acute´cedil¸macr¯microµmiddot·ordfªordmºsup1¹sup2²sup3³not¬shy\u00adbrvbar¦curren¤larr←uarr↑rarr→darr↓harr↔crarr↵lArr⇐uArr⇑rArr⇒dArr⇓hArr⇔forall∀part∂exist∃empty∅nabla∇isin∈notin∉ni∋prod∏sum∑minus−lowast∗radic√prop∝infin∞ang∠and∧or∨cap∩cup∪int∫there4∴sim∼cong≅asymp≈ne≠equiv≡le≤ge≥sub⊂sup⊃nsub⊄sube⊆supe⊇oplus⊕otimes⊗perp⊥sdot⋅spades♠clubs♣hearts♥diams♦loz◊lceil⌈rceil⌉lfloor⌊rfloor⌋lang〈rang〉ensp\u2002emsp\u2003thinsp\u2009zwnj\u200czwj\u200dlrm\u200erlm\u200f'.replace(/([a-z\d]+)([^a-z\d])/gi,(_,name,ch)=>{HTML_ENTITIES.set(name,ch);return'';});'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho  Sigma Tau Upsilon Phi Chi Psi Omega'.split(' ').forEach((name,i)=>{if (name) HTML_ENTITIES.set(name,String.fromCharCode(913+i));HTML_ENTITIES.set(name?name.toLowerCase():'sigmaf',String.fromCharCode(945+i));});function decodeEntity(entity){if (entity.startsWith('#')&&!entity.startsWith('#x')&&!entity.startsWith('#X')){const code=parseInt(entity.slice(1),10);if (!isNaN(code)&&code>=0&&code<=0x10FFFF){return String.fromCodePoint(code);}
return null;}
if (entity.startsWith('#x')||entity.startsWith('#X')){const code=parseInt(entity.slice(2),16);if (!isNaN(code)&&code>=0&&code<=0x10FFFF){return String.fromCodePoint(code);}
return null;}
return HTML_ENTITIES.get(entity)||null;}
function decodeEntities(str){if (!str.includes('&')) return str;return str.replace(/&([a-zA-Z][a-zA-Z0-9]*|#[0-9]+|#[xX][0-9a-fA-F]+);?/g,(match,entity)=>{if (match.endsWith(';')){const decoded=decodeEntity(entity);return decoded!==null?decoded:match;}
return match;});}
function htmlParse(strings,options={}){const parser=new Parser(strings,options);return parser.parse();}
class Parser{constructor(strings,options={}){this.strings=strings;this.tolerant=!!options.tolerant;this.stringIndex=0;this.pos=0;this.state=State.TEXT;this.textBuffer='';this.tagName='';this.attrName='';this.attrValue='';this.attrQuote='';this.stack=[];this.root={type:'fragment',wrapped:false,children:[]};this.current=this.root;this.rawTextTag='';this.currentElement=null;this.attrHasSlot=false;this.attrSlots=[];this.attrTemplate='';}
peek(){if (this.stringIndex>=this.strings.length) return null;const str=this.strings[this.stringIndex];if (this.pos>=str.length) return null;return str[this.pos];}
consume(){const ch=this.peek();if (ch!==null){this.pos++;}
return ch;}
atStringEnd(){return this.pos>=this.strings[this.stringIndex].length;}
hasSlotAfter(){return this.stringIndex<this.strings.length-1;}
nextString(){this.stringIndex++;this.pos=0;}
peekAt(n){const ch=this.strings[this.stringIndex][this.pos+n];return ch===undefined?null:ch;}
lookAhead(seq){const str=this.strings[this.stringIndex];return str.slice(this.pos,this.pos+seq.length)===seq;}
skip(n){this.pos+=n;}
parse(){while (this.stringIndex<this.strings.length){while (!this.atStringEnd()){this.processChar();}
if (this.hasSlotAfter()){this.handleSlot(this.stringIndex);this.nextString();}else{break;}}
this.flushText();while (this.stack.length>0){this.closeElement();}
return this.root;}
processChar(){const ch=this.peek();switch (this.state){case State.TEXT:this.parseText();break;case State.TAG_OPEN:this.parseTagOpen();break;case State.TAG_NAME:this.parseTagName();break;case State.TAG_SPACE:this.parseTagSpace();break;case State.ATTR_NAME:this.parseAttrName();break;case State.ATTR_EQ:this.parseAttrEq();break;case State.ATTR_VALUE_START:this.parseAttrValueStart();break;case State.ATTR_VALUE:this.parseAttrValue();break;case State.END_TAG:this.parseEndTag();break;case State.COMMENT:this.parseComment();break;case State.TAG_SELF_CLOSE:this.parseTagSelfClose();break;case State.RAWTEXT:this.parseRawText();break;}}
parseRawText(){if (this.peek()==='<'&&this.lookAheadRawTextClose()){this.flushText();this.skip(2);this.rawTextTag='';this.tagName='';this.state=State.END_TAG;}else{this.textBuffer+=this.consume();}}
lookAheadRawTextClose(){const str=this.strings[this.stringIndex];if (str[this.pos+1]!=='/') return false;const tag=this.rawTextTag;const nameEnd=this.pos+2+tag.length;if (str.slice(this.pos+2,nameEnd).toLowerCase()!==tag) return false;const after=str[nameEnd];return after===undefined||after==='>'||after==='/'||isHtmlSpace(after);}
parseText(){const ch=this.peek();if (ch==='<'&&/[^A-Za-z/!?]/.test(this.peekAt(1)??' ')){this.textBuffer+=this.consume();}else if (ch==='<'){this.flushText();this.consume();this.state=State.TAG_OPEN;}else{this.textBuffer+=this.consume();}}
parseTagOpen(){const ch=this.peek();if (ch==='/'){this.consume();this.tagName='';this.state=State.END_TAG;}else if (ch==='!'){if (this.lookAhead('!--')){this.skip(3);this.state=State.COMMENT;}else{while (!this.atStringEnd()&&this.peek()!=='>'){this.consume();}
if (this.peek()==='>') this.consume();this.state=State.TEXT;}}else if (ch==='?'||ch===null){this.textBuffer+='<';this.state=State.TEXT;}else{this.tagName='';this.state=State.TAG_NAME;}}
parseTagName(){const ch=this.peek();if (ch===null||isHtmlSpace(ch)){this.finishTagName();this.state=State.TAG_SPACE;if (ch!==null) this.consume();}else if (ch==='>'){this.finishTagName();this.consume();this.openElement();}else if (ch==='/'){this.finishTagName();this.consume();this.state=State.TAG_SELF_CLOSE;}else{this.tagName+=this.consume();}}
finishTagName(){this.tagName=this.tagName.toLowerCase();this.currentElement={type:'element',tag:this.tagName,attrs:{},events:{},children:[]};}
parseTagSpace(){const ch=this.peek();if (ch===null){return;}else if (isHtmlSpace(ch)){this.consume();}else if (ch==='>'){this.consume();this.openElement();}else if (ch==='/'){this.consume();this.state=State.TAG_SELF_CLOSE;}else{this.attrName='';this.attrValue='';this.attrQuote='';this.attrHasSlot=false;this.attrSlots=[];this.attrTemplate='';this.state=State.ATTR_NAME;}}
parseAttrName(){const ch=this.peek();if (ch===null){return;}else if (ch==='='){this.consume();this.state=State.ATTR_VALUE_START;}else if (isHtmlSpace(ch)){this.consume();this.state=State.ATTR_EQ;}else if (ch==='>'){this.finishAttr(true);this.consume();this.openElement();}else if (ch==='/'){this.finishAttr(true);this.consume();this.state=State.TAG_SELF_CLOSE;}else{this.attrName+=this.consume();}}
parseAttrEq(){const ch=this.peek();if (ch===null){return;}else if (ch==='='){this.consume();this.state=State.ATTR_VALUE_START;}else if (isHtmlSpace(ch)){this.consume();}else if (ch==='>'){this.finishAttr(true);this.consume();this.openElement();}else if (ch==='/'){this.finishAttr(true);this.consume();this.state=State.TAG_SELF_CLOSE;}else{this.finishAttr(true);this.attrName='';this.attrValue='';this.attrHasSlot=false;this.attrSlots=[];this.attrTemplate='';this.state=State.ATTR_NAME;}}
parseAttrValueStart(){const ch=this.peek();if (ch===null){return;}else if (ch==='"'||ch==="'"){this.attrQuote=ch;this.consume();this.state=State.ATTR_VALUE;}else if (isHtmlSpace(ch)){if (this.attrHasSlot){this.finishAttr(false);this.consume();this.state=State.TAG_SPACE;}else{this.consume();}}else if (ch==='>'){this.finishAttr(false);this.consume();this.openElement();}else if (ch==='/'&&this.peekAt(1)==='>'){this.finishAttr(false);this.consume();this.state=State.TAG_SELF_CLOSE;}else{this.attrQuote='';if (ch==='/'&&!this.attrHasSlot) this.attrValue+=this.consume();this.state=State.ATTR_VALUE;}}
parseAttrValue(){const ch=this.peek();if (ch===null){return;}
if (this.attrQuote){if (ch===this.attrQuote){this.consume();this.finishAttr(false);this.state=State.TAG_SPACE;}else{this.attrValue+=this.consume();}}else{if (isHtmlSpace(ch)){this.finishAttr(false);this.consume();this.state=State.TAG_SPACE;}else if (ch==='>'){this.finishAttr(false);this.consume();this.openElement();}else if (ch==='/'&&this.peekAt(1)==='>'){this.finishAttr(false);this.consume();this.state=State.TAG_SELF_CLOSE;}else{this.attrValue+=this.consume();}}}
parseTagSelfClose(){const ch=this.peek();if (ch==='>'){this.consume();this.openElement(true);}else if (ch===null){return;}else{this.state=State.TAG_SPACE;}}
parseEndTag(){const ch=this.peek();if (ch==='>'){this.consume();this.closeElementByName(this.tagName.toLowerCase());this.tagName='';this.state=State.TEXT;}else if (ch===null){return;}else if (isHtmlSpace(ch)){this.consume();}else{this.tagName+=this.consume();}}
parseComment(){if (this.lookAhead('-->')){this.skip(3);this.state=State.TEXT;}else{this.consume();}}
handleSlot(slotIndex){switch (this.state){case State.TEXT:this.flushText();this.current.children.push({type:'text',slot:slotIndex,context:'content'});break;case State.RAWTEXT:if (this.rawTextTag==='script'){if (typeof console!=='undefined'){console.warn('[html] Ignored a ${...} value inside <script> - script content cannot be interpolated');}}else{this.flushText();this.current.children.push({type:'text',slot:slotIndex,context:'content'});}
break;case State.ATTR_VALUE:case State.ATTR_VALUE_START:this.attrHasSlot=true;this.attrSlots.push(slotIndex);this.attrTemplate+=decodeEntities(this.attrValue)+`\x00${slotIndex}\x00`;this.attrValue='';break;case State.TAG_SPACE:case State.ATTR_EQ:if (!this.tolerant){const at=this.attrName?`after the bare attribute '${this.attrName}' - write ${this.attrName}="\${value}"`:'where an attribute name was expected - interpolated values cannot spread attributes';throw new Error(`[VDX] a \${...} value ${at} (on <${this.currentElement?this.currentElement.tag:'?'}>)`);}
if (this.attrName){this.attrHasSlot=true;this.attrSlots.push(slotIndex);this.attrTemplate=`\x00${slotIndex}\x00`;this.finishAttr(false);this.state=State.TAG_SPACE;}
break;case State.TAG_NAME:if (typeof console!=='undefined'){console.warn('[html] Ignored a ${...} value inside a tag name - dynamic tag names are not supported');}
break;case State.ATTR_NAME:if (typeof console!=='undefined'){console.warn('[html] Ignored a ${...} value inside an attribute name - dynamic attribute names are not supported');}
break;default:if (typeof console!=='undefined'){console.warn('[html] Ignored a ${...} value in an unsupported position (comment or end tag)');}
break;}}
finishAttr(isBoolean){if (!this.attrName||!this.currentElement) return;const name=this.attrName;const nameLower=name.toLowerCase();const sigil=name[0];if (!this.tolerant&&(sigil==='.'||sigil==='?'||sigil==='@'||sigil===':')){const bare=name.slice(1);const hints={'?':`VDX derives booleans from a plain attribute's value - write ${bare}="\${cond}"`,'@':`VDX uses on-* for events - write on-${bare}="\${handler}"`,'.':`VDX has no property binding - pass it as a plain prop/attribute: ${bare}="\${value}"`,':':`VDX binds plain attributes directly - write ${bare}="\${value}"`};throw new Error(`'${name}' is not a valid attribute name (on <${this.currentElement.tag}>). `+`'${sigil}' is lit-html/Vue binding syntax, which VDX does not use: ${hints[sigil]}.`);}
let value=decodeEntities(this.attrValue);if (nameLower==='x-model'){if (this.attrHasSlot){if (!this.tolerant) throw new Error('[VDX] x-model takes a literal state path (x-model="name" or "form.email"), not ${...}: '+'bind a row with value="${...}" and an on-input/on-change handler instead');value=this.attrTemplate+value;}
this.currentElement._pendingXModel=value;}else if (nameLower==='ref'){this.currentElement.attrs['__ref__']={refName:value};}else if (nameLower.startsWith('on-')){this.handleEvent(name,value);}else{this.handleRegularAttr(name,value,isBoolean);}
this.attrName='';this.attrValue='';this.attrQuote='';this.attrHasSlot=false;this.attrSlots=[];this.attrTemplate='';}
handleXModel(el,value){const isCustomElement=el.tag.includes('-');const typeAttr=el.attrs['type'];const inputType=typeAttr?typeAttr.value:null;let eventName='change';let eventDef;if (isCustomElement){el.attrs['value']={xModel:value,context:'x-model-value'};eventDef={xModel:value,modifier:null,customElement:true};}else if (inputType==='checkbox'){el.attrs['checked']={xModel:value,context:'x-model-checked'};eventDef={xModel:value,modifier:null};}else if (inputType==='radio'){const valueAttr=el.attrs['value'];const radioValue=valueAttr?.value;const radioValueDef=valueAttr&&radioValue===undefined?valueAttr:undefined;el.attrs['checked']={xModel:value,radioValue,radioValueDef,context:'x-model-radio'};eventDef={xModel:value,modifier:null};}else if (inputType==='file'){eventDef={xModel:value,modifier:null};}else{el.attrs['value']={xModel:value,context:'x-model-value'};eventName='input';eventDef={xModel:value,modifier:null};}
const existing=el.events[eventName];if (existing){let tail=existing;while (tail._chainWith) tail=tail._chainWith;tail._chainWith=eventDef;}else{el.events[eventName]=eventDef;}}
handleEvent(name,value){value=value.trim();const fullEventName=name.substring(3);let eventName;const modifiers=[];if (fullEventName==='click-outside'){eventName='clickoutside';}else{const parts=fullEventName.split('-');while (parts.length>1&&KNOWN_MODIFIERS.has(parts[parts.length-1])){modifiers.unshift(parts.pop());}
eventName=parts.join('-');}
let eventDef;if (this.attrHasSlot&&this.attrSlots.length===1&&!value){eventDef={slot:this.attrSlots[0],modifiers};}else{eventDef={method:value,modifiers};}
if (this.currentElement.events[eventName]){eventDef._chainWith=this.currentElement.events[eventName];}
this.currentElement.events[eventName]=eventDef;}
handleRegularAttr(name,value,isBoolean){const tag=this.currentElement.tag;const isCustomElement=tag.includes('-');const lname=name.toLowerCase();let context='attribute';if (lname==='href'||lname==='src'||lname==='action'){context='url';}else if (lname==='style'||lname==='srcdoc'){context='dangerous';}else if (isCustomElement){context='custom-element-attr';}
if (this.attrHasSlot){if (this.attrSlots.length===1&&(this.attrTemplate===`\x00${this.attrSlots[0]}\x00`||!this.attrTemplate)&&!(value&&/[^ \t\n\f\r]/.test(value))){this.currentElement.attrs[name]={slot:this.attrSlots[0],context,attrName:name};}else{let template=this.attrTemplate+value;this.currentElement.attrs[name]={slots:this.attrSlots,context,attrName:name,template};}}else if (isBoolean){this.currentElement.attrs[name]={value:''};}else{this.currentElement.attrs[name]={value};}}
openElement(selfClosing=false){if (!this.currentElement){this.state=State.TEXT;return;}
const el=this.currentElement;if (el._pendingXModel!==undefined){const xModelValue=el._pendingXModel;delete el._pendingXModel;this.handleXModel(el,xModelValue);}
const isVoid=VOID_ELEMENTS.has(el.tag)||selfClosing;this.current.children.push(el);if (!isVoid){this.stack.push(this.current);this.current=el;}
if (!isVoid&&RAW_TEXT_ELEMENTS.has(el.tag)){this.rawTextTag=el.tag;this.state=State.RAWTEXT;}else{this.state=State.TEXT;}
this.currentElement=null;}
closeElement(){if (this.stack.length>0){this.current=this.stack.pop();}}
closeElementByName(tagName){let found=-1;if (this.current.type==='element'&&this.current.tag===tagName){this.closeElement();return;}
for (let i=this.stack.length-1;i>=0;i--){const el=this.stack[i];if (el.type==='element'&&el.tag===tagName){found=i;break;}}
if (found>=0){while (this.stack.length>found){this.closeElement();}
this.closeElement();}}
flushText(){if (this.textBuffer){if (this.state===State.RAWTEXT){const text=RCDATA_ELEMENTS.has(this.rawTextTag)?decodeEntities(this.textBuffer):this.textBuffer;if (text){this.current.children.push({type:'text',value:text});}
this.textBuffer='';return;}
let text=decodeEntities(this.textBuffer);if (/^[ \t\n\f\r]+$/.test(text)){if (this.current.children.length>0||text.includes('\n')){text=' ';}else{text='';}}
if (text){this.current.children.push({type:'text',value:text});}
this.textBuffer='';}}}
let templateCache=new WeakMap();let templateCacheCount=0;function compileTemplate(strings){const DEBUG=typeof window!=='undefined'&&window.__TEMPLATE_DEBUG__;const cached=templateCache.get(strings);if (cached){if (DEBUG) console.log('[TEMPLATE] cache HIT',{stringsId:strings[0]?.slice(0,50)});return cached;}
if (DEBUG) console.log('[TEMPLATE] cache MISS - compiling',{stringsId:strings[0]?.slice(0,50),strings:[...strings]});const parsed=htmlParse(strings);const compiled=buildOpTree(parsed);compiled._statics=strings;if (Array.isArray(compiled.children)){for (let i=0;i<compiled.children.length;i++){const child=compiled.children[i];if (child&&typeof child==='object'){child._statics=strings;child._staticsIndex=i;}}}
templateCache.set(strings,compiled);templateCacheCount++;return compiled;}
const isScriptTag=(tag)=>/^(?:[^:]*:)?script$/.test(tag);let buildStatic=null;function setStaticBuilder(fn){buildStatic=fn;}
function buildOpTree(node,inStatic=false){if (!node) return null;if (node.type==='element'&&isScriptTag(node.tag)){console.warn('[template] Removed a <script> element - scripts are not allowed in component templates');return null;}
if (!inStatic&&isFullyStatic(node)){const src=buildOpTree(node,true);let dom;return{op:OP.STATIC,get template(){return dom!==undefined?dom:(dom=buildStatic(src));},type:'fragment',children:[],isStatic:true};}
if (node.type==='text'){if (node.slot!==undefined){return{op:OP.SLOT,index:node.slot,context:node.context||'content',type:'text'};}
return{op:OP.TEXT,value:node.value,type:'text',isStatic:true};}
if (node.type==='fragment'){const children=(node.children||[]).map(child=>buildOpTree(child,inStatic)).filter(Boolean);return{op:OP.FRAGMENT,children,wrapped:node.wrapped,fromEach:node.fromEach,key:node.key,type:'fragment',isStatic:children.every(c=>c.isStatic)};}
if (node.type==='element'){const isCustomTag=node.tag.includes('-');const staticProps={};const dynamicProps=[];for (const[name,attrDef]of Object.entries(node.attrs||{})){if (attrDef.value!==undefined&&attrDef.slot===undefined&&attrDef.slots===undefined&&attrDef.xModel===undefined&&attrDef.refName===undefined){staticProps[name]=attrDef.value;}else{dynamicProps.push({name,def:attrDef});}}
const events=[];for (const[eventName,eventDef]of Object.entries(node.events||{})){events.push({name:eventName,def:eventDef});}
const children=(node.children||[]).map(child=>buildOpTree(child,inStatic)).filter(Boolean);return{op:OP.ELEMENT,tag:node.tag,staticProps,dynamicProps,events,children,isCustomTag,key:node.key,type:'element',isStatic:dynamicProps.length===0&&events.length===0&&children.every(c=>c.isStatic)};}
return null;}
function isFullyStatic(node,inSvg=false){if (!node) return true;if (node.type==='text'){return node.slot===undefined;}
if (node.type==='fragment'){return (node.children||[]).every(c=>isFullyStatic(c,inSvg));}
if (node.type==='element'){if (isScriptTag(node.tag)){return false;}
if (!inSvg&&node.tag.includes('-')){return false;}
if (node.attrs&&node.attrs.slot){return false;}
for (const attrDef of Object.values(node.attrs||{})){if (attrDef.slot!==undefined||attrDef.slots!==undefined||attrDef.xModel!==undefined||attrDef.refName!==undefined){return false;}}
if (Object.keys(node.events||{}).length>0){return false;}
const svg=inSvg||node.tag==='svg';return (node.children||[]).every(c=>isFullyStatic(c,svg));}
return true;}
function clearTemplateCache(){templateCache=new WeakMap();templateCacheCount=0;}
function pruneTemplateCache(){}
function getTemplateCacheSize(){return templateCacheCount;}
const templateCompiler={compileTemplate:compileTemplate,setStaticBuilder:setStaticBuilder,clearTemplateCache:clearTemplateCache,pruneTemplateCache:pruneTemplateCache,getTemplateCacheSize:getTemplateCacheSize};function isSameCompiled(a,b){return a===b||!!(a&&b&&a._statics&&a._statics===b._statics);}
const OP={STATIC:0,SLOT:1,TEXT:2,ELEMENT:3,FRAGMENT:4,};function normalizeInput(input){if (input==null) return'';let str=String(input);str=str.replace(/\x00/g,'');str=str.replace(/^\uFEFF/,'');if (typeof str.normalize==='function'){str=str.normalize('NFC');}
str=str.replace(/[\uFDD0-\uFDEF\uFFFE\uFFFF]/g,'');str=str.replace(/[\x00-\x08\x0B-\x0C\x0E-\x1F]/g,'');return str;}
const BLOCKED_URL='about:blank';function sanitizeUrl(url){const normalized=normalizeInput(url);const cleaned=normalized.replace(/\s/g,'');const schemeMatch=cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*?):/);if (!schemeMatch){return normalized;}
const scheme=schemeMatch[1].toLowerCase();if (scheme==='data'){const mimeMatch=cleaned.match(/^data:([^;,]*)[;,]/i);const mime=(mimeMatch?.[1]||'').toLowerCase();if (/^(image\/(?!svg)|audio\/|video\/|font\/)/.test(mime)&&!mime.endsWith('+xml')){return normalized;}
console.warn('[VDX Security] Blocked data: URL with unsafe media type:',url);return BLOCKED_URL;}
const safeSchemes=['http','https','mailto','tel','sms','ftp','ftps','blob'];if (!safeSchemes.includes(scheme)){console.warn('[VDX Security] Blocked dangerous URL scheme:',url);return BLOCKED_URL;}
return normalized;}
function html(strings,...values){const{compileTemplate}=html._compiler;const compiled=compileTemplate(strings);return{[HTML_MARKER]:true,_compiled:compiled,_values:values,toString(){return'';}};}
function raw(htmlString){return{[RAW_MARKER]:true,toString(){return htmlString;}};}
const EMPTY_COMPILED={op:OP.STATIC,template:null,type:'fragment',wrapped:false,children:[]};const EMPTY_WHEN_RESULT={[HTML_MARKER]:true,_compiled:EMPTY_COMPILED,toString(){return'';}};function resolveWhen(value,at=null){while (isWhen(value)){const branch=value._condition?value._thenValue:value._elseValue;if (at) at.path+=value._condition?'a':'b';value=typeof branch==='function'?branch():branch;if (value==null||value===false) return EMPTY_WHEN_RESULT;}
return value;}
function when(condition,thenValue,elseValue=null){const result=condition?thenValue:elseValue;if (typeof thenValue==='function'||typeof elseValue==='function'||isHtml(result)){return{[WHEN_MARKER]:true,[HTML_MARKER]:true,_condition:!!condition,_thenValue:thenValue,_elseValue:elseValue,_compiled:{op:OP.SLOT,type:'when'},toString(){return'[when]';}};}
if (result==null||result===false){return EMPTY_WHEN_RESULT;}
return result;}
const CONTAIN_COMPILED=Object.freeze({op:OP.SLOT,type:'contain',isContain:true});function contain(renderFn){if (typeof renderFn!=='function'){console.warn('[contain] Expected a function, got:',typeof renderFn);return renderFn;}
return{[CONTAIN_MARKER]:true,[HTML_MARKER]:true,_renderFn:renderFn,_compiled:CONTAIN_COMPILED,toString(){return'[contain]';}};}
function describeItemResult(result){if (Array.isArray(result)) return'an array (use a nested each())';if (isRaw(result)) return'a raw() value';if (typeof result==='function') return'a function (call it, or use when() for a branch)';if (typeof result==='object') return'an object';let preview;try{preview=String(result);}catch{return`a ${typeof result}`;}
if (preview.length>30) preview=preview.slice(0,30)+'…';return`a ${typeof result} (${preview})`;}
function toKeyedChild(result,key){const at={path:''};result=resolveWhen(result,at);if (isContain(result)||isMemoEach(result)){const name=isContain(result)?'contain':'memoEach';throw new Error(`${name}() cannot be a list item template on its own (it needs a slot to own its state): `+'item => html`<li>${'+name+'(...)}</li>`');}
if (result==null||result===false) return null;if (!isHtml(result)||!result._compiled){throw new Error('A list item template must return an html`` template, got '+describeItemResult(result)+' (it would render nothing): item => html`${value}`');}
const child=result._compiled;const childValues=result._values;if (child.type==='text'&&child.value&&/^[ \t\n\f\r]*$/.test(child.value)){return null;}
if (child.type==='fragment'&&!child.wrapped&&child.children.length===1&&child.children[0].type==='element'){const element=child.children[0];return{...element,key,_branch:at.path,_itemValues:childValues,_src:element._src||element};}
return{...child,key,_branch:at.path,_itemValues:childValues,_src:child._src||child};}
function each(array,mapFn,keyFn=null,options=null){if (!array||!Array.isArray(array)){return EMPTY_WHEN_RESULT;}
const compiledChildren=[];for (let index=0;index<array.length;index++){const child=toKeyedChild(mapFn(array[index],index),keyFn?keyFn(array[index],index):index);if (child) compiledChildren.push(child);}
return{[HTML_MARKER]:true,_compiled:{op:OP.FRAGMENT,type:'fragment',wrapped:false,fromEach:true,hasExplicitKeys:!!keyFn,onReorder:(options&&options.onReorder)||null,children:compiledChildren},toString(){return'';}};}
function createMemoCache(){return new Map();}
const MEMO_EACH_COMPILED=Object.freeze({op:OP.SLOT,type:'memoEach'});function memoEach(array,mapFn,keyFn,options){if (!array||!Array.isArray(array)){return EMPTY_WHEN_RESULT;}
if (!keyFn){return each(array,mapFn,null);}
let cache=null;let trustKey=false;let deps=null;let onReorder=null;let memo=null;if (options){if (options instanceof Map||options?.itemCache){cache=options;}else if (typeof options==='object'){cache=options.cache||null;trustKey=options.trustKey||false;deps=options.deps||null;memo=options.memo||null;onReorder=options.onReorder||null;}}
void array.length;return{[MEMO_EACH_MARKER]:true,[HTML_MARKER]:true,_array:array,_mapFn:mapFn,_keyFn:keyFn,_explicitCache:cache,_trustKey:trustKey,_deps:deps,_onReorder:onReorder,_memo:memo,_compiled:MEMO_EACH_COMPILED,toString(){return'[memoEach]';}};}
function awaitThen(promiseOrValue,thenFn,pendingContent,catchFn=null){return html`
<x-await-then promise="${promiseOrValue}" then-fn="${thenFn}" pending="${pendingContent}" catch="${catchFn}">
</x-await-then>
`;}
html._compiler=templateCompiler;html.contain=contain;const DANGEROUS_CSS=/expression\s*\(|javascript\s*:|@import\b|behavior\s*:|-moz-binding\s*:/i;const stylesByElement=new WeakMap();const STRING_STYLE=Symbol('vdx:string-style');function isOwnElementProp(el,name){if (Object.prototype.hasOwnProperty.call(el,name)) return true;let proto=Object.getPrototypeOf(el);while (proto&&proto!==HTMLElement.prototype&&proto!==Element.prototype){if (Object.prototype.hasOwnProperty.call(proto,name)) return true;proto=Object.getPrototypeOf(proto);}
return false;}
function applyAriaAttr(el,name,value){if (value==null){el.removeAttribute(name);}else{el.setAttribute(name,String(value));}}
function applyEnumeratedAttr(el,name,value){const vocabulary=ENUMERATED_ATTRS[name.toLowerCase()];if (value==null){el.removeAttribute(name);}else if (typeof value==='string'){el.setAttribute(name,value);}else{el.setAttribute(name,value?vocabulary.on:vocabulary.off);}}
function applyClassAttr(el,name,value){if (nullish(value)){el.removeAttribute(name);return;}
el.setAttribute('class',value);}
function applyStyleAttr(el,name,value){if (nullish(value)){el.getAttribute('style');el.removeAttribute('style');return;}
if (typeof value==='object'){const previous=stylesByElement.get(el);if (previous===STRING_STYLE){el.style.cssText='';}else if (previous){for (const key of previous){if (!(key in value)) el.style[key]='';}}
stylesByElement.set(el,Object.keys(value));Object.assign(el.style,value);}else if (DANGEROUS_CSS.test(String(value))){el.style.cssText='';stylesByElement.set(el,STRING_STYLE);if (typeof console!=='undefined'){console.warn('[VDX Security] Refused a style value containing a dangerous CSS '+'construct (expression()/javascript:/@import/behavior). Use object-form styles.');}}else{el.style.cssText=value;stylesByElement.set(el,STRING_STYLE);}}
function applyDataAttr(el,name,value){if (nullish(value)||typeof value==='object'||typeof value==='function'||typeof value==='symbol'){el.removeAttribute(name);}else{el.setAttribute(name,value===true?'':String(value));}}
function writeBooleanAttr(el,name,on,setIdl=true){if (setIdl&&name in el) el[name]=on;if (on){el.setAttribute(name,'');}else{el.removeAttribute(name);}}
function applyGlobalBooleanAttr(el,name,value){writeBooleanAttr(el,name,!!value,!isOwnElementProp(el,name));}
function hostAppliedRule(el,name){const lname=name.toLowerCase();if (name.startsWith('aria-')) return applyAriaAttr;if (ENUMERATED_ATTRS[lname]&&el.namespaceURI!==SVG_NS) return applyEnumeratedAttr;if (name==='class'||name==='className') return applyClassAttr;if (lname==='style') return applyStyleAttr;if (GLOBAL_BOOLEAN_ATTRS.has(name)&&BOOLEAN_ATTRS.has(name)) return applyGlobalBooleanAttr;if (name.startsWith('data-')) return applyDataAttr;return null;}
const URL_ATTR_TAGS={formaction:new Set(['BUTTON','INPUT']),data:new Set(['OBJECT','EMBED'])};const ANIMATION_VALUES=new Set(['to','from','by','values']);function sanitizeUrlAttr(el,lname,value){if (typeof lname!=='string'||value==null||typeof value==='boolean') return value;if (ANIMATION_VALUES.has(lname)&&el.namespaceURI===SVG_NS&&/^(set|animate)/.test(el.localName)&&String(value).split(';').some(v=>/^(javascript|vbscript):/i.test(v.replace(/[\x00-\x20]/g,'')))){console.warn('[VDX Security] Blocked a script URL in an SVG animation:',value);return'about:blank';}
const urlTags=URL_ATTR_TAGS[lname];const isSvgLink=lname==='xlink:href'&&el.namespaceURI===SVG_NS;if ((urlTags&&urlTags.has(el.tagName))||isSvgLink){return sanitizeUrl(String(value))||'';}
return value;}
function writeLiteralAttr(el,name,value,isSvg){if (isRefusedAttr(name,false)){if (typeof console!=='undefined') console.warn(refusedAttrMessage(name));return;}
value=sanitizeUrlAttr(el,name.toLowerCase(),value);if (name==='class'){el.setAttribute('class',value);}else if (name==='for'&&!isSvg){el.htmlFor=value;}else if (!isSvg&&isBooleanAttr(name,false)){el[name]=true;el.setAttribute(name,'');}else if (value!=null&&value!==false){el.setAttribute(name,String(value));}}
const HAS_MOVE_BEFORE=typeof Element!=='undefined'&&typeof Element.prototype.moveBefore==='function';let forceMoveFallback=false;function setForceMoveFallback(v){forceMoveFallback=!!v;}
function usesMoveBefore(){return HAS_MOVE_BEFORE&&!forceMoveFallback;}
function moveNode(node,parent,before=null){if (!node.isConnected||!parent.isConnected||parent.ownerDocument!==node.ownerDocument){parent.insertBefore(node,before);return;}
if (HAS_MOVE_BEFORE&&!forceMoveFallback){try{parent.moveBefore(node,before);return;}catch (_){}}
const doc=node.ownerDocument;const active=doc.activeElement;const hadFocus=active&&active!==doc.body&&node.contains(active);parent.insertBefore(node,before);if (hadFocus&&doc.activeElement!==active&&active.isConnected){active.focus({preventScroll:true});}}
function moveNodeAfter(ref,node){moveNode(node,ref.parentNode,ref.nextSibling);}
const pending=new WeakMap();function recordPendingProp(el,name,value){let map=pending.get(el);if (!map) pending.set(el,map=new Map());map.set(name,value);}
function takePendingProps(el){const map=pending.get(el);if (map) pending.delete(el);return map;}
const pendingAttrUpdates=new Map();const commitPasses=[];const appliedFormValues=new WeakMap();const boundTextValues=new WeakMap();function isRule1Field(el){return el.tagName==='TEXTAREA'||(el.tagName==='INPUT'&&el.type!=='checkbox'&&el.type!=='radio'&&el.type!=='range');}
const boundSelectValues=new WeakMap();const reappliedSelectValue=(v)=>!nullish(v)&&v!=='';function applySelectValue(el,value){let b=boundSelectValues.get(el);if (!b){b={value};boundSelectValues.set(el,b);if (typeof MutationObserver!=='undefined'){new MutationObserver(()=>{if (reappliedSelectValue(b.value)&&el.value!==String(b.value)){el.value=b.value;}}).observe(el,{childList:true,subtree:true,attributes:true,attributeFilter:['value']});}}
b.value=value;if (nullish(value)){el.removeAttribute('value');if (appliedFormValues.get(el)){if (el.value!=='') el.value='';appliedFormValues.delete(el);}
return;}
if (el.value!==String(value)) el.value=value;appliedFormValues.set(el,true);}
function textBindingChanged(el,value){if (boundTextValues.has(el)&&Object.is(boundTextValues.get(el),value)) return false;boundTextValues.set(el,value);return true;}
let isDeferringUpdates=false;let domCommitScheduled=false;let sentUp=new WeakMap();const nextPass=new Map();function applyPendingDOMUpdates(){while (pendingAttrUpdates.size>0){const pass=new Map(pendingAttrUpdates);pendingAttrUpdates.clear();commitPasses.push(pass);try{const epoch=getStopEpoch();for (const[el,attrs]of pass) applyElementWrites(el,attrs,epoch);}finally{commitPasses.pop();}}
if (commitPasses.length>0) return;for (const[el,w]of nextPass){let attrs=pendingAttrUpdates.get(el);if (!attrs) pendingAttrUpdates.set(el,attrs=new Map());if (!attrs.has('value')) attrs.set('value',w);}
nextPass.clear();}
function applyElementWrites(el,attrs,epoch){const batch=attrs.size>1&&typeof el._beginPropBatch==='function'&&el._beginPropBatch();for (const[name,{value,isCustomTag,owner}]of attrs){attrs.delete(name);if (owner&&owner._disposed) continue;if (name==='value'&&sentUp.has(el)){const sent=sentUp.get(el);sentUp.delete(el);if (!Object.is(sent,value)){nextPass.set(el,{value,isCustomTag,owner});try{applyAttributeDirect(el,name,sent,isCustomTag);}catch (e){reportUpdateError(e);}
continue;}}
if (name==='value') nextPass.delete(el);try{applyAttributeDirect(el,name,value,isCustomTag);}catch (e){reportUpdateError(e);}}
if (batch) try{el._endPropBatch(epoch);}catch (e){reportUpdateError(e);}}
function commitFrame(){try{getFrameFlush()();}finally{domCommitScheduled=false;}}
const settleQueue=[];let settleHead=0,settleRunning=false,seqCounter=0,effectFlushes=0;const nextWriteSeq=()=>++seqCounter;const SETTLE_ALL={done:false};function afterCommit(fn,el,cancel){const job={fn,el,cancel,flush:isFlushingEffects()||hasPendingEffects()?effectFlushes+1:0,depth:getRunDepth()+1,counts:settleHead>=settleQueue.length};settleQueue.push(job);if (el) el._mountJob=job;queueMicrotask(()=>runUpTo(job));return job;}
const settleJobs={_loopName:'the settle queue',_jobs:true};function runJob(job){const verdict=loopBreaker.trigger(settleJobs,job.depth,job.counts);if (verdict===LOOP_DEFER) return false;job.done=true;const el=job.el;if (el&&el._mountJob===job) el._mountJob=null;if (verdict){if (job.cancel) try{job.cancel();}catch (e){throwLater(e);}
return true;}
try{atRunDepth(job.depth,()=>withoutTracking(job.fn));}catch (e){throwLater(e);}
return true;}
function retireSettleQueue(){for (let i=settleHead;i<settleQueue.length;i++){const job=settleQueue[i];if (job.done) continue;job.done=true;if (job.el&&job.el._mountJob===job) job.el._mountJob=null;if (job.cancel) try{job.cancel();}catch (e){throwLater(e);}}
settleQueue.length=0;settleHead=0;}
const queueFree=()=>!settleRunning&&!isFlushingEffects()&&commitPasses.length===0;function runSettleQueue(until,settling){if (!queueFree()) return false;settleRunning=true;let ran=false,held=false;try{while (settleHead<settleQueue.length&&!until.done){const job=settleQueue[settleHead];if (!job.done&&settling&&(pendingAttrUpdates.size>0||(job.flush>effectFlushes&&hasPendingEffects()))) break;settleHead++;if (job.done) continue;if (!runJob(job)){settleHead--;held=true;break;}
ran=true;}}finally{settleRunning=false;if (settleHead>=settleQueue.length){settleQueue.length=0;settleHead=0;}
else if (held&&settleHead>0){settleQueue.splice(0,settleHead);settleHead=0;}}
return ran;}
function settlePending(until){if (!until||!queueFree()) return false;return until===SETTLE_ALL?settleHead<settleQueue.length:!until.done;}
function runUpTo(job){if (job.done||!queueFree()||isDeferred()) return;if (pendingAttrUpdates.size>0) getFrameFlush()(job);else runSettleQueue(job,false);}
function deferDelivery(el,changes){const q=el._early||(el._early=[]);const epoch=getStopEpoch();for (const[name,value,old]of changes) q.push([name,value,old,el._pchg[name],epoch]);}
function beginDeferredUpdates(){isDeferringUpdates=true;}
function commitDeferredUpdates(){isDeferringUpdates=false;effectFlushes++;requestFrameCommit();}
function requestFrameCommit(){if (pendingAttrUpdates.size>0&&!domCommitScheduled){domCommitScheduled=true;queueMicrotask(commitFrame);}}
function hasPendingDOMUpdates(until){return pendingAttrUpdates.size>0||settlePending(until);}
const toComponent=(attrs)=>{for (const w of attrs.values()) return w.isCustomTag;return false;};function dropPendingDOMUpdates(){for (const[el,attrs]of pendingAttrUpdates) if (toComponent(attrs)) pendingAttrUpdates.delete(el);for (const pass of commitPasses){for (const[el,attrs]of pass) if (toComponent(attrs)){attrs.clear();pass.delete(el);}}
sentUp=new WeakMap();nextPass.clear();}
const settleAhead=(until)=>pendingAttrUpdates.size===0&&runSettleQueue(until,true);function flushDOMUpdates(until){if (pendingAttrUpdates.size>0){applyPendingDOMUpdates();}
return!!until&&pendingAttrUpdates.size===0&&!hasPendingEffects()&&runSettleQueue(until,true);}
function applyAttribute(el,name,value,isCustomTag){const isSelectValue=name==='value'&&el.tagName==='SELECT';if (isDeferringUpdates&&!isSelectValue){let attrs=pendingAttrUpdates.get(el);if (!attrs){attrs=new Map();for (let i=commitPasses.length-1;i>=0;i--){const waiting=commitPasses[i].get(el);if (waiting){for (const[n,w]of waiting) attrs.set(n,w);waiting.clear();break;}}
pendingAttrUpdates.set(el,attrs);}
attrs.set(name,{value,isCustomTag,owner:getActiveEffect()});}else{applyAttributeDirect(el,name,value,isCustomTag);}}
const DEFERRED_CHILDREN=Symbol('vdx:deferred-children');const VALUE_GETTER=Symbol('vdx:value-getter');function parseRawHTML(rawValue,inSvg=false){const tpl=document.createElement('template');tpl.innerHTML=rawValue.toString();if (inSvg){return fixSvgNamespace(tpl.content);}
return tpl.content;}
function insertWithoutParentTracking(referenceNode,content){withoutTracking(()=>{referenceNode.after(content);});}
function createDeferredChild(compiled,values,parentComponent){return{[DEFERRED_CHILDREN]:true,compiled,values,parentComponent,slotName:null};}
function isDeferredChild(value){return value&&typeof value==='object'&&value[DEFERRED_CHILDREN]===true;}
function valuesCell(values){return{current:values};}
function setCellValues(cell,values){cell.current=values;trigger(cell,'current');}
function wrapReactiveValues(rawValues,valuesRef){return rawValues.map((_,index)=>{const getter=()=>{track(valuesRef,'current');return wrapNested(valuesRef.current[index]);};getter[VALUE_GETTER]=true;return getter;});}
function instantiateTemplate(compiled,values,component,inSvg=false){const effects=[];const fragment=document.createDocumentFragment();const cleanup=()=>{for (const effect of effects){if (effect.dispose) effect.dispose();}
effects.length=0;};try{instantiateNode(compiled,values,component,fragment,effects,inSvg);}catch (e){cleanup();throw e;}
return{fragment,effects,cleanup};}
function hasVariableRoot(compiled){if (!compiled) return false;if (compiled.op===OP.SLOT) return true;if (compiled.op===OP.FRAGMENT){for (const child of compiled.children||[]){if (hasVariableRoot(child)) return true;}}
return false;}
function isEmptyChild(compiled){return compiled.op===OP.STATIC&&compiled.template==null;}
function walkRange(first,tail){const nodes=[];for (let n=first;n;n=n.nextSibling){nodes.push(n);if (n===tail) break;}
return nodes;}
function makeItemRecord(fragment,compiled,effects,valuesRef){const record={effects,compiled,valuesRef};const snapshot=[...fragment.childNodes];if (snapshot.length===0||!hasVariableRoot(compiled)){record.nodes=snapshot;return record;}
const first=snapshot[0];const tail=document.createComment('');fragment.appendChild(tail);Object.defineProperty(record,'nodes',{get:()=>walkRange(first,tail),enumerable:true,configurable:true});return record;}
function createItem(child,component,slotInSvg){const rawValues=child._itemValues||[];const valuesRef=valuesCell(rawValues);const{fragment,effects}=instantiateTemplate(child,wrapReactiveValues(rawValues,valuesRef),component,slotInSvg);return{fragment,record:makeItemRecord(fragment,child,effects,valuesRef)};}
function removeItem(item){const nodes=item.nodes;for (const eff of item.effects) if (eff.dispose) eff.dispose();for (const node of nodes) node.remove();}
function updateKeyedList(newChildren,oldChildren,oldItemMap,placeholder,component,slotInSvg=false,hasExplicitKeys=false,onReorder=null){const newItemMap=new Map();const allNodes=[];const allEffects=[];const newKeys=newChildren.map(c=>c?.key);const oldKeys=oldChildren.map(c=>c?.key);if (typeof window!=='undefined'&&window.__LIST_KEY_DEBUG__){const uniqueNewKeys=new Set(newKeys);const uniqueOldKeys=new Set(oldKeys);if (uniqueNewKeys.size!==newKeys.length){console.warn('[Fine-grained] DUPLICATE KEYS in newChildren!',newKeys.length,'items but only',uniqueNewKeys.size,'unique keys. First few keys:',newKeys.slice(0,5));}
if (uniqueOldKeys.size!==oldKeys.length){console.warn('[Fine-grained] DUPLICATE KEYS in oldChildren!',oldKeys.length,'items but only',uniqueOldKeys.size,'unique keys. First few keys:',oldKeys.slice(0,5));}}
let keysIdentical=newKeys.length===oldKeys.length;if (keysIdentical){for (let i=0;i<newKeys.length;i++){if (newKeys[i]!==oldKeys[i]){keysIdentical=false;break;}}}
if (keysIdentical){let insertPoint=placeholder;for (let i=0;i<newChildren.length;i++){const newChild=newChildren[i];const oldChild=oldChildren[i];const key=newChild?.key;const oldItem=oldItemMap.get(key);if (!oldItem){return null;}
const sameStructure=isSameStructure(newChild,oldChild);if (sameStructure&&oldItem.valuesRef){const newValues=newChild._itemValues||[];setCellValues(oldItem.valuesRef,newValues);oldItem.compiled=newChild;newItemMap.set(key,oldItem);const itemNodes=oldItem.nodes;allNodes.push(...itemNodes);allEffects.push(...oldItem.effects);if (itemNodes.length>0) insertPoint=itemNodes[itemNodes.length-1];}else{removeItem(oldItem);const{fragment,record}=createItem(newChild,component,slotInSvg);insertPoint.after(fragment);const nodes=record.nodes;if (nodes.length>0) insertPoint=nodes[nodes.length-1];newItemMap.set(key,record);allNodes.push(...nodes);allEffects.push(...record.effects);}}
return{nodes:allNodes,effects:allEffects,itemMap:newItemMap};}
if (!hasExplicitKeys){return null;}
const newKeySet=new Set(newKeys);for (const[oldKey,oldItem]of oldItemMap){if (!newKeySet.has(oldKey)){removeItem(oldItem);}}
const reuse=new Array(newChildren.length).fill(null);for (let i=0;i<newChildren.length;i++){const newChild=newChildren[i];const existing=newChild?oldItemMap.get(newChild.key):null;if (existing&&isSameStructure(newChild,existing.compiled)){reuse[i]=existing;}else if (existing){removeItem(existing);}}
const oldIndexByKey=new Map();for (let i=0;i<oldKeys.length;i++){if (!oldIndexByKey.has(oldKeys[i])){oldIndexByKey.set(oldKeys[i],i);}}
const reusedPositions=[];for (let i=0;i<newChildren.length;i++){if (reuse[i]){reusedPositions.push({i,v:oldIndexByKey.get(newChildren[i].key)});}}
const stableIndices=longestIncreasingIndices(reusedPositions);let insertPoint=placeholder;let afterMoves;let failed=false,first,reconciled=false;try{for (let i=0;i<newChildren.length;i++){const newChild=newChildren[i];const key=newChild?.key;const existingItem=reuse[i];if (existingItem){if (existingItem.valuesRef){const newValues=newChild._itemValues||[];setCellValues(existingItem.valuesRef,newValues);}
const itemNodes=existingItem.nodes;if (!stableIndices.has(i)&&itemNodes[0]&&itemNodes[0].previousSibling!==insertPoint){if (afterMoves===undefined){afterMoves=(onReorder&&onReorder(reuse.flatMap(r=>(r?r.nodes:[]))))||null;}
for (const node of itemNodes){moveNodeAfter(insertPoint,node);insertPoint=node;}}else if (itemNodes.length>0){insertPoint=itemNodes[itemNodes.length-1];}
existingItem.compiled=newChild;newItemMap.set(key,existingItem);allNodes.push(...itemNodes);allEffects.push(...existingItem.effects);}else{const{fragment,record}=createItem(newChild,component,slotInSvg);insertPoint.after(fragment);const nodes=record.nodes;if (nodes.length>0){insertPoint=nodes[nodes.length-1];}
newItemMap.set(key,record);allNodes.push(...nodes);allEffects.push(...record.effects);}}
reconciled=true;}catch (e){failed=true;first=e;}
if (typeof afterMoves==='function'){try{afterMoves();}catch (e){if (failed) throwLater(e);else{failed=true;first=e;}}}
if (failed&&reconciled) return{nodes:allNodes,effects:allEffects,itemMap:newItemMap,hookFailed:true,hookError:first};if (failed) throw first;if (allNodes.length===0&&newChildren.some(c=>c&&!isEmptyChild(c))){console.warn('[Fine-grained] updateKeyedList: Expected',newChildren.length,'items but created 0 nodes');return null;}
return{nodes:allNodes,effects:allEffects,itemMap:newItemMap};}
function longestIncreasingIndices(positions){const tails=[];const prev=new Array(positions.length).fill(-1);for (let k=0;k<positions.length;k++){const v=positions[k].v;let lo=0,hi=tails.length;while (lo<hi){const mid=(lo+hi)>>1;if (positions[tails[mid]].v<v){lo=mid+1;}else{hi=mid;}}
if (lo>0){prev[k]=tails[lo-1];}
tails[lo]=k;}
const result=new Set();let k=tails.length>0?tails[tails.length-1]:-1;while (k>=0){result.add(positions[k].i);k=prev[k];}
return result;}
function isSameStructure(a,b){if (!a||!b) return a===b;if (a._branch!==b._branch) return false;if (a._src&&b._src){return a._src===b._src||!!(a._src._statics&&a._src._statics===b._src._statics&&a._src._staticsIndex===b._src._staticsIndex);}
if (a.op!==b.op) return false;if (a.tag!==b.tag) return false;if (a.children?.length!==b.children?.length) return false;return true;}
function instantiateNode(node,values,component,parent,effects,inSvg=false){if (!node) return;switch (node.op){case OP.STATIC:instantiateStatic(node,parent,inSvg);break;case OP.SLOT:instantiateSlot(node,values,component,parent,effects,inSvg);break;case OP.TEXT:instantiateText(node,parent);break;case OP.ELEMENT:instantiateElement(node,values,component,parent,effects,inSvg);break;case OP.FRAGMENT:instantiateFragment(node,values,component,parent,effects,inSvg);break;}}
function instantiateStatic(node,parent,inSvg=false){if (node.template){const clone=document.importNode(node.template,true);if (inSvg){parent.appendChild(fixSvgNamespace(clone));}else{parent.appendChild(clone);}}}
function fixSvgNamespace(element){if (element.nodeType===Node.DOCUMENT_FRAGMENT_NODE){for (const child of[...element.childNodes]){if (child.nodeType===Node.ELEMENT_NODE){element.replaceChild(fixSvgNamespace(child),child);}}
return element;}
if (element.nodeType!==Node.ELEMENT_NODE){return element;}
if (element.namespaceURI===SVG_NS){return element;}
const lowerTag=element.tagName.toLowerCase();const fixed=document.createElementNS(SVG_NS,SVG_TAG_CASE.get(lowerTag)||lowerTag);for (const attr of element.attributes){fixed.setAttribute(SVG_ATTR_CASE.get(attr.name)||attr.name,attr.value);}
for (const child of[...element.childNodes]){fixed.appendChild(child.nodeType===Node.ELEMENT_NODE?fixSvgNamespace(child):child);}
return fixed;}
function instantiateText(node,parent){if (node.value!=null){parent.appendChild(document.createTextNode(node.value));}}
function computeMemoEachChildren(value,memoState,component){const{_array:array,_mapFn:mapFn,_keyFn:keyFn,_explicitCache:explicitCache,_trustKey:trustKey,_deps:deps,_memo:memoFn}=value;const useExplicitCache=explicitCache instanceof Map?explicitCache:explicitCache?.itemCache?explicitCache.itemCache:null;if (memoState.branch!==memoState.path){memoState.prevCache=memoState.currCache=null;memoState.branch=memoState.path;}
if (deps){let depsChanged=false;if (!memoState.prevDeps||memoState.prevDeps.length!==deps.length){depsChanged=true;}else{for (let i=0;i<deps.length;i++){if (deps[i]!==memoState.prevDeps[i]){depsChanged=true;break;}}}
if (depsChanged){memoState.prevCache=null;memoState.currCache=null;if (useExplicitCache) useExplicitCache.clear();}
memoState.prevDeps=deps;}
const newCurrCache=new Map();const children=[];for (let index=0;index<array.length;index++){const item=array[index];const key=keyFn(item,index);let result;const cachedCurr=newCurrCache.get(key);const cachedPrev=useExplicitCache?useExplicitCache.get(key):(memoState.currCache?.get(key)||memoState.prevCache?.get(key));const memo=memoFn?memoFn(item,index):undefined;if (cachedCurr&&(trustKey||cachedCurr.item===item)&&Object.is(cachedCurr.memo,memo)){result=cachedCurr.result;}else if (cachedPrev&&(trustKey||cachedPrev.item===item)&&Object.is(cachedPrev.memo,memo)){newCurrCache.set(key,cachedPrev);if (useExplicitCache) useExplicitCache.set(key,cachedPrev);result=cachedPrev.result;}else{result=mapFn(item,index);const cacheEntry={item,result,memo};newCurrCache.set(key,cacheEntry);if (useExplicitCache) useExplicitCache.set(key,cacheEntry);}
const child=toKeyedChild(result,key);if (child) children.push(child);}
memoState.prevCache=memoState.currCache;memoState.currCache=newCurrCache;return children;}
function slotKind(value){if (value==null||value===false) return'empty';if (isContain(value)) return value._renderFn?'contain':'empty';if (isMemoEach(value)) return'memoEach';if (isHtml(value)) return value._compiled?'html':'empty';if (isRaw(value)) return'raw';if (isDeferredChild(value)) return'deferred';if (value instanceof Node) return'node';if (Array.isArray(value)) return'array';return'text';}
function materialize(value,kind,component,slotInSvg,reuse=false){switch (kind){case'html':{const rawValues=value._values||[];const valuesRef=reuse?valuesCell(rawValues):null;const{fragment,effects}=instantiateTemplate(value._compiled,valuesRef?wrapReactiveValues(rawValues,valuesRef):rawValues,component,slotInSvg);return{insert:fragment,nodes:[...fragment.childNodes],effects,valuesRef,compiled:value._compiled};}
case'raw':{const content=parseRawHTML(value,slotInSvg);return{insert:content,nodes:[...content.childNodes],effects:[]};}
case'deferred':{const{compiled,values:childValues,parentComponent}=value;const parentEffect=parentComponent?._computeEffect;const run=()=>instantiateTemplate(compiled,childValues,parentComponent,slotInSvg);const{fragment,effects}=parentEffect?runAsEffect(parentEffect,run):run();return{insert:fragment,nodes:[...fragment.childNodes],effects};}
case'node':{const nodes=value.nodeType===Node.DOCUMENT_FRAGMENT_NODE?[...value.childNodes]:[value];return{insert:value,nodes,effects:[]};}
default:{const textNode=document.createTextNode(String(value));return{insert:textNode,nodes:[textNode],effects:[]};}}}
function materializeKeyed(value,insertPoint,component,slotInSvg){const itemMap=new Map();const nodes=[];const effects=[];for (const child of value._compiled.children){const{fragment,record}=createItem(child,component,slotInSvg);insertWithoutParentTracking(insertPoint,fragment);if (record.nodes.length>0) insertPoint=record.nodes[record.nodes.length-1];itemMap.set(child.key,record);nodes.push(...record.nodes);effects.push(...record.effects);}
return{nodes,effects,itemMap};}
function flattenSlotItems(items,out=[]){for (const raw of items){const item=resolveWhen(raw);if (item===EMPTY_WHEN_RESULT) continue;if (Array.isArray(item)) flattenSlotItems(item,out);else out.push(item);}
return out;}
function materializeArray(items,insertPoint,component,slotInSvg,allowHtml){items=flattenSlotItems(items);for (const item of items){const kind=slotKind(item);if (kind==='contain'||kind==='memoEach'){throw new Error(`${kind}() cannot be an item of a slot array (it needs a slot): html\`\${`+kind+'(...)}`');}}
if (!allowHtml&&items.some(isHtml)){throw new Error('An array of html`` templates in a slot is not supported (it desyncs the DOM) - '+'use each(items, item => html`...`) or when(), not .map()');}
const nodes=[];const effects=[];for (const item of items){const kind=slotKind(item);if (kind==='empty') continue;const m=materialize(item,kind,component,slotInSvg);insertWithoutParentTracking(insertPoint,m.insert);if (m.nodes.length>0) insertPoint=m.nodes[m.nodes.length-1];nodes.push(...m.nodes);effects.push(...m.effects);}
return{nodes,effects};}
function memoEachToFragment(value,memoState,component){const compiledChildren=computeMemoEachChildren(value,memoState,component);memoState.prevChildren=compiledChildren;return{[HTML_MARKER]:true,_compiled:{fromEach:true,hasExplicitKeys:true,children:compiledChildren}};}
function instantiateSlot(node,values,component,parent,effects,inSvg=false){if (parent&&parent.nodeType===Node.ELEMENT_NODE&&parent.localName==='script'){if (typeof console!=='undefined'){console.warn('[VDX Security] Refused to interpolate into <script> - pass data as props or json-*');}
return;}
const parentIsStyle=parent&&parent.nodeType===Node.ELEMENT_NODE&&parent.localName==='style';const refuseStyleText=(value)=>{if (!parentIsStyle||typeof value!=='string'||!DANGEROUS_CSS.test(value)) return value;if (typeof console!=='undefined'){console.warn('[VDX Security] Refused a <style> text value containing a dangerous '+'CSS construct (expression()/javascript:/@import/behavior).');}
return'';};const placeholder=document.createComment('');parent.appendChild(placeholder);const slotInSvg=inSvg||(parent.namespaceURI===SVG_NS);let currentNodes=[];let currentEffects=[];let previousValue=undefined;let initialized=false;let currentItemMap=null;let currentValuesRef=null;const memoState={prevCache:null,currCache:null,prevDeps:null,prevChildren:null,path:'',branch:''};let slotPath='';const forgetRows=()=>{memoState.prevCache=memoState.currCache=memoState.prevChildren=memoState.prevDeps=null;};let containPreviousCompiled=null;let containValuesRef=null;let containNodes=[];let containEffects=[];let containEffectRef=null;let containRenderFnRef=null;let boundaryPath='';let containOwnsText=false;const clearBoundary=()=>{for (const oldNode of containNodes) oldNode.remove();for (const oldEffect of containEffects){if (oldEffect.dispose) oldEffect.dispose();}
containNodes=[];containEffects=[];containPreviousCompiled=null;containValuesRef=null;containOwnsText=false;};const cleanupContain=()=>{if (containEffectRef){containEffectRef.dispose();clearBoundary();containEffectRef=null;containRenderFnRef=null;}};const effect=createEffect(()=>{let value=values[node.index];if (typeof value==='function'&&value[VALUE_GETTER]){value=value();}
memoState.path='';value=resolveWhen(value,memoState);const flipped=memoState.path!==slotPath;slotPath=memoState.path;if (flipped) forgetRows();value=refuseStyleText(value);if (initialized){if (flipped){cleanupContain();previousValue=undefined;}
else if (value===previousValue) return;if (isHtml(value)&&isHtml(previousValue)&&!isContain(value)&&!isMemoEach(value)&&isSameCompiled(value._compiled,previousValue._compiled)){const newValues=value._values||[];if (currentValuesRef){setCellValues(currentValuesRef,newValues);previousValue=value;return;}}
if (isContain(value)&&isContain(previousValue)&&containEffectRef){containRenderFnRef=value._renderFn;previousValue=value;return;}
if (typeof window!=='undefined'&&window.__SLOT_DEBUG__){const vComp=value?._compiled;const pComp=previousValue?._compiled;const getHint=(compiled)=>{if (!compiled) return'null';if (compiled.tag) return compiled.tag;if (compiled.children?.[0]?.tag) return'frag:'+compiled.children[0].tag;return compiled.op;};console.log('[SLOT] RE-INSTANTIATE',{slotIndex:node.index,valueType:isHtml(value)?'html':isContain(value)?'contain':isMemoEach(value)?'memoEach':typeof value,prevType:isHtml(previousValue)?'html':isContain(previousValue)?'contain':isMemoEach(previousValue)?'memoEach':typeof previousValue,compiledSame:vComp===pComp,valueOp:vComp?.op,prevOp:pComp?.op,valueHint:getHint(vComp),prevHint:getHint(pComp),});}
if (isMemoEach(value)&&isMemoEach(previousValue)&&value._compiled===previousValue._compiled&&memoState.prevChildren&&currentItemMap){const newChildren=computeMemoEachChildren(value,memoState,component);const result=updateKeyedList(newChildren,memoState.prevChildren,currentItemMap,placeholder,component,slotInSvg,true,value._onReorder);if (result){currentNodes=result.nodes;currentEffects=result.effects;currentItemMap=result.itemMap;memoState.prevChildren=newChildren;previousValue=value;if (result.hookFailed) throw result.hookError;return;}}
const isFromEach=isHtml(value)&&value._compiled?.fromEach;const wasFromEach=isHtml(previousValue)&&previousValue._compiled?.fromEach;if (isFromEach&&wasFromEach&&currentItemMap){const result=updateKeyedList(value._compiled.children||[],previousValue._compiled.children||[],currentItemMap,placeholder,component,slotInSvg,value._compiled?.hasExplicitKeys,value._compiled?.onReorder);if (result){currentNodes=result.nodes;currentEffects=result.effects;currentItemMap=result.itemMap;previousValue=value;if (result.hookFailed) throw result.hookError;return;}}}
previousValue=value;initialized=true;for (const oldNode of currentNodes){oldNode.remove();}
for (const oldEffect of currentEffects){if (oldEffect.dispose) oldEffect.dispose();}
currentNodes=[];currentEffects=[];currentItemMap=null;const kind=slotKind(value);if (kind==='empty'){cleanupContain();return;}
if (kind==='contain'){if (containEffectRef){containRenderFnRef=value._renderFn;previousValue=value;return;}
containRenderFnRef=value._renderFn;const newContainEffect=createEffect(()=>{const CONTAIN_DEBUG=typeof window!=='undefined'&&window.__SLOT_DEBUG__;if (component._propsVersion) track(component._propsVersion,'v');let result=containRenderFnRef();memoState.path=slotPath;for (;;){memoState.path+='/';result=resolveWhen(result,memoState);if (isContain(result)&&result._renderFn){result=result._renderFn();continue;}
break;}
if (boundaryPath!==memoState.path){clearBoundary();forgetRows();}
boundaryPath=memoState.path;result=refuseStyleText(result);let resultKind=slotKind(result);if (resultKind==='memoEach'){result=memoEachToFragment(result,memoState,component);resultKind='html';}
if (resultKind==='empty'){clearBoundary();return;}
if (resultKind==='array'){clearBoundary();const{nodes,effects:arrayEffects}=materializeArray(result,placeholder,component,slotInSvg,true);containNodes=nodes;containEffects=arrayEffects;return;}
if (resultKind==='text'){const textValue=String(result);if (containOwnsText&&containNodes.length===1){if (containNodes[0].textContent!==textValue){containNodes[0].textContent=textValue;}}else{clearBoundary();const textNode=document.createTextNode(textValue);insertWithoutParentTracking(placeholder,textNode);containNodes=[textNode];containOwnsText=true;}
return;}
if (resultKind!=='html'){clearBoundary();const m=materialize(result,resultKind,component,slotInSvg);insertWithoutParentTracking(placeholder,m.insert);containNodes=m.nodes;containEffects=m.effects;return;}
if (result._compiled.fromEach&&result._compiled.children?.length>0){clearBoundary();const keyed=materializeKeyed(result,placeholder,component,slotInSvg);containNodes=keyed.nodes;containEffects=keyed.effects;return;}
const rawValues=result._values||[];if (isSameCompiled(containPreviousCompiled,result._compiled)&&containValuesRef){setCellValues(containValuesRef,rawValues);return;}
if (CONTAIN_DEBUG){const getHint=(compiled)=>{if (!compiled) return'null';if (compiled.tag) return compiled.tag;if (compiled.children?.[0]?.tag) return'frag:'+compiled.children[0].tag;return compiled.op;};console.log('[CONTAIN] RE-INSTANTIATE',{slotIndex:node.index,compiledSame:containPreviousCompiled===result._compiled,resultOp:result._compiled?.op,prevOp:containPreviousCompiled?.op,resultHint:getHint(result._compiled),prevHint:getHint(containPreviousCompiled),});}
clearBoundary();const m=materialize(result,'html',component,slotInSvg,true);containValuesRef=m.valuesRef;insertWithoutParentTracking(placeholder,m.insert);containNodes=m.nodes;containEffects=m.effects;containPreviousCompiled=m.compiled;},{label:`contain:slot${node.index}`});containEffectRef=newContainEffect;return;}
cleanupContain();if (kind==='memoEach'){value=memoEachToFragment(value,memoState,component);}
if (kind==='html'||kind==='memoEach'){if (value._compiled.fromEach&&value._compiled.children?.length>0){const keyed=materializeKeyed(value,placeholder,component,slotInSvg);currentItemMap=keyed.itemMap;currentNodes=keyed.nodes;currentEffects=keyed.effects;return;}
const m=materialize(value,'html',component,slotInSvg,true);currentValuesRef=m.valuesRef;currentEffects=m.effects;insertWithoutParentTracking(placeholder,m.insert);currentNodes=m.nodes;return;}
if (kind==='array'){const{nodes,effects:arrayEffects}=materializeArray(value,placeholder,component,slotInSvg,false);currentNodes=nodes;currentEffects=arrayEffects;return;}
const m=materialize(value,kind,component,slotInSvg);insertWithoutParentTracking(placeholder,m.insert);currentNodes=m.nodes;currentEffects=m.effects;},{label:`slot:${node.index}`});const originalDispose=effect.dispose;effect.dispose=()=>{for (const node of currentNodes){node.remove();}
for (const childEffect of currentEffects){if (childEffect.dispose) childEffect.dispose();}
cleanupContain();placeholder.remove();currentNodes=[];currentEffects=[];currentItemMap=null;originalDispose();};effects.push(effect);}
function instantiateElement(node,values,component,parent,effects,inheritedSvg=false){const tag=node.tag;const inSvg=tag==='svg'||inheritedSvg||(parent&&parent.namespaceURI===SVG_NS);const el=inSvg?document.createElementNS(SVG_NS,SVG_TAG_CASE.get(tag)||tag):document.createElement(tag);const isCustomElement=!inSvg&&componentDefinitions.has(tag);const isCustomTag=!inSvg&&(node.isCustomTag??tag.includes('-'));if (node.staticProps){for (const[name,value]of Object.entries(node.staticProps)){if (isCustomTag){applyAttributeDirect(el,name,literalAttrValue(name,value,true),true);}else{writeLiteralAttr(el,name,value,inSvg);}}}
for (const{name,def}of node.dynamicProps||[]){if (def.refName!==undefined){if (component&&component.refs){component.refs[def.refName]=el;effects.push({dispose(){if (component.refs[def.refName]===el){delete component.refs[def.refName];}}});}
continue;}
let isFirstRun=true;const textValue=!isCustomTag&&name==='value'&&def.xModel===undefined&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA');const effect=createEffect(()=>{const value=resolveDynamicProp(name,def,values,component);if (textValue&&isRule1Field(el)&&!textBindingChanged(el,value)){isFirstRun=false;return;}
if (isFirstRun){isFirstRun=false;applyAttributeDirect(el,name,value,isCustomTag);}else{applyAttribute(el,name,value,isCustomTag);}},{label:`prop:${name}@${node.tag||'el'}`});effects.push(effect);}
for (const{name,def}of node.events||[]){const handler=resolveEventHandler(name,def,values,component);if (handler){if (name==='clickoutside'||name==='click-outside'){setupClickOutside(el,handler,effects);}else{const modifiers=def.modifiers||(def.modifier?[def.modifier]:[]);let listenerOptions;if (modifiers.includes('passive')){if (modifiers.includes('prevent')){console.warn(`[Events] on-${name}: -passive conflicts with -prevent; ignoring -passive`);}else{listenerOptions={passive:true};}}
el.addEventListener(name,handler,listenerOptions);effects.push({dispose(){el.removeEventListener(name,handler,listenerOptions);}});}}}
if (isCustomElement&&node.children&&node.children.length>0){const deferredChildren=[];const namedSlots=Object.create(null);for (const child of node.children){const childValues=child._itemValues!==undefined?child._itemValues:values;const slotName=getSlotName(child);const deferred=createDeferredChild(child,childValues,component);if (slotName){deferred.slotName=slotName;if (!namedSlots[slotName]){namedSlots[slotName]=[];}
namedSlots[slotName].push(deferred);}else{deferredChildren.push(deferred);}}
el._vdxChildren=deferredChildren;el._vdxSlots=Object.keys(namedSlots).length>0?namedSlots:{};}else{for (const child of node.children||[]){const childValues=child._itemValues!==undefined?child._itemValues:values;instantiateNode(child,childValues,component,el,effects,inSvg);}}
if (isCustomTag){withoutTracking(()=>{parent.appendChild(el);});}else{parent.appendChild(el);}}
function instantiateFragment(node,values,component,parent,effects,inSvg=false){for (const child of node.children||[]){const childValues=child._itemValues!==undefined?child._itemValues:values;instantiateNode(child,childValues,component,parent,effects,inSvg);}}
function propNameFor(name){return name.includes('-')?kebabToCamel(name):name;}
function isNonRenderable(value){return typeof value==='object'||typeof value==='function'||typeof value==='symbol';}
function applyAttributeDirect(el,name,value,isCustomTag){const notHtmlElement=isCustomTag||el.namespaceURI===SVG_NS;const lname=typeof name==='string'?name.toLowerCase():name;if (isRefusedAttr(lname,isCustomTag)){if (typeof console!=='undefined') console.warn(refusedAttrMessage(name));return;}
value=sanitizeUrlAttr(el,lname,value);const host=isCustomTag&&name!==lname&&!name.includes('-')?null:hostAppliedRule(el,name);if (host){if (isCustomTag){el._suppressAttributeChange=true;let hostFailed=false,hostFirst;const prop=propNameFor(name),mark=seqCounter;try{deliverToOwner(el,prop,value);}catch (e){hostFailed=true;hostFirst=e;}
try{const r=value===undefined&&el._resolveProp?el._resolveProp(prop,value):undefined;if (!(name===lname&&el._pchg&&el._pchg[prop]>mark+1)) host(el,name,r?r.value:value);}catch (hostError){if (hostFailed) throwLater(hostError);else{hostFailed=true;hostFirst=hostError;}}finally{el._suppressAttributeChange=false;}
if (hostFailed) throw hostFirst;return;}
host(el,name,value);return;}
if (isCustomTag){applyComponentAttr(el,name,value);}else{applyNativeAttr(el,name,value,notHtmlElement);}}
function deliverToOwner(el,propName,value){if (isOwnElementProp(el,propName)){el[propName]=value;return true;}
recordPendingProp(el,propName,value);return false;}
const REACT_NAMES={__proto__:null,className:'class',tabIndex:'tabindex'};function attrNameFor(name,owned){if (!/^[^A-Z-][^-]*[A-Z][^-]*$/.test(name)) return name;return (!owned&&REACT_NAMES[name])||toKebabCase(name);}
const convertedWrites=new WeakMap();function removeConverted(el,name,attr){if (attr!==name){const names=convertedWrites.get(el);if (!names||!names.delete(name)) return;}
el.removeAttribute(attr);}
function applyComponentAttr(el,name,value){const propName=propNameFor(name);if (nullish(value)){const owned=isOwnElementProp(el,propName);const resolved=owned&&el._resolveProp?el._resolveProp(propName,value):undefined;const stored=el.props&&el.props[propName];if (resolved&&(resolved.value===stored||(resolved.value!==resolved.value&&stored!==stored))){deliverToOwner(el,propName,value);return;}
if (owned) el._suppressAttributeChange=true;try{if (owned) el.removeAttribute(attrNameFor(name,true));else removeConverted(el,name,attrNameFor(name,false));}finally{if (owned) el._suppressAttributeChange=false;}
deliverToOwner(el,propName,value);return;}
if (deliverToOwner(el,propName,value)) return;const attr=attrNameFor(name,false);if (attr===name&&name in el){if (isNonRenderable(value)){el.removeAttribute(name);return;}
el[name]=value;return;}
if (typeof value==='string'&&isHandlerAttr(attr)){console.warn(refusedAttrMessage(name));}else if (isNonRenderable(value)){removeConverted(el,name,attr);}else{if (attr!==name){if (!convertedWrites.has(el)) convertedWrites.set(el,new Set());convertedWrites.get(el).add(name);}
el.setAttribute(attr,name==='tabIndex'?String(value|0):String(value));}}
function applyNativeAttr(el,name,value,notHtmlElement){if (name==='value'&&el.tagName==='SELECT'){applySelectValue(el,value);return;}
if (nullish(value)){el.removeAttribute(name);if (isBooleanAttr(name,notHtmlElement)&&name in el){el[name]=false;}
if (name==='value'&&appliedFormValues.get(el)){if (el.value!=='') el.value='';appliedFormValues.delete(el);}
return;}
if (name==='value'&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA')){if (el.value!==String(value)){el.value=value;}
appliedFormValues.set(el,true);}else if (name==='checked'&&!notHtmlElement){el.checked=!!value;}else if (isBooleanAttr(name,notHtmlElement)){writeBooleanAttr(el,name,!!value);}else if (name in el&&!name.includes('-')){try{el[name]=isNonRenderable(value)?'':value;}catch{if (!isNonRenderable(value)) el.setAttribute(name,String(value));}}else if (isNonRenderable(value)){el.removeAttribute(name);}else{el.setAttribute(name,value===true?'':String(value));}}
function unwrapAttrValue(v){if (typeof v==='function'&&v[VALUE_GETTER]) v=v();for (;;){v=resolveWhen(v);if (v===EMPTY_WHEN_RESULT) return null;if (v&&isContain(v)&&v._renderFn){v=v._renderFn();continue;}
return v;}}
function resolveDynamicProp(name,def,values,component){if (def.xModel!==undefined){if (component&&component.state){const value=getNestedValue(component.state,def.xModel);if (def.context==='x-model-checked'){return!!value;}else if (def.context==='x-model-radio'){if (def.radioValueDef){const rv=resolveDynamicProp('value',def.radioValueDef,values,component);return!nullish(value)&&!nullish(rv)&&String(value)===String(rv);}
return value===def.radioValue;}
return value;}
return (def.context==='x-model-checked'||def.context==='x-model-radio')?false:'';}
if (def.slot!==undefined||def.slots!==undefined){let value;if (def.slots){value=def.template.replace(/\x00(\d+)\x00/g,(token,idx)=>String(unwrapAttrValue(values[Number(idx)])??''));}else{value=unwrapAttrValue(values[def.slot]);if (def.template){const marker=`\x00${def.slot}\x00`;value=def.template.replace(marker,()=>String(value??''));}}
if (def.context==='url'){return sanitizeUrl(value)||'';}
return value;}
return def.value;}
function isComponentElement(el){return!!el&&el.namespaceURI!==SVG_NS&&componentDefinitions.has(el.localName);}
function resolveEventValue(e,isCustomElement){if (isCustomElement){return (e.detail&&e.detail.value!==undefined)?e.detail.value:e.detail;}
const t=e.target;if (!t) return undefined;if (t.type==='checkbox') return t.checked;if (t.type==='radio') return t.checked?t.value:undefined;if (t.type==='number'||t.type==='range'){const n=t.valueAsNumber;return Number.isNaN(n)?t.value:n;}
if (t.type==='file') return t.files;return t.value;}
function resolveEventHandler(eventName,def,values,component){let handler=null;if (def.xModel!==undefined){const propName=def.xModel;handler=(e)=>{if (component&&component.state){let value;if (def.customElement){if (e.target!==e.currentTarget) return;value=(e.detail&&e.detail.value!==undefined)?e.detail.value:e.detail;}else{if (e.target&&e.target.type==='radio'&&!e.target.checked) return;value=resolveEventValue(e,false);}
const before=def.customElement&&getNestedValue(component.state,propName);setNestedValue(component.state,propName,value);if (def.customElement){const sent=getNestedValue(component.state,propName);if (!Object.is(before,sent)) sentUp.set(e.currentTarget,sent);}}};}else if (def.slot!==undefined){handler=values[def.slot];if (typeof handler==='function'&&handler[VALUE_GETTER]){const getter=handler;handler=(e,...rest)=>{const actualHandler=getter();if (typeof actualHandler==='function'){return actualHandler(e,...rest);}};}
if (typeof handler==='string'&&component&&component[handler]){handler=component[handler].bind(component);}}else if (def.handler&&typeof def.handler==='function'){handler=def.handler;}else if (def.method&&component&&component[def.method]){handler=component[def.method].bind(component);}
if (handler&&typeof handler==='function'){const modifiers=def.modifiers||(def.modifier?[def.modifier]:[]);if (modifiers.includes('prevent')){const orig=handler;handler=(e,...rest)=>{e.preventDefault();return orig(e,...rest);};}
if (modifiers.includes('stop')){const orig=handler;handler=(e,...rest)=>{e.stopPropagation();return orig(e,...rest);};}
if (def._chainWith){const firstHandler=resolveEventHandler(eventName,def._chainWith,values,component);if (firstHandler){const secondHandler=handler;handler=(e,value)=>{firstHandler(e,value);secondHandler(e,value);};}}
if (!def.xModel){const orig=handler;const delegate=modifiers.includes('delegate');const isFormEvent=eventName==='input'||eventName==='change';handler=(e)=>{const isComponent=isComponentElement(e.currentTarget);if (isComponent&&!delegate&&isFormEvent&&e.target!==e.currentTarget&&!(e instanceof CustomEvent)){return;}
return orig(e,resolveEventValue(e,isComponent));};}}
return handler;}
function setupClickOutside(el,handler,effects){const documentHandler=(e)=>{if (el.isConnected&&!el.contains(e.target)) handler(e);};const timerId=requestAnimationFrame(()=>{if (el.isConnected){document.addEventListener('click',documentHandler,true);}});effects.push({dispose(){cancelAnimationFrame(timerId);document.removeEventListener('click',documentHandler,true);}});}
function getSlotName(node){if (!node.staticProps) return null;return node.staticProps.slot||null;}
function getNestedValue(obj,path){if (!path||!obj) return undefined;if (hasDangerousKey(path)) return undefined;if (!path.includes('.')) return obj[path];const parts=path.split('.');let current=obj;for (const part of parts){if (current==null) return undefined;current=current[part];}
return current;}
function setNestedValue(obj,path,value){if (!path||!obj) return;if (hasDangerousKey(path)){console.warn(`[VDX Security] Blocked attempt to set dangerous property path: ${path}`);return;}
if (!path.includes('.')){obj[path]=value;return;}
const parts=path.split('.');let current=obj;for (let i=0;i<parts.length-1;i++){if (current[parts[i]]==null){current[parts[i]]={};}
current=current[parts[i]];}
current[parts[parts.length-1]]=value;}
function hasDangerousKey(path){if (!path) return false;const parts=path.includes('.')?path.split('.'):[path];return parts.some(part=>DANGEROUS_KEYS.has(part));}
setStaticBuilder((src)=>{const fragment=document.createDocumentFragment();instantiateNode(src,[],null,fragment,[],false);return fragment.childNodes.length>0?fragment:null;});registerEffectFlushHooks(beginDeferredUpdates,commitDeferredUpdates);const asTemplate=(v)=>isHtml(v)&&v._compiled&&!v._compiled.fromEach&&!isContain(v)&&!isMemoEach(v)?v:html`${v}`;function scheduleRender(component){if (component._fgReinstantiate&&component._isMounted&&!component._isDestroyed){afterCommit(component._fgReinstantiate);}}
function mountTemplate(component,options,name,gen){component._injectStyles();let currentCompiled=null;let currentPath='';let currentCleanup=null;let afterRenderCalled=false;const at={path:''};const render=()=>{at.path='';return asTemplate(resolveWhen(options.template.call(component),at));};const instantiateErrorFallback=(templateResult)=>{if (currentCleanup){currentCleanup();component.innerHTML='';}
currentCompiled=templateResult._compiled;const values=templateResult._values||[];const{fragment,cleanup:templateCleanup}=instantiateTemplate(templateResult._compiled,values,component);component.appendChild(fragment);currentCleanup=templateCleanup;};const runRenderError=(error)=>{if (!options.renderError) return;try{at.path='';const fallback=resolveWhen(options.renderError.call(component,error),at);if (isHtml(fallback)&&fallback._compiled) instantiateErrorFallback(fallback);}catch (fallbackError){console.error(`[${component.tagName}] renderError() also failed:`,fallbackError);}};const instantiate=(templateResult)=>{if (currentCleanup){currentCleanup();component.innerHTML='';}
currentCompiled=templateResult._compiled;currentPath=at.path;const cache={values:templateResult._values||[]};const cacheVersion=reactive({v:0});let versionCounter=0;let computeEffectRef=null;const computeEffect=createEffect(()=>{if (component._propsVersion) track(component._propsVersion,'v');try{const result=render();if (at.path!==currentPath||!isSameCompiled(result._compiled,currentCompiled)){const eff=computeEffectRef;if (eff&&eff.children){for (const child of eff.children){if (child.dispose) child.dispose();}
eff.children.clear();}
holdNextRender();afterCommit(()=>{try{if (!component._isDestroyed&&component._isMounted&&gen===component._connectGen){instantiate(result);}}finally{releaseNextRender();}},null,releaseNextRender);return;}
cache.values=result._values||[];cacheVersion.v=++versionCounter;}catch (error){console.error(`[${component.tagName}] Render error:`,error);if (!component._hasRenderError){component._hasRenderError=true;if (options.renderError){afterCommit(()=>{if (component._isDestroyed||!component._isMounted||gen!==component._connectGen) return;runRenderError(error);});}}}},{label:`compute:${name}`});computeEffectRef=computeEffect.effect;component._computeEffect=computeEffectRef;const values=templateResult._values||[];const valueGetters=values.map((initialValue,index)=>{let fnWrapper=null;const getter=()=>{const _=cacheVersion.v;const current=cache.values[index];if (typeof current!=='function') return current;const src=Function.prototype.toString.call(current);if (/^\s*class[\s{]/.test(src)||/\{\s*\[native code\]\s*\}\s*$/.test(src)){return current;}
if (!fnWrapper){fnWrapper=function (...args){const fn=cache.values[index];if (typeof fn==='function') return fn.apply(this,args);};}
return fnWrapper;};getter[VALUE_GETTER]=true;return getter;});const{fragment,cleanup:templateCleanup}=runAsEffect(computeEffectRef,()=>instantiateTemplate(templateResult._compiled,valueGetters,component));component.appendChild(fragment);currentCleanup=()=>{templateCleanup();computeEffect.dispose();};if (options.afterRender&&!afterRenderCalled){afterRenderCalled=true;afterCommit(()=>{if (!component._isDestroyed&&component._isMounted&&gen===component._connectGen){try{options.afterRender.call(component);}
catch (error){console.error(`[${component.tagName}] afterRender() error:`,error);}}});}};component._fgReinstantiate=()=>{if (component._isDestroyed||!component._isMounted||gen!==component._connectGen) return;try{const result=render();if (result&&result._compiled){instantiate(result);}
component._hasRenderError=false;}catch (error){component._hasRenderError=true;runRenderError(error);console.error(`[${component.tagName}] Render error:`,error);}};try{const templateResult=render();if (templateResult&&templateResult._compiled){instantiate(templateResult);}
component._hasRenderError=false;}catch (error){component._hasRenderError=true;runRenderError(error);console.error(`[${component.tagName}] Render error:`,error);const recoveryEffect=createEffect(()=>{trackMutations(component.state);if (component.stores){for (const store of Object.values(component.stores)){trackMutations(store&&store[STORE_BRAND]?store.state:store);}}
if (!component._hasRenderError) return;afterCommit(()=>{if (component._isDestroyed||!component._isMounted||gen!==component._connectGen) return;try{const result=render();if (result&&result._compiled){recoveryEffect.dispose();instantiate(result);component._hasRenderError=false;}}catch (retryError){}});});component._cleanups.push(()=>recoveryEffect.dispose());}
component._fineGrainedCleanup=()=>{if (currentCleanup) currentCleanup();};}
const isLive=(el)=>el._isMounted&&el.isConnected;const sameRaw=(a,b)=>a===b||(a!==a&&b!==b);const isDeliverableProp=(options,propName)=>Boolean(options.props)&&Object.prototype.hasOwnProperty.call(options.props,propName)&&!RESERVED_PROP_NAMES.has(propName)&&propName!=='style'&&propName!=='children'&&propName!=='slots';const RESERVED_PROP_NAMES=new Set(['constructor','__proto__','prototype','toString','valueOf','hasOwnProperty','isPrototypeOf']);function createPropSpec(options,tag='component'){const propAttrNames=new Map();const attrToProp=new Map();if (options.props){for (const propName of Object.keys(options.props)){const kebab=toKebabCase(propName);propAttrNames.set(propName,kebab);attrToProp.set(kebab,propName);const lower=propName.toLowerCase();if (!attrToProp.has(lower)&&!(propName in HTMLElement.prototype)&&!(lower in HTMLElement.prototype)){attrToProp.set(lower,propName);}}}
const resolveIncoming=(propName,value)=>value===undefined?options.props[propName]:value;const writeProp=(el,propName,value)=>{el.props[propName]=value;};const mirrorAttribute=(el,propName,value)=>{const attrName=propAttrNames.get(propName)||propName;if (attrName[0]==='-') return;el._suppressAttributeChange=true;try{const host=hostAppliedRule(el,attrName);if (host){host(el,attrName,value);}else if (typeof value==='string'&&!isHandlerAttr(attrName)){el.setAttribute(attrName,value);}else if (el.hasAttribute(attrName)){el.removeAttribute(attrName);}}finally{el._suppressAttributeChange=false;}};const commitProp=(el,propName,value,fromAttribute=false)=>{const oldValue=el.props[propName];if (sameRaw(value,oldValue)) return null;(el._pchg||(el._pchg=Object.create(null)))[propName]=nextWriteSeq();el.props[propName]=value;if (!fromAttribute) mirrorAttribute(el,propName,value);return[propName,value,oldValue];};const notifyProps=(el,changes,inCommit=false,epoch=getStopEpoch())=>{if (changes.length===0) return;settleProps(el);if (!isLive(el)){if (el._early){const q=el._early.filter(e=>!changes.some(c=>c[0]===e[0]));el._early=q.length?q:null;}
return;}
if (epoch!==getStopEpoch()) return;if (el._mountJob){deferDelivery(el,changes);return;}
if (typeof el.propsChanged==='function'){const gen=el._connectGen;let failed=false,first;for (const[propName,value,oldValue]of changes){if (!isLive(el)) break;if (el._connectGen!==gen) break;if (epoch!==getStopEpoch()) break;if (!sameRaw(el.props[propName],value)) continue;try{el.propsChanged(propName,value,oldValue);}catch (e){if (inCommit) reportUpdateError(e);else if (failed) throwLater(e);else{failed=true;first=e;}}}
if (failed) throw first;}};const deliver=(el,changes)=>{if (el._propBatch) el._propBatch.push(...changes);else notifyProps(el,changes);};const settleProps=(el)=>{if (el._propsVersion){el._propsVersion.v++;trigger(el._propsVersion,'v');if (el._isMounted&&el._hasRenderError) scheduleRender(el);}
if (el._onProps) for (const fn of el._onProps) fn();};const isDeclared=(propName)=>isDeliverableProp(options,propName);const readAttr=(el,propName)=>{const value=el.getAttribute(propAttrNames.get(propName));return value===null&&attrToProp.get(propName.toLowerCase())===propName?el.getAttribute(propName):value;};return{propAttrNames,attrToProp,readAttr,resolveIncoming,mirrorAttribute,writeProp,commitProp,notifyProps,deliver,settleProps,isDeclared,observedAttributes:[...attrToProp.keys()]};}
function parseAttributes(el,options,spec){const pending=takePendingProps(el);if (options.props){for (const propName of Object.keys(options.props)){if (propName==='style'){continue;}
const own=(o)=>Object.prototype.hasOwnProperty.call(o,propName);if (pending&&pending.has(propName)&&!(pending.get(propName)===undefined&&(own(el.props)||own(el)||spec.readAttr(el,propName)!==null))){spec.commitProp(el,propName,spec.resolveIncoming(propName,pending.get(propName)));continue;}
if (own(el.props)){continue;}
if (propName in el&&el[propName]!==undefined&&el[propName]!==options.props[propName]){spec.writeProp(el,propName,el[propName]);continue;}
const attrValue=spec.readAttr(el,propName);if (attrValue!==null){spec.writeProp(el,propName,attrValue);}else if (!(propName in el.props)){spec.writeProp(el,propName,options.props[propName]);}}}
const jsonAttrsToRemove=[];for (const attr of el.attributes){if (attr.name.startsWith('json-')){const propName=kebabToCamel(attr.name.slice(5));const scriptId=attr.value;const scriptEl=document.getElementById(scriptId);const warn=(why,tip)=>console.warn(`[${el.tagName}] json-${propName}: ${why}\n  Tip: ${tip}`);const hydrate=(text,onError)=>{let parsed;try{parsed=JSON.parse(text);}catch (e){onError(e);return;}
if (spec.isDeclared(propName)){const change=spec.commitProp(el,propName,parsed,true);if (change) spec.deliver(el,[change]);}else{spec.writeProp(el,propName,parsed);}};if (scriptEl&&scriptEl.type==='application/json'){hydrate(scriptEl.textContent,e=>warn(`invalid JSON in #${scriptId} (${e.message})`,`fix the JSON in <script id="${scriptId}">`));}else if (!scriptEl){hydrate(scriptId,e=>warn(`no element #${scriptId}, and not inline JSON (${e.message})`,`add <script type="application/json" id="${scriptId}">, or give inline JSON`));}else{warn(`#${scriptId} has type "${scriptEl.type||'(none)'}"`,'add type="application/json" to the script tag');}
jsonAttrsToRemove.push(attr.name);}}
for (const attrName of jsonAttrsToRemove){el.removeAttribute(attrName);}}
const componentDefinitions=new Map();const FRAMEWORK_COPY=Symbol.for('vdx.framework');if (globalThis[FRAMEWORK_COPY]) console.warn('[VDX] a second copy of the framework loaded on this page (lib/ and dist/, or two paths): components from one are not ordered with the other. Load one copy; the cl-* components use the one at ../../lib/framework.js.');globalThis[FRAMEWORK_COPY]=true;let drainDepth=0,drainStopped=false,nestedFrom=null;const quiet=(until)=>!hasPendingEffects()&&!hasPendingDOMUpdates(until);const commitRounds={_loopName:'the commit'};function flushAll(source='flushSync',ask=true,until=SETTLE_ALL){if (drainStopped) return;if (drainDepth>=MAX_FLUSH_NESTING){nestedFrom=nestedFrom||source;return;}
drainDepth++;let first;try{first=collectUpdateErrors(()=>{if (until) settleAhead(until);if (drainStopped) return;for (;;){if (isFlushingEffects()?!hasPendingDOMUpdates(until):quiet(until)) return;if (loopBreaker.trigger(commitRounds)) return;flushEffects();flushDOMUpdates(until);if (drainStopped) return;if (isFlushingEffects()||quiet(until)) return;}},ask);}finally{if (--drainDepth===0) endDrain();}
if (first) throw first.error;}
function endDrain(){if (nestedFrom&&!drainStopped) console.error('[VDX] '+nestedFrom+': flushSync nested more than '+MAX_FLUSH_NESTING+' deep - finished without nesting further');drainStopped=false;nestedFrom=null;}
let loopHandler=null;function onLoopStop(fn){loopHandler=typeof fn==='function'?fn:null;}
const LOOP_TEXT='A critical error in the application occurred. If you are an end user, try reloading the page or contact the website owner if this continues. (Details are in the console.)';let loopMessage=null;function showLoopMessage(){try{const root=typeof document==='object'&&document&&(document.body||document.documentElement);if (!root) return;let m=loopMessage;if (m&&m.isConnected){if (typeof m.showPopover==='function'&&!m.matches(':popover-open')) m.showPopover();return;}
if (!m){m=loopMessage=document.createElement('div');m.setAttribute('role','alert');m.setAttribute('data-vdx-loop-stop','');m.textContent=LOOP_TEXT;const s=m.style;s.position='fixed';s.top='0';s.left='0';s.right='0';s.bottom='auto';s.width='auto';s.height='auto';s.margin='0';s.border='0';s.boxSizing='border-box';s.padding='10px 16px';s.background='#fff';s.color='#b00020';s.font='14px system-ui, sans-serif';s.textAlign='center';s.zIndex='2147483647';}
const top=typeof m.showPopover==='function';if (top) m.setAttribute('popover','manual');root.appendChild(m);if (top) m.showPopover();}catch (e){}}
loopBreaker.onTrip((error)=>{console.error(error.message);retireSettleQueue();dropPendingDOMUpdates();if (drainDepth>0) drainStopped=true;if (loopHandler){const fn=loopHandler;setTimeout(()=>{try{const r=fn(error);if (r&&typeof r.then==='function') r.then(null,(e)=>{showLoopMessage();throwLater(e);});}catch (e){showLoopMessage();throw e;}});}else showLoopMessage();throwLater(error);return true;});const MAX_FLUSH_NESTING=10;registerFrameFlush((until)=>{flushAll('commit',false,until||null);});loopBreaker.onResume(()=>{flushAll('commit',false,SETTLE_ALL);});registerNextRenderFlush(()=>{if (!hasPendingDOMUpdates()) return'idle';const verdict=loopBreaker.trigger(commitRounds);if (verdict) return verdict===LOOP_DEFER?'deferred':'stopped';drainDepth++;let stopped;try{collectUpdateErrors(flushDOMUpdates,false);}finally{stopped=drainStopped;if (--drainDepth===0) endDrain();}
return stopped?'stopped':'worked';});const flushRenders=()=>flushAll();function flushSync(fn){const result=fn();flushAll();return result;}
let debugPropSetHook=null;const processedStylesCache=new Map();function stripCSSComments(css){let result='';let i=0;const len=css.length;while (i<len){if (css[i]==='/'&&i+1<len&&css[i+1]==='*'){i+=2;while (i<len-1&&!(css[i]==='*'&&css[i+1]==='/')){i++;}
i+=2;result+=' ';}else{result+=css[i];i++;}}
return result;}
function namespaceKeyframes(css,tagName){const keyframeNames=new Set();const keyframeRegex=/@(?:-webkit-)?keyframes\s+([a-zA-Z_][\w-]*)/g;let match;while ((match=keyframeRegex.exec(css))!==null){keyframeNames.add(match[1]);}
if (keyframeNames.size===0){return css;}
const prefix=tagName+'--';let result=css.replace(/@(-webkit-)?keyframes\s+([a-zA-Z_][\w-]*)/g,(match,webkit,name)=>{if (keyframeNames.has(name)){return`@${webkit||''}keyframes ${prefix}${name}`;}
return match;});for (const name of keyframeNames){const animationRegex=new RegExp(`(animation(?:-name)?\\s*:[^;]*?)\\b(${name})\\b`,'g');result=result.replace(animationRegex,`$1${prefix}${name}`);}
return result;}
function expandHost(css,tagName){let out='';let i=0;for (;;){const at=css.indexOf(':host',i);if (at===-1) return out+css.slice(i);out+=css.slice(i,at);let j=at+5;const isContext=css.startsWith('-context(',j);if (isContext){j+=8;}else if (/[-\w]/.test(css[j]??'')){out+=':host';i=j;continue;}
let arg=null;if (css[j]==='('){let depth=0;let k=j;for (;k<css.length;k++){if (css[k]==='(') depth++;else if (css[k]===')'&&--depth===0) break;}
arg=css.slice(j+1,k).trim();j=k+1;}
out+=isContext?`${tagName}:is(${arg} *)`:tagName+(arg??'');i=j;}}
function readBlock(css,i){let depth=1,body='';while (i<css.length){const ch=css[i];if (ch==='"'||ch==="'"){let j=i+1;while (j<css.length&&css[j]!==ch) j+=css[j]==='\\'?2:1;body+=css.slice(i,j+1);i=j+1;continue;}
if (ch==='{') depth++;else if (ch==='}'&&--depth===0) return[body,i+1];body+=ch;i++;}
return[body,i];}
const UNSCOPED_AT_RULE=/^@(-webkit-)?(keyframes|font-face|property|page|counter-style|font-feature-values)\b/i;function scopeComponentStyles(css,tagName){let result='';let i=0;css=stripCSSComments(css);css=namespaceKeyframes(css,tagName);css=expandHost(css,tagName);const len=css.length;while (i<len){while (i<len&&/\s/.test(css[i])){result+=css[i];i++;}
if (i>=len) break;if (css[i]==='@'){let j=i;while (j<len&&css[j]!=='{'&&css[j]!==';'){j++;}
if (css[j]!=='{'){result+=css.substring(i,j+1);i=j+1;continue;}
const atRuleDecl=css.substring(i,j);result+=css.substring(i,j+1);const[atRuleBody,next]=readBlock(css,j+1);i=next;result+=UNSCOPED_AT_RULE.test(atRuleDecl)?atRuleBody:scopeComponentStyles(atRuleBody,tagName);result+='}';continue;}
let selector='';while (i<len&&css[i]!=='{'){selector+=css[i];i++;}
selector=selector.trim();if (!selector){if (i<len){result+=css[i];i++;}
continue;}
if (i<len&&css[i]==='{'){i++;}
let body;[body,i]=readBlock(css,i);const scopedSelector=scopeSelector(selector,tagName);result+=`${scopedSelector} { ${body} }\n`;}
return result;}
function splitSelectorList(selector){const parts=[];let depth=0;let quote=null;let start=0;for (let i=0;i<selector.length;i++){const ch=selector[i];if (quote){if (ch===quote&&selector[i-1]!=='\\') quote=null;}else if (ch==='"'||ch==="'"){quote=ch;}else if (ch==='('||ch==='['){depth++;}else if (ch===')'||ch===']'){if (depth>0) depth--;}else if (ch===','&&depth===0){parts.push(selector.slice(start,i));start=i+1;}}
parts.push(selector.slice(start));return parts;}
function scopeSelector(selector,tagName){const selectors=splitSelectorList(selector).map(s=>s.trim());return selectors.map(sel=>{if (sel==='*'||sel==='body'||sel==='html'||sel.startsWith('@')){return sel;}
if (sel.startsWith(tagName)){const next=sel[tagName.length];if (next===undefined||/[\s>+~.:#[(]/.test(next)){return sel;}}
return`${tagName} ${sel}`;}).join(', ');}
const DOM_RESERVED_METHODS=new Set(['remove','append','prepend','before','after','replaceWith','replaceChildren','appendChild','removeChild','insertBefore','replaceChild','cloneNode','normalize','contains','insertAdjacentElement','insertAdjacentHTML','insertAdjacentText','closest','matches','querySelector','querySelectorAll','getRootNode','getAttribute','setAttribute','removeAttribute','toggleAttribute','hasAttribute','hasAttributes','getAttributeNames','getAttributeNode','setAttributeNode','removeAttributeNode','addEventListener','removeEventListener','dispatchEvent']);function validateDefinition(name,options){for (const collection of['methods','computed']){if (!options[collection]) continue;for (const memberName of Object.keys(options[collection])){if (DOM_RESERVED_METHODS.has(memberName)){const kind=collection==='methods'?'method':'computed';throw new Error(`[${name}] ${kind} "${memberName}" would shadow the native DOM method `+`Element.${memberName}() and break rendering - rename it`);}}}
if (options.props&&options.methods){for (const methodName of Object.keys(options.methods)){if (Object.prototype.hasOwnProperty.call(options.props,methodName)){throw new Error(`[${name}] method "${methodName}" clashes with a prop with the same name - rename one`);}}}}
function validComputedNames(name,options){const names=[];if (!options.computed) return names;for (const[cname,getter]of Object.entries(options.computed)){if (typeof getter!=='function'){console.warn(`[${name}] Skipping computed "${cname}" - must be a plain function`);continue;}
if (RESERVED_PROP_NAMES.has(cname)||cname==='children'||cname==='slots'||cname==='style'||(options.props&&cname in options.props)||(options.methods&&cname in options.methods)){console.warn(`[${name}] Skipping computed "${cname}" - name conflicts with a prop, method, or reserved name`);continue;}
names.push(cname);}
return names;}
function captureLightDom(el){if (el.childNodes.length===0) return;const defaultChildren=[];const namedSlots=Object.create(null);for (const child of Array.from(el.childNodes)){if (child.nodeType===Node.ELEMENT_NODE){const slotName=child.getAttribute('slot');if (slotName){child.removeAttribute('slot');if (!namedSlots[slotName]) namedSlots[slotName]=[];namedSlots[slotName].push(child);}else{defaultChildren.push(child);}}else if (child.nodeType===Node.COMMENT_NODE||(child.nodeType===Node.TEXT_NODE&&/[^ \t\n\f\r]/.test(child.textContent))){defaultChildren.push(child);}}
el.textContent='';if (defaultChildren.length>0||Object.keys(namedSlots).length>0){el.props.children=defaultChildren;el.props.slots=namedSlots;}}
const onConnectOf=(el,fn)=>{(el._onConnect||(el._onConnect=[])).push(fn);};function installStateFields(el,state){let host;for (const key of Object.keys(state)){const v=state[key];if (v!==null&&typeof v==='object'&&v[STATE_FIELD]){if (!host) host={track:()=>track(el._propsVersion,'v'),onProps:(fn)=>{(el._onProps||(el._onProps=[])).push(fn);},onConnect:(fn)=>onConnectOf(el,fn),mounted:()=>!!el._isMounted};v[STATE_FIELD](state,key,host);if (!state[STATE_FIELD_KEYS]) Object.defineProperty(state,STATE_FIELD_KEYS,{value:new Set()});state[STATE_FIELD_KEYS].add(key);}}
return state;}
function warnThenable(name){console.warn(`[VDX] <${name}>: a member named "then" makes the element a thenable - awaiting it, resolving a promise with it, or whenMounted() calls then(resolve, reject). Use another name.`);}
function runClassConstructor(el,options,name){const ownBefore=new Set(Object.getOwnPropertyNames(el));constructInstance(el,options._class);if (!options._thenChecked){options._thenChecked=true;if (Object.prototype.hasOwnProperty.call(el,'then')) warnThenable(name);}
for (const key of Object.getOwnPropertyNames(el)){if (ownBefore.has(key)) continue;const isDeclaredProp=options.props&&Object.prototype.hasOwnProperty.call(options.props,key);if (isDeclaredProp||key==='children'||key==='slots'||key==='style'){delete el[key];console.warn(`[${name}] Class field "${key}" conflicts with a `+`${isDeclaredProp?'declared prop':'reserved property'} and was removed - `+'set prop defaults in static props instead');}}
if (!isReactive(el.state)){el.state=reactive(installStateFields(el,el.state||{}));}}
function createComputeds(component,options,computedNames){const table=component._computeds={};component._gettersRun=true;for (const cname of computedNames){let materializing=false;const stub={materialize(){if (materializing) return undefined;materializing=true;let c;try{c=withoutTracking(()=>materializeComputed(component,options.computed[cname]));}finally{materializing=false;}
if (component._computeds!==table){c.dispose();return undefined;}
table[cname]=c;return c;},get(){const c=stub.materialize();return c?c.get():undefined;},dispose(){}};table[cname]=stub;}}
function materializeComputed(component,getter){let probe=component.__propsProbe;if (!probe){const realProps=component.props;probe=component.__propsProbe={flags:[],realProps};Object.defineProperty(component,'props',{get(){for (const f of probe.flags) f.touched=true;return realProps;},configurable:true,enumerable:true});}
const flag={touched:false};probe.flags.push(flag);let c;try{c=computed(()=>{if (component._propsVersion) track(component._propsVersion,'v');return getter.call(component);});}finally{probe.flags.pop();if (probe.flags.length===0){component.__propsProbe=null;Object.defineProperty(component,'props',{value:probe.realProps,writable:true,configurable:true,enumerable:true});}}
if (!flag.touched&&c._depCount()<=1){c.dispose();c={get:()=>getter.call(component),dispose(){}};}
return c;}
function injectStyles(el,options){if (!options.styles||el._stylesInjected) return;const styleId=`component-styles-${options.name||el.tagName}`;const tagName=el.tagName.toLowerCase();if (!document.getElementById(styleId)){let processedStyles=processedStylesCache.get(tagName);if (!processedStyles){processedStyles=scopeComponentStyles(options.styles,tagName);processedStylesCache.set(tagName,processedStyles);}
const styleEl=document.createElement('style');styleEl.id=styleId;styleEl.textContent=processedStyles;document.head.appendChild(styleEl);}
el._stylesInjected=true;}
function replayEarly(el,gen){const q=el._early;if (!q) return;const last=Object.create(null);for (const e of q) last[e[0]]=e[3];while (el._early){if (!isLive(el)||el._connectGen!==gen) return;const e=el._early.shift();if (!el._early.length) el._early=null;const[k,value,old,,epoch]=e;if (epoch!==getStopEpoch()) continue;if (el._pchg[k]!==last[k]||typeof el.propsChanged!=='function') continue;try{el.propsChanged(k,value,old);}catch (e){throwLater(e);}}}
function defineComponent(name,options){const source=options;if (typeof options==='function'){options=classToOptions(options);}
validateDefinition(name,options);const spec=createPropSpec(options,name);const reservedNames=RESERVED_PROP_NAMES;const{attrToProp}=spec;const computedNames=validComputedNames(name,options);class Component extends HTMLElement{constructor(){super();this.props={children:[],slots:{}};this._propsVersion={v:0};this.state=reactive(options.data?installStateFields(this,options.data.call(this)):{});if (options.stores){this.stores={};for (const[storeName,store]of Object.entries(options.stores)){if (store&&store[STORE_BRAND]){if (store._checkFieldShadow) store._checkFieldShadow();this.stores[storeName]=store;}else{this.stores[storeName]=store.state;}}}
this.refs={};if (options.methods){for (const[name,method]of Object.entries(options.methods)){this[name]=method.bind(this);}}
if (options.propsChanged){this.propsChanged=options.propsChanged.bind(this);}
this._isMounted=false;this._isDestroyed=false;this._suppressAttributeChange=false;this._connectGen=0;this._mountedHookRan=false;this._childrenCaptured=false;this._boundTasks=[];this._cleanups=[];this._ready=new Promise(resolve=>{this._resolveReady=resolve;});this._unmountResolvers=[];}
emitChange(e,value,propName='value'){if (e&&e.stopPropagation){e.stopPropagation();}
this.dispatchEvent(new CustomEvent('change',{bubbles:true,composed:true,detail:{value}}));}
nextRender(){return nextRender();}
async whenMounted(selectorOrElement){const UNMOUNTED=Symbol('unmounted');const unmounted=new Promise(resolve=>{if (this._isDestroyed) resolve(UNMOUNTED);else this._unmountResolvers.push(()=>resolve(UNMOUNTED));});const resolveTarget=()=>(typeof selectorOrElement==='string'?this.querySelector(selectorOrElement):selectorOrElement);const waitLap=()=>Promise.all([nextRender(),new Promise(resolve=>setTimeout(resolve,0))]);let waitedForReadyOn=null;while (true){if (this._isDestroyed) return null;let el=resolveTarget();if (!el){const r=await Promise.race([waitLap(),unmounted]);if (r===UNMOUNTED||this._isDestroyed) return null;continue;}
const tag=el.tagName?el.tagName.toLowerCase():'';const isCustom=tag.includes('-');if (isCustom){if (!customElements.get(tag)){const defined=customElements.whenDefined(tag).then(()=>'defined');const r=await Promise.race([defined,unmounted]);if (r===UNMOUNTED||this._isDestroyed) return null;}
if (el._ready){const r=await Promise.race([el._ready,unmounted]);if (r===UNMOUNTED||this._isDestroyed) return null;if (!el.isConnected){const r2=await Promise.race([waitLap(),unmounted]);if (r2===UNMOUNTED||this._isDestroyed) return null;continue;}}else if (waitedForReadyOn!==el){waitedForReadyOn=el;const r=await Promise.race([waitLap(),unmounted]);if (r===UNMOUNTED||this._isDestroyed) return null;continue;}}
return el;}}
createTask(fn){const task=createTask(fn);this._boundTasks.push(task);return task;}
connectedCallback(){if (!this.isConnected) return;if (this._isDestroyed){this._isDestroyed=false;}
const gen=++this._connectGen;const isReconnect=this._childrenCaptured;this._parseAttributes();this._isMounted=true;if (this._onConnect) for (const fn of this._onConnect) fn(true);if (!this._resolveReady){this._ready=new Promise(resolve=>{this._resolveReady=resolve;});}
if (!isReconnect){captureLightDom(this);this._childrenCaptured=true;}else if (options.template){this.textContent='';}
if (options._class&&!this._classConstructed){this._classConstructed=true;runClassConstructor(this,options,name);}
if (computedNames.length>0&&!this._computeds){createComputeds(this,options,computedNames);}
if (options.template) mountTemplate(this,options,name,gen);holdNextRender();const live=this._mountJob;const job=afterCommit(()=>{try{if (this._isMounted&&this.isConnected&&!this._isDestroyed&&gen===this._connectGen){this._mountedHookRan=true;try{if (options.mounted){options.mounted.call(this);}
if (this._resolveReady){this._resolveReady(this);this._resolveReady=null;}}finally{replayEarly(this,gen);}}}finally{releaseNextRender();}},this,()=>{if (gen===this._connectGen&&this._isMounted&&this.isConnected) this._isMounted=false;if (this._resolveReady){this._resolveReady(this);this._resolveReady=null;}
releaseNextRender();});if (gen!==this._connectGen) this._mountJob=live;}
connectedMoveCallback(){}
disconnectedCallback(){this._isDestroyed=true;this._isMounted=false;this._mountJob=null;if (this._onConnect) for (const fn of this._onConnect) fn(false);if (this._unmountResolvers&&this._unmountResolvers.length>0){const resolvers=this._unmountResolvers;this._unmountResolvers=[];for (const resolve of resolvers) resolve();}
if (this._resolveReady){this._resolveReady(this);this._resolveReady=null;}
if (this._boundTasks){for (const task of this._boundTasks) task.cancel();}
if (this._cleanups&&this._cleanups.length>0){this._cleanups.forEach(fn=>fn());this._cleanups=[];}
if (this._fineGrainedCleanup){this._fineGrainedCleanup();this._fineGrainedCleanup=null;}
if (options.unmounted&&this._mountedHookRan){options.unmounted.call(this);}
this._mountedHookRan=false;if (this._computeds){for (const c of Object.values(this._computeds)){if (c&&c.dispose) c.dispose();}
this._computeds=null;}
this.refs={};}
attributeChangedCallback(name,oldValue,newValue){if (oldValue===newValue||this._suppressAttributeChange||!this.props){return;}
if (this._connectGen===0){return;}
const propName=attrToProp.get(name);if (propName){const change=spec.commitProp(this,propName,newValue,true);if (change) spec.deliver(this,[change]);}}
static get observedAttributes(){return spec.observedAttributes;}
_parseAttributes(){parseAttributes(this,options,spec);}
_beginPropBatch(){if (this._propBatch) return false;this._propBatch=[];return true;}
_endPropBatch(epoch){const changes=this._propBatch;const settle=this._propBatchSettle;this._propBatch=null;this._propBatchSettle=false;if (changes.length) spec.notifyProps(this,changes,true,epoch);else if (settle) spec.settleProps(this);}
_injectStyles(){injectStyles(this,options);}
render(){}
_resolveProp(propName,value){return spec.isDeclared(propName)?{value:spec.resolveIncoming(propName,value)}:undefined;}
$method(name){return options.methods?.[name]?.bind(this);}}
const createPropSetter=(propName)=>({get(){return this.props?this.props[propName]:undefined;},set(value){value=spec.resolveIncoming(propName,value);if (debugPropSetHook){debugPropSetHook(this.tagName||name,propName,value,this._isMounted);}
const change=spec.commitProp(this,propName,value);if (change) spec.deliver(this,[change]);},enumerable:true,configurable:true});const contentAccessor=(accessor,key)=>({get(){return this.props?this.props[key]:undefined;},set(value){if (debugPropSetHook){debugPropSetHook(this.tagName||name,accessor,value,this._isMounted);}
this.props[key]=value;if (this._propBatch) this._propBatchSettle=true;else spec.settleProps(this);},enumerable:true,configurable:true});for (const[accessor,key]of[['children','children'],['slots','slots'],['_vdxChildren','children'],['_vdxSlots','slots']]){Object.defineProperty(Component.prototype,accessor,contentAccessor(accessor,key));}
Object.defineProperty(Component.prototype,'setProps',{value:function setProps(newProps){if (!newProps||typeof newProps!=='object') return;const changes=[];for (const[propName,rawValue]of Object.entries(newProps)){if (!spec.isDeclared(propName)){if (DANGEROUS_KEYS.has(propName)||isRefusedAttr(propName,true)){console.warn(`[VDX Security] setProps() refused "${propName}"`);continue;}
this[propName]=rawValue;continue;}
const value=spec.resolveIncoming(propName,rawValue);if (debugPropSetHook){debugPropSetHook(this.tagName||name,propName,value,this._isMounted);}
const change=spec.commitProp(this,propName,value);if (change) changes.push(change);}
spec.deliver(this,changes);},writable:true,configurable:true});if (options.props){for (const propName of Object.keys(options.props)){if (reservedNames.has(propName)||propName==='children'||propName==='slots'){if (reservedNames.has(propName)){console.warn(`[VDX Security] Skipping reserved prop name: ${propName}`);}
continue;}
if (propName==='style'){console.warn(`[VDX] <${name}>: a "style" prop is never delivered - style="" lands on the host element. Use another name (cl-dialog: dialog-style).`);continue;}
Object.defineProperty(Component.prototype,propName,createPropSetter(propName));}}
for (const cname of computedNames){Object.defineProperty(Component.prototype,cname,{get(){const c=this._computeds&&this._computeds[cname];if (c) return c.get();return this._gettersRun?options.computed[cname].call(this):undefined;},enumerable:true,configurable:true});}
const existing=customElements.get(name);if (existing){const registered=componentDefinitions.get(name)||existing;if (registered._vdxSource!==source){console.warn(`[defineComponent] <${name}> is already defined; kept the first - use another tag name`);}
return registered;}
if ('then'in Component.prototype||(options.methods&&'then'in options.methods)){warnThenable(name);if (options._class) options._thenChecked=true;}
Component._vdxSource=source;customElements.define(name,Component);componentDefinitions.set(name,Component);return Component;}
let warnedNoThenFn=false;class XAwaitThen extends Component{static props={promise:null,thenFn:null,pending:null,catch:null};constructor(props){super(props);this.state={status:'pending',value:null,err:null};onConnectOf(this,(connected)=>{if (!connected) this._letGo();});}
_trackPromise(){const promise=this.props.promise;if (promise===this._trackedPromise){return;}
this._trackedPromise=promise;this._release();if (promise==null||typeof promise.then!=='function'){this.state.value=promise;this.state.err=null;this.state.status='resolved';return;}
this.state.status='pending';this.state.value=null;this.state.err=null;const tracked=promise;const sub=this._sub={el:this};promise.then(resolvedValue=>{const el=sub.el;if (el&&el._trackedPromise===tracked){el.state.value=resolvedValue;el.state.status='resolved';}},error=>{const el=sub.el;if (el&&el._trackedPromise===tracked){if (el.props.catch==null){console.error(`[${el.tagName.toLowerCase()}] Promise rejected with no catch handler:`,error);}
el.state.err=error;el.state.status='rejected';}});}
_release(){if (this._sub) this._sub.el=null;this._sub=undefined;}
_letGo(){if (this._sub&&this.state.status==='pending'){this._release();this._trackedPromise=undefined;}}
_getContent(){const{status,value,err}=this.state;const thenFn=this.props.thenFn;const pendingContent=this.props.pending;const catchFn=this.props.catch;if (status==='pending'){return pendingContent||html``;}
if (status==='rejected'){if (typeof catchFn==='function'){return catchFn(err);}
return catchFn||html``;}
if (typeof thenFn==='function'){try{return thenFn(value);}catch (err){if (typeof catchFn==='function'){return catchFn(err);}
if (catchFn){return catchFn;}
throw err;}}
if (!warnedNoThenFn&&this.props.promise!=null){warnedNoThenFn=true;console.warn('[VDX] <x-await-then>: resolved with no then-fn, so it renders nothing. Since 1.3 the prop is then-fn (not then); awaitThen(promise, fn) sets it.');}
return html``;}
template(){this._trackPromise();return this._getContent();}}
defineComponent('x-await-then',XAwaitThen);const MUTATING_METHODS=new Set(['push','pop','shift','unshift','splice','sort','reverse','fill','copyWithin']);const READ_METHODS=new Set(['map','filter','forEach','slice','find','findIndex','findLast','findLastIndex','some','every','reduce','reduceRight','indexOf','lastIndexOf','includes','join','concat','flatMap','flat','entries','keys','values','at','toSorted','toReversed','toSpliced','with']);const LIST_ITERATOR_METHODS=new Set(['entries','keys','values']);const LIST_ITERATOR_PROTO=Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));function isListIndex(key){const n=key.length;if (n===0) return false;for (let i=0;i<n;i++){const c=key.charCodeAt(i);if (c<48||c>57) return false;}
return true;}
function versionedList(initialArray){const target=untracked(Array.isArray(initialArray)?initialArray.slice():[]);Object.defineProperty(target,SELF_MANAGED,{value:true,enumerable:false});const versionCell={v:0};const bump=()=>{versionCell.v++;trigger(versionCell,'v');};const trackVersion=()=>{track(versionCell,'v');};const readers={};const proxy=new Proxy(target,{get(arr,key,receiver){if (key==='version'){trackVersion();return versionCell.v;}
if (key==='touch'){return bump;}
if (key==='replace'){return (next)=>{const len=next?next.length:0;arr.length=len;for (let i=0;i<len;i++) arr[i]=next[i];bump();};}
if (key==='length'||(typeof key==='string'&&isListIndex(key))){trackVersion();return arr[key];}
if (key===Symbol.iterator||(typeof key==='string'&&READ_METHODS.has(key))){const method=Array.prototype[key];if (typeof method==='function'){if (key===Symbol.iterator||LIST_ITERATOR_METHODS.has(key)){return readers[key]||(readers[key]=function (...args){const raw=method.apply(arr,args);const it=Object.create(LIST_ITERATOR_PROTO);it.next=()=>{trackVersion();return raw.next();};return it;});}
return readers[key]||(readers[key]=function (...args){trackVersion();return method.apply(arr,args);});}}
const value=Reflect.get(arr,key,receiver);if (typeof value==='function'&&MUTATING_METHODS.has(key)){return function (...args){const result=Array.prototype[key].apply(arr,args);bump();return result===arr?receiver:result;};}
return value;},set(arr,key,value,receiver){const result=Reflect.set(arr,key,value,receiver);if (key==='length'||(typeof key==='string'&&isListIndex(key))){bump();}
return result;},deleteProperty(arr,key){const result=Reflect.deleteProperty(arr,key);if (typeof key==='string'&&isListIndex(key)){bump();}
return result;}});return proxy;}
const VERSION='1.4.0';export{VERSION,defineComponent,flushRenders,flushSync,onLoopStop,Component,moveNode,setForceMoveFallback,usesMoveBefore,STATE_FIELD,reactive,createEffect,createRoot,setEffectErrorHandler,trackAllDependencies,trackMutations,isReactive,watch,computed,memo,untracked,isUntracked,withoutTracking,flushEffects,nextRender,reactiveSet,reactiveMap,isReactiveCollection,versionedList,createTask,html,raw,when,each,memoEach,createMemoCache,awaitThen,contain,boolProp,pruneTemplateCache,clearTemplateCache,isHtml,isRaw,isContain,isMemoEach,isWhen,createStore,Store,};
//# sourceMappingURL=framework.js.map
