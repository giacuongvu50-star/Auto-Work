// @vitest-environment jsdom
import {render,screen,fireEvent,cleanup,waitFor} from '@testing-library/react';
import {it,expect,vi,beforeEach,afterEach} from 'vitest';
import BrowserWorkspace from './BrowserWorkspace';
const state={profileId:'p',tabs:[{id:'t',url:'https://example.com',title:'Example',loading:false,error:'',accountId:null,canGoBack:false,canGoForward:false}],activeId:'t',control:'human',running:false,message:'已完成，网页由你继续操作',entries:[]};
let command=vi.fn(),emit:(s:any)=>void;
beforeEach(()=>{command=vi.fn().mockResolvedValue(state);Element.prototype.scrollTo=vi.fn();vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',vi.fn());Object.defineProperty(window,'gravity',{configurable:true,value:{accounts:{list:async()=>[]},browserWorkspace:{state:async()=>state,onState:(fn:any)=>{emit=fn;return ()=>{};},hide:async()=>{},bounds:async()=>{},command}}});});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('keeps IME draft untouched through background updates and submits committed text once',async()=>{
 render(<BrowserWorkspace profileId="p" active/>);
 const input=screen.getByLabelText('网站地址') as HTMLInputElement;
 await waitFor(()=>expect(input.value).toBe('https://example.com'));
 fireEvent.focus(input);fireEvent.compositionStart(input);fireEvent.change(input,{target:{value:'abc'}});
 emit({...state,tabs:[{...state.tabs[0],url:'https://example.com/redirect'}]});
 fireEvent.keyDown(input,{key:'Enter',isComposing:true,keyCode:229});expect(command).not.toHaveBeenCalled();expect(input.value).toBe('abc');
 fireEvent.change(input,{target:{value:'https://example.org'}});fireEvent.compositionEnd(input);fireEvent.submit(input.closest('form')!);
 await waitFor(()=>expect(command).toHaveBeenCalledExactlyOnceWith('p',{kind:'navigate',url:'https://example.org'}));
});
it('suggested tasks populate the visible composer without executing automatically',async()=>{
 render(<BrowserWorkspace profileId="p" active/>);const button=await screen.findByText('了解当前页面');await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));fireEvent.click(button);expect((screen.getByLabelText('让 AI 做什么？') as HTMLTextAreaElement).value).toContain('不修改页面');expect(command).not.toHaveBeenCalled();expect(screen.queryByText('整理评论原话')).toBeNull();expect(screen.queryByText('执行过程与结果')).toBeNull();expect(screen.queryByText(state.message)).toBeNull();
});

it('Chinese keywords pass form validation and reach navigation',async()=>{
 render(<BrowserWorkspace profileId="p" active/>);const input=screen.getByLabelText('网站地址') as HTMLInputElement;
 await waitFor(()=>expect(input.value).toBe('https://example.com'));
 fireEvent.change(input,{target:{value:'抖音'}});expect(input.checkValidity()).toBe(true);fireEvent.submit(input.closest('form')!);
 await waitFor(()=>expect(command).toHaveBeenCalledExactlyOnceWith('p',{kind:'navigate',url:'抖音'}));
 expect(screen.queryByText('临时输入诊断')).toBeNull();
});

it('new tabs open Baidu directly',async()=>{
 render(<BrowserWorkspace profileId="p" active/>);await screen.findByRole('tab',{name:'Example'});
 fireEvent.click(screen.getByRole('button',{name:'打开新网页'}));
 await waitFor(()=>expect(command).toHaveBeenCalledWith('p',{kind:'open',url:'https://www.baidu.com/'}));
});
