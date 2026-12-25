import {linked,resetLinked,isWritten} from '../../lib/utils.js';import {defineComponent,html,when,boolProp,Component} from '../../lib/framework.js';let inputTextIdCounter=0;export class ClInputText extends Component{static props={value:'',placeholder:'',disabled:false,required:false,pattern:'',minlength:0,maxlength:0,error:'',label:'',helptext:''}
constructor(props){super(props);this.state={value:linked(()=>this.props.value||'',{deps:()=>[this.props.value]}),internalError:'',inputId:`cl-input-text-${++inputTextIdCounter}`};}
handleInput(e){if (!e.target) return;const value=e.target.value;this.state.value=value;this._typed=true;this.validateInput(value);this.emitInput(e,value);this.emitChange(e,value);}
emitInput(e,value){if (e&&e.stopPropagation){e.stopPropagation();}
this.dispatchEvent(new CustomEvent('input',{bubbles:true,composed:true,detail:{value}}));}
handleBlur(e){if (!e.target) return;this.validateInput(e.target.value);if (!this._typed) return;this._typed=false;this.nextRender().then(()=>{if (!isWritten(this.state,'value')) return;this.emitChange(null,this.state.value);const field=this.querySelector('input');if (field&&document.activeElement!==field) this.validateInput(field.value);});}
handleChange(e){if (e&&e.stopPropagation){e.stopPropagation();}}
validateInput(value){if (boolProp(this.props.required)&&!value){this.state.internalError='This field is required';return false;}
if (this.props.pattern&&value){const regex=new RegExp(this.props.pattern);if (!regex.test(value)){this.state.internalError='Invalid format';return false;}}
if (this.props.minlength&&value.length<this.props.minlength){this.state.internalError=`Minimum length is ${this.props.minlength}`;return false;}
if (this.props.maxlength&&value.length>this.props.maxlength){this.state.internalError=`Maximum length is ${this.props.maxlength}`;return false;}
this.state.internalError='';return true;}
reset(name){resetLinked(this.state,name);this.nextRender().then(()=>{const field=this.querySelector('input');if (field&&field.value!==String(this.state.value??'')) field.value=this.state.value??'';});}
template(){const inputId=this.state.inputId;const helpTextId=`${inputId}-help`;const errorId=`${inputId}-error`;return html`
<div class="cl-input-wrapper">
${when(this.props.label,html`
<label class="cl-label" for="${inputId}">
${this.props.label}
${when(boolProp(this.props.required),html`<span class="required" aria-hidden="true">*</span>`)}
</label>
`)}
<input type="text" id="${inputId}" class="${(this.props.error||this.state.internalError)?'error':''}" value="${this.state.value}" placeholder="${this.props.placeholder}" disabled="${boolProp(this.props.disabled)}" aria-required="${boolProp(this.props.required)?'true':undefined}" aria-invalid="${(this.props.error||this.state.internalError)?'true':undefined}" aria-describedby="${[this.props.helptext&&!(this.props.error||this.state.internalError)?helpTextId:null,(this.props.error||this.state.internalError)?errorId:null].filter(Boolean).join(' ')||undefined}" on-input="handleInput" on-change="handleChange" on-blur="handleBlur">
${when(this.props.helptext&&!(this.props.error||this.state.internalError),html`
<small class="help-text" id="${helpTextId}">${this.props.helptext}</small>
`)}
${when(this.props.error||this.state.internalError,html`
<small class="error-text" id="${errorId}" role="alert">${this.props.error||this.state.internalError}</small>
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
export default defineComponent('cl-input-text',ClInputText);