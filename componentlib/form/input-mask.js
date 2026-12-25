import {linked,resetLinked} from '../../lib/utils.js';import {defineComponent,html,when,boolProp,Component,watch} from '../../lib/framework.js';export class ClInputMask extends Component{static props={value:'',mask:'',placeholder:'',slotChar:'_',disabled:false,required:false,error:'',label:'',helptext:'',autoClear:false,unmask:false,hideError:false}
constructor(props){super(props);this.state={value:linked(()=>this.props.value),internalError:'',buffer:[],focused:false};this._seededFrom=null;this.reconcileDraft(props.value);}
propsChanged(prop){if (prop==='mask'||prop==='unmask') this.reconcileDraft();}
mounted(){this.reconcileDraft();this._stopValue=watch(()=>this.state.value,()=>this.reconcileDraft());}
unmounted(){this._stopValue();}
reset(name){resetLinked(this.state,name);this.nextRender().then(()=>{const filled=this.state.buffer.filter(c=>c).length;const value=this.state.value;const emptied=filled===0&&(value||value===0);if ((emptied||filled===this.state.buffer.length)&&!this.draftStandsForValue()){this.reseedDraft();if (!this.state.focused&&!boolProp(this.props.hideError)) this.validateInput();}});}
_inputs(v=this.state.value){return[v,this.props.mask,boolProp(this.props.unmask)];}
reconcileDraft(value=this.state.value){const now=this._inputs(value);const was=this._seededFrom;if (was&&now.every((v,i)=>v===was[i])) return;this._seededFrom=now;if (!was||!this.draftStandsForValue(value)) this.reseedDraft(value);}
draftStandsForValue(v=this.state.value){if (this.state.buffer.length!==this.getPlaceholderPositions().length) return false;const emitted=boolProp(this.props.unmask)?this.getRawValue():this.getMaskedValue();return emitted===((!v&&v!==0)?'':String(v));}
reseedDraft(v=this.state.value){this._seededFrom=this._inputs(v);this.initBuffer();if (v||v===0) this.setValueFromProp(v);const filled=this.state.buffer.filter(c=>c).length;if (filled===this.state.buffer.length||filled===0) this.state.internalError='';}
getMaskDef(char){const defs={'9':/\d/,'a':/[a-zA-Z]/,'*':/[a-zA-Z0-9]/};return defs[char];}
isMaskChar(char){return['9','a','*'].includes(char);}
getPlaceholderPositions(){const positions=[];const mask=this.props.mask||'';for (let i=0;i<mask.length;i++){if (this.isMaskChar(mask[i])){positions.push(i);}}
return positions;}
initBuffer(){const positions=this.getPlaceholderPositions();this.state.buffer=new Array(positions.length).fill('');}
setValueFromProp(value){if (!value&&value!==0){this.initBuffer();return;}
value=String(value);const mask=this.props.mask||'';const positions=this.getPlaceholderPositions();const buffer=[];let valueIdx=0;for (let i=0;i<mask.length&&valueIdx<value.length;i++){if (this.isMaskChar(mask[i])){const char=value[valueIdx];const def=this.getMaskDef(mask[i]);if (def&&def.test(char)){buffer.push(char);}
valueIdx++;}else{if (value[valueIdx]===mask[i]){valueIdx++;}}}
while (buffer.length<positions.length){buffer.push('');}
this.state.buffer=buffer;}
getRawValue(){return this.state.buffer.filter(c=>c).join('');}
getMaskedValue(){if (!this.state.buffer.some(c=>c)) return'';const mask=this.props.mask||'';let result='';let bufferIdx=0;for (let i=0;i<mask.length;i++){if (this.isMaskChar(mask[i])){const char=this.state.buffer[bufferIdx]||'';if (char){result+=char;}else{break;}
bufferIdx++;}else{result+=mask[i];}}
return result;}
bufferIdxToDisplayPos(bufferIdx){const mask=this.props.mask||'';let pos=0;let bIdx=0;for (let i=0;i<mask.length;i++){if (bIdx>=bufferIdx){return pos;}
if (this.isMaskChar(mask[i])){bIdx++;}
pos++;}
return pos;}
displayPosToBufferIdx(displayPos){const mask=this.props.mask||'';let bufferIdx=0;for (let i=0;i<displayPos&&i<mask.length;i++){if (this.isMaskChar(mask[i])){bufferIdx++;}}
return bufferIdx;}
getNextEmptyBufferIdx(){for (let i=0;i<this.state.buffer.length;i++){if (!this.state.buffer[i]){return i;}}
return this.state.buffer.length;}
handleInput(e){const before=this.getRawValue();this.bufferFromText(e.target.value);e.target.value=this.displayValue;if (this.getRawValue()!==before) this.emitInput();}
bufferFromText(text){const mask=this.props.mask||'';const chars=[...String(text)].filter(c=>c!==this.props.slotChar);const buffer=[];for (const m of mask){if (!this.isMaskChar(m)){if (chars[0]===m) chars.shift();continue;}
const def=this.getMaskDef(m);while (chars.length&&!(def&&def.test(chars[0]))) chars.shift();buffer.push(chars.length?chars.shift():'');}
this.state.buffer=buffer;}
handleKeyDown(e){const input=e.target;const cursorPos=input.selectionStart;const mask=this.props.mask||'';let bufferIdx=this.displayPosToBufferIdx(cursorPos);if (e.key==='Backspace'){e.preventDefault();if (bufferIdx>0){const newBuffer=[...this.state.buffer];newBuffer[bufferIdx-1]='';this.state.buffer=newBuffer;const newPos=this.bufferIdxToDisplayPos(bufferIdx-1);this.updateInputAndCursor(input,newPos);this.emitInput();}}else if (e.key==='Delete'){e.preventDefault();if (bufferIdx<this.state.buffer.length){const newBuffer=[...this.state.buffer];newBuffer[bufferIdx]='';this.state.buffer=newBuffer;this.updateInputAndCursor(input,cursorPos);this.emitInput();}}else if (e.key==='ArrowLeft'){}else if (e.key==='ArrowRight'){}else if (e.key==='Tab'){}else if (e.key==='Home'||e.key==='End'){}else if (e.key.length===1&&!e.ctrlKey&&!e.metaKey){e.preventDefault();let insertIdx=bufferIdx;if (insertIdx>=this.state.buffer.length){insertIdx=this.getNextEmptyBufferIdx();}
if (insertIdx<this.state.buffer.length){const positions=this.getPlaceholderPositions();const maskPos=positions[insertIdx];const maskChar=mask[maskPos];const def=this.getMaskDef(maskChar);if (def&&def.test(e.key)){const newBuffer=[...this.state.buffer];newBuffer[insertIdx]=e.key;this.state.buffer=newBuffer;const nextPos=this.bufferIdxToDisplayPos(insertIdx+1);this.updateInputAndCursor(input,nextPos);this.emitInput();}}}}
updateInputAndCursor(input,cursorPos){setTimeout(()=>{input.setSelectionRange(cursorPos,cursorPos);},0);}
handleFocus(e){this.state.focused=true;setTimeout(()=>{const input=e.target;const nextEmpty=this.getNextEmptyBufferIdx();const cursorPos=this.bufferIdxToDisplayPos(nextEmpty);input.setSelectionRange(cursorPos,cursorPos);},0);}
handleBlur(e){this.state.focused=false;if (!boolProp(this.props.hideError)){this.validateInput();}
if (boolProp(this.props.autoClear)){const filledCount=this.state.buffer.filter(c=>c).length;if (filledCount>0&&filledCount<this.state.buffer.length){this.initBuffer();}}
this.emitChange();}
validateInput(){const filledCount=this.state.buffer.filter(c=>c).length;const totalCount=this.state.buffer.length;if (boolProp(this.props.required)&&filledCount===0){this.state.internalError='This field is required';return false;}
if (filledCount>0&&filledCount<totalCount){this.state.internalError='Please complete the field';return false;}
this.state.internalError='';return true;}
emitInput(){const value=boolProp(this.props.unmask)?this.getRawValue():this.getMaskedValue();this.dispatchEvent(new CustomEvent('input',{bubbles:true,composed:true,detail:{value}}));}
emitChange(){const filledCount=this.state.buffer.filter(c=>c).length;const totalCount=this.state.buffer.length;if (filledCount===totalCount||filledCount===0){const value=boolProp(this.props.unmask)?this.getRawValue():this.getMaskedValue();this.state.value=value;this.dispatchEvent(new CustomEvent('change',{bubbles:true,composed:true,detail:{value}}));}}
getPlaceholder(){if (this.props.placeholder) return this.props.placeholder;const mask=this.props.mask||'';let result='';for (let i=0;i<mask.length;i++){if (this.isMaskChar(mask[i])){result+=this.props.slotChar;}else{result+=mask[i];}}
return result;}
get displayValue(){const mask=this.props.mask||'';const slotChar=this.props.slotChar;let result='';let bufferIdx=0;for (let i=0;i<mask.length;i++){if (this.isMaskChar(mask[i])){const char=this.state.buffer[bufferIdx]||'';result+=char||(this.state.focused?slotChar:'');bufferIdx++;}else{const filledBefore=bufferIdx>0&&!!this.state.buffer[bufferIdx-1];const hasContentAfter=this.state.buffer.slice(bufferIdx).some(c=>c);if (this.state.focused||filledBefore||hasContentAfter){result+=mask[i];}}}
return result;}
template(){const error=boolProp(this.props.hideError)?this.props.error:(this.props.error||this.state.internalError);const hasError=!!error;const displayValue=this.displayValue;return html`
<div class="cl-input-wrapper">
${when(this.props.label,html`
<label class="cl-label">
${this.props.label}
${when(boolProp(this.props.required),html`<span class="required">*</span>`)}
</label>
`)}
<input type="text" part="input" class="${hasError?'error':''}" value="${displayValue}" placeholder="${this.getPlaceholder()}" disabled="${boolProp(this.props.disabled)}" on-input="handleInput" on-keydown="handleKeyDown" on-focus="handleFocus" on-blur="handleBlur">
${when(this.props.helptext&&!hasError,html`
<small class="help-text">${this.props.helptext}</small>
`)}
${when(hasError&&!boolProp(this.props.hideError),html`
<small class="error-text">${error}</small>
`)}
</div>
`;}
static styles=`
        :host {
            display: block;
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

        .required {
            color: var(--error-color, #dc3545);
        }

        input {
            font-family: inherit;
            font-size: 14px;
            padding: 10px 12px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px;
            background: var(--input-bg, #fff);
            color: var(--text-color, #333);
            transition: all 0.2s;
            letter-spacing: 1px;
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

        input.error {
            border-color: var(--error-color, #dc3545);
        }

        input.error:focus {
            box-shadow: 0 0 0 3px rgba(220, 53, 69, 0.1);
        }

        .help-text {
            font-size: 12px;
            color: var(--text-muted, #6c757d);
        }

        .error-text {
            font-size: 12px;
            color: var(--error-color, #dc3545);
        }
    `}
export default defineComponent('cl-input-mask',ClInputMask);