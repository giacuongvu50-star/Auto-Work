import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import type {CreativeDraft} from '../../media/reference/referenceCreative';
import type {Asset} from '@gravity/core';
vi.mock('../../media/reference/referenceCreativeRender',()=>({renderReferenceImage:vi.fn()}));
import {renderReferenceImage} from '../../media/reference/referenceCreativeRender';
import {previewCreativeDraft} from './creativeDraftPreview';
let root:string,source:string,draft:CreativeDraft,assets:Asset[];
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jc1sAAAAASUVORK5CYII=','base64');
beforeEach(()=>{
 vi.resetAllMocks();root=mkdtempSync(join(tmpdir(),'gravity-draft-preview-'));source=join(root,'source.png');writeFileSync(source,png);
 draft={id:'brief',taskId:'task',topic:'测试',kind:'image',materialIds:['own'],fingerprints:{own:createHash('sha256').update(png).digest('hex')},plan:{title:'标题',body:'说明',palette:'light',layout:'hero',shots:[{assetId:'own',heading:'标题',caption:'说明',narration:'',durationSec:4,reason:'依据'}]}};
 assets=[{id:'own',type:'image',kind:'real',title:'截图',filePath:source,tags:[],createdAt:1}];
 vi.mocked(renderReferenceImage).mockImplementation(async(_p,_m,dir)=>{const filePath=join(dir,'image.png');writeFileSync(filePath,png);return{filePath,durationSec:0};});
});
afterEach(()=>rmSync(root,{recursive:true,force:true}));
it('重复请求共享本地渲染，缓存可复用，不改变方案和素材记录',async()=>{
 const before=JSON.stringify({draft,assets});
 const [one,two]=await Promise.all([previewCreativeDraft(draft,assets,root,()=>{}),previewCreativeDraft(draft,assets,root,()=>{})]);
 expect(one).toEqual(two);expect(await previewCreativeDraft(draft,assets,root,()=>{})).toEqual(one);expect(renderReferenceImage).toHaveBeenCalledOnce();expect(JSON.stringify({draft,assets})).toBe(before);
});
it('方案修改重新排版，缓存损坏会恢复',async()=>{
 const one=await previewCreativeDraft(draft,assets,root,()=>{});writeFileSync(one.filePath,'broken');
 await previewCreativeDraft(draft,assets,root,()=>{});expect(readFileSync(one.filePath)).toEqual(png);
 draft.plan.title='新标题';const next=await previewCreativeDraft(draft,assets,root,()=>{});expect(next.filePath).not.toBe(one.filePath);expect(renderReferenceImage).toHaveBeenCalledTimes(3);
});
it('素材内容变化不能复用旧缓存',async()=>{
 await previewCreativeDraft(draft,assets,root,()=>{});writeFileSync(source,Buffer.concat([png,Buffer.from('changed')]));
 await expect(previewCreativeDraft(draft,assets,root,()=>{})).rejects.toThrow('素材已改变');expect(renderReferenceImage).toHaveBeenCalledOnce();
});
it('拒绝跨目录文件、参考冒用以及视频制作单',async()=>{
 assets[0].filePath=join(root,'..','foreign.png');await expect(previewCreativeDraft(draft,assets,root,()=>{})).rejects.toThrow('目录');
 assets[0].filePath=source;assets[0].source='reference';await expect(previewCreativeDraft(draft,assets,root,()=>{})).rejects.toThrow('失效');
 await expect(previewCreativeDraft({...draft,kind:'video'},assets,root,()=>{})).rejects.toThrow('仅用于图片');expect(renderReferenceImage).not.toHaveBeenCalled();
});
it('渲染中切换工作空间不返回预览，失败后允许重试',async()=>{
 let active=true;const check=()=>{if(!active)throw Error('工作空间已切换');};
 vi.mocked(renderReferenceImage).mockImplementationOnce(async(_p,_m,dir)=>{const filePath=join(dir,'image.png');writeFileSync(filePath,png);active=false;return{filePath,durationSec:0};});
 await expect(previewCreativeDraft(draft,assets,root,check)).rejects.toThrow('工作空间已切换');active=true;
 await expect(previewCreativeDraft(draft,assets,root,check)).resolves.toHaveProperty('filePath');
});

it('六页预览逐页校验缓存，缺少一页会重新生成整组',async()=>{
 draft.plan.imageDelivery={count:6,cover:true};draft.plan.shots=Array.from({length:6},(_,i)=>({...draft.plan.shots[0],role:i?'content':'cover'}));
 vi.mocked(renderReferenceImage).mockImplementation(async(_p,_m,dir)=>{const filePaths=Array.from({length:6},(_,i)=>{const p=join(dir,`image-${String(i+1).padStart(2,'0')}.png`);writeFileSync(p,png);return p;});return{filePath:filePaths[0],filePaths,durationSec:0};});
 const first=await previewCreativeDraft(draft,assets,root,()=>{});expect(first.filePaths).toHaveLength(6);
 await previewCreativeDraft(draft,assets,root,()=>{});expect(renderReferenceImage).toHaveBeenCalledTimes(1);
 rmSync(first.filePaths![4]);const restored=await previewCreativeDraft(draft,assets,root,()=>{});expect(readFileSync(restored.filePaths![4])).toEqual(png);expect(renderReferenceImage).toHaveBeenCalledTimes(2);
});
