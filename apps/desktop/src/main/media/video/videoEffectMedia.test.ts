import {it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {join,sep} from 'node:path';
vi.mock('electron',()=>({app:{getPath:()=>'/data'}}));
vi.mock('node:fs',()=>({readFileSync:()=>Buffer.from('clip'),statSync:()=>({size:4})}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:async(root:string,path:string)=>{if(!path.startsWith(root+sep))throw Error('不属于当前空间');return path;}}));
vi.mock('./explainerRender',()=>({runVideoEncoder:vi.fn()}));
vi.mock('../reference/referenceCreativeRender',()=>({creativeImageData:vi.fn(),renderCreativeHtml:vi.fn(),videoDuration:vi.fn()}));
import {readEffectReference} from './videoEffectMedia';
it('生成时再次校验参考所有权和内容，旧摘要或跨空间不发送',async()=>{
 const input={guidedPlanId:'plan',guidedReferencePath:join('/data','assets','p','clip.mp4'),guidedReferenceHash:createHash('sha256').update('clip').digest('hex')};
 expect(await readEffectReference('p',input)).toBe('data:video/mp4;base64,Y2xpcA==');
 await expect(readEffectReference('other',input)).rejects.toThrow('不属于当前空间');
 await expect(readEffectReference('p',{...input,guidedReferenceHash:'changed'})).rejects.toThrow('已改变');
 await expect(readEffectReference('p',{guidedPlanId:'legacy'})).rejects.toThrow('缺少');
 expect(await readEffectReference('p',{})).toBeUndefined();
});
