import {defineComponent,html,when,boolProp,Component} from '../../lib/framework.js';export class ClCheckbox extends Component{static props={checked:false,value:null,disabled:false,label:'',binary:true,checkboxValue:''}
handleChange(e){const checked=e.target.checked;if (boolProp(this.props.binary)){this.emitChange(e,checked);}else{this.emitChange(e,checked?this.props.checkboxValue:null);}}
reset(name){this.nextRender().then(()=>{const box=this.querySelector('input[type="checkbox"]');if (box&&box.checked!==this.checkedState) box.checked=this.checkedState;});}
get checkedState(){if (typeof this.props.value==='boolean'){return this.props.value;}
if (!boolProp(this.props.binary)&&this.props.value!==null&&this.props.value!==undefined&&(this.props.checkboxValue!==''||this.props.value==='')){return this.props.value===this.props.checkboxValue;}
return boolProp(this.props.checked);}
template(){const isChecked=this.checkedState;return html`
<div class="cl-checkbox-wrapper">
<label class="${boolProp(this.props.disabled)?'disabled':''}">
<input type="checkbox" checked="${isChecked}" disabled="${boolProp(this.props.disabled)}" on-change="handleChange">
<span class="checkmark"></span>
${when(this.props.label,html`
<span class="label-text">${this.props.label}</span>
`)}
</label>
</div>
`;}
static styles=`
        :host {
            display: inline-block;
        }

        .cl-checkbox-wrapper {
            display: inline-flex;
        }

        label {
            display: inline-flex;
            align-items: center;
            position: relative;
            cursor: pointer;
            user-select: none;
            gap: 8px;
        }

        label.disabled {
            cursor: not-allowed;
            opacity: 0.6;
        }

        input[type="checkbox"] {
            position: absolute;
            opacity: 0;
            cursor: pointer;
            height: 0;
            width: 0;
        }

        .checkmark {
            position: relative;
            height: 18px;
            width: 18px;
            border: 2px solid var(--input-border, #ced4da);
            border-radius: 3px;
            background: var(--input-bg, #fff);
            transition: all 0.2s;
        }

        label:hover input:not(:disabled) ~ .checkmark {
            border-color: var(--primary-color, #007bff);
        }

        input:checked ~ .checkmark {
            background: var(--primary-color, #007bff);
            border-color: var(--primary-color, #007bff);
        }

        .checkmark:after {
            content: "";
            position: absolute;
            display: none;
            left: 4px;
            top: 1px;
            width: 4px;
            height: 8px;
            border: solid white;
            border-width: 0 2px 2px 0;
            transform: rotate(45deg);
        }

        input:checked ~ .checkmark:after {
            display: block;
        }

        input:focus ~ .checkmark {
            box-shadow: 0 0 0 3px rgba(0, 123, 255, 0.1);
        }

        .label-text {
            font-size: 14px;
            color: var(--text-color, #333);
        }
    `}
export default defineComponent('cl-checkbox',ClCheckbox);