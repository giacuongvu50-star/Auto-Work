// @vitest-environment jsdom
import { afterEach,expect,it,vi } from 'vitest';
import { cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react';
import AccountOverviewPanel from './AccountOverviewPanel';
afterEach(cleanup);
it('总体数据按钮复用账号刷新并呈现服务端保存的周期，失败不会显示已保存',async()=>{
 const refresh=vi.fn(async()=>({ok:false,error:'服务端未保存总体数据'}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{accounts:{list:async()=>[{id:'a',channel:'xiaohongshu',displayName:'测试账号',followerCount:31}],refreshStats:refresh},metrics:{accountHistory:async()=>[]}}});
 render(<AccountOverviewPanel/>);await screen.findByRole('option', { name: '测试账号' });fireEvent.click(screen.getByRole('button',{name:'读取全部账号数据'}));
 await waitFor(()=>expect(refresh).toHaveBeenCalledWith('a'));expect((await screen.findByRole('alert')).textContent).toContain('服务端未保存总体数据');
});

it('渠道筛选:切到知乎时不再显示小红书账号(原先写死小红书,筛选看着像没生效)',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{accounts:{list:async()=>[{id:'x',channel:'xiaohongshu',displayName:'小红书账号'},{id:'z',channel:'zhihu',displayName:'知乎账号'}],refreshStats:vi.fn()},metrics:{accountHistory:async()=>[]}}});
 render(<AccountOverviewPanel channel="zhihu"/>);
 expect(await screen.findByRole('option', { name: '知乎账号' })).toBeTruthy();
 expect(screen.queryByText('小红书账号')).toBeNull();
 expect(screen.getByRole('heading', { name: '知乎账号 · 账号总体数据' })).toBeTruthy();
});

it('channel 省略(老调用方)时仍显示全部渠道',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{accounts:{list:async()=>[{id:'x',channel:'xiaohongshu',displayName:'小红书账号'}],refreshStats:vi.fn()},metrics:{accountHistory:async()=>[]}}});
 render(<AccountOverviewPanel/>);
 expect(await screen.findByRole('option', { name: '小红书账号' })).toBeTruthy();
 expect(screen.getByRole('heading', { name: '全部账号 · 数据总和' })).toBeTruthy();
});
