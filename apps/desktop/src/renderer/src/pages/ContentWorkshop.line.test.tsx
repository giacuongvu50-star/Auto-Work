// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/components/content/workspace/drafts/WorkshopDraft',()=>({default:()=> <p>文案编辑器</p>}));
vi.mock('@/components/content/video/studio/MarketingVideoPanel',()=>({default:()=> <label>产品网址<input/></label>}));
vi.mock('@/components/content/workspace/conversation/AssistedCreativePanel',()=>({default:({kind}:{kind:string})=> <p>{kind} 创作面板</p>}));
vi.mock('@/components/content/video/studio/StudioPanel',()=>({default:()=>null}));
vi.mock('@/components/content/video/studio/ExplainerPanel',()=>({default:()=>null}));
import ContentWorkshop from './ContentWorkshop';
beforeEach(()=>{
 localStorage.clear();
 Object.defineProperty(window,'gravity',{configurable:true,value:{content:{list:vi.fn().mockResolvedValue([])},plan:{get:vi.fn().mockResolvedValue(null),onEvent:()=>()=>{}}}});
});
afterEach(()=>{cleanup();localStorage.clear();});
it('个人起号不显示或挂载产品网址工具，旧记忆回退文案',async()=>{
 localStorage.setItem('gravity:workshop:mode','marketing');
 render(<ContentWorkshop profileKind="personal" onNavigate={vi.fn()}/>);
 expect(screen.queryByRole('button',{name:/网址创作/})).toBeNull();
 expect(screen.queryByLabelText('产品网址')).toBeNull();
 expect(screen.getByRole('button',{name:'文案创作'})).toHaveAttribute('aria-pressed','true');
 await waitFor(()=>expect(localStorage.getItem('gravity:workshop:mode')).toBe('draft'));
 fireEvent.click(screen.getByRole('button',{name:'视频创作'}));
 expect(screen.getByText('video 创作面板')).toBeVisible();
});
it('产品推广可从产品网址开始，切回个人时卸载已打开的产品面板',()=>{
 const view=render(<ContentWorkshop profileKind="product" onNavigate={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'产品网址创作'}));
 expect(screen.getByLabelText('产品网址')).toBeVisible();
 view.rerender(<ContentWorkshop profileKind="personal" onNavigate={vi.fn()}/>);
 expect(screen.queryByLabelText('产品网址')).toBeNull();
 expect(screen.getByRole('button',{name:'文案创作'})).toHaveAttribute('aria-pressed','true');
});
it('档案未加载时不短暂出现产品入口，已选图片或视频不受影响',()=>{
 localStorage.setItem('gravity:workshop:mode','video');
 const view=render(<ContentWorkshop onNavigate={vi.fn()}/>);
 expect(screen.queryByRole('button',{name:/网址创作/})).toBeNull();
 view.rerender(<ContentWorkshop profileKind="personal" onNavigate={vi.fn()}/>);
 expect(screen.getByRole('button',{name:'视频创作'})).toHaveAttribute('aria-pressed','true');
});
