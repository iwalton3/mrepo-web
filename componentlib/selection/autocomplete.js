import {linked,resetLinked,isWritten} from '../../lib/utils.js';import {defineComponent,html,when,each,boolProp,Component} from '../../lib/framework.js';import {createAnchoredOverlay} from '../../lib/overlay.js';let autocompleteIdCounter=0;export class ClAutocomplete extends Component{static props={value:'',suggestions:[],placeholder:'',disabled:false,label:'',minlength:1,delay:300}
constructor(props){super(props);this.state={value:linked(()=>this.props.value),inputValue:linked(()=>this.labelFor(this.state.value),{deps:()=>[this.state.value],keep:(t)=>{const v=this.state.value;return t===(v==null?'':String(v))||t===this.labelFor(v);}}),showSuggestions:false,filteredSuggestions:[],timeout:null,activeIndex:-1,lastPick:null,autocompleteId:`cl-autocomplete-${++autocompleteIdCounter}`};this._overlay=createAnchoredOverlay(this,{anchor:()=>this.querySelector('input'),panel:()=>this.querySelector('.suggestions-panel'),placement:'bottom-start',offset:4,matchAnchorWidth:true,onDismiss:()=>this._hideSuggestions()});}
labelFor(value){const pick=this.state.lastPick;if (pick&&pick.value===value) return pick.label;const match=(this.props.suggestions||[]).find(s=>typeof s==='object'&&s&&s.value===value);if (match) return match.label;return value==null?'':String(value);}
get valueLabel(){return this.labelFor(this.state.value);}
reset(name){if (this.state.timeout){clearTimeout(this.state.timeout);this.state.timeout=null;}
this._pending=null;resetLinked(this.state,name);if (name==='value') resetLinked(this.state,'inputValue');}
propsChanged(prop){if (prop==='suggestions'&&this.state.showSuggestions){this.filterSuggestions(this.state.inputValue);}}
mounted(){if (this._pending!=null) this._commitLater(this._pending);}
unmounted(){this._overlay.destroy();if (this.state.timeout){clearTimeout(this.state.timeout);this.state.timeout=null;}}
async _syncOverlay(){await this.nextRender();if (!this.state.showSuggestions) return;if (this._overlay.isOpen) this._overlay.reposition();else this._overlay.open();}
_hideSuggestions(){this._overlay.close();this.state.showSuggestions=false;this.state.activeIndex=-1;}
handleInput(e){const value=e.target.value;this.state.inputValue=value;this._commitLater(value);}
_commitLater(value){if (this.state.timeout) clearTimeout(this.state.timeout);this._pending=value;this.state.timeout=setTimeout(()=>{this.state.timeout=null;this._pending=null;if (!isWritten(this.state,'inputValue')||this.state.inputValue!==value) return;this.filterSuggestions(value);this.state.value=value;this.emitChange(null,value);},this.props.delay);}
filterSuggestions(value){if (!value||value.length<this.props.minlength){this.state.filteredSuggestions=[];this._hideSuggestions();return;}
const filter=value.toLowerCase();const filtered=(this.props.suggestions||[]).filter(suggestion=>{const text=typeof suggestion==='object'?suggestion.label:suggestion;return String(text).toLowerCase().includes(filter);});this.state.filteredSuggestions=filtered;if (filtered.length>0){this.state.showSuggestions=true;this.state.activeIndex=0;this._syncOverlay();}else{this._hideSuggestions();}}
selectSuggestion(suggestion){const value=typeof suggestion==='object'?suggestion.value:suggestion;const displayValue=typeof suggestion==='object'?suggestion.label:suggestion;if (this.state.timeout){clearTimeout(this.state.timeout);this.state.timeout=null;}
this._pending=null;this.state.lastPick={value,label:displayValue};resetLinked(this.state,'inputValue');this._hideSuggestions();this.state.value=value;this.emitChange(null,value);}
handleBlur(){setTimeout(()=>this._hideSuggestions(),200);}
getSuggestionLabel(suggestion){return typeof suggestion==='object'?suggestion.label:suggestion;}
getOptionId(index){return`${this.state.autocompleteId}-option-${index}`;}
handleKeyDown(e){const suggestions=this.state.filteredSuggestions;switch (e.key){case'ArrowDown':e.preventDefault();if (this.state.showSuggestions){this.state.activeIndex=Math.min(this.state.activeIndex+1,suggestions.length-1);this._scrollActiveIntoView();}
break;case'ArrowUp':e.preventDefault();if (this.state.showSuggestions){this.state.activeIndex=Math.max(this.state.activeIndex-1,0);this._scrollActiveIntoView();}
break;case'Enter':if (this.state.showSuggestions&&this.state.activeIndex>=0){e.preventDefault();const suggestion=suggestions[this.state.activeIndex];if (suggestion) this.selectSuggestion(suggestion);}
break;case'Escape':if (this.state.showSuggestions){e.preventDefault();this._hideSuggestions();}
break;}}
async _scrollActiveIntoView(){await this.nextRender();const activeOption=this.querySelector('.suggestion.active');if (activeOption){activeOption.scrollIntoView({block:'nearest'});}}
handleSuggestionMouseEnter(index){this.state.activeIndex=index;}
template(){const inputId=`${this.state.autocompleteId}-input`;const labelId=`${this.state.autocompleteId}-label`;const listboxId=`${this.state.autocompleteId}-listbox`;const activeDescendant=this.state.activeIndex>=0?this.getOptionId(this.state.activeIndex):undefined;return html`
<div class="cl-autocomplete-wrapper">
${when(this.props.label,html`
<label class="cl-label" id="${labelId}" for="${inputId}">${this.props.label}</label>
`)}
<div class="autocomplete-container">
<input type="text" id="${inputId}" role="combobox" aria-autocomplete="list" aria-expanded="${this.state.showSuggestions?'true':'false'}" aria-controls="${listboxId}" aria-activedescendant="${activeDescendant}" aria-labelledby="${this.props.label?labelId:undefined}" value="${this.state.inputValue}" placeholder="${this.props.placeholder}" disabled="${boolProp(this.props.disabled)}" on-input="handleInput" on-keydown="handleKeyDown" on-blur="handleBlur">
${when(this.state.showSuggestions,html`
<div class="suggestions-panel" popover="manual" role="listbox" id="${listboxId}" aria-labelledby="${this.props.label?labelId:undefined}">
${each(this.state.filteredSuggestions,(suggestion,index)=>html`
<div class="suggestion ${this.state.activeIndex===index?'active':''}" role="option" id="${this.getOptionId(index)}" aria-selected="${this.state.activeIndex===index?'true':'false'}" on-click="${()=>this.selectSuggestion(suggestion)}" on-mouseenter="${()=>this.handleSuggestionMouseEnter(index)}">
${this.getSuggestionLabel(suggestion)}
</div>
`)}
</div>
`)}
</div>
</div>
`;}
static styles=`
        :host {
            display: block;
        }

        .cl-autocomplete-wrapper {
            position: relative;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .cl-label {
            font-size: 14px;
            font-weight: 500;
            color: var(--text-color, #333);
        }

        .autocomplete-container {
            position: relative;
        }

        input {
            width: 100%;
            font-family: inherit;
            font-size: 14px;
            padding: 10px 12px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px;
            background: var(--input-bg, #fff);
            color: var(--text-color, #333);
            transition: all 0.2s;
        }

        input:focus {
            outline: none;
            border-color: var(--primary-color, #007bff);
            box-shadow: 0 0 0 3px rgba(0, 123, 255, 0.1);
        }

        input:disabled {
            background: var(--disabled-bg, #e9ecef);
            cursor: not-allowed;
            opacity: 0.6;
        }

        .suggestions-panel {
            /* Positioned by createAnchoredOverlay (top layer). inset/margin reset
               the UA popover defaults; placement is written inline. */
            inset: auto;
            margin: 0;
            color: inherit;   /* UA [popover] forces color:CanvasText; keep theme (dark mode) */
            box-sizing: border-box;
            background: var(--card-bg, white);
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            max-height: 250px;
            overflow-y: auto;
        }

        .suggestion {
            padding: 10px 12px;
            cursor: pointer;
            transition: background 0.2s;
            font-size: 14px;
        }

        .suggestion:hover,
        .suggestion.active {
            background: var(--hover-bg, #f8f9fa);
        }
    `}
export default defineComponent('cl-autocomplete',ClAutocomplete);