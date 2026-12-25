import {linked,resetLinked} from '../../lib/utils.js';import {defineComponent,html,memoEach,when,Component,boolProp} from '../../lib/framework.js';import {createWindowing} from '../../lib/windowing.js';import {createRowGestures,gapToRemoveInsertIndex} from '../../lib/gestures.js';export class ClVirtualList extends Component{static props={items:[],itemHeight:50,bufferSize:10,renderItem:null,keyFn:null,height:'400px',emptyMessage:'No items to display',loading:false,selectable:false,selectedIndex:-1,selectedKey:null,scrollContainer:'self',reorderable:false}
constructor(props){super(props);this._win=createWindowing(this,{itemHeight:()=>Number(this.props.itemHeight)||50,buffer:()=>Number(this.props.bufferSize)||10,count:()=>(this.props.items||[]).length,fallbackHeight:()=>parseInt(this.props.height)||400});this._gestures=createRowGestures(this,{itemHeight:()=>Number(this.props.itemHeight)||50,windowing:this._win,count:()=>(this.props.items||[]).length,onReorder:(fromIndices,gap)=>{const from=fromIndices[0];const to=gapToRemoveInsertIndex(from,gap);this.dispatchEvent(new CustomEvent('reorder',{bubbles:true,composed:true,detail:{fromIndices,gap,from,to}}));}});this.state={selectedKey:linked(()=>this.props.selectedKey)};this._seenIndex=props.selectedKey===null?NaN:props.selectedIndex;}
mounted(){if (this.props.selectedIndex!==this._seenIndex){this._seenIndex=this.props.selectedIndex;this._selectIndex(this.props.selectedIndex);}
this._updateScrollContainerAttribute();this._win.attach();this._win.setScrollContainer(this.props.scrollContainer);}
unmounted(){this._win.detach();this._gestures.cancel();}
propsChanged(prop,newValue,oldValue){if (prop==='items'||prop==='itemHeight'||prop==='bufferSize'){this._win.refresh();}
if (prop==='selectedIndex'){this._seenIndex=newValue;this._selectIndex(newValue);}
if (prop==='scrollContainer'){this._updateScrollContainerAttribute();this._win.setScrollContainer(newValue);}}
_selectIndex(index){const items=this.props.items||[];if (index===-1||!(index>=0&&index<items.length)) return;const keyFn=this.props.keyFn||this._defaultKeyFn;this.state.selectedKey=keyFn(items[index],index);}
_findIndexByKey(key){if (key===null) return-1;const keyFn=this.props.keyFn||this._defaultKeyFn;const items=this.props.items||[];for (let i=0;i<items.length;i++){if (keyFn(items[i],i)===key) return i;}
return-1;}
_updateScrollContainerAttribute(){const container=this.props.scrollContainer;this.setAttribute('scroll-container',container);if (container==='self'){this.style.setProperty('--virtual-list-height',this.props.height);}}
scrollToIndex(index){this._win.scrollToIndex(index);}
scrollToTop(){this._win.scrollToTop();}
scrollToBottom(){this._win.scrollToBottom();}
handleItemClick(item,key){const index=this._findIndexByKey(key);if (boolProp(this.props.selectable)){this.state.selectedKey=key;this.dispatchEvent(new CustomEvent('select',{bubbles:true,composed:true,detail:{item,index,key}}));}
this.dispatchEvent(new CustomEvent('item-click',{bubbles:true,composed:true,detail:{item,index,key}}));}
handleKeyDown(e){if (!boolProp(this.props.selectable)) return;const items=this.props.items;if (!items||items.length===0) return;const keyFn=this.props.keyFn||this._defaultKeyFn;const currentIndex=this._findIndexByKey(this.state.selectedKey);if (e.key==='ArrowDown'){e.preventDefault();const newIndex=Math.min(currentIndex+1,items.length-1);const newKey=keyFn(items[newIndex],newIndex);this.state.selectedKey=newKey;this.scrollToIndex(newIndex);this.dispatchEvent(new CustomEvent('select',{bubbles:true,composed:true,detail:{item:items[newIndex],index:newIndex,key:newKey}}));}else if (e.key==='ArrowUp'){e.preventDefault();const newIndex=Math.max(currentIndex-1,0);const newKey=keyFn(items[newIndex],newIndex);this.state.selectedKey=newKey;this.scrollToIndex(newIndex);this.dispatchEvent(new CustomEvent('select',{bubbles:true,composed:true,detail:{item:items[newIndex],index:newIndex,key:newKey}}));}else if (e.key==='Enter'||e.key===' '){e.preventDefault();if (currentIndex>=0&&currentIndex<items.length){const key=this.state.selectedKey;this.dispatchEvent(new CustomEvent('item-click',{bubbles:true,composed:true,detail:{item:items[currentIndex],index:currentIndex,key}}));}}}
_defaultKeyFn(item,index){return item.id??item.uuid??item.key??index;}
_renderRow(item,itemKey,isSelected,absIndex){const itemHeight=Number(this.props.itemHeight)||50;const g=this._gestures;let content;if (this.props.renderItem&&typeof this.props.renderItem==='function'){content=this.props.renderItem(item,itemKey);}else{const title=item.title||item.name||item.label||String(itemKey);const subtitle=item.subtitle||item.description||'';content=html`
<div class="item-content">
<div class="item-title">${title}</div>
${when(subtitle,html`
<div class="item-subtitle">${subtitle}</div>
`)}
</div>
`;}
if (boolProp(this.props.reorderable)){return html`
<div class="virtual-list-item ${isSelected?'selected':''}" style="height: ${itemHeight}px;" data-key="${itemKey}" data-index="${absIndex}" draggable="${!g.isTouchDevice()}" on-click="${()=>this.handleItemClick(item,itemKey)}" on-dragstart="${(e)=>g.dragStart(absIndex,e)}" on-dragover="${(e)=>g.dragOver(absIndex,e)}" on-dragleave="${(e)=>g.dragLeave(e)}" on-drop="${(e)=>g.drop(absIndex,e)}" on-dragend="${(e)=>g.dragEnd(e)}">
<span class="drag-handle" aria-hidden="true" on-touchstart="${(e)=>g.handleTouchStart(absIndex,e)}" on-touchmove="${(e)=>g.handleTouchMove(e)}" on-touchend="${(e)=>g.handleTouchEnd(e)}">⣿</span>
${content}
</div>
`;}
return html`
<div class="virtual-list-item ${isSelected?'selected':''}" style="height: ${itemHeight}px;" data-key="${itemKey}" on-click="${()=>this.handleItemClick(item,itemKey)}">
${content}
</div>
`;}
reset(name){resetLinked(this.state,name);}
template(){const items=this.props.items||[];const totalHeight=this._win.totalHeight;const isSelfScroll=this.props.scrollContainer==='self';const offsetY=this._win.offsetY;const keyFn=this.props.keyFn||this._defaultKeyFn;if (boolProp(this.props.loading)){return html`
<div class="virtual-list-loading">
<cl-spinner label="Loading..."></cl-spinner>
</div>
`;}
if (items.length===0){return html`
<div class="virtual-list-empty">
<span class="empty-icon">📭</span>
<span class="empty-message">${this.props.emptyMessage}</span>
</div>
`;}
const selectedKey=boolProp(this.props.selectable)?this.state.selectedKey:null;return html`
<div class="virtual-list-container ${isSelfScroll?'':'parent-scroll'}" tabindex="${boolProp(this.props.selectable)?'0':'-1'}" on-keydown="handleKeyDown">
<div class="virtual-list-spacer" style="height: ${totalHeight}px;"></div>
<div class="virtual-list-items" style="transform: translateY(${offsetY}px);">
${memoEach(items.slice(this._win.visibleStart,this._win.visibleEnd),(item,i)=>{const itemKey=keyFn(item);const isSelected=boolProp(this.props.selectable)&&itemKey===selectedKey;const absIndex=this._win.visibleStart+i;return this._renderRow(item,itemKey,isSelected,absIndex);},(item,i)=>{const itemKey=keyFn(item);const isSelected=boolProp(this.props.selectable)&&itemKey===selectedKey;const base=isSelected?`${itemKey}-selected`:itemKey;return boolProp(this.props.reorderable)?`${base}-i${this._win.visibleStart+i}`:base;})}
</div>
</div>
`;}
static styles=`
        :host {
            display: block;
            position: relative;
            /* Windowed rows are replaced as the view scrolls/re-keys; browser
               scroll anchoring must not compensate for that churn (it walks
               the scroll position - worst on Android Chrome). The windowing
               controller also sets this on its scroll target; this covers the
               component's own subtree for any ancestor scroller. */
            overflow-anchor: none;
        }

        /* Self-scroll mode - component has its own scrollbar */
        :host(:not([scroll-container])),
        :host([scroll-container="self"]) {
            overflow-y: auto;
            overflow-x: hidden;
            height: var(--virtual-list-height, 400px);
            border: 1px solid var(--input-border, #ddd);
            border-radius: 4px;
            background: var(--input-bg, #fff);
        }

        /* Parent/window scroll mode - no border, height determined by content */
        :host([scroll-container="parent"]),
        :host([scroll-container="window"]) {
            overflow: visible;
            height: auto;
            border: none;
            background: transparent;
        }

        .virtual-list-container {
            position: relative;
            width: 100%;
            outline: none;
        }

        .virtual-list-spacer {
            width: 100%;
            pointer-events: none;
        }

        .virtual-list-items {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            will-change: transform;
        }

        .virtual-list-item {
            display: flex;
            align-items: center;
            padding: 0 16px;
            border-bottom: 1px solid var(--border-color, #eee);
            transition: background-color 0.15s;
            box-sizing: border-box;
            width: 100%;
            cursor: pointer;
        }

        .virtual-list-item:hover {
            background-color: var(--hover-bg, #f5f5f5);
        }

        .virtual-list-item.selected {
            background-color: var(--primary-color, #007bff);
            color: white;
        }

        .virtual-list-item.selected .item-subtitle {
            color: rgba(255, 255, 255, 0.8);
        }

        /* Reorder: the row being dragged */
        .virtual-list-item.dragging {
            opacity: 0.5;
        }

        /* Reorder: insertion-edge indicators. .drag-over marks the top edge
           (insert before), .drag-over-below the bottom edge (insert after). */
        .virtual-list-item.drag-over {
            box-shadow: inset 0 2px 0 0 var(--primary-color, #007bff);
        }

        .virtual-list-item.drag-over-below {
            box-shadow: inset 0 -2px 0 0 var(--primary-color, #007bff);
        }

        /* Reorder: touch drag handle (only rendered when reorderable). Sized as a
           touch-friendly hit target with a grab cursor. */
        .drag-handle {
            flex: 0 0 auto;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 32px;
            min-height: 32px;
            margin-right: 8px;
            margin-left: -8px;
            color: var(--text-muted, #999);
            font-size: 16px;
            line-height: 1;
            cursor: grab;
            touch-action: none;
            user-select: none;
            -webkit-user-select: none;
        }

        .drag-handle:active {
            cursor: grabbing;
        }

        .virtual-list-item.selected .drag-handle {
            color: rgba(255, 255, 255, 0.85);
        }

        .item-content {
            flex: 1;
            min-width: 0;
        }

        .item-title {
            font-weight: 500;
            font-size: 14px;
            color: var(--text-color, #333);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .virtual-list-item.selected .item-title {
            color: white;
        }

        .item-subtitle {
            font-size: 12px;
            color: var(--text-muted, #666);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            margin-top: 2px;
        }

        .virtual-list-loading,
        .virtual-list-empty {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            height: 100%;
            min-height: 200px;
            color: var(--text-muted, #666);
        }

        .empty-icon {
            font-size: 48px;
            margin-bottom: 16px;
            opacity: 0.5;
        }

        .empty-message {
            font-size: 14px;
        }
    `}
export default defineComponent('cl-virtual-list',ClVirtualList);