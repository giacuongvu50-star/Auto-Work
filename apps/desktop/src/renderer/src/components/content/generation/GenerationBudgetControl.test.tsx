// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import GenerationBudgetControl from './GenerationBudgetControl';
afterEach(cleanup);
it('套餐上限只读展示，不提供客户端修改入口',async()=>{
 const get=vi.fn(async()=>({limits:{image:25,repair:9,video:3},used:{image:15,repair:0,video:0}}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{generationBudget:{get}}});
 render(<GenerationBudgetControl taskId="t"/>);
 await screen.findByText('套餐任务上限 · 绘图 15/25 次');
 expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'保存任务上限'})).not.toBeInTheDocument();
});
