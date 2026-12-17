// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import SpeechRewriteOptions from './SpeechRewriteOptions';
const rewriteSpeech=vi.fn(),onApply=vi.fn();
const props={taskId:'task',preparationId:'prep',shot:1,kind:'dialogue' as const,speaker:'小林',text:'我们现在去看看。',disabled:false,onApply};
beforeEach(()=>{vi.clearAllMocks();Object.defineProperty(window,'gravity',{configurable:true,value:{productionVideo:{rewriteSpeech}}});});
afterEach(cleanup);
it('方向改写先预览，只有采用才修改台词',async()=>{
 rewriteSpeech.mockResolvedValue('走，去看看。');render(<SpeechRewriteOptions {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'更简短'}));await screen.findByText('走，去看看。');
 expect(rewriteSpeech).toHaveBeenCalledWith('task',{preparationId:'prep',shot:1,kind:'dialogue',speaker:'小林',text:props.text,direction:'concise'});
 expect(onApply).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'采用这版'}));expect(onApply).toHaveBeenCalledWith('走，去看看。');
});
it('保留原文不会触发修改',async()=>{
 rewriteSpeech.mockResolvedValue('咱们去看看。');render(<SpeechRewriteOptions {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'更口语'}));await screen.findByText('咱们去看看。');fireEvent.click(screen.getByRole('button',{name:'保留原文'}));expect(onApply).not.toHaveBeenCalled();
});
it('编辑原文后丢弃迟到的旧建议',async()=>{
 let resolve!:(v:string)=>void;rewriteSpeech.mockReturnValue(new Promise<string>(r=>{resolve=r;}));
 const view=render(<SpeechRewriteOptions {...props}/>);fireEvent.click(screen.getByRole('button',{name:'更亲切'}));
 view.rerender(<SpeechRewriteOptions {...props} text="新的台词"/>);resolve('过期建议');
 await waitFor(()=>expect(screen.queryByText('过期建议')).toBeNull());expect(onApply).not.toHaveBeenCalled();
});
it('改写失败保留原文并提供重试',async()=>{
 rewriteSpeech.mockRejectedValue(Error('offline'));render(<SpeechRewriteOptions {...props}/>);fireEvent.click(screen.getByRole('button',{name:'贴近原意'}));
 await screen.findByRole('alert');expect(onApply).not.toHaveBeenCalled();expect((screen.getByRole('button',{name:'贴近原意'}) as HTMLButtonElement).disabled).toBe(false);
});
