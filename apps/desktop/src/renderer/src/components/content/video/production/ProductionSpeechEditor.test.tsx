// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import ProductionSpeechEditor from './ProductionSpeechEditor';
afterEach(cleanup);
it('空说话人输入首字、拼音组合和连续编辑时保持展开与焦点，重新渲染不收起',()=>{
 const preparation:any={id:'p',brief:{confirmedSpeech:[]},script:{shots:[{id:'s1',start:0,end:4}],speechDrafts:[{shot:0,kind:'dialogue',speaker:'',text:'早上好'}]}};
 const props={taskId:'t',preparation,disabled:false,onDirty:vi.fn(),onConfirm:vi.fn()};
 const view=render(<ProductionSpeechEditor {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'修改台词'}));
 const input=screen.getByLabelText('第1镜说话人') as HTMLInputElement,details=input.closest('details')!;
 input.focus();expect(details.open).toBe(true);
 fireEvent.compositionStart(input);fireEvent.change(input,{target:{value:'n'}});
 expect(details.open).toBe(true);expect(document.activeElement).toBe(input);
 fireEvent.change(input,{target:{value:'女子'}});fireEvent.compositionEnd(input);
 expect(details.open).toBe(true);expect(input.value).toBe('女子');expect(document.activeElement).toBe(input);
 view.rerender(<ProductionSpeechEditor {...props} preparation={{...preparation}}/>);
 expect(details.open).toBe(true);expect(document.activeElement).toBe(input);
 details.open=false;fireEvent(details,new Event('toggle'));
 fireEvent.change(screen.getByLabelText('第1镜台词原文'),{target:{value:'早呀'}});expect(details.open).toBe(false);
});
