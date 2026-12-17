// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import TaskProgress from './TaskProgress';
afterEach(()=>{cleanup();localStorage.clear();});
it('部分素材和未确认发布不会误显示成功，下一步指向发布核对',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{
  mediaJobs:{list:async()=>[{id:'m',taskId:'t',variantId:'v',state:'partial',pages:[{state:'succeeded'},{state:'failed'}]}],onChanged:()=>()=>{}},
  publish:{listJobs:async()=>[{id:'p',taskId:'t',createdAt:1,payload:{extension:{phase:'unknown'}}}]},
 }});
 const next=vi.fn();render(<TaskProgress task={{id:'t',status:'ready'} as never} variant={{id:'v'} as never} records={[]} onContinue={next}/>);
 await screen.findByText('发布需要人工处理');expect(screen.queryByText('已发布')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'查看发布状态'}));expect(next).toHaveBeenCalledWith('publish');
});
it('没有发布任务时，部分失败仍引导回素材，即使之前已有素材选择',async()=>{
 localStorage.setItem('gravity:workshop:publish-draft:t:v',JSON.stringify({paths:['/old.png'],mediaKind:'image'}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{mediaJobs:{list:async()=>[{id:'m',taskId:'t',variantId:'v',state:'partial',pages:[{state:'succeeded'},{state:'failed'}]}],onChanged:()=>()=>{}},publish:{listJobs:async()=>[]}}});
 render(<TaskProgress task={{id:'t',status:'ready'} as never} variant={{id:'v'} as never} records={[]} onContinue={vi.fn()}/>);
 await screen.findByText('素材待处理 · 1/2 项已保存');expect(screen.getByRole('button',{name:'查看制作进度'})).toBeTruthy();
});
