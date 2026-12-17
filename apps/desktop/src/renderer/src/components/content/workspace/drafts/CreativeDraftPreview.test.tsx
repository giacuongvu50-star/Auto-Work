// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup,act} from '@testing-library/react';
import CreativeDraftPreview from './CreativeDraftPreview';
const preview=vi.fn();
beforeEach(()=>{preview.mockReset();Object.defineProperty(window,'gravity',{configurable:true,value:{creative:{preview}}});});
afterEach(cleanup);
it('自动请求当前方案，展示真实图片和放大入口',async()=>{
 preview.mockResolvedValue({filePath:'/tmp/preview.png'});render(<CreativeDraftPreview taskId="t" draftId="d" title="标题"/>);
 expect(screen.getByRole('status').textContent).toContain('正在排版');const img=await screen.findByAltText('标题 · 制作前排版预览');expect(img.getAttribute('src')).toContain('preview.png');expect(preview).toHaveBeenCalledWith('t','d');expect(screen.getByRole('button',{name:'放大查看排版预览'})).toBeTruthy();
});
it('失败就地提示，用户重试后恢复',async()=>{
 preview.mockRejectedValueOnce(Error('素材无法读取')).mockResolvedValueOnce({filePath:'/tmp/retry.png'});
 render(<CreativeDraftPreview taskId="t" draftId="d" title="标题"/>);await screen.findByText('素材无法读取');fireEvent.click(screen.getByRole('button',{name:'重新加载预览'}));await screen.findByAltText('标题 · 制作前排版预览');expect(preview).toHaveBeenCalledTimes(2);
});
it('任务和方案切换丢弃迟到结果，同版本重绘不重复请求',async()=>{
 let old!:(v:{filePath:string})=>void;preview.mockImplementationOnce(()=>new Promise(r=>old=r)).mockResolvedValue({filePath:'/tmp/new.png'});
 const {rerender}=render(<CreativeDraftPreview taskId="t" draftId="old" title="旧版"/>);await waitFor(()=>expect(preview).toHaveBeenCalledOnce());
 rerender(<CreativeDraftPreview taskId="t2" draftId="new" title="新版"/>);await screen.findByAltText('新版 · 制作前排版预览');await act(async()=>old({filePath:'/tmp/old.png'}));
 expect(screen.queryByAltText('旧版 · 制作前排版预览')).toBeNull();rerender(<CreativeDraftPreview taskId="t2" draftId="new" title="新版"/>);expect(preview).toHaveBeenCalledTimes(2);
});
it('图片文件失效后能重新加载',async()=>{
 preview.mockResolvedValue({filePath:'/tmp/preview.png'});render(<CreativeDraftPreview taskId="t" draftId="d" title="标题"/>);
 fireEvent.error(await screen.findByAltText('标题 · 制作前排版预览'));expect(screen.getByRole('button',{name:'重新加载预览'})).toBeTruthy();
});

it('六页预览显示六个独立放大入口',async()=>{
 preview.mockResolvedValue({filePath:'/tmp/1.png',filePaths:Array.from({length:6},(_,i)=>`/tmp/${i+1}.png`)});
 render(<CreativeDraftPreview taskId="t" draftId="six" title="六图"/>);
 await screen.findByText('共 6 张独立图片 · 按顺序逐张查看');
 expect(screen.getAllByRole('button',{name:/放大查看第/})).toHaveLength(6);
});
