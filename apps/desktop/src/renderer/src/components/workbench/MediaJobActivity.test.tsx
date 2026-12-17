// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import MediaJobActivity from './MediaJobActivity';
import { ProductionActivityProvider, useProductionActivity } from './ProductionActivity';
afterEach(()=>{cleanup();localStorage.clear();});
it('跨页面入口回到正在生成的原方案，排除其他计划任务',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{mediaJobs:{list:async()=>[
  {id:'job',taskId:'t',variantId:'v2',state:'paused',pages:[{state:'succeeded'},{state:'failed'}]},
  {id:'other',taskId:'other-task',variantId:'v',state:'running',pages:[]},
 ],onChanged:()=>()=>{}}}});
 const open=vi.fn();render(<ProductionActivityProvider><MediaJobActivity tasks={[{id:'t',topic:'当前任务'} as never]} onOpenTask={open}/></ProductionActivityProvider>);
 expect(screen.queryByRole('complementary')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/后台制作/}));
 const button=await screen.findByRole('button',{name:/当前任务.*需要处理/});
 expect(screen.getAllByRole('button')).toHaveLength(2);fireEvent.click(button);
 expect(open).toHaveBeenCalledWith('t');expect(localStorage.getItem('gravity:workshop:task-variant:t')).toBe('v2');expect(localStorage.getItem('gravity:workshop:task-stage:t')).toBe('media');
});
it('成功后旧失败进入折叠历史，仍能恢复旧方案',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{mediaJobs:{list:async()=>[],onChanged:()=>()=>{}},promptJobs:{list:async()=>[
  {id:'old',taskId:'t',variantId:'v1',state:'partial',createdAt:1,pages:[{state:'failed'}]},
  {id:'new',taskId:'t',variantId:'v2',state:'succeeded',createdAt:2,pages:[{state:'succeeded'}]},
 ],onChanged:()=>()=>{}}}});
 const open=vi.fn();render(<ProductionActivityProvider><MediaJobActivity tasks={[{id:'t',topic:'当前任务',channel:'douyin'} as never]} onOpenTask={open}/></ProductionActivityProvider>);
 fireEvent.click(screen.getByRole('button',{name:/后台制作/}));
 await screen.findByText('历史记录（2）');
 expect(screen.getByText('历史记录（2）').closest('details')?.open).toBe(false);
 expect(screen.getByRole('button',{name:/后台制作/}).textContent).toContain('暂无进行中任务');
 fireEvent.click(screen.getByText('历史记录（2）'));
 expect(screen.getByRole('button',{name:/当前任务.*已完成/})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:/当前任务.*有未完成项/}));
 expect(open).toHaveBeenCalledWith('t');expect(localStorage.getItem('gravity:workshop:task-variant:t')).toBe('v1');
});
it('描述队列读取失败也显示提示，不静默消失',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{promptJobs:{list:async()=>{throw Error('offline');},onChanged:()=>()=>{}}}});
 render(<ProductionActivityProvider><MediaJobActivity tasks={[]} onOpenTask={vi.fn()}/></ProductionActivityProvider>);
 fireEvent.click(screen.getByRole('button',{name:/后台制作/}));
 expect(await screen.findByRole('alert')).toBeTruthy();
});

it('展开后 Escape 关闭并归还焦点，页面切换自动收起',()=>{
 const view=render(<ProductionActivityProvider><MediaJobActivity tasks={[]} onOpenTask={vi.fn()} page="chat"/></ProductionActivityProvider>);
 const trigger=screen.getByRole('button',{name:/后台制作/});fireEvent.click(trigger);
 expect(screen.getByRole('complementary')).toBeTruthy();
 fireEvent.keyDown(document,{key:'Escape'});expect(screen.queryByRole('complementary')).toBeNull();expect(document.activeElement).toBe(trigger);
 fireEvent.click(trigger);
 view.rerender(<ProductionActivityProvider><MediaJobActivity tasks={[]} onOpenTask={vi.fn()} page="settings"/></ProductionActivityProvider>);
 expect(screen.queryByRole('complementary')).toBeNull();
});

it('点击浮层外部收起，后台运行状态仍留在入口',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{mediaJobs:{list:async()=>[
 {id:'job',taskId:'t',variantId:'v',state:'running',pages:[{state:'running'}]}
 ],onChanged:()=>()=>{} }}});
 render(<ProductionActivityProvider><MediaJobActivity tasks={[{id:'t',topic:'制作任务'} as never]} onOpenTask={vi.fn()}/></ProductionActivityProvider>);
 await screen.findByText('制作中 1');fireEvent.click(screen.getByRole('button',{name:/后台制作/}));
 fireEvent.pointerDown(document.body);expect(screen.queryByRole('complementary')).toBeNull();expect(screen.getByText('制作中 1')).toBeTruthy();
});

it('部分重做的进度分母不包含本批未选页',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{mediaJobs:{list:async()=>[
  {id:'selected',taskId:'t',variantId:'v',state:'succeeded',pages:[{state:'failed',excluded:true},{state:'succeeded'},{state:'failed',excluded:true}]},
 ],onChanged:()=>()=>{}}}});
 function Probe(){const {entries}=useProductionActivity();return <p>{entries.map(entry=>`${entry.status} ${entry.done}/${entry.total}`).join('')}</p>;}
 render(<ProductionActivityProvider><Probe/></ProductionActivityProvider>);
 expect(await screen.findByText('已完成 1/1')).toBeTruthy();
});

it('创作助手后台入口恢复对应任务及图片视频模式',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{creative:{allJobs:async()=>[
 {id:'creative',taskId:'t',variantId:'creative',state:'running',createdAt:1,pages:[{state:'running',input:{kind:'video',action:'prepare'}}]}
 ]}}});
 const open=vi.fn();render(<ProductionActivityProvider><MediaJobActivity tasks={[{id:'t',topic:'视频任务'} as never]} onOpenTask={open}/></ProductionActivityProvider>);
 await screen.findByText('制作中 1');fireEvent.click(screen.getByRole('button',{name:/后台制作/}));
 fireEvent.click(await screen.findByRole('button',{name:/视频任务.*创作助手.*准备方案中/}));
 expect(open).toHaveBeenCalledWith('t','video');
 expect(localStorage.getItem('gravity:workshop:task:video')).toBe('t');
 expect(localStorage.getItem('gravity:workshop:mode')).toBe('video');
});
it('完成创作后仍提示待处理，用户查看后才进入历史',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{creative:{allJobs:async()=>[
 {id:'ready',taskId:'t',variantId:'creative',state:'succeeded',createdAt:1,pages:[{state:'succeeded',input:{kind:'video',action:'render'}}]}
 ]}}});
 render(<ProductionActivityProvider><MediaJobActivity tasks={[{id:'t',topic:'视频任务'} as never]} onOpenTask={vi.fn()}/></ProductionActivityProvider>);
 await screen.findByText('待处理 1');fireEvent.click(screen.getByRole('button',{name:/后台制作/}));
 fireEvent.click(await screen.findByRole('button',{name:/视频任务.*成品待查看/}));
 expect(await screen.findByText('暂无进行中任务')).toBeTruthy();
 expect(localStorage.getItem('gravity:creative-ack:ready')).toBe('1');
});
