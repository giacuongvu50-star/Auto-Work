import {afterEach,expect,it,vi} from 'vitest';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const h=vi.hoisted(()=>({encode:vi.fn()}));
vi.mock('../video/explainerRender',()=>({runVideoEncoder:h.encode}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:async(_root:string,path:string)=>path}));
import {referenceVideoPreview} from './referenceVideoPreview';
const roots:string[]=[];
afterEach(()=>{for(const root of roots)rmSync(root,{recursive:true,force:true});vi.clearAllMocks();});
function source(){const root=mkdtempSync(join(tmpdir(),'reference-preview-test-'));roots.push(root);const file=join(root,'source.mp4');writeFileSync(file,'original-hevc');return {root,file};}
it('同一原视频并发预览只转换一次，保留原文件并缓存预览',async()=>{
 const {root,file}=source();h.encode.mockImplementation(async(args,dir)=>{await Promise.resolve();writeFileSync(join(dir,args.at(-1)),'webm-preview');});
 const [a,b]=await Promise.all([referenceVideoPreview(root,file,()=>{}),referenceVideoPreview(root,file,()=>{})]);expect(a).toBe(b);expect(h.encode).toHaveBeenCalledTimes(1);expect(readFileSync(file,'utf8')).toBe('original-hevc');expect(existsSync(a)).toBe(true);
 expect(await referenceVideoPreview(root,file,()=>{})).toBe(a);expect(h.encode).toHaveBeenCalledTimes(1);
});
it('转换失败不留下半成品或覆盖原片，下次能够重试',async()=>{
 const {root,file}=source();h.encode.mockImplementationOnce(async(args,dir)=>{writeFileSync(join(dir,args.at(-1)),'partial');throw Error('编码失败');});
 await expect(referenceVideoPreview(root,file,()=>{})).rejects.toThrow('编码失败');expect(readFileSync(file,'utf8')).toBe('original-hevc');expect(readdirSync(join(root,'reference-previews'))).toEqual([]);
 h.encode.mockImplementationOnce(async(args,dir)=>writeFileSync(join(dir,args.at(-1)),'complete'));expect(existsSync(await referenceVideoPreview(root,file,()=>{}))).toBe(true);
});
