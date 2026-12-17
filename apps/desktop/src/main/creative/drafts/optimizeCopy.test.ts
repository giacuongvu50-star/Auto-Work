import { expect, it, vi } from 'vitest';
import { optimizeCopy } from './optimizeCopy';
import { reviseVariant } from '@gravity/core';
vi.mock('@gravity/core', async original => ({ ...await original<typeof import('@gravity/core')>(), reviseVariant: vi.fn(async (_p, input) => ({ ...input.variant, body: '优化内容' })) }));
const content = { id: 'c', channel: 'xiaohongshu', variants: [{ id: 'one', title: '方案一', body: '原文', hashtags: [] }, { id: 'two', title: '方案二', body: '其他原文', hashtags: [] }] };
const input = { taskId: 't', contentId: 'c', variantId: 'two', instruction: '写具体一点' };
const deps = () => ({ getTask: vi.fn(async () => ({ id: 't', contentId: 'c', channel: 'xiaohongshu' }) as never), getContent: vi.fn(async () => content as never), guard: vi.fn(async (): Promise<string | null> => null), provider: {} as never });
it('只优化选中方案，返回预览且不改动现有方案', async () => {
 const before = JSON.stringify(content);
 expect(await optimizeCopy(input, deps())).toEqual({ title: '方案二', body: '优化内容', hashtags: [] });
 expect(reviseVariant).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ variant: content.variants[1], instruction: input.instruction }));
 expect(JSON.stringify(content)).toBe(before);
});
it('原文在优化期间变化时拒绝返回过期稿', async () => {
 const d=deps(); d.getContent.mockResolvedValueOnce(content as never).mockResolvedValueOnce({ ...content, variants: [] } as never);
 await expect(optimizeCopy(input,d)).rejects.toThrow('未保存');
});
it('优化期间切换档案或开始发布时拒绝返回', async () => {
 const d=deps(); d.guard.mockResolvedValueOnce(null).mockResolvedValueOnce('工作空间已切换');
 await expect(optimizeCopy(input,d)).rejects.toThrow('工作空间已切换');
});
it('拒绝空要求与不存在的方案', async () => {
 await expect(optimizeCopy({...input,instruction:' '},deps())).rejects.toThrow('优化要求');
 await expect(optimizeCopy({...input,variantId:'missing'},deps())).rejects.toThrow('方案已变更');
});
it('同步返回优化后的封面与画面供预览保存', async()=>{
 vi.mocked(reviseVariant).mockResolvedValueOnce({id:'new',title:'功能介绍',body:'操作步骤',hashtags:[],coverIdea:'功能封面',mediaPlan:['上传','产出']});
 expect(await optimizeCopy(input,deps())).toMatchObject({coverIdea:'功能封面',mediaPlan:['上传','产出']});
});
it('优化读取任务视角，并拒绝等待期间已变更的创作要求',async()=>{
 const context=vi.fn(async()=> '用户明确要求自拍与主观视角混合');
 await optimizeCopy(input,{...deps(),getCreativeContext:context});
 expect(reviseVariant).toHaveBeenLastCalledWith(expect.anything(),expect.objectContaining({instruction:expect.stringContaining('自拍与主观视角混合')}));
 context.mockResolvedValueOnce('只用主观视角').mockResolvedValueOnce('换成自拍');
 await expect(optimizeCopy(input,{...deps(),getCreativeContext:context})).rejects.toThrow('创作想法已更新');
});
