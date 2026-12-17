// @vitest-environment jsdom
import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,render,screen,fireEvent,waitFor} from '@testing-library/react';
import VideoScriptAssistant from './VideoScriptAssistant';
afterEach(()=>{cleanup();localStorage.clear();});
const draft={type:'narrated' as const,script:'新解说台词',continuity:'',scenes:[]};
const props={taskId:'t',variantId:'v',type:'narrated' as const,duration:60,currentDraft:'手动原稿',onApply:vi.fn()};
it('生成仅展示预览，主动使用后才替换；预览重开保留',async()=>{
 const generateScript=vi.fn().mockResolvedValue({draft,variantId:'v'}),apply=vi.fn();
 Object.defineProperty(window,'gravity',{configurable:true,value:{video:{generateScript}}});
 const view=render(<VideoScriptAssistant {...props} onApply={apply}/>);
 fireEvent.click(screen.getByText('生成配音解说脚本'));await screen.findByText('新解说台词');expect(apply).not.toHaveBeenCalled();
 expect(generateScript).toHaveBeenCalledWith(expect.objectContaining({type:'narrated',currentDraft:'手动原稿',duration:60}));
 view.unmount();render(<VideoScriptAssistant {...props} onApply={apply}/>);
 fireEvent.click(screen.getByText('使用这版脚本'));expect(apply).toHaveBeenCalledWith(draft);
});
it('切换任务后忽略旧任务在途结果',async()=>{
 let resolve!:(v:unknown)=>void;
 Object.defineProperty(window,'gravity',{configurable:true,value:{video:{generateScript:()=>new Promise(r=>{resolve=r;})}}});
 const view=render(<VideoScriptAssistant {...props}/>);fireEvent.click(screen.getByText('生成配音解说脚本'));
 view.rerender(<VideoScriptAssistant {...props} taskId="other"/>);resolve({draft,variantId:'v'});
 await waitFor(()=>expect(screen.queryByText('正在编写脚本…')).toBeNull());expect(screen.queryByText('新解说台词')).toBeNull();
});
it('失败与类型不符不覆盖原稿',async()=>{
 const apply=vi.fn();Object.defineProperty(window,'gravity',{configurable:true,value:{video:{generateScript:vi.fn().mockResolvedValue({draft:{...draft,type:'story'},variantId:'v'})}}});
 render(<VideoScriptAssistant {...props} onApply={apply}/>);fireEvent.click(screen.getByText('生成配音解说脚本'));
 await screen.findByRole('alert');expect(apply).not.toHaveBeenCalled();
});
