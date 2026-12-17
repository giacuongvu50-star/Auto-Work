// @vitest-environment jsdom
import {renderHook,act,waitFor,cleanup} from '@testing-library/react';
import {it,expect,vi,afterEach} from 'vitest';
import {useVideoWorkspace} from './useVideoWorkspace';
afterEach(()=>{cleanup();vi.useRealTimers();});
const draft={referenceId:'r',preference:'原想法',planFeedback:'',trialFeedback:''};
function api(saveWorkspace:ReturnType<typeof vi.fn>){Object.defineProperty(window,'gravity',{configurable:true,value:{guidedVideo:{saveWorkspace}}});}
it('离开页面前提交最后输入；缓慢保存按顺序完成，不让旧输入盖住新输入',async()=>{
 let resolve!:()=>void;const save=vi.fn().mockImplementationOnce(()=>new Promise<void>(r=>resolve=r)).mockResolvedValue(undefined);api(save);
 const view=renderHook(({value})=>useVideoWorkspace('t',true,value),{initialProps:{value:draft}});
 act(()=>{void view.result.current.save();});
 await waitFor(()=>expect(save).toHaveBeenCalledTimes(1));
 view.rerender({value:{...draft,preference:'最新想法'}});
 view.unmount();
 expect(save).toHaveBeenCalledTimes(1);
 await act(async()=>{resolve();});
 await waitFor(()=>expect(save).toHaveBeenCalledTimes(2));
 expect(save.mock.calls[1][1].preference).toBe('最新想法');
});
it('保存失败保留输入并允许重试，不显示虚假的已保存',async()=>{
 const save=vi.fn().mockRejectedValueOnce(Error('离线')).mockResolvedValue(undefined);api(save);
 const view=renderHook(()=>useVideoWorkspace('t',true,draft));
 await act(()=>view.result.current.save());
 expect(view.result.current.status).toBe('保存失败，修改仍在当前页面');
 await act(()=>view.result.current.save());
 expect(view.result.current.status).toBe('已自动保存');
 expect(save).toHaveBeenCalledTimes(2);
});
