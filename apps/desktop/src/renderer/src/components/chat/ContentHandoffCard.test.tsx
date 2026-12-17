// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import ContentHandoffCard,{ContentHandoffNavigation,ContentHandoffStrategyNavigation} from './ContentHandoffCard';
afterEach(()=>{cleanup();localStorage.clear();});
const result=JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',sessionId:'s',messageId:'m',draft:{date:'2026-10-16',channel:'xiaohongshu',format:'note',topic:'主题',goal:'收藏',title:'标题',body:'完整正文',mediaKind:'images',mediaPlan:['构思一']}});
function setup(){const accept=vi.fn().mockResolvedValue({taskId:'t',variantId:'v',profileId:'p',reused:false});Object.defineProperty(window,'gravity',{configurable:true,value:{chat:{acceptContentHandoff:accept}}});return accept;}
it('预览不保存，点击后恢复方案与文案阶段并跳转',async()=>{
 const accept=setup(),navigate=vi.fn();render(<ContentHandoffNavigation.Provider value={navigate}><ContentHandoffCard result={result} profileId="p" sessionId="s" busy={false} onSend={vi.fn()}/></ContentHandoffNavigation.Provider>);
 expect(accept).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'带入编辑器并继续'}));
 await waitFor(()=>expect(navigate).toHaveBeenCalledWith(expect.objectContaining({taskId:'t'})));
 expect(accept).toHaveBeenCalledWith('s','m');expect(localStorage.getItem('gravity:workshop:task-variant:t')).toBe('v');expect(localStorage.getItem('gravity:workshop:task-stage:t')).toBe('copy');
});
it('保存失败保持行动卡和重试入口',async()=>{
 const accept=setup();accept.mockRejectedValueOnce(new Error('网络中断'));const navigate=vi.fn();
 render(<ContentHandoffNavigation.Provider value={navigate}><ContentHandoffCard result={result} profileId="p" sessionId="s" busy={false} onSend={vi.fn()}/></ContentHandoffNavigation.Provider>);
 fireEvent.click(screen.getByRole('button',{name:'带入编辑器并继续'}));expect(await screen.findByRole('alert')).toHaveProperty('textContent','网络中断');expect(navigate).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'带入编辑器并继续'}));await waitFor(()=>expect(navigate).toHaveBeenCalledOnce());
});
it('其他档案的卡片不可执行；修改内容明确发回同一对话',()=>{
 setup();const send=vi.fn();const view=render(<ContentHandoffCard result={result} profileId="other" sessionId="s" busy={false} onSend={send}/>);
 expect(screen.getByRole('button',{name:'带入编辑器并继续'})).toHaveProperty('disabled',true);
 view.rerender(<ContentHandoffCard result={result} profileId="p" sessionId="s" busy={false} onSend={send}/>);
 fireEvent.click(screen.getByRole('button',{name:'先调整内容'}));fireEvent.change(screen.getByRole('textbox'),{target:{value:'正文缩短'}});fireEvent.click(screen.getByRole('button',{name:'提交修改'}));expect(send).toHaveBeenCalledWith(expect.stringContaining('正文缩短'));
});
it('保存途中切会话，完成后不把用户带回旧任务',async()=>{
 const accept=setup(),navigate=vi.fn();let finish!:(value:unknown)=>void;accept.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 const renderCard=(sessionId:string)=><ContentHandoffNavigation.Provider value={navigate}><ContentHandoffCard result={result} profileId="p" sessionId={sessionId} busy={false} onSend={vi.fn()}/></ContentHandoffNavigation.Provider>;
 const view=render(renderCard('s'));fireEvent.click(screen.getByRole('button',{name:'带入编辑器并继续'}));view.rerender(renderCard('other'));finish({taskId:'t',variantId:'v',profileId:'p'});
 await waitFor(()=>expect(screen.getByRole('button',{name:'带入编辑器并继续'})).toBeTruthy());expect(navigate).not.toHaveBeenCalled();
});

it('当前编辑器有未完成编辑时不保存、不跳转',()=>{
 const accept=setup();const guard=(e:Event)=>e.preventDefault();window.addEventListener('gravity:before-content-handoff',guard);
 try{
  render(<ContentHandoffNavigation.Provider value={vi.fn()}><ContentHandoffCard result={result} profileId="p" sessionId="s" busy={false} onSend={vi.fn()}/></ContentHandoffNavigation.Provider>);
  fireEvent.click(screen.getByRole('button',{name:'带入编辑器并继续'}));expect(screen.getByRole('alert').textContent).toContain('先保存');expect(accept).not.toHaveBeenCalled();
 }finally{window.removeEventListener('gravity:before-content-handoff',guard);}
});

it('未确认策略提供跳转，确认后沿用同一张卡带入，不展示技术错误',async()=>{
 const accept=setup(),navigate=vi.fn(),strategy=vi.fn();
 accept.mockResolvedValueOnce({blocked:'strategy-confirmation',profileId:'p'});
 render(<ContentHandoffStrategyNavigation.Provider value={strategy}><ContentHandoffNavigation.Provider value={navigate}><ContentHandoffCard result={result} profileId="p" sessionId="s" busy={false} onSend={vi.fn()}/></ContentHandoffNavigation.Provider></ContentHandoffStrategyNavigation.Provider>);
 fireEvent.click(screen.getByRole('button',{name:'带入编辑器并继续'}));
 await screen.findByText('还差一步：确认推广方向');expect(navigate).not.toHaveBeenCalled();expect(screen.queryByRole('alert')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'确认推广方向'}));expect(strategy).toHaveBeenCalledWith('p');
 fireEvent.click(screen.getByRole('button',{name:'已确认，继续带入'}));await waitFor(()=>expect(navigate).toHaveBeenCalledWith(expect.objectContaining({taskId:'t'})));
 expect(accept).toHaveBeenNthCalledWith(2,'s','m');
});
it('旧版 IPC 策略错误也转为可继续的步骤提示',async()=>{
 const accept=setup();accept.mockRejectedValueOnce(new Error("Error invoking remote method 'chat:accept-content-handoff': Error: 请先在策略页确认推广方向，再带入这篇作品；行动卡已保留"));
 render(<ContentHandoffNavigation.Provider value={vi.fn()}><ContentHandoffCard result={result} profileId="p" sessionId="s" busy={false} onSend={vi.fn()}/></ContentHandoffNavigation.Provider>);
 fireEvent.click(screen.getByRole('button',{name:'带入编辑器并继续'}));await screen.findByText('还差一步：确认推广方向');expect(screen.queryByRole('alert')).toBeNull();
});
it('尚无策略时留在原对话生成方向，不跳到空确认页',async()=>{
 const accept=setup(),send=vi.fn(),strategy=vi.fn();accept.mockResolvedValueOnce({blocked:'strategy-missing',profileId:'p'});
 render(<ContentHandoffStrategyNavigation.Provider value={strategy}><ContentHandoffNavigation.Provider value={vi.fn()}><ContentHandoffCard result={result} profileId="p" sessionId="s" busy={false} onSend={send}/></ContentHandoffNavigation.Provider></ContentHandoffStrategyNavigation.Provider>);
 fireEvent.click(screen.getByRole('button',{name:'带入编辑器并继续'}));
 fireEvent.click(await screen.findByRole('button',{name:'在对话中生成推广方向'}));
 expect(send).toHaveBeenCalledWith(expect.stringContaining('交给我核对确认'));
 expect(send).toHaveBeenCalledWith(expect.stringContaining('标题'));
 expect(strategy).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'确认推广方向'})).toBeNull();
});
