/*! VDX router v1.4.0 | MIT | https://vanilladx.dev | https://github.com/iwalton3/vdx-web */
import{createStore,html,defineComponent}from'./framework.js';let _router=null;function shallowEqual(a,b){if (a===b) return true;if (!a||!b) return false;const keysA=Object.keys(a);const keysB=Object.keys(b);if (keysA.length!==keysB.length) return false;for (const key of keysA){if (a[key]!==b[key]) return false;}
return true;}
export function getRouter(){return _router;}
function safeDecodeURIComponent(str){try{return decodeURIComponent(str);}catch{return str;}}
function parseQuery(queryString){if (!queryString) return{};const params={};const pairs=queryString.split('&');for (const pair of pairs){const eq=pair.indexOf('=');const key=eq===-1?pair:pair.slice(0,eq);const value=eq===-1?'':pair.slice(eq+1);if (key){params[safeDecodeURIComponent(key)]=safeDecodeURIComponent(value);}}
return params;}
function stringifyQuery(params){const pairs=[];for (const[key,value]of Object.entries(params)){if (value!=null){pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);}}
return pairs.join('&');}
function isValidCustomElementName(name){if (!name||typeof name!=='string'){return false;}
if (!name.includes('-')){return false;}
if (!/^[a-z]/.test(name)){return false;}
if (!/^[a-z][a-z0-9-]*$/.test(name)){return false;}
const reserved=['annotation-xml','color-profile','font-face','font-face-src','font-face-uri','font-face-format','font-face-name','missing-glyph'];if (reserved.includes(name)){return false;}
return true;}
function compileRoutePattern(pattern){const paramNames=[];let regexStr=pattern.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/:([a-zA-Z_][a-zA-Z0-9_]*)(\\\*)?/g,(_,paramName,star)=>{paramNames.push(paramName);return star?'(.+?)':'([^/]+)';});if (regexStr.endsWith('/')){regexStr=regexStr.slice(0,-1)+'/?';}else{regexStr=regexStr+'/?';}
return{regex:new RegExp(`^${regexStr}$`),paramNames};}
function decodePath(path){return path.replace(/(?:%[0-9a-fA-F]{2})+/g,run=>run.split(/(%2[fF]|%25)/).map(part=>(/^(?:%2[fF]|%25)$/.test(part)?part:safeDecodeURIComponent(part))).join(''));}
function joinPaths(prefix,path){if (path==='/'||path==='') return prefix;const a=prefix.endsWith('/')?prefix.slice(0,-1):prefix;const b=path.startsWith('/')?path:'/'+path;return a+b;}
function matchRoute(path,compiledPattern){const match=path.match(compiledPattern.regex);if (!match){return{match:false,params:{}};}
const params={};for (let i=0;i<compiledPattern.paramNames.length;i++){params[compiledPattern.paramNames[i]]=safeDecodeURIComponent(match[i+1]);}
return{match:true,params};}
export class Router{constructor(routes,options={}){this.routes={};this.beforeHooks=[];this.afterHooks=[];this.outletElement=null;this.loadedComponents=new Set();this._navToken=0;this._routeResolved=false;this._committedUrl=null;this._suppressHashRoute=null;this.checkCapability=options.checkCapability||null;this.onUnauthorized=options.onUnauthorized||null;this.useHTML5=this._detectRoutingMode();this.base=this._getBase();this._flattenRoutes(routes);this.currentRoute=createStore({path:'/',query:{},params:{},component:null,meta:{}});this._listeners=[];if (this.useHTML5){const popstateHandler=()=>this.handleRoute();window.addEventListener('popstate',popstateHandler);this._listeners.push({event:'popstate',handler:popstateHandler});const hashchangeHandler=()=>{const hash=window.location.hash;if (hash&&hash.startsWith('#/')){this.replace(hash.slice(1));}};window.addEventListener('hashchange',hashchangeHandler);this._listeners.push({event:'hashchange',handler:hashchangeHandler});}else{const hashchangeHandler=()=>{if (this._suppressHashRoute!=null&&window.location.hash.slice(1)===this._suppressHashRoute){this._suppressHashRoute=null;return;}
this._suppressHashRoute=null;this.handleRoute();};window.addEventListener('hashchange',hashchangeHandler);this._listeners.push({event:'hashchange',handler:hashchangeHandler});}
this.handleRoute();}
destroy(){this._listeners.forEach(({event,handler})=>{window.removeEventListener(event,handler);});this._listeners=[];this.outletElement=null;this.beforeHooks=[];this.afterHooks=[];if (_router===this){_router=null;}}
_detectRoutingMode(){const baseTag=document.querySelector('base[href]');return!!baseTag;}
_getBase(){if (this.useHTML5){const baseTag=document.querySelector('base[href]');if (baseTag){let base=baseTag.getAttribute('href');if (base==='/'){return'';}
if (base.endsWith('/')){base=base.slice(0,-1);}
return base;}
return'';}
return'';}
_flattenRoutes(routes,prefix='',inherited=undefined){for (const[path,routeConfig]of Object.entries(routes)){const config=routeConfig.require===undefined&&inherited!==undefined?{...routeConfig,require:inherited}:routeConfig;const fullPath=joinPaths(prefix,path);const compiled=compileRoutePattern(fullPath||'/');if (config.routes){this._flattenRoutes(config.routes,fullPath,config.require);const hasIndexChild='/'in config.routes||''in config.routes;if (config.component&&!hasIndexChild){this.routes[fullPath]={...config,_compiled:compiled};}else if (config.component&&hasIndexChild){console.warn(`[Router] "${fullPath||'/'}" defines both a component and an `+`index ('/') child route - the child route wins. Remove one.`);}}else{this.routes[fullPath]={...config,_compiled:compiled};}}
if (!this.routes['']){this.routes['']=this.routes['/']||{component:null,_compiled:compileRoutePattern('/')};}}
navigate(path,query={}){const queryString=stringifyQuery(query);const fullPath=queryString?`${path}?${queryString}`:path;if (this.useHTML5){const url=this.base+fullPath;window.history.pushState({path:fullPath},'',url);this.handleRoute();}else{window.location.hash=fullPath;}}
replace(path,query={}){const queryString=stringifyQuery(query);const fullPath=queryString?`${path}?${queryString}`:path;if (this.useHTML5){const url=this.base+fullPath;window.history.replaceState({path:fullPath},'',url);this.handleRoute();}else{window.location.replace(`#${fullPath}`);}}
back(){window.history.back();}
forward(){window.history.forward();}
beforeEach(fn){this.beforeHooks.push(fn);}
afterEach(fn){this.afterHooks.push(fn);}
_findRoute(path){if (!path) path='/';if (!path.startsWith('/')) path='/'+path;let route=this.routes[path];if (route){return{route,params:{}};}
if (path.endsWith('/')&&path.length>1){route=this.routes[path.slice(0,-1)];if (route){return{route,params:{}};}}
if (!path.endsWith('/')){route=this.routes[path+'/'];if (route){return{route,params:{}};}}
for (const[pattern,routeConfig]of Object.entries(this.routes)){if (!routeConfig._compiled) continue;const result=matchRoute(path,routeConfig._compiled);if (result.match){return{route:routeConfig,params:result.params};}}
return{route:this.routes['/404']||this.routes['']||{component:null},params:{}};}
async handleRoute(){const navToken=++this._navToken;let path,queryString;if (this.useHTML5){const fullPath=window.location.pathname;let relativePath=fullPath;if (this.base&&this.base.length>0&&fullPath.startsWith(this.base)){relativePath=fullPath.slice(this.base.length);}
if (!relativePath.startsWith('/')){relativePath='/'+relativePath;}
queryString=window.location.search.slice(1);[path]=relativePath.split('?');}else{const hash=window.location.hash.slice(1)||'';const qi=hash.indexOf('?');path=qi===-1?hash:hash.slice(0,qi);queryString=qi===-1?'':hash.slice(qi+1);}
if (!path) path='/';if (!path.startsWith('/')) path='/'+path;const rawFullPath=queryString?`${path}?${queryString}`:path;path=decodePath(path);const query=parseQuery(queryString);const{route,params}=this._findRoute(path);if (route.redirect){this._redirectCount=(this._redirectCount||0)+1;if (this._redirectCount>10){console.error(`[Router] Redirect loop detected (>10 hops) at "${path}" - aborting.`);this._redirectCount=0;return;}
let redirectPath=route.redirect;const encodeParam=(v)=>encodeURIComponent(v).replace(/%2F/gi,'/');const paramValues=Object.values(params);redirectPath=redirectPath.replace(/\$(\d+)/g,(token,n)=>{const v=paramValues[Number(n)-1];return v===undefined?token:encodeParam(v);});for (const[name,value]of Object.entries(params)){const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');redirectPath=redirectPath.replace(new RegExp(`:${escaped}(?![A-Za-z0-9_])`,'g'),()=>encodeParam(value));}
let redirectQuery=query;const rqi=redirectPath.indexOf('?');if (rqi!==-1){redirectQuery={...query,...parseQuery(redirectPath.slice(rqi+1))};redirectPath=redirectPath.slice(0,rqi);}
this.replace(redirectPath,redirectQuery);return;}
this._redirectCount=0;if (route.require){let allowed=false;if (typeof this.checkCapability==='function'){try{allowed=await this.checkCapability(route.require,{path,query,params,route});}catch (err){console.error(`[Router] checkCapability threw for "${path}" - denying.`,err);allowed=false;}
if (navToken!==this._navToken) return;}else{console.warn(`[Router] Route "${path}" has require: "${route.require}" but no `+`checkCapability function is configured - denying navigation. `+`Set checkCapability via enableRouting options or router.checkCapability.`);}
if (!allowed){this._committedUrl=rawFullPath;if (typeof this.onUnauthorized==='function'){this.onUnauthorized({path,query,params,require:route.require,route});}else{const fallback=this.routes['/404']||{component:'page-not-found'};this.currentRoute.set({path,query,params:{},component:fallback.component,meta:fallback.meta||{}});this._routeResolved=true;this._renderOutlet();}
return;}}
for (const hook of this.beforeHooks){const result=await hook({path,query,params,route});if (navToken!==this._navToken) return;if (result===false){this._restoreCommittedUrl(rawFullPath);return;}}
this._committedUrl=rawFullPath;if (route.load&&route.component&&!this.loadedComponents.has(route.component)){try{await route.load();this.loadedComponents.add(route.component);}catch (error){console.error(`Failed to load component for route ${path}:`,error);if (navToken!==this._navToken) return;const fallback=this.routes['/404']||{component:'page-not-found'};this.currentRoute.set({path,query,params:{},component:fallback.component,meta:fallback.meta||{}});this._routeResolved=true;this._renderOutlet();return;}
if (navToken!==this._navToken) return;}
this.currentRoute.set({path,query,params,component:route.component,meta:route.meta||{}});this._routeResolved=true;this._renderOutlet();for (const hook of this.afterHooks){await hook({path,query,params,route});if (navToken!==this._navToken) return;}}
_restoreCommittedUrl(cancelledUrl){const committed=this._committedUrl;if (committed==null||committed===cancelledUrl) return;if (this.useHTML5){if (window.location.pathname+window.location.search===this.base+cancelledUrl){window.history.replaceState({path:committed},'',this.base+committed);}}else if (window.location.hash.slice(1)===cancelledUrl){this._suppressHashRoute=committed;window.location.replace(`#${committed}`);}}
addRoutes(routes){this._flattenRoutes(routes);this.handleRoute();}
setOutlet(element){this.outletElement=element;if (this._routeResolved) this._renderOutlet();}
_renderOutlet(){if (!this.outletElement){return;}
const{component,params,query}=this.currentRoute.state;if (!component){this.outletElement.textContent='';const notFoundElement=document.createElement('page-not-found');this.outletElement.appendChild(notFoundElement);return;}
if (!isValidCustomElementName(component)){console.error(`[Router] Invalid component name: "${component}". Component names must be lowercase, contain a hyphen, and start with a letter.`);this.outletElement.textContent='';const errorElement=document.createElement('page-not-found');this.outletElement.appendChild(errorElement);return;}
if (!this.outletElement.isConnected){return;}
if (this.outletElement.closest(component)){return;}
const existingElement=this.outletElement.firstElementChild;if (existingElement&&existingElement.tagName.toLowerCase()===component){const next={};if (!shallowEqual(existingElement.params,params)){next.params=params;}
if (!shallowEqual(existingElement.query,query)){next.query=query;}
if (typeof existingElement.setProps==='function'){if (next.params||next.query){existingElement.setProps(next);}}else{if (next.params) existingElement.params=next.params;if (next.query) existingElement.query=next.query;}}else{const element=document.createElement(component);element.params=params;element.query=query;this.outletElement.innerHTML='';this.outletElement.appendChild(element);}}
url(path,query={}){const queryString=stringifyQuery(query);const fullPath=queryString?`${path}?${queryString}`:path;if (this.useHTML5){return this.base+fullPath;}else{return`#${fullPath}`;}}}
function init(){defineComponent('router-link',{props:{to:'/'},methods:{handleClick(e){if (e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey){return;}
if (_router&&_router.useHTML5){e.preventDefault();_router.navigate(this.props.to);}}},template(){const href=_router?_router.url(this.props.to):`#${this.props.to}`;return html`
<a href="${href}" on-click="handleClick">${this.props.children}</a>
`;}});if (customElements.get('router-outlet')){return;}
class RouterOutlet extends HTMLElement{connectedCallback(){}}
customElements.define('router-outlet',RouterOutlet);}
init();export function enableRouting(outlet,routes,options={}){if (_router){console.warn('[Router] enableRouting() called again - merging routes into the '+'existing router and reattaching the outlet. Call getRouter().destroy() '+'first if you want a fresh router.');if (options.checkCapability) _router.checkCapability=options.checkCapability;if (options.onUnauthorized) _router.onUnauthorized=options.onUnauthorized;_router.addRoutes(routes);_router.setOutlet(outlet);return _router;}
_router=new Router(routes,options);_router.setOutlet(outlet);return _router;}
//# sourceMappingURL=router.js.map
