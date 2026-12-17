// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PublishReview from './PublishReview';
import { assetDisposition, reorderPaths } from './assetDisposition';
import PublishImagePicker from './PublishImagePicker';
afterEach(cleanup);
const props={account:'工程师',channel:'抖音',title:'完整标题',body:'完整正文',hashtags:['开发'],paths:['/a.png','/b.png'],mediaNames:{},stored:false,blocker:''};
it('完整预览按顺序翻图、显示原文并提示张数差异',()=>{
 render(<PublishReview {...props} expectedImages={3}/>);fireEvent.click(screen.getByText(/查看完整配文/));
 expect(screen.getByRole('article',{name:'完整作品预览'})).toHaveTextContent('完整正文');fireEvent.click(screen.getByRole('button',{name:'下一张'}));expect(screen.getByText('2 / 2')).toBeTruthy();expect(screen.getByText(/方案规划 3 张/)).toBeTruthy();
});
it('重复和文件缺失反馈阻止新投稿，历史投稿仍可核对',async()=>{
 const invalid=vi.fn();const view=render(<PublishReview {...props} paths={['/a.png','/a.png']} onInvalid={invalid}/>);await waitFor(()=>expect(invalid).toHaveBeenLastCalledWith('同一图片重复选择，请调整素材顺序。'));
 view.rerender(<PublishReview {...props} onInvalid={invalid}/>);fireEvent.error(screen.getByAltText('投稿配图 2'));await waitFor(()=>expect(invalid).toHaveBeenLastCalledWith('有素材在本机无法读取，请重新选择可用文件。'));
 view.rerender(<PublishReview {...props} stored onInvalid={invalid}/>);await waitFor(()=>expect(invalid).toHaveBeenLastCalledWith(''));
});
it('采用状态区分试片、当前采用和同方案同页旧版',()=>{
 const old={id:'old',filePath:'/old',taskId:'t',createdAt:1,tags:['variant:v','media-page:0']};const newer={...old,id:'new',filePath:'/new',createdAt:2};
 expect(assetDisposition(old as never,[old,newer] as never,[])).toBe('旧版备选');expect(assetDisposition(old as never,[old,newer] as never,['/old'])).toBe('本次采用');expect(assetDisposition({...old,tags:['preview']} as never,[] as never,[])).toBe('试样');
 expect(assetDisposition(old as never,[old,{...newer,tags:['variant:other','media-page:0']}] as never,[])).toBe('备选');
});
it('拖动排序保留所有素材，与前移后移一致',()=>{
 expect(reorderPaths(['/a','/b','/c'],0,2)).toEqual(['/b','/c','/a']);expect(reorderPaths(['/a'],0,2)).toEqual(['/a']);
 const change=vi.fn();render(<PublishImagePicker assets={[] } paths={['/a','/b']} onChange={change}/>);
 const rows=screen.getByRole('list',{name:'发布配图顺序'}).querySelectorAll('li');const dataTransfer={setData:vi.fn(),effectAllowed:''};fireEvent.dragStart(rows[0],{dataTransfer});fireEvent.drop(rows[1],{dataTransfer});expect(change).toHaveBeenCalledWith(['/b','/a']);
});
it('视频投稿核对不内嵌 H.264 video，不触发误报阻断发布',async()=>{
 const invalid=vi.fn();
 const { container }=render(<PublishReview {...props} paths={[]} videoPath="C:\Users\demo\Videos\最终成片.mp4" mediaNames={{}} onInvalid={invalid}/>);
 expect(container.querySelector('video')).toBeNull();
 expect(screen.getByText('最终成片.mp4')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:/用系统播放器核对视频/})).toBeInTheDocument();
 await waitFor(()=>expect(invalid).toHaveBeenLastCalledWith(''));
});
