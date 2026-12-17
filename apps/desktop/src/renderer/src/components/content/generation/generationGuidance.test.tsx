// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { generationFailure } from './generationGuidance';
import GenerationEstimate from './GenerationEstimate';
afterEach(cleanup);
it.each([['请求超时','network'],['429 rate limit','service'],['今天额度用完','quota'],['401 unauthorized','auth'],['图片构图异常','quality'],['未知错误','unknown']])('分类 %s', (message,kind)=>expect(generationFailure(message).kind).toBe(kind));
it('整组和试样消耗独立展示，不把整组标成单张费用',()=>{
 render(<GenerationEstimate kind="image" count={6} sample quota={{enforced:true,remaining:3,source:'cache'}}/>);
 expect(screen.getByLabelText('预计生成消耗').textContent).toContain('预计占用 6 张应用额度');
 expect(screen.getByText(/绘图预计 6–12 次/)).toBeTruthy();
 expect(screen.getByText(/先生成 1 张试样/)).toBeTruthy();
 expect(screen.getByText(/当前额度不足/)).toBeTruthy();
});
it('未知额度不伪造金额，占位模式不显示计费请求',()=>{
 const view=render(<GenerationEstimate kind="video" count={1} quota={null}/>);
 expect(screen.getByText(/应用额度暂未获取/)).toBeTruthy();
 view.rerender(<GenerationEstimate kind="image" count={3} quota={{enforced:false,remaining:0,source:'fallback'}}/>);
 expect(screen.queryByText(/实际费用/)).toBeNull();
});
