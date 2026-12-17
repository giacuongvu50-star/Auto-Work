// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import Onboarding from './Onboarding';
afterEach(cleanup);
it('选择路线只更新首问预览，不创建对话；开始时才使用所选路线',async()=>{
 const select=vi.fn().mockResolvedValue(undefined);render(<Onboarding onSelect={select}/>);
 expect(screen.getByRole('heading',{name:'先做出你的第一篇内容'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('radio',{name:/从零起一个号/}));expect(screen.getByText('最近，你主要把时间花在哪件事情上？')).toBeInTheDocument();expect(select).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'开始聊我的想法'}));await waitFor(()=>expect(select).toHaveBeenCalledWith('personal'));
});
it('创建中禁止重复提交和改路线，失败保留路线并可重试',async()=>{
 let reject!:(e:Error)=>void;const select=vi.fn().mockImplementationOnce(()=>new Promise((_,r)=>{reject=r;})).mockResolvedValue(undefined);
 render(<Onboarding onSelect={select}/>);fireEvent.click(screen.getByRole('button',{name:'开始聊产品'}));
 expect(screen.getByRole('button',{name:'正在进入对话…'})).toBeDisabled();expect(screen.getByRole('radio',{name:/从零起一个号/})).toBeDisabled();expect(select).toHaveBeenCalledOnce();
 reject(new Error('网络连接中断'));await screen.findByRole('alert');expect(screen.getByRole('alert')).toHaveTextContent('网络连接中断');
 fireEvent.click(screen.getByRole('button',{name:'重试进入对话'}));await waitFor(()=>expect(select).toHaveBeenCalledTimes(2));expect(select).toHaveBeenLastCalledWith('product');
});
it('提供直达创作画布的轻量出口且不触发路线创建',()=>{
 const select=vi.fn();const openCanvas=vi.fn();
 render(<Onboarding onSelect={select} onOpenCanvas={openCanvas}/>);
 fireEvent.click(screen.getByRole('button',{name:/进入创作画布/}));
 expect(openCanvas).toHaveBeenCalledOnce();expect(select).not.toHaveBeenCalled();
});
