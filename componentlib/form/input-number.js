import {defineComponent,html,when,boolProp,Component} from '../../lib/framework.js';let inputNumberIdCounter=0;const NUMERIC_RE=/^[+-]?(\d+\.?\d*|\.\d+)$/;function isNumericString(str){return NUMERIC_RE.test(String(str).trim());}
function decimalPlaces(str){const s=String(str);const dot=s.indexOf('.');return dot===-1?0:s.length-dot-1;}
function scaleToBigInt(str,places){let s=String(str).trim();if (!isNumericString(s)) s='0';const neg=s[0]==='-';s=s.replace(/^[+-]/,'');let[int='0',frac='']=s.split('.');if (int==='') int='0';frac=(frac+'0'.repeat(places)).slice(0,places);const digits=(int+frac).replace(/\D/g,'')||'0';const big=BigInt(digits);return neg?-big:big;}
function formatFromBigInt(big,places){const neg=big<0n;let s=(neg?-big:big).toString();if (places===0) return (neg?'-':'')+s;s=s.padStart(places+1,'0');const int=s.slice(0,s.length-places);const frac=s.slice(s.length-places);return (neg?'-':'')+int+'.'+frac;}
function decimalStep(valueStr,stepStr,dir){const places=Math.max(decimalPlaces(valueStr),decimalPlaces(stepStr));const v=scaleToBigInt(valueStr,places);const s=scaleToBigInt(stepStr,places);return formatFromBigInt(v+BigInt(dir)*s,places);}
function compareDecimal(a,b){const places=Math.max(decimalPlaces(a),decimalPlaces(b));const av=scaleToBigInt(a,places);const bv=scaleToBigInt(b,places);return av<bv?-1:av>bv?1:0;}
function isBounded(bound){return bound!==null&&bound!==undefined&&bound!=='';}
export class ClInputNumber extends Component{static props={value:0,min:null,max:null,step:1,disabled:false,label:'',showbuttons:true,orientation:'auto',mode:'number',error:''}
constructor(props){super(props);this.state={inputId:`cl-input-number-${++inputNumberIdCounter}`};}
isStringMode(){return this.props.mode==='string';}
valueString(){const v=this.props.value;return (v===null||v===undefined)?'':String(v);}
clampString(str){if (!isNumericString(str)) return str;if (isBounded(this.props.min)&&compareDecimal(str,this.props.min)<0){return String(this.props.min);}
if (isBounded(this.props.max)&&compareDecimal(str,this.props.max)>0){return String(this.props.max);}
return str;}
coerceOut(str){if (this.isStringMode()) return str;const n=parseFloat(str);return Number.isNaN(n)?0:n;}
handleInput(e){if (this.isStringMode()){this._emit(null,e.target.value);return;}
const n=parseFloat(e.target.value);if (!Number.isNaN(n)&&this.inRange(n)) this._emit(null,n);}
_emit(e,value){this._lastEmitted=value;this.emitChange(e,value);}
inRange(n){return!(isBounded(this.props.min)&&n<parseFloat(this.props.min))&&!(isBounded(this.props.max)&&n>parseFloat(this.props.max));}
handleChange(e){if (e&&e.stopPropagation){e.stopPropagation();}
const last=this._lastEmitted;this._lastEmitted=undefined;if (this.isStringMode()){const text=this.clampString(e.target.value);if (text!==last) this.emitChange(e,text);return;}
const typed=parseFloat(e.target.value);const value=this.clampNumber(Number.isNaN(typed)?0:typed);if (value!==typed) e.target.value=String(value);if (value!==last) this.emitChange(e,value);}
reset(name){this.nextRender().then(()=>{const field=this.querySelector('input');if (field&&field.value!==this.valueString()) field.value=this.valueString();});}
increment(){this.stepBy(1);}
decrement(){this.stepBy(-1);}
stepBy(dir){if (boolProp(this.props.disabled)) return;const next=decimalStep(this.valueString()||'0',String(this.props.step),dir);const clamped=this.clampString(next);this._emit(null,this.coerceOut(clamped));}
clampNumber(value){if (isBounded(this.props.min)&&value<parseFloat(this.props.min)) value=parseFloat(this.props.min);if (isBounded(this.props.max)&&value>parseFloat(this.props.max)) value=parseFloat(this.props.max);return value;}
template(){const valStr=this.valueString();const canDecrement=!isBounded(this.props.min)||compareDecimal(valStr||'0',this.props.min)>0;const canIncrement=!isBounded(this.props.max)||compareDecimal(valStr||'0',this.props.max)<0;const inputId=this.state.inputId;const errorId=`${inputId}-error`;const hasError=!!this.props.error;const stringMode=this.isStringMode();const orientation=this.props.orientation||'auto';const layoutClass=orientation==='vertical'?'layout-vertical':orientation==='horizontal'?'layout-horizontal':'layout-auto';const containerClass=`input-number-container ${layoutClass}`+(boolProp(this.props.showbuttons)?' has-buttons':'');return html`
<div class="cl-input-wrapper">
${when(this.props.label,html`
<label class="cl-label" for="${inputId}">${this.props.label}</label>
`)}
<div class="${containerClass}">
${when(boolProp(this.props.showbuttons),html`
<button type="button" class="btn-decrement" disabled="${boolProp(this.props.disabled)||!canDecrement}" aria-label="Decrease value" on-click="decrement">−</button>
`)}
<input type="${stringMode?'text':'number'}" inputmode="${stringMode?'decimal':undefined}" id="${inputId}" value="${this.props.value}" min="${stringMode?undefined:this.props.min}" max="${stringMode?undefined:this.props.max}" step="${stringMode?undefined:this.props.step}" disabled="${boolProp(this.props.disabled)}" aria-invalid="${hasError?'true':undefined}" aria-describedby="${hasError?errorId:undefined}" on-input="handleInput" on-change="handleChange">
${when(boolProp(this.props.showbuttons),html`
<button type="button" class="btn-increment" disabled="${boolProp(this.props.disabled)||!canIncrement}" aria-label="Increase value" on-click="increment">+</button>
`)}
</div>
${when(this.props.error,html`
<small class="error-text" id="${errorId}" role="alert">${this.props.error}</small>
`)}
</div>
`;}
static styles=`
        :host {
            display: block;
            /* Establish a query container so the control can react to its own
               width and collapse to a vertical layout when cramped. */
            container-type: inline-size;
            max-width: 100%;
        }

        .cl-input-wrapper {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .cl-label {
            font-size: 14px;
            font-weight: 500;
            color: var(--text-color, #333);
        }

        .input-number-container {
            display: flex;
            align-items: stretch;
            box-sizing: border-box;
            max-width: 100%;
        }

        input {
            font-family: inherit;
            font-size: 14px;
            padding: 10px 12px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px;
            background: var(--input-bg, #fff);
            color: var(--text-color, #333);
            flex: 1;
            min-width: 0;
            box-sizing: border-box;
            text-align: center;
        }

        input:focus {
            outline: none;
            position: relative;
            z-index: 1;
        }

        input:disabled {
            background: var(--disabled-bg, #e9ecef);
            cursor: not-allowed;
            opacity: 0.6;
        }

        button {
            font-size: 16px;
            font-weight: bold;
            padding: 0 16px;
            border: 1px solid var(--input-border, #ced4da);
            background: var(--button-bg, #f8f9fa);
            color: var(--text-color, #333);
            cursor: pointer;
            transition: background 0.2s;
            user-select: none;
            box-sizing: border-box;
            white-space: nowrap;
        }

        button:hover:not(:disabled) {
            background: var(--button-hover-bg, #e9ecef);
        }

        button:active:not(:disabled) {
            background: var(--button-active-bg, #dee2e6);
        }

        button:disabled {
            cursor: not-allowed;
            opacity: 0.4;
        }

        /* Hide the native spinner arrows only when our own buttons are shown
           (Firefox shows them by default; WebKit needs the pseudo-element). */
        .has-buttons input[type=number] {
            -moz-appearance: textfield;
            appearance: textfield;
        }
        .has-buttons input::-webkit-outer-spin-button,
        .has-buttons input::-webkit-inner-spin-button {
            -webkit-appearance: none;
            margin: 0;
        }

        /* --- Horizontal layout: [-][input][+] ------------------------------ */
        .has-buttons.layout-horizontal input,
        .has-buttons.layout-auto input {
            border-radius: 0;
            border-left: none;
            border-right: none;
        }
        .has-buttons.layout-horizontal .btn-decrement,
        .has-buttons.layout-auto .btn-decrement {
            border-radius: 4px 0 0 4px;
        }
        .has-buttons.layout-horizontal .btn-increment,
        .has-buttons.layout-auto .btn-increment {
            border-radius: 0 4px 4px 0;
        }

        /* --- Vertical layout: input on the left, stacked +/- on the right ---
           Same DOM order [-][input][+] is re-flowed with grid so we never
           duplicate markup. */
        .has-buttons.layout-vertical {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            grid-template-rows: 1fr 1fr;
        }
        .has-buttons.layout-vertical input {
            grid-column: 1;
            grid-row: 1 / 3;
            border-radius: 4px 0 0 4px;
            border-right: none;
        }
        /* line-height:1 keeps the two stacked buttons shorter than the input's
           intrinsic height, so the input governs the control height and it
           matches the standard text input (no taller "vertical" variant). */
        .has-buttons.layout-vertical .btn-increment {
            grid-column: 2;
            grid-row: 1;
            padding: 0 12px;
            line-height: 1;
            border-radius: 0 4px 0 0;
            border-bottom: none;
        }
        .has-buttons.layout-vertical .btn-decrement {
            grid-column: 2;
            grid-row: 2;
            padding: 0 12px;
            line-height: 1;
            border-radius: 0 0 4px 0;
        }

        /* Auto: collapse to the vertical grid when the control is too narrow
           to comfortably fit the horizontal buttons. */
        @container (max-width: 150px) {
            .has-buttons.layout-auto {
                display: grid;
                grid-template-columns: minmax(0, 1fr) auto;
                grid-template-rows: 1fr 1fr;
            }
            .has-buttons.layout-auto input {
                grid-column: 1;
                grid-row: 1 / 3;
                border: 1px solid var(--input-border, #ced4da);
                border-right: none;
                border-radius: 4px 0 0 4px;
            }
            .has-buttons.layout-auto .btn-increment {
                grid-column: 2;
                grid-row: 1;
                padding: 0 12px;
                line-height: 1;
                border-radius: 0 4px 0 0;
                border-bottom: none;
            }
            .has-buttons.layout-auto .btn-decrement {
                grid-column: 2;
                grid-row: 2;
                padding: 0 12px;
                line-height: 1;
                border-radius: 0 0 4px 0;
            }
        }

        .error-text {
            font-size: 12px;
            color: var(--error-color, #dc3545);
        }
    `}
export default defineComponent('cl-input-number',ClInputNumber);