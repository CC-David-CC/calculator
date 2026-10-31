import {calculate} from './math.mjs';
import './style.css';

export function mount(host){
 const {w}=host,{make,textButton,appInput}=host.ui;
 const body=make('div','window-content calculator-content'),intro=make('p','calculator-intro','Enter an expression or use the keypad. EE enters a power of 10, as in 6.02e23.'),form=make('form','calculator-form'),input=appInput('Arithmetic expression',w.expression||''),result=make('output','calculator-result',w.result||'0'),message=make('p','calculator-message',`Angles use ${w.degrees?'degrees':'radians'}. Results use standard floating-point precision.`),mode=document.createElement('select'),modeLabel=make('label','calculator-mode','Angle unit '),keys=make('div','calculator-keys');
 input.placeholder='e.g. 9.81 * 2^3';input.autocapitalize='off';input.autocomplete='off';input.spellcheck=false;input.maxLength=512;input.setAttribute('enterkeyhint','go');result.setAttribute('aria-live','polite');
 mode.setAttribute('aria-label','Angle unit');for(const [value,label] of [['rad','Radians'],['deg','Degrees']]){const option=document.createElement('option');option.value=value;option.textContent=label;mode.append(option);}mode.value=w.degrees?'deg':'rad';modeLabel.append(mode);
 let ans=Number.isFinite(w.answer)?w.answer:0;
 mode.addEventListener('change',()=>{w.degrees=mode.value==='deg';message.textContent=`Angles use ${w.degrees?'degrees':'radians'}. Results use standard floating-point precision.`;});
 input.addEventListener('input',()=>{w.expression=input.value;});
 function run(){try{const value=calculate(input.value,{degrees:mode.value==='deg',ans});ans=value;w.answer=value;w.expression=input.value;w.result=String(value);result.textContent=w.result;result.classList.remove('error');}catch(error){result.textContent=error.message;result.classList.add('error');}}
 form.addEventListener('submit',event=>{event.preventDefault();run();});
 function insert(value){const start=input.selectionStart??input.value.length,end=input.selectionEnd??start;input.setRangeText(value,start,end,'end');w.expression=input.value;}
 const rows=[['sin(','cos(','tan(','sqrt(','^'],['asin(','acos(','atan(','exp(','EE'],['ln(','log(','abs(','pi','e'],['7','8','9','/','('],['4','5','6','*',')'],['1','2','3','-','%'],['0','.','Ans','+','⌫']];
 for(const row of rows)for(const key of row){const button=textButton(key,()=>{if(key==='⌫'){const start=input.selectionStart??input.value.length,end=input.selectionEnd??start;input.setRangeText('',start===end?Math.max(0,start-1):start,end,'end');w.expression=input.value;}else insert(key==='EE'?'e':key);});button.type='button';if(key==='⌫')button.setAttribute('aria-label','Backspace');if(key==='sqrt(')button.setAttribute('aria-label','Square root');if(key==='EE')button.setAttribute('aria-label','Scientific notation exponent');keys.append(button);}
 const actions=make('div','calculator-actions'),clear=textButton('Clear',()=>{input.value='';w.expression='';w.result='0';result.textContent='0';result.classList.remove('error');}),submit=document.createElement('button');clear.type='button';submit.type='submit';submit.textContent='Calculate';actions.append(clear,submit);form.append(input,modeLabel,result,keys,actions);body.append(intro,form,message);return {element:body,dispose(){}};
}
