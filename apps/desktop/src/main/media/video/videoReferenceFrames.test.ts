import { beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const h=vi.hoisted(()=>({bytes:Buffer.from('png'),width:720,height:1280,empty:false,encode:vi.fn(),check:vi.fn(async(_root:string,path:string)=>path)}));
vi.mock('electron',()=>({app:{getPath:()=>'/data'},nativeImage:{createFromBuffer:()=>({getSize:()=>({width:h.width,height:h.height}),isEmpty:()=>h.empty})}}));
vi.mock('node:fs',()=>({readFileSync:()=>h.bytes,statSync:()=>({size:h.bytes.length})}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:h.check}));
vi.mock('./explainerRender',()=>({runVideoEncoder:h.encode}));
import { prepareReferenceFrames,readEffectReferenceImages } from './videoReferenceFrames';
beforeEach(()=>{vi.clearAllMocks();h.bytes=Buffer.from('png');h.width=720;h.height=1280;h.empty=false;h.check.mockImplementation(async(_root,path)=>path);});
it('导出原视频时间点并去重，保留比例，不使用分析截图',async()=>{
 const frames=await prepareReferenceFrames('/source.mp4','/data/assets/p/plan',[0,3,0]);
 expect(frames.map(f=>f.time)).toEqual([0,3]);expect(h.encode).toHaveBeenCalledTimes(2);
 expect(h.encode.mock.calls[1][0]).toContain('/source.mp4');expect(h.encode.mock.calls[1][0]).toContain('3');
 expect(frames[0].sha256).toBe(createHash('sha256').update(h.bytes).digest('hex'));
 const urls=await readEffectReferenceImages('p',{guidedPlanId:'plan',guidedReferenceImages:frames});
 expect(urls).toEqual(['data:image/png;base64,cG5n','data:image/png;base64,cG5n']);
 expect(h.check).toHaveBeenCalledWith(join('/data','assets','p'),join('/data/assets/p/plan','reference-0.png'));
});
it('执行时拒绝被修改、损坏或跨工作空间的图片；旧任务保持兼容',async()=>{
 const frames=await prepareReferenceFrames('/source.mp4','/data/assets/p/plan',[0]);
 const input={guidedPlanId:'plan',guidedReferenceImages:frames};
 h.bytes=Buffer.from('changed');await expect(readEffectReferenceImages('p',input)).rejects.toThrow('已改变');
 h.bytes=Buffer.from('png');h.empty=true;await expect(readEffectReferenceImages('p',input)).rejects.toThrow('解码');
 h.empty=false;h.check.mockRejectedValueOnce(Error('越界'));await expect(readEffectReferenceImages('other',input)).rejects.toThrow('越界');
 expect(await readEffectReferenceImages('p',{guidedPlanId:'old'})).toBeUndefined();
 await expect(readEffectReferenceImages('p',{guidedPlanId:'plan',guidedReferenceImages:[]})).rejects.toThrow('不完整');
});
