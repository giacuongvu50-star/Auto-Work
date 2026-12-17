// @vitest-environment jsdom
import { ProductionActivityProvider } from './ProductionActivity';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PlanTask } from '@gravity/core';
import TaskActivity, { activityTasks } from './TaskActivity';
afterEach(()=>{cleanup();localStorage.clear();});
const tasks = ['todo','ready','review','published','skipped'].map((status,i)=>({id:String(i),planId:'p',channel:'douyin',topic:`任务${i}`,status} as PlanTask));
it('优先继续当前计划的上次任务，并排除完成和跳过的任务',()=>{
 expect(activityTasks(tasks,'0').map(t=>t.id)).toEqual(['0','2','1']);
 expect(activityTasks(tasks,'3').map(t=>t.id)).toEqual(['2','1','0']);
});
it('入口携带任务 id；其他计划的记忆不冒充当前任务',()=>{
 localStorage.setItem('gravity:last-task',JSON.stringify({taskId:'0',planId:'other'}));
 const open=vi.fn(); render(<TaskActivity tasks={tasks} onOpenTask={open}/>);
 expect(screen.queryByText('继续上次任务')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/任务2/}));
 expect(open).toHaveBeenCalledWith('2');
});

it('制作状态合并到任务卡片，优先待处理任务并恢复对应方案',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{mediaJobs:{list:async()=>[
 {id:'job',taskId:'0',variantId:'v2',state:'paused',pages:[{state:'succeeded'},{state:'failed'}]}
 ],onChanged:()=>()=>{} }}});
 const open=vi.fn();render(<ProductionActivityProvider><TaskActivity tasks={tasks} onOpenTask={open}/></ProductionActivityProvider>);
 await screen.findByText('素材生成 · 需要处理 · 1/2');
 expect(screen.getAllByRole('button')[0].textContent).toContain('任务0');
 fireEvent.click(screen.getByRole('button',{name:/任务0/}));
 expect(open).toHaveBeenCalledWith('0');expect(localStorage.getItem('gravity:workshop:task-variant:0')).toBe('v2');
});
