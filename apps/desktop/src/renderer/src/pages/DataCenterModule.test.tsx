// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { useState } from 'react';
import DataCenterModule from './DataCenterModule';
vi.mock('./DataCenter', () => ({ default: () => <h1>真实指标入口</h1> }));
vi.mock('@/components/workbench/GrowthLearningPanel', () => ({ default: ({recordIds}: {recordIds?:string[]}) => <div>复盘范围：{recordIds?.join(',') ?? '全部'}</div> }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('数据中心内切换周报并返回，查看周报不自动生成', async () => {
  const generate = vi.fn();
  Object.defineProperty(window, 'gravity', { configurable: true, value: { review: { list: vi.fn(async () => []), generate } } });
  function Harness() {
    const [page, setPage] = useState<'data' | 'weekly'>('data');
    return <DataCenterModule page={page} onNavigate={next => { if (next === 'data' || next === 'weekly') setPage(next); }} />;
  }
  render(<Harness />);
  const nav = within(screen.getByRole('navigation', { name: '数据中心模块' }));
  fireEvent.click(nav.getByRole('button', { name: 'AI 周报' }));
  expect(nav.getByRole('button', { name: 'AI 周报' }).getAttribute('aria-current')).toBe('page');
  expect(await screen.findByRole('button', { name: '生成本周复盘' })).toBeTruthy();
  expect(generate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '前往数据中心' }));
  expect(screen.getByRole('heading', { name: '真实指标入口' })).toBeTruthy();
  expect(nav.getByRole('button', { name: '数据总览' }).getAttribute('aria-current')).toBe('page');
});

it('opens a scoped review, supports all reviews and returns to its source task', () => {
  const open = vi.fn();
  render(<DataCenterModule profileId="p" page="data" onNavigate={vi.fn()} taskRequest={{taskId:'t',nonce:1,reviewRecordIds:['r']}} onOpenTask={open}/>);
  expect(screen.getByText('复盘范围：r')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'返回这篇作品'}));expect(open).toHaveBeenCalledWith('t');
  fireEvent.click(screen.getByRole('button',{name:'查看全部复盘'}));expect(screen.getByText('复盘范围：全部')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'数据总览'}));expect(screen.getByRole('heading',{name:'真实指标入口'})).toBeTruthy();
});

it('starts single-work review only from data center and keeps errors visible there', async () => {
  const review = vi.fn().mockRejectedValue(Error('请先读取指标'));
  Object.defineProperty(window, 'gravity', {configurable:true,value:{contentCampaign:{review}}});
  render(<DataCenterModule profileId="p" page="data" onNavigate={vi.fn()} taskRequest={{taskId:'t',nonce:1,reviewRecordIds:['r']}} />);
  expect(review).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'复盘这条作品'}));
  await waitFor(()=>expect(review).toHaveBeenCalledWith('t','r'));expect((await screen.findByRole('alert')).textContent).toBe('请先读取指标');
});
